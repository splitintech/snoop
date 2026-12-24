import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { decodeAudio, RATE } from "@snoop/song";
import { measure } from "../tools/analysis.js";
import { ok, err } from "../svedki/result.js";
import type { ModelSidecar } from "../svedki/models/sidecar.js";

// The ordinary stem tools don't require a Python environment, weights or network.
export const stemAudio: ModelSidecar = {
  close() {},
  async run(model, q) {
    if (model !== "stems" || (q.op !== "prepare" && q.op !== "inspect"))
      return err({ code: "UNKNOWN_MODEL", message: "Enable gb.models for source separation." });
    try {
      const wav = String(q.wav);
      const audio = await decodeAudio(wav);
      const levels = measure(audio.pcm, true);
      let bpm = levels.estimatedBpm;
      if (bpm && q.near_bpm) {
        const near = Number(q.near_bpm);
        bpm = [bpm, bpm / 2, bpm * 2].sort((a, b) => Math.abs(a - near) - Math.abs(b - near))[0]!;
      }
      if (q.op === "inspect") return ok({ ...levels, bpm, rate: RATE, analysis: "48 kHz stereo", file: wav });
      if (q.mode && q.mode !== "auto")
        throw new Error("Specialized stem modes require the configured GarageBand model worker.");
      const from = Number(q.from_bpm ?? bpm);
      if (!from) throw new Error("No clear tempo. Supply from_bpm.");
      const ratio = Number(q.to_bpm) / from,
        pitch = 2 ** (Number(q.semitones ?? 0) / 12);
      if (levels.seconds / ratio > 1200) throw new Error("Prepared audio would exceed 20 minutes.");
      const filters = [`asetrate=${Math.round(RATE * pitch)}`, `aresample=${Number(q.rate ?? 44100)}`];
      let tempo = ratio / pitch;
      while (tempo < 0.5 || tempo > 2) {
        const step = tempo < 0.5 ? 0.5 : 2;
        filters.push("atempo=" + step);
        tempo /= step;
      }
      filters.push("atempo=" + tempo);
      const dir = await mkdtemp(join(tmpdir(), "snoop-stem-"));
      try {
        const file = join(dir, "stem.wav");
        await writeFile(join(dir, "source.pcm"), audio.pcm, { flag: "wx" });
        await promisify(execFile)(
          "ffmpeg",
          [
            "-nostdin",
            "-v",
            "error",
            "-n",
            "-f",
            "s16le",
            "-ar",
            String(RATE),
            "-ac",
            "2",
            "-i",
            join(dir, "source.pcm"),
            "-af",
            filters.join(","),
            "-c:a",
            "pcm_s16le",
            file,
          ],
          { timeout: 120000 },
        );
        await copyFile(file, String(q.out), constants.COPYFILE_EXCL);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
      return ok({ seconds: levels.seconds / ratio, from_bpm: from, to_bpm: q.to_bpm, processor: "ffmpeg atempo" });
    } catch (e) {
      return err({ code: "MODEL_FAILED", message: e instanceof Error ? e.message : String(e) });
    }
  },
};
