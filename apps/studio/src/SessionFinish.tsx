import { useState } from "react";
import { request, read, reference, type Revision, type Args, type Action, type Part } from "./api";

export type Send = (name: string, args?: Args) => Promise<unknown>;
type Review = {
  review: string;
  lanes: {
    id: string;
    name: string;
    kind: string;
    player?: string;
    reason?: string;
    startFrames?: number;
    latency?: number;
    frames?: number;
  }[];
  warning?: string;
  settings?: { targetLufs: number; ceilingDb: number; fadeOutSeconds: number };
  excluded?: { part: string; reason: string }[];
  frames?: number;
};
type Receipt = {
  songId: string;
  revision: number;
  delivery?: string;
  path: string;
  receipt: string;
  sha256: string;
  measured: { integratedLufs: number; truePeakDbfs: number; clippedSamples: number };
};
export function Finish({
  revision: r,
  perform,
  send,
  busy,
  last,
}: {
  revision: Revision;
  perform: (fn: () => Promise<unknown>) => Promise<unknown>;
  send: Send;
  busy: boolean;
  last?: Action;
}) {
  const [plan, show] = useState<Review>();
  const result =
    last?.operation === "snoop_master" && last.state === "succeeded" ? (last.result as Receipt | undefined) : undefined;
  return (
    <div className="module">
      <h2>Final master</h2>
      <small>
        Review the saved revision before rendering. Collect any changed native instruments, automation and effects
        first.
      </small>
      <button
        disabled={busy}
        onClick={() =>
          void perform(async () => {
            show(undefined);
            show(await read<Review>("snoop_master_review", reference(r)));
          })
        }
      >
        Review master tracks
      </button>
      {plan && (
        <form
          key={plan.review}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const settings = {
              targetLufs: Number(f.get("target")),
              ceilingDb: Number(f.get("peak")),
              fadeOutSeconds: Number(f.get("fade")),
            };
            if (
              plan.settings &&
              Object.entries(settings).some(([k, n]) => n !== plan.settings![k as keyof typeof settings])
            ) {
              void perform(async () => show(await read<Review>("snoop_master_review", { ...reference(r), settings })));
              return;
            }
            void send("master", {
              review: plan.review,
              allowInstrumentRebuild: f.has("allow"),
              settings: {
                targetLufs: Number(f.get("target")),
                ceilingDb: Number(f.get("peak")),
                fadeOutSeconds: Number(f.get("fade")),
              },
            });
          }}
        >
          {plan.lanes.map((l) => (
            <small key={l.id}>
              {l.name} · {l.kind === "audio" ? "Saved WAV" : "MIDI"}
              {l.player ? " · " + l.player : ""}
              {l.reason && (
                <>
                  {" "}
                  · {l.reason} · start {l.startFrames} frames · length {l.frames} frames · compensation {l.latency}{" "}
                  frames
                </>
              )}
            </small>
          ))}
          {plan.settings && (
            <p>
              Reviewed prints · 48 kHz stereo · {plan.frames} frames. Changing settings requests a fresh review before
              approval.
            </p>
          )}
          {plan.excluded?.map((x) => (
            <p key={x.part}>
              {x.part} · excluded · {x.reason}
            </p>
          ))}
          {plan.warning && (
            <label>
              <input type="checkbox" name="allow" required /> {plan.warning} Allow the MIDI rebuild.
            </label>
          )}
          <label>
            Target loudness (LUFS)
            <input
              type="number"
              name="target"
              min="-36"
              max="-6"
              step="0.1"
              defaultValue={plan.settings?.targetLufs ?? -16}
              required
            />
          </label>
          <label>
            Peak ceiling (dBTP)
            <input
              type="number"
              name="peak"
              min="-12"
              max="-0.1"
              step="0.1"
              defaultValue={plan.settings?.ceilingDb ?? -1}
              required
            />
          </label>
          <label>
            Fade out (seconds)
            <input
              type="number"
              name="fade"
              min="0"
              max="20"
              step="0.1"
              defaultValue={plan.settings?.fadeOutSeconds ?? 0}
              required
            />
          </label>
          <button className="primary" disabled={busy}>
            Request master
          </button>
        </form>
      )}
      {result?.songId === r.song.id && result.revision === r.revision && (
        <div className="master-result" role="status">
          <strong>
            {result.measured.integratedLufs} LUFS · {result.measured.truePeakDbfs} dBTP
          </strong>
          <p>{result.measured.clippedSamples} clipped samples</p>
          {result.delivery && (
            <>
              <button
                disabled={busy}
                onClick={() =>
                  void perform(() =>
                    request("studio", {
                      action: "previewMaster",
                      song: r.song.id,
                      revision: r.revision,
                      delivery: result.delivery,
                      sha: result.sha256,
                    }),
                  )
                }
              >
                Listen to verified master
              </button>
              <button onClick={() => void perform(() => request("studio", { action: "stop" }))}>Stop listening</button>
            </>
          )}
          <small>WAV · {result.path}</small>
          <small>Receipt · {result.receipt}</small>
          <small>SHA-256 · {result.sha256}</small>
        </div>
      )}
    </div>
  );
}

