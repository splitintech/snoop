import { measureProfile } from "./native-evidence.mjs";
import { qualify } from "./qualification.mjs";
import { createInterface } from "node:readline/promises";
const mode = process.argv[2];
await qualify("akai", async ({ call, report, blocked, live }) => {
  const plan = await call("inmusic_verify_setup");
  const { center, ports, instruments, mpc } = plan.observed;
  report("Observation", { center, ports, au: instruments.length, mpc3: mpc.mpc3 });
  if (mode === "inmusic") {
    if (plan.steps.length || !center.installed || center.conflict) return blocked(plan.steps.join(" "));
    report("Vendor steps", plan.pending);
  } else if (mode === "profiles") {
    const wanted = process.argv.find((s) => s.startsWith("--daw="))?.slice(6);
    for (const daw of wanted ? [wanted] : ["garageband", "mpc3", "live", "logic", "fl", "cubase"])
      report(daw, await call("akai_daw_profile", { daw }));
    if (!wanted || !ports.music || !ports.daw)
      return blocked("Select an installed app using --daw=... and connect one MPK DAW port pair.");
  } else if (mode === "sic") {
    if (!instruments.length) return blocked("Register Studio Instrument Collection AU in GarageBand.");
  } else throw Error("Unknown qualification mode");
  if (!live || !process.stdin.isTTY) return blocked("Use --live in a terminal with the owner and disposable projects.");
  const term = createInterface({ input: process.stdin, output: process.stdout });
  try {
    if (mode === "profiles") {
      const selected = process.argv.find((s) => s.startsWith("--daw=")).slice(6);
      await measureProfile(call, term, selected, report, { extended: true });
      return;
    }
    if (mode === "sic") {
      const state = await call("sic_parameters");
      const manual = !state.current;
      const preset =
        state.current ??
        (
          await term.question("Select one sound manually in Studio Instrument Collection and enter its preset label. ")
        ).trim();
      if (
        !preset ||
        (manual && (await term.question("Confirm the visible instrument and preset. Type SELECTED. ")) !== "SELECTED")
      )
        return blocked("Selection unconfirmed.");
      const subject = { window: state.window, preset, confirmOpaque: manual };
      if (
        (await term.question("Confirm only the selected disposable instrument receives preview MIDI. Type PLAY. ")) !==
        "PLAY"
      )
        return blocked("No audition requested.");
      const sound = await call("sic_audition", { ...subject, isolated: true });
      const verified = await call("sic_verify_sound", subject);
      if (
        !verified.measured ||
        verified.levels.pid !== sound.levels.pid ||
        (manual ? !verified.ownerAssisted : !verified.selected)
      )
        return blocked("No recent measured audition matching the same instrument and preset.");
      if (!sound.measured || !sound.levels.aboveThreshold) return blocked("Missing signal.");
      report("Measured", { peak: sound.levels.peak, selection: manual ? "owner-assisted" : "readback" });
    }
    const checks = mode === "inmusic" ? plan.pending : ["Heard the expected instrument"];
    for (const check of checks)
      if ((await term.question(check + " · Type YES to confirm. ")) !== "YES") return blocked("Unconfirmed check");
    report("Owner observations", { confirmed: checks.length });
  } finally {
    term.close();
  }
});
