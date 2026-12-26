/* Play a melody: the microphone hears a tune on any instrument, and the page
   shows how to finger it on trumpet. Pitch detection is in pitch.js; all of it
   runs in the browser, so no sound is sent or saved. */

const STORAGE_KEY = 'trumpet.melody';
const PHRASE_GAP = 0.7;      // seconds of silence that start a new line
const LONGEST_REST = 1;      // longer pauses are shortened on playback
const LOWEST_WRITTEN = 54;   // F#3
const HIGHEST_WRITTEN = 84;  // C6
const MAX_OCTAVES = 4;
const MAX_UNDO = 100;
const NEW_NOTE_MIN = 0.2;    // seconds an added note lasts, copied from its neighbour
const NEW_NOTE_MAX = 0.8;

// Sharps or flats in each major key, by pitch class.
const KEY_ACCIDENTALS = [0, 5, 2, 3, 4, 1, 6, 1, 4, 3, 2, 5];

const listenBtn = document.getElementById('listenBtn');
const listenbar = document.getElementById('listenbar');
const levelEl = document.getElementById('level');
const nowEl = document.getElementById('now');
const statusEl = document.getElementById('status');
const resultsEl = document.getElementById('results');
const legendEl = document.getElementById('legend');

const saveForm = document.getElementById('saveForm');
const titleEl = document.getElementById('title');
const saveBtn = document.getElementById('saveBtn');
const saveNote = document.getElementById('saveNote');
const savedEl = document.getElementById('saved');

const validNotes = notes => Array.isArray(notes)
  && notes.every(n => n && [n.midi, n.start, n.end].every(Number.isFinite));

// Just what's worth storing, always in the same order so it can be compared.
const melodyData = ({ notes, octaves }) => ({
  notes: notes.map(({ midi, start, end }) => ({ midi, start, end })),
  octaves: Number.isInteger(octaves) ? octaves : null,
});

// The draft is kept in this browser, so a reload doesn't lose unsaved work.
function loadDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (validNotes(draft.notes)) {
      return { ...melodyData(draft), id: draft.id || null, title: draft.title || '' };
    }
  } catch (_) { /* nothing kept, or not readable */ }
  return { notes: [], octaves: null, id: null, title: '' };
}

function saveDraft() {
  try {
    localStorage.setItem(STORAGE_KEY,
      JSON.stringify({ ...melodyData(melody), id: melody.id, title: melody.title }));
  } catch (_) { /* private browsing: it just won't be there next time */ }
}

