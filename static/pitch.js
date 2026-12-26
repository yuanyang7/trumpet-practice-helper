/* Turns the sound of one instrument into notes, live. No DOM or Web Audio in
   here: feed MelodyTracker samples and it reports concert-pitch MIDI notes.
   One note at a time (a melody, not chords). */

const DETECT_RATE = 24000;   // about what we downsample to; plenty for pitch
const LOWEST_HZ = 38;        // just under a bass guitar's low E
const HIGHEST_HZ = 2200;     // just over C7
const YIN_THRESHOLD = 0.15;  // how periodic a frame must be to count as a pitch

const HOP_SEC = 0.01;
const MIN_LEVEL = 0.0015;    // below this it's silence, whatever its pitch
const CONFIRM_SEC = 0.06;    // a pitch has to hold this long to become a note
const RELEASE_SEC = 0.08;    // and be gone this long to end one
const HOLD_SEMITONES = 0.7;  // vibrato and slightly bent notes stay one note
const ATTACK_RISE = 1.6;     // a jump in level this big is a new attack

/* YIN pitch detection (de Cheveigné & Kawahara, 2002) on the start of `buf`.
   Returns { hz, clarity }, or null when the sound has no clear pitch. */
function detectPitch(buf, rate, scratch) {
  const maxLag = Math.floor(rate / LOWEST_HZ);
  const minLag = Math.floor(rate / HIGHEST_HZ);
  const size = buf.length - maxLag - 1;
  const d = scratch;
  let sum = 0;
  d[0] = 1;
  let found = 0;
  for (let lag = 1; lag <= maxLag; lag++) {
    let diff = 0;
    for (let i = 0; i < size; i++) {
      const x = buf[i] - buf[i + lag];
      diff += x * x;
    }
    sum += diff;
    d[lag] = sum > 0 ? diff * lag / sum : 1;
    // The first dip under the threshold is the period; stop once it's passed.
    if (found && d[lag] > d[lag - 1]) break;
    if (lag > minLag && d[lag] < YIN_THRESHOLD) found = lag;
  }
  if (!found || found >= maxLag) return null;
  const a = d[found - 1], b = d[found], c = d[found + 1];
  const curve = a - 2 * b + c;
  const lag = found + (curve > 0 ? (a - c) / (2 * curve) : 0);
  return { hz: rate / lag, clarity: 1 - b };
}

/* Feed it blocks of samples with push(). Callbacks:
     onNote(note)     a note started: { midi, start, end }
     onNoteEnd(note)  the same object, with its final `end`
     onFrame({ level, midi })  every ~10 ms; midi is null when there's no pitch
   Times are in seconds since the first sample. */
class MelodyTracker {
  constructor(sampleRate, { onNote, onNoteEnd, onFrame } = {}) {
    this.step = Math.max(1, Math.round(sampleRate / DETECT_RATE));
    this.rate = sampleRate / this.step;
    this.hop = Math.round(this.rate * HOP_SEC);
    const maxLag = Math.floor(this.rate / LOWEST_HZ);
    this.frame = new Float32Array(maxLag + 1 + Math.round(this.rate * 0.03));
    this.scratch = new Float32Array(maxLag + 2);
    this.filled = 0;
    this.time = 0;
    this.acc = 0;
    this.accCount = 0;
    this.levels = [];
    this.note = null;
    this.candidate = null;
    this.lastPitched = 0;
    this.onNote = onNote || (() => {});
    this.onNoteEnd = onNoteEnd || (() => {});
    this.onFrame = onFrame || (() => {});
  }

  push(samples) {
    for (let i = 0; i < samples.length; i++) {
      // Averaging neighbours is a good enough low-pass for this.
      this.acc += samples[i];
      if (++this.accCount < this.step) continue;
      this.frame[this.filled++] = this.acc / this.step;
      this.acc = 0;
      this.accCount = 0;
      if (this.filled === this.frame.length) {
        this.analyzeFrame();
        this.frame.copyWithin(0, this.hop);
        this.filled -= this.hop;
        this.time += this.hop / this.rate;
      }
    }
  }

  finish() {
    if (this.note) this.endNote(this.lastPitched);
    this.candidate = null;
  }

  analyzeFrame() {
    const n = Math.round(this.rate * 0.03);
    let energy = 0;
    // Level of the newest 30 ms, so attacks show up right away.
    for (let i = this.frame.length - n; i < this.frame.length; i++) energy += this.frame[i] ** 2;
    const level = Math.sqrt(energy / n);
    const now = this.time + this.frame.length / this.rate;
    const pitch = level > MIN_LEVEL ? detectPitch(this.frame, this.rate, this.scratch) : null;
    const midi = pitch ? 69 + 12 * Math.log2(pitch.hz / 440) : null;
    this.onFrame({ level, midi });

    // A new attack: much louder than the quietest moment of the last 60 ms.
    const attacked = level > MIN_LEVEL * 2 && this.levels.length > 0
      && level > Math.min(...this.levels) * ATTACK_RISE;
    this.levels.push(level);
    if (this.levels.length > 6) this.levels.shift();
    if (attacked && (!this.attackAt || now - this.attackAt > 0.1)) this.attackAt = now;

    if (midi === null) {
      if (this.note && now - this.lastPitched > RELEASE_SEC) this.endNote(this.lastPitched);
      if (this.candidate && now - this.candidate.last > 0.03) this.candidate = null;
      return;
    }
    this.lastPitched = now;

    const note = this.note;
    const reattacked = note && this.attackAt > note.attack + 0.1;
    if (note && !reattacked && Math.abs(midi - note.midi) < HOLD_SEMITONES) {
      this.candidate = null;
      return;
    }

    const cand = this.candidate;
    if (!cand || Math.abs(midi - cand.midi) > 0.5) {
      this.candidate = { midi, sum: midi, count: 1, since: now, last: now };
      return;
    }
    cand.last = now;
    cand.sum += midi;
    cand.count++;
    cand.midi = cand.sum / cand.count;
    if (now - cand.since < CONFIRM_SEC) return;

    this.candidate = null;
    if (note) this.endNote(cand.since);
    this.note = {
      midi: Math.round(cand.midi), start: cand.since, end: now,
      attack: Math.max(this.attackAt || 0, cand.since),
    };
    this.onNote(this.note);
  }

  endNote(end) {
    this.note.end = Math.max(end, this.note.start);
    this.onNoteEnd(this.note);
    this.note = null;
  }
}

if (typeof module !== 'undefined') module.exports = { MelodyTracker, detectPitch };
