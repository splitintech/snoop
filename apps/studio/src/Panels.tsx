import { useEffect, useState } from "react";
import { ArrowUpRight, RefreshCw, ChevronRight, Search, ShieldCheck, Music2, Plug, ArrowLeft } from "lucide-react";
import {
  call,
  command,
  explain,
  inFlight,
  label,
  openSettings,
  pending,
  permissions,
  read,
  reference,
  request,
  result,
  title,
  type Action,
  type Device,
  type GBCheck,
  type Permissions,
  type Revision,
  type SongRow,
  type Tool,
} from "./api";
import { Data, ErrorLine } from "./Elements";

export function Review({ id, decided }: { id: string; decided: (a: Action) => void }) {
  const [a, show] = useState<Action>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let stop = false;
    let timer: number | undefined;
    async function load() {
      try {
        const action = await request<Action>("actions/" + id);
        const full = pending(action) ? await request<Action>("actions/" + id + "/preview") : action;
        if (!stop) {
          show(full);
          if (inFlight(full)) timer = window.setTimeout(() => void load(), 900);
        }
      } catch (e) {
        if (!stop) setError(explain(e));
      }
    }
    void load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [id]);
  async function decide(op: string) {
    if (!a || busy || !pending(a)) return;
    setBusy(true);
    try {
      const action = await request<Action>(
        "actions/" + id + "/" + op,
        op === "approve" ? { inputDigest: a.inputDigest } : {},
      );
      decided(action);
    } catch (e) {
      setError(explain(e) + " Close this sheet and check Activity before trying again.");
    }
  }
  return (
    <>
      <ErrorLine message={error} />
      {!a && !error && <p>Retrieving the action…</p>}
      {a && (
        <>
          <div className="inline">
            <h3>{title(a.operation)}</h3>
            <span className="status">{label(a.state)}</span>
          </div>
          <code>{a.operation}</code>
          <p>
            {a.risk} · {new Date(a.createdAt).toLocaleString()}
          </p>
          {pending(a) ? (
            <>
              <p className="notice">
                <ShieldCheck />
                Review every input. Approval runs this exact action once.
                {a.risk === "destructive" ? " This action may overwrite files." : ""}
              </p>
              <pre>{JSON.stringify(a.input, null, 2)}</pre>
              <small>Input SHA-256</small>
              <code>{a.inputDigest}</code>
              <div className="actions">
                <button disabled={busy} onClick={() => void decide("cancel")}>
                  Reject
                </button>
                <button
                  className={a.risk === "destructive" ? "danger" : "primary"}
                  disabled={busy || !a.input || !/^[a-f0-9]{64}$/.test(a.inputDigest)}
                  onClick={() => void decide("approve")}
                >
                  Approve once
                </button>
              </div>
            </>
          ) : (
            <>
              {a.state === "unknown_outcome" && (
                <p className="error">Check the destination. The action may already have happened.</p>
              )}
              <Data summary="Receipt" open value={a} />
            </>
          )}
        </>
      )}
    </>
  );
}

