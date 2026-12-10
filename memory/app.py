from __future__ import annotations

import json
import os
import re
import secrets
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated, Iterator

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Response, status
from pydantic import BaseModel, Field

from kurolace import KurolaceEngine, split_sentences

DB_PATH = Path(os.getenv("MEMORY_DB_PATH", "/data/memories.sqlite3"))
DB_PATH.parent.mkdir(parents=True, exist_ok=True)
ENGINE = KurolaceEngine()


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


@contextmanager
def connect() -> Iterator[sqlite3.Connection]:
    """Open a short-lived SQLite connection and always commit/close it."""
    connection = sqlite3.connect(DB_PATH, timeout=15)
    connection.row_factory = sqlite3.Row
    try:
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute("PRAGMA busy_timeout=15000")
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def init_db() -> None:
    with connect() as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS memories (
                id TEXT PRIMARY KEY,
                content TEXT NOT NULL,
                tags TEXT NOT NULL DEFAULT '[]',
                source TEXT NOT NULL DEFAULT 'manual',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        db.execute(
            """
            CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts
            USING fts5(id UNINDEXED, content, tags)
            """
        )
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS memory_spans (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                memory_id TEXT NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
                ordinal INTEGER NOT NULL,
                text TEXT NOT NULL,
                embedding BLOB NOT NULL,
                UNIQUE(memory_id, ordinal)
            )
            """
        )
        db.execute("CREATE INDEX IF NOT EXISTS idx_memory_spans_memory_id ON memory_spans(memory_id)")


app = FastAPI(
    title="AI API Hub Memory",
    version="0.2.0",
    description="Local-first memory storage with optional Kurolace ONNX semantic recall and reranking.",
)


class MemoryCreate(BaseModel):
    content: str = Field(min_length=1, max_length=20000)
    tags: list[str] = Field(default_factory=list, max_length=30)
    source: str = Field(default="manual", max_length=80)


class MemoryUpdate(BaseModel):
    content: str | None = Field(default=None, min_length=1, max_length=20000)
    tags: list[str] | None = Field(default=None, max_length=30)
    source: str | None = Field(default=None, max_length=80)


class MemoryRecord(BaseModel):
    id: str
    content: str
    tags: list[str]
    source: str
    created_at: str
    updated_at: str
    search_score: float | None = None
    matched_span: str | None = None
    retrieval: str | None = None


class MemoryImportRecord(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    content: str = Field(min_length=1, max_length=20000)
    tags: list[str] = Field(default_factory=list, max_length=30)
    source: str = Field(default="import", max_length=80)
    created_at: str = Field(min_length=1, max_length=80)
    updated_at: str = Field(min_length=1, max_length=80)


class MemoryImport(BaseModel):
    memories: list[MemoryImportRecord] = Field(max_length=10000)


def require_auth(authorization: Annotated[str | None, Header()] = None) -> None:
    expected = os.getenv("MEMORY_API_KEY", "")
    if not expected or expected.startswith("change-this"):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Memory service is not configured with a strong MEMORY_API_KEY.",
        )
    supplied = ""
    if authorization and authorization.lower().startswith("bearer "):
        supplied = authorization[7:].strip()
    if not supplied or not secrets.compare_digest(supplied, expected):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid API key.")


Auth = Annotated[None, Depends(require_auth)]


def row_to_record(row: sqlite3.Row) -> MemoryRecord:
    return MemoryRecord(
        id=row["id"],
        content=row["content"],
        tags=json.loads(row["tags"]),
        source=row["source"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def index_memory(memory_id: str, content: str) -> None:
    if not ENGINE.available:
        return
    spans = split_sentences(content)
    if not spans:
        spans = [type("Span", (), {"text": content.strip()})()]
    vectors = ENGINE.encode([span.text for span in spans], max_length=256)
    if not vectors:
        # If an update cannot be indexed, remove stale vectors so search falls
        # back to the complete FTS corpus instead of returning outdated content.
        with connect() as db:
            db.execute("DELETE FROM memory_spans WHERE memory_id = ?", (memory_id,))
        return
    with connect() as db:
        db.execute("DELETE FROM memory_spans WHERE memory_id = ?", (memory_id,))
        db.executemany(
            "INSERT INTO memory_spans(memory_id, ordinal, text, embedding) VALUES (?, ?, ?, ?)",
            [
                (memory_id, index, spans[index].text, vector.astype("float32").tobytes())
                for index, vector in enumerate(vectors)
            ],
        )


def safe_index_memory(memory_id: str, content: str) -> None:
    """Keep CRUD successful when optional ONNX indexing is unavailable or fails."""
    try:
        index_memory(memory_id, content)
    except Exception as exc:
        # Remove stale vectors (e.g. after an update) so semantic search can
        # detect the incomplete index and fall back to the complete FTS corpus.
        with connect() as db:
            db.execute("DELETE FROM memory_spans WHERE memory_id = ?", (memory_id,))
        print(f"[memory] Could not index memory {memory_id}: {type(exc).__name__}: {exc}")


def rebuild_missing_vectors() -> None:
    if not ENGINE.available:
        return
    with connect() as db:
        rows = db.execute(
            """
            SELECT m.id, m.content FROM memories m
            WHERE NOT EXISTS (
                SELECT 1 FROM memory_spans s WHERE s.memory_id = m.id
            )
            ORDER BY m.created_at ASC
            """
        ).fetchall()
    for row in rows:
        try:
            index_memory(row["id"], row["content"])
        except Exception as exc:
            # One malformed or overlong item must not prevent service startup.
            print(f"[memory] Could not index memory {row['id']}: {type(exc).__name__}: {exc}")


def should_skip_reranker(cosine_scores: list[float]) -> bool:
    """Apply Kurolace's high-confidence margin gate before expensive reranking."""
    if len(cosine_scores) < 2:
        return False
    ordered = sorted((float(score) for score in cosine_scores), reverse=True)
    return ordered[0] >= 0.78 and (ordered[0] - ordered[1]) >= 0.14


def passes_false_positive_gate(rerank_scores: list[float]) -> bool:
    """Reject a candidate set when even its strongest calibrated logit is weak."""
    return bool(rerank_scores) and max(float(score) for score in rerank_scores) >= -2.0


def semantic_search(query: str, limit: int) -> list[MemoryRecord] | None:
    if not ENGINE.available:
        return None
    query_vectors = ENGINE.encode([query], max_length=256)
    if not query_vectors:
        return None
    query_vector = query_vectors[0]
    np = ENGINE.numpy

    # Fetch only vector payloads and span text on the hot path. Selecting m.*
    # here duplicates full memory records once for every sentence/span.
    best: dict[str, dict[str, object]] = {}
    with connect() as db:
        total_memories = db.execute("SELECT COUNT(*) FROM memories").fetchone()[0]
        indexed_memories = db.execute("SELECT COUNT(DISTINCT memory_id) FROM memory_spans").fetchone()[0]
        if indexed_memories < total_memories:
            return None
        cursor = db.execute("SELECT memory_id, text, embedding FROM memory_spans")
        # Bound temporary NumPy allocations while still scoring each batch in C.
        while True:
            rows = cursor.fetchmany(4096)
            if not rows:
                break
            vectors = []
            memory_ids: list[str] = []
            span_texts: list[str] = []
            for row in rows:
                try:
                    vector = np.frombuffer(row["embedding"], dtype=np.float32)
                    if vector.shape != query_vector.shape:
                        continue
                    vectors.append(vector)
                    memory_ids.append(row["memory_id"])
                    span_texts.append(row["text"])
                except (ValueError, TypeError):
                    continue
            if not vectors:
                continue

            scores = np.stack(vectors).astype(np.float32, copy=False) @ query_vector
            for index, raw_score in enumerate(scores):
                cosine = float(raw_score)
                memory_id = memory_ids[index]
                previous = best.get(memory_id)
                if previous is None or cosine > float(previous["cosine"]):
                    best[memory_id] = {
                        "memory_id": memory_id,
                        "cosine": cosine,
                        "matched_span": span_texts[index],
                    }

    if not best or len(best) < indexed_memories:
        return None

    candidate_count = min(max(limit * 3, 15), 60)
    candidates = sorted(best.values(), key=lambda item: float(item["cosine"]), reverse=True)[:candidate_count]
    candidate_texts = [str(item["matched_span"]) for item in candidates]
    cosine_values = [float(item["cosine"]) for item in candidates]

    if should_skip_reranker(cosine_values):
        combined = cosine_values
        retrieval = "kurolace-embedding+margin-skip"
    else:
        try:
            rerank_scores = ENGINE.score_pairs(query, candidate_texts, max_length=256, batch_size=4)
        except Exception as exc:
            print(f"[memory] Reranking failed; using embedding scores: {type(exc).__name__}: {exc}")
            rerank_scores = []

        if rerank_scores and len(rerank_scores) == len(candidates):
            if not passes_false_positive_gate(rerank_scores):
                return []
            cosine_norm = ENGINE.z_normalize(cosine_values)
            rerank_norm = ENGINE.z_normalize([float(value) for value in rerank_scores])
            combined = [0.40 * cosine_norm[i] + 0.60 * rerank_norm[i] for i in range(len(candidates))]
            retrieval = "kurolace-embedding+reranker"
        else:
            combined = cosine_values
            retrieval = "kurolace-embedding-fallback"

    ranked = sorted(
        zip(candidates, combined),
        key=lambda pair: pair[1],
        reverse=True,
    )[:limit]
    memory_ids_to_fetch = [str(item["memory_id"]) for item, _ in ranked]
    placeholders = ",".join("?" for _ in memory_ids_to_fetch)
    with connect() as db:
        # nosec B608 - only placeholder count is interpolated; every memory ID is bound below.
        record_rows = db.execute(
            f"SELECT * FROM memories WHERE id IN ({placeholders})",  # nosec B608
            memory_ids_to_fetch,
        ).fetchall()
    records_by_id = {row["id"]: row for row in record_rows}

    results: list[MemoryRecord] = []
    for item, score in ranked:
        row = records_by_id.get(str(item["memory_id"]))
        if row is None:
            continue
        base = row_to_record(row)
        record_data = base.model_dump()
        record_data.update(
            {
                "search_score": round(float(score), 6),
                "matched_span": str(item["matched_span"]),
                "retrieval": retrieval,
            }
        )
        results.append(MemoryRecord(**record_data))
    return results

init_db()
rebuild_missing_vectors()


@app.get("/health")
def health() -> dict[str, object]:
    with connect() as db:
        db.execute("SELECT 1").fetchone()
    return {
        "status": "ok",
        "service": "memory",
        "database": "reachable",
        "semantic_search": ENGINE.available,
        "semantic_status": ENGINE.status,
    }


@app.post("/v1/memories", response_model=MemoryRecord, status_code=201)
def create_memory(payload: MemoryCreate, _: Auth) -> MemoryRecord:
    memory_id = str(uuid.uuid4())
    now = utc_now()
    tags_json = json.dumps(payload.tags, ensure_ascii=False)
    tags_text = " ".join(payload.tags)
    with connect() as db:
        db.execute(
            "INSERT INTO memories(id, content, tags, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
            (memory_id, payload.content, tags_json, payload.source, now, now),
        )
        db.execute(
            "INSERT INTO memories_fts(id, content, tags) VALUES (?, ?, ?)",
            (memory_id, payload.content, tags_text),
        )
        row = db.execute("SELECT * FROM memories WHERE id = ?", (memory_id,)).fetchone()
    safe_index_memory(memory_id, payload.content)
    return row_to_record(row)


@app.get("/v1/memories", response_model=list[MemoryRecord])
def list_memories(
    _: Auth,
    query: str | None = Query(default=None, max_length=500),
    limit: int = Query(default=20, ge=1, le=100),
) -> list[MemoryRecord]:
    if not query or not query.strip():
        with connect() as db:
            rows = db.execute(
                "SELECT * FROM memories ORDER BY updated_at DESC LIMIT ?", (limit,)
            ).fetchall()
        return [row_to_record(row) for row in rows]

    semantic_results = semantic_search(query.strip(), limit)
    if semantic_results is not None:
        return semantic_results

    with connect() as db:
        terms = re.findall(r"[\w\u4e00-\u9fff]+", query)
        if not terms:
            return []
        fts_query = " AND ".join('"' + term.replace('"', '""') + '"*' for term in terms)
        try:
            rows = db.execute(
                """
                SELECT m.* FROM memories m
                JOIN memories_fts ON memories_fts.id = m.id
                WHERE memories_fts MATCH ?
                ORDER BY rank
                LIMIT ?
                """,
                (fts_query, limit),
            ).fetchall()
        except sqlite3.OperationalError:
            rows = []
        if not rows:
            like_query = f"%{query.strip()}%"
            rows = db.execute(
                "SELECT * FROM memories WHERE content LIKE ? OR tags LIKE ? ORDER BY updated_at DESC LIMIT ?",
                (like_query, like_query, limit),
            ).fetchall()
    return [row_to_record(row) for row in rows]


@app.put("/v1/memories/{memory_id}", response_model=MemoryRecord)
def update_memory(memory_id: str, payload: MemoryUpdate, _: Auth) -> MemoryRecord:
    changes = payload.model_dump(exclude_unset=True, exclude_none=True)
    if not changes:
        raise HTTPException(status_code=400, detail="Provide at least one field to update.")
    with connect() as db:
        row = db.execute("SELECT * FROM memories WHERE id = ?", (memory_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Memory not found.")
        content = changes.get("content", row["content"])
        tags = changes.get("tags", json.loads(row["tags"]))
        source = changes.get("source", row["source"])
        now = utc_now()
        db.execute(
            "UPDATE memories SET content = ?, tags = ?, source = ?, updated_at = ? WHERE id = ?",
            (content, json.dumps(tags, ensure_ascii=False), source, now, memory_id),
        )
        db.execute("DELETE FROM memories_fts WHERE id = ?", (memory_id,))
        db.execute(
            "INSERT INTO memories_fts(id, content, tags) VALUES (?, ?, ?)",
            (memory_id, content, " ".join(tags)),
        )
        updated = db.execute("SELECT * FROM memories WHERE id = ?", (memory_id,)).fetchone()
    safe_index_memory(memory_id, content)
    return row_to_record(updated)


@app.get("/v1/memories/export")
def export_memories(_: Auth) -> dict[str, object]:
    with connect() as db:
        rows = db.execute("SELECT * FROM memories ORDER BY created_at ASC").fetchall()
    return {
        "format": "ai-api-hub-memory-v1",
        "exported_at": utc_now(),
        "memories": [row_to_record(row).model_dump() for row in rows],
    }


@app.post("/v1/memories/import")
def import_memories(payload: MemoryImport, _: Auth) -> dict[str, int]:
    records = [item.model_dump() for item in payload.memories]
    ids = [item["id"] for item in records]
    if len(ids) != len(set(ids)):
        raise HTTPException(status_code=400, detail="Backup contains duplicate memory IDs.")

    # Validate the entire payload before this point, then replace all memory rows
    # in one SQLite transaction so a failed import cannot leave a half-restored DB.
    with connect() as db:
        db.execute("DELETE FROM memories_fts")
        db.execute("DELETE FROM memory_spans")
        db.execute("DELETE FROM memories")
        for item in records:
            db.execute(
                "INSERT INTO memories(id, content, tags, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                (
                    item["id"], item["content"], json.dumps(item["tags"], ensure_ascii=False),
                    item["source"], item["created_at"], item["updated_at"],
                ),
            )
            db.execute(
                "INSERT INTO memories_fts(id, content, tags) VALUES (?, ?, ?)",
                (item["id"], item["content"], " ".join(item["tags"])),
            )

    for item in records:
        safe_index_memory(item["id"], item["content"])
    return {"ok": 1, "count": len(records)}

@app.get("/v1/memories/{memory_id}", response_model=MemoryRecord)
def get_memory(memory_id: str, _: Auth) -> MemoryRecord:
    with connect() as db:
        row = db.execute("SELECT * FROM memories WHERE id = ?", (memory_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Memory not found.")
    return row_to_record(row)


@app.delete("/v1/memories/{memory_id}", status_code=204)
def delete_memory(memory_id: str, _: Auth) -> Response:
    with connect() as db:
        row = db.execute("SELECT id FROM memories WHERE id = ?", (memory_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Memory not found.")
        db.execute("DELETE FROM memories_fts WHERE id = ?", (memory_id,))
        db.execute("DELETE FROM memory_spans WHERE memory_id = ?", (memory_id,))
        db.execute("DELETE FROM memories WHERE id = ?", (memory_id,))
    return Response(status_code=204)


@app.delete("/v1/memories", status_code=204)
def delete_all_memories(
    _: Auth,
    confirm: bool = Query(default=False),
) -> Response:
    if not confirm:
        raise HTTPException(status_code=400, detail="Pass confirm=true to delete all memories.")
    with connect() as db:
        db.execute("DELETE FROM memories_fts")
        db.execute("DELETE FROM memory_spans")
        db.execute("DELETE FROM memories")
    return Response(status_code=204)
