/* Play a melody: the microphone hears a tune on any instrument, and the page
   shows how to finger it on trumpet. Pitch detection is in pitch.js; all of it
   runs in the browser, so no sound is sent or saved. */

const STORAGE_KEY = 'trumpet.melody';
const PHRASE_GAP = 0.7;      // seconds of silence that start a new line
const LONGEST_REST = 1;      // longer pauses are shortened on playback
const LOWEST_WRITTEN = 54;   // F#3
const HIGHEST_WRITTEN = 84;  // C6
const MAX_OCTAVES = 4;

// Sharps or flats in each major key, by pitch class.
const KEY_ACCIDENTALS = [0, 5, 2, 3, 4, 1, 6, 1, 4, 3, 2, 5];

const listenBtn = document.getElementById('listenBtn');
const listenbar = document.getElementById('listenbar');
const levelEl = document.getElementById('level');
const nowEl = document.getElementById('now');
const statusEl = document.getElementById('status');
const resultsEl = document.getElementById('results');
const legendEl = document.getElementById('legend');

// notes: concert pitch, [{ midi, start, end }] in seconds.
// octaves: how far to move the melody, or null to fit it to the trumpet.
const melody = load();
let selected = -1;    // index of the tapped note
let cleared = null;   // what "Clear" removed, until the next note
let mic = null;       // { stream, ctx, tracker, ... } while listening

function load() {
  try {
    const { notes, octaves } = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (notes.every(n => [n.midi, n.start, n.end].every(Number.isFinite))) {
      return { notes, octaves: Number.isInteger(octaves) ? octaves : null };
    }
  } catch (_) { /* nothing saved, or not readable */ }
  return { notes: [], octaves: null };
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      notes: melody.notes.map(({ midi, start, end }) => ({ midi, start, end })),
      octaves: melody.octaves,
    }));
  } catch (_) { /* private browsing: it just won't be there next time */ }
}

/* ---------------- Fitting the melody to the trumpet ---------------- */

const reachable = written => written >= LOWEST_WRITTEN && written <= HIGHEST_WRITTEN;

// The smallest octave move that puts the most notes in the trumpet's range.
function fitOctaves(notes) {
  let best = 0;
  let bestCount = -1;
  for (const octaves of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
    const count = notes.filter(n => reachable(n.midi + 2 + octaves * 12)).length;
    if (count > bestCount) { best = octaves; bestCount = count; }
  }
  return best;
}

const currentOctaves = () => (melody.octaves === null ? fitOctaves(melody.notes) : melody.octaves);

// The major key (as written for trumpet) that most of the melody sits in, used
// to choose between sharps and flats. A minor key shares its relative major's.
function spellingKey(notes) {
  let best = 0;
  let bestScore = -Infinity;
  for (let tonic = 0; tonic < 12; tonic++) {
    const pcs = scalePcs(tonic, 'Major (Ionian)');
    const inKey = notes.filter(n => pcs.has((n.midi + 2) % 12)).length;
    const score = inKey - KEY_ACCIDENTALS[tonic] / 100;
    if (score > bestScore) { best = tonic; bestScore = score; }
  }
  return best;
}

// Everything a note card needs, for a concert pitch.
function trumpetNote(midi, octaves, names) {
  const written = midi + 2 + octaves * 12;
  const pc = ((written % 12) + 12) % 12;
  const pitchOctave = Math.floor(written / 12) - 1;
  const [valves, alternates] = fingeringFor(pc, pitchOctave);
  const { name, shift, concert } = names[pc];
  return { pc, pitchOctave, valves, alternates, name, concert, octave: printedOctave(pc, pitchOctave, shift) };
}

/* ---------------- Rendering ---------------- */

function octaveText(octaves) {
  if (octaves === 0) return 'As played';
  const n = Math.abs(octaves);
  return `${n} octave${n > 1 ? 's' : ''} ${octaves > 0 ? 'up' : 'down'}`;
}

