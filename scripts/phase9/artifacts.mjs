import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { createRevision, decodeAudio, readRevision, verifyRevision, wave, RATE, tickToSeconds } from "@snoop/song";
import { midiToSong, songToMidi } from "@snoop/midi";
import { checkStems } from "../../packages/host/dist/transfers.js";

export const sha = (data) => createHash("sha256").update(data).digest("hex");
import { operations } from "../../apps/desktop/qualification.mjs";
export { operations };
export async function seed(root, id) {
  await createRevision({
    songsDir: root,
    expectedLatest: null,
    song: {
      schema: "snoop.song/1",
      id,
      title: "Eight bars",
      ppq: 480,
      tempos: [{ tick: 0, bpm: 120 }],
      meters: [{ tick: 0, numerator: 4, denominator: 4 }],
      lengthTicks: 15360,
      parts: [],
    },
  });
}
export function argsFor(i, songId, port, project) {
  const ref = (revision) => ({ songId, revision });
  return [
    { ...ref(1), port, durationSeconds: 16, grid: 120 },
    ref(2),
    { ...ref(2), expected: project },
    { ...ref(3), format: "stems" },
    ref(3),
  ][i];
}
const notes = (song) => song.parts.filter((p) => p.kind === "midi").reduce((n, p) => n + p.notes.length, 0);
export function checkTake(raw, port) {
  assert.equal(raw.port, port);
  assert.equal(raw.bpm, 120);
  assert.equal(raw.overflow, false);
  assert.equal(raw.disconnected, false);
  assert.ok(raw.durationSeconds >= 15.95 && raw.durationSeconds < 16.75, "Expected eight bars at 120 BPM");
  let previous = 0;
  const bars = new Set();
  for (const e of raw.events) {
    assert.ok(e.seconds >= previous && e.seconds <= raw.durationSeconds);
    previous = e.seconds;
    if ((e.bytes[0] & 240) === 144 && e.bytes[2] > 0 && e.seconds < 16) bars.add(Math.floor(e.seconds / 2));
  }
  assert.equal(bars.size, 8, "Play a note in each of the eight bars");
  return bars.size;
}

