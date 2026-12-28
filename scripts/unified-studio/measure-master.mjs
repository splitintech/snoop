// Disposable end-to-end measurement using generated calibration noise.
// No MIDI playback, model access, live sessions, or owner approval on a real song.
import assert from "node:assert/strict";
import { createHost } from "@snoop/host";
import { join, dirname } from "node:path";
import { mkdir, mkdtemp, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { wave, createRevision, readRevision } from "@snoop/song";
import { digest } from "@splitin/spiderman-core";
import { defaults, link2, newSong } from "../../packages/host/dist/studio/model.js";
import { available, collect, masterPlayback } from "../../packages/host/dist/studio/returns.js";
import { bindingFile } from "../../packages/host/dist/studio/repository.js";
import { hash } from "../../packages/host/dist/transfers.js";
const root = await mkdtemp(join(tmpdir(), "snoop-unified-measurement-"));
console.error("Private measurement folder", root);
const aliases = ["garageband", "lmms", "mpc"];
const song = newSong(defaults.parse({ layout: "beat", bars: 1, bpm: 120 }), "calibration", "Calibration");
song.parts = aliases.map((id) => ({ ...song.parts[0], id, name: id + " fixture" }));
await mkdir(join(root, song.id));
const peers = Object.fromEntries(aliases.map((app) => [app, { identity: digest(app), name: app, tracks: [] }]));
const links = link2.parse({ version: 2, id: crypto.randomUUID(), peers, links: [] });
const { dir } = await available(root, song.id);
const rows = [],
  references = {},
  mix = Buffer.alloc(96000 * 4);
let seed = 2567;
for (const app of aliases) {
  const buf = Buffer.alloc(mix.length);
  for (let i = 0; i < mix.length; i += 2) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const v = (seed >>> 20) - 2048;
    buf.writeInt16LE(v, i);
    mix.writeInt16LE(mix.readInt16LE(i) + v, i);
  }
  const file = app + ".wav";
  references[app] = app + "-ref.wav";
  rows.push({ part: app, state: "include", file, app, startFrames: 0, latency: 0 });
  for (const path of [file, references[app]]) await writeFile(join(dir, path), wave(buf), { flag: "wx" });
}
await writeFile(join(dir, "mix.wav"), wave(mix), { flag: "wx" });
const result = await collect(root, { song, revision: 1 }, links, {
  rows,
  references,
  mix: "mix.wav",
  confirm: true,
  inventory: (await available(root, song.id)).inventory,
});
await createRevision({ songsDir: root, song: result.song, files: [...result.files, bindingFile(result.links)] });
const base = await readRevision(root, song.id, 1);
const host = await createHost({
  ephemeral: true,
  env: {
    HOME: process.env.HOME,
    PATH: process.env.PATH,
    TMPDIR: process.env.TMPDIR,
    SNOOP_SONGS_DIR: root,
    SNOOP_STATE_DIR: join(root, "state"),
  },
});
try {
  const d = host.dispatcher,
    ref = { songId: song.id, revision: 1 };
  const plan = await d.submit("snoop_master_review", ref);
  assert.equal(plan.state, "succeeded", plan.message);
  const { review, settings, lanes } = plan.result;
  assert.equal(lanes.length, 3);
  const proposal = await d.submit("snoop_master", { ...ref, review, settings });
  assert.equal(proposal.state, "awaiting_approval", proposal.message);
  let r = await d.approve(proposal.id, proposal.inputDigest);
  for (let i = 0; r.state === "running" && i < 1200; i++) {
    await wait(50);
    r = await d.status(r.id);
  }
  assert.equal(r.state, "succeeded", r.message);
  const o = r.result;
  assert.equal(hash(await readFile(o.path)), o.sha256);
  const receipt = JSON.parse(await readFile(o.receipt, "utf8"));
  assert.equal(receipt.review, review);
  const inventory = JSON.parse(await readFile(join(dirname(o.path), "transfer.json"), "utf8"));
  for (const f of inventory.files) {
    const bytes = await readFile(join(dirname(o.path), f.path));
    assert.equal(bytes.length, f.bytes);
    assert.equal(hash(bytes), f.sha256);
  }
  assert.equal((await masterPlayback(base, o.delivery, o.sha256)).song.parts.length, 1);
  assert.equal(o.reconstruction.diagnostic.peak, 0);
  console.log(
    JSON.stringify({
      kind: "calibration-only",
      sources: lanes.length,
      measured: o.measured,
      frames: o.frames,
      verified: inventory.files.length,
      sha256: o.sha256,
    }),
  );
} finally {
  await host.close();
}
