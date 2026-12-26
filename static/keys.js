/* Fingerings by key: pick a key, see every note of it on the trumpet. No song
   needed. Uses the fingering chart and playback in shared.js. */

const SCALE_LABELS = {
  'Major (Ionian)': 'major',
  'Natural Minor (Aeolian)': 'natural minor',
  'Harmonic Minor': 'harmonic minor',
  'Melodic Minor (asc)': 'melodic minor',
  'Major Pentatonic': 'major pentatonic',
  'Minor Pentatonic': 'minor pentatonic',
  'Blues': 'blues',
  'Chromatic': 'chromatic',
};

const LOWEST_MIDI = 54;   // written F#3
const HIGHEST_MIDI = 84;  // written C6

const pretty = name => name[0] + name.slice(1).replace('#', '♯').replace('b', '♭');

// Every playable note of the scale, grouped into rows that start on the tonic.
function keyRows(tonicPc, scaleName, names, baseOctave) {
  const formula = SCALE_FORMULAS[scaleName];
  const rows = [];
  for (let octave = 2; octave <= 6; octave++) {
    const tonicMidi = (octave + 1) * 12 + tonicPc;
    const notes = [];
    formula.forEach((semitones, step) => {
      const midi = tonicMidi + semitones;
      if (midi < LOWEST_MIDI || midi > HIGHEST_MIDI) return;
      const pc = midi % 12;
      const pitchOctave = Math.floor(midi / 12) - 1;
      const [valves, alternates] = fingeringFor(pc, pitchOctave);
      notes.push({
        step, pc, pitchOctave, valves, alternates,
        name: names[step].name,
        octave: Math.floor((midi - names[step].shift) / 12) - 1,
      });
    });
    if (notes.length) rows.push({ rel: octave - baseOctave, notes });
  }
  return rows;
}

const ROW_LABELS = { '-2': 'Lowest', '-1': 'Lower', '0': 'Main octave', '1': 'Higher', '2': 'Highest' };

function noteCard(n, concertName) {
  const fingering = n.valves.length ? `valves ${n.valves.join(' and ')}` : 'open, no valves';
  const alt = n.alternates.map(v => v.join('-')).join(' or ');
  const valves = [1, 2, 3].map(v =>
    `<span class="valve${n.valves.includes(v) ? ' on' : ''}">${v}</span>`).join('');
  const hint = n.valves.length === 0 ? 'open' : (alt ? `or ${alt}` : '');
  const label = `${pretty(n.name)}${n.octave}, ${fingering}${alt ? `, or valve ${alt}` : ''}, sounds ${pretty(concertName)}`;
  return `<button type="button" class="note${n.step === 0 ? ' tonic' : ''}"
      data-pc="${n.pc}" data-oct="${n.pitchOctave}" aria-label="${label}"
      style="--col:${n.step + 1};--col-narrow:${n.step % 6 + 1};--row-narrow:${Math.floor(n.step / 6) + 1}">
    <span class="nname">${pretty(n.name)}<span class="noct">${n.octave}</span></span>
    <span class="concert"><span class="sounds">sounds </span><b>${pretty(concertName)}</b></span>
    <span class="valves">${valves}</span>
    <span class="hint">${hint}</span>
  </button>`;
}

const keyForm = document.getElementById('keyForm');
const rootsEl = document.getElementById('roots');
const scaleEl = document.getElementById('scale');
const state = readUrl();

function readUrl() {
  const q = new URLSearchParams(location.search);
  const mode = q.get('mode') === 'minor' ? 'minor' : 'major';
  const pc = SEMITONES[q.get('key')];
  const scale = q.get('scale');
  return {
    pc: pc === undefined ? 0 : pc,
    mode,
    scale: SCALES_FOR_MODE[mode].includes(scale) ? scale : SCALES_FOR_MODE[mode][0],
    concert: q.get('as') === 'concert',
  };
}

function writeUrl() {
  const q = new URLSearchParams({ key: tonicName(state.pc, state.mode), mode: state.mode });
  if (state.scale !== SCALES_FOR_MODE[state.mode][0]) q.set('scale', state.scale);
  if (state.concert) q.set('as', 'concert');
  history.replaceState(null, '', '?' + q);
}

function renderControls() {
  SHARP_NAMES.forEach((_, pc) => {
    const name = tonicName(pc, state.mode);
    rootsEl.querySelector(`[data-root="${pc}"]`).textContent =
      name === 'F#' ? 'F♯/G♭' : pretty(name);
  });
  scaleEl.innerHTML = SCALES_FOR_MODE[state.mode].map(s =>
    `<option value="${s}"${s === state.scale ? ' selected' : ''}>${SCALE_LABELS[s]}</option>`).join('');
  keyForm.elements.root.value = String(state.pc);
  keyForm.elements.mode.value = state.mode;
  keyForm.elements.as.value = state.concert ? 'concert' : 'trumpet';
}

function renderKey() {
  stopPlayback();
  const { mode, scale } = state;
  const writtenPc = state.concert ? transposeForTrumpet(state.pc) : state.pc;
  const concertPc = (writtenPc + 10) % 12;
  const names = spellScale(writtenPc, mode, scale);
  const concertNames = spellScale(concertPc, mode, scale);
  // Ab to B start low, as in most scale books; from Ab4 up they'd run very high.
  const baseOctave = writtenPc >= 8 ? 3 : BASE_OCTAVE;

  // Read by playSelectedScale() in shared.js.
  window._scaleTonic = writtenPc;
  window._scaleMode = mode;
  window._selectedScale = scale;
  window._scaleOctave = baseOctave;

  const rows = keyRows(writtenPc, scale, names, baseOctave).map(row => `
    <section class="keyrow${row.rel === 0 ? ' main' : ''}">
      <h3>${ROW_LABELS[row.rel]}</h3>
      <div class="keygrid">${row.notes.map(n => noteCard(n, concertNames[n.step].name)).join('')}</div>
    </section>`).join('');

  document.getElementById('results').innerHTML = `
    <div class="keyhead">
      <div>
        <h2>${pretty(tonicName(writtenPc, mode))} ${SCALE_LABELS[scale]}</h2>
        <p>On trumpet. Sounds as ${pretty(tonicName(concertPc, mode))} on a piano.</p>
      </div>
      <button type="button" class="play-btn" id="scalePlay">▶ Play</button>
    </div>
    <div class="keyrows${scale === 'Chromatic' ? ' wide' : ''}" style="--cols:${names.length}">${rows}</div>`;
}

rootsEl.innerHTML = SHARP_NAMES.map((_, pc) =>
  `<label><input type="radio" name="root" value="${pc}"><span data-root="${pc}"></span></label>`).join('');

keyForm.addEventListener('submit', e => e.preventDefault());
keyForm.addEventListener('change', () => {
  const f = keyForm.elements;
  state.pc = Number(f.root.value);
  state.mode = f.mode.value;
  state.concert = f.as.value === 'concert';
  const options = SCALES_FOR_MODE[state.mode];
  state.scale = options.includes(f.scale.value) ? f.scale.value : options[0];
  renderControls();
  renderKey();
  writeUrl();
});

wirePlayback();
renderControls();
renderKey();
