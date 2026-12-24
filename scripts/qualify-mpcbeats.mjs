import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { wave, decodeAudio, RATE } from "@snoop/song";
import { createInterface } from "node:readline/promises";
import { measureProfile } from "./native-evidence.mjs";
import { mpcPerformance } from "./supervised.mjs";
import { qualify } from "./qualification.mjs";

await qualify("akai", async ({ call, live, root, report, blocked }) => {
  const { installed, running, version } = await call("mpcbeats_status");
  const modern = /^3\./.test(version ?? "");
  if (process.argv.includes("--mpc3") && !modern)
    return blocked("Select one installed MPC 3 bundle with MPC_BEATS_APP.");
  const maps = await call("mpcbeats_controller_map");
  report("MPC Beats", { installed, running, version, maps: maps.maps.length, mpkMiniIV: maps.mpkMiniIV });
  const parts = Object.fromEntries(
    Array.from({ length: 8 }, (_, i) => [
      "Part " + (i + 1),
      [{ note: 48 + i, start: i, length: 0.75, channel: i + 1 }],
    ]),
  );
  const { midi } = await call("akai_write_midi_file", { title: "Eight tracks", parts, bpm: 120 });
  const pcm = Buffer.alloc(RATE * 4);
  for (let frame = 0; frame < RATE; frame++) {
    const sample = Math.round(4000 * Math.sin((2 * Math.PI * 220 * frame) / RATE));
    pcm.writeInt16LE(sample, frame * 4);
    pcm.writeInt16LE(sample, frame * 4 + 2);
  }
  const path = join(root, "tone.wav");
  await writeFile(path, wave(pcm), { flag: "wx" });
  const bundle = await call("mpcbeats_export_bundle", {
    title: "Import",
    midi,
    audio: [{ path }, { path, startSeconds: 1 }],
  });
  assert.deepEqual(await readFile(join(bundle.folder, bundle.midi)), await readFile(midi));
  assert.equal(bundle.parts.length, 8);
  for (const item of bundle.audio) {
    const decoded = await decodeAudio(join(bundle.folder, item.file));
    assert.equal(decoded.frames, bundle.frames);
    assert.ok(decoded.pcm.subarray(0, item.startFrame * 4).every((b) => !b));
    assert.deepEqual(decoded.pcm.subarray(item.startFrame * 4, (item.startFrame + RATE) * 4), pcm);
  }
  const originals = [
    midi,
    path,
    join(bundle.folder, bundle.midi),
    join(bundle.folder, "manifest.json"),
    ...bundle.audio.map((item) => join(bundle.folder, item.file)),
  ];
  const fingerprints = () =>
    Promise.all(
      originals.map(async (file) =>
        createHash("sha256")
          .update(await readFile(file))
          .digest("hex"),
      ),
    );
  const before = await fingerprints();
  report("Bundle", { parts: bundle.parts.length, frames: bundle.frames, aligned: bundle.audio.length });
  if (!installed) return blocked("Install MPC Beats or set MPC_BEATS_APP to the app bundle.");
  if (!live || !process.stdin.isTTY)
    return blocked("Use --live in a terminal for a supervised MPC Beats import into a disposable session.");
  if (!running) await call("mpcbeats_launch");
  const probe = await call("mpcbeats_ax_probe");
  report("Accessibility", probe);
  if (!probe.measured || !probe.windows || !probe.nodes)
    return blocked("Open MPC Beats and grant Accessibility to measure its controls.");
  const native = process.argv.includes("--native");
  if (!modern && !native && !maps.mpkMiniIV) return blocked("Verify the MPK mini IV MIDI mapping in MPC Beats.");
  if (!native)
    console.log(
      "Import the files from",
      bundle.folder,
      "and check the eight tracks and one-second stereo offset in MPC Beats.",
    );
  const term = createInterface({ input: process.stdin, output: process.stdout });
  try {
    if (modern) {
      const app = await call("mpc3_detect_edition");
      const mapping = await call("mpc3_verify_mapping");
      if (app.edition === "desktop" || !mapping.available)
        return blocked("Activate Beats and connect a unique MPK mini IV DAW and music port pair.");
      if (
        (await term.question("Check the active, licensed MPC 3 Beats edition and red DAW preset. Type BEATS. ")) !==
        "BEATS"
      )
        return blocked("Edition or activation unconfirmed");
      await measureProfile(call, term, "mpc3", report);
      const observed = await call("mpc3_verify_mapping");
      assert.ok(observed.verified && observed.available, "MPC 3 automatic mapping unverified");
      report("MPC 3 Beats", { version, automatic: true, physicalResponses: observed.passed });
      assert.equal(
        await term.question("Restore a fresh, stopped disposable session with no mute or solo. Type READY. "),
        "READY",
      );
    }
    if (native) await mpcPerformance(term, call, root, bundle, parts, await call("mpcbeats_ax_probe"), report, modern);
    if (
      !modern &&
      (await term.question("Verify the active MPK mini IV mapping with MIDI Learn, then type MAPPED. ")) !== "MAPPED"
    )
      return blocked("Active controller mapping unconfirmed");
    if (
      (await term.question(
        "Confirm the eight parts played back and the two tones began one second apart. Type PLAYED. ",
      )) !== "PLAYED"
    )
      return blocked("Playback unconfirmed");
  } finally {
    term.close();
  }
  assert.deepEqual(await fingerprints(), before, "MPC import changed source files or export bundle");
  report("Owner observations", { mapping: true, import: true, playback: true, unchangedFiles: true });
});
