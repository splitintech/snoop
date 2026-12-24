import type { Meter, Song, Tempo } from "./schema.js";

type Timing = { ppq: number; tempos: Tempo[] };

/** Seconds from the start of the song to `tick`, following the tempo map. */
export function tickToSeconds(song: Timing, tick: number): number {
  let seconds = 0;
  for (let i = 0; i < song.tempos.length; i++) {
    const tempo = song.tempos[i]!;
    if (tick <= tempo.tick) break;
    const end = Math.min(tick, song.tempos[i + 1]?.tick ?? Number.POSITIVE_INFINITY);
    seconds += ((end - tempo.tick) / song.ppq) * (60 / tempo.bpm);
  }
  return seconds;
}

/** The tick at `seconds` from the start, following the tempo map. Not rounded. */
export function secondsToTicks(song: Timing, seconds: number): number {
  if (seconds <= 0) return 0;
  let elapsed = 0;
  for (let i = 0; i < song.tempos.length; i++) {
    const tempo = song.tempos[i]!;
    const next = song.tempos[i + 1];
    const secondsPerTick = 60 / tempo.bpm / song.ppq;
    if (next) {
      const span = (next.tick - tempo.tick) * secondsPerTick;
      if (elapsed + span >= seconds) return tempo.tick + (seconds - elapsed) / secondsPerTick;
      elapsed += span;
    } else {
      return tempo.tick + (seconds - elapsed) / secondsPerTick;
    }
  }
  return 0;
}

export function ticksPerBar(ppq: number, meter: Pick<Meter, "numerator" | "denominator">): number {
  return (meter.numerator * ppq * 4) / meter.denominator;
}

/**
 * The tick at a bar and beat, both counted from 1 as DAWs show them. `beat` may be
 * fractional (2.5 is halfway through beat 2). Meter changes must fall on bar lines.
 */
export function barBeatToTick(song: Pick<Song, "ppq" | "meters">, bar: number, beat = 1): number {
  if (bar < 1 || beat < 1) throw new RangeError("bar and beat count from 1");
  let tick = 0;
  let currentBar = 1;
  for (let i = 0; i < song.meters.length; i++) {
    const meter = song.meters[i]!;
    const perBar = ticksPerBar(song.ppq, meter);
    const next = song.meters[i + 1];
    const barsHere = next ? Math.round((next.tick - meter.tick) / perBar) : Number.POSITIVE_INFINITY;
    if (bar < currentBar + barsHere) {
      if (beat > meter.numerator + 1) throw new RangeError(`beat ${beat} is past the end of a ${meter.numerator}/${meter.denominator} bar`);
      const beatTicks = (song.ppq * 4) / meter.denominator;
      return Math.round(tick + (bar - currentBar) * perBar + (beat - 1) * beatTicks);
    }
    tick += barsHere * perBar;
    currentBar += barsHere;
  }
  return tick;
}
