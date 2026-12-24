import type { SVGProps } from "react";

// Each drawing has an outer contour and a second pass for the lit surfaces.
// The same 32-unit grid is used for the library tiles and the compact controls.
const keys = "M8 17v9m5-9v9m6-9v9m5-9v9M6 17v4m5-4v4m10-4v4m5-4v4";
const keyboard = "M4 16h24q2 0 2 2v7q0 2-2 2H4q-2 0-2-2v-7q0-2 2-2Z";
export const drawings = {
  synth: [
    "M3 8q0-2 2-2h22q2 0 2 2v16q0 2-2 2H5q-2 0-2-2Z M3 16h26M9 17v9m7-9v9m7-9v9",
    "M6 12h2l2-3 3 5 2-3h2M21 10v2m4-3v3M7 17v4m7-4v4m7-4v4",
  ],
  piano: [
    "M5 17V8q0-3 3-3h6c8 0 5 6 11 7q3 .5 3 5M4 25v3m22-3v3M3 17h26v8H3Z",
    "M8 18v6m5-6v6m6-6v6m5-6v6M6 18v3m5-3v3m10-3v3M9 9h4",
  ],
  keys: [keyboard + "M4 16V9h24v7M7 9V5h18v4", keys + "M7 13h6m4 0h8"],
  organ: [keyboard + "M5 16V7h5v9m3-1V3h6v12m3 1V7h5v9", keys + "M7 10h1m7-4h2m7 4h1"],
  clav: [keyboard + "M4 16l2-7h20l2 7M7 9V6h18v3", keys + "M8 13h2m2 0h2m2 0h2m4 0h2"],
  electricPiano: [
    "M3 13q0-5 6-5h14q6 0 6 5v8H3ZM3 14h26M8 21l-2 7m18-7 2 7",
    "M8 11h5m9 0h2M8 15v5m5-5v5m6-5v5m5-5v5M10 14v3m11-3v3",
  ],
  tape: [
    keyboard + "M5 16V6q0-2 2-2h18q2 0 2 2v10",
    keys + "M8 10a3 3 0 1 0 6 0a3 3 0 1 0-6 0m10 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0M11 13h10",
  ],
  guitar: [
    "M19 10c-5-3-9-1-9 4-6 0-10 6-5 12s12 3 13-4q6-1 4-8l5-5 2-5-5 2Z",
    "M24 9 13 20m-5 1 3 3m2-9a2.8 2.8 0 1 0 4 4 2.8 2.8 0 1 0-4-4M23 5l1 1m3 3 1 1",
  ],
  bass: [
    "M17 13 25 4l5-1-1 4-4 2-7 8q-1 3 4 2-1 4-5 4c-1 7-8 8-12 4S2 17 9 16q0-5 6-7-2 4 2 4Z",
    "M8 21l4 4m0-8 3 3m6-11 2 2m1-5 2 2M11 22l7-7",
  ],
  drums: [
    "M10 21a7 7 0 1 0 14 0 7 7 0 1 0-14 0M9 13l-1-5 7-1 1 6m4 1 1-5 6 2-1 6M5 10v15m-3 2 3-3 3 3M26 19h4v5h-5",
    "M2 9q3-3 8-4M16 19q3-1 4 2m-8-10 1-.2M24 5l1-2",
  ],
  pads: [
    "M6 4h20q2 0 2 2v20q0 2-2 2H6q-2 0-2-2V6q0-2 2-2ZM4 11h24M12 11v17m8-17v17M4 19h24",
    "M8 7h4m10 0h2M7.5 15h1m7 8h1m7-8h1",
  ],
  mallet: [
    "M3 10l5-2 5 19-5 2ZM11 9l5-2 4 16-5 2Zm8-1 5-2 4 13-5 2Z",
    "M9 21 23 7m-1-3a3 3 0 1 0 6 0 3 3 0 1 0-6 0M6 12l.5 1M17 20l.5 1",
  ],
  percussion: [
    "M4 14q12 5 24-1v10q-12 6-24 1ZM4 14q7-6 24-1M6 25l5-9 5 10 6-10 4 7",
    "M6 4l13 8M26 3 12 12M8 21h1m13 0h1",
  ],
  strings: [
    "M19 8c-5-3-9 1-7 5l-2 2c-7-2-10 5-5 10s12 2 10-5l2-2c4 2 8-2 5-7ZM19 9l6-6 2 2-6 6",
    "M8 22 21 9M12 16l3 3m-9 1 4 4M17 29 30 14",
  ],
  harp: ["M5 5c8 7 14-6 22 0l-4 22H11Q3 22 5 5ZM10 27h16", "M10 11v10m4-11v14m4-16v16m4-17v12"],
  brass: [
    "M3 14h16q6 0 10-7v17q-5-6-10-6H9a4 4 0 1 0 0 8h7q4 0 4-4v-4M3 12v4",
    "M9 10v11m5-11v11m5-11v9M8 10h2m3 0h2m3 0h2",
  ],
  winds: ["M6 5q8-5 10 3l2 14q1 5 5 0v-5l-3-4 10-1-2 5v6c-1 9-13 9-15 1L10 9H6Z", "M4 7h5m4 5h1m0 4h1m0 4h1m7-3h4"],
  choir: [
    "M11 8a5 5 0 0 1 10 0v9a5 5 0 0 1-10 0ZM7 14v3a9 9 0 0 0 18 0v-3m-9 12v3m-5 0h10",
    "M12 9h3m2 0h3m-8 4h3m2 0h3M4 8v4m24-6v6",
  ],
  world: ["M6 10q0-6 10-6t10 6l-5 9 3 8q-8 3-16 0l3-8ZM6 10q10 5 20 0", "M10 13l3 5 3-4 3 4 3-5M11 20h10m-8 4h6"],
  arp: ["M3 24h6v-6h7v-6h7V6h6M3 28h26", "M5 17v-4m-2 2h4m16 9v-5m-2 2h4"],
  sampler: ["M4 6h24v20H4ZM8 21h16", "M8 14h2l2-4 3 8 3-8 2 5 2-2h2"],
  wave: ["M2 17h4l3-8 4 16 5-20 4 17 3-9 2 4h3", "M5 24h3m16-16h3"],
  plugin: ["M10 10V4m12 6V4M6 10h20v4q0 8-8 9v5h-4v-5q-8-1-8-9Z", "M10 14h12m-10 4h4"],
  bell: ["M5 23c7-3 0-17 11-17s4 14 11 17ZM13 26q3 5 6 0M16 3v3", "M12 15q0-4 3-5"],
  pad: ["M2 17c5-19 9-19 14-1s9 17 14-2M2 21q7-15 14-4t14-1", "M3 13q7-7 13 2t13-5"],
  cymbal: ["M3 12Q16 4 29 12ZM16 12v13m-6 4 6-5 6 5M6 15h20", "M16 5V3m-9 5L4 5m21 3 3-3"],
  kick: ["M5 16a11 11 0 1 0 22 0 11 11 0 1 0-22 0M7 24l-3 5m21-5 3 5", "M9 16q0-6 6-7m5 9a2 2 0 1 0 0 4 2 2 0 1 0 0-4"],
  chiptune: [
    "M6 6h20v20H6ZM11 3v3m5-3v3m5-3v3M11 26v3m5-3v3m5-3v3M3 11h3m-3 5h3m-3 5h3m20-10h3m-3 5h3m-3 5h3",
    "M10 20v-8h6v8h6v-8",
  ],
  oscillator: ["M3 9q3-8 6 0t6 0 6 0 6 0M3 24l6-6 6 6 6-6 6 6", "M3 17h5v-4h6v4h7v-4h7"],
  rack: ["M4 5h24v10H4ZM4 17h24v10H4Z", "M8 9v2m4-2v2m4-2v2m5-1h3M8 22h9m4-1v2m3-2v2"],
  file: ["M6 4h13l7 7v17H6ZM19 4v7h7", "M10 20h2l2-5 3 9 2-7 1 3h2"],
  game: ["M10 9h12q4-1 5 4l2 10c1 7-4 6-9 0h-8c-5 6-10 7-9 0l2-10q1-5 5-4ZM16 9V5h6", "M8 16h6m-3-3v6m9-2h1m2-3h1"],
  fm: ["M4 5h9v8H4ZM19 5h9v8h-9ZM11 20h10v8H11ZM8 13v3h16v-3m-8 3v4", "M7 9h3m12-1 3 2M14 25l2-2 2 2"],
  handheld: ["M8 3h16v22l-4 4H8ZM11 6h10v9H11Z", "M11 21h4m-2-2v4m5-1h1m1-3h1M14 11h4"],
  cartridge: ["M5 4h22v24H5ZM9 4v10h14V4M9 28v-9h14v9", "M13 8h6m-6 3h2m-2 11v5m3-5v5m3-5v5"],
  bank: ["M5 9V5h22v4M3 14v-3h26v3M3 17h26v10H3Z", "M8 18v8m5-8v8m6-8v8m5-8v8M11 18v4m10-4v4"],
  pixel: ["M4 13h5l7-7v20l-7-7H4ZM21 10h3v12h-3M26 6h3v20h-3", "M8 14v4m12-4v4"],
  pulse: ["M3 25V8h26v17ZM7 25v4m18-4v4M7 4v4m18-4v4", "M7 19v-6h5v6h8v-6h5v6"],
  layers: ["M3 10 16 4l13 6-13 6ZM3 16l13 6 13-6M3 22l13 6 13-6", "M11 10h2l2-2 2 4 2-2h2"],
  module: ["M4 8h24v17H4ZM8 4v4m5-4v4m6-4v4m5-4v4", "M9 13v7m5-7v7m5-7v7m5-7v7M7 16h4m6 2h4"],
  spectrum: ["M3 26h26M5 21V11m5 10V4m6 17V9m6 12V6m5 15v-7", "M4 16h2m3-7h2m4 5h2m4-3h2m3 6h2"],
  expression: ["M4 5v22h24M5 23C22 23 8 8 26 8", "M10 18h5v5h-5ZM21 6h5v5h-5Z"],
  sub: ["M4 6h24v20H4ZM7 14q4-10 9 0t9 0", "M8 22h4m4 0h8M8 9h1m12 0h3"],
  controls: ["M4 8h5m6 0h13M4 16h14m6 0h4M4 24h7m6 0h11", "M9 5h6v6H9ZM18 13h6v6h-6ZM11 21h6v6h-6Z"],
} as const;

export type InstrumentArt = keyof typeof drawings;
export function InstrumentIcon({ art, ...rest }: { art: InstrumentArt } & SVGProps<SVGSVGElement>) {
  const [outline, detail] = drawings[art];
  return (
    <svg
      aria-hidden="true"
      width="24"
      height="24"
      viewBox="0 0 32 32"
      stroke="currentColor"
      strokeLinejoin="round"
      strokeLinecap="round"
      fill="none"
      {...rest}
    >
      <path d={outline} strokeWidth="1.85" />
      <path d={detail} strokeWidth="1.55" />
    </svg>
  );
}
