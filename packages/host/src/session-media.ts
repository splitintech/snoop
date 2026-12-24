import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { z } from "zod";
import { parseProjectData, midiRegions } from "@snoop/garageband-mcp";
import { midiToSong } from "@snoop/midi";
import {
  barBeatToTick,
  decodeAudio,
  RATE,
  wave,
  tickToSeconds,
  secondsToTicks,
  Sha256,
  Slug,
  type MidiPart,
  type RevisionFile,
} from "@snoop/song";
import { source, checkedBytes, hash, type Roots } from "./transfers.js";
import { expect } from "./session-native.js";
import type { SessionContext } from "./sessions.js";

const input = source.extend({ file: z.string().regex(/^[a-z0-9][a-z0-9 _-]{0,99}\.(band|mid|wav|mmp)$/i) });
async function media(roots: Roots, file: string) {
  const band = /\.band$/i.test(file);
  const bytes = await checkedBytes(
    band ? roots.garageband : roots.lmms,
    band ? "donors/" + file + "/Alternatives/000/ProjectData" : file,
  );
  const sha256 = hash(bytes);
  const parts: MidiPart[] = [];
  let ppq = 960;
  if (/\.mmp$/i.test(file)) return { kind: "project" as const, sha256 };
  if (/\.wav$/i.test(file)) {
    const temp = await mkdtemp(join(tmpdir(), "snoop-return-"));
    try {
      const path = join(temp, "clip.wav");
      await writeFile(path, bytes, { flag: "wx" });
      const audio = await decodeAudio(path);
      expect(audio.frames > 0 && audio.pcm.some((byte) => byte !== 0), "Empty or silent audio return.");
      return { kind: "audio" as const, sha256, seconds: audio.frames / RATE, data: wave(audio.pcm, audio.frames) };
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }
  expect(bytes.length <= 16 * 1024 * 1024, "MIDI or ProjectData exceeds 16 MiB.");
  if (band) {
    const parsed = parseProjectData(bytes);
    expect(parsed.ok, "Unsupported GarageBand ProjectData");
    for (const region of midiRegions(parsed.value)) {
      if (!region.notes.length) continue;
      expect(
        region.notes.every((n) => n.channel === region.channel),
        "Split multi-channel regions before import.",
      );
      parts.push({
        kind: "midi",
        id: "region-" + region.record,
        name: region.name.slice(0, 100) || "Region " + region.record,
        channel: region.channel,
        instrument: { gmProgram: region.program },
        notes: region.notes.map(({ tick, pitch, length, velocity }) => ({ tick, pitch, duration: length, velocity })),
      });
    }
  } else {
    const song = midiToSong(bytes, { id: "return" });
    ppq = song.ppq;
    for (const p of song.parts) if (p.kind === "midi" && p.notes.length) parts.push(p);
  }
  expect(parts.length, "No supported MIDI notes found.");
  return { kind: "midi" as const, parts, ppq, sha256, bytes, band };
}
export function mediaTools({ roots, add, call, current, commit }: SessionContext) {
  add(
    "snoop_session_preview",
    "Inspect a saved GarageBand donor, or LMMS workspace project, MIDI or WAV before import.",
    input,
    "read",
    async (q) => {
      await current(q.songId, q.revision);
      const m = await media(roots, q.file);
      if (m.kind === "project") {
        const view = z
          .object({
            tempo: z.number(),
            meter: z.array(z.number()),
            tracks: z.array(
              z.object({
                type: z.number(),
                name: z.string(),
                muted: z.boolean(),
                solo: z.boolean(),
                role: z.string().optional(),
              }),
            ),
          })
          .parse(await call("lmms_inspect_arrangement", { project: q.file }));
        await checkedBytes(roots.lmms, q.file, m.sha256);
        return {
          kind: m.kind,
          sha256: m.sha256,
          tempo: view.tempo,
          meter: view.meter,
          audible: view.tracks.filter((t) => t.type !== 5 && t.role !== "length pin" && !t.muted).map((t) => t.name),
        };
      }
      return {
        kind: m.kind,
        sha256: m.sha256,
        ...(m.kind === "midi"
          ? {
              ppq: m.ppq,
              tracks: m.parts.map(({ name, notes, channel }, index) => ({ index, name, count: notes.length, channel })),
              timing: m.band ? "region-relative" : "file-relative",
              warning: m.band
                ? "Saved region notes only. Keep the source for controllers and expression."
                : "MIDI includes controller events and pitch bend on note tracks.",
            }
          : m.kind === "audio"
            ? { seconds: m.seconds }
            : {}),
      };
    },
  );
  add(
    "snoop_session_extract",
    "Export a reviewed static LMMS project to a fresh workspace MIDI file for inspection.",
    input.extend({ sha256: Sha256 }),
    "write",
    async (q) => {
      await current(q.songId, q.revision);
      expect(/\.mmp$/i.test(q.file), "Select an LMMS .mmp project.");
      await checkedBytes(roots.lmms, q.file, q.sha256);
      const output = "session-" + randomUUID() + ".mid";
      await call("lmms_export_midi", { project: q.file, output, pitchMode: "written" });
      await checkedBytes(roots.lmms, q.file, q.sha256);
      return { file: output, sha256: hash(await checkedBytes(roots.lmms, output)) };
    },
  );
  add(
    "snoop_session_import",
    "Import a reviewed region, MIDI track or aligned WAV into a new revision. Replacing a part keeps its channel and instrument.",
    input.extend({
      sha256: Sha256,
      index: z.int().nonnegative().default(0),
      startBar: z.int().min(1).max(9999).default(1),
      replacePart: Slug.optional(),
    }),
    "write",
    async (q) => {
      const b = await current(q.songId, q.revision),
        song = structuredClone(b.song);
      const m = await media(roots, q.file);
      expect(m.sha256 === q.sha256, "Return file changed. Review again.");
      expect(m.kind !== "project", "Extract and review the MIDI tracks first.");
      const start = barBeatToTick(song, q.startBar);
      const id = q.replacePart ?? "return-" + (b.revision + 1);
      const files: RevisionFile[] = [{ path: "source/return.json", data: JSON.stringify(q) }];
      if (m.kind === "audio") {
        expect(!q.replacePart && q.index === 0, "Import audio into a fresh lane.");
        const file = "audio/" + id + ".wav";
        files.push({ path: file, data: m.data });
        song.parts.push({
          id,
          name: q.file.slice(0, 100),
          kind: "audio",
          file,
          sha256: hash(m.data),
          startTick: start,
          source: "LMMS " + q.file,
        });
        song.lengthTicks = Math.max(
          song.lengthTicks,
          Math.ceil(secondsToTicks(song, m.seconds + tickToSeconds(song, start))),
        );
      } else {
        const p = m.parts[q.index];
        expect(p, "Choose an available MIDI track.");
        if (!m.band) files.push({ path: "source/return.mid", data: m.bytes });
        const scale = (t: number) => Math.round((t * song.ppq) / m.ppq);
        const notes = p.notes.map((n) => {
          const tick = start + scale(n.tick),
            duration = Math.max(1, scale(n.tick + n.duration) - scale(n.tick));
          song.lengthTicks = Math.max(song.lengthTicks, tick + duration);
          return { ...n, tick, duration };
        });
        const expression = p.expression?.map((event) => {
          const tick = start + scale(event.tick);
          song.lengthTicks = Math.max(song.lengthTicks, tick);
          return { ...event, tick };
        });
        if (q.replacePart) {
          const target = song.parts.find((t) => t.id === id);
          expect(target?.kind === "midi", "Choose a MIDI part to replace.");
          target.notes = notes;
          if (!m.band) target.expression = expression;
        } else song.parts.push({ ...p, id, notes, expression });
      }
      return commit(song, b, "Import " + q.file, files);
    },
  );
}
