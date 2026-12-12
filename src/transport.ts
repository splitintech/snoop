import { runUiScript } from "./jxa.js";

export interface Transport {
  playing: boolean;
  bar: number;
  beat: number;
}

// Presses GarageBand's own control bar buttons through Accessibility, so it works
// without bringing the app to the front and can read back whether it is playing.
const SCRIPT = `
function run([action]) {
  const bar = controlBar();
  const play = need(pick(bar.checkboxes(), UI.play));
  // One button, two names: "Stop", or "Go to Beginning" once stopped partway through.
  const press = (names) => {
    const button = pick(bar.buttons(), names);
    if (!button) return;
    button.click();
    delay(0.3);
  };
  const playing = () => play.value() === 1;

  if (action === "play") {
    if (playing()) press(UI.stop);
    press(UI.goToBeginning);
    play.click();
  } else if (action === "stop" && playing()) {
    press(UI.stop);
  }
  delay(0.5);

  const groups = bar.groups().flatMap((g) => g.groups());
  const [barSlider, beatSlider] = need(pick(groups, UI.playheadPosition, "description")).sliders();
  return JSON.stringify({ playing: playing(), bar: Number(barSlider.value()), beat: Number(beatSlider.value()) });
}
`;

export async function transport(action: "play" | "stop" | "status"): Promise<Transport> {
  return JSON.parse(await runUiScript(SCRIPT, [action], 30_000));
}
