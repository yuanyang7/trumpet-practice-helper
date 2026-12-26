"""Trumpet Practice Helper — local web app.

Paste a YouTube link, the app extracts the audio, detects the musical key,
and shows trumpet (Bb) fingering charts for scales in that key.
"""

import os
import shutil

from flask import Flask, render_template, request, jsonify

from audio import download_audio, get_metadata
from key_detection import analyze as analyze_audio, METHODS
from transcribe import analyze_range
import fingerings as fng
import store

app = Flask(__name__)


@app.route("/")
def practice():
    return render_template("practice.html")


@app.route("/keys")
def keys():
    return render_template("keys.html")


@app.route("/play")
def play_melody():
    return render_template("play.html")


@app.route("/add")
def add_song():
    return render_template("index.html")


@app.route("/api/songs", methods=["GET"])
def songs_list():
    return jsonify(store.list_songs())


@app.route("/api/songs", methods=["POST"])
def songs_save():
    body = request.get_json(silent=True)
    body = body if isinstance(body, dict) else {}
    title, data = body.get("title"), body.get("data")
    if not isinstance(title, str) or not title or not isinstance(data, dict):
        return jsonify({"error": "A song needs a title and its analysis data."}), 400
    return jsonify(store.save_song(title, body.get("video_id"), data))


@app.route("/api/songs/<song_id>", methods=["PATCH"])
def songs_update(song_id):
    body = request.get_json(silent=True)
    data = body.get("data") if isinstance(body, dict) else None
    if not isinstance(data, dict):
        return jsonify({"error": "Nothing to update."}), 400
    song = store.update_song(song_id, data)
    if song is None:
        return jsonify({"error": "That song is no longer saved."}), 404
    return jsonify(song)


@app.route("/api/songs/<song_id>", methods=["DELETE"])
def songs_delete(song_id):
    store.delete_song(song_id)
    return ("", 204)


def _melody_from_request():
    """(title, data) from the request body, or None if it isn't a melody."""
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return None
    title, data = body.get("title"), body.get("data")
    if not isinstance(title, str) or not title.strip() or not isinstance(data, dict):
        return None
    if not isinstance(data.get("notes"), list) or not data["notes"]:
        return None
    return title.strip(), data


@app.route("/api/melodies", methods=["GET"])
def melodies_list():
    return jsonify(store.list_melodies())


@app.route("/api/melodies", methods=["POST"])
def melodies_save():
    melody = _melody_from_request()
    if melody is None:
        return jsonify({"error": "A melody needs a name and at least one note."}), 400
    return jsonify(store.save_melody(*melody))


@app.route("/api/melodies/<melody_id>", methods=["PATCH"])
def melodies_update(melody_id):
    melody = _melody_from_request()
    if melody is None:
        return jsonify({"error": "A melody needs a name and at least one note."}), 400
    saved = store.update_melody(melody_id, *melody)
    if saved is None:
        return jsonify({"error": "That melody was deleted. Save it again to keep it."}), 404
    return jsonify(saved)


@app.route("/api/melodies/<melody_id>", methods=["DELETE"])
def melodies_delete(melody_id):
    store.delete_melody(melody_id)
    return ("", 204)


@app.route("/methods")
def methods():
    return jsonify({"methods": METHODS})


@app.route("/analyze", methods=["POST"])
def analyze():
    data = request.get_json(silent=True) or {}
    url = (data.get("url") or "").strip()
    method = data.get("method") or METHODS[0]
    if not url:
        return jsonify({"error": "Please provide a YouTube URL."}), 400
    if method not in METHODS:
        return jsonify({"error": f"Unknown detection method '{method}'."}), 400

    wav_path = None
    try:
        meta = get_metadata(url)
        wav_path = download_audio(url)
        result = analyze_audio(wav_path, method=method)
    except Exception as e:  # surface a readable message to the UI
        return jsonify({"error": str(e)}), 500
    finally:
        if wav_path and os.path.isdir(os.path.dirname(wav_path)):
            shutil.rmtree(os.path.dirname(wav_path), ignore_errors=True)

    concert_pc = result["pitch_class"]
    mode = result["mode"]
    trumpet_pc = fng.transpose_for_trumpet(concert_pc)
    scales = fng.build_scales(trumpet_pc, mode)

    return jsonify(
        {
            "title": meta["title"],
            "url": url,
            "video_id": meta["id"],
            "concert_key": fng.key_name(concert_pc, mode),
            "trumpet_key": fng.key_name(trumpet_pc, mode),
            "mode": mode,
            "confidence": round(result["confidence"], 3),
            "method": method,
            "bpm": result["bpm"],
            "beat_offset": result.get("beat_offset", 0.0),
            "scales": scales,
        }
    )