export function Arrangement({
  revision: { song },
  part,
  send,
  busy,
}: {
  revision: Revision;
  part?: Part;
  send: Send;
  busy: boolean;
}) {
  const first = song.meters[0]!;
  const [tonic, choose] = useState("");
  return (
    <div className="module">
      <h2>Arrangement</h2>
      <small>
        One beat is {song.ppq} ticks at a quarter note. Edits create a new revision. Refresh any affected native stems.
      </small>
      {part && (
        <form
          key={part.id}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void send("session_arrange", {
              moves: [
                {
                  partId: part.id,
                  deltaTicks: Number(f.get("move")),
                  ...(f.get("from") ? { from: Number(f.get("from")) } : {}),
                  ...(f.get("until") ? { until: Number(f.get("until")) } : {}),
                },
              ],
            });
          }}
        >
          <label>
            Move {part.name} by ticks
            <input type="number" name="move" required defaultValue={song.ppq} />
          </label>
          {part.kind === "midi" && (
            <details>
              <summary>Limit to a MIDI region</summary>
              <label>
                Start tick
                <input type="number" name="from" min="0" placeholder="Beginning" />
              </label>
              <label>
                End tick, exclusive
                <input type="number" name="until" min="1" placeholder="End" />
              </label>
            </details>
          )}
          <button disabled={busy}>Review move</button>
        </form>
      )}
      <details>
        <summary>Tempo, meter and key changes</summary>
        <small>{song.tempos.map((t) => t.bpm + " BPM at " + t.tick).join(" · ")}</small>
        <small>{song.meters.map((t) => t.numerator + "/" + t.denominator + " at " + (t.tick ?? 0)).join(" · ")}</small>
        <small>{song.keys?.map((k) => k.tonic + " " + k.mode + " at " + k.tick).join(" · ")}</small>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const tick = Number(f.get("at"));
            function update(entries: { tick?: number }[], change: Args) {
              return [...entries.filter((x) => (x.tick ?? 0) !== tick), { ...change, tick }].sort(
                (a, b) => (a.tick ?? 0) - (b.tick ?? 0),
              );
            }
            const args: Args = {};
            if (f.get("bpm")) args.tempos = update(song.tempos, { bpm: Number(f.get("bpm")) });
            if (f.get("numerator"))
              args.meters = update(song.meters, {
                numerator: Number(f.get("numerator")),
                denominator: Number(f.get("denominator")),
              });
            if (tonic) args.keys = update(song.keys ?? [], { tonic, mode: f.get("mode") });
            void send("session_arrange", args);
          }}
        >
          <label>
            Change at tick
            <input type="number" name="at" defaultValue="0" min="0" max={song.lengthTicks - 1} required />
          </label>
          <label>
            Tempo (BPM)
            <input name="bpm" type="number" min="20" max="999" step="0.01" placeholder="Keep tempo" />
          </label>
          <label>
            Beats per bar
            <input name="numerator" type="number" min="1" max="32" placeholder="Keep meter" />
          </label>
          <label>
            Beat unit
            <select name="denominator" defaultValue={first.denominator}>
              {[1, 2, 4, 8, 16, 32].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <label>
            Key
            <select value={tonic} onChange={(e) => choose(e.target.value)}>
              <option value="">Keep key</option>
              {"C C# Db D D# Eb E F F# Gb G G# Ab A A# Bb B".split(" ").map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          {tonic && (
            <label>
              Mode
              <select name="mode">
                <option>major</option>
                <option>minor</option>
              </select>
            </label>
          )}
          <button disabled={busy}>Review timing changes</button>
        </form>
      </details>
    </div>
  );
}

export function ExtraTracks({
  tracks,
  busy,
  onCollect,
  title,
}: {
  tracks: { name: string; track?: number }[];
  busy: boolean;
  onCollect: (items: Args[]) => void;
  title: string;
}) {
  return (
    <form
      key={JSON.stringify(tracks)}
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        onCollect(tracks.map((t, i) => ({ ...t, include: f.get("extra-" + i) === "include" })));
      }}
    >
      {!!tracks.length && (
        <small>Choose what to do with each unlinked track. This replaces earlier unlinked prints from this app.</small>
      )}
      {tracks.map((t, i) => (
        <label key={i}>
          {t.name}
          <select name={"extra-" + i} defaultValue="" required>
            <option value="" disabled>
              Choose an action
            </option>
            <option value="include">Add as a WAV</option>
            <option value="exclude">Leave out</option>
          </select>
        </label>
      ))}
      <button disabled={busy}>{title}</button>
    </form>
  );
}
