// Ported from jeffwoods/mpc-mcp midi_io.py and server.py (f8fbd5941288, MIT).
import * as z from "zod/v4";
import {
  listPorts,
  matchPort,
  MidiOut,
  play,
  quantize,
  songToMidi,
  takeToNotes,
  type MidiBackend,
  type RawTake,
  type TimedMessage,
} from "@snoop/midi";
import { secondsToTicks } from "@snoop/song";
import { measurement, type controller } from "./controller.js";
import { save, title, tool } from "./common.js";
import { assemble, bpm, byte, channel, note, numberOf, part, playOptions, schedule, velocity } from "./midi.js";

const roles = ["midi", "daw", "plugin", "controls", "din"] as const;
type Role = (typeof roles)[number];
function role(name: string): Role | undefined {
  const label = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!/mpkmini(?:iv|4)(?![0-9])/.test(label)) return;
  if (label.includes("softwarecontrol")) return "controls";
  if (label.includes("plugin")) return "plugin";
  if (label.includes("daw")) return "daw";
  if (label.includes("din")) return "din";
  if (/(?:midi(?:port)?|mpkmini(?:iv|4))$/.test(label)) return "midi";
}
function availablePorts(backend: MidiBackend) {
  try {
    return { ...listPorts(backend), service: "available" as const };
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "Failed to initialise RtMidi") throw error;
    return { inputs: [] as string[], outputs: [] as string[], service: "unavailable" as const };
  }
}
export function detect(backend: MidiBackend) {
  const ports = availablePorts(backend);
  const matches = roles.map((kind) => ({
    kind,
    inputs: ports.inputs.filter((p) => role(p) === kind),
    outputs: ports.outputs.filter((p) => role(p) === kind),
  }));
  return {
    ports: matches,
    service: ports.service,
    musicReady: matches.find((m) => m.kind === "midi")!.inputs.length === 1,
    found: matches.some((m) => m.inputs.length || m.outputs.length),
    missing: matches.filter((m) => !m.inputs.length && !m.outputs.length).map((m) => m.kind),
  };
}
function select(names: string[], want?: string, kind?: Role) {
  const choices = kind ? names.filter((p) => role(p) === kind) : names;
  if (want) {
    // Owner grants in the unified host name one exact port, even after a hot plug.
    const found = process.env.SNOOP_EXACT_PORTS === "1" ? want : matchPort(want, choices);
    if (choices.filter((n) => n === found).length === 1) return found;
  } else if (choices.length === 1) return choices[0]!;
  throw new Error(
    "Expected exactly one " + (kind ?? "selected") + " port. Found " + choices.length + ". Check akai_midi_ports.",
  );
}
const port = z.string().trim().min(1).max(256);
const musical = (name: string) => !role(name) || role(name) === "midi";
const binding = z.strictObject({
  kind: z.enum(["cc", "note"]),
  channel: z.int().min(1).max(16),
  number: z.int().min(0).max(127),
  action: z.enum(["play", "continue", "stop", "rewind", "record", "panic"]),
});
type Binding = z.infer<typeof binding>;
// Accept only bounded, standard MMC transport packets from Software Control.
// Never persist arbitrary SysEx or a device dump in a performance.
function mmc(b: number[]) {
  if (b.length !== 6 || b[0] !== 240 || b[1] !== 127 || b[2]! > 127 || b[3] !== 6 || b[5] !== 247) return;
  return ([undefined, "stop", "start", "start", undefined, "rewind", "record"] as const)[b[4]!];
}

export function performanceParts(take: RawTake, bpm: number) {
  const timing = { ppq: 480, tempos: [{ tick: 0, bpm }] };
  const { notes, channels } = takeToNotes(take, timing);
  const parts = new Map<number, ReturnType<typeof part>>();
  function channelPart(c: number) {
    if (!parts.has(c)) parts.set(c, part("Channel " + (c + 1), parts.size, c, []));
    return parts.get(c)!;
  }
  notes.forEach((n, i) => channelPart(channels[i]!).notes.push(n));
  for (const { seconds, bytes } of take.events) {
    if (bytes.length !== 3) continue;
    const status = bytes[0]!,
      a = bytes[1]!,
      b = bytes[2]!;
    if (![0xb, 0xe].includes(status >> 4) || a < 0 || b < 0 || a > 127 || b > 127) continue;
    const p = channelPart(status & 15);
    const tick = Math.round(secondsToTicks(timing, seconds));
    (p.expression ??= []).push(
      status >> 4 === 11
        ? { type: "cc", tick, controller: a, value: b }
        : { type: "bend", tick, value: a + (b << 7) - 8192 },
    );
  }
  return { notes, parts: [...parts.values()], length: Math.round(secondsToTicks(timing, take.durationSeconds)) };
}

