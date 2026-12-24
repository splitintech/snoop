import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { z } from "zod";
import { noDialogs, type AxNode, type RunningApp } from "@snoop/ax";
import type { MidiBackend } from "@snoop/midi";
import type { system } from "./beats.js";
import type { detect } from "./live.js";

type System = ReturnType<typeof system>;
type Device = ReturnType<typeof detect>;
export const dawId = z.enum(["garageband", "mpc3", "live", "logic", "fl", "cubase"]);
type Daw = z.infer<typeof dawId>;
const transport = ["play", "stop", "track", "mute"] as const;
const musical = ["keys", "pads"] as const;
export const measurement = z.strictObject({
  daw: dawId,
  control: z.enum([...musical, ...transport, "knob", "volume", "pan", "plugin", "controls"]),
  padChannel: z.int().min(1).max(16).default(10),
});
type Check = z.infer<typeof measurement>;
type Control = Check["control"];
const patterns = {
  garageband: /^com\.apple\.garageband10$/i,
  logic: /^com\.apple\.logic10$/i,
  live: /^com\.ableton\.live(?:[.-].*)?$/i,
  fl: /^com\.image-line\.flstudio(?:[.-].*)?$/i,
  cubase: /^com\.steinberg\.cubase[\w.-]*$/i,
};
export const required = (daw: Daw): Control[] => [
  ...musical,
  ...transport,
  "knob",
  ...(daw === "garageband" ? (["volume", "pan"] as const) : []),
];
const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const field = (n: AxNode) => [n.title, n.description, n.identifier].filter(Boolean).join(" ");
const witnesses = {
  play: /\b(play|playing)\b/i,
  stop: /\b(play|playing)\b/i,
  track: /\b(selected track|current track|track selection|track number)\b/i,
  mute: /\bmute\b/i,
  volume: /\b(volume|fader)\b/i,
  pan: /\b(pan|balance)\b/i,
  knob: /\b(smart control|q[ -]?link|cutoff|resonance|macro|knob|encoder|parameter)\b/i,
};
// Compare only named controls, excluding time displays, VU meters and arbitrary labels.
// Ambiguous or inaccessible UI is an inconclusive result, never a positive receipt.
export function controlResponse(control: keyof typeof witnesses, before: AxNode[], after: AxNode[]) {
  const selectedTrack = (tree: AxNode[]) =>
    tree.filter(
      (n) => n.selected === true && (n.role === "AXRow" || n.role === "AXGroup") && /\btrack\b/i.test(field(n)),
    );
  if (control === "track") {
    const a = selectedTrack(before),
      b = selectedTrack(after);
    if (a.length === 1 && b.length === 1 && String(a[0]!.path) !== String(b[0]!.path)) return true;
  }
  const state = (n: AxNode) => n.value ?? n.selected;
  const indexed = new Map(after.map((n) => [n.path.join("."), n]));
  const changes = before.filter((n) => {
    const m = indexed.get(n.path.join("."));
    if (
      !m ||
      n.role !== m.role ||
      field(n) !== field(m) ||
      !witnesses[control].test(field(n)) ||
      !/^(AXButton|AXCheckBox|AXSlider|AXRadioButton|AXPopUpButton|AXComboBox|AXTextField|AXStaticText)$/.test(n.role)
    )
      return false;
    const a = state(n),
      b = state(m);
    if (a === undefined || b === undefined || a === b) return false;
    if (control === "play" || control === "stop") {
      const off = /^(false|0|off|stopped)$/i,
        on = /^(true|1|on|playing)$/i;
      return control === "play" ? off.test(String(a)) && on.test(String(b)) : on.test(String(a)) && off.test(String(b));
    }
    return true;
  });
  return changes.length === 1;
}

