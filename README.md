# 🎺 Trumpet Practice Helper

Paste a YouTube music link → the app extracts the audio, detects the musical key,
and shows **Bb trumpet fingering charts** for common scales in that key.

It shows:
- **Concert key** — what the recording is actually in.
- **Trumpet (Bb) key** — transposed up a whole step, which is what a trumpet
  player reads and fingers. Fingerings are for this written key.
- **Tempo (BPM)** — estimated from the track.
- For each scale: **primary + alternate fingerings**, and a **▶ Play** button
  that synthesizes the scale (Web Audio API) with a synced note highlight.

## Pages

Everything runs on your Mac, and your phone reaches it over Tailscale.

- **Practice** (`/`, `templates/practice.html`) lists your saved songs and shows
  the fingering charts, scale playback and trumpet line.
- **Fingerings by key** (`/keys`, `templates/keys.html`, `static/keys.js`): no song
  needed. Pick a key and scale to see the fingering of every note in it across the
  trumpet's range. The key can be a trumpet (written) key or a concert key.
- **Play a melody** (`/play`, `templates/play.html`, `static/play.js`): play a tune on
  another instrument, or sing it, near the microphone. Each note shows up as you play
  it, with its trumpet fingering. If the tune doesn't fit the trumpet's range it's moved
  by octaves, and you can move it yourself. Tap a note to change its pitch, remove it or
  add one beside it (arrow keys, Delete, Enter and Cmd-Z work too). Name a melody
  and save it to open it again from any of your devices.
- **Add a song** (`/add`, `templates/index.html`): paste a YouTube link →
  **Analyze** → **💾 Save**. This works from your phone too; the Mac does the work.

Songs and melodies are saved in `data/songs.db`, a SQLite file that git ignores. It's the only
copy, so include it in your backups. Shared rendering/playback code lives in
`static/shared.js`; styling in `static/styles.css`.

## From your phone (Tailscale)

With the app running, publish it to your own Tailscale devices once:

```bash
scripts/tailscale-serve.sh        # prints the https://<mac>.<tailnet>.ts.net:5443 address
scripts/tailscale-serve.sh off    # stop
```

Open that address on your phone with Tailscale connected. The address stays set up
across reboots, but the Mac has to be awake with the app running. It uses its own
https port, 5443 (`TRUMPET_HTTPS_PORT` to change it).

## Requirements

- Python 3.9+
- [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) and `ffmpeg` on your PATH
  (`brew install yt-dlp ffmpeg`)

## Setup

```bash
python3 -m venv venv
./venv/bin/pip install -r requirements.txt
```

`madmom` (the optional CNN key-detection backend) needs Cython available
*before* it builds, and doesn't support build isolation. If its install
fails, run:

```bash
./venv/bin/pip install "numpy<2" "Cython<3" wheel
./venv/bin/pip install --no-build-isolation madmom
```

The app works fine without it — the key-detection method picker just falls
back to "Krumhansl-Schmuckler" only.

## Run

```bash
./venv/bin/python app.py
```

Then open http://127.0.0.1:5001. Set `TRUMPET_PORT` to use another port, or
`TRUMPET_DEBUG=1` for Flask's debug mode while developing (turn it off when the app
is published on Tailscale, because it exposes a code console in the browser).

## How it works

- `audio.py` — downloads the first ~3 min of audio with `yt-dlp` and converts to WAV.
- `key_detection.py` — computes a chromagram with `librosa` and finds the best-fitting
  key via the Krumhansl-Schmuckler key-finding algorithm.
- `fingerings.py` — standard Bb-trumpet fingering chart + scale generation.
- `static/pitch.js` — hears a melody live in the browser (YIN pitch detection plus
  note splitting), fed by `static/mic-worklet.js`. The sound never leaves the device.
- `store.py` — saved songs and melodies in SQLite.
- `app.py` — Flask server for the pages and the `/api/songs` and `/api/melodies` APIs.

## Notes & limitations

- Key detection is statistical. It's reliable for clearly tonal music but can be
  off by a related key (e.g. relative major/minor) for ambiguous or heavily
  produced tracks. The confidence score reflects this.
- **Play a melody** hears one note at a time, not chords. Heavy echo or a held piano
  pedal makes notes overlap, which it can mishear; tap a wrong note to fix it.
- The microphone only works on `localhost` or an https address, so on your phone use the
  Tailscale one.
- Fingerings are the primary/standard ones; many notes have valid alternates.
- Range shown is the trumpet's practical written range (F#3–C6).
