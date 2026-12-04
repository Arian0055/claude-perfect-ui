"""Disk cache of finished translations, so reopening a session is instant."""
from __future__ import annotations

import hashlib
import sqlite3
import threading
import time
from pathlib import Path
from typing import Iterable


class Cache:
    def __init__(self, path: Path, namespace: str, max_rows: int = 50_000) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        self._db = sqlite3.connect(str(path), check_same_thread=False, isolation_level=None)  # one shared connection
        self._db.execute("PRAGMA journal_mode=WAL")
        self._db.execute("CREATE TABLE IF NOT EXISTS tr (k TEXT PRIMARY KEY, v TEXT NOT NULL, t INTEGER NOT NULL)")
        self._db.execute("CREATE INDEX IF NOT EXISTS tr_t ON tr (t)")
        self._ns, self._max, self._lock, self._writes = namespace, max_rows, threading.Lock(), 0

    def key(self, text: str) -> str:
        return hashlib.sha256(f"{self._ns}\0{text}".encode()).hexdigest()

    def get_many(self, texts: Iterable[str]) -> dict[str, str]:
        keys = {self.key(t): t for t in texts}
        if not keys:
            return {}
        with self._lock:
            rows = self._db.execute(f"SELECT k, v FROM tr WHERE k IN ({','.join('?' * len(keys))})", list(keys)).fetchall()
        return {keys[k]: v for k, v in rows}

    def put_many(self, pairs: dict[str, str]) -> None:
        if not pairs:
            return
        now = int(time.time())
        with self._lock:
            self._db.executemany("INSERT OR REPLACE INTO tr (k, v, t) VALUES (?, ?, ?)",
                                 [(self.key(s), d, now) for s, d in pairs.items()])
            self._writes += len(pairs)
            if self._writes > 1000:     # trim now and then, oldest first
                self._writes = 0
                self._db.execute("DELETE FROM tr WHERE k IN (SELECT k FROM tr ORDER BY t DESC LIMIT -1 OFFSET ?)", (self._max,))
