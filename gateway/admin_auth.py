from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import sqlite3
from contextlib import contextmanager
import time
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

DATA_DIR = Path(os.getenv("API_HUB_DATA_DIR", str(Path.home() / ".local" / "share" / "api-hub")))
DB_PATH = Path(os.getenv("ADMIN_AUTH_DB", str(DATA_DIR / "admin-auth.sqlite3")))
BOOTSTRAP_FILE = Path(os.getenv("ADMIN_BOOTSTRAP_FILE", str(DATA_DIR / "admin-bootstrap.txt")))
SESSION_COOKIE = "api_hub_admin"
CSRF_COOKIE = "api_hub_csrf"
SESSION_SECONDS = 12 * 60 * 60
ROTATE_AFTER_SECONDS = 90 * 24 * 60 * 60
COOKIE_SECURE = os.getenv("ADMIN_COOKIE_SECURE", "false").strip().lower() in {"1", "true", "yes"}
PASSWORD_MIN_LENGTH = 14
router = APIRouter(prefix="/admin/auth", tags=["admin-auth"])


class LoginBody(BaseModel):
    password: str = Field(min_length=1, max_length=256)


class RotateBody(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=PASSWORD_MIN_LENGTH, max_length=256)


def _connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DB_PATH, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("PRAGMA foreign_keys=ON")
    return db


@contextmanager
def _database():
    db = _connect()
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def _hash_password(password: str, salt: bytes | None = None) -> tuple[str, str]:
    salt = salt or secrets.token_bytes(16)
    derived = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**15, r=8, p=1, maxmem=64 * 1024 * 1024, dklen=64)
    return salt.hex(), derived.hex()


def _verify_password(password: str, salt_hex: str, expected_hex: str) -> bool:
    salt, actual = _hash_password(password, bytes.fromhex(salt_hex))
    return hmac.compare_digest(actual, expected_hex)


def _password() -> str:
    return "AH-" + secrets.token_urlsafe(30)


