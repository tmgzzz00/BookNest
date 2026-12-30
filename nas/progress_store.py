"""BookNest progress storage. Independent of Calibre's databases. GPL-3.0-or-later."""
import json
import math
import sqlite3
import time
import uuid
from contextlib import contextmanager


class Conflict(Exception):
    def __init__(self, current):
        self.current = current


def validate_position(fmt, position):
    if not isinstance(position, dict):
        raise ValueError("position must be an object")
    if fmt == "EPUB":
        cfi = position.get("cfi")
        if not isinstance(cfi, str) or not cfi.startswith("epubcfi(") or not cfi.endswith(")") or len(cfi) > 8192:
            raise ValueError("invalid EPUB CFI")
        p = position.get("percentage", 0)
        if isinstance(p, bool) or not isinstance(p, (int, float)) or not math.isfinite(p) or not 0 <= p <= 1:
            raise ValueError("invalid percentage")
        return {"cfi": cfi, "percentage": p}
    if fmt == "PDF":
        page, y = position.get("page"), position.get("y", 0)
        if type(page) is not int or not 1 <= page <= 100000:
            raise ValueError("invalid PDF page")
        if isinstance(y, bool) or not isinstance(y, (int, float)) or not math.isfinite(y) or not 0 <= y <= 1:
            raise ValueError("invalid PDF offset")
        return {"page": page, "y": y}
    raise ValueError("unsupported format")


class ProgressStore:
    def __init__(self, filename):
        self.filename = str(filename)
        with self.connect() as conn:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("""CREATE TABLE IF NOT EXISTS progress (
                user_id INTEGER NOT NULL, book_uuid TEXT NOT NULL, format TEXT NOT NULL,
                revision INTEGER NOT NULL, position TEXT NOT NULL, fingerprint TEXT NOT NULL,
                updated_at INTEGER NOT NULL, mutation TEXT NOT NULL,
                PRIMARY KEY (user_id, book_uuid, format))""")

    @contextmanager
    def connect(self):
        conn = sqlite3.connect(self.filename, timeout=15)
        conn.row_factory = sqlite3.Row
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    @staticmethod
    def unpack(row):
        if row is None:
            return {"revision": 0, "position": None, "updatedAt": None, "fingerprint": None}
        return {"revision": row["revision"], "position": json.loads(row["position"]),
                "updatedAt": row["updated_at"], "fingerprint": row["fingerprint"]}

    def get(self, user, book, fmt):
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM progress WHERE user_id=? AND book_uuid=? AND format=?",
                               (user, book, fmt)).fetchone()
            return self.unpack(row)

    def recent(self, user):
        # Read existing persistent records too: no history reset or migration.
        with self.connect() as conn:
            rows = conn.execute("SELECT * FROM progress WHERE user_id=? ORDER BY updated_at DESC, book_uuid, format", (user,)).fetchall()
            return [{"uuid": row["book_uuid"], "format": row["format"], **self.unpack(row)} for row in rows]

    def put(self, user, book, fmt, revision, position, fingerprint, mutation):
        if type(revision) is not int or revision < 0:
            raise ValueError("invalid revision")
        if not isinstance(mutation, str) or str(uuid.UUID(mutation)) != mutation:
            raise ValueError("invalid mutation UUID")
        position = validate_position(fmt, position)
        with self.connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM progress WHERE user_id=? AND book_uuid=? AND format=?",
                               (user, book, fmt)).fetchone()
            if row and row["mutation"] == mutation:
                return self.unpack(row)
            current = self.unpack(row)
            if current["revision"] != revision:
                raise Conflict(current)
            conn.execute("INSERT OR REPLACE INTO progress VALUES (?,?,?,?,?,?,?,?)",
                         (user, book, fmt, revision + 1, json.dumps(position), fingerprint,
                          int(time.time() * 1000), mutation))
            saved = conn.execute("SELECT * FROM progress WHERE user_id=? AND book_uuid=? AND format=?",
                                 (user, book, fmt)).fetchone()
            return self.unpack(saved)
