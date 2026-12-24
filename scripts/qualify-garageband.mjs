import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { decodeAudio } from "@snoop/song";
import { createInterface } from "node:readline/promises";
import { measureProfile, withAkai } from "./native-evidence.mjs";
import { checkStems } from "../packages/host/dist/transfers.js";
import { garagePerformance, garageRecording } from "./supervised.mjs";
import { qualify } from "./qualification.mjs";

await qualify("garageband", async ({ call, live, root, report, blocked }) => {
  const hash = async (path) =>
    createHash("sha256")
      .update(await readFile(path))
      .digest("hex");
  const info = await call("gb_check_permissions", { passive: !live });
  report("GarageBand", {
    ...info.garageBand,
    accessibility: info.accessibility,
    automation: info.automation,
    helpers: info.helpers,
  });
  const { midi } = await call("gb_score_spec_to_midi", {
    spec: {
      title: "Snoop Qualification",
      bpm: 110,
      parts: [
        { name: "Piano", notes: ["C4", "E4", "G4", "C5"] },
        { name: "Bass", program: 33, notes: ["C2:2", "G2:2"] },
      ],
    },
  });
  const original = await hash(midi);
  report("MIDI draft", original);
  if (!info.ready) return blocked(info.fix);
  if (!live) return blocked("Use --live for the disposable project after closing all GarageBand projects.");
  if (!info.garageBand.running) await call("gb_launch");
  if ((await call("gb_status")).documents.length) return blocked("A project is already open.");
  if (!(await call("gb_language_check")).english) return blocked("English menus required.");
  if (process.argv.includes("--controller")) {
    if (!process.stdin.isTTY) return blocked("Use a terminal for the controller check");
    const selection = await call("gb_midi_controller_status", { openSettings: true });
    if (!selection.mpkMiniIV)
      return blocked("Select the MPK mini IV in Audio/MIDI settings, then close Settings and retry.");
    report("GarageBand MPK selection", true);
    const term = createInterface({ input: process.stdin, output: process.stdout });
    try {
      if ((await term.question("Close Settings and type READY to open the disposable MIDI file. ")) !== "READY")
        return blocked("No project opened");
    } finally {
      term.close();
    }
  }
  const { project } = await call("gb_open_midi_as_new_project", { path: midi });
  const verify = async () => {
    const doc = (await call("gb_status")).documents[0];
    assert.equal((await call("gb_status")).documents.length, 1, "Unexpected second project");
    assert.ok(doc && doc.name === project.name && doc.path === project.path, "project changed");
    assert.equal(await hash(midi), original);
  };
  await verify();
  const initial = await call("gb_get_project_settings");
  const keySignature = initial.keySignature === "D major" ? "A minor" : "D major";
  const timeSignature = initial.timeSignature === "3/4" ? "4/4" : "3/4";
  await call("gb_set_project_settings", { tempo: 124, keySignature, timeSignature });
  const after = await call("gb_get_project_settings");
  assert.equal(after.tempo, 124);
  assert.equal(after.keySignature?.toLowerCase(), keySignature.toLowerCase());
  assert.equal(after.timeSignature, timeSignature);
  report("Key and meter readback", { keySignature, timeSignature });
  await verify();
  await call("gb_set_sound", { track: 1, search: "Classic Electric Piano" });
  await verify();
  if (process.argv.includes("--controller")) {
    const term = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const before = await call("gb_list_tracks");
      assert.equal(
        await term.question(
          "Confirm Auto Assign, the MPK selection and red DAW preset. Open Smart Controls on a software instrument. Type AUTO. ",
        ),
        "AUTO",
      );
      await withAkai(root, (akai) => measureProfile(akai, term, "garageband", report));
      assert.equal(
        await term.question(
          "Restore the original track selection, controls and mute states. Stop transport and type READY. ",
        ),
        "READY",
      );
      await verify();
      assert.deepEqual(await call("gb_list_tracks"), before);
    } finally {
      term.close();
    }
  }
  if (process.argv.includes("--native")) await garagePerformance(call, project, verify, report);
  await call("gb_set_cycle", { on: false });
  const prior = await call("gb_list_tracks");
  const { mix, stems, restored } = await call("gb_export_stems", {
    expected: { name: project.name, path: project.path },
  });
  assert.equal(stems.length, 2);
  assert.equal(restored, true);
  const { frames, pcm } = await decodeAudio(mix);
  const mixHash = await hash(mix);
  assert.ok(frames > 0 && pcm.some((v) => v !== 0));
  for (const stem of stems) {
    const audio = await decodeAudio(stem.file);
    assert.equal(audio.frames, frames);
    assert.ok(audio.pcm.some((v) => v !== 0));
  }
  await verify();
  assert.equal(await hash(mix), mixHash);
  assert.deepEqual(await call("gb_list_tracks"), prior, "Selection or mute and solo state changed");
  assert.deepEqual(
    stems.map((s) => [s.name, s.track]),
    prior.tracks.map((t) => [t.name, t.track]),
  );
  const check = await checkStems(
    mix,
    stems.map((s) => s.file),
  );
  report("GarageBand reconstruction", { frames: check.frames, residual: check.residualDb, verified: check.verified });
  assert.ok(
    check.verified,
    "Disable master processing or solo-dependent effects. Re-export and investigate the mismatch.",
  );
  report("Tempo, sound, original MIDI, mix and aligned stems", { frames, stems: stems.length, restored });
  if (process.argv.includes("--native")) await garageRecording(call, verify, report);
  await verify();
});