def initialize_auth_store() -> None:
    with _database() as db:
        db.execute("""CREATE TABLE IF NOT EXISTS admin_account (
            id INTEGER PRIMARY KEY CHECK(id=1),
            password_salt TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            changed_at INTEGER NOT NULL
        )""")
        db.execute("""CREATE TABLE IF NOT EXISTS admin_sessions (
            token_hash TEXT PRIMARY KEY,
            csrf_hash TEXT NOT NULL,
            expires_at INTEGER NOT NULL
        )""")
        exists = db.execute("SELECT 1 FROM admin_account WHERE id=1").fetchone()
        if not exists:
            initial = _password()
            salt, digest = _hash_password(initial)
            db.execute(
                "INSERT INTO admin_account(id,password_salt,password_hash,changed_at) VALUES(1,?,?,?)",
                (salt, digest, int(time.time())),
            )
            BOOTSTRAP_FILE.parent.mkdir(parents=True, exist_ok=True)
            flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
            fd = os.open(BOOTSTRAP_FILE, flags, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                handle.write(initial + "\n")


def _issue_session(response: Response, request: Request) -> dict[str, str]:
    token = secrets.token_urlsafe(48)
    csrf = secrets.token_urlsafe(32)
    expires = int(time.time()) + SESSION_SECONDS
    with _database() as db:
        db.execute("DELETE FROM admin_sessions WHERE expires_at<=?", (int(time.time()),))
        db.execute(
            "INSERT INTO admin_sessions(token_hash,csrf_hash,expires_at) VALUES(?,?,?)",
            (hashlib.sha256(token.encode()).hexdigest(), hashlib.sha256(csrf.encode()).hexdigest(), expires),
        )
    secure = COOKIE_SECURE or request.url.scheme == "https"
    response.set_cookie(SESSION_COOKIE, token, max_age=SESSION_SECONDS, httponly=True, secure=secure, samesite="strict", path="/")
    response.set_cookie(CSRF_COOKIE, csrf, max_age=SESSION_SECONDS, httponly=False, secure=secure, samesite="strict", path="/")
    return {"csrf_token": csrf, "expires_at": str(expires)}


def _session(request: Request, *, write: bool = False) -> sqlite3.Row:
    token = request.cookies.get(SESSION_COOKIE, "")
    if not token:
        raise HTTPException(status_code=401, detail="Admin login required.")
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    now = int(time.time())
    with _database() as db:
        row = db.execute(
            "SELECT token_hash,csrf_hash,expires_at FROM admin_sessions WHERE token_hash=? AND expires_at>?",
            (token_hash, now),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=401, detail="Admin session expired.")
        if write:
            cookie_csrf = request.cookies.get(CSRF_COOKIE, "")
            header_csrf = request.headers.get("x-csrf-token", "")
            if not cookie_csrf or not header_csrf or not hmac.compare_digest(cookie_csrf, header_csrf):
                raise HTTPException(status_code=403, detail="CSRF token mismatch.")
            if not hmac.compare_digest(hashlib.sha256(cookie_csrf.encode()).hexdigest(), row["csrf_hash"]):
                raise HTTPException(status_code=403, detail="CSRF token invalid.")
    return row


def _account() -> sqlite3.Row:
    with _database() as db:
        row = db.execute("SELECT password_salt,password_hash,changed_at FROM admin_account WHERE id=1").fetchone()
    if not row:
        raise HTTPException(status_code=503, detail="Admin auth store is not initialized.")
    return row


@router.get("/status")
def auth_status(request: Request) -> dict[str, Any]:
    row = _account()
    authenticated = False
    try:
        _session(request)
        authenticated = True
    except HTTPException:
        pass
    return {
        "initialized": True,
        "authenticated": authenticated,
        "password_rotation_due": int(time.time()) - row["changed_at"] >= ROTATE_AFTER_SECONDS,
        "password_rotation_days": 90,
    }


@router.post("/login")
def login(body: LoginBody, request: Request, response: Response) -> dict[str, Any]:
    account = _account()
    if not _verify_password(body.password, account["password_salt"], account["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid admin password.")
    try:
        BOOTSTRAP_FILE.unlink(missing_ok=True)
    except OSError:
        pass
    now = int(time.time())
    rotated_password = None
    if now - account["changed_at"] >= ROTATE_AFTER_SECONDS:
        rotated_password = _password()
        salt, digest = _hash_password(rotated_password)
        with _database() as db:
            db.execute(
                "UPDATE admin_account SET password_salt=?,password_hash=?,changed_at=? WHERE id=1",
                (salt, digest, now),
            )
            db.execute("DELETE FROM admin_sessions")
    session = _issue_session(response, request)
    return {
        "authenticated": True,
        "password_rotated": rotated_password is not None,
        "new_password": rotated_password,
        **session,
    }


@router.get("/me")
def me(request: Request) -> dict[str, Any]:
    _session(request)
    account = _account()
    age = max(0, int(time.time()) - account["changed_at"])
    return {"user": "admin", "password_rotation_due": age >= ROTATE_AFTER_SECONDS,
            "password_age_days": age // 86400, "password_rotation_days": 90}


@router.post("/rotate")
def rotate_password(body: RotateBody, request: Request, response: Response) -> dict[str, Any]:
    _session(request, write=True)
    account = _account()
    if not _verify_password(body.current_password, account["password_salt"], account["password_hash"]):
        raise HTTPException(status_code=401, detail="Current password is incorrect.")
    if hmac.compare_digest(body.current_password, body.new_password):
        raise HTTPException(status_code=400, detail="New password must differ from current password.")
    salt, digest = _hash_password(body.new_password)
    with _database() as db:
        db.execute(
            "UPDATE admin_account SET password_salt=?,password_hash=?,changed_at=? WHERE id=1",
            (salt, digest, int(time.time())),
        )
        db.execute("DELETE FROM admin_sessions")
    session = _issue_session(response, request)
    return {"rotated": True, **session}


@router.post("/logout")
def logout(request: Request, response: Response) -> dict[str, bool]:
    row = _session(request, write=True)
    with _database() as db:
        db.execute("DELETE FROM admin_sessions WHERE token_hash=?", (row["token_hash"],))
    response.delete_cookie(SESSION_COOKIE, path="/")
    response.delete_cookie(CSRF_COOKIE, path="/")
    return {"logged_out": True}