function render() {
  const { notes } = melody;
  legendEl.hidden = notes.length === 0;
  listenBtn.textContent = mic ? 'Stop listening' : (notes.length ? 'Keep adding notes' : 'Start listening');
  if (!notes.length) {
    resultsEl.innerHTML = cleared
      ? '<p class="cleared">Melody cleared. <button type="button" class="quiet-btn" data-do="undo">Undo clear</button></p>' : '';
    return;
  }

  const octaves = currentOctaves();
  const names = gridNames(spellingKey(notes), 'major', 'Major (Ionian)');
  const phrases = [];
  notes.forEach((n, i) => {
    if (i === 0 || n.start - notes[i - 1].end > PHRASE_GAP) phrases.push([]);
    const note = trumpetNote(n.midi, octaves, names);
    phrases[phrases.length - 1].push(noteCard(note, note.concert));
  });
  const missing = notes.filter(n => !reachable(n.midi + 2 + octaves * 12)).length;

  resultsEl.innerHTML = `
    <div class="keyhead">
      <div>
        <h2>Your melody on trumpet</h2>
        <p>${notes.length} note${notes.length > 1 ? 's' : ''}${missing ? `, ${missing} outside the trumpet’s range` : ''}</p>
      </div>
      ${mic ? '' : '<button type="button" class="play-btn" id="melodyPlay" data-do="play">▶ Play</button>'}
    </div>
    <div class="melodytools"${mic ? ' hidden' : ''}>
      <div class="octaves" role="group" aria-label="Octave">
        <button type="button" class="quiet-btn" data-do="down" aria-label="Move down an octave"${octaves <= -MAX_OCTAVES ? ' disabled' : ''}>−</button>
        <span>${octaveText(octaves)}</span>
        <button type="button" class="quiet-btn" data-do="up" aria-label="Move up an octave"${octaves >= MAX_OCTAVES ? ' disabled' : ''}>+</button>
      </div>
      <button type="button" class="quiet-btn" data-do="remove" id="removeBtn" disabled>Remove note</button>
      <button type="button" class="quiet-btn" data-do="clear">Clear melody</button>
    </div>
    ${phrases.map(cards => `<div class="keygrid phrase">${cards.join('')}</div>`).join('')}`;
  select(selected);

  if (mic) {
    const current = trumpetNote(notes[notes.length - 1].midi, octaves, names);
    nowEl.innerHTML = noteCard(current, current.concert, { tag: 'div' });
    const cards = noteCards();
    const last = cards[cards.length - 1];
    last.classList.toggle('active', mic.sounding);
    last.scrollIntoView({ block: 'nearest' });
  }
}

const noteCards = () => resultsEl.querySelectorAll('.note');

function select(index) {
  selected = index;
  noteCards().forEach((card, i) => {
    card.classList.toggle('selected', i === index);
    card.setAttribute('aria-pressed', i === index);
  });
  const btn = document.getElementById('removeBtn');
  if (btn) btn.disabled = index < 0;
}

function showStatus(text, isError) {
  statusEl.className = isError ? 'status error' : 'status';
  statusEl.textContent = text;
}

/* ---------------- Listening ---------------- */

const MIC_ERRORS = {
  NotAllowedError: 'The microphone is blocked. Allow it for this site in your browser’s settings, then press the button again.',
  NotFoundError: 'No microphone found. Connect one, then press the button again.',
  NotReadableError: 'Another app is using the microphone. Close it, then press the button again.',
};

async function startListening() {
  stopMelody();
  if (!navigator.mediaDevices || !window.AudioWorkletNode) {
    showStatus('The browser only allows the microphone on a secure address. On your phone, open the https address from Tailscale.', true);
    return;
  }
  const session = mic = { sounding: false, heard: false, level: 0 };
  selected = -1;
  render();
  listenBtn.classList.add('listening');
  showStatus('Waiting for the microphone…');
  try {
    // Voice clean-up treats instruments as background noise, so turn it off.
    session.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    if (mic !== session) { release(session); return; }
    session.ctx = new (window.AudioContext || window.webkitAudioContext)();
    await session.ctx.audioWorklet.addModule('/static/mic-worklet.js');
    await session.ctx.resume();
    if (mic !== session) { release(session); return; }
  } catch (err) {
    release(session);
    if (mic !== session) return;
    stopListening();
    showStatus(MIC_ERRORS[err.name] || `Couldn’t start the microphone (${err.message}). Press the button to try again.`, true);
    return;
  }

  // Notes added to an earlier melody start a new phrase after it.
  const { notes } = melody;
  const offset = notes.length ? notes[notes.length - 1].end + LONGEST_REST : 0;
  session.tracker = new MelodyTracker(session.ctx.sampleRate, {
    onNote(n) {
      cleared = null;
      session.sounding = true;
      session.heard = true;
      showStatus('');
      session.entry = { midi: n.midi, start: offset + n.start, end: offset + n.end };
      melody.notes.push(session.entry);
      render();
    },
    onNoteEnd(n) {
      session.sounding = false;
      session.entry.end = offset + n.end;
      noteCards().forEach(c => c.classList.remove('active'));
      save();
    },
    onFrame({ level }) { session.level = Math.max(level, session.level * 0.9); },
  });
  const tap = new AudioWorkletNode(session.ctx, 'mic-tap');
  tap.port.onmessage = e => { if (mic === session) session.tracker.push(e.data); };
  session.ctx.createMediaStreamSource(session.stream).connect(tap);
  tap.connect(session.ctx.destination);  // silent; some browsers skip nodes that lead nowhere
  session.stream.getAudioTracks()[0].addEventListener('ended', () => {
    if (mic !== session) return;
    stopListening();
    showStatus('The microphone was disconnected. Press the button to go on.', true);
  });
  session.hintTimer = setTimeout(() => {
    if (!session.heard) showStatus('No notes yet. Play closer to the microphone, one note at a time.');
  }, 6000);

  listenbar.classList.add('listening');
  levelEl.hidden = false;
  nowEl.hidden = false;
  nowEl.innerHTML = '<p>Play the first note</p>';
  showStatus('Listening…');
  drawLevel();
}

