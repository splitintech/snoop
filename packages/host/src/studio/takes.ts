import { digest } from "@splitin/spiderman-core";
import { SongSchema, secondsToTicks, tickToSeconds, barBeatToTick, type Song, type MidiPart } from "@snoop/song";
import { midiToSong, quantize, songToMidi, capturedMidi } from "@snoop/midi";
import type { Capture } from "./capture.js";
import type { Base, Library } from "./repository.js";
import type { Links } from "./model.js";
export type Take = NonNullable<Awaited<ReturnType<Capture["recover"]>>>;
export function materialize(b: Song, t: Take) {
  if (t.head.song !== b.id) throw Error("Take belongs to another song");
  const song = structuredClone(b);
  const parts = new Map<string, MidiPart>();
  const held = new Map<string, { part: MidiPart; tick: number; pitch: number; velocity: number }[]>();
  const markers: { tick: number; text: string }[] = [];
  const physicalTick = (us: number) => Math.round(secondsToTicks(song, us / 1e6));
  const placement = t.head.placement ?? { startTick: 0, preRollMs: 0 };
  const elapsed = t.head.elapsed ?? t.events.at(-1)?.us ?? 0;
  let anchorUs = placement.preRollMs * 1000, anchorTick = placement.startTick, segment = 0;
  const tickAt = (us: number) => Math.round(secondsToTicks(song, tickToSeconds(song, anchorTick) + (us - anchorUs) / 1e6));
  let maxTick = placement.startTick;
  let rawOnly = 0;
  // The router sends synthetic releases to the old monitor. Mirror those
  // boundaries in the editable copy without mutating the original event log.
  let terminated = 0;
  const closeRoute = (tick: number, switching = true) => {
    for (const list of held.values())
      for (const item of list) {
        item.part.notes.push({
          tick: item.tick,
          pitch: item.pitch,
          velocity: item.velocity,
          duration: Math.max(1, tick - item.tick),
        });
        terminated++;
      }
    held.clear();
    if (switching)
      for (const p of touched) {
        if (sustain.has(p)) p.expression!.push({ tick, type: "cc", controller: 64, value: 0 });
        if (bent.has(p)) p.expression!.push({ tick, type: "bend", value: 0 });
      }
    touched.clear();
    sustain.clear();
    bent.clear();
  };
  const touched = new Set<MidiPart>(),
    sustain = new Set<MidiPart>(),
    bent = new Set<MidiPart>();
  let previous: string | undefined;
  for (const e of t.events) {
    if (e.us < placement.preRollMs * 1000) { if (e.bytes) rawOnly++; continue; }
    let tick = tickAt(e.us);
    const transport = e.marker?.match(/^(?:seek|play) bar (\d+)$/);
    if (transport) {
      closeRoute(tick);
      anchorUs = e.us;
      anchorTick = barBeatToTick(song, Number(transport[1]));
      tick = anchorTick;
      segment++;
    }
    maxTick = Math.max(maxTick, tick);
    if (e.marker) markers.push({ tick, text: e.marker });
    const route = JSON.stringify([e.route.device, e.route.source, e.route.part, e.route.lock]);
    if ((previous && previous !== route) || e.marker === "switch route") closeRoute(tick);
    previous = route;
    if (!e.bytes) continue;
    const [status = 0, n = 0, v = 0] = e.bytes,
      ch = status & 15,
      k = status & 240,
      id = e.route.part + "/" + ch + "/" + segment;
    const key = route + "/" + ch + "/" + n;
    if (k === 128 || (k === 144 && !v)) {
      const item = held.get(key)?.shift();
      if (item)
        item.part.notes.push({
          tick: item.tick,
          velocity: item.velocity,
          pitch: n,
          duration: Math.max(1, tick - item.tick),
        });
      continue;
    }
    if (![144, 176, 224].includes(k)) { rawOnly++; continue; }
    let p = parts.get(id);
    if (!p) {
      const original = b.parts.find((x) => x.id === e.route.part);
      p = {
        kind: "midi",
        channel: ch,
        id: "take-" + t.head.id + "-" + parts.size,
        name: ("Take · " + (original?.name ?? e.route.part) + " · " + (ch + 1)).slice(0, 100),
        instrument: original?.kind === "midi" ? original.instrument : {},
        notes: [],
        expression: [],
      };
      parts.set(id, p);
    }
    touched.add(p);
    if (k === 176 && n === 64) {
      if (v >= 64) sustain.add(p);
      else sustain.delete(p);
    }
    if (k === 224) {
      if (v === 64 && n === 0) bent.delete(p);
      else bent.add(p);
    }
    if (k === 144) {
      const list = held.get(key) ?? [];
      list.push({ part: p, tick, pitch: n, velocity: v });
      held.set(key, list);
    }
    if (k === 176) p.expression!.push({ tick, type: "cc", controller: n, value: v });
    if (k === 224) p.expression!.push({ tick, type: "bend", value: (v << 7) + n - 8192 });
  }
  const end = tickAt(Math.max(elapsed, anchorUs));
  closeRoute(end, false);
  const added = [...parts.values()].filter((p) => p.notes.length || p.expression?.length);
  if (!added.length && !t.events.some((event) => event.bytes)) throw Error("Retained raw take. No playable events to publish.");
  song.parts.push(...added);
  song.lengthTicks = Math.max(song.lengthTicks, maxTick + 1, end + 1);
  const ids = added.map((p) => p.id);
  const encode = (s: Song) => {
    const bytes = songToMidi(SongSchema.parse(s), ids, { markers });
    const parsed = midiToSong(bytes, { id: s.id });
    const performance = (ps: Song["parts"]) =>
      ps
        .flatMap((p) =>
          p.kind === "midi"
            ? [
                digest([
                  p.channel,
                  p.notes.map((n) => [n.tick, n.pitch, n.velocity, n.duration].join("/")).sort(),
                  p.expression ?? [],
                ]),
              ]
            : [],
        )
        .sort();
    if (
      parsed.ppq !== s.ppq ||
      digest(performance(parsed.parts)) !== digest(performance(s.parts.filter((p) => ids.includes(p.id))))
    )
      throw Error("MIDI round trip changed the performance");
    return bytes;
  };
  const original = capturedMidi(b, t.events.map((event) => ({ tick: physicalTick(event.us), bytes: event.bytes, marker: event.marker })), physicalTick(elapsed));
  const copy = structuredClone(song);
  for (const p of copy.parts)
    if (ids.includes(p.id) && p.kind === "midi") {
      p.notes = quantize(p.notes, { grid: Math.max(1, Math.round(song.ppq / 4)) });
      for (const n of p.notes) copy.lengthTicks = Math.max(copy.lengthTicks, n.tick + n.duration);
    }
  const grid = encode(copy);
  return {
    song: SongSchema.parse(song),
    files: [
      {
        path: "takes/raw.json",
        data: JSON.stringify({
          ...t,
          terminated, rawOnly, placement,
          meterMap: b.meters, ppq: b.ppq,
          tempoMap: b.tempos,
          clock: t.head.clock ?? "arm-relative microseconds",
          complete: t.head.closed,
        }),
      },
      { path: "takes/original.mid", data: original },
      { path: "takes/quantized.mid", data: grid },
    ],
    ids,
  };
}
export async function publish(lib: Library, b: Base, l: Links, t: Take, allowPrefix: boolean) {
  if (!t.head.closed && !allowPrefix) throw Error("Review the incomplete take before saving a copy.");
  if (l.publishedTakes?.includes(t.head.id) || b.song.parts.some((p) => p.id.startsWith("take-" + t.head.id + "-"))) throw Error("Already published this take.");
  const origin = await lib.access.inspect(b.song.id, t.head.revision);
  const clock = (s: Song) => digest([s.ppq, s.tempos, s.meters]);
  if (clock(b.song) !== clock(origin.song)) throw Error("Timing changed. Restore the capture revision as a new copy.");
  const { song, files } = materialize(b.song, t);
  const linked = { ...l, publishedTakes: [...(l.publishedTakes ?? []), t.head.id] };
  return lib.save(b, linked, t.head.closed ? "Original MIDI take" : "Recovered MIDI prefix · incomplete", song, files);
}
