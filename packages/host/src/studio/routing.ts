import { coreMidi, transportMmc, type MidiBackend, type RawInput, type RawOutput } from "@snoop/midi";
import { callHelper } from "@snoop/ax";
import { z } from "zod";
import { peer, type Peer, type Links } from "./model.js";

export interface Endpoint {
  id: number;
  deviceId: number;
  deviceBacked: boolean;
  endpointName?: string;
  entityId?: number;
  manufacturer?: string;
  model?: string;
  online: boolean;
  device: string;
  name: string;
}
function endpointRole(endpoint: Endpoint) {
  const labels = aliases(endpoint).map((value) => value.toLowerCase().replace(/[^a-z0-9]/g, ""));
  if (labels.some((name) => name.includes("din"))) return "din";
  if (labels.some((name) => name.includes("softwarecontrol"))) return "control";
  if (labels.some((name) => name.includes("daw"))) return "daw";
  if (labels.some((name) => name.includes("plug"))) return "plugin";
  if (labels.some((name) => /ctrl|control/.test(name))) return "control";
  if (labels.some((name) => /(?:midi(?:port)?|music|keys|mpkmini(?:iv|4))$/.test(name))) return "music";
  return "unknown";
}
export function inventory(inputs: Endpoint[], outputs: Endpoint[] = []) {
  return [...inputs.map((e) => ({ ...e, direction: "input" as const })),
    ...outputs.map((e) => ({ ...e, direction: "output" as const }))]
    .filter(
      (e) =>
        e.id !== 0 &&
        e.deviceId !== 0 &&
        e.online &&
        e.deviceBacked &&
        !aliases(e).some((name) => /snoop/i.test(name)) &&
        /mpkmini(?:iv|4)(?![0-9])/i.test([e.device, e.model, e.name].join(" ").replace(/[^a-z0-9]/gi, "")),
    )
    .map((e) => ({ ...e, role: endpointRole(e) }));
}
export async function endpoints() {
  const ports = await callHelper<{ inputs: Endpoint[]; outputs: Endpoint[] }>({ command: "midiEndpoints" });
  return inventory(ports.inputs, ports.outputs);
}
function aliases(e: Endpoint) {
  return [...new Set([e.name, e.endpointName].filter((name): name is string => !!name))];
}
export function samePort(a: ReturnType<typeof inventory>[number], b: ReturnType<typeof inventory>[number]) {
  return a.id === b.id && a.deviceId === b.deviceId && a.entityId === b.entityId && a.direction === b.direction &&
    a.role === b.role && a.device === b.device && a.manufacturer === b.manufacturer &&
    a.model === b.model && a.name === b.name && a.endpointName === b.endpointName;
}
export const routeInput = z.strictObject({
  part: z.string().max(80),
  device: z.int(),
  source: z.int(),
  lock: peer.optional(),
  channels: z.array(z.int().min(0).max(15)).min(1).max(16).refine(x=>new Set(x).size===x.length,"Repeated MIDI channel"),
  isolated: z.literal(true),
  control: z.int().optional(),
  nativeOff: z.boolean().default(false),
});
export type Route = z.infer<typeof routeInput>;
export function player(config: Route, l: Links) {
  const part = l.links.find((x) => x.part === config.part),
    dest = config.lock ?? part?.player;
  if (!dest || !part?.tracks[dest]) throw Error("Choose a linked part in the target app.");
  return dest;
}
export function controlButton(bytes: number[]) {
  const [s, , , , b] = bytes;
  if (transportMmc(bytes)) return b === 1 ? "stop" : b === 2 ? "play" : b === 6 ? "record" : undefined;
  return s === 250 || s === 251 ? "play" : s === 252 ? "stop" : undefined;
}
export class Router {
  private output?: RawOutput;
  private inputs: RawInput[] = [];
  private held = new Map<number, number>();
  private touched = new Set<number>();
  private live = false;
  enable() {
    if (this.active) this.live = true;
  }
  private version = 0;
  private expectedPorts: ReturnType<typeof inventory> = [];
  private last = new Map<string, number>();
  active?: Route;
  destination?: Peer;
  error?: string;
  constructor(
    private backend: () => MidiBackend = coreMidi,
    private now = () => performance.now(),
  ) {}
  stop() {
    this.live = false;
    ++this.version;
    const output = this.output;
    this.output = undefined;
    this.active = undefined;
    this.destination = undefined;
    let ok = true;
    for (const input of this.inputs.splice(0))
      try {
        input.close();
      } catch {
        ok = false;
      }
    if (output) {
      const send = (data: number[]) => {
        try {
          output.send(data);
        } catch {
          ok = false;
        }
      };
      for (const channel of this.touched) send([176 + channel, 64, 0]);
      for (const [key, count] of this.held) for (let n = 0; n < count; n++) send([128 + (key >> 8), key & 255, 0]);
      for (const channel of this.touched) {
        send([224 + channel, 0, 64]);
        send([176 + channel, 123, 0]);
      }
      try {
        output.close();
      } catch {
        ok = false;
      }
    }
    this.held.clear();
    this.touched.clear();
    this.last.clear();
    if (!ok) this.error = "Output disconnected. Release held notes in the affected app.";
  }
  connect(
    config: Route,
    links: Links,
    ports: ReturnType<typeof inventory>,
    tap: (time: number, data: number[], delta?: number) => void,
    dispatch: (action: "play" | "stop" | "record") => void,
    verified = true,
    captureArmed = () => false,
  ) {
    const dest = player(config, links);
    this.stop();
    const token = this.version;
    const availableInputs = ports.filter((p) => p.direction === "input");
    const input = (id: number, role: string) => {
      const e = availableInputs.filter((x) => x.id === id && x.deviceId === config.device && x.role === role);
      if (e.length !== 1 || availableInputs.filter((x) => x.name === e[0]!.name).length !== 1)
        throw Error("Confirm one physical MPK " + role + " port.");
      return e[0]!;
    };
    const music = input(config.source, "music");
    if (!config.isolated) throw Error("Disable direct monitoring first.");
    const backend = this.backend();
    const exact = (endpoint: Endpoint) => {
      const matches = backend.inputs().filter((name) => aliases(endpoint).includes(name));
      if (matches.length !== 1 || availableInputs.filter((p) => aliases(p).includes(matches[0]!)).length !== 1)
        throw Error("Input changed or ambiguous. Reconnect the MPK.");
      return matches[0]!;
    };
    try {
      const out = backend.openVirtualOutput("Snoop " + dest);
      this.output = out;
      this.inputs.push(
        backend.openInput(exact(music), (data, delta) => {
          if (token !== this.version || !this.live) return;
          const [status = 0, pitch = 0, vel = 0] = data,
            ch = status & 15,
            kind = status & 240;
          if (
            status < 128 ||
            status >= 240 ||
            !config.channels.includes(ch) ||
            data.length !== ([192, 208].includes(kind) ? 2 : 3) ||
            data.slice(1).some((x) => x < 0 || x > 127)
          )
            return;
          const key = (ch << 8) | pitch;
          try {
            tap(this.now(), [...data], delta);
            this.touched.add(ch);
            const count = this.held.get(key) ?? 0;
            if (kind === 144 && vel > 0) this.held.set(key, count + 1);
            if (kind === 128 || (kind === 144 && !vel)) {
              if (!count) return;
              if (count === 1) this.held.delete(key);
              else this.held.set(key, count - 1);
            }
            out.send(data);
          } catch {
            this.stop();
            this.error = "MIDI route interrupted. Inspect the selected monitor.";
          }
        }),
      );
      if (config.control !== undefined) {
        if (!config.nativeOff) throw Error("Native transport ownership must be confirmed off.");
        this.inputs.push(
          backend.openInput(
            exact(input(config.control, "control")),
            (bytes) => {
              const button = controlButton(bytes);
              if (!this.live || token !== this.version || !button || (button === "record" && !captureArmed())) return;
              const t = this.now();
              if (t - (this.last.get(button) ?? -Infinity) < 200) return;
              this.last.set(button, t);
              dispatch(button);
            },
            { timing: true, mmc: true },
          ),
        );
      }
      this.expectedPorts = availableInputs.filter((e) => [config.source, config.control].includes(e.id));
      this.active = config;
      this.live = verified;
      this.destination = dest;
      this.error = undefined;
    } catch (e) {
      this.stop();
      throw e;
    }
  }
  async verify() {
    const c = this.active;
    if (!c) return;
    const ports = await endpoints().catch(() => []);
    if (
      c === this.active &&
      !this.expectedPorts.every(
        (old) =>
          ports.filter((e) => e.direction === "input" && (e.id===old.id||aliases(e).some(name=>aliases(old).includes(name)))).length === 1 &&
          ports.some((e) => samePort(old, e)),
      )
    ) {
      this.stop();
      this.error = "MPK disconnected. Reconfirm the route.";
    }
  }
}
