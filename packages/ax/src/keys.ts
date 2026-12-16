/** macOS virtual key codes on an ANSI keyboard. Codes are layout-independent positions. */
export const KEY_CODES: Readonly<Record<string, number>> = {
  a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12, w: 13, e: 14, r: 15,
  y: 16, t: 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26,
  "-": 27, "8": 28, "0": 29, "]": 30, o: 31, u: 32, "[": 33, i: 34, p: 35, return: 36, l: 37,
  j: 38, "'": 39, k: 40, ";": 41, "\\": 42, ",": 43, "/": 44, n: 45, m: 46, ".": 47, tab: 48,
  space: 49, "`": 50, delete: 51, escape: 53,
  f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111,
  home: 115, pageup: 116, forwarddelete: 117, end: 119, pagedown: 121,
  left: 123, right: 124, down: 125, up: 126,
};

const KEY_ALIASES: Readonly<Record<string, string>> = {
  enter: "return", esc: "escape", backspace: "delete", " ": "space",
  "left arrow": "left", "right arrow": "right", "up arrow": "up", "down arrow": "down",
  "page up": "pageup", "page down": "pagedown", "forward delete": "forwarddelete",
};

export type Modifier = "command" | "shift" | "option" | "control";

const MODIFIER_ALIASES: Readonly<Record<string, Modifier>> = {
  cmd: "command", command: "command", "⌘": "command",
  shift: "shift", "⇧": "shift",
  opt: "option", option: "option", alt: "option", "⌥": "option",
  ctrl: "control", control: "control", "⌃": "control",
};

export function keyCode(name: string): number {
  const lower = name.length === 1 ? name.toLowerCase() : name.trim().toLowerCase();
  const key = KEY_ALIASES[lower] ?? lower;
  const code = KEY_CODES[key];
  if (code === undefined) throw new RangeError(`Unknown key "${name}"`);
  return code;
}

export function modifiers(names: string[]): Modifier[] {
  const out = new Set<Modifier>();
  for (const name of names) {
    const modifier = MODIFIER_ALIASES[name.trim().toLowerCase()];
    if (!modifier) throw new RangeError(`Unknown modifier "${name}"`);
    out.add(modifier);
  }
  return [...out];
}
