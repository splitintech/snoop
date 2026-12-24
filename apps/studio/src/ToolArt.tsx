import type { Featured } from "./toolLibrary";

// Miniature pieces of studio gear. The surrounding category supplies the ink.
const range = (length: number) => Array.from({ length }, (_, i) => i);

function Projects() {
  return (
    <g transform="rotate(-12 67 52)">
      <path fill="currentColor" fillOpacity=".34" d="M11 26q0-5 5-5h25l8 8h49q5 0 5 5v48H12Z" />
      <path fill="var(--panel)" d="M20 69V15h73v54Z" />
      <path strokeOpacity=".55" d="M26 22h24m4 0h7m5 0h21M26 29h62m-62 8h62m-62 8h62" />
      <g transform="translate(75 50)">
        <circle fill="var(--panel)" r="37" />
        {[34, 31, 28, 25, 22, 19, 16].map((r) => (
          <circle key={r} r={r} opacity=".38" strokeWidth=".7" />
        ))}
        <path
          d="M-14-32a35 35 0 0 1 21-2l-4 19a16 16 0 0 0-9 1Zm28 64a35 35 0 0 1-21 2l4-19a16 16 0 0 0 9-1Z"
          stroke="none"
          fill="currentColor"
          opacity=".24"
        />
        <circle fill="currentColor" r="12" />
        <circle fill="var(--panel)" r="3" />
      </g>
      <path fill="var(--panel)" d="m11 46 87 7q4 0 3 5l-5 31q-1 4-6 4L9 86q-3 0-3-4l1-32q0-4 4-4Z" />
      <path fill="currentColor" fillOpacity=".26" d="m11 46 87 7q4 0 3 5l-5 31q-1 4-6 4L9 86q-3 0-3-4l1-32q0-4 4-4Z" />
      <path d="m14 54 24 2m-24 3 14 1" strokeWidth="2" />
      {[5, 10, 15, 7, 17, 22, 9, 5, 9, 3].map((h, i) => (
        <path key={i} d={"M" + (48 + i * 4) + " " + (72 + i * 0.32 - h / 2) + "v" + h} strokeWidth="2.2" />
      ))}
    </g>
  );
}

function Keys() {
  return (
    <g transform="translate(7 31) rotate(-17 54 33) skewX(-9)">
      <rect y="7" width="116" height="63" rx="5" fill="var(--panel)" />
      <rect width="116" height="62" rx="4" fill="var(--panel)" />
      <rect width="116" height="62" rx="4" fill="currentColor" fillOpacity=".17" />
      <path d="M5 5v51m105-51v51M13 7h17m-17 4h10" />
      {range(6).map((i) => (
        <g key={i} transform={"translate(" + (37 + i * 12) + " 12)"}>
          <circle r="4" fill="var(--panel)" />
          <path d="M0-4v3" transform={"rotate(" + (i % 2 ? 34 : -45) + ")"} />
          <path d="M-2 9h4" strokeWidth="2.2" />
        </g>
      ))}
      <path d="M13 21h14" strokeWidth="3.5" />
      <rect x="11" y="28" width="94" height="29" rx="1" fill="currentColor" />
      {range(13).map((i) => (
        <g key={i} transform={"translate(" + (18 + i * 6.72) + " 28)"}>
          <path d="M0 0v30" stroke="#24242a" strokeWidth="1" />
          {![2, 6, 9].includes(i) && <rect x="-2" width="4" height="17" rx="1" fill="var(--panel)" stroke="none" />}
        </g>
      ))}
    </g>
  );
}

function Microphone() {
  return (
    <g transform="rotate(23 66 52)">
      <path d="M62 80v25h9V80" fill="var(--panel)" />
      <rect x="44" y="5" width="45" height="66" rx="20" fill="var(--panel)" />
      <rect x="44" y="5" width="45" height="66" rx="20" fill="currentColor" fillOpacity=".24" />
      {range(8).map((i) => (
        <path key={i} strokeWidth="2.6" d={"M" + (i ? 50 : 54) + " " + (15 + 4.5 * i) + "H62m9 0H" + (i ? 83 : 79)} />
      ))}
      <circle cx="66.5" cy="58" r="4" fill="currentColor" />
      <path d="M36 40v10a30.5 30.5 0 0 0 61 0V40" strokeWidth="4" />
      <path d="M32 45h12m45 0h12" strokeWidth="5" />
      <path d="M66 10v39" opacity=".5" />
    </g>
  );
}

function Mixer() {
  return (
    <g transform="translate(12 16) rotate(-13 59 45) skewX(-5)">
      <rect width="99" height="95" rx="5" x="4" y="5" fill="var(--panel)" />
      <rect width="99" height="95" rx="5" fill="var(--panel)" />
      <rect width="99" height="95" rx="5" fill="currentColor" fillOpacity=".13" />
      {range(5).map((i) => (
        <g key={i} transform={"translate(" + (13 + i * 18) + " 14)"}>
          <circle r="6" fill="var(--panel)" />
          <path d="M0-6v4" transform={"rotate(" + (i * 56 - 106) + ")"} />
          <path d="M-3 16v50" stroke="var(--panel)" strokeWidth="5" />
          <path d="M-3 16v50" strokeOpacity=".3" />
          {range(10).map((y) => (
            <path key={y} d={"M4 " + (16 + y * 5) + "h3"} strokeOpacity=".7" />
          ))}
          <g transform={"translate(-3 " + [47, 27, 39, 21, 32][i] + ")"}>
            <rect width="11" height="15" rx="2" x="-5.5" fill="currentColor" />
            <path d="M-5 7h10" stroke="var(--panel)" strokeWidth="2" />
          </g>
        </g>
      ))}
    </g>
  );
}
const art = { Projects, Sounds: Keys, "Record & play": Microphone, "Mix & export": Mixer };
export function ToolArt({ group }: { group: Featured }) {
  const Graphic = art[group];
  return (
    <svg
      aria-hidden="true"
      className="toolArt"
      viewBox="0 0 120 104"
      stroke="currentColor"
      strokeWidth="1.45"
      fill="none"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <Graphic />
    </svg>
  );
}