// Seal inputs immediately after each handoff. Re-check the same bytes after
// the owner has imported the MPC bundle, including files outside revisions.
export async function verifier(directory, songId, port) {
  const root = await realpath(directory);
  const frozen = new Map();
  const result = {};
  let step = 0,
    project,
    source,
    combined,
    bundleFolder;
  async function file(path, expected) {
    const name = await realpath(path);
    assert.ok(name.startsWith(root + sep), "Evidence file outside the private session");
    const info = await stat(name);
    assert.ok(info.isFile() && info.size > 0 && info.size <= 512 * 1024 * 1024);
    const data = await readFile(name);
    const digest = sha(data);
    if (expected !== undefined) assert.equal(digest, expected);
    if (frozen.has(path)) assert.equal(digest, frozen.get(path), "An original changed");
    frozen.set(path, digest);
    return data;
  }
  const json = async (path) => JSON.parse(await file(path));
  async function revision(n) {
    const rev = await readRevision(root, songId, n);
    assert.equal(rev.manifest.parent, n === 1 ? null : n - 1);
    await file(join(rev.dir, "manifest.json"));
    for (const f of rev.manifest.files) await file(join(rev.dir, f.path), f.sha256);
    assert.equal((await verifyRevision(root, songId, n)).ok, true);
    return rev;
  }
  async function transfer(path, target, n, song) {
    const doc = await json(path);
    assert.equal(doc.songId, songId);
    assert.equal(doc.revision, n);
    assert.equal(doc.target, target);
    assert.deepEqual(doc.omitted, []);
    assert.deepEqual(
      doc.parts,
      song.parts.map((p) => p.id),
    );
    for (const f of doc.files) assert.equal((await file(f.path, f.sha256)).length, f.bytes);
    const midi = await file(resolve(path, "../sequence.mid"));
    assert.equal(sha(midi), sha(songToMidi(song, doc.parts)));
    assert.equal(notes(midiToSong(midi, { id: "sequence" })), notes(song));
    return doc.result;
  }
  const initial = await revision(1);
  assert.equal(initial.song.parts.length, 0);
  return {
    get project() {
      return project;
    },
    get bundleFolder() {
      return bundleFolder;
    },
    async advance(op, path) {
      assert.equal(op, operations[step], "Unexpected workflow order");
      if (step === 0) {
        const r = await revision(2);
        source = r.song;
        const take = join(r.dir, "takes");
        for (const [copy, name] of [
          ["raw.json", songId + ".json"],
          ["original.mid", songId + ".mid"],
          ["groove.mid", songId + "-groove.mid"],
        ])
          await file(join(root, "akai", name), sha(await file(join(take, copy))));
        result.bars = checkTake(await json(join(take, "raw.json")), port);
        result.midiNotes = notes(source);
        assert.ok(result.midiNotes >= 8);
        for (const name of ["original.mid", "groove.mid"])
          assert.equal(notes(midiToSong(await file(join(take, name)), { id: "check" })), result.midiNotes);
        result.midiParts = source.parts.length;
      } else if (step === 1) {
        const sent = await transfer(path, "garageband", 2, source);
        assert.ok(sent.project.name && sent.opened === resolve(path, "../sequence.mid"));
        project = { name: sent.project.name, path: sent.project.path ?? null };
        result.projectDigest = sha(JSON.stringify(project));
      } else if (step === 2) {
        const r = await revision(3);
        combined = r.song;
        const dir = join(r.dir, "source");
        const original = await json(join(dir, "garageband.json"));
        const check = await json(join(dir, "check.json"));
        assert.deepEqual(check.expected, project, "GarageBand identity changed");
        assert.equal(original.restored, true);
        assert.equal(check.check?.verified, true, "Unverified GarageBand reconstruction");
        await file(join(original.dir, "manifest.json"), sha(await file(join(dir, "garageband.json"))));
        assert.equal(sha(await file(original.mix)), sha(await file(join(dir, "mix.wav"))));
        const parts = combined.parts.filter((p) => p.kind === "audio");
        assert.deepEqual(
          combined.parts.filter((p) => p.kind === "midi"),
          source.parts,
        );
        assert.equal(parts.length, original.stems.length);
        assert.ok(parts.length > 0 && parts.length <= 2, "Use one or two audio tracks for MPC Beats");
        const mix = await decodeAudio(original.mix);
        assert.ok(mix.pcm.some(Boolean));
        for (const [i, s] of original.stems.entries()) {
          await file(s.original);
          await file(s.file, parts[i].sha256);
          const audio = await decodeAudio(join(r.dir, parts[i].file));
          assert.ok(audio.pcm.some(Boolean), "Silent GarageBand stem");
          assert.equal(audio.frames, mix.frames);
        }
        result.wavTracks = parts.length;
        result.wavFrames = mix.frames;
      } else if (step === 3) {
        const lmms = await transfer(path, "stems", 3, combined);
        const { mix, stems, attempts } = lmms.render;
        assert.equal(attempts?.length, 1, "Retain and investigate all failed renders before qualification");
        assert.equal(attempts[0].mix, mix);
        assert.deepEqual(attempts[0].stems, stems);
        assert.equal(attempts[0].check.verified, true);
        result.projectSha256 = sha(await file(lmms.project));
        assert.equal(lmms.audioTracks.length, result.wavTracks);
        assert.equal(
          lmms.readback.flatMap((t) => t.patterns).reduce((n, p) => n + p.notes, 0),
          result.midiNotes,
        );
        assert.equal(stems.length, lmms.readback.length);
        assert.ok(stems.length > result.wavTracks);
        assert.equal(new Set(stems).size, stems.length);
        for (const path of [mix, ...stems]) {
          await file(path);
          assert.ok((await decodeAudio(path)).pcm.some(Boolean), "Silent LMMS render");
        }
        const r = await revision(3);
        const inputs = [];
        for (const [i, part] of combined.parts.filter((p) => p.kind === "audio").entries()) {
          const track = lmms.audioTracks[i];
          assert.equal(track.id, part.id);
          const offset = Math.round(tickToSeconds(combined, part.startTick) * RATE);
          assert.equal(track.startFrame, offset);
          const original = await decodeAudio(join(r.dir, part.file));
          await file(track.source, sha(wave(original.pcm, offset + original.frames, offset)));
          inputs.push(track.source);
        }
        const check = await checkStems(mix, stems, inputs);
        assert.equal(check.verified, true, JSON.stringify(check));
        result.stems = stems.length;
        result.frames = check.frames;
        result.residualDb = check.residualDb;
        result.sourceTracksChecked = inputs.length;
        result.sourceGaps = check.diagnostic.gaps.length;
        result.peakDifference = check.diagnostic.peak;
      } else {
        const mpc = await transfer(path, "mpc", 3, combined);
        assert.equal(mpc.parts.length, result.midiParts);
        assert.equal(mpc.audio.length, result.wavTracks);
        bundleFolder = mpc.folder;
        const bundle = await json(join(mpc.folder, "manifest.json"));
        assert.equal(bundle.sha256, mpc.sha256);
        await file(join(mpc.folder, mpc.midi), mpc.sha256);
        for (const [i, clip] of mpc.audio.entries()) {
          const path = join(mpc.folder, clip.file);
          await file(path, clip.sha256);
          const src = await decodeAudio(
            join(root, songId, "rev-003", combined.parts.filter((p) => p.kind === "audio")[i].file),
          );
          const aligned = await decodeAudio(path);
          assert.equal(clip.startFrame, 0);
          assert.equal(aligned.frames, mpc.frames);
          assert.ok(aligned.pcm.subarray(0, src.pcm.length).equals(src.pcm));
        }
        result.bundleDigest = sha(JSON.stringify(bundle));
      }
      step++;
    },
    async finish() {
      assert.equal(step, operations.length);
      for (const [path, digest] of frozen) await file(path, digest);
      return { ...result, originalFiles: frozen.size, originalsDigest: sha(JSON.stringify([...frozen.values()])) };
    },
  };
}
