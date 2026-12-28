import tonejs from "@tonejs/midi";
import { parseMidi, writeMidi, type MidiEvent } from "midi-file";
import { parseSong, SONG_SCHEMA, type Key, type Expression, type MidiPart, type Note, type Song } from "@snoop/song";

const { Midi } = tonejs;

// Key signatures as MIDI stores them: sharps (positive) or flats (negative), plus major or minor.
const MAJOR_BY_SHARPS: Record<number, Key["tonic"]> = {
  [-7]: "B", [-6]: "Gb", [-5]: "Db", [-4]: "Ab", [-3]: "Eb", [-2]: "Bb", [-1]: "F",
  0: "C", 1: "G", 2: "D", 3: "A", 4: "E", 5: "B", 6: "F#", 7: "C#",
};
const MINOR_BY_SHARPS: Record<number, Key["tonic"]> = {
  [-7]: "Ab", [-6]: "Eb", [-5]: "Bb", [-4]: "F", [-3]: "C", [-2]: "G", [-1]: "D",
  0: "A", 1: "E", 2: "B", 3: "F#", 4: "C#", 5: "G#", 6: "D#", 7: "A#",
};
const MAJOR_SHARPS: Record<Key["tonic"], number> = {
  C: 0, "C#": 7, Db: -5, D: 2, "D#": -3, Eb: -3, E: 4, F: -1, "F#": 6, Gb: -6, G: 1, "G#": -4, Ab: -4, A: 3, "A#": -2, Bb: -2, B: 5,
};
const MINOR_SHARPS: Record<Key["tonic"], number> = {
  C: -3, "C#": 4, Db: 4, D: -1, "D#": 6, Eb: -6, E: 1, F: -4, "F#": 3, Gb: 3, G: -2, "G#": 5, Ab: -7, A: 0, "A#": 7, Bb: -5, B: 2,
};
/** @tonejs/midi names a key signature by its major key, whatever the mode. */
const TONEJS_KEYS = ["Cb", "Gb", "Db", "Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#"];

type Placed = { tick: number; order: number; event: Omit<MidiEvent, "deltaTime"> };

function toTrack(placed: Placed[], endTick: number): MidiEvent[] {
  const sorted = [...placed].sort((a, b) => a.tick - b.tick || a.order - b.order);
  const events: MidiEvent[] = [];
  let last = 0;
  for (const { tick, event } of sorted) {
    events.push({ ...event, deltaTime: tick - last } as MidiEvent);
    last = tick;
  }
  events.push({ type: "endOfTrack", meta: true, deltaTime: Math.max(0, endTick - last) } as MidiEvent);
  return events;
}

/**
 * A format 1 Standard MIDI File: track 0 holds tempo, meter and key; each MIDI part gets
 * its own named track with its channel and GM program. Audio parts are left out.
 */
export function songToMidi(song: Song, partIds?: string[], extras: {
  controls?: Record<string, { tick: number; controller: number; value: number }[]>;
  markers?: { tick: number; text: string }[];
} = {}): Uint8Array {
  const conductor: Placed[] = [{ tick: 0, order: 0, event: { type: "trackName", meta: true, text: song.title } as never }];
  for (const t of song.tempos) {
    conductor.push({ tick: t.tick, order: 1, event: { type: "setTempo", meta: true, microsecondsPerBeat: Math.round(60_000_000 / t.bpm) } as never });
  }
  for (const m of song.meters) {
    conductor.push({ tick: m.tick, order: 2, event: { type: "timeSignature", meta: true, numerator: m.numerator, denominator: m.denominator, metronome: 24, thirtyseconds: 8 } as never });
  }
  for (const k of song.keys) {
    const key = k.mode === "major" ? MAJOR_SHARPS[k.tonic] : MINOR_SHARPS[k.tonic];
    conductor.push({ tick: k.tick, order: 3, event: { type: "keySignature", meta: true, key, scale: k.mode === "major" ? 0 : 1 } as never });
  }

  for (const { tick, text } of extras.markers ?? []) {
    conductor.push({ tick, order: 4, event: { type: "marker", meta: true, text } as never });
  }
  const parts = song.parts.filter((p): p is MidiPart => p.kind === "midi" && (!partIds || partIds.includes(p.id)));
  const tracks = [toTrack(conductor, song.lengthTicks)];
  for (const part of parts) {
    const placed: Placed[] = [{ tick: 0, order: 0, event: { type: "trackName", meta: true, text: part.name } as never }];
    if (part.instrument.gmProgram !== undefined) {
      placed.push({ tick: 0, order: 1, event: { type: "programChange", channel: part.channel, programNumber: part.instrument.gmProgram } as never });
    }
    for (const event of part.expression ?? []) {
      const data = event.type === "cc" ?
        { type: "controller", channel: part.channel, controllerType: event.controller, value: event.value } :
        { type: "pitchBend", channel: part.channel, value: event.value };
      placed.push({ tick: event.tick, order: 1, event: data as Placed["event"] });
    }
    for (const { tick, controller, value } of extras.controls?.[part.id] ?? []) {
      if (![controller, value].every(n => Number.isInteger(n) && n >= 0 && n < 128) ||
          !Number.isSafeInteger(tick) || tick < 0 || tick > song.lengthTicks) throw new RangeError("Invalid MIDI controller event");
      placed.push({ tick, order: 1, event: { type: "controller", channel: part.channel, controllerType: controller, value } as never });
    }
    let end = song.lengthTicks;
    for (const note of part.notes) {
      placed.push({ tick: note.tick, order: 3, event: { type: "noteOn", channel: part.channel, noteNumber: note.pitch, velocity: note.velocity } as never });
      placed.push({ tick: note.tick + note.duration, order: 2, event: { type: "noteOff", channel: part.channel, noteNumber: note.pitch, velocity: 0 } as never });
      end = Math.max(end, note.tick + note.duration);
    }
    tracks.push(toTrack(placed, end));
  }
  return Uint8Array.from(writeMidi({ header: { format: 1, numTracks: tracks.length, ticksPerBeat: song.ppq }, tracks }));
}

