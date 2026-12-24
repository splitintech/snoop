import { useEffect, useState } from "react";
import { ArrowDownToLine, ArrowUpFromLine, Link2, Play, RefreshCw, Square, Timer, Unlink } from "lucide-react";
import { read, reference, type Revision, type Args, type Part, type Action } from "./api";
import { ErrorLine } from "./Elements";
import { useWork, type Props } from "./Workspaces";
import { Arrangement, ExtraTracks, Finish } from "./SessionFinish";
import "./sessions.css";

type Route = {
  partId: string;
  gbTrack: number;
  lmmsTrack: number;
  clip?: number;
  player: string;
  garagebandPatch?: string[];
  lmmsPreset?: string;
};
type Link = Route & { gbName: string; lmmsName: string; renderId?: string; renderVerified?: boolean };
type Pair = { garageband: { name: string; path: string | null }; lmms: { name: string; project_token: string } };
type View = {
  session: null | { pair: Pair; links: Link[] };
  advice: string[];
  inventory?: string;
  changes?: {
    partId: string;
    state: string;
    message?: string;
    review?: string;
    ready?: boolean;
    songNotes?: number;
    lmmsNotes?: number;
  }[];
  snapshot?: {
    pair: Pair;
    garageband: { tempo: number; timeSignature?: string; tracks: { track: number; name: string; muted?: boolean }[] };
    lmms: {
      tempo: number;
      numerator: number;
      denominator: number;
      tracks: { index: number; type: string; name: string; clips: { index: number; name: string; start: number }[] }[];
    };
  };
};
type Preview = {
  kind: "project" | "audio" | "midi";
  sha256: string;
  tracks?: { index: number; name: string; count: number }[];
  seconds?: number;
  audible?: string[];
  warning?: string;
  timing?: string;
};
type Reading = {
  drift: null | { direction: string; minMs: number; maxMs: number };
  garageband: { bar?: number; beat?: number };
  lmms: { position: number };
};
const spec = ({ partId, gbTrack, lmmsTrack, clip, player, garagebandPatch, lmmsPreset }: Route) => ({
  partId,
  gbTrack,
  lmmsTrack,
  clip,
  player,
  garagebandPatch,
  lmmsPreset,
});
function Lane({ part, length }: { part: Part; length: number }) {
  const bins = Array.from({ length: 80 }, () => 0);
  for (const n of part.notes ?? []) {
    const at = Math.min(79, Math.floor((n.tick * 80) / length));
    bins[at] = Math.max(bins[at] ?? 0, Math.min(94, 22 + Math.round(n.pitch * 0.65)));
  }
  return (
    <span className="strip" aria-hidden="true">
      {part.kind === "midi" ? (
        bins.map((h, i) => <i key={i} style={{ height: h + "%" }} />)
      ) : (
        <span className="print" style={{ marginLeft: ((part.startTick ?? 0) * 100) / length + "%" }}>
          Audio
        </span>
      )}
    </span>
  );
}
export function SessionPage(props: Props & { choose: () => void; last?: Action }) {
  if (!props.revision)
    return (
      <section className="page lab">
        <h1>Shared session</h1>
        <p>Choose a song’s latest revision to link its tracks across GarageBand and LMMS.</p>
        <button onClick={props.choose}>Open songs</button>
      </section>
    );
  return <Session key={props.revision.song.id + "-" + props.revision.revision} {...props} revision={props.revision} />;
}
function Session(props: Props & { revision: Revision; last?: Action }) {
  const { revision: r, last } = props,
    { song } = r,
    ref = reference(r);
  const { perform, error, busy, propose } = useWork(props);
  const [data, show] = useState<View>(),
    [selected, pick] = useState(song.parts[0]?.id ?? ""),
    [bar, cue] = useState(1),
    [samples, setSamples] = useState<Reading[]>([]);
  const [file, setFile] = useState(""),
    [preview, display] = useState<Preview>();
  const inspect = (live = false) =>
    perform(async () => {
      const next = await read<View>("snoop_session_inspect", { ...ref, live });
      show(next);
      setSamples([]);
    });
  useEffect(() => {
    void inspect();
  }, []);
  const send = (name: string, args: Args = {}) => perform(() => propose("snoop_" + name, { ...ref, ...args }));
  const s = data?.snapshot,
    bound = data?.session,
    link = bound?.links.find((l) => l.partId === selected),
    part = song.parts.find((p) => p.id === selected);
  const status = data?.changes?.find((c) => c.partId === selected);
  const active =
    !!s &&
    !!bound &&
    s.pair.garageband.path === bound.pair.garageband.path &&
    s.pair.lmms.project_token === bound.pair.lmms.project_token;
  const meter = song.meters[0]!,
    length = Math.max(1, song.lengthTicks),
    bars = Math.ceil(length / ((song.ppq * meter.numerator * 4) / meter.denominator));
  const [lmIndex, setLM] = useState<number>();
  const lm = s?.lmms.tracks.find((t) => t.index === (lmIndex ?? link?.lmmsTrack)) ?? s?.lmms.tracks[0];
  const lastResult = last?.result as { file?: string; revision?: number } | undefined;
  const lastFile =
    last?.state === "succeeded" && ["snoop_session_extract", "snoop_session_snapshot"].includes(last.operation)
      ? lastResult?.file
      : undefined;
  const focus = (id: string) => {
    pick(id);
    setLM(undefined);
  };
  const reviewFile = (name: string) =>
    void perform(async () => {
      setFile(name);
      display(undefined);
      display(await read<Preview>("snoop_session_preview", { ...ref, file: name }));
    });
  return (
    <section className="page lab session">
      <div className="heading">
        <div>
          <small>SHARED SESSION · R{r.revision}</small>
          <h1>{song.title}</h1>
        </div>
        <button disabled={busy} onClick={() => void inspect(true)}>
          <RefreshCw />
          {s ? "Refresh projects" : "Inspect open projects"}
        </button>
      </div>
      <ErrorLine message={error} />
      {last && (
        <small role="status">
          {last.operation.replace(/^snoop_/, "").replaceAll("_", " ")} · {last.state.replaceAll("_", " ")}{" "}
          {last.message} {last.state === "succeeded" && s ? " · Refresh projects to read changes." : ""}
        </small>
      )}
      <div className="score">
        <div className="scorebar">
          <strong>{song.tempos[0]!.bpm} BPM</strong>
          <span>
            {meter.numerator}/{meter.denominator}
          </span>
          <span>{bars} bars</span>
          <span>{bound ? bound.links.length + " linked" : "Offline"}</span>
        </div>
        {song.parts.map((p) => {
          const saved = bound?.links.find((l) => l.partId === p.id),
            change = data?.changes?.find((c) => c.partId === p.id);
          return (
            <button key={p.id} className="lane" aria-pressed={p.id === selected} onClick={() => focus(p.id)}>
              <span>{p.name}</span>
              <Lane part={p} length={length} />
              <small>{change?.state ?? (saved ? saved.player : p.kind)}</small>
            </button>
          );
        })}
        {!song.parts.length && <p>Import a track below to start mapping.</p>}
      </div>
      {data?.advice.length ? (
        <div className="session-note">
          {data.advice.map((x, i) => (
            <p key={i}>{x}</p>
          ))}
        </div>
      ) : null}
      {!s && (
        <p>
          Open one saved project in each app. Enable the LMMS bridge and show the meter in GarageBand. Inspect to check
          track names and timing.
        </p>
      )}
      {s && (
        <div className="module">
          <div className="fields">
            <div>
              <small>
                GARAGEBAND · {s.garageband.tempo} BPM · {s.garageband.timeSignature ?? "meter hidden"}
              </small>
              <h2>{s.pair.garageband.name}</h2>
            </div>
            <div>
              <small>
                LMMS · {s.lmms.tempo} BPM · {s.lmms.numerator}/{s.lmms.denominator}
              </small>
              <h2>{s.pair.lmms.name || "Unsaved"}</h2>
            </div>
          </div>
          {active && (
            <>
              <div className="transport">
                <label>
                  Bar
                  <input type="number" min={1} max={bars} value={bar} onChange={(e) => cue(Number(e.target.value))} />
                </label>
                <button disabled={busy} onClick={() => void send("session_transport", { action: "seek", bar })}>
                  Cue
                </button>
                <button disabled={busy} onClick={() => void send("session_transport", { action: "play", bar })}>
                  <Play />
                  Play both
                </button>
                <button disabled={busy} onClick={() => void send("session_transport", { action: "stop" })}>
                  <Square />
                  Stop both
                </button>
                <button disabled={busy} onClick={() => void send("session_tempo")}>
                  Match tempo
                </button>
                {s.garageband.timeSignature !== meter.numerator + "/" + meter.denominator && (
                  <button disabled={busy} onClick={() => void send("session_settings", { field: "meter" })}>
                    Set GB meter
                  </button>
                )}
                {song.keys?.length === 1 && (
                  <button disabled={busy} onClick={() => void send("session_settings", { field: "key" })}>
                    Set GB key · {song.keys[0]!.tonic} {song.keys[0]!.mode}
                  </button>
                )}
                <button
                  disabled={busy}
                  onClick={() =>
                    void perform(async () =>
                      setSamples(
                        (await read<{ readings: Reading[] }>("snoop_session_watch", { ...ref, samples: 3 })).readings,
                      ),
                    )
                  }
                >
                  <Timer />
                  Check drift
                </button>
                <button
                  disabled={busy}
                  onClick={() => void send("session_resync", { bar, resume: false, toleranceMs: 100 })}
                >
                  Re-cue if drifting
                </button>
              </div>
              <small>
                Re-cue stops both at the chosen bar only after three readings confirm drift beyond 100 ms. Starts are
                approximate. Leave cycle and solo off. Review the unlinked tracks in both apps and use native Stop for
                immediate control.
              </small>
              {samples.map((x, i) => (
                <small key={i}>
                  GB {x.garageband.bar ?? "?"}.{x.garageband.beat ?? "?"} · LMMS {x.lmms.position} ticks ·{" "}
                  {x.drift
                    ? x.drift.direction.replaceAll("-", " ") + " (" + x.drift.minMs + " to " + x.drift.maxMs + " ms)"
                    : "Timing unavailable"}
                </small>
              ))}
            </>
          )}
        </div>
      )}
      <div className="labgrid">
        <Arrangement revision={r} part={part} send={send} busy={busy} />
        <Finish revision={r} send={send} busy={busy} perform={perform} last={last} />
      </div>
      <div className="labgrid">
        <div className="module">
          <h2>{part?.name ?? "Track links"}</h2>
          {link && (
            <small>
              {link.gbName} ↔ {link.lmmsName} · {link.player} plays
              {link.renderId ? " · " + (link.renderVerified ? "stem checked" : "inspect stem") : ""}
            </small>
          )}
          {s && part && lm ? (
            <form
              key={selected + data.inventory}
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const path = String(f.get("patch") ?? "").trim();
                const next = {
                  partId: selected,
                  gbTrack: Number(f.get("gb")),
                  lmmsTrack: lm.index,
                  player: String(f.get("player")),
                  clip: f.get("clip") ? Number(f.get("clip")) : undefined,
                  garagebandPatch: path ? path.split("/").map((x) => x.trim()) : undefined,
                  lmmsPreset: String(f.get("preset") ?? "").trim() || undefined,
                };
                const others = active ? bound!.links.filter((l) => l.partId !== selected).map(spec) : [];
                void send("session_bind", { pair: s.pair, inventory: data.inventory, tracks: [...others, next] });
              }}
            >
              <label>
                GarageBand track
                <select name="gb" defaultValue={link?.gbTrack}>
                  {s.garageband.tracks.map((t) => (
                    <option key={t.track} value={t.track}>
                      {t.track} · {t.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                LMMS track
                <select value={lm.index} onChange={(e) => setLM(Number(e.target.value))}>
                  {s.lmms.tracks.map((t) => (
                    <option key={t.index} value={t.index}>
                      {t.index + 1} · {t.name}
                    </option>
                  ))}
                </select>
              </label>
              {part.kind === "midi" && lm.type === "instrument" && (
                <label>
                  Editable clip
                  <select key={lm.index} name="clip" defaultValue={link?.clip ?? ""}>
                    <option value="">Audio routing only</option>
                    {lm.clips.map((c) => (
                      <option key={c.index} value={c.index}>
                        {c.index + 1} · {c.name || "Clip"} · tick {c.start}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                Play this track in
                <select name="player" defaultValue={link?.player ?? "garageband"}>
                  <option value="garageband">GarageBand</option>
                  <option value="lmms">LMMS</option>
                </select>
              </label>
              <details>
                <summary>Instrument choices</summary>
                <label>
                  GarageBand Library path
                  <input
                    name="patch"
                    placeholder="Category / Patch"
                    defaultValue={link?.garagebandPatch?.join(" / ")}
                  />
                </label>
                <label>
                  LMMS workspace preset
                  <input name="preset" placeholder="Preset.xpf" defaultValue={link?.lmmsPreset} />
                </label>
              </details>
              {bound && !active && (
                <small>New project pair. Saving will replace the previous links in a new revision.</small>
              )}
              <button disabled={busy || !s.garageband.tracks.length}>
                <Link2 />
                {link ? "Update link" : "Link tracks"}
              </button>
            </form>
          ) : (
            <p>Inspect both projects to select a track and an optional MIDI clip.</p>
          )}
          {active && link && (
            <>
              {status?.message && <p>{status.message}</p>}
              {status?.review && status.state !== "matched" && (
                <div className="session-note" key={status.review}>
                  <p>
                    {status.state} · Song {status.songNotes} notes · LMMS {status.lmmsNotes} notes
                  </p>
                  {status.state === "conflict" && (
                    <p>Both copies changed. Choose the source to keep. Review the replacement before approving.</p>
                  )}
                  <div className="transport">
                    {["pull", "push"].map((direction) => (
                      <button
                        key={direction}
                        disabled={busy}
                        onClick={() =>
                          void send("session_notes", {
                            partId: selected,
                            review: status.review,
                            direction,
                            resolveConflict: status.state === "conflict",
                          })
                        }
                      >
                        {direction === "push" ? (
                          <>
                            <ArrowUpFromLine />
                            Use song
                          </>
                        ) : (
                          <>
                            <ArrowDownToLine />
                            Use LMMS
                          </>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <form
                key={"mix" + selected}
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  const values: Args = { partId: selected };
                  for (const k of ["pan", "gbVolume", "lmmsVolume"]) if (f.get(k)) values[k] = Number(f.get(k));
                  void send("session_mix", values);
                }}
              >
                <div className="fields">
                  <label>
                    Pan ±100
                    <input name="pan" type="number" min={-100} max={100} />
                  </label>
                  <label>
                    GB 0–233
                    <input name="gbVolume" type="number" min={0} max={233} />
                  </label>
                  <label>
                    LMMS 0–200
                    <input name="lmmsVolume" type="number" min={0} max={200} />
                  </label>
                </div>
                <button disabled={busy}>
                  <Unlink />
                  Route to {link.player === "lmms" ? "LMMS" : "GarageBand"}
                </button>
              </form>
              {link.garagebandPatch && (
                <button
                  disabled={busy}
                  onClick={() => void send("session_preset", { partId: selected, target: "garageband" })}
                >
                  Load {link.garagebandPatch.at(-1)}
                </button>
              )}
              {link.lmmsPreset && (
                <button
                  disabled={busy}
                  onClick={() => void send("session_preset", { partId: selected, target: "lmms" })}
                >
                  Load {link.lmmsPreset}
                </button>
              )}
            </>
          )}
        </div>
        <div className="module">
          <h2>Exchange</h2>
          {bound && (
            <details>
              <summary>Connection options</summary>
              <p>Disconnect in a new revision. The current revision keeps the links and collected stems.</p>
              <button disabled={busy} onClick={() => void send("session_disconnect")}>
                Disconnect projects
              </button>
              {!active && (
                <button disabled={busy} onClick={() => void send("session_transport", { action: "stop" })}>
                  Stop linked projects
                </button>
              )}
            </details>
          )}
          <small>Send a copy. MIDI carries the notes. Use aligned audio to retain a native instrument’s sound.</small>
          <button disabled={busy} onClick={() => void send("send_to_garageband")}>
            Open MIDI in GarageBand
          </button>
          <button disabled={busy} onClick={() => void send("send_to_lmms")}>
            Create LMMS copy
          </button>
          {active && (
            <ExtraTracks
              title="Refresh GarageBand stems"
              busy={busy}
              tracks={s!.garageband.tracks
                .filter((t) => !t.muted && !bound?.links.some((l) => l.gbTrack === t.track))
                .map(({ track, name }) => ({ track, name }))}
              onCollect={(unlinked) => void send("collect_from_garageband", { expected: s!.pair.garageband, unlinked })}
            />
          )}
          {preview?.kind === "project" && bound && preview.audible && (
            <ExtraTracks
              title="Collect saved LMMS stems"
              busy={busy}
              tracks={preview.audible
                .filter((name) => !bound.links.some((l) => l.lmmsName === name))
                .map((name) => ({ name }))}
              onCollect={(unlinked) => void send("session_collect_lmms", { file, sha256: preview.sha256, unlinked })}
            />
          )}

          {part?.kind === "audio" && (
            <details>
              <summary>Place audio in a GarageBand copy</summary>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void send("music_to_garageband", {
                    partId: part.id,
                    additionalParts: f.getAll("also"),
                    donor: "donors/" + f.get("donor"),
                    track: Number(f.get("track")),
                  });
                }}
              >
                <small>
                  Use an empty 4/4 donor with the same tempo and two consecutive mono tracks per stereo part. In-bar
                  offsets are kept.
                </small>
                <label>
                  Donor name
                  <input required name="donor" placeholder="Blank.band" />
                </label>
                <label>
                  First mono track
                  <input required min={1} max={254} name="track" type="number" defaultValue={1} />
                </label>
                {song.parts
                  .filter((p) => p.kind === "audio" && p.id !== part.id)
                  .map((p) => (
                    <label key={p.id}>
                      <input type="checkbox" name="also" value={p.id} /> Also place {p.name}
                    </label>
                  ))}
                <button disabled={busy}>Create GarageBand copy</button>
              </form>
            </details>
          )}
          <h2>Bring edits back</h2>
          <small>Use a .band copy in GarageBand donors, or an .mmp, .mid or .wav in the LMMS workspace.</small>
          {lastFile && <button onClick={() => reviewFile(lastFile)}>Inspect {lastFile}</button>}
          <label>
            File name
            <input
              disabled={busy}
              value={file}
              onChange={(e) => {
                setFile(e.target.value);
                display(undefined);
              }}
              placeholder="Session.mid"
            />
          </label>
          {active && /\.band$/.test(file) && (
            <button disabled={busy} onClick={() => void send("session_snapshot", { file })}>
              Copy saved project to donors
            </button>
          )}
          <button disabled={!file || busy} onClick={() => reviewFile(file)}>
            Inspect file
          </button>
          {preview && (
            <form
              key={preview.sha256}
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                if (preview.kind === "project") void send("session_extract", { file, sha256: preview.sha256 });
                else
                  void send("session_import", {
                    file,
                    sha256: preview.sha256,
                    index: Number(f.get("index")),
                    startBar: Number(f.get("startBar")),
                    replacePart: f.get("replace") ? selected : undefined,
                  });
              }}
            >
              <small>
                {preview.sha256.slice(0, 12)} ·{" "}
                {preview.timing ?? (preview.seconds ? preview.seconds.toFixed(2) + " seconds" : "LMMS project")}{" "}
                {preview.warning}
              </small>
              {preview.tracks && (
                <label>
                  Track or region
                  <select name="index">
                    {preview.tracks.map((t) => (
                      <option key={t.index} value={t.index}>
                        {t.name} · {t.count} notes
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {preview.kind !== "project" && (
                <label>
                  Start at bar
                  <input type="number" name="startBar" min={1} max={9999} defaultValue={1} />
                </label>
              )}
              {preview.tracks && part?.kind === "midi" && (
                <label className="inline">
                  <input key={selected} name="replace" type="checkbox" />
                  Replace notes in {part.name}
                </label>
              )}
              <button disabled={busy}>{preview.kind === "project" ? "Extract MIDI" : "Import to new revision"}</button>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
