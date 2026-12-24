import { useEffect, useState } from "react";
import { AudioLines, CheckCircle2, Settings2, Play, RefreshCw, Star } from "lucide-react";
import { call, explain, pending, read, reference, request, result, type Action, type Args, type Revision } from "./api";
import { ErrorLine } from "./Elements";

export type Props = { revision?: Revision; review: (id: string) => void; record: (a: Action) => void };
type Cap = {
  provider: string;
  mode: string;
  configured: boolean;
  destination: string;
  minSeconds: number;
  maxSeconds: number;
  lyrics: boolean;
  reference: boolean;
  maxCents: number;
  requestCents: number;
  handoff?: string;
  connector?: string;
};
type Job = {
  provider: string;
  state: string;
  created: number;
  id: string;
  seconds?: number;
  message?: string;
  costLimitCents: number;
};
type Clip = { peaks: number[]; seconds: number; sha256: string };
const names: Record<string, string> = {
  "ace-step": "ACE-Step 1.5",
  "lyria-4": "Lyria 4",
  yue2: "YuE2",
  heartmula: "HeartMuLa",
  diffrhythm2: "DiffRhythm 2",
  musicgen: "MusicGen",
  elevenlabs: "ElevenLabs Music",
  "stable-audio": "Stable Audio",
  suno: "Suno",
  udio: "Udio",
};
export function useWork(props: Props) {
  const [error, fail] = useState(""),
    [busy, set] = useState(false);
  async function perform(fn: () => Promise<unknown>) {
    if (busy) return;
    set(true);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail(explain(e));
    } finally {
      set(false);
    }
  }
  async function propose(name: string, args: Args = {}) {
    const a = await call(name, args);
    props.record(a);
    if (pending(a)) props.review(a.id);
    else if (a.state !== "running") result(a);
  }
  return { error, busy, perform, propose, fail };
}
function GenerationSettings({ cap, reload }: { cap: Cap; reload: () => Promise<void> }) {
  const [error, fail] = useState(""),
    [busy, set] = useState(false);
  const remote = cap.mode === "cloud" || cap.mode === "connector";
  async function save(form: HTMLFormElement, remove = false) {
    const data = new FormData(form);
    set(true);
    fail("");
    try {
      const key = String(data.get("apiKey") || "");
      await request("music/settings", {
        provider: cap.provider,
        ...(remove
          ? { remove: true }
          : {
              ...(key ? { apiKey: key } : {}),
              ...(!remote ? { endpoint: String(data.get("endpoint")) } : {}),
              maxCents: Number(data.get("max")),
              requestCents: Number(data.get("estimate")),
            }),
      });
      form.reset();
      await reload();
    } catch (e) {
      fail(explain(e));
    } finally {
      set(false);
    }
  }
  return (
    <details className="gear">
      <summary>
        <Settings2 /> {cap.configured ? "Provider settings" : "Connect " + names[cap.provider]}
      </summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save(e.currentTarget);
        }}
      >
        {remote ? (
          <p>
            {cap.destination} · Each submission requires review. Set a conservative upper estimate in cents. Apply a
            hard spending limit at the provider.
          </p>
        ) : (
          <label>
            Local worker or private GPU origin
            <input name="endpoint" required placeholder="https://gpu.example.org" defaultValue={cap.destination} />
          </label>
        )}
        <label>
          Keychain credential{!remote ? " · optional on loopback" : ""}
          <input name="apiKey" type="password" autoComplete="off" required={remote} />
        </label>
        {remote && (
          <div className="fields">
            <label>
              Upper estimate per request (¢)
              <input
                name="estimate"
                type="number"
                min="1"
                max="100000"
                required
                defaultValue={cap.requestCents || undefined}
              />
            </label>
            <label>
              Approval ceiling (¢)
              <input name="max" type="number" min="1" max="100000" required defaultValue={cap.maxCents || undefined} />
            </label>
          </div>
        )}
        <div className="fields">
          <button disabled={busy}>Save settings</button>
          {cap.configured && (
            <button type="button" disabled={busy} onClick={(e) => void save(e.currentTarget.form!, true)}>
              Disconnect
            </button>
          )}
        </div>
        <ErrorLine message={error} />
      </form>
    </details>
  );
}