export function Devices({
  devices,
  access,
  refresh,
}: {
  devices: Device[];
  access?: Permissions;
  refresh: () => Promise<void>;
}) {
  const [gb, setGb] = useState<GBCheck>(),
    [native, setNative] = useState<Permissions>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const p = native ?? access;
  async function run(fn: () => Promise<unknown>) {
    setError("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  }
  async function verify(ask: boolean) {
    setNative(await permissions(ask));
    setGb(await read<GBCheck>("gb_check_permissions", { passive: !ask }));
    await refresh();
  }
  return (
    <>
      <div className="devices">
        {devices.map((d) => (
          <div key={d.label}>
            <b>{d.label}</b>
            <span className={d.ready ? "success" : ""}>{d.status}</span>
            <small>{d.detail}</small>
          </div>
        ))}
      </div>
      <h3>GarageBand access</h3>
      <p>1. Allow Snoop in Accessibility so it can read and operate GarageBand controls. Reopen Snoop if macOS asks.</p>
      <button disabled={busy} onClick={() => void run(() => openSettings("accessibility"))}>
        Open Accessibility
        <ArrowUpRight />
      </button>
      <p>
        2. Start GarageBand. Request access to GarageBand and System Events, then check the Snoop entry in Automation.
      </p>
      <div className="actions">
        <button disabled={busy} onClick={() => void run(() => verify(true))}>
          Request Automation
        </button>
        <button disabled={busy} onClick={() => void run(() => openSettings("automation"))}>
          Open Automation
          <ArrowUpRight />
        </button>
      </div>
      <p>3. To measure GarageBand or MPC Beats playback, allow Snoop in Screen &amp; System Audio Recording. The meter reports levels only.</p>
      <button disabled={busy} onClick={() => void run(() => openSettings("screenCapture"))}>
        Open Recording Settings
        <ArrowUpRight />
      </button>
      <div className="profile">
        <strong>Snoop.app</strong>
        <p>
          Accessibility · {p ? (p.accessibility ? "granted" : "not granted") : "unknown"}
          <br />
          GarageBand · {p?.garageBand ?? "unknown"}
          <br />
          System Events · {p?.systemEvents ?? "unknown"}
          <br />
          Screen capture · {p ? (p.screenCapture ? "granted" : "not granted") : "unknown"}
        </p>
        {gb && (
          <>
            <strong>Bundled helpers</strong>
            <p>
              Accessibility · {gb.accessibility ? "granted" : "not granted"}
              <br />
              Automation · {gb.automation}
            </p>
            {gb.fix.map((f) => (
              <small key={f}>{f}</small>
            ))}
          </>
        )}
      </div>
      <small>
        For screenshots, macOS may also ask for Screen Recording. Check which app macOS names before granting access.
      </small>
      <button disabled={busy} onClick={() => void run(() => verify(false))}>
        <RefreshCw />
        Refresh devices
      </button>
      <ErrorLine message={error} />
    </>
  );
}

export function Tools({ tools, rev, insert }: { tools: Tool[]; rev?: Revision; insert: (text: string) => void }) {
  const [search, find] = useState(""),
    [set, filter] = useState(""),
    [selected, choose] = useState<Tool>();
  const sets = Array.from(new Set(tools.map((t) => t.toolset))).sort();
  const matches = tools.filter(
    (t) =>
      (!set || t.toolset === set) &&
      [t.name, t.description, t.toolset, title(t.name)].join(" ").toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <section className="page">
      <div className="heading">
        <h1>Tool browser</h1>
        <small>
          {tools.length} tools · {sets.length} toolsets
        </small>
      </div>
      <div className="filters">
        <label className="search">
          <Search />
          <input
            type="search"
            aria-label="Search tools"
            placeholder="Find a tool or action"
            value={search}
            onChange={(e) => {
              find(e.target.value);
              choose(undefined);
            }}
          />
        </label>
        <select
          aria-label="Toolset"
          value={set}
          onChange={(e) => {
            filter(e.target.value);
            choose(undefined);
          }}
        >
          <option value="">All toolsets</option>
          {sets.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </div>
      {selected ? (
        <div className="panel">
          <button onClick={() => choose(undefined)}>
            <ArrowLeft />
            Results
          </button>
          <h2>{title(selected.name)}</h2>
          <code>{selected.name}</code>
          <p>{selected.description}</p>
          <p>
            {selected.toolset} · {selected.risk}
          </p>
          <Data open summary="Input schema" value={selected.inputSchema} />
          <button className="primary" onClick={() => insert(command(selected, rev))}>
            Insert command
            <ArrowUpRight />
          </button>
        </div>
      ) : (
        <div className="list">
          {matches.map((t) => (
            <button key={t.name} className="row" onClick={() => choose(t)}>
              <span>
                <strong>{title(t.name)}</strong>
                <small>{t.name}</small>
              </span>
              <small>{t.toolset}</small>
              <span className="badge">{t.risk}</span>
              <ChevronRight />
            </button>
          ))}
          {!matches.length && <p>No matching tools. Try a different filter.</p>}
        </div>
      )}
    </section>
  );
}

export function Songs({
  songs,
  revision,
  choose,
  open,
  send,
  useSong,
}: {
  useSong: () => void;
  songs: SongRow[];
  revision?: Revision;
  choose: (s: string, n: number) => void;
  open: (p: "New song" | "Edit revision" | "Record MIDI") => void;
  send: (text: string) => void;
}) {
  const item = songs.find((s) => s.songId === revision?.song.id);
  const song = revision?.song;
  return (
    <section className="page">
      <div className="heading">
        <h1>Songs</h1>
        <button className="primary" onClick={() => open("New song")}>
          New song
        </button>
      </div>
      {song && item && revision && (
        <div className="panel">
          <div className="heading">
            <h2>{song.title}</h2>
            <select
              aria-label="Revision"
              value={revision.revision}
              onChange={(e) => choose(song.id, Number(e.target.value))}
            >
              {[...item.revisions].reverse().map((n) => (
                <option value={n} key={n}>
                  Revision {n}
                </option>
              ))}
            </select>
          </div>
          <p>
            {song.tempos[0]?.bpm} BPM · {song.parts.length} {song.parts.length === 1 ? "part" : "parts"} ·{" "}
            {song.meters[0]?.numerator}/{song.meters[0]?.denominator}
          </p>
          {song.parts.map((p) => (
            <div className="part" key={p.id}>
              <small>{p.name}</small>
              <svg
                viewBox="0 0 600 32"
                preserveAspectRatio="none"
                aria-label={p.name + " · " + (p.notes?.length ?? 0) + " notes"}
              >
                {p.notes?.slice(0, 2048).map((n, i) => (
                  <rect
                    key={i}
                    x={(600 * n.tick) / song.lengthTicks}
                    y={26 - (n.pitch % 24)}
                    width={Math.max(2, (600 * n.duration) / song.lengthTicks)}
                    height="3"
                    rx="1"
                  />
                ))}
              </svg>
              <small>{p.kind.toUpperCase()}</small>
            </div>
          ))}
          <Data summary="Song and verified files" value={revision} />
          <button className="primary" onClick={useSong}>
            Use in Studio
          </button>
          {revision.revision === item.latest ? (
            <div className="actions">
              <button onClick={() => open("Edit revision")}>Edit as copy</button>
              <button onClick={() => open("Record MIDI")}>Record MIDI</button>
              <button onClick={() => send("/export " + JSON.stringify({ ...reference(revision), format: "mix" }))}>
                Export mix
              </button>
              <button onClick={() => send("/export " + JSON.stringify({ ...reference(revision), format: "midi" }))}>
                Export MIDI
              </button>
              <button onClick={() => send("/export " + JSON.stringify({ ...reference(revision), format: "stems" }))}>
                Export stems
              </button>
              {["garageband", "lmms", "mpc"].map((dest) => (
                <button key={dest} onClick={() => send("/send " + dest + " " + JSON.stringify(reference(revision)))}>
                  Send to {dest === "garageband" ? "GarageBand" : dest === "mpc" ? "MPC Beats" : "LMMS"}
                </button>
              ))}
            </div>
          ) : (
            <p>Historical revision. Select the latest copy to edit or export.</p>
          )}
        </div>
      )}
      {!revision && songs.length > 0 && <p>Select a song to inspect its revisions, record MIDI or use it in Studio.</p>}
      <div className="list">
        {songs.map((s) => (
          <button key={s.songId} className="row" onClick={() => choose(s.songId, s.latest)}>
            <Music2 />
            <span>{s.songId}</span>
            <small>Revision {s.latest}</small>
            <ChevronRight />
          </button>
        ))}
        {!songs.length && <p>Your first song and each saved revision will appear here.</p>}
      </div>
    </section>
  );
}

function beat() {
  const notes = [];
  for (let i = 0; i < 64; i++) {
    notes.push({ tick: i * 240, duration: 65, pitch: 42, velocity: i % 2 ? 56 : 80 });
    if (i % 2 === 0 || i % 16 === 13)
      notes.push({ tick: i * 240, duration: 95, pitch: i % 4 === 2 ? 38 : 36, velocity: 105 });
  }
  return [{ id: "drums", name: "Drums", kind: "midi", channel: 9, instrument: { drums: true, gmProgram: 0 }, notes }];
}
export function SongEditor({ base, done }: { base?: Revision; done: (a: Action) => void }) {
  const [name, setName] = useState(base?.song.title ?? ""),
    [bpm, setBpm] = useState(base?.song.tempos[0]?.bpm ?? 96);
  const [empty, setEmpty] = useState(false),
    [error, setError] = useState(""),
    [saving, save] = useState(false);
  const id =
    base?.song.id ??
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 63)
      .replace(/^-|-$/g, "");
  async function submit() {
    save(true);
    setError("");
    try {
      const original = base?.song;
      const song = original
        ? { ...original, title: name.trim(), tempos: original.tempos.map((t, i) => (i ? t : { ...t, bpm })) }
        : {
            schema: "snoop.song/1",
            id,
            title: name.trim(),
            tempos: [{ tick: 0, bpm }],
            ppq: 480,
            meters: [{ tick: 0, numerator: 4, denominator: 4 }],
            lengthTicks: 15360,
            parts: empty ? [] : beat(),
          };
      const { planId } = result<{ planId: string }>(
        await call("snoop_plan", { song, baseRevision: base?.revision ?? null }),
      );
      done(await call("snoop_apply_to_copy", { planId }));
    } catch (e) {
      setError(explain(e));
    } finally {
      save(false);
    }
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label>
        Song title
        <input
          autoFocus
          required
          maxLength={120}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Untitled beat"
        />
      </label>
      <small>{id ? "Song ID · " + id : "Use letters or digits in your song title."}</small>
      <label>
        Starting tempo (BPM)
        <input
          type="number"
          min="20"
          max="300"
          value={bpm || ""}
          required
          onChange={(e) => setBpm(Number(e.target.value))}
        />
      </label>
      {!base && (
        <label>
          Arrangement
          <select value={empty ? "empty" : "beat"} onChange={(e) => setEmpty(e.target.value === "empty")}>
            <option value="beat">8-bar drum groove</option>
            <option value="empty">8 empty bars</option>
          </select>
        </label>
      )}
      <p>
        {base ? "Snoop keeps the previous revision intact." : "Save your first revision locally. No model is required."}
      </p>
      <ErrorLine message={error} />
      <button className="primary" disabled={saving || !id}>
        {base ? "Save new revision" : "Create song"}
      </button>
    </form>
  );
}

export function Capture({ revision, send }: { revision?: Revision; send: (s: string) => void }) {
  const [ports, setPorts] = useState<string[]>([]),
    [port, select] = useState(""),
    [seconds, duration] = useState(16),
    [error, setError] = useState("");
  async function load() {
    try {
      select("");
      const { musicalInputs } = await read<{ musicalInputs: string[] }>("akai_midi_ports");
      setPorts(musicalInputs);
      setError("");
    } catch (e) {
      setError(explain(e));
    }
  }
  useEffect(() => {
    void load();
  }, []);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (revision) send("/capture " + JSON.stringify({ ...reference(revision), port, durationSeconds: seconds }));
      }}
    >
      <p>Capture a take into a new revision of {revision?.song.title}. Snoop keeps both raw and quantized MIDI.</p>
      <label>
        Input port
        <select required value={port} onChange={(e) => select(e.target.value)}>
          <option value="">{ports.length ? "Choose a MIDI input" : "No inputs detected"}</option>
          {ports.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
      </label>
      <label>
        Duration (seconds)
        <input
          type="number"
          min={1}
          max={180}
          required
          value={seconds}
          onChange={(e) => duration(Number(e.target.value))}
        />
      </label>
      <ErrorLine message={error} />
      <div className="actions">
        <button type="button" onClick={() => void load()}>
          <Plug />
          Refresh inputs
        </button>
        <button className="primary" disabled={!port || !revision}>
          Prepare capture
        </button>
      </div>
    </form>
  );
}