export function mapControls(events: TimedMessage[], bindings: Binding[]) {
  const map = new Map(bindings.map((b) => [[b.kind, b.channel, b.number].join("/"), b.action]));
  if (map.size !== bindings.length) throw new Error("Duplicate Software Control mapping.");
  const held = new Set<string>();
  const last = new Map<string, number>();
  const actions: { action: Binding["action"]; seconds: number }[] = [];
  for (const message of events) {
    const e = interpret(message);
    let action: Binding["action"] | undefined;
    if (e.action === "start") action = "play";
    else if (e.action === "stop" || e.action === "continue" || e.action === "record" || e.action === "rewind")
      action = e.action;
    else if (["cc", "noteOn", "noteOff"].includes(e.action) && e.bytes.length === 3) {
      const key = [e.action === "cc" ? "cc" : "note", e.channel, e.data].join("/");
      if (e.action === "noteOff" || !e.value) {
        held.delete(key);
        continue;
      }
      if (held.has(key)) continue;
      held.add(key);
      action = map.get(key);
    }
    if (!action || e.seconds - (last.get(action) ?? -1) < 0.08) continue;
    last.set(action, e.seconds);
    actions.push({ action, seconds: e.seconds });
  }
  return actions;
}
const listen = z.int().min(20).max(30000).default(3000);
const single = { note, channel, velocity, lengthSeconds: z.number().min(0.01).max(30).default(0.25) };
function interpret({ seconds, bytes }: TimedMessage) {
  const [status = 0, data = 0, value = 0] = bytes;
  const kind = status >> 4;
  const action =
    mmc(bytes) ??
    (status === 250
      ? "start"
      : status === 251
        ? "continue"
        : status === 252
          ? "stop"
          : kind === 11
            ? "cc"
            : kind === 9 && value
              ? "noteOn"
              : kind === 8 || kind === 9
                ? "noteOff"
                : kind === 12
                  ? "program"
                  : "other");
  return { seconds, bytes, action, channel: status < 240 ? (status & 15) + 1 : null, data, value };
}

