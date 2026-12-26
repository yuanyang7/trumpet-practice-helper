"""Saved songs and melodies, kept in a SQLite file on this Mac (data/songs.db).

A song is {id, title, video_id, data, created_at}, where `data` is the full
analysis result the pages render.

A melody is {id, title, data, created_at, updated_at}, where `data` is
{notes: [{midi, start, end}], octaves} as used by static/play.js.
"""

import json
import os
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone

DB_PATH = os.environ.get("TRUMPET_DB") or os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "data", "songs.db")

SCHEMA = ("""
create table if not exists songs (
  id         text primary key,
  title      text not null,
  video_id   text unique,   -- re-analyzing a song updates its row
  data       text not null, -- JSON
  created_at text not null
)
""", """
create table if not exists melodies (
  id         text primary key,
  title      text not null,
  data       text not null, -- JSON
  created_at text not null,
  updated_at text not null
)
""")


@contextmanager
def _db():
    os.makedirs(os.path.dirname(os.path.abspath(DB_PATH)), exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    try:
        with conn:  # commit on success, roll back on error
            for statement in SCHEMA:
                conn.execute(statement)
            yield conn
    finally:
        conn.close()


def _row(row):
    return dict(row, data=json.loads(row["data"])) if row else None


def list_songs():
    with _db() as db:
        return [_row(r) for r in
                db.execute("select * from songs order by created_at desc")]


def save_song(title, video_id, data, song_id=None, created_at=None):
    """Insert a song, or update the existing one with the same video_id."""
    song_id = song_id or str(uuid.uuid4())
    created_at = created_at or _now()
    with _db() as db:
        db.execute(
            "insert into songs (id, title, video_id, data, created_at)"
            " values (?, ?, ?, ?, ?)"
            " on conflict (video_id) do update"
            " set title = excluded.title, data = excluded.data",
            (song_id, title, video_id or None,
             json.dumps(data, ensure_ascii=False), created_at))
        return _row(db.execute(
            "select * from songs where id = ? or video_id = ?",
            (song_id, video_id or None)).fetchone())


def update_song(song_id, data):
    """Replace a song's data. Returns the song, or None if it doesn't exist."""
    with _db() as db:
        db.execute("update songs set data = ? where id = ?",
                   (json.dumps(data, ensure_ascii=False), song_id))
        return _row(db.execute(
            "select * from songs where id = ?", (song_id,)).fetchone())


def delete_song(song_id):
    with _db() as db:
        return db.execute("delete from songs where id = ?", (song_id,)).rowcount > 0


def _now():
    return datetime.now(timezone.utc).isoformat()


def list_melodies():
    with _db() as db:
        return [_row(r) for r in
                db.execute("select * from melodies order by updated_at desc")]


def save_melody(title, data):
    now = _now()
    melody_id = str(uuid.uuid4())
    with _db() as db:
        db.execute(
            "insert into melodies (id, title, data, created_at, updated_at)"
            " values (?, ?, ?, ?, ?)",
            (melody_id, title, json.dumps(data, ensure_ascii=False), now, now))
        return _row(db.execute(
            "select * from melodies where id = ?", (melody_id,)).fetchone())


def update_melody(melody_id, title, data):
    """Replace a melody. Returns it, or None if it doesn't exist."""
    with _db() as db:
        db.execute(
            "update melodies set title = ?, data = ?, updated_at = ? where id = ?",
            (title, json.dumps(data, ensure_ascii=False), _now(), melody_id))
        return _row(db.execute(
            "select * from melodies where id = ?", (melody_id,)).fetchone())


def delete_melody(melody_id):
    with _db() as db:
        return db.execute("delete from melodies where id = ?", (melody_id,)).rowcount > 0
