// MusicXML partwise reader ported from extao15 score_midi.py, f3d12e8b2488 (MIT).
import { DOMParser, type Element } from "@xmldom/xmldom";
import { execFile } from "node:child_process";
import { open } from "node:fs/promises";
import { promisify } from "node:util";
import { compileScore } from "./score.js";

export async function readBounded(path: string, max = 8 * 1024 * 1024) {
  const file = await open(path, "r");
  try {
    const stat = await file.stat();
    if (!stat.isFile() || !stat.size || stat.size > max)
      throw new Error("Expected a nonempty file of at most " + max + " bytes.");
    const buf = Buffer.alloc(stat.size);
    let at = 0;
    while (at < buf.length) {
      const { bytesRead } = await file.read(buf, at, buf.length - at, at);
      if (!bytesRead) throw new Error("File changed while reading.");
      at += bytesRead;
    }
    return buf;
  } finally {
    await file.close();
  }
}
function xml(source: string) {
  if (/<!ENTITY|<!DOCTYPE[^>]*\[/i.test(source) || Buffer.byteLength(source) > 8388608)
    throw new Error("Unsupported XML size or entity declaration.");
  const root = new DOMParser({
    onError: (level, msg) => {
      if (level !== "warning") throw new Error(msg);
    },
  }).parseFromString(source.replace(/<!DOCTYPE[^>]*>/i, ""), "application/xml").documentElement;
  if (!root) throw new Error("Missing XML root.");
  return root;
}
const all = (n: Element, tag: string) => Array.from(n.getElementsByTagNameNS("*", tag));
const child = (n: Element, tag: string) => n.getElementsByTagNameNS("*", tag).item(0);
const text = (n: Element, tag: string) => child(n, tag)?.textContent?.trim();
export async function readScore(path: string) {
  const data = await readBounded(path);
  if (data.toString("ascii", 0, 2) !== "PK") return data.toString();
  const entry = async (name: string) => {
    if (!/^[\w][\w./ -]*$/u.test(name) || name.includes("..")) throw new Error("Invalid compressed score entry.");
    return (await promisify(execFile)("/usr/bin/unzip", ["-p", path, name], { maxBuffer: 8388608, timeout: 10000 }))
      .stdout;
  };
  const name = child(xml(await entry("META-INF/container.xml")), "rootfile")?.getAttribute("full-path");
  if (!name) throw new Error("No score in MXL container.");
  return entry(name);
}

function expand(part: Element) {
  const measures = all(part, "measure");
  const output: Element[] = [];
  let start = 0,
    pass = 1,
    visits = 0,
    ending: number[] = [];
  for (let i = 0; i < measures.length; i++) {
    if (++visits > 20000) throw new Error("Too many repeat passes.");
    const m = measures[i]!;
    const repeats = all(m, "repeat");
    if (repeats.some((r) => r.getAttribute("direction") === "forward") && pass === 1) start = i;
    const endings = all(m, "ending");
    const first = endings.find((e) => e.getAttribute("type") === "start");
    if (first) ending = (first.getAttribute("number") ?? "").split(",").map(Number);
    if (!ending.length || ending.includes(pass)) {
      const style = child(m, "measure-repeat");
      const previous = output[output.length - Number(style?.textContent || 1)];
      output.push(style && style.getAttribute("type") !== "stop" && previous ? previous : m);
    }
    if (endings.some((e) => e.getAttribute("type") !== "start")) ending = [];
    const back = repeats.find((r) => r.getAttribute("direction") === "backward");
    if (back && pass < Math.min(Number(back.getAttribute("times") || 2), 16)) {
      pass++;
      i = start - 1;
      ending = [];
    } else if (back) {
      start = i + 1;
      // Keep the pass number for alternative endings, then reset it for the next independent repeat.
      const following = measures[start];
      if (!following || !all(following, "ending").some((e) => e.getAttribute("type") === "start")) pass = 1;
    } else if (
      pass > 1 &&
      start <= i &&
      endings.some((e) => e.getAttribute("type") !== "start") &&
      measures[start - 1] &&
      all(measures[start - 1]!, "repeat").some((r) => r.getAttribute("direction") === "backward")
    ) {
      pass = 1;
      start = i + 1;
    }
    if (output.length > 10000) throw new Error("Score has too many measures.");
  }
  return output;
}
export function musicXML(source: string, title?: string, bpm?: number) {
  const root = xml(source);
  if (root.localName !== "score-partwise") throw new Error("Expected score-partwise MusicXML.");
  const descriptions = all(root, "score-part");
  const tempo_changes: object[] = [],
    time_signature_changes: object[] = [],
    key_changes: object[] = [];
  let budget = 200000;
  const parts = all(root, "part")
    .map((part, i) => {
      const def = descriptions.find((d) => d.getAttribute("id") === part.getAttribute("id")) ?? part;
      const name = text(def, "part-name") ?? "Part " + (i + 1);
      const notes: { midi: number; start: number; duration: number; velocity: number; articulation: string }[] = [];
      const ties = new Map<string, (typeof notes)[number]>();
      let cursor = 0,
        divisions = 1,
        transpose = 0,
        velocity = 90,
        width = 4,
        octave = 0;
      for (const m of expand(part)) {
        let last = cursor,
          end = cursor;
        const base = cursor;
        for (const item of Array.from(m.childNodes)) {
          if (--budget < 0) throw new Error("MusicXML expansion too large.");
          if (item.nodeType !== 1) continue;
          const el = item as Element;
          if (el.localName === "attributes") {
            divisions = Number(text(el, "divisions") ?? divisions);
            if (!(divisions > 0)) throw new Error("Invalid MusicXML divisions.");
            const tr = child(el, "transpose");
            if (tr) transpose = Number(text(tr, "chromatic") ?? 0) + 12 * Number(text(tr, "octave-change") ?? 0);
            const meter = child(el, "time");
            if (meter && text(meter, "beats")) {
              const beats = text(meter, "beats")!
                .split("+")
                .reduce((a, b) => a + Number(b), 0);
              const unit = Number(text(meter, "beat-type"));
              width = (beats * 4) / unit;
              if (!i) time_signature_changes.push({ beat: cursor, meter: [beats, unit] });
            }
            if (!i && text(el, "fifths") != null)
              key_changes.push({
                beat: cursor,
                fifths: Number(text(el, "fifths")),
                mode: text(el, "mode") === "minor" ? "minor" : "major",
              });
          } else if (el.localName === "direction" || el.localName === "sound") {
            const sound = el.localName === "sound" ? el : child(el, "sound");
            const tempo = sound?.getAttribute("tempo") ?? text(el, "per-minute");
            if (tempo && !bpm)
              tempo_changes.push({ beat: cursor + Number(text(el, "offset") ?? 0) / divisions, bpm: Number(tempo) });
            const shift = child(el, "octave-shift");
            if (shift)
              octave = shift.getAttribute("type") === "stop" ? 0 : shift.getAttribute("type") === "down" ? 12 : -12;
            const dyn = sound?.getAttribute("dynamics");
            if (dyn) velocity = Math.max(1, Math.min(127, Math.round(Number(dyn) * 0.9)));
          } else if (el.localName === "forward" || el.localName === "backup") {
            cursor += (Number(text(el, "duration")) / divisions) * (el.localName === "forward" ? 1 : -1);
            if (cursor < base - 1e-6) throw new Error("Invalid MusicXML backup.");
          } else if (el.localName === "note") {
            const grace = !!child(el, "grace"),
              chord = !!child(el, "chord");
            const duration = grace ? 0.125 : Number(text(el, "duration")) / divisions;
            const start = chord ? last : grace ? Math.max(base, cursor - duration) : cursor;
            if (!chord && !grace) {
              last = start;
              cursor += duration;
            }
            if (!child(el, "rest")) {
              const step = text(el, "step") ?? text(el, "display-step") ?? "";
              const semitones = [0, 2, 4, 5, 7, 9, 11]["CDEFGAB".indexOf(step)];
              const instrument = child(el, "instrument")?.getAttribute("id");
              const drum = all(def, "midi-instrument").find((n) => n.getAttribute("id") === instrument);
              const midi =
                drum && text(drum, "midi-unpitched")
                  ? Number(text(drum, "midi-unpitched")) - 1
                  : (Number(text(el, "octave") ?? text(el, "display-octave")) + 1) * 12 +
                    Number(semitones) +
                    Number(text(el, "alter") ?? 0) +
                    transpose +
                    octave;
              const types = [...all(el, "tie"), ...all(el, "tied")].map((t) => t.getAttribute("type"));
              const id = [text(el, "voice"), text(el, "staff"), midi].join(":");
              const prior = types.includes("stop") ? ties.get(id) : undefined;
              const note = prior ?? {
                midi,
                start,
                duration,
                velocity,
                articulation: ["staccato", "accent", "tenuto", "marcato"].filter((t) => child(el, t)).join(" "),
              };
              if (prior) prior.duration = start + duration - prior.start;
              else notes.push(note);
              if (types.includes("start")) ties.set(id, note);
              else ties.delete(id);
            }
          }
          end = Math.max(end, cursor);
        }
        cursor = end === base ? base + width : end;
      }
      const program = text(def, "midi-program"),
        channel = text(def, "midi-channel");
      return {
        name,
        program: program ? Number(program) - 1 : undefined,
        channel: channel ? Number(channel) : undefined,
        is_percussion: channel === "10" || !!child(def, "midi-unpitched"),
        notes,
      };
    })
    .filter((p) => p.notes.length);
  return compileScore({
    title: title ?? text(root, "work-title") ?? text(root, "movement-title") ?? "Score",
    bpm,
    parts,
    tempo_changes,
    time_signature_changes,
    key_changes,
  });
}
