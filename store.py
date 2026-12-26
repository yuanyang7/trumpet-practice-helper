"""Saved songs, kept in a SQLite file on this Mac (data/songs.db).

A song is {id, title, video_id, data, created_at}, where `data` is the full
analysis result the pages render.
"""

import json
import os
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone

DB_PATH = os.environ.get("TRUMPET_DB") or os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "data", "songs.db")

SCHEMA = """
create table if not exists songs (
  id         text primary key,
  title      text not null,
  video_id   text unique,   -- re-analyzing a song updates its row
  data       text not null, -- JSON
  created_at text not null
)
"""


@contextmanager
def _db():
    os.makedirs(os.path.dirname(os.path.abspath(DB_PATH)), exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    try:
        with conn:  # commit on success, roll back on error
            conn.execute(SCHEMA)
            yield conn
    finally:
        conn.close()


def _song(row):
    return dict(row, data=json.loads(row["data"])) if row else None


def list_songs():
    with _db() as db:
        return [_song(r) for r in
                db.execute("select * from songs order by created_at desc")]


def save_song(title, video_id, data, song_id=None, created_at=None):
    """Insert a song, or update the existing one with the same video_id."""
    song_id = song_id or str(uuid.uuid4())
    created_at = created_at or datetime.now(timezone.utc).isoformat()
    with _db() as db:
        db.execute(
            "insert into songs (id, title, video_id, data, created_at)"
            " values (?, ?, ?, ?, ?)"
            " on conflict (video_id) do update"
            " set title = excluded.title, data = excluded.data",
            (song_id, title, video_id or None,
             json.dumps(data, ensure_ascii=False), created_at))
        return _song(db.execute(
            "select * from songs where id = ? or video_id = ?",
            (song_id, video_id or None)).fetchone())


def update_song(song_id, data):
    """Replace a song's data. Returns the song, or None if it doesn't exist."""
    with _db() as db:
        db.execute("update songs set data = ? where id = ?",
                   (json.dumps(data, ensure_ascii=False), song_id))
        return _song(db.execute(
            "select * from songs where id = ?", (song_id,)).fetchone())


def delete_song(song_id):
    with _db() as db:
        return db.execute("delete from songs where id = ?", (song_id,)).rowcount > 0