# Cap whole-song transcription so pyin (which is slow) stays bounded; covers
# the main body of most songs.
WHOLE_SONG_SECONDS = 200


def _prefer_flats(concert_key):
    """Spell the tab the way the written (Bb-trumpet) key reads."""
    if not concert_key:
        return False
    root, _, mode = concert_key.partition(" ")
    from key_detection import _NOTE_TO_PC
    concert_pc = _NOTE_TO_PC.get(root)
    if concert_pc is None:
        return False
    return fng.uses_flats(fng.transpose_for_trumpet(concert_pc), mode)


@app.route("/transcribe", methods=["POST"])
def transcribe():
    """Transcribe a bar range into a monophonic trumpet tab.

    Body: {url|video_id, from_bar, to_bar, bpm, beat_offset, beats_per_measure,
    concert_key?}. Returns {tab: {from_bar, to_bar, notes: [...]}}.
    """
    data = request.get_json(silent=True) or {}
    url = (data.get("url") or "").strip()
    video_id = (data.get("video_id") or "").strip()
    if not url and video_id:
        url = f"https://www.youtube.com/watch?v={video_id}"
    if not url:
        return jsonify({"error": "Provide a YouTube url or video_id."}), 400

    whole = bool(data.get("whole"))
    try:
        bpm = float(data.get("bpm") or 0)
        from_bar = max(1, int(data.get("from_bar") or 1))
        to_bar = max(from_bar, int(data.get("to_bar") or from_bar))
        beat_offset = float(data.get("beat_offset") or 0.0)
        beats_per_measure = int(data.get("beats_per_measure") or 4)
    except (TypeError, ValueError):
        return jsonify({"error": "Invalid bar/tempo parameters."}), 400
    if bpm <= 0:
        return jsonify({"error": "A positive BPM is required to place bars."}), 400

    bar_len = beats_per_measure * 60.0 / bpm
    bar_phase = ((beat_offset % bar_len) + bar_len) % bar_len
    if whole:
        # Transcribe from the top; cap the length so pyin stays bounded.
        from_bar = 1
        start_sec = 0
        length = WHOLE_SONG_SECONDS
    else:
        # Bar grid (mirrors the JS player's bar math) -> the absolute time window.
        start_sec = int(bar_phase + (from_bar - 1) * bar_len)   # yt-dlp seeks to int seconds
        end_sec = bar_phase + to_bar * bar_len
        length = min(120, max(1, int(end_sec) - start_sec + 1))

    wav_path = None
    try:
        wav_path = download_audio(url, max_seconds=length, start_seconds=start_sec)
        notes = analyze_range(
            wav_path, start_sec=start_sec, bpm=bpm, beat_offset=beat_offset,
            beats_per_measure=beats_per_measure,
            prefer_flats=_prefer_flats(data.get("concert_key")))
    except Exception as e:
        return jsonify({"error": str(e)}), 500
    finally:
        if wav_path and os.path.isdir(os.path.dirname(wav_path)):
            shutil.rmtree(os.path.dirname(wav_path), ignore_errors=True)

    last_bar = max((n["bar"] for n in notes), default=from_bar)
    out_to_bar = last_bar if whole else to_bar
    return jsonify({"tab": {"from_bar": from_bar, "to_bar": out_to_bar,
                            "whole": whole, "notes": notes}})


if __name__ == "__main__":
    # Localhost only: phones reach it through scripts/tailscale-serve.sh.
    # Debug mode exposes a code console in the browser, so it's opt-in.
    port = int(os.environ.get("TRUMPET_PORT", "5001"))
    print(f"Trumpet Practice Helper running at http://127.0.0.1:{port}")
    app.run(host="127.0.0.1", port=port,
            debug=os.environ.get("TRUMPET_DEBUG") == "1")