function capturedBytes(event: MidiEvent): number[] {
  if (!("channel" in event)) throw Error("Unexpected capture meta event");
  const ch = event.channel;
  switch (event.type) {
    case "noteOff": return [(event.byte9 ? 0x90 : 0x80) | ch, event.noteNumber, event.velocity];
    case "noteOn": return [0x90 | ch, event.noteNumber, event.velocity];
    case "noteAftertouch": return [0xa0 | ch, event.noteNumber, event.amount];
    case "controller": return [0xb0 | ch, event.controllerType, event.value];
    case "programChange": return [0xc0 | ch, event.programNumber];
    case "channelAftertouch": return [0xd0 | ch, event.amount];
    case "pitchBend": {
      const bend = event.value + 8192;
      return [0xe0 | ch, bend & 127, bend >> 7];
    }
    default: throw Error("Unexpected capture channel event");
  }
}

/** Encode and verify one performance track so simultaneous cross-channel events retain wire order. */
export function capturedMidi(song: Song, events: { tick: number; bytes?: number[]; marker?: string }[], end: number) {
  const markers = events.flatMap((event) => event.marker ? [{ tick: event.tick, text: event.marker }] : []);
  const file = parseMidi(songToMidi(song, [], { markers }));
  const track: MidiEvent[] = [];
  let lastTick = 0;
  for (const { tick, bytes } of events) {
    if (!bytes) continue;
    const [status = 0, a = -1, b = 0] = bytes, kind = status >> 4, channel = status & 15;
    if (kind < 8 || kind > 14 || bytes.length !== ([12, 13].includes(kind) ? 2 : 3) ||
        !bytes.slice(1).every((v) => Number.isInteger(v) && v >= 0 && v < 128)) throw Error("Invalid capture message");
    if (!Number.isSafeInteger(tick) || tick < lastTick) throw Error("Invalid capture tick");
    const time = { channel, deltaTime: tick - lastTick };
    let value: MidiEvent;
    switch (kind) {
      case 8: value = { ...time, type: "noteOff", noteNumber: a, velocity: b }; break;
      case 9: value = { ...time, type: "noteOn", noteNumber: a, velocity: b }; break;
      case 10: value = { ...time, type: "noteAftertouch", noteNumber: a, amount: b }; break;
      case 11: value = { ...time, type: "controller", controllerType: a, value: b }; break;
      case 12: value = { ...time, type: "programChange", programNumber: a }; break;
      case 13: value = { ...time, type: "channelAftertouch", amount: a }; break;
      default: value = { ...time, type: "pitchBend", value: (b << 7) + a - 8192 };
    }
    track.push(value);
    lastTick = tick;
  }
  track.push({ type: "endOfTrack", meta: true, deltaTime: Math.max(0, end - lastTick) });
  file.tracks.push(track);
  file.header.numTracks = file.tracks.length;
  const encoded = Uint8Array.from(writeMidi(file, { useByte9ForNoteOff: false }));
  const decoded = parseMidi(encoded);
  const performance = decoded.tracks[1];
  if (decoded.header.ticksPerBeat !== song.ppq || !performance || performance.length !== track.length)
    throw Error("Original MIDI round trip changed the track layout");
  let cursor = 0;
  let tick = 0;
  for (const original of events) {
    if (!original.bytes) continue;
    const actual = performance[cursor++]!;
    tick += actual.deltaTime;
    const bytes = capturedBytes(actual);
    if (tick !== original.tick || bytes.length !== original.bytes.length ||
        bytes.some((value, i) => value !== original.bytes![i]))
      throw Error("Original MIDI round trip changed a channel event");
  }
  const final = performance[cursor]!;
  if (final.type !== "endOfTrack" || tick + final.deltaTime !== Math.max(end, lastTick))
    throw Error("Original MIDI round trip changed the final tick");
  return encoded;
}

function slugify(name: string, fallback: string, taken: Set<string>): string {
  let base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50);
  if (!base || !/^[a-z0-9]/.test(base)) base = fallback;
  let id = base;
  for (let i = 2; taken.has(id); i++) id = `${base}-${i}`;
  taken.add(id);
  return id;
}

export interface ImportOptions {
  id: string;
  title?: string;
}