// The melody on screen.
// notes: concert pitch, [{ midi, start, end }] in seconds.
// octaves: how far to move the melody, or null to fit it to the trumpet.
// id: the saved melody this is, or null. title: its name, as typed.
const melody = loadDraft();
let selected = -1;    // index of the note being edited
let undoStack = [];   // earlier versions, for Undo; new notes start it afresh
let mic = null;       // { stream, ctx, tracker, ... } while listening
let saved = null;     // melodies saved on the Mac, or null until they're loaded
let saving = false;
let switches = 0;     // counts changes to a different melody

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
  renderSaveForm();
  legendEl.hidden = notes.length === 0;
  listenBtn.textContent = mic ? 'Stop listening' : (notes.length ? 'Keep adding notes' : 'Start listening');
  if (!notes.length) {
    resultsEl.innerHTML = undoStack.length
      ? '<p class="cleared">No notes left. <button type="button" class="quiet-btn" data-do="undo">Undo</button></p>' : '';
    return;
  }

  const octaves = currentOctaves();
  const names = gridNames(spellingKey(notes), 'major', 'Major (Ionian)');
  const phrases = [];
  const trumpetNotes = notes.map(n => trumpetNote(n.midi, octaves, names));
  notes.forEach((n, i) => {
    if (i === 0 || n.start - notes[i - 1].end > PHRASE_GAP) phrases.push([]);
    phrases[phrases.length - 1].push(noteCard(trumpetNotes[i], trumpetNotes[i].concert));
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
      <button type="button" class="quiet-btn" data-do="undo"${undoStack.length ? '' : ' disabled'}>Undo</button>
      <button type="button" class="quiet-btn" data-do="clear">New melody</button>
    </div>
    ${phrases.map(cards => `<div class="keygrid phrase">${cards.join('')}</div>`).join('')}
    ${selected >= 0 ? noteBar(trumpetNotes[selected]) : ''}`;
  noteCards().forEach((card, i) => {
    card.classList.toggle('selected', i === selected);
    card.setAttribute('aria-pressed', i === selected);
  });

  if (mic) {
    const current = trumpetNotes[trumpetNotes.length - 1];
    nowEl.innerHTML = noteCard(current, current.concert, { tag: 'div' });
    const cards = noteCards();
    const last = cards[cards.length - 1];
    last.classList.toggle('active', mic.sounding);
    last.scrollIntoView({ block: 'nearest' });
  }
}

const noteCards = () => resultsEl.querySelectorAll('.note');

// The bar for changing the selected note. It sticks to the bottom of the
// screen, so it stays in reach in a long melody.
function noteBar(n) {
  const button = (action, text, label = '', off = false) =>
    `<button type="button" class="quiet-btn" data-do="${action}"${label ? ` aria-label="${label}"` : ''}${off ? ' disabled' : ''}>${text}</button>`;
  return `<div class="notebar" role="group" aria-label="Edit ${pretty(n.name)}${n.octave}">
    <div class="pitch">
      ${button('octaveDown', '−8ve', 'Down an octave', !canMove(-12))}
      ${button('lower', '−½', 'Down a half step', !canMove(-1))}
      <strong>${pretty(n.name)}<span class="noct">${n.octave}</span></strong>
      ${button('higher', '+½', 'Up a half step', !canMove(1))}
      ${button('octaveUp', '+8ve', 'Up an octave', !canMove(12))}
    </div>
    <div class="noteedits">
      ${button('before', 'Add before')}
      ${button('after', 'Add after')}
      ${button('remove', 'Remove', 'Remove note')}
      ${button('undo', 'Undo', '', !undoStack.length)}
      ${button('done', 'Done')}
    </div>
  </div>`;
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
      undoStack = [];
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
      saveDraft();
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
  saveDraft();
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

// switched: the next step replaces the melody with a different one.
function remember(switched = false) {
  if (switched) switches++;
  undoStack.push(JSON.stringify({ ...melody, selected, switched }));
  if (undoStack.length > MAX_UNDO) undoStack.shift();
}

// Each returns true if the edited note should be heard.
const edits = {
  up() { melody.octaves = currentOctaves() + 1; },
  down() { melody.octaves = currentOctaves() - 1; },
  higher() { return movePitch(1); },
  lower() { return movePitch(-1); },
  octaveUp() { return movePitch(12); },
  octaveDown() { return movePitch(-12); },
  before() { return addNote(0); },
  after() { return addNote(1); },
  remove() {
    pinOctaves();
    const [gone] = melody.notes.splice(selected, 1);
    const before = melody.notes[selected - 1];
    // Fill the hole, or it would look like a pause and split the line.
    if (before && gone.start - before.end <= PHRASE_GAP) before.end = gone.end;
    selected = Math.min(selected, melody.notes.length - 1);
  },
  clear() {
    melody.notes = [];
    melody.octaves = null;
    melody.id = null;
    melody.title = '';
    selected = -1;
  },
};

// Editing one note shouldn't make the whole melody refit to another octave.
function pinOctaves() { melody.octaves = currentOctaves(); }

function movePitch(semitones) {
  pinOctaves();
  melody.notes[selected].midi += semitones;
  return true;
}

// Copies the selected note to just before (0) or after (1) it, and moves the
// rest of the melody along to make room.
function addNote(side) {
  pinOctaves();
  const { midi, start, end } = melody.notes[selected];
  const length = Math.min(NEW_NOTE_MAX, Math.max(NEW_NOTE_MIN, end - start));
  const at = side ? end : start;
  selected += side;
  melody.notes.slice(selected).forEach(n => { n.start += length; n.end += length; });
  melody.notes.splice(selected, 0, { midi, start: at, end: at + length });
  return true;
}

// Can the selected note move this far? Never further out of range.
function canMove(semitones) {
  const written = melody.notes[selected].midi + 2 + currentOctaves() * 12 + semitones;
  return semitones > 0 ? written <= HIGHEST_WRITTEN : written >= LOWEST_WRITTEN;
}

function runEdit(action) {
  stopMelody();
  let heard = false;
  if (action === 'undo') {
    if (!undoStack.length) return;
    const past = JSON.parse(undoStack.pop());
    melody.notes = past.notes;
    melody.octaves = past.octaves;
    selected = past.selected;
    // Only undoing a clear or an open goes back to a different melody. Undoing
    // an edit made before saving must not forget that it's saved.
    if (past.switched) {
      switches++;
      melody.id = past.id;
      melody.title = past.title;
      if (saved && !savedCopy()) melody.id = null;  // deleted in the meantime
    }
  } else {
    remember(action === 'clear');
    heard = edits[action]();
  }
  saveDraft();
  render();
  renderSaved();
  showSaveNote('');
  const card = noteCards()[selected];
  if (card) card.scrollIntoView({ block: 'nearest' });
  if (heard) playNote(card);
}

function selectNote(index) {
  stopMelody();
  selected = index;
  render();
  const card = noteCards()[index];
  if (!card) return;
  card.focus({ preventScroll: true });
  card.scrollIntoView({ block: 'nearest' });
  playNote(card);
}

resultsEl.addEventListener('click', e => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const index = [...noteCards()].indexOf(btn);
  const action = btn.dataset.do;
  stopListening();  // or it would hear its own playback; this redraws the page
  if (index >= 0) { selectNote(index); return; }
  if (action === 'play') { togglePlay(document.getElementById('melodyPlay')); return; }
  if (action === 'done') { closeEditor(); return; }
  runEdit(action);
  const same = `[data-do="${action}"]:not(:disabled)`;
  const next = resultsEl.querySelector(`.notebar ${same}`) || resultsEl.querySelector(same)
    || noteCards()[selected] || resultsEl.querySelector('[data-do="undo"]:not(:disabled)') || listenBtn;
  next.focus({ preventScroll: true });
});

function closeEditor() {
  const index = selected;
  selected = -1;
  render();
  noteCards()[index].focus({ preventScroll: true });
}

const KEY_EDITS = {
  ArrowUp: 'higher', ArrowDown: 'lower', Delete: 'remove', Backspace: 'remove', Enter: 'after',
};
const KEY_DISTANCE = { higher: 1, lower: -1, octaveUp: 12, octaveDown: -12 };

document.addEventListener('keydown', e => {
  if (mic || !resultsEl.contains(document.activeElement)) return;
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    runEdit('undo');
    (noteCards()[selected] || resultsEl.querySelector('button:not(:disabled)') || listenBtn).focus({ preventScroll: true });
    return;
  }
  if (selected < 0 || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Escape') { closeEditor(); return; }
  // The rest act on the selected card, and leave other buttons' keys alone.
  if (document.activeElement !== noteCards()[selected]) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    const index = selected + (e.key === 'ArrowRight' ? 1 : -1);
    if (melody.notes[index]) selectNote(index);
    return;
  }
  let action = KEY_EDITS[e.key];
  if (!action) return;
  if (e.repeat && (action === 'after' || action === 'remove')) { e.preventDefault(); return; }
  if (e.shiftKey && action === 'higher') action = 'octaveUp';
  if (e.shiftKey && action === 'lower') action = 'octaveDown';
  e.preventDefault();
  if (KEY_DISTANCE[action] && !canMove(KEY_DISTANCE[action])) return;
  runEdit(action);
  (noteCards()[selected] || resultsEl.querySelector('[data-do="undo"]') || listenBtn).focus({ preventScroll: true });
});

/* ---------------- Saving on the Mac ---------------- */

const savedCopy = () => (saved || []).find(m => m.id === melody.id);

// Is there anything here that the saved copy doesn't have?
function unsaved() {
  const copy = savedCopy();
  return !copy || copy.title !== melody.title.trim()
    || JSON.stringify(melodyData(copy.data)) !== JSON.stringify(melodyData(melody));
}

function renderSaveForm() {
  saveForm.hidden = melody.notes.length === 0 || mic !== null;
  if (titleEl.value.trim() !== melody.title.trim()) titleEl.value = melody.title;
  const changed = unsaved();
  saveBtn.disabled = saving || !changed;
  saveBtn.textContent = saving ? 'Saving…'
    : !changed ? 'Saved' : (melody.id ? 'Save changes' : 'Save melody');
}

function showSaveNote(text, isError) {
  saveNote.className = isError ? 'savenote error' : 'savenote';
  saveNote.textContent = text;
}

const shortDate = iso => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

function renderSaved() {
  savedEl.hidden = !saved || saved.length === 0;
  if (savedEl.hidden) return;
  savedEl.querySelector('ul').innerHTML = saved.map(m => {
    const count = m.data.notes.length;
    const current = m.id === melody.id;
    return `<li${current ? ' class="current"' : ''}>
      <button type="button" class="opensaved" data-open="${escapeHtml(m.id)}"${current ? ' aria-current="true"' : ''}>
        <span class="savedname">${escapeHtml(m.title)}</span>
        <span class="savedinfo">${count} note${count === 1 ? '' : 's'}, ${shortDate(m.updated_at)}</span>
      </button>
      <button type="button" class="quiet-btn" data-delete="${escapeHtml(m.id)}" aria-label="Delete ${escapeHtml(m.title)}">Delete</button>
    </li>`;
  }).join('');
}

async function refreshSaved() {
  try {
    saved = (await Melodies.list()).filter(m => m.data && validNotes(m.data.notes));
    // Deleted from another device: what's on screen is unsaved again.
    if (melody.id && !savedCopy()) { melody.id = null; saveDraft(); }
    renderSaved();
    renderSaveForm();
  } catch (err) {
    showStatus(err.message, true);
  }
}

saveForm.addEventListener('submit', async e => {
  e.preventDefault();
  if (saving || !unsaved()) return;
  if (!melody.title.trim()) {
    melody.title = `Melody from ${new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
  }
  const { id } = melody;
  const during = switches;
  const body = { title: melody.title.trim(), data: melodyData(melody) };
  saving = true;
  showSaveNote('');
  renderSaveForm();
  try {
    const row = await (id ? Melodies.update(id, body) : Melodies.save(body));
    saved = [row, ...(saved || []).filter(m => m.id !== row.id)];
    if (!id && switches === during) melody.id = row.id;
    showSaveNote('Saved on your Mac.');
  } catch (err) {
    if (err.status === 404) {  // deleted from another device
      saved = (saved || []).filter(m => m.id !== id);
      if (melody.id === id) melody.id = null;
    }
    showSaveNote(err.message, true);
  }
  saving = false;
  saveDraft();
  renderSaved();
  renderSaveForm();
});

