// snoop-garageband-mcp as a library: the tool definitions and a server factory. bin: server.ts.
import { type Context, defaultContext } from "./context.js";
import { createRegistry, type Registry, type ToolDefinition } from "./registry.js";
import { coreTools } from "./tools/core.js";
import { editingTools } from "./tools/editing.js";
import { offlineTools } from "./tools/offline.js";

export const VERSION = "0.0.0";

export const INSTRUCTIONS =
  "snoop-garageband-mcp drives GarageBand on this Mac. Call gb_status first. " +
  "To change a song that is open in GarageBand, edit it in place with gb_set_project_settings, gb_set_track, gb_set_sound, gb_add_track " +
  "and gb_delete_track; do not make a new MIDI file and reopen it for that. To start a new song, write MIDI with gb_create_midi or " +
  "gb_create_bgm and open it with gb_open_midi_as_new_project. Tools that drive GarageBand's window need the Accessibility permission " +
  "for the app running this server, and run one at a time. Files are written to the output folder and never overwrite an existing file.";

export function toolDefinitions(ctx: Context): ToolDefinition[] {
  return [...coreTools(ctx), ...editingTools(ctx), ...offlineTools(ctx)];
}

export function createGarageBandRegistry(options: { env?: NodeJS.ProcessEnv; context?: Context; lock?: <T>(task: () => Promise<T>) => Promise<T> } = {}): Registry {
  const env = options.env ?? process.env;
  const context = options.context ?? defaultContext(env);
  return createRegistry({
    definitions: toolDefinitions(context),
    instructions: INSTRUCTIONS,
    version: VERSION,
    env,
    ...(options.lock ? { lock: options.lock } : {}),
  });
}

export type { Context } from "./context.js";
export { defaultContext } from "./context.js";
export type { Registry, ToolDefinition } from "./registry.js";
