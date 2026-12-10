import os
import sys
from pathlib import Path

os.environ["MEMORY_API_KEY"] = "test-memory-key"
os.environ["MEMORY_DB_PATH"] = str(Path(__file__).parent / "test-memory.sqlite3")
sys.path.insert(0, str(Path(__file__).parents[1] / "memory"))

from fastapi.testclient import TestClient
import app as memory_module  # noqa: E402
from app import app, init_db  # noqa: E402

client = TestClient(app)
AUTH = {"Authorization": "Bearer test-memory-key"}


def test_memory_crud_search_export_and_auth():
    init_db()

    denied = client.get("/v1/memories")
    assert denied.status_code == 401

    created = client.post(
        "/v1/memories",
        headers=AUTH,
        json={"content": "用户希望 AI 伙伴记住项目进度", "tags": ["AI", "项目"], "source": "test"},
    )
    assert created.status_code == 201
    memory_id = created.json()["id"]

    fetched = client.get(f"/v1/memories/{memory_id}", headers=AUTH)
    assert fetched.status_code == 200
    assert fetched.json()["id"] == memory_id
    assert fetched.json()["content"] == "用户希望 AI 伙伴记住项目进度"

    missing = client.get("/v1/memories/not-a-real-id", headers=AUTH)
    assert missing.status_code == 404

    updated = client.put(
        f"/v1/memories/{memory_id}",
        headers=AUTH,
        json={"content": "用户希望 AI 伙伴记住项目进度和 API 方案", "tags": ["AI", "项目", "更新"]},
    )
    assert updated.status_code == 200
    assert "API 方案" in updated.json()["content"]

    results = client.get("/v1/memories?query=项目", headers=AUTH)
    assert results.status_code == 200
    assert any(item["id"] == memory_id for item in results.json())

    cjk_results = client.get("/v1/memories?query=伙伴", headers=AUTH)
    assert any(item["id"] == memory_id for item in cjk_results.json())

    exported = client.get("/v1/memories/export", headers=AUTH)
    assert exported.status_code == 200
    assert any(item["id"] == memory_id for item in exported.json()["memories"])

    deleted = client.delete(f"/v1/memories/{memory_id}", headers=AUTH)
    assert deleted.status_code == 204
    assert client.get(f"/v1/memories/{memory_id}", headers=AUTH).status_code == 404
    assert client.delete("/v1/memories/not-a-real-id", headers=AUTH).status_code == 404

    remaining = client.get("/v1/memories", headers=AUTH)
    assert all(item["id"] != memory_id for item in remaining.json())



def test_create_survives_optional_semantic_index_failure(monkeypatch):
    def fail_index(*_args, **_kwargs):
        raise RuntimeError("simulated ONNX failure")

    monkeypatch.setattr("app.index_memory", fail_index)
    response = client.post(
        "/v1/memories",
        headers=AUTH,
        json={"content": "即使语义模型暂时不可用，记忆也必须保存", "tags": ["可靠性"]},
    )
    assert response.status_code == 201
    memory_id = response.json()["id"]
    fetched = client.get(f"/v1/memories/{memory_id}", headers=AUTH)
    assert fetched.status_code == 200
    assert "语义模型暂时不可用" in fetched.json()["content"]
    with memory_module.connect() as db:
        stale_spans = db.execute("SELECT COUNT(*) FROM memory_spans WHERE memory_id = ?", (memory_id,)).fetchone()[0]
    assert stale_spans == 0

def test_kurolace_margin_skip_gate():
    from app import should_skip_reranker, passes_false_positive_gate

    assert should_skip_reranker([0.82, 0.66, 0.40]) is True
    assert should_skip_reranker([0.82, 0.71, 0.40]) is False
    assert should_skip_reranker([0.77, 0.50]) is False
    assert passes_false_positive_gate([-2.1, -1.9]) is True
    assert passes_false_positive_gate([-2.5, -2.01]) is False
    assert passes_false_positive_gate([]) is False



def test_sqlite_connection_context_closes_connection():
    connection = None
    with memory_module.connect() as db:
        connection = db
        assert db.execute("SELECT 1").fetchone()[0] == 1
    try:
        connection.execute("SELECT 1")
    except Exception as exc:
        assert isinstance(exc, memory_module.sqlite3.ProgrammingError)
    else:
        raise AssertionError("SQLite connection must be closed after context exit")


