import { execFile } from "node:child_process";
import { access, constants } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export const HELPER_PROTOCOL = 1;

/** Commands that change something. If one times out, Snoop cannot know whether it happened. */
const MUTATING = new Set(["press", "setValue", "action", "clickMenu", "click", "drag", "type", "key", "activate"]);

export type AxErrorCode =
  | "not-trusted"
  | "not-running"
  | "not-frontmost"
  | "stale"
  | "not-found"
  | "disabled"
  | "action-failed"
  | "event-failed"
  | "no-menu-bar"
  | "bad-request"
  | "no-helper"
  | "timeout"
  | "bad-output"
  | "internal";

export class AxError extends Error {
  /** True when the action may or may not have happened, for example a press that timed out. */
  readonly uncertain: boolean;
  constructor(
    readonly code: AxErrorCode,
    message: string,
    uncertain = false,
  ) {
    super(message);
    this.name = "AxError";
    this.uncertain = uncertain;
  }
}

/** SNOOP_AX_HELPER, or the binary built by scripts/build-helper.mjs next to this package. */
export function helperPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.SNOOP_AX_HELPER ?? fileURLToPath(new URL("../../bin/snoop-ax", import.meta.url));
}

export interface CallOptions {
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

/**
 * Sends one request to the helper. The request travels as a single argv string, never through
 * a shell. The helper is never compiled here: a missing binary is an error.
 */
export async function callHelper<T = unknown>(request: { command: string } & Record<string, unknown>, options: CallOptions = {}): Promise<T> {
  const binary = helperPath(options.env);
  try {
    await access(binary, constants.X_OK);
  } catch {
    throw new AxError("no-helper", `The Accessibility helper is missing at ${binary}. Developers: run npm run build:helper.`);
  }
  const timeout = options.timeoutMs ?? 30_000;
  return new Promise<T>((resolve, reject) => {
    execFile(binary, [JSON.stringify(request)], { timeout, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
      if (error && (error as { killed?: boolean }).killed) {
        const uncertain = MUTATING.has(request.command);
        reject(new AxError("timeout", `The helper did not answer ${request.command} within ${timeout} ms.${uncertain ? " The action may or may not have happened." : ""}`, uncertain));
        return;
      }
      let reply: { ok?: boolean; result?: T; error?: { code?: AxErrorCode; message?: string } };
      try {
        reply = JSON.parse(stdout);
      } catch {
        reject(new AxError("bad-output", `The helper's answer to ${request.command} was not JSON.`));
        return;
      }
      if (reply.ok) resolve(reply.result as T);
      else reject(new AxError(reply.error?.code ?? "internal", reply.error?.message ?? "The helper failed without a message."));
    });
  });
}
