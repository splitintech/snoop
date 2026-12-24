// Ported from ZipseLu/lmms-mcp src/lmms_mcp/theory.py at 7ebc3f48eae57199a31e3a80a42904889879216f (MIT).
// See THIRD_PARTY_NOTICES.md.
//
// Music theory helpers: pitches, scales, chords and the compact note notation.
// Times are in beats (quarter notes). Pitches are MIDI note numbers (C4 = 60, A4 = 69).

export class TheoryError extends Error {}

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const LETTER = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const PITCH_RE = /^([A-Ga-g])([#b♯♭]*)(-?\d+)$/;
const ROOT_RE = /^([A-G])([#b♯♭]*)/;

export const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonic_minor: [0, 2, 3, 5, 7, 8, 11],
  melodic_minor: [0, 2, 3, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  major_pentatonic: [0, 2, 4, 7, 9],
  minor_pentatonic: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
  whole_tone: [0, 2, 4, 6, 8, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  phrygian_dominant: [0, 1, 4, 5, 7, 8, 10],
  hungarian_minor: [0, 2, 3, 6, 7, 8, 11],
  japanese: [0, 1, 5, 7, 8],
};
const SCALE_ALIASES = {
  ionian: 'major', aeolian: 'minor', natural_minor: 'minor',
  pentatonic: 'major_pentatonic', min: 'minor', maj: 'major', m: 'minor',
};

// Chord quality -> semitone offsets from the root.
export const CHORDS = {
  '': [0, 4, 7], maj: [0, 4, 7], M: [0, 4, 7],
  m: [0, 3, 7], min: [0, 3, 7], '-': [0, 3, 7],
  dim: [0, 3, 6], aug: [0, 4, 8], '+': [0, 4, 8],
  5: [0, 7], sus2: [0, 2, 7], sus4: [0, 5, 7], sus: [0, 5, 7],
  6: [0, 4, 7, 9], m6: [0, 3, 7, 9],
  7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], M7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10], min7: [0, 3, 7, 10], mmaj7: [0, 3, 7, 11],
  dim7: [0, 3, 6, 9], m7b5: [0, 3, 6, 10], '7sus4': [0, 5, 7, 10],
  9: [0, 4, 7, 10, 14], maj9: [0, 4, 7, 11, 14], m9: [0, 3, 7, 10, 14],
  add9: [0, 4, 7, 14], madd9: [0, 3, 7, 14],
  11: [0, 4, 7, 10, 14, 17], m11: [0, 3, 7, 10, 14, 17],
  13: [0, 4, 7, 10, 14, 21], '7b9': [0, 4, 7, 10, 13], '7#9': [0, 4, 7, 10, 15],
};

const DURATION_LETTERS = { w: 4, h: 2, q: 1, e: 0.5, s: 0.25, t: 0.125 };

const accidental = acc => [...acc].reduce((sum, c) => sum + ('#♯'.includes(c) ? 1 : -1), 0);
const mod12 = n => ((n % 12) + 12) % 12;

// Pitch class (0-11) of a note name without octave, e.g. 'F#' -> 6.
export function pitchClass(name) {
  const text = String(name).trim();
  const normal = text.slice(0, 1).toUpperCase() + text.slice(1);
  const m = normal.match(ROOT_RE);
  if (!m || m[0].length !== text.length) throw new TheoryError(`Invalid note name '${name}' (expected e.g. C, F#, Bb)`);
  return mod12(LETTER[m[1]] + accidental(m[2]));
}

// 'C4', 'f#3', 'Bb2' or a MIDI number -> MIDI note number.
export function parsePitch(value) {
  if (typeof value === 'boolean') throw new TheoryError(`Invalid pitch: ${value}`);
  let midi;
  if (typeof value === 'number') midi = Math.round(value);
  else {
    const text = String(value).trim();
    if (/^-?\d+$/.test(text)) midi = Number(text);
    else {
      const m = text.match(PITCH_RE);
      if (!m) {
        throw new TheoryError(`Invalid pitch '${value}'. Use a note name with octave such as C4, F#3, Bb2 (C4 = MIDI 60) or a MIDI number 0-127.`);
      }
      midi = (Number(m[3]) + 1) * 12 + LETTER[m[1].toUpperCase()] + accidental(m[2]);
    }
  }
  if (!(midi >= 0 && midi <= 127)) throw new TheoryError(`Pitch ${JSON.stringify(value)} is outside the MIDI range 0-127`);
  return midi;
}

export const pitchName = midi => `${NOTE_NAMES[mod12(midi)]}${Math.floor(midi / 12) - 1}`;

export function scaleIntervals(scale) {
  let key = String(scale).trim().toLowerCase().replace(/[ -]/g, '_');
  key = SCALE_ALIASES[key] ?? key;
  if (!SCALES[key]) throw new TheoryError(`Unknown scale '${scale}'. Available: ${Object.keys(SCALES).sort().join(', ')}`);
  return SCALES[key];
}

// MIDI notes of a scale starting at root in octave (root included again at the top).
export function scaleNotes(root, scale = 'major', octave = 4, octaves = 1) {
  const base = (octave + 1) * 12 + pitchClass(root);
  const intervals = scaleIntervals(scale);
  const notes = [];
  for (let o = 0; o < octaves; o++) for (const i of intervals) notes.push(base + 12 * o + i);
  notes.push(base + 12 * octaves);
  return notes.filter(n => n >= 0 && n <= 127);
}

// Chord symbol -> MIDI notes. Supports C, Am, F#m7, Bbmaj7, Dsus4, G7/B and N.C.
export function parseChord(symbol, octave = 3) {
  const text = String(symbol).trim();
  if (['nc', 'n.c.', 'n.c', 'r', '-', 'rest'].includes(text.toLowerCase())) return [];
  const slash = text.indexOf('/');
  const main = slash < 0 ? text : text.slice(0, slash);
  const bass = slash < 0 ? '' : text.slice(slash + 1);
  const m = main.match(ROOT_RE);
  if (!m) throw new TheoryError(`Invalid chord symbol '${symbol}' (examples: C, Am, F#m7, Bbmaj7, G7/B)`);
  const rootPc = mod12(LETTER[m[1]] + accidental(m[2]));
  let quality = main.slice(m[0].length);
  if (!Object.hasOwn(CHORDS, quality)) {
    const alt = quality.toLowerCase();
    if (Object.hasOwn(CHORDS, alt) && quality !== 'M' && quality !== 'M7') quality = alt;
    else {
      throw new TheoryError(`Unknown chord quality '${quality}' in '${symbol}'. Supported: ` +
        Object.keys(CHORDS).sort().map(q => (q ? `'${q}'` : '(major)')).join(', '));
    }
  }
  const root = (octave + 1) * 12 + rootPc;
  let notes = CHORDS[quality].map(i => root + i);
  if (bass) {
    let bassNote = (octave + 1) * 12 + pitchClass(bass);
    while (bassNote >= notes[0]) bassNote -= 12;
    notes = [bassNote, ...notes.filter(n => n % 12 !== bassNote % 12 || n === notes[0])];
  }
  return notes.filter(n => n >= 0 && n <= 127);
}

// The inversion of notes closest to the previous chord (voice leading).
export function smoothVoicing(notes, previous) {
  if (!previous?.length || !notes.length) return notes;
  const target = previous.reduce((a, b) => a + b, 0) / previous.length;
  let best = notes, bestCost = Infinity;
  for (const shift of [-12, 0, 12]) {
    const base = notes.map(n => n + shift);
    for (let inv = 0; inv < base.length; inv++) {
      const candidate = [...base.slice(inv), ...base.slice(0, inv).map(n => n + 12)].sort((a, b) => a - b);
      for (const fix of [0, -12]) {
        const c = candidate.map(n => n + fix);
        if (Math.min(...c) < 0 || Math.max(...c) > 127) continue;
        const cost = Math.abs(c.reduce((a, b) => a + b, 0) / c.length - target);
        if (cost < bestCost) { best = c; bestCost = cost; }
      }
    }
  }
  return best;
}

// Duration in beats: a number ('0.5', '1/3') or a letter w h q e s t, optionally dotted.
export function parseDuration(text) {
  let value;
  if (typeof text === 'number') value = text;
  else {
    const s = String(text).trim().toLowerCase();
    const dots = s.length - s.replace(/\.+$/, '').length;
    const core = DURATION_LETTERS[s[0]] !== undefined ? s.replace(/\.+$/, '') : s;
    if (DURATION_LETTERS[core] !== undefined) {
      value = DURATION_LETTERS[core];
      let add = value;
      for (let i = 0; i < dots; i++) { add /= 2; value += add; }
    } else if (s.includes('/')) {
      const [num, den] = s.split('/');
      value = Number(num) / Number(den);
    } else {
      value = Number(s);
      if (s === '' || Number.isNaN(value)) {
        throw new TheoryError(`Invalid duration '${text}'. Use beats (1, 0.5, 1/3) or w h q e s (dotted: q.)`);
      }
    }
  }
  if (!(value > 0) || !Number.isFinite(value)) throw new TheoryError(`Duration must be positive, got ${JSON.stringify(text)}`);
  return value;
}

// A note in beats relative to the start of the target clip.
export const noteEvent = (pitch, start, length, velocity = 100, pan = 0) => ({ pitch, start, length, velocity, pan });

const TOKEN_RE = /\[[^\]]*\][^\s]*|\S+/g;

// The compact sequential notation: "C4:1 [C4 E4 G4]:2 r:0.5 E4:q.@120". A token without a
// duration reuses the previous one; | is ignored. Returns { events, end } in beats.
export function parseSequence(sequence, start = 0, velocity = 100, gate = 1) {
  const events = [];
  let pos = Number(start);
  let duration = 1;
  for (const token of String(sequence).replaceAll(',', ' ').match(TOKEN_RE) ?? []) {
    if ([...token].every(c => c === '|')) continue;
    let vel = velocity;
    let body = token;
    if (body.includes('@')) {
      const at = body.lastIndexOf('@');
      const velText = body.slice(at + 1);
      body = body.slice(0, at);
      vel = Math.trunc(Number(velText));
      if (velText === '' || Number.isNaN(vel)) throw new TheoryError(`Invalid velocity in token '${token}'`);
    }
    let pitches, durText;
    if (body.startsWith('[')) {
      const close = body.indexOf(']');
      if (close < 0) throw new TheoryError(`Unclosed chord in token '${token}'`);
      const rest = body.slice(close + 1);
      durText = rest.startsWith(':') ? rest.slice(1) : '';
      pitches = body.slice(1, close).split(/\s+/).filter(Boolean);
    } else {
      const colon = body.indexOf(':');
      pitches = [colon < 0 ? body : body.slice(0, colon)];
      durText = colon < 0 ? '' : body.slice(colon + 1);
    }
    if (durText) duration = parseDuration(durText);
    const rest = pitches.length === 1 && ['r', '-', '_', 'rest'].includes(pitches[0].toLowerCase());
    if (!rest) for (const p of pitches) events.push(noteEvent(parsePitch(p), pos, Math.max(duration * gate, 1 / 48), vel));
    pos += duration;
  }
  return { events, end: pos };
}

// Step-sequencer string -> velocities per sixteenth (0 = rest): x hit, X accent, o ghost,
// . - _ 0 rest, digits 1-9 scale the velocity. Spaces and | are ignored.
export function parseSteps(pattern) {
  const result = [];
  for (const ch of String(pattern)) {
    if (' |\t\n'.includes(ch)) continue;
    if (ch === 'x') result.push(100);
    else if (ch === 'X') result.push(130);
    else if (ch === 'o') result.push(55);
    else if ('.-_0'.includes(ch)) result.push(0);
    else if (/[1-9]/.test(ch)) result.push(Number(ch) * 14 + 4);
    else throw new TheoryError(`Invalid step character '${ch}' in '${pattern}'. Use x (hit), X (accent), o (ghost), . (rest); one character per 16th note.`);
  }
  if (!result.length) throw new TheoryError('Empty step pattern');
  return result;
}