export function validateGestures(q: Check, events: { port: string; bytes: number[] }[]) {
  const expected =
    q.control === "keys" || q.control === "pads"
      ? "midi"
      : q.control === "controls" || q.control === "plugin"
        ? q.control
        : "daw";
  const presses = events.filter(({ bytes: [status = 0, , value] }) => {
    if (status === 250 || status === 251 || status === 252 || status === 240) return true;
    return status >> 4 === 14 || ((status >> 4 === 11 || status >> 4 === 9) && !!value);
  });
  if (!presses.length || presses.some((e) => e.port !== expected))
    throw Error("Missing event or simultaneous MIDI routes. Use one controller mode and repeat the check.");
  const ids = new Set(presses.map(({ bytes: [s = 0, n] }) => s + "-" + (s >> 4 === 14 ? 0 : n)));
  if (ids.size !== 1 || (presses.length !== 1 && !["volume", "pan", "knob", "plugin"].includes(q.control)))
    throw Error("Multiple control gestures observed.");
  const [s = 0, key] = presses[0]!.bytes;
  if (
    expected === "midi" &&
    (s >> 4 !== 9 ||
      ((s & 15) + 1 === q.padChannel) !== (q.control === "pads") ||
      !events.some(
        ({ port, bytes: [b, n, v] }) => port === expected && n === key && (b === s - 16 || (b === s && v === 0)),
      ))
  )
    throw Error("Use a distinct pad channel and release the key or pad.");
  return expected;
}

type Endpoint = { id: number; deviceId: number; deviceBacked: boolean; device: string; online: boolean; name: string };
export function verifyDevice(names: string[], endpoints: Endpoint[], ports: Device["ports"]) {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const identity: Endpoint[] = [];
  if (names.length !== endpoints.length) throw Error("Changed MIDI inventory.");
  for (const { kind, inputs } of ports) {
    if (kind === "din") continue;
    const port = inputs[0],
      e = port && endpoints[names.indexOf(port)];
    if (
      inputs.length !== 1 ||
      !port ||
      !e ||
      !e.id ||
      !e.deviceId ||
      !e.deviceBacked ||
      !e.online ||
      !/mpkmini(iv|4)(?!\d)/.test(norm(e.device)) ||
      (![norm(e.name), norm(e.device + e.name)].includes(norm(port)) && norm(e.device + port) !== norm(e.name))
    )
      throw Error("Expected one physical MPK input per role.");
    identity.push(e);
  }
  if (
    identity.length !== 4 ||
    new Set(identity.map((e) => e.id)).size !== 4 ||
    new Set(identity.map((e) => e.deviceId)).size !== 1
  )
    throw Error("Conflicting controller identities.");
  return fingerprint(identity);
}

