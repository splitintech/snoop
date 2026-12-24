// Live MIDI into GarageBand through Snoop's virtual CoreMIDI source. GarageBand listens to every MIDI
// source, so whatever is played here sounds on the selected software instrument track. Visualfart
// used easymidi; Snoop uses @snoop/midi, which tracks sounding notes so stopping always silences them.
import { type MidiBackend, type MidiOut, openVirtualOutput, play, type TimedMessage } from "@snoop/midi";

export const VIRTUAL_PORT = "Snoop";

export interface LiveMidi {
  /** The virtual source, opened on first use. */
  output(): MidiOut;
  /** Plays messages, stopping whatever was playing first. Always ends with a panic. */
  play(messages: TimedMessage[]): Promise<"finished" | "stopped">;
  /** Stops a playing sequence. True when one was playing. */
  stop(): boolean;
  /** Note-offs, sustain off, all notes off and bend centre on all 16 channels. */
  panic(): void;
  close(): void;
}

export function liveMidi(options: { backend?: MidiBackend; port?: string; wait?: (ms: number) => Promise<void>; now?: () => number } = {}): LiveMidi {
  let out: MidiOut | undefined;
  let current: AbortController | undefined;
  const output = () => {
    if (out) return out;
    try {
      out = openVirtualOutput(options.port ?? VIRTUAL_PORT, options.backend);
    } catch (error) {
      throw new Error(`Could not open the "${options.port ?? VIRTUAL_PORT}" MIDI source: ${error instanceof Error ? error.message : String(error)}`);
    }
    return out;
  };
  const stop = () => {
    if (!current) return false;
    current.abort();
    current = undefined;
    return true;
  };
  return {
    output,
    stop,
    async play(messages) {
      stop();
      const controller = new AbortController();
      current = controller;
      try {
        return await play(output(), messages, {
          signal: controller.signal,
          ...(options.wait ? { wait: options.wait } : {}),
          ...(options.now ? { now: options.now } : {}),
        });
      } finally {
        if (current === controller) current = undefined;
      }
    },
    panic() {
      out?.panic();
    },
    close() {
      stop();
      out?.close();
      out = undefined;
    },
  };
}