/**
 * Reads a Standard MIDI File into a Snoop song: notes, tempo map, meters, keys, track names,
 * channels and programs. Channel controls and pitch bend are retained. Device-specific SysEx stays in the original. A file without a
 * tempo gets 120 BPM and without a meter gets 4/4, as the MIDI standard assumes.
 */
export function midiToSong(bytes: Uint8Array, options: ImportOptions): Song {
  // Tone derives the channel from note-on events, and groups controllers
  // by number. Recover original channel and same-tick wire order even on
  // expression-only tracks. Use the same channel/program partitions.
  const raw=parseMidi(bytes);
  const lanes=raw.tracks.flatMap(track=>{
    const groups=new Map<string,{channel:number; expression:Expression[]}>();
    const programs=new Uint8Array(16);
    let tick=0;
    for(const e of track){
      tick+=e.deltaTime;
      if(!("channel" in e))continue;
      if(e.type==="programChange") programs[e.channel]=e.programNumber;
      const key=e.channel+"/"+programs[e.channel];
      const lane=groups.get(key)??{channel:e.channel,expression:[] as Expression[]};
      groups.set(key,lane);
      if(e.type==="controller")lane.expression.push({tick,type:"cc",controller:e.controllerType,value:e.value});
      if(e.type==="pitchBend")lane.expression.push({tick,type:"bend",value:e.value});
    }
    return groups.size?[...groups.values()]:[{channel:0,expression:[] as Expression[]}];
  });
  const midi = new Midi(bytes);
  const offset=lanes.length-midi.tracks.length;
  if(offset<0 || offset>1)throw Error("Cannot verify MIDI track layout");
  const header = midi.header;
  const ppq = header.ppq;

  const tempos = header.tempos.map((t) => ({ tick: t.ticks, bpm: Math.round(t.bpm * 1000) / 1000 }));
  if (tempos[0]?.tick !== 0) tempos.unshift({ tick: 0, bpm: 120 });
  const meters = header.timeSignatures.map((m) => ({
    tick: m.ticks,
    numerator: m.timeSignature[0] ?? 4,
    denominator: (m.timeSignature[1] ?? 4) as 1 | 2 | 4 | 8 | 16 | 32,
  }));
  if (meters[0]?.tick !== 0) meters.unshift({ tick: 0, numerator: 4, denominator: 4 });
  const keys: Key[] = [];
  for (const k of header.keySignatures) {
    const sharps = TONEJS_KEYS.indexOf(k.key) - 7;
    const minor = k.scale === "minor";
    const tonic = (minor ? MINOR_BY_SHARPS : MAJOR_BY_SHARPS)[sharps];
    if (tonic && keys.at(-1)?.tick !== k.ticks) keys.push({ tick: k.ticks, tonic, mode: minor ? "minor" : "major" });
  }

  const taken = new Set<string>();
  const parts: MidiPart[] = [];
  let end = 0;
  midi.tracks.forEach((track, i) => {
    const {channel,expression}=lanes[i+offset]!;
    if (!track.notes.length && !expression.length) return;
    const notes: Note[] = track.notes.map((n) => ({
      tick: n.ticks,
      duration: Math.max(1, n.durationTicks),
      pitch: n.midi,
      velocity: Math.min(127, Math.max(1, Math.round(n.velocity * 127))),
    }));
    for (const n of notes) end = Math.max(end, n.tick + n.duration);
    end = Math.max(end, expression.at(-1)?.tick ?? 0);
    const drums = channel === 9;
    parts.push({
      id: slugify(track.name, `track-${i + 1}`, taken),
      name: track.name || `Track ${i + 1}`,
      kind: "midi",
      channel,
      ...(expression.length ? { expression } : {}),
      instrument: drums ? { drums: true, gmProgram: track.instrument.number } : { gmProgram: track.instrument.number },
      notes,
    });
  });

  const lastMeter = meters.at(-1)!;
  const barTicks = (lastMeter.numerator * ppq * 4) / lastMeter.denominator;
  const lengthTicks = Math.max(barTicks, Math.ceil(end / barTicks) * barTicks);

  return parseSong({
    schema: SONG_SCHEMA,
    id: options.id,
    title: options.title ?? (header.name || options.id),
    ppq,
    tempos,
    meters,
    keys,
    lengthTicks,
    parts,
  });
}

export interface QuantizeOptions {
  /** Grid size in ticks, for example ppq / 4 for sixteenths. */
  grid: number;
  /** 1 snaps to the grid, 0 leaves notes alone. Default 1. */
  strength?: number;
}

/** Moves note starts toward the nearest grid line. Durations are kept. Returns new notes. */
export function quantize(notes: Note[], { grid, strength = 1 }: QuantizeOptions): Note[] {
  if (!Number.isInteger(grid) || grid < 1) throw new RangeError("grid must be a positive whole number of ticks");
  const amount = Math.min(1, Math.max(0, strength));
  return notes.map((note) => {
    const target = Math.round(note.tick / grid) * grid;
    return { ...note, tick: Math.max(0, Math.round(note.tick + (target - note.tick) * amount)) };
  });
}