export function liveRig(
  root: string,
  getBackend: () => MidiBackend,
  now = () => performance.now(),
  hosted = false,
  monitor?: ReturnType<typeof controller>,
) {
  let playback: { abort: AbortController; port: string; done: Promise<void> } | undefined;
  let lastError: string | undefined;
  let stopping = false;
  let recording: ReturnType<typeof record> | undefined;
  const outputs = new Map<string, MidiOut>();
  const timers = new Map<NodeJS.Timeout, string>();
  const inputs = new Set<() => void>();
  function clearTimers(name: string) {
    for (const [timer, port] of timers)
      if (port === name) {
        clearTimeout(timer);
        timers.delete(timer);
      }
  }
  function discard(name: string) {
    const out = outputs.get(name);
    if (!out) return;
    clearTimers(name);
    outputs.delete(name);
    if (playback?.port === name) playback.abort.abort();
    try {
      out.close();
    } catch (e) {
      lastError = String(e);
    }
  }
  function refresh() {
    const ports = availablePorts(getBackend());
    if (ports.service === "unavailable") lastError = "CoreMIDI is unavailable. Recheck the device and service.";
    for (const name of outputs.keys())
      if (!ports.outputs.includes(name)) {
        discard(name);
        lastError = "Disconnected MIDI output: " + name;
      }
    return ports;
  }
  function output(wanted: string, din = false) {
    const backend = getBackend();
    const name = select(refresh().outputs, wanted, din ? "din" : undefined);
    if (!din && role(name) === "din") throw new Error("Use akai_send_din after confirming DINsrc.");
    if (!din && !musical(name)) throw new Error("Leave the DAW, Plugin and Software Control ports to their hosts.");
    if (!outputs.has(name)) {
      const raw = backend.openOutput(name);
      let failed = false;
      outputs.set(
        name,
        new MidiOut({
          send(bytes) {
            if (failed) throw new Error("Disconnected MIDI output: " + name);
            try {
              raw.send(bytes);
            } catch (error) {
              failed = true;
              lastError = String(error);
              discard(name);
              throw error;
            }
          },
          close: () => raw.close(),
        }),
      );
    }
    return { name, out: outputs.get(name)! };
  }
  function record(name: string, bpm: number, label: string, observeEvent?: (events: TimedMessage[]) => void) {
    const startedAt = new Date().toISOString();
    const begin = now(),
      events: TimedMessage[] = [];
    let overflow = false;
    // A MIDI input can disappear without the driver emitting an error. Keep
    // the original packets for recovery but never commit a truncated take.
    const backend = getBackend();
    let disconnected = false;
    const checkPort = () => {
      try {
        if (backend.inputs().filter((p) => p === name).length !== 1) disconnected = true;
      } catch {
        disconnected = true;
      }
    };
    const raw = backend.openInput(
      name,
      (bytes) => {
        if (events.length >= 200000) {
          overflow = true;
          return;
        }
        if ((bytes[0] === 240 || bytes.length > 3) && !(role(name) === "controls" && mmc(bytes))) return;
        events.push({ seconds: (now() - begin) / 1000, bytes: [...bytes] });
        if (!disconnected) observeEvent?.(events);
      },
      { timing: role(name) === "controls", mmc: role(name) === "controls" },
    );
    let closed = false,
      end = 0;
    const monitor = setInterval(checkPort, 250);
    monitor.unref();
    const close = () => {
      if (!closed) {
        clearInterval(monitor);
        checkPort();
        closed = true;
        end = now();
        inputs.delete(close);
        try {
          raw.close();
        } catch (error) {
          disconnected = true;
          lastError = String(error);
        }
      }
    };
    inputs.add(close);
    const timer = setTimeout(
      () => {
        try {
          close();
        } catch (error) {
          lastError = String(error);
        }
      },
      20 * 60 * 1000,
    );
    timer.unref();
    return {
      bpm,
      label,
      name,
      stop() {
        clearTimeout(timer);
        close();
        const take: RawTake = { port: name, startedAt, durationSeconds: (end - begin) / 1000, events };
        return { take, overflow, disconnected };
      },
    };
  }
  async function observe(kind: Role, ms: number, wanted?: string, bindings: Binding[] = [], dispatch = false) {
    const name = select(getBackend().inputs(), wanted, kind);
    mapControls([], bindings);
    let wake!: () => void;
    const matched = new Promise<void>((resolve) => {
      wake = resolve;
    });
    const capture = record(
      name,
      120,
      "controls",
      dispatch
        ? (events) => {
            // Single-shot monitoring stops on the first bound press. Never replay a backlog.
            if (mapControls(events.slice(-1), bindings).length) wake();
          }
        : undefined,
    );
    const timer = setTimeout(wake, ms);
    await matched;
    clearTimeout(timer);
    const { take, overflow, disconnected } = capture.stop();
    if (disconnected) throw new Error("The MIDI input disconnected during monitoring.");
    return {
      port: name,
      actions: mapControls(take.events.slice(0, 2048), bindings),
      events: take.events.slice(0, 2048).map(interpret),
      truncated: overflow || take.events.length > 2048,
    };
  }
  async function stop() {
    const current = playback;
    if (current) {
      current.abort.abort();
      await current.done;
    }
    return { playing: false, error: lastError };
  }
  function audition(name: string, q: z.infer<z.ZodObject<typeof single>>, din = false) {
    const pitch = numberOf(q.note);
    const { out, name: actual } = output(name, din);
    out.noteOn(q.channel - 1, pitch, q.velocity);
    const timer = setTimeout(() => {
      timers.delete(timer);
      try {
        out.noteOff(q.channel - 1, pitch);
      } catch (e) {
        lastError = String(e);
      }
    }, q.lengthSeconds * 1000);
    timers.set(timer, actual);
    return { port: actual, note: pitch, channel: q.channel };
  }
  function playPhrase(port: string, q: z.infer<typeof playOptions>, din = false) {
    if (playback) throw new Error("Stop current playback first.");
    const { seconds, messages } = schedule(q);
    const { name, out } = output(port, din);
    const abort = new AbortController();
    lastError = undefined;
    const done = play(out, messages, { signal: abort.signal })
      .then((state) => {
        if (q.sendClock && state === "stopped") out.send([252]);
      })
      .catch((error) => {
        lastError = String(error);
      })
      .finally(() => {
        playback = undefined;
      });
    playback = { port: name, abort, done };
    return { playing: true, port: name, seconds, messages: messages.length };
  }
  const tools = [
    tool(
      "akai_midi_ports",
      "List exact CoreMIDI inputs and outputs, and active jobs.",
      z.object({}),
      "read",
      async () => {
        const ports = refresh();
        return {
          ...ports,
          musicalInputs: ports.inputs.filter(musical),
          playing: playback?.port ?? null,
          recording: recording?.name ?? null,
          lastError,
        };
      },
    ),
    tool(
      "akai_detect_mpk",
      "Identify MPK mini IV music, DAW, Plugin, Software Control and DIN ports by name.",
      z.object({}),
      "read",
      async () => detect(getBackend()),
    ),
    tool(
      "akai_listen_controls",
      "Monitor Software Control. Map notes, CCs, start, continue, stop and MMC transport including Record. dispatch=true submits the first match through the unified host for separate approval.",
      z.object({
        port: port.optional(),
        ms: listen,
        measurement: measurement.optional(),
        paired: z
          .strictObject({
            songId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/),
            revision: z.int().positive(),
            bar: z.int().min(1).max(9999).default(1),
          })
          .optional(),
        bindings: z.array(binding).max(32).default([]),
        dispatch: z.boolean().default(false),
      }),
      "write",
      async (q) => {
        if (q.paired && !q.dispatch) throw Error("Paired sessions require separately approved host dispatch.");
        if (q.measurement) {
          if (!monitor || q.dispatch || q.bindings.length || q.port || recording || playback)
            throw Error("Run controller measurements alone with dispatch off. Stop other MIDI jobs first.");
          return monitor.observe(q.measurement, q.ms);
        }
        if (q.dispatch && !hosted) throw new Error("Transport dispatch requires the unified Snoop host.");
        return observe("controls", q.ms, q.port, q.bindings, q.dispatch);
      },
    ),
    tool(
      "akai_settings_guide",
      "Show on-device settings. Set listenMs to verify incoming notes and pad channel on the musical port.",
      z.object({
        port: port.optional(),
        padChannel: z.int().min(1).max(16).optional(),
        listenMs: z.int().min(0).max(30000).default(0),
      }),
      "read",
      async (q) => {
        const observed = q.listenMs ? await observe("midi", q.listenMs, q.port) : undefined;
        const notes = observed?.events.filter((e) => e.action === "noteOn");
        return {
          device: detect(getBackend()),
          settings: {
            preset: "DAW for GarageBand with Auto Assign. User for custom mappings. Plugin for hosted instruments.",
            PadCh: "Choose the kit's channel in Program Edit. Tap each pad alone to verify pitch and channel.",
            DINsrc: "Select USB for computer output. Int routes the keyboard directly.",
            Trnspt:
              "Choose the transport mode on the device and verify messages with akai_listen_controls. Leave DAW Port to the DAW.",
          },
          observed,
          padChannelSeen: q.padChannel && notes?.length ? notes.some((n) => n.channel === q.padChannel) : null,
        };
      },
    ),
    tool(
      "akai_start_recording",
      "Record a timed take. Defaults to the unique MPK mini IV MIDI Port. Supply a port for another controller. Stops collecting after 20 minutes.",
      z.object({ port: port.optional(), bpm, title: title.default("Take") }),
      "draft",
      async (q) => {
        if (recording) throw new Error("A take is already active.");
        const name = select(getBackend().inputs(), q.port, q.port ? undefined : "midi");
        if (!musical(name))
          throw new Error("Choose a musical MIDI input. DAW, Plugin, Software Control and DIN are reserved.");
        recording = record(name, q.bpm, q.title);
        return { recording: true, port: name, bpm: q.bpm };
      },
    ),
    tool(
      "akai_stop_recording",
      "Save untouched timed messages, an original MIDI performance and a separate quantized groove. grid is ticks at 480 PPQ.",
      z.object({ grid: z.int().min(1).max(7680).default(120), strength: z.number().min(0).max(1).default(1) }),
      "draft",
      async (q) => {
        if (!recording) throw new Error("No active take.");
        const active = recording;
        if (stopping) throw new Error("Already saving a take.");
        stopping = true;
        try {
          const { take, overflow, disconnected } = active.stop();
          const raw = await save(
            root,
            active.label,
            ".json",
            JSON.stringify({ bpm: active.bpm, ...take, overflow, disconnected }),
          );
          recording = undefined;
          if (disconnected) throw new Error("MIDI input disconnected. Partial raw take retained at " + raw);
          const { notes, parts, length } = performanceParts(take, active.bpm);
          const original = assemble(active.label, active.bpm, parts, length);
          const groove = assemble(
            active.label + " groove",
            active.bpm,
            parts.map((p) => ({ ...p, notes: quantize(p.notes, q) })),
            length,
          );
          const midi = await save(root, active.label, ".mid", songToMidi(original));
          const quantized = await save(root, active.label.slice(0, 84) + "-groove", ".mid", songToMidi(groove));
          return {
            raw,
            midi,
            quantized,
            notes: notes.length,
            events: take.events.length,
            overflow,
            seconds: take.durationSeconds,
            port: take.port,
          };
        } finally {
          stopping = false;
        }
      },
    ),
    tool(
      "akai_send_note",
      "Audition a note with a scheduled note-off.",
      z.object({ port, ...single }),
      "write",
      async (q) => audition(q.port, q),
    ),
    tool(
      "akai_send_din",
      "Play a single note or timed phrase through MPK DIN. Confirm DINsrc is USB on the device. Phrase events use quarter-note beats. Cancel with akai_stop_playback.",
      z
        .object({
          port: port.optional(),
          confirmUSB: z.literal(true),
          ...single,
          note: note.optional(),
          phrase: playOptions.optional(),
        })
        .refine((q) => (q.note === undefined) !== (q.phrase === undefined), "Give exactly one note or phrase."),
      "write",
      async (q) => {
        const target = select(getBackend().outputs(), q.port, "din");
        if (q.phrase) return playPhrase(target, q.phrase, true);
        return audition(target, { ...q, note: q.note! }, true);
      },
    ),
    tool(
      "akai_send_control",
      "Send a MIDI controller value.",
      z.object({ port, control: byte, value: byte, channel }),
      "write",
      async (q) => {
        const { name, out } = output(q.port);
        out.controlChange(q.channel - 1, q.control, q.value);
        return { sent: true, port: name };
      },
    ),
    tool(
      "akai_send_program_change",
      "Select a program from 0 to 127.",
      z.object({ port, program: byte, channel }),
      "write",
      async (q) => {
        const { name, out } = output(q.port);
        out.programChange(q.channel - 1, q.program);
        return { sent: true, port: name };
      },
    ),
    tool(
      "akai_transport",
      "Send a MIDI start, continue or stop message.",
      z.object({ port, action: z.enum(["start", "continue", "stop"]) }),
      "write",
      async (q) => {
        const { name, out } = output(q.port);
        out.send([{ start: 250, continue: 251, stop: 252 }[q.action]]);
        return { sent: true, port: name };
      },
    ),
    tool(
      "akai_play_notes",
      "Play a timed passage in the background with optional MIDI clock at 24 pulses per quarter note.",
      playOptions.extend({ port }),
      "write",
      async (q) => playPhrase(q.port, q),
    ),
    tool("akai_stop_playback", "Cancel the playing phrase and silence its notes.", z.object({}), "write", stop),
    tool(
      "akai_midi_panic",
      "Stop playback and silence all channels on one named port or all currently open outputs.",
      z.object({ port: port.optional() }),
      "write",
      async (q) => {
        const targets = q.port ? [select(refresh().outputs, q.port)] : [...outputs.keys()];
        const failed: string[] = [];
        if (playback && targets.includes(playback.port)) await stop();
        for (const name of targets) {
          clearTimers(name);
          try {
            const out = outputs.get(name) ?? output(name, role(name) === "din").out;
            out.panic();
          } catch {
            failed.push(name);
          }
        }
        if (failed.length) throw new Error("Could not silence MIDI outputs: " + failed.join(", "));
        return { silenced: targets };
      },
    ),
  ];
  function close() {
    playback?.abort.abort();
    for (const timer of timers.keys()) clearTimeout(timer);
    for (const fn of inputs)
      try {
        fn();
      } catch (e) {
        lastError = String(e);
      }
    for (const out of outputs.values())
      try {
        out.close();
      } catch (e) {
        lastError = String(e);
      }
    outputs.clear();
  }
  return { tools, close };
}