function drawLevel() {
  if (!mic) return;
  // -60 dB to -10 dB fills the bar.
  const db = 20 * Math.log10(mic.level || 1e-6);
  const amount = Math.min(1, Math.max(0, (db + 60) / 50));
  levelEl.firstElementChild.style.transform = `scaleX(${amount.toFixed(3)})`;
  requestAnimationFrame(drawLevel);
}

function release(session) {
  clearTimeout(session.hintTimer);
  if (session.stream) session.stream.getTracks().forEach(t => t.stop());
  if (session.ctx && session.ctx.state !== 'closed') session.ctx.close();
}

function stopListening() {
  if (!mic) return;
  const session = mic;
  if (session.tracker) session.tracker.finish();
  mic = null;
  release(session);
  listenbar.classList.remove('listening');
  listenBtn.classList.remove('listening');
  levelEl.hidden = true;
  nowEl.hidden = true;
  showStatus('');
  save();
  render();
}

/* ---------------- Playback, at the pitch the trumpet will sound ---------------- */

async function playMelody(btn) {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  const token = ++playToken;
  btn.classList.add('playing');
  btn.textContent = '■ Stop';
  await audioCtx.resume();
  if (token !== playToken) return;

  const octaves = currentOctaves();
  const cards = noteCards();
  const t0 = audioCtx.currentTime + 0.05;
  let at = 0;
  melody.notes.forEach((n, i) => {
    const next = melody.notes[i + 1];
    const length = Math.max(0.12, n.end - n.start);
    playTone(440 * Math.pow(2, (n.midi + octaves * 12 - 69) / 12), t0 + at, length);
    setTimeout(() => {
      if (token !== playToken) return;
      cards.forEach((c, j) => c.classList.toggle('active', j === i));
      cards[i].scrollIntoView({ block: 'nearest' });
    }, at * 1000 + 50);
    at += length + (next ? Math.min(LONGEST_REST, Math.max(0, next.start - n.end)) : 0);
  });
  setTimeout(() => { if (token === playToken) stopMelody(); }, at * 1000 + 200);
}

function stopMelody() {
  stopPlayback();
  const btn = document.getElementById('melodyPlay');
  if (btn) { btn.classList.remove('playing'); btn.textContent = '▶ Play'; }
}

/* ---------------- Controls ---------------- */

function togglePlay(btn) {
  const wasPlaying = btn.classList.contains('playing');
  stopMelody();
  if (!wasPlaying) playMelody(btn);
}

const edits = {
  up() { melody.octaves = currentOctaves() + 1; },
  down() { melody.octaves = currentOctaves() - 1; },
  remove() {
    const [gone] = melody.notes.splice(selected, 1);
    const before = melody.notes[selected - 1];
    // Fill the hole, or it would look like a pause and split the line.
    if (before && gone.start - before.end <= PHRASE_GAP) before.end = gone.end;
    selected = Math.min(selected, melody.notes.length - 1);
  },
  clear() {
    cleared = { notes: melody.notes, octaves: melody.octaves };
    melody.notes = [];
    melody.octaves = null;
    selected = -1;
  },
  undo() {
    Object.assign(melody, cleared);
    cleared = null;
  },
};

resultsEl.addEventListener('click', e => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const index = [...noteCards()].indexOf(btn);
  stopListening();  // or it would hear its own playback; this redraws the page
  if (index >= 0) {
    if (document.querySelector('#melodyPlay.playing')) stopMelody();
    select(index);
    noteCards()[index].focus({ preventScroll: true });
    playNote(noteCards()[index]);
    return;
  }
  const action = btn.dataset.do;
  if (action === 'play') {
    togglePlay(document.getElementById('melodyPlay'));
    return;
  }
  stopMelody();
  edits[action]();
  save();
  render();
  const next = resultsEl.querySelector(`[data-do="${action}"]:not(:disabled)`)
    || resultsEl.querySelector('[data-do="undo"]') || listenBtn;
  next.focus({ preventScroll: true });
});

listenBtn.addEventListener('click', () => { if (mic) stopListening(); else startListening(); });
window.addEventListener('pagehide', stopListening);

render();
