// The names GarageBand gives the controls Snoop drives, in English and Japanese, added to yuta-ron's
// table (src/ui.ts). The helper matches a control when its title or description is one of these.
// Snoop's additions have not been checked against a Japanese GarageBand yet; the English names are
// the ones GarageBand 10.4 shows.
import { UI } from "../../src/ui.js";

export const SNOOP_UI = {
  metronome: ["Metronome", "メトロノーム"],
  mute: ["Mute", "ミュート"],
  solo: ["Solo", "ソロ"],
  smartControls: ["Smart Controls", "スマートコントロール"],
  drummer: ["Drummer", "ドラマー"],
  audioTrack: ["Audio", "オーディオ"],
  editMenu: ["Edit", "編集"],
  undo: ["Undo", "取り消す"],
  redo: ["Redo", "やり直す"],
  loopBrowser: ["Loop Browser", "Loops", "Apple Loops", "ループブラウザ"],
  tracksArea: UI.tracksArea,
} as const;

/** Every name list the helper is sent with each request: yuta-ron's and Snoop's. */
export function helperNames(): Record<string, readonly string[]> {
  const { tracksWindow: _tracksWindow, ...lists } = UI;
  return { ...lists, ...SNOOP_UI };
}

export { UI };
