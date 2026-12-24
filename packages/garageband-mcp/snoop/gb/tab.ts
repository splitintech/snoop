// Guitar tablature and image recognition, from extao15 tab_midi.py and image_tab.py (f3d12e8b2488, MIT).
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import * as z from "zod/v4";
import { compileScore } from "./score.js";
import { parseNote } from "./music.js";
import { readBounded } from "./musicxml.js";

const presets: Record<string, string> = {
  standard: "E A D G B E",
  "drop d": "D A D G B E",
  "half step down": "Eb Ab Db Gb Bb Eb",
  "whole step down": "D G C F A D",
};
const shape = {
  bpm: z.int().min(20).max(300).optional(),
  title: z.string().min(1).max(120).optional(),
  columnBeats: z
    .number()
    .min(1 / 32)
    .max(4)
    .default(0.25),
  sustainColumns: z.int().min(1).max(64).default(2),
  tuning: z.string().min(1).max(80).optional().describe("standard, drop D, or six notes low to high"),
  capo: z.int().min(0).max(24).optional(),
  velocity: z.int().min(1).max(127).default(92),
  repeat: z.int().min(1).max(32).default(1),
  arrange: z.boolean().default(false),
  bass: z.boolean().default(true),
  drums: z.boolean().default(true),
  style: z.enum(["rock", "pop", "blues", "metal", "folk", "auto"]).default("auto"),
};
export const tabOptions = z.object(shape);
function pitches(tuning: string) {
  const value = presets[tuning.toLowerCase()] ?? tuning;
  const labels = value
    .replace(/♯/g, "#")
    .replace(/♭/g, "b")
    .match(/[A-Ga-g][b#]?/g);
  if (labels?.length !== 6 || value.replace(/[A-Ga-g][b#]?|[,\s-]/g, "").length)
    throw new Error("Use six tuning notes low to high.");
  return labels
    .map((s, i) => {
      const anchor = [40, 45, 50, 55, 59, 64][i]!;
      const midi = parseNote(s + "3");
      return midi + 12 * Math.round((anchor - midi) / 12);
    })
    .reverse();
}
export function normalizedTab(text: string) {
  return text
    .replace(/[–—−_]/g, "-")
    .replace(/^[ \t]*([a-g][b#]?)\s*[|:ⅠIl]\s*/gim, "$1|")
    .split(/\r?\n/)
    .filter((row) => /^[a-g][b#]?\|/i.test(row))
    .join("\n");
}
export function tabScore(source: string, q: z.infer<typeof tabOptions>) {
  const capo = z
    .int()
    .min(0)
    .max(24)
    .parse(q.capo ?? Number(/capo\D{0,10}(\d+)/i.exec(source)?.[1] ?? 0));
  const bpm =
    q.bpm ?? Number(/(?:bpm|tempo)\s*[:=]?\s*(\d+)/i.exec(source)?.[1] ?? /(\d+)\s*bpm/i.exec(source)?.[1] ?? 120);
  const tuning = q.tuning ?? /tuning\s*[:=]\s*([^\r\n]+)/i.exec(source)?.[1]?.trim() ?? "standard";
  const strings = pitches(tuning);
  const rows = normalizedTab(source).split("\n");
  if (rows.length < 6 || rows.length % 6)
    throw new Error("Expected complete groups of six tab lines from high e| to low E|. Check OCR first.");
  type Hit = { midi: number; start: number; duration: number; velocity: number };
  const hits: Hit[] = [];
  let columns = 0;
  for (let i = 0; i < rows.length; i += 6) {
    let width = 0;
    for (let s = 0; s < 6; s++) {
      const body = rows[i + s]!.slice(rows[i + s]!.indexOf("|") + 1).replace(/[|hHpPbBrR/\\~]/g, "");
      width = Math.max(width, body.length);
      let prior: Hit | undefined;
      for (const m of body.matchAll(/\d+|x/gi)) {
        const muted = m[0].toLowerCase() === "x";
        const fret = muted ? 0 : z.int().min(0).max(36).parse(Number(m[0]));
        const start = (columns + m.index) * q.columnBeats;
        if (prior) prior.duration = Math.min(prior.duration, start - prior.start);
        prior = {
          start,
          midi: strings[s]! + fret + capo,
          duration: muted ? 0.125 : q.columnBeats * q.sustainColumns,
          velocity: muted ? Math.max(1, q.velocity - 38) : q.velocity,
        };
        hits.push(prior);
        if (hits.length * q.repeat > 25000) throw new Error("Tab is too long.");
      }
    }
    columns += width;
  }
  if (!hits.length || columns * q.columnBeats * q.repeat > 10000) throw new Error("No playable frets or tab too long.");
  const span = columns * q.columnBeats;
  const notes = Array.from({ length: q.repeat }, (_, i) => hits.map((n) => ({ ...n, start: n.start + i * span })))
    .flat()
    .sort((a, b) => a.start - b.start);
  const style = q.style === "auto" ? (bpm > 150 ? "metal" : bpm < 90 ? "folk" : "rock") : q.style;
  const parts: object[] = [{ name: "Guitar", program: style === "metal" ? 30 : 25, notes }];
  if (q.arrange && q.bass) {
    const lows = new Map<number, number>();
    for (const n of notes) lows.set(n.start, Math.min(n.midi, lows.get(n.start) ?? 127));
    parts.push({
      name: "Bass",
      program: 33,
      notes: [...lows].map(([start, n]) => ({
        start,
        midi: 28 + ((n - 28 + 120) % 12),
        duration: Math.min(0.8, q.columnBeats * q.sustainColumns),
      })),
    });
  }
  if (q.arrange && q.drums) {
    const beat = style === "metal" ? 0.25 : style === "folk" ? 1 : 0.5;
    const drums: object[] = [];
    for (let n = 0; n < span * q.repeat; n += beat) {
      const start = style === "blues" && n % 1 ? n + 1 / 6 : n;
      drums.push({ start, drum: style === "blues" ? "ride" : "hihat", duration: 0.12, velocity: n % 1 ? 50 : 75 });
      if (!(n % 1)) drums.push({ start, drum: n % 2 ? "snare" : "kick", duration: 0.2 });
      if (style === "pop" && n % 4 === 2.5) drums.push({ start, drum: "kick", duration: 0.2 });
    }
    parts.push({ name: "Drums", is_percussion: true, notes: drums });
  }
  return compileScore({ title: q.title ?? "Tab", bpm, parts });
}

export type Line = { x: number; y: number; height: number; text: string; confidence: number };
export async function recognize(path: string): Promise<Line[]> {
  await readBounded(path, 20 * 1024 * 1024);
  const binary = fileURLToPath(new URL("../../../bin/tab-ocr", import.meta.url));
  const { stdout } = await promisify(execFile)(binary, [path], { timeout: 150000, maxBuffer: 2 * 1024 * 1024 });
  return JSON.parse(stdout) as Line[];
}
export function recoverTab(lines: Line[]) {
  const rows: Line[][] = [];
  for (const line of [...lines].sort((a, b) => a.y - b.y)) {
    const last = rows.at(-1);
    if (last && Math.abs(last[0]!.y - line.y) < line.height * 0.5) last.push(line);
    else rows.push([line]);
  }
  const text = rows
    .map((r) =>
      r
        .sort((a, b) => a.x - b.x)
        .map((l) => l.text)
        .join(""),
    )
    .join("\n");
  // Vision can drop the separator, use a visually identical Cyrillic letter
  // or read the final bar as 1. Only trim a 1 when other strings agree on width.
  const repaired = text
    .replace(/А/g, "A")
    .replace(/В/g, "B")
    .replace(/Е/g, "E")
    .replace(/^([A-Ga-g][b#]?)\s*(?=[-–—_])/gm, "$1|");
  const strings = normalizedTab(repaired).split("\n");
  const tab = strings
    .map((row, i) => {
      const group = strings.slice(i - (i % 6), i - (i % 6) + 6);
      return /--1$/.test(row) && group.filter((r) => r.length === row.length - 1).length >= 4 ? row.slice(0, -1) : row;
    })
    .join("\n");
  return {
    text:
      repaired
        .split("\n")
        .filter((s) => !normalizedTab(s))
        .join("\n") +
      "\n" +
      tab,
    rawText: text,
    tab,
    lines: tab ? tab.split("\n").length : 0,
    lowConfidence: lines.filter((l) => l.confidence < 0.7).length,
    review: "Verify fret numbers and spacing before playback.",
  };
}