export function MusicPage(props: Props) {
  const { revision } = props,
    { error, busy, perform, propose, fail } = useWork(props);
  const [caps, setCaps] = useState<Cap[]>([]),
    [provider, pick] = useState("ace-step"),
    [jobs, history] = useState<Job[]>([]);
  const [id, select] = useState(""),
    [start, from] = useState("0"),
    [end, to] = useState(""),
    [clip, inspect] = useState<Clip>(),
    [bar, place] = useState("1"),
    [attach, share] = useState(false);
  const cap = caps.find((c) => c.provider === provider),
    active = jobs.find((j) => j.id === id);
  const reload = async () => setCaps(await read<Cap[]>("snoop_music_providers"));
  useEffect(() => {
    void reload().catch((e) => fail(explain(e)));
    let live = true;
    async function refresh() {
      try {
        const rows = await read<Job[]>("snoop_music_history");
        if (live) history(rows);
      } catch (e) {
        if (live) fail(explain(e));
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 3500);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  const selection = { id, start: Number(start), ...(end ? { end: Number(end) } : {}) };
  useEffect(() => {
    inspect(undefined);
    share(false);
    if (active?.state !== "complete") return;
    let live = true;
    const timer = setTimeout(() => {
      void read<Clip>("snoop_music_select_clip", selection)
        .then((r) => {
          if (live) {
            inspect(r);
            fail("");
          }
        })
        .catch((e) => {
          if (live) fail(explain(e));
        });
    }, 240);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [start, end, id, active?.state]);
  function submit(form: HTMLFormElement) {
    if (!cap) return;
    const data = new FormData(form);
    void perform(() =>
      propose("snoop_music_generate", {
        requestId: crypto.randomUUID(),
        provider,
        prompt: String(data.get("prompt")),
        seconds: Number(data.get("seconds")),
        destination: cap.destination,
        costLimitCents: cap.requestCents,
        ...(data.get("bpm") ? { bpm: Number(data.get("bpm")) } : {}),
        ...(data.get("key") ? { key: data.get("key") } : {}),
        ...(data.get("lyrics") ? { lyrics: data.get("lyrics") } : {}),
        ...(attach && clip && cap.reference ? { reference: { ...selection, sha256: clip.sha256 } } : {}),
      }),
    );
  }
  return (
    <section className="page lab">
      <div className="heading">
        <h1>Music Studio</h1>
        <span>{revision ? revision.song.title + " · v" + revision.revision : "No song selected"}</span>
      </div>
      <ErrorLine message={error} />
      <div className="labgrid">
        <div className="module">
          <div className="heading">
            <h2>Generate</h2>
            <small>{cap?.mode}</small>
          </div>
          <label>
            Music engine
            <select
              value={provider}
              onChange={(e) => {
                pick(e.target.value);
                share(false);
              }}
            >
              {Object.entries(names).map(([v, n]) => (
                <option value={v} key={v}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          {cap &&
            (cap.handoff ? (
              <p>{cap.handoff}</p>
            ) : (
              <>
                {cap.connector && (
                  <p>
                    Connect your assistant to <code>{cap.connector}</code> and authorize Suno there.
                  </p>
                )}
                {!cap.connector && <GenerationSettings key={provider} cap={cap} reload={reload} />}
                {!cap.connector && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      submit(e.currentTarget);
                    }}
                  >
                    <label>
                      Describe the music
                      <textarea
                        name="prompt"
                        required
                        maxLength={2000}
                        rows={4}
                        placeholder="Warm electric piano, broken drum groove and a quiet bridge"
                      />
                    </label>
                    {cap.lyrics && (
                      <label>
                        Lyrics · optional
                        <textarea
                          name="lyrics"
                          maxLength={2000}
                          rows={3}
                          placeholder="Leave blank for an instrumental"
                        />
                      </label>
                    )}
                    <div className="fields">
                      <label>
                        Seconds
                        <input
                          key={provider}
                          name="seconds"
                          type="number"
                          min={cap.minSeconds}
                          max={cap.maxSeconds}
                          required
                          defaultValue={Math.min(cap.maxSeconds, 60)}
                        />
                      </label>
                      <label>
                        BPM
                        <input
                          name="bpm"
                          type="number"
                          min={30}
                          max={300}
                          defaultValue={revision?.song.tempos[0]?.bpm}
                        />
                      </label>
                      <label>
                        Key
                        <input name="key" maxLength={24} placeholder="C minor" />
                      </label>
                    </div>
                    {cap.reference && clip && clip.seconds <= 30 && (
                      <label className="inline">
                        <input type="checkbox" checked={attach} onChange={(e) => share(e.target.checked)} /> Include
                        selected {clip.seconds.toFixed(1)}s excerpt
                      </label>
                    )}
                    <small>
                      {cap.configured ? cap.destination : "Configure the engine to generate."}{" "}
                      {cap.requestCents > 0 ? "· up to " + cap.requestCents + "¢" : ""}
                    </small>
                    <button
                      disabled={busy || !cap.configured || jobs.some((j) => j.state === "running")}
                      className="primary"
                    >
                      <AudioLines />
                      Review generation
                    </button>
                  </form>
                )}
              </>
            ))}
        </div>
        <div className="module">
          <h2>Takes</h2>
          {!jobs.length && (
            <div className="emptytake">
              <AudioLines />
              <p>Completed takes and active jobs appear here. Select a take to listen or trim it.</p>
            </div>
          )}
          {jobs.map((j) => (
            <div key={j.id}>
              <button
                className={"take " + (j.id === id ? "chosen" : "")}
                onClick={() => {
                  select(j.id);
                  from("0");
                  to("");
                  share(false);
                }}
              >
                <span>
                  {names[j.provider]}
                  <small>{new Date(j.created).toLocaleString()}</small>
                </span>
                <span>
                  {j.seconds ? j.seconds.toFixed(1) + "s" : j.state}
                  {j.costLimitCents > 0 && <small>≤ {j.costLimitCents}¢</small>}
                </span>
              </button>
              {j.state === "running" && (
                <button disabled={busy} onClick={() => void perform(() => propose("snoop_music_cancel", { id: j.id }))}>
                  Stop processing
                </button>
              )}
            </div>
          ))}
          {active?.message && <p>{active.message}</p>}
          {active?.state === "complete" && (
            <>
              <div className="wave" aria-label="Excerpt waveform">
                {clip?.peaks.map((p, i) => (
                  <i key={i} style={{ height: Math.max(2, 100 * Math.sqrt(p)) + "%" }} />
                ))}
              </div>
              <div className="fields">
                <label>
                  Start (s)
                  <input type="number" min={0} step={0.1} value={start} onChange={(e) => from(e.target.value)} />
                </label>
                <label>
                  End (s)
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={end}
                    placeholder={String(active.seconds)}
                    onChange={(e) => to(e.target.value)}
                  />
                </label>
              </div>
              <button
                disabled={!clip || busy}
                onClick={() => void perform(() => propose("snoop_music_preview", selection))}
              >
                <Play />
                Preview up to 30s
              </button>
              {revision ? (
                <>
                  <label>
                    Place at bar
                    <input value={bar} type="number" min={1} max={9999} onChange={(e) => place(e.target.value)} />
                  </label>
                  <button
                    className="primary"
                    disabled={busy || !clip}
                    onClick={() =>
                      void perform(() =>
                        propose("snoop_music_import", {
                          ...reference(revision),
                          clip: selection,
                          sha256: clip!.sha256,
                          name: names[active.provider],
                          bar: Number(bar),
                        }),
                      )
                    }
                  >
                    Import into new revision
                  </button>
                </>
              ) : (
                <p>Select a song to import this take.</p>
              )}
            </>
          )}
        </div>
      </div>
      {revision &&
        revision.song.parts
          .filter((p) => p.kind === "audio")
          .map((p) => (
            <form
              key={p.id}
              className="module"
              onSubmit={(e) => {
                e.preventDefault();
                const d = new FormData(e.currentTarget);
                void perform(() =>
                  propose("snoop_music_to_garageband", {
                    ...reference(revision),
                    partId: p.id,
                    track: Number(d.get("track")),
                    donor: "donors/" + d.get("donor"),
                  }),
                );
              }}
            >
              <h3>{p.name} · GarageBand copy</h3>
              <p>Choose a saved empty 4/4 donor with matching tempo and a pair of mono tracks.</p>
              <div className="fields">
                <label>
                  Donor file
                  <input name="donor" required placeholder="Study.band" />
                </label>
                <label>
                  First track
                  <input name="track" required type="number" min={1} max={254} defaultValue={1} />
                </label>
              </div>
              <button disabled={busy}>Review stereo placement</button>
            </form>
          ))}
    </section>
  );
}

type Setup = {
  observed: {
    center: { installed: boolean; downloaded: boolean; version?: string; conflict: boolean };
    mpc: { mpc3: boolean; version?: string };
    instruments: unknown[];
    ports: Record<string, boolean>;
  };
  steps: string[];
  pending: string[];
};
type Browser = { current: string | null; window: string; presets: { name: string; score: number }[] };
type Favorite = { name: string; parameters: { name: string; value: unknown }[] };
export function SetupPage(props: Props) {
  const { error, busy, perform, propose } = useWork(props);
  const [data, scan] = useState<Setup>(),
    [query, write] = useState(""),
    [sounds, list] = useState<Browser>(),
    [guide, show] = useState<{ setup: string; test: string[] }>(),
    [isolated, isolate] = useState(false);
  const storage = "snoop.sound." + (props.revision?.song.id ?? "favorites");
  const [saved, save] = useState<Favorite[]>(() => JSON.parse(localStorage.getItem(storage) ?? "[]"));
  const [mapping, assign] = useState<{ selected: string | null; mpkMiniIV: boolean | null }>();
  const [permission, check] = useState<{
    accessibility: boolean;
    automation: string;
    garageBand: { running: boolean };
  }>();
  const refresh = () =>
    perform(async () => {
      scan(await read<Setup>("inmusic_verify_setup"));
      assign(undefined);
      check(await read("gb_check_permissions", { passive: true }));
    });
  useEffect(() => {
    void refresh();
  }, []);
  const obs = data?.observed;
  return (
    <section className="page lab">
      <div className="heading">
        <h1>Get my MPK ready</h1>
        <button disabled={busy} onClick={() => void refresh()}>
          <RefreshCw />
          Check again
        </button>
      </div>
      <ErrorLine message={error} />
      <div className="labgrid">
        <div className="module">
          <h2>Setup</h2>
          {obs && (
            <>
              {[
                ["Software Center", obs.center.installed && !obs.center.conflict, obs.center.version],
                ["MPC 3", obs.mpc.mpc3, obs.mpc.version],
                ["Studio Instrument Collection AU", !!obs.instruments.length, ""],
              ].map(([label, ok, v]) => (
                <div className="heading" key={String(label)}>
                  <span>
                    {label} {v}
                  </span>
                  {ok ? <CheckCircle2 className="success" /> : <small>Check setup</small>}
                </div>
              ))}
              <div className="portrow">
                {Object.entries(obs.ports).map(([k, v]) => (
                  <span key={k} className={v ? "success" : ""}>
                    {k} · {v ? "found" : "check"}
                  </span>
                ))}
              </div>
              <small>
                {obs.ports.music ? "Music input detected" : "No music input"} ·{" "}
                {obs.ports.daw ? "DAW control port detected" : "DAW controls unavailable"}. Test the keys and transport
                separately. USB does not require DIN.
              </small>
              {obs.center.downloaded && !obs.center.installed && (
                <small>Software Center is in Downloads. Installation and activation are still pending.</small>
              )}
              {permission && (
                <small>
                  GarageBand {permission.garageBand.running ? "running" : "closed"} · Accessibility{" "}
                  {permission.accessibility ? "granted" : "needed"} · Automation {permission.automation}
                </small>
              )}
              {data?.steps.map((s) => (
                <p key={s}>{s}</p>
              ))}
              <button
                disabled={!obs.center.installed || obs.center.conflict || busy}
                onClick={() => void perform(() => propose("inmusic_open"))}
              >
                Open Software Center
              </button>
              <details>
                <summary>Owner checks</summary>
                {data?.pending.map((s) => (
                  <p key={s}>{s}</p>
                ))}
              </details>
            </>
          )}
          <label>
            Controller profile
            <select
              defaultValue=""
              onChange={(e) => {
                const daw = e.target.value;
                void perform(async () => show(await read("akai_daw_profile", { daw })));
              }}
            >
              <option value="" disabled>
                Choose a DAW
              </option>
              {Object.entries({
                garageband: "GarageBand",
                mpc3: "MPC 3 Beats",
                live: "Ableton Live",
                logic: "Logic Pro",
                fl: "FL Studio",
                cubase: "Cubase",
              }).map(([v, n]) => (
                <option value={v} key={v}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <button
            disabled={busy || !permission?.accessibility || !permission.garageBand.running}
            onClick={() =>
              void perform(async () => assign(await read("gb_midi_controller_status", { openSettings: false })))
            }
          >
            Read GarageBand mapping
          </button>
          <small>
            {mapping?.selected
              ? (mapping.mpkMiniIV ? "MPK mini IV selected" : "Other controller selected") + " · " + mapping.selected
              : "Open GarageBand Settings → Audio/MIDI to read the controller selection."}
          </small>
          {guide && (
            <>
              <p>{guide.setup}</p>
              <small>Test on the controller · {guide.test.join(", ")}</small>
            </>
          )}
        </div>
        <div className="module">
          <h2>Instrument browser</h2>
          <p>
            Open the Studio Instrument Collection window in GarageBand. If the preset list is hidden, use Browse in the
            plug-in.
          </p>
          <label>
            Sound, genre or track role
            <input value={query} onChange={(e) => write(e.target.value)} placeholder="Warm bass" />
          </label>
          <button
            disabled={busy}
            onClick={() =>
              void perform(async () =>
                list(
                  await read("sic_search_presets", {
                    query:
                      query ||
                      props.revision?.song.parts
                        .map((p) => p.name)
                        .join(" ")
                        .slice(0, 240) ||
                      "",
                  }),
                ),
              )
            }
          >
            Find sounds
          </button>
          {sounds && (
            <>
              {sounds.current && (
                <>
                  <h3>{sounds.current}</h3>
                  <label className="inline">
                    <input type="checkbox" checked={isolated} onChange={(e) => isolate(e.target.checked)} />
                    Only the selected track receives preview MIDI
                  </label>
                  <button
                    disabled={busy || !isolated}
                    onClick={() =>
                      void perform(() =>
                        propose("sic_audition", { window: sounds.window, preset: sounds.current, isolated: true }),
                      )
                    }
                  >
                    <Play />
                    Audition
                  </button>
                  <button
                    disabled={busy}
                    onClick={() =>
                      void perform(async () => {
                        const state = await read<{ current: string; parameters: Favorite["parameters"] }>(
                          "sic_parameters",
                        );
                        if (state.current !== sounds.current) throw Error("Refresh the instrument list first.");
                        const items = [
                          { name: state.current, parameters: state.parameters },
                          ...saved.filter((s) => s.name !== state.current),
                        ].slice(0, 50);
                        localStorage.setItem(storage, JSON.stringify(items));
                        save(items);
                      })
                    }
                  >
                    <Star />
                    Save sound
                  </button>
                </>
              )}
              {saved.map((s) => (
                <details key={s.name}>
                  <summary>★ {s.name}</summary>
                  <p>{s.parameters.map((p) => p.name + " " + p.value).join(" · ") || "No readable parameters"}</p>
                  <button
                    disabled={busy || !sounds.current}
                    onClick={() =>
                      void perform(() =>
                        propose("sic_load_preset", { window: sounds.window, preset: s.name, expected: sounds.current }),
                      )
                    }
                  >
                    Recall preset
                  </button>
                </details>
              ))}
              {!sounds.presets.length && <p>Try a different sound or select one manually in GarageBand.</p>}
              {sounds.presets.map((s, i) => (
                <button
                  key={i}
                  disabled={busy || !sounds.current}
                  onClick={() =>
                    void perform(() =>
                      propose("sic_load_preset", { window: sounds.window, preset: s.name, expected: sounds.current }),
                    )
                  }
                >
                  {s.name}
                </button>
              ))}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
