from __future__ import annotations

import json
import os
import re
import secrets
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Response, status
from pydantic import BaseModel, Field

DB_PATH = Path(os.getenv("MEMORY_DB_PATH", "/data/memories.sqlite3"))
DB_PATH.parent.mkdir(parents=True, exist_ok=True)


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def connect() -> sqlite3.Connection:
    connection = sqlite3.connect(DB_PATH, timeout=15)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA journal_mode=WAL")
    connection.execute("PRAGMA foreign_keys=ON")
    return connection


def init_db() -> None:
    with connect() as db:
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


init_db()

app = FastAPI(
    title="AI API Hub Memory",
    version="0.1.0",
    description="Local-first memory storage with explicit user-controlled CRUD and export.",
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


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "memory"}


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
    return row_to_record(row)


@app.get("/v1/memories", response_model=list[MemoryRecord])
def list_memories(
    _: Auth,
    query: str | None = Query(default=None, max_length=500),
    limit: int = Query(default=20, ge=1, le=100),
) -> list[MemoryRecord]:
    with connect() as db:
        if not query or not query.strip():
            rows = db.execute(
                "SELECT * FROM memories ORDER BY updated_at DESC LIMIT ?", (limit,)
            ).fetchall()
        else:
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


@app.delete("/v1/memories/{memory_id}", status_code=204)
def delete_memory(memory_id: str, _: Auth) -> Response:
    with connect() as db:
        db.execute("DELETE FROM memories_fts WHERE id = ?", (memory_id,))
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
        db.execute("DELETE FROM memories")
    return Response(status_code=204)
