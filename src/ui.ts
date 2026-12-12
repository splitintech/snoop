/**
 * GarageBand has almost no scripting support, so its windows are driven by the names
 * of their controls. Each entry lists the English and Japanese names.
 */
export const UI = {
  tracksWindow: " - (Tracks|トラック)$",
  controlBar: ["Control Bar", "コントロールバー"],
  play: ["Play", "再生"],
  stop: ["Stop", "停止"],
  goToBeginning: ["Go to Beginning", "先頭に移動"],
  playheadPosition: ["Playhead Position", "再生ヘッドの位置"],
  tracksArea: ["Tracks", "トラック"],
  tracksHeader: ["Tracks header", "トラックヘッダ"],
  volume: ["Volume", "ボリューム"],
  fileMenu: ["File", "ファイル"],
  save: ["Save", "保存"],
  saveAs: ["Save As…", "別名で保存…"],
  saveDialog: ["Save", "保存"],
  nameField: ["Save As:", "名前:"],
  shareMenu: ["Share", "共有"],
  exportItem: ["Export Song to Disk…", "曲をディスクに書き出す…"],
  exportDialog: ["Export Song to Disk", "曲をディスクに書き出す"],
  exportButton: ["Export", "書き出す"],
  exportCyclePrefix: ["Export cycle area", "サイクル範囲"],
} as const;

/** Names GarageBand gives a project the user has not named yet. */
export const UNTITLED_PROJECT = /^(Untitled|名称未設定)( ?\d+)?\.band$/;

export const UNSUPPORTED_UI =
  "GarageBand's window was not recognized. Its controls are found by name, in English or Japanese only.";