titleEl.addEventListener('input', () => {
  melody.title = titleEl.value;
  showSaveNote('');
  saveDraft();
  renderSaveForm();
});

function openSaved(row) {
  stopListening();
  stopMelody();
  const losing = melody.notes.length > 0 && unsaved();
  if (melody.notes.length) remember(true); else switches++;
  Object.assign(melody, melodyData(row.data), { id: row.id, title: row.title });
  selected = -1;
  saveDraft();
  render();
  renderSaved();
  showSaveNote(losing ? 'Your last melody wasn’t saved. Press Undo to go back to it.' : '');
  saveForm.scrollIntoView({ block: 'start' });
  document.getElementById('melodyPlay').focus({ preventScroll: true });
}

savedEl.addEventListener('click', async e => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const row = saved.find(m => m.id === (btn.dataset.open || btn.dataset.delete));
  if (!row) return;
  if (btn.dataset.open) { openSaved(row); return; }
  if (!confirm(`Delete “${row.title}”? This can’t be undone.`)) return;
  btn.disabled = true;
  try {
    await Melodies.remove(row.id);
    saved = saved.filter(m => m.id !== row.id);
    if (melody.id === row.id) { melody.id = null; saveDraft(); }
    renderSaved();
    renderSaveForm();
    (savedEl.querySelector('.opensaved') || listenBtn).focus({ preventScroll: true });
  } catch (err) {
    btn.disabled = false;
    showStatus(err.message, true);
    statusEl.scrollIntoView({ block: 'nearest' });
  }
});

listenBtn.addEventListener('click', () => { if (mic) stopListening(); else startListening(); });
window.addEventListener('pagehide', stopListening);

render();
refreshSaved();
