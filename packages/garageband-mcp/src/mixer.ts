import { runUiScript } from "./jxa.js";

export interface MixChange {
  track: number;
  volume?: number;
  pan?: number;
}

export interface TrackMix {
  track: number;
  name: string;
  volume: number;
  pan: number;
}

// Moves the sliders in the track headers. The pan knob is the slider without a description.
const SCRIPT = `
function run([json]) {
  // Found by description, because its position changes with the panels that are open.
  const findHeader = (element, depth) => {
    for (const child of element.uiElements()) {
      if (UI.tracksHeader.includes(child.description())) return child;
      if (depth < 5 && /AXGroup|AXSplitGroup|AXScrollArea/.test(child.role())) {
        const found = findHeader(child, depth + 1);
        if (found) return found;
      }
    }
  };
  const area = need(pick(tracksWindow().groups(), UI.tracksArea, "description"));
  const header = need(findHeader(area, 0));
  const rows = header.uiElements().filter((e) => e.role() === "AXLayoutItem");
  const slidersOf = (row) => {
    const [first, second] = row.sliders();
    return UI.volume.includes(first.description()) ? { volume: first, pan: second } : { volume: second, pan: first };
  };

  // Writing a value moves these sliders a single step towards it, so repeat until it arrives.
  const move = (slider, target) => {
    let current = slider.value();
    for (let i = 0; i < 300 && current !== target; i++) {
      slider.value = target;
      const next = slider.value();
      if (next === current) break;
      current = next;
    }
  };

  for (const change of JSON.parse(json)) {
    const row = rows[change.track - 1];
    if (!row) throw new Error("There is no track " + change.track + ".");
    const sliders = slidersOf(row);
    if (change.volume !== undefined) move(sliders.volume, change.volume);
    if (change.pan !== undefined) move(sliders.pan, change.pan);
  }
  delay(0.5);

  return JSON.stringify(rows.map((row, i) => {
    const sliders = slidersOf(row);
    const name = String(row.description()).replace(/^.*?“|”$/g, "");
    return { track: i + 1, name, volume: sliders.volume.value(), pan: sliders.pan.value() };
  }));
}
`;

export async function setMix(changes: MixChange[]): Promise<TrackMix[]> {
  const stdout = await runUiScript(SCRIPT, [JSON.stringify(changes)], 60_000);
  return JSON.parse(stdout);
}
