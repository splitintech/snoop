// Ported from jeffwoods/mpc-mcp project.py, sequence.py and check.py (f8fbd5941288, MIT).
import { lstat, readdir, stat } from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { parseMidi } from "midi-file";
import type { Element } from "@xmldom/xmldom";
import * as z from "zod/v4";
import { bounded, input, pathField, tool } from "./common.js";
import { parseXml, program, decompress } from "./program.js";

function objectOf(el: Element, depth = 0): unknown {
  if (depth > 60) throw new Error("XML too deep.");
  const children = Array.from(el.childNodes).filter((n) => n.nodeType === 1) as Element[];
  const out: Record<string, unknown> = Object.create(null);
  for (const a of Array.from(el.attributes)) out["@" + a.name] = a.value;
  if (!children.length) {
    const value = el.textContent?.trim() ?? "";
    if (!el.attributes.length) return value;
    out["#text"] = value;
  }
  for (const child of children) {
    const name = child.tagName,
      value = objectOf(child, depth + 1);
    if (!Object.hasOwn(out, name)) out[name] = value;
    else {
      if (!Array.isArray(out[name])) out[name] = [out[name]];
      (out[name] as unknown[]).push(value);
    }
  }
  return out;
}
async function decode(path: string) {
  const source = await bounded(path),
    buf = decompress(source);
  const container = source === buf ? "plain" : "gzip";
  const text = buf.toString().trim();
  if (buf.subarray(0, 4).toString() === "MThd") return { container, format: "midi" };
  if (text.startsWith("<")) return { container, format: "xml", data: objectOf(parseXml(text)) };
  const first = text.search(/[[{]/);
  if (first >= 0 && first < 2048) {
    try {
      return { container, format: "json", data: JSON.parse(text.slice(first)) as unknown };
    } catch {
      /* fall through to a bounded preview */
    }
  }
  return text.includes("\0")
    ? { container, format: "binary", bytes: buf.length, head: buf.subarray(0, 64).toString("hex") }
    : { container, format: "text", preview: text.slice(0, 4000) };
}
function outline(value: unknown, depth: number): unknown {
  if (!value || typeof value !== "object") return typeof value === "string" ? value.slice(0, 320) : value;
  if (!depth) return { size: Object.keys(value).length };
  if (Array.isArray(value)) return value.slice(0, 8).map((v) => outline(v, depth - 1));
  return Object.fromEntries(
    Object.entries(value)
      .slice(0, 32)
      .map(([k, v]) => [k, outline(v, depth - 1)]),
  );
}
function lookup(data: unknown, path: string) {
  let current = data;
  for (const k of path.split(".").filter(Boolean)) {
    if (!current || typeof current !== "object" || !Object.hasOwn(current, k)) throw new Error("No field " + path);
    current = (current as Record<string, unknown>)[k];
  }
  return current;
}
function find(data: unknown, key: string, base = "", result: string[] = []) {
  if (data && typeof data === "object" && base.length < 512) {
    for (const [k, v] of Object.entries(data)) {
      if (result.length >= 50) break;
      const path = base ? base + "." + k : k;
      if (k.toLowerCase().includes(key.toLowerCase())) result.push(path);
      find(v, key, path, result);
    }
  }
  return result;
}
function clipped(value: unknown) {
  const json = JSON.stringify(value);
  return json.length > 32000 ? { truncated: true, size: json.length, preview: json.slice(0, 32000) } : value;
}
async function sequence(path: string) {
  const mid = parseMidi(decompress(await bounded(path, 8388608)));
  const ppq = mid.header.ticksPerBeat;
  if (!ppq) throw new Error("SMPTE timebase unsupported.");
  const tempos: object[] = [],
    meters: object[] = [],
    keys: object[] = [];
  const tracks = mid.tracks.map((events, index) => {
    let tick = 0,
      name = "",
      program = "",
      type = "",
      pressure = 0,
      unknown = 0,
      standardNotes = 0;
    let muted: boolean | null = null;
    const notes = [];
    for (const e of events) {
      tick += e.deltaTime;
      if (e.type === "trackName") name = e.text.replace(/\0+$/, "");
      if (e.type === "noteOn") standardNotes++;
      if (e.type === "noteAftertouch") pressure++;
      if (e.type === "setTempo") tempos.push({ tick, bpm: 60000000 / e.microsecondsPerBeat });
      if (e.type === "timeSignature") meters.push({ tick, numerator: e.numerator, denominator: e.denominator });
      if (e.type === "keySignature") keys.push({ tick, key: e.key, scale: e.scale });
      if (e.type !== "sequencerSpecific") continue;
      const d = Buffer.from(e.data);
      if (d[0] !== 71 || d[1] !== 97) {
        unknown++;
        continue;
      }
      if (d[2] === 17 && d.length >= 12) {
        let length = 0;
        for (let j = 10; j < Math.min(14, d.length); j++) length |= (d[j]! & 127) << (7 * (j - 10));
        notes.push({ note: d[4], velocity: d[5], start: tick / ppq, length: Math.max(1, length) / ppq });
      } else if (d[2] === 16) {
        type = ({ 0: "Drum", 1: "Keygroup", 3: "Plugin" } as Record<number, string>)[d[5]!] ?? "unknown";
        for (let j = Math.max(6, d.length - 256); j < d.length; j++) {
          if (d[j] === d.length - j - 1 && d.subarray(j + 1).every((c) => c >= 32 && c < 127)) {
            program = d.subarray(j + 1).toString();
            break;
          }
        }
        const pos = d.lastIndexOf(Buffer.from([0, 100, 0, 0, 0, 0, 0]));
        if (pos > 6) muted = Boolean(d[pos - 1]! & 1);
      } else if (d[2] !== 21) unknown++;
    }
    return { index, name, program, type, muted, notes, pressure, unknown, standardNotes };
  });
  return { ppq, tempos, meters, keys, tracks };
}

const extensions = new Set([
  ".xpj",
  ".xpm",
  ".xal",
  ".sxq",
  ".mid",
  ".midi",
  ".xfx",
  ".xmd",
  ".xpn",
  ".wav",
  ".aif",
  ".aiff",
  ".flac",
  ".mp3",
]);
async function scan(folder: string, limit = 500) {
  const files: string[] = [];
  let visited = 0;
  async function walk(dir: string, depth: number) {
    for (const f of await readdir(dir, { withFileTypes: true })) {
      if (++visited > 20000 || files.length >= limit) break;
      if (f.name.startsWith(".") || f.isSymbolicLink()) continue;
      const path = join(dir, f.name);
      if (f.isDirectory() && depth < 12) await walk(path, depth + 1);
      else if (f.isFile() && extensions.has(extname(f.name).toLowerCase())) files.push(relative(folder, path));
    }
  }
  await walk(folder, 0);
  return { files, truncated: visited > 20000 || files.length >= limit };
}
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(strings) : typeof v === "string" ? [v] : []);
async function standalone(path: string, version: string, ramGB: number) {
  if (extname(path).toLowerCase() !== ".xpj") throw new Error("Expected an .xpj project.");
  const { data, format, container } = await decode(path);
  const dataDir = join(dirname(path), basename(path, extname(path)) + "_[ProjectData]");
  const media = new Set<string>(), unresolvedMedia = new Set<string>();
  const checks: { name: string; status: "pass" | "warn" | "fail"; detail: unknown }[] = [];
  const check = (name: string, status: "pass" | "warn" | "fail", detail: unknown) =>
    checks.push({ name, status, detail });
  const field = (k: string) => {
    try {
      return lookup(data, k);
    } catch {
      return undefined;
    }
  };
  const saved = format === "json" && container === "gzip" ? "3.0" : String(field("Version.Application_Version") ?? "");
  const [major = 0, minor = 0] = saved.split(".").map(Number),
    [target = 0, sub = 0] = version.split(".").map(Number);
  check("version", major > target ? "fail" : !major || (major === target && minor > sub) ? "warn" : "pass", {
    saved,
    target: version,
  });
  const dirInfo = await lstat(dataDir).catch(() => null);
  if (!dirInfo?.isDirectory()) check("project data", "fail", "Missing or linked project data directory.");
  else {
    const { files, truncated } = await scan(dataDir, 5000);
    const listed = strings(field("FileList.File"));
    const missing = listed.filter(
      (f) => !files.includes(relative(dataDir, resolve(dirname(path), f.replaceAll("\\", "/")))),
    );
    check("files", missing.length ? "fail" : !listed.length || truncated ? "warn" : "pass", { missing, truncated });
    // Check project references, never accept a stray WAV dropped next to an XPJ.
    // JSON and XML revisions keep the paths in different fields.
    const visit = (item: unknown, depth = 0) => {
      if (depth > 60) throw Error("Project media nesting too deep.");
      if (item && typeof item === "object") {
        for (const value of Object.values(item)) visit(value, depth + 1);
      } else if (typeof item === "string" && /\.(wav|aiff?|mp3|flac)$/i.test(item)) {
        const path = item.replaceAll("\\", "/");
        const candidates = new Set([resolve(dirname(dataDir), path), resolve(dataDir, path)]);
        const matches = [...candidates].map((candidate) => relative(dataDir, candidate)).filter((f) => files.includes(f));
        if (matches.length === 1) media.add(matches[0]!);
        else unresolvedMedia.add(item);
      }
    };
    visit(data);
    check("media references", unresolvedMedia.size ? "fail" : truncated ? "warn" : "pass", { unresolved: [...unresolvedMedia] });
    const samples = files.filter((f) => /\.(wav|aiff?|mp3|flac)$/i.test(f));
    let bytes = 0;
    for (const f of samples) bytes += (await stat(join(dataDir, f))).size;
    check(
      "sample memory",
      bytes > ramGB * 2 ** 30 ? "fail" : samples.some((s) => /\.(mp3|flac)$/i.test(s)) ? "warn" : "pass",
      { bytes, ramGB, basis: "On-disk sample bytes. Decoded memory can differ." },
    );
    const names = new Set(samples.map((f) => basename(f, extname(f)).toLowerCase()));
    const absent: string[] = [],
      plugins: string[] = [],
      muted: string[] = [];
    for (const f of files) {
      const file = join(dataDir, f);
      if (/\.xpm$/i.test(f)) {
        const p = await program(file);
        for (const s of p.samples) if (!names.has(s.toLowerCase())) absent.push(s);
        if (p.type === "Plugin") plugins.push(f);
      } else if (/\.sxq$/i.test(f)) {
        const seq = await sequence(file);
        for (const track of seq.tracks) {
          if (track.muted) muted.push(f + " " + track.name);
          if (track.type === "Plugin") plugins.push(track.program || f);
        }
      }
    }
    check("samples", absent.length ? "fail" : "pass", absent);
    check("plugins", plugins.length ? "warn" : "pass", plugins);
    check("mix", muted.length ? "warn" : "pass", { muted });
  }
  return {
    format,
    checks,
    referencedAudio: [...media].sort(),
    compatible: checks.some((c) => c.status === "fail") ? false : checks.some((c) => c.status === "warn") ? null : true,
  };
}
export function projectTools(root: string) {
  return [
    tool(
      "akai_read_mpc_sequence",
      "Read MPC-native SXQ notes, named programs, mute, pressure and conductor events.",
      z.object({ path: pathField }),
      "read",
      async (q) => sequence(input(root, q.path)),
    ),
    tool(
      "akai_scan_mpc_folder",
      "List local projects, sequences, programs and media. Skips links and hidden files.",
      z.object({ folder: pathField }),
      "read",
      async (q) => scan(input(root, q.folder)),
    ),
    tool(
      "akai_check_mpc_project",
      "Check standalone OS compatibility, listed files, sample memory and references, plug-ins and mutes.",
      z.object({
        path: pathField,
        osVersion: z
          .string()
          .regex(/^\d+(\.\d+){0,2}$/)
          .default("2.15"),
        ramGB: z.number().positive().max(128).default(2),
      }),
      "read",
      async (q) => standalone(input(root, q.path), q.osVersion, q.ramGB),
    ),
    tool(
      "akai_inspect_mpc_project",
      "Inspect gzip or plain MPC XML, JSON and metadata. Query a dotted field path or find keys.",
      z.object({
        path: pathField,
        mode: z.enum(["outline", "info", "find", "path"]).default("outline"),
        query: z.string().max(500).default(""),
        depth: z.int().min(0).max(10).default(3),
      }),
      "read",
      async (q) => {
        const { data, ...info } = await decode(input(root, q.path));
        if (data === undefined || q.mode === "info") return info;
        if (q.mode === "find") return { paths: find(data, q.query) };
        const value = lookup(data, q.query);
        return q.mode === "path" ? { value: clipped(value) } : { ...info, outline: clipped(outline(value, q.depth)) };
      },
    ),
  ];
}