def test_empty_semantic_reindex_clears_stale_vectors(monkeypatch):
    class EmptyEngine:
        available = True

        @staticmethod
        def encode(_texts, max_length=256):
            return []

    created = client.post(
        "/v1/memories",
        headers=AUTH,
        json={"content": "这条记忆稍后会测试空向量重建", "tags": ["reindex"]},
    )
    assert created.status_code == 201
    memory_id = created.json()["id"]
    with memory_module.connect() as db:
        db.execute(
            "INSERT INTO memory_spans(memory_id, ordinal, text, embedding) VALUES (?, ?, ?, ?)",
            (memory_id, 0, "stale vector", b"stale"),
        )
    monkeypatch.setattr(memory_module, "ENGINE", EmptyEngine())
    memory_module.index_memory(memory_id, "更新后的内容")
    with memory_module.connect() as db:
        count = db.execute("SELECT COUNT(*) FROM memory_spans WHERE memory_id=?", (memory_id,)).fetchone()[0]
    assert count == 0


def test_semantic_search_vectorizes_scores_and_fetches_only_top_records(monkeypatch):
    import numpy as np

    # Keep this performance-focused test independent from earlier test records.
    with memory_module.connect() as db:
        db.execute("DELETE FROM memories_fts")
        db.execute("DELETE FROM memory_spans")
        db.execute("DELETE FROM memories")

    class FakeEngine:
        available = True
        numpy = np

        @staticmethod
        def encode(_texts, max_length=256):
            return [np.asarray([1.0, 0.0], dtype=np.float32)]

        @staticmethod
        def score_pairs(_query, candidates, max_length=256, batch_size=4):
            return [-1.0 for _ in candidates]

        @staticmethod
        def z_normalize(values):
            return [float(value) for value in values]

    monkeypatch.setattr(memory_module, "safe_index_memory", lambda *_args, **_kwargs: None)
    created = client.post(
        "/v1/memories",
        headers=AUTH,
        json={"content": "向量化语义检索性能测试内容", "tags": ["performance"]},
    )
    assert created.status_code == 201
    memory_id = created.json()["id"]
    with memory_module.connect() as db:
        db.execute(
            "INSERT INTO memory_spans(memory_id, ordinal, text, embedding) VALUES (?, ?, ?, ?)",
            (memory_id, 0, "semantic search target span", np.asarray([1.0, 0.0], dtype=np.float32).tobytes()),
        )

    monkeypatch.setattr(memory_module, "ENGINE", FakeEngine())
    results = memory_module.semantic_search("semantic search", 5)
    assert results is not None
    assert len(results) == 1
    assert results[0].id == memory_id
    assert results[0].matched_span == "semantic search target span"
    assert results[0].retrieval == "kurolace-embedding+reranker"


def test_atomic_memory_backup_restore_and_validation():
    first = client.post(
        "/v1/memories",
        headers=AUTH,
        json={"content": "旧设备中的记忆", "tags": ["old"]},
    )
    assert first.status_code == 201
    replacement = {
        "id": "restore-memory-1",
        "content": "从 JSON 备份恢复的记忆",
        "tags": ["restore", "测试"],
        "source": "manual",
        "created_at": "2026-12-10T00:00:00+00:00",
        "updated_at": "2026-12-10T00:00:00+00:00",
    }
    restored = client.post("/v1/memories/import", headers=AUTH, json={"memories": [replacement]})
    assert restored.status_code == 200
    assert restored.json()["count"] == 1
    rows = client.get("/v1/memories?limit=100", headers=AUTH).json()
    assert [row["id"] for row in rows] == ["restore-memory-1"]
    assert rows[0]["content"] == replacement["content"]

    duplicate = client.post(
        "/v1/memories/import", headers=AUTH,
        json={"memories": [replacement, replacement]},
    )
    assert duplicate.status_code == 400
    rows_after_failure = client.get("/v1/memories?limit=100", headers=AUTH).json()
    assert [row["id"] for row in rows_after_failure] == ["restore-memory-1"]

    invalid = client.post(
        "/v1/memories/import", headers=AUTH,
        json={"memories": [{"id": "bad", "content": "", "tags": [], "source": "x", "created_at": "now", "updated_at": "now"}]},
    )
    assert invalid.status_code == 422
    rows_after_invalid = client.get("/v1/memories?limit=100", headers=AUTH).json()
    assert [row["id"] for row in rows_after_invalid] == ["restore-memory-1"]
