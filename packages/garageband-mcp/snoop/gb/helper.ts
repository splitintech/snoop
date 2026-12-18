// Calls the GarageBand helper (bin/gb-helper): yuta-ron's actions and Snoop's (snoop/native/actions.swift).
// The request travels as one argv string, never through a shell. The helper is built ahead of time by
// npm run build:helper and is never compiled here.
import { execFile } from "node:child_process";
import { access, constants } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { explain } from "../../src/jxa.js";
import { helperNames, UI } from "./names.js";

export const helperBinary = (env: NodeJS.ProcessEnv = process.env) =>
  env.SNOOP_GB_HELPER ?? fileURLToPath(new URL("../../../bin/gb-helper", import.meta.url));

export interface Helper {
  call<T = unknown>(action: string, payload?: Record<string, unknown>, timeoutMs?: number): Promise<T>;
}

export function gbHelper(env: NodeJS.ProcessEnv = process.env): Helper {
  return {
    async call<T>(action: string, payload: Record<string, unknown> = {}, timeoutMs = 90_000): Promise<T> {
      const binary = helperBinary(env);
      try {
        await access(binary, constants.X_OK);
      } catch {
        throw new Error(`The GarageBand helper is missing at ${binary}. Run npm run build:helper (needs Xcode Command Line Tools).`);
      }
      const request = JSON.stringify({ action, ...payload, ui: helperNames(), tracksWindow: UI.tracksWindow });
      return new Promise<T>((resolve, reject) => {
        execFile(binary, [request], { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
          if (error) {
            const killed = (error as { killed?: boolean }).killed;
            reject(new Error(killed ? "GarageBand did not respond in time. Check it for a dialog." : explain(String(stderr || error.message))));
            return;
          }
          try {
            resolve(JSON.parse(stdout) as T);
          } catch {
            reject(new Error(`The GarageBand helper's answer to ${action} was not JSON.`));
          }
        });
      });
    },
  };
}
