import assert from "node:assert/strict";
import { DRUMS, parseNote } from "../../packages/garageband-mcp/dist/snoop/gb/music.js";

export function addNotation({ add, table, tip, rows }) {
  const names = "C C# D D# E F F# G G# A A# B".split(" ");
  const flats = "C Db D Eb E F Gb G Ab A Bb B".split(" ");
  const keys = [0, 2, 4, 5, 7, 9, 11]
    .map(
      (n, i) =>
        '<rect x="' +
        (i * 100 + 5) +
        '" y="3" width="97" height="153" rx="6" fill="#f4f8ed" stroke="#75958d"/><text x="' +
        (i * 100 + 54) +
        '" y="126">' +
        names[n] +
        '4</text><text x="' +
        (i * 100 + 54) +
        '" y="145" font-size="12">' +
        (60 + n) +
        "</text>",
    )
    .join("");
  const dark = [1, 3, 6, 8, 10]
    .map((n, i) => {
      const x = [103, 203, 403, 503, 603][i];
      return (
        '<rect x="' +
        (x - 31) +
        '" y="3" width="62" height="88" rx="5" fill="#193c3a"/><text fill="#f1f8eb" x="' +
        x +
        '" y="45">' +
        names[n] +
        '4</text><text fill="#d3efb0" x="' +
        x +
        '" y="67">' +
        flats[n] +
        "4</text>"
      );
    })
    .join("");
  const k =
    '<svg class="board" role="img" aria-label="One keyboard octave with note names" viewBox="0 0 708 164"><g font-family="DM" fill="#143633" font-size="15" font-weight="650" text-anchor="middle">' +
    keys +
    dark +
    "</g></svg>";
  add(
    "pitch",
    "Read a keyboard",
    "Use a letter A through G, an optional # or b and an octave number. Middle C is C4 in Snoop’s GarageBand note parser. Some keyboards display a different octave number.",
    k +
      rows("lesson", [
        ["White keys", "The natural names repeat every octave. E to F and B to C are already one semitone apart."],
        [
          "Black keys",
          "Each has two common names. For example, F#4 and Gb4 identify the same pitch in equal temperament. In a typed field use # and a lowercase b.",
        ],
        [
          "Numbers",
          "Use the MIDI number when comparing apps that label octaves differently. MIDI 60 means middle C in this guide. Moving up one octave adds 12.",
        ],
        [
          "Other spellings",
          "E# sounds like F and Fb like E. For B# or Cb across an octave boundary, use the intended MIDI number or the corresponding natural note in its correct octave.",
        ],
        [
          "Frequency",
          "The charts use twelve-tone equal temperament with A4 at 440 Hz. Frequency doubles per octave. A tuned sample, pitch bend or alternate tuning can change the actual result.",
        ],
      ]) +
      tip(
        "Before typing a value",
        "Read /schema for the chosen operation. A note number, a text name, a drum alias and an internal editor key are different inputs. The tables describe pitches, not a sequence.",
      ),
  );
  add(
    "time",
    "Note values and timing",
    "Quarter-note beats are the reference below. This is how long one value lasts in 4/4. The beat unit can differ in other meters.",
    table(
      ["Duration", "Beats", "At 120 BPM", "At 480 PPQ"],
      [
        ["Whole", "4", "2 s", "1,920 ticks"],
        ["Dotted half", "3", "1.5 s", "1,440 ticks"],
        ["Half", "2", "1 s", "960 ticks"],
        ["Dotted quarter", "1.5", "750 ms", "720 ticks"],
        ["Quarter", "1", "500 ms", "480 ticks"],
        ["Quarter triplet", "2/3", "333.3 ms", "320 ticks"],
        ["Dotted eighth", "3/4", "375 ms", "360 ticks"],
        ["Eighth", "1/2", "250 ms", "240 ticks"],
        ["Eighth triplet", "1/3", "166.7 ms", "160 ticks"],
        ["Sixteenth", "1/4", "125 ms", "120 ticks"],
        ["Sixteenth triplet", "1/6", "83.3 ms", "80 ticks"],
        ["Thirty-second", "1/8", "62.5 ms", "60 ticks"],
        ["Sixty-fourth", "1/16", "31.25 ms", "30 ticks"],
      ],
    ) +
      "<h3>Convert the units first</h3>" +
      rows("lesson", [
        [
          "Beat length",
          "With quarter-note BPM, one quarter lasts 60 divided by BPM seconds. Multiply by your number of beats. If tempo changes, calculate each span separately.",
        ],
        [
          "Bar length",
          "In 3/4 a bar has three quarter notes. In 6/8 it has six eighths, often felt in two groups of three. A dotted note lasts one and a half times the original duration.",
        ],
        [
          "Bar numbers",
          "GarageBand’s playhead and shared clip placement start at bar 1. The saved LMMS note reader counts clip bars from 0. State both the unit and the starting point.",
        ],
      ]),
  );
  const aliases = Object.entries(DRUMS)
    .sort((a, b) => a[1] - b[1])
    .map(([name, id]) => [name.toLowerCase(), id, names[id % 12] + (Math.floor(id / 12) - 1)]);
  add(
    "drums",
    "Drum names and controls",
    "These spellings come directly from the GarageBand MIDI note parser. Select a drum kit before expecting percussion. A different instrument can play a pitched sound at the same number.",
    '<div class="notegrid">' +
      [aliases.slice(0, 8), aliases.slice(8)].map((part) => table(["Name", "MIDI", "Pitch"], part)).join("") +
      "</div>" +
      "<h3>Common controls</h3>" +
      table(
        ["Message", "Typical role", "What to check"],
        [
          ["CC 1", "Modulation", "Patch assignment"],
          ["CC 7", "Channel volume", "Mixer routing"],
          ["CC 10", "Pan", "Center near 64"],
          ["CC 11", "Expression", "Relative level"],
          ["CC 64", "Sustain pedal", "64 or more is usually on"],
          ["CC 74", "Brightness", "Synth filter mapping"],
          ["Pitch bend", "Pitch offset", "Instrument bend range"],
          ["Program change", "Select a program", "Bank and numbering"],
        ],
      ) +
      tip(
        "Controller ranges",
        "Ordinary MIDI control values run from 0 to 127. Pitch bend uses its own message. GarageBand’s bend tool accepts a normalized value from −1 to 1. Check the schema before using values from another editor.",
      ),
  );
  const notes = Array.from({ length: 128 }, (_, m) => {
    const o = Math.floor(m / 12) - 1,
      i = m % 12,
      sharp = names[i] + o,
      flat = flats[i] + o;
    assert.equal(parseNote(sharp), m);
    assert.equal(parseNote(flat), m);
    return [m, sharp, flat === sharp ? "—" : flat, (440 * 2 ** ((m - 69) / 12)).toFixed(2)];
  });
  for (let start = 0; start < 128; start += 32) {
    const group = notes.slice(start, start + 32);
    const label = "MIDI " + start + "–" + (start + 31);
    add(
      "midi" + start,
      label + "  /  " + group[0][1] + " to " + group.at(-1)[1],
      "Pitch reference in hertz. The dash marks a natural note. Shaded rows identify octave starts, middle C and the tuning reference A4.",
      '<div class="notegrid">' +
        [group.slice(0, 16), group.slice(16)]
          .map((part) => table(["MIDI", "Note", "Flat", "Hz"], part, "notes"))
          .join("") +
        "</div>" +
        tip(
          ["The lowest range", "Middle C", "The tuning reference", "The highest range"][start / 32],
          [
            "MIDI 0 is C-1. The minus sign is part of the octave number. The lowest frequencies may be difficult to hear on small speakers.",
            "MIDI 60 is C4. On a standard 88-key piano the range is A0 through C8, or MIDI 21 through 108. A smaller controller reaches other registers with octave controls.",
            "MIDI 69 is A4 at 440 Hz under this tuning. The black keys use two common spellings. Choose the accidental that fits your scale.",
            "MIDI 127 is G9. A MIDI number can be valid even if a sampled instrument has no sound mapped to that key.",
          ][start / 32],
        ),
    );
  }
}
