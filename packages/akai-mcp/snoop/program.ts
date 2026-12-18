// MPC programs from jeffwoods/mpc-mcp program.py (f8fbd5941288, MIT).
import { gunzipSync } from "node:zlib";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { DOMParser, XMLSerializer, type Element } from "@xmldom/xmldom";
import { createHash } from "node:crypto";
import * as z from "zod/v4";
import { tool, input, title, newFolder, bounded, pathField } from "./common.js";
import { note, numberOf } from "./midi.js";

export function decompress(data: Buffer) {
  return data[0] === 31 && data[1] === 139 ? gunzipSync(data, { maxOutputLength: 32 * 1024 * 1024 }) : data;
}
export function parseXml(text: string) {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error("XML declarations of entities or DTDs are unsupported.");
  const root = new DOMParser({
    onError: (level, msg) => {
      if (level !== "warning") throw new Error(msg);
    },
  }).parseFromString(text, "application/xml").documentElement;
  if (!root) throw new Error("Missing XML root.");
  return root;
}
const children = (node: Element, tag: string) => Array.from(node.getElementsByTagName(tag));
const get = (el: Element, tag: string) => el.getElementsByTagName(tag).item(0)?.textContent?.trim() ?? "";
function set(el: Element, tag: string, value: number | string) {
  const target = el.getElementsByTagName(tag).item(0);
  if (!target) throw new Error("Missing template field " + tag);
  target.textContent = String(value);
}
const layer = (el: Element) => children(el, "Layer").find((l) => get(l, "SampleName"));
const fields = { sample: pathField, tune: z.int().min(-48).max(48).default(0) };
const pad = z.object({ ...fields, note, muteGroup: z.int().min(0).max(128).default(0) });
const zone = z.object({
  ...fields,
  root: note,
  low: note.optional(),
  high: note.optional(),
  loopStart: z.int().min(0).optional(),
});
type Pad = z.infer<typeof pad>;
type Zone = z.infer<typeof zone>;
const hashes = {
  Drum: "43322f130d0cedf3887d26274300096f14857cf2d1a0ee9540a9fa05fd025cd1",
  Keygroup: "3bf600482e59cca40f7e702ac34590748c9bee0727af40d97af60a8b7b1fa470",
};
function wavInfo(data: Buffer) {
  if (data.toString("ascii", 0, 4) !== "RIFF" || data.toString("ascii", 8, 12) !== "WAVE")
    throw new Error("Use WAV samples.");
  let align = 0,
    length = 0,
    unity: number | undefined;
  for (let i = 12; i + 8 <= data.length; ) {
    const tag = data.toString("ascii", i, i + 4),
      size = data.readUInt32LE(i + 4);
    i += 8;
    if (i + size > data.length) throw new Error("Truncated WAV.");
    if (tag === "fmt " && size >= 16) {
      if (![1, 3, 65534].includes(data.readUInt16LE(i))) throw new Error("Expected PCM or float WAV.");
      align = data.readUInt16LE(i + 12);
    }
    if (tag === "data") length = size;
    if (tag === "smpl" && size >= 16) unity = data.readUInt32LE(i + 12);
    i += size + (size % 2);
  }
  if (!align || !length || length % align) throw new Error("Incomplete WAV.");
  return { frames: length / align, unity };
}
async function build(root: string, name: string, kind: keyof typeof hashes, entries: (Pad | Zone)[], release?: number) {
  const compressed = await readFile(new URL("../../templates/blank-2.15.1." + kind + ".xpm.gz", import.meta.url));
  if (createHash("sha256").update(compressed).digest("hex") !== hashes[kind])
    throw new Error("Unexpected program template.");
  const doc = parseXml(decompress(compressed).toString());
  set(doc, "ProgramName", name);
  const instruments = children(doc, "Instrument");
  const pads = children(doc, "PadNote");
  const drumMap = new Map(pads.map((p) => [Number(get(p, "Note")), Number(p.getAttribute("number"))]));
  const used = new Set<number>();
  let previous = -1,
    total = 0;
  const jobs = entries.map((entry, i) => {
    if ("note" in entry) {
      const midi = numberOf(entry.note),
        number = drumMap.get(midi);
      const ins = instruments.find((t) => Number(t.getAttribute("number")) === number);
      if (!ins || used.has(midi)) throw new Error("Unknown or duplicate drum note.");
      used.add(midi);
      set(ins, "MuteGroup", entry.muteGroup);
      set(ins, "TuneCoarse", entry.tune);
      return { entry, ins };
    }
    const next = entries[i + 1] as Zone | undefined;
    const base = numberOf(entry.root);
    const low = entry.low === undefined ? previous + 1 : numberOf(entry.low);
    const high =
      entry.high !== undefined
        ? numberOf(entry.high)
        : !next
          ? 127
          : next.low !== undefined
            ? numberOf(next.low) - 1
            : Math.floor((base + numberOf(next.root)) / 2);
    if (low <= previous || low > high || high > 127) throw new Error("Overlapping or empty key range.");
    previous = high;
    const original = instruments[0]!;
    const ins = original.cloneNode(true) as Element;
    ins.setAttribute("number", String(i + 1));
    original.parentNode!.insertBefore(ins, original);
    set(ins, "LowNote", low);
    set(ins, "HighNote", high);
    if (release !== undefined) set(ins, "VolumeRelease", release.toFixed(6));
    if (!i)
      for (const p of pads)
        set(p, "Note", (Math.min(Math.ceil(low / 12) * 12, 120) + Number(p.getAttribute("number")) - 1) % 128);
    return { entry, ins };
  });
  if (kind === "Keygroup") {
    const old = instruments[0]!;
    old.parentNode!.removeChild(old);
    set(doc, "KeygroupNumKeygroups", entries.length);
  }
  const dir = await newFolder(root, name);
  const samples = new Map<string, { name: string; frames: number }>();
  for (const { entry, ins } of jobs) {
    const source = input(root, entry.sample);
    let sample = samples.get(source);
    if (!sample) {
      const data = await bounded(source, 128 * 1024 * 1024);
      if ((total += data.length) > 512 * 1024 * 1024) throw new Error("Combined WAV inputs exceed 512 MiB.");
      const stem = basename(source, extname(source))
        .replace(/[^\p{L}\p{N} _-]/gu, "_")
        .slice(0, 60);
      sample = { name: samples.size + 1 + "-" + stem, frames: wavInfo(data).frames };
      await writeFile(join(dir, sample.name + ".wav"), data, { flag: "wx" });
      samples.set(source, sample);
    }
    const first = children(ins, "Layer")[0]!;
    set(ins, "FilterType", 0);
    set(first, "SampleName", sample.name);
    set(first, "SliceEnd", sample.frames - 1);
    if ("root" in entry) {
      set(first, "RootNote", numberOf(entry.root) + 1);
      set(first, "TuneCoarse", entry.tune);
      set(first, "KeyTrack", "True");
      if (entry.loopStart !== undefined) {
        if (entry.loopStart >= sample.frames) throw new Error("Loop outside sample.");
        set(first, "LoopStart", entry.loopStart);
        set(first, "LoopEnd", sample.frames - 1);
        set(first, "SliceLoopStart", entry.loopStart);
        set(first, "SliceLoop", 1);
      }
    }
  }
  const path = join(dir, name + "." + kind + ".xpm");
  await writeFile(path, '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(doc), {
    flag: "wx",
  });
  return { path, folder: dir, samples: [...samples.values()].map((s) => s.name + ".wav") };
}
export async function program(path: string, kind?: "Drum" | "Keygroup") {
  const doc = parseXml(decompress(await bounded(path)).toString());
  const p = children(doc, "Program")[0];
  const type = p?.getAttribute("type");
  if (!p || (kind && type !== kind)) throw new Error("Expected " + (kind ?? "MPC") + " program.");
  const samples = [
    ...new Set(
      children(p, "SampleName")
        .map((t) => t.textContent?.trim())
        .filter((v): v is string => !!v),
    ),
  ];
  if (!kind) return { name: get(p, "ProgramName"), type, samples };
  const map = new Map(children(p, "PadNote").map((n) => [Number(n.getAttribute("number")), Number(get(n, "Note"))]));
  const files = (await readdir(dirname(path), { withFileTypes: true })).filter(
    (f) => f.isFile() && /\.(wav|aiff?|flac|mp3)$/i.test(f.name),
  );
  const rows = [];
  for (const ins of children(p, "Instrument")) {
    const l = layer(ins);
    if (!l) continue;
    const sampleName = get(l, "SampleName");
    const file = files.find((f) => basename(f.name, extname(f.name)).toLowerCase() === sampleName.toLowerCase());
    const sample = file ? join(dirname(path), file.name) : null;
    const n = Number(ins.getAttribute("number"));
    if (kind === "Drum")
      rows.push({
        pad: n,
        note: map.get(n),
        sample,
        sampleName,
        tune: Number(get(ins, "TuneCoarse")),
        muteGroup: Number(get(ins, "MuteGroup")),
      });
    else {
      let root = Number(get(l, "RootNote")) - 1;
      if (root < 0)
        root = sample && /\.wav$/i.test(sample) ? (wavInfo(await bounded(sample, 134217728)).unity ?? 60) : 60;
      rows.push({
        sample,
        sampleName,
        root,
        low: Number(get(ins, "LowNote")),
        high: Number(get(ins, "HighNote")),
        tune: Number(get(l, "TuneCoarse")),
        loopStart: Number(get(l, "SliceLoop")) || get(l, "Loop") === "True" ? Number(get(l, "LoopStart")) : undefined,
      });
    }
  }
  return { name: get(p, "ProgramName"), type, samples, rows };
}
export function programTools(root: string) {
  const file = z.object({ path: pathField });
  return [
    tool(
      "akai_build_drum_program",
      "Build a new MPC drum XPM with WAV copies, per-pad tuning and mute groups.",
      z.object({ name: title, pads: z.array(pad).min(1).max(128) }),
      "draft",
      (q) => build(root, q.name, "Drum", q.pads),
    ),
    tool(
      "akai_build_keygroup_program",
      "Build a multisampled keygroup XPM with automatic or explicit key ranges, loops and envelope release.",
      z.object({ name: title, zones: z.array(zone).min(1).max(128), release: z.number().min(0).max(1).optional() }),
      "draft",
      (q) =>
        build(
          root,
          q.name,
          "Keygroup",
          q.zones.sort((a, b) => numberOf(a.root) - numberOf(b.root)),
          q.release,
        ),
    ),
    tool("akai_summarize_program", "Inspect an MPC XPM program name, type and sample references.", file, "read", (q) =>
      program(input(root, q.path)),
    ),
    tool("akai_read_drum_pads", "Read each populated pad's first layer and matching local sample.", file, "read", (q) =>
      program(input(root, q.path), "Drum"),
    ),
    tool(
      "akai_read_keygroup_zones",
      "Read populated keygroup zones, note ranges, tuning and loop starts.",
      file,
      "read",
      (q) => program(input(root, q.path), "Keygroup"),
    ),
  ];
}
