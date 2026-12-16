import assert from "node:assert/strict";
import { test } from "node:test";
import tonejs from "@tonejs/midi";
import { demoSong, type MidiPart } from "@snoop/song";
import { midiToSong, quantize, songToMidi } from "../src/index.js";

test("a song survives a round trip through a Standard MIDI File", () => {
  const song = demoSong();
  const bytes = songToMidi(song);
  assert.equal(Buffer.from(bytes.slice(0, 4)).toString("latin1"), "MThd");
  const back = midiToSong(bytes, { id: song.id });
  assert.equal(back.title, song.title);
  assert.equal(back.ppq, song.ppq);
  assert.deepEqual(back.tempos, song.tempos);
  assert.deepEqual(back.meters, song.meters);
  assert.deepEqual(back.keys, song.keys);
  assert.equal(back.lengthTicks, song.lengthTicks);
  assert.deepEqual(back.parts.map((p) => p.id), ["drums", "bass", "chords"]);
  for (const [i, part] of back.parts.entries()) {
    const original = song.parts[i] as MidiPart;
    const copy = part as MidiPart;
    assert.equal(copy.channel, original.channel);
    assert.equal(copy.instrument.gmProgram, original.instrument.gmProgram);
    const sort = (notes: MidiPart["notes"]) => [...notes].sort((a, b) => a.tick - b.tick || a.pitch - b.pitch);
    assert.deepEqual(sort(copy.notes), sort(original.notes), part.id);
  }
  assert.equal((back.parts[0] as MidiPart).instrument.drums, true);
});

test("only the chosen parts are written", () => {
  const back = midiToSong(songToMidi(demoSong(), ["bass"]), { id: "only-bass" });
  assert.deepEqual(back.parts.map((p) => p.id), ["bass"]);
});

test("a file without tempo or meter gets 120 BPM and 4/4, and track names become unique ids", () => {
  const midi = new tonejs.Midi();
  for (const name of ["Lead Synth", "Lead Synth", ""]) {
    const track = midi.addTrack();
    track.name = name;
    track.addNote({ midi: 60, ticks: 0, durationTicks: 240, velocity: 0.5 });
  }
  midi.header.tempos = [];
  midi.header.timeSignatures = [];
  const song = midiToSong(midi.toArray(), { id: "imported", title: "Imported" });
  assert.deepEqual(song.tempos, [{ tick: 0, bpm: 120 }]);
  assert.deepEqual(song.meters, [{ tick: 0, numerator: 4, denominator: 4 }]);
  assert.deepEqual(song.parts.map((p) => p.id), ["lead-synth", "lead-synth-2", "track-3"]);
  assert.equal(song.lengthTicks, song.ppq * 4);
});

test("quantize moves starts toward the grid by the chosen strength", () => {
  const notes = [{ tick: 130, duration: 100, pitch: 60, velocity: 90 }, { tick: 50, duration: 100, pitch: 62, velocity: 90 }];
  assert.deepEqual(quantize(notes, { grid: 120 }).map((n) => n.tick), [120, 0]);
  assert.deepEqual(quantize(notes, { grid: 120, strength: 0.5 }).map((n) => n.tick), [125, 25]);
  assert.deepEqual(quantize(notes, { grid: 120, strength: 0 }).map((n) => n.tick), [130, 50]);
  assert.equal(notes[0]!.tick, 130, "input is not changed");
  assert.throws(() => quantize(notes, { grid: 0 }));
});

test("key signatures survive a round trip in every major and minor key", () => {
  const canonical = {
    major: ["C", "G", "D", "A", "E", "B", "F#", "C#", "F", "Bb", "Eb", "Ab", "Db", "Gb"],
    minor: ["A", "E", "B", "F#", "C#", "G#", "D#", "A#", "D", "G", "C", "F", "Bb", "Eb", "Ab"],
  } as const;
  for (const mode of ["major", "minor"] as const) {
    for (const tonic of canonical[mode]) {
      const song = { ...demoSong(), keys: [{ tick: 0, tonic, mode }] };
      assert.deepEqual(midiToSong(songToMidi(song), { id: "k" }).keys, [{ tick: 0, tonic, mode }], `${tonic} ${mode}`);
    }
  }
  const enharmonic = { ...demoSong(), keys: [{ tick: 0, tonic: "Db" as const, mode: "minor" as const }] };
  assert.deepEqual(midiToSong(songToMidi(enharmonic), { id: "k" }).keys, [{ tick: 0, tonic: "C#", mode: "minor" }]);
});