async function version(proc: RunningApp) {
  if (!proc.path?.startsWith("/") || !proc.path.endsWith(".app")) return null;
  const result = await promisify(execFile)(
    "/usr/bin/plutil",
    ["-extract", "CFBundleShortVersionString", "raw", join(proc.path, "Contents/Info.plist")],
    { timeout: 2000 },
  ).catch(() => null);
  const v = result?.stdout.trim();
  return v && /^\d[\d.]{0,30}$/.test(v) ? v : null;
}
export async function application(sys: System, daw: Daw) {
  const id = daw === "mpc3" ? (await sys.status()).bundleId : null;
  const list = (await sys.runningApps()).filter(
    (p) => p.bundleId && (daw === "mpc3" ? p.bundleId === id : patterns[daw].test(p.bundleId)),
  );
  if (list.length !== 1) return;
  const { pid, bundleId, active } = list[0]!;
  return { pid, bundleId: bundleId!, active, version: await version(list[0]!) };
}
const settings = {
  garageband: /midi\s*controller/i,
  logic: /control surface|input port|output port/i,
  mpc3: /control surface|midi input|auto.?map|midi port/i,
  live: /control surface|input|output/i,
  fl: /controller type|script|midi input/i,
  cubase: /midi remote|surface|script|input port|output port/i,
};
export function profileReadback(daw: Daw, nodes: AxNode[]) {
  const fields = nodes.filter(
    (n) =>
      settings[daw].test(field(n)) &&
      n.enabled !== false &&
      ["AXPopUpButton", "AXComboBox", "AXStaticText", "AXRow", "AXMenuButton"].includes(n.role) &&
      typeof n.value === "string",
  );
  const matched = fields.filter((n) => /\bmpk[\W_]*mini[\W_]*(iv|4)\b/i.test(String(n.value)));
  const named = (name: RegExp) => matched.filter((n) => name.test(field(n))).length === 1;
  return {
    observed: fields.length > 0,
    matchingAssignments: matched.length,
    input: named(/\binput\b/i),
    output: named(/\boutput\b/i),
    script: named(/controller|script|surface|remote/i),
    conflict: matched.length > 0 && matched.some((n, i) => matched.some((m, j) => j !== i && field(n) === field(m))),
  };
}
export async function profileSettings(sys: System, daw: Daw, proc: Awaited<ReturnType<typeof application>>) {
  if (!proc || !(await sys.trusted())) return;
  const tree = await sys.snapshot(proc.bundleId, { maxNodes: 9000, maxDepth: 24 });
  if (tree.truncated) return;
  return profileReadback(daw, tree.nodes);
}
export function controller(sys: System, backend: () => MidiBackend, device: () => Device) {
  const sessions = new Map<Daw, { identity: string; at: number; passed: Set<Control> }>();
  let active = false;
  async function context(daw: Daw) {
    const proc = await application(sys, daw);
    if (!proc?.version) throw Error("Open one installed DAW with a readable version.");
    const { ports } = device();
    const endpoint = verifyDevice(backend().inputs(), await sys.endpoints(), ports);
    return { proc, ports, identity: fingerprint([proc.pid, proc.bundleId, proc.version, endpoint, ports]) };
  }
  async function status(daw: Daw) {
    const checks = required(daw);
    const record = sessions.get(daw);
    if (
      record &&
      (Date.now() - record.at > 900000 || (await context(daw).catch(() => null))?.identity !== record.identity)
    )
      sessions.delete(daw);
    const passed = [...(sessions.get(daw)?.passed ?? [])];
    return { passed, required: checks, verified: checks.every((c) => passed.includes(c)) };
  }
  async function observe(q: Check, ms: number) {
    if (active) throw Error("Only one controller check can run at once.");
    active = true;
    try {
      const { proc, ports, identity } = await context(q.daw);
      if (!proc.active || !(await sys.trusted()))
        throw Error("Focus the selected application and grant Accessibility.");
      const previous = sessions.get(q.daw);
      const record =
        previous && previous.identity === identity && Date.now() - previous.at <= 900000
          ? previous
          : { identity, at: Date.now(), passed: new Set<Control>() };
      sessions.set(q.daw, record);
      record.passed.delete(q.control);
      const m = backend();
      const listen = async () => {
        const open: { close: () => void }[] = [];
        const events: { port: string; bytes: number[] }[] = [];
        try {
          for (const port of ports) {
            if (port.kind === "din") continue;
            open.push(
              m.openInput(
                port.inputs[0]!,
                (bytes) => {
                  if (events.length <= 512 && bytes[0] !== 248 && bytes[0] !== 254)
                    events.push({ port: port.kind, bytes: [...bytes] });
                },
                { timing: true, mmc: true },
              ),
            );
          }
          await sys.sleep(Math.max(1000, Math.min(12000, ms)));
          if (events.length > 512) throw Error("Controller window overflow.");
          validateGestures(q, events);
        } finally {
          for (const input of open) input.close();
        }
      };
      const snapshot = async () => {
        const tree = await sys.snapshot(proc.bundleId, { maxNodes: 9000, maxDepth: 30 });
        if (tree.truncated) throw Error("Incomplete DAW control tree.");
        noDialogs(tree.nodes);
        return tree.nodes;
      };
      if (q.control === "keys" || q.control === "pads") {
        const levels = await sys.measurePlayback(proc.bundleId, listen);
        if (levels.pid !== proc.pid || !levels.aboveThreshold) throw Error("Missing matching application output.");
      } else if (q.control === "plugin" || q.control === "controls") {
        await listen();
      } else {
        const before = await snapshot();
        await listen();
        if (!controlResponse(q.control, before, await snapshot())) throw Error("No unique DAW control readback.");
      }
      const end = await context(q.daw);
      if (!end.proc.active || end.identity !== identity) throw Error("Controller or foreground application changed.");
      record.passed.add(q.control);
      return { control: q.control, version: proc.version, ...(await status(q.daw)) };
    } catch (e) {
      sessions.delete(q.daw);
      throw e;
    } finally {
      active = false;
    }
  }
  return { observe, status };
}
