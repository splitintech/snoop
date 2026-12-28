import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AudioLines, Square, X } from "lucide-react";
import type { Host } from "@snoop/host";
import { request, explain, type Args } from "./api";
import { ProductionReview, RecoveryReview } from "./ProductionReview";
import "./unified.css";

type View = Awaited<ReturnType<NonNullable<Host["dispatcher"]["studio"]>["view"]>>;
type Options = View["settings"];
type App = Options["selected"][number];
type Mode = "New" | "Resume" | "Open" | "Session";
type Send = (action: string, params?: Args) => void;
const labels = { garageband: "GarageBand", lmms: "LMMS", mpc: "MPC 3 Beats" };
const peers = Object.keys(labels) as App[];
const display = (v: unknown) => (Array.isArray(v) ? v.length + " notes" : String(v));
const tonics = "C C# Db D D# Eb E F F# Gb G G# Ab A A# Bb B".split(" ");
function Form({ v, mode, send }: { v: View; mode: Mode; send: Send }) {
  const [settings, set] = useState(v.settings),
    [title, name] = useState(""),
    [song, pick] = useState(""), [copyFrom,selectCopy]=useState(0);
  const patch = (diff: Partial<Options>) => set({ ...settings, ...diff });
  const row = v.songs?.find((x) => x.id === song);
  return (
    <>
      {v.canRecover && <button onClick={() => send("recover")}>Review unfinished setup</button>}
      {mode === "Resume" ? (
        <>
          <p>Reconnect the last production. Open the saved projects in each app. Recording and playback stay off.</p>
          <button className="primary" disabled={!v.last} onClick={() => send("resume")}>
            {v.songs?.find((x) => x.id === v.last)?.title ?? "No recent production"}
          </button>
        </>
      ) : (
        <>
          {mode === "Open" ? (
            <label>
              Saved production
              <select
                value={song}
                onChange={(e) => {
                  const id = e.target.value;
                  pick(id);
                  selectCopy(0);
                  patch({ selected: (v.songs?.find((x) => x.id === id)?.peers ?? []) as App[] });
                }}
              >
                <option value="">Choose a song</option>
                {v.songs?.map((x) => (
                  <option key={x.id} value={x.id} disabled={!x.available}>
                    {x.title} · r{x.revision}
                    {x.available ? "" : " · unavailable"}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              Song title
              <input value={title} onChange={(e) => name(e.target.value)} placeholder={v.preview} maxLength={80} />
            </label>
          )}
          {mode==="Open" && row && row.revisions?.length>1 && <label>Song revision
            <select value={copyFrom} onChange={e=>selectCopy(Number(e.target.value))}>
              <option value={0}>Latest · r{row.revision}</option>
              {row.revisions.filter(n=>n<row.revision).map(n=><option key={n} value={n}>Copy r{n} into a new revision</option>)}
            </select>
            {copyFrom>0 && <small role="status">A new unlinked revision will be saved. Review each project before reconnecting. Earlier revisions stay available.</small>}
          </label>}
          <div className="unifiedLine">
            {peers.map((p) => (
              <label key={p}>
                <input
                  type="checkbox"
                  checked={settings.selected.includes(p)}
                  onChange={(e) =>
                    patch({
                      selected: e.target.checked ? [...settings.selected, p] : settings.selected.filter((x) => x !== p),
                    })
                  }
                />
                {labels[p]}
              </label>
            ))}
          </div>
          <p>
            {!settings.selected.length
              ? "Snoop only. No external application will open."
              : mode === "Open"
                ? "Open the saved projects yourself. Snoop will check their identities."
                : "Launch selected apps once and wait for all of them. New files require review, except during automatic startup."}
          </p>
          {mode === "Open" ? (
            <button
              className="primary"
              disabled={!row}
              onClick={() => send("open", { song, selected: settings.selected, revision: row?.revision,...(copyFrom?{copyFrom}:{}) })}
            >
              {copyFrom?"Copy revision and check projects":"Check open projects"}
            </button>
          ) : (
            <>
              <div className="unifiedGrid">
                <label>
                  Tempo · BPM
                  <input
                    type="number"
                    min={30}
                    max={240}
                    value={settings.bpm}
                    onChange={(e) => patch({ bpm: Number(e.target.value) })}
                  />
                </label>
                <label>
                  Meter
                  <select value={settings.meter} onChange={(e) => patch({ meter: e.target.value as Options["meter"] })}>
                    {["4/4", "3/4", "6/8"].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Key
                  <select
                    value={settings.key.tonic}
                    onChange={(e) =>
                      patch({ key: { ...settings.key, tonic: e.target.value as Options["key"]["tonic"] } })
                    }
                  >
                    {tonics.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Scale
                  <select
                    value={settings.key.mode}
                    onChange={(e) => patch({ key: { ...settings.key, mode: e.target.value as "major" | "minor" } })}
                  >
                    <option>major</option>
                    <option>minor</option>
                  </select>
                </label>
                <label>
                  Bars
                  <input
                    type="number"
                    min={1}
                    max={256}
                    value={settings.bars}
                    onChange={(e) => patch({ bars: Number(e.target.value) })}
                  />
                </label>
                <label>
                  Starting tracks
                  <select
                    value={settings.layout}
                    onChange={(e) => patch({ layout: e.target.value as Options["layout"] })}
                  >
                    <option value="blank">Blank</option>
                    <option value="keys">Keys</option>
                    <option value="beat">Drums</option>
                  </select>
                </label>
              </div>
              {settings.selected.includes("garageband") && settings.layout !== "blank" &&
                <p>GarageBand starter instrument · {settings.layout === "keys" ? "Steinway Grand Piano" : "SoCal drum kit"}</p>}
              <details>
                <summary>Startup preferences</summary>
                <label>
                  Automatic title prefix
                  <input value={settings.pattern} onChange={(e) => patch({ pattern: e.target.value })} />
                </label>
                <p>
                  {settings.pattern} {v.preview.slice(v.settings.pattern.length + 1)}
                </p>
                <label>
                  <input
                    type="checkbox"
                    checked={settings.automatic}
                    onChange={(e) => patch({ automatic: e.target.checked })}
                  />
                  Automatically create a new production at startup
                </label>
                <p>
                  Uses these defaults and creates new files in every selected app. Never starts playback, a model or
                  recording.
                </p>
                <p role="status">Next project · {settings.pattern} {v.preview.slice(-14)} · {settings.selected.map(p=>labels[p]).join(", ")||"Snoop only"}</p>
                <button onClick={() => send("settings", { settings })}>Save startup preferences</button>
              </details>
              <button
                className="primary"
                onClick={() => send("new", { settings, ...(title.trim() ? { title: title.trim() } : {}) })}
              >
                {settings.selected.length ? "Launch and check apps" : "Prepare new song"}
              </button>
            </>
          )}
        </>
      )}
    </>
  );
}
function Mapping({ v, send }: { v: View; send: Send }) {
  const [rows, update] = useState(v.links),
    [replace, confirm] = useState(false);
  return (
    <>
      <h3>Track assignments</h3>
      <p>Check each suggested track and its playback app. Unassigned parts stay in Snoop.</p>
      {v.parts?.map((part) => {
        const row = rows.find((r) => r.part === part.id);
        const change = (tracks: NonNullable<typeof row>["tracks"], dest?: App) => {
          const player = dest ?? peers.find((p) => tracks[p]);
          update([...rows.filter((x) => x.part !== part.id), ...(player ? [{ part: part.id, player, tracks }] : [])]);
        };
        return (
          <section key={part.id}>
            <strong>{part.name}</strong>
            <div className="unifiedGrid">
              {v.apps.map(({ peer, document }) => (
                <label key={peer}>
                  {labels[peer]}
                  {v.matches?.filter(m=>m.part===part.id&&m.peer===peer).map(m=><small key={m.track.id}>{m.eligible?"Suggested":"Check manually"} · {m.track.name} · {m.reason||"No strong match"}</small>)}
                  <select
                    value={row?.tracks[peer]?.id ?? ""}
                    onChange={(e) => {
                      const tracks = { ...row?.tracks },
                        track = document?.tracks.find((t) => t.id === e.target.value);
                      if (track) tracks[peer] = track;
                      else delete tracks[peer];
                      change(tracks);
                    }}
                  >
                    <option value="">Unassigned</option>
                    {document?.tracks.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} · {t.id}
                        {t.clip ? " · clip " + t.clip : ""}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              {row && (
                <label>
                  Playback app
                  <select value={row.player} onChange={(e) => change(row.tracks, e.target.value as App)}>
                    {peers
                      .filter((p) => row.tracks[p])
                      .map((p) => (
                        <option key={p} value={p}>
                          {labels[p]}
                        </option>
                      ))}
                  </select>
                </label>
              )}
            </div>
          </section>
        );
      })}
      <label>
        <input type="checkbox" checked={replace} onChange={(e) => confirm(e.target.checked)} />I reviewed changed
        documents, participants or legacy links
      </label>
      <button className="primary" onClick={() => send("attach", { links: rows, replace })}>
        Confirm projects and tracks
      </button>
    </>
  );
}
type Note = { pitch: number; tick: number; duration: number; velocity: number };
function NoteEditor({ name, notes, send }: { name: string; notes: Note[]; send: Send }) {
  const [draft, set] = useState(notes),
    [index, select] = useState(0);
  const current = draft[index];
  return (
    <details>
      <summary>
        Edit {name.split("/")[0]} · {draft.length} notes
      </summary>
      <p>Position and duration use song ticks. Save in Snoop and review each native update.</p>
      {!!draft.length && (
        <label>
          Note
          <select value={index} onChange={(e) => select(Number(e.target.value))}>
            {draft.map((n, i) => (
              <option value={i} key={i}>
                Pitch {n.pitch} · tick {n.tick}
              </option>
            ))}
          </select>
        </label>
      )}
      {current && (
        <div className="unifiedGrid">
          {(["pitch", "tick", "duration", "velocity"] as const).map((k) => (
            <label key={k}>
              {k}
              <input
                type="number"
                value={current[k]}
                min={k === "duration" || k === "velocity" ? 1 : 0}
                max={k === "pitch" || k === "velocity" ? 127 : undefined}
                onChange={(e) => set(draft.map((n, i) => (i === index ? { ...n, [k]: Number(e.target.value) } : n)))}
              />
            </label>
          ))}
        </div>
      )}
      <button
        onClick={() => {
          select(draft.length);
          set([...draft, { pitch: 60, tick: 0, duration: 120, velocity: 90 }]);
        }}
      >
        Add note
      </button>
      {current && (
        <button
          onClick={() => {
            set(draft.filter((_, i) => i !== index));
            select(0);
          }}
        >
          Remove note
        </button>
      )}
      <button
        onClick={() =>
          send("edit", { field: name, value: [...draft].sort((a, b) => a.tick - b.tick || a.pitch - b.pitch) })
        }
      >
        Save notes in Snoop
      </button>
    </details>
  );
}
function Controls({ v, send, transfers }: { v: View; send: Send; transfers: () => void }) {
  const [part, select] = useState(v.links[0]?.part ?? ""),
    [locked, lock] = useState(""),
    [source, port] = useState(""),
    [isolated, consent] = useState(false),
    [channel, ch] = useState("all"),
    [startTick, setStartTick] = useState(0),
    [preRollMs, setPreRollMs] = useState(0),
    [control, setControl] = useState(""),
    [nativeOff, confirmNativeOff] = useState(false);
  const [bar, seek] = useState(1),
    [offset, start] = useState(0),
    [repeat, loop] = useState(false),
    [tempo, bpm] = useState(Number(v.values?.tempo)),
    [rev, revision] = useState(v.revision ?? 1);
  const [field, fieldName] = useState("tempo"),
    [origin, alternative] = useState("current");
  const input = v.ports.find((x) => String(x.id) === source);
  const mixer = Object.keys(v.values ?? {}).filter((k) => /\/(pan|volume)$/.test(k));
  return (
    <>
      <ProductionReview v={v} send={send} />
      <h3>Changes for review · {v.changes.length}</h3>
      {v.changes.map((c) => (
        <section key={c.field}>
          <strong>
            {c.field} {c.conflict ? "· conflict" : ""}
          </strong>
          <p>
            Base {display(c.prior)} · Snoop {display(c.current)} ·{" "}
            {Object.entries(c.edits)
              .map(([p, n]) => p + " " + display(n))
              .join(" · ")}
          </p>
          <details>
            <summary>Compare exact values</summary>
            <pre>{JSON.stringify(c, null, 2)}</pre>
          </details>
          <button onClick={() => send("resolve", { fields: [c.field] })}>
            Save alternatives and apply {display(c.winner)}
          </button>
        </section>
      ))}
      <div className="unifiedLine">
        <label>
          Song tempo
          <input type="number" min={20} max={999} value={tempo} onChange={(e) => bpm(Number(e.target.value))} />
        </label>
        <button onClick={() => send("edit", { field: "tempo", value: tempo })}>Save tempo in Snoop</button>
        {v.handoffs?.map((h) => <p key={h.peer + h.field} role="status">
          {labels[h.peer]} · {h.field} · {h.reason === "quantization" ? "Review timing or velocity conversion" : "Live edit unavailable"}. A transfer requires review.
        </p>)}
        <button onClick={transfers}>Review file transfers</button>
      </div>
      {Object.entries(v.values ?? {}).map(
        ([name, notes]) =>
          Array.isArray(notes) && <NoteEditor key={name + "-" + v.revision} name={name} notes={notes} send={send} />,
      )}
      <details>
        <summary>Automatic mixer updates · {v.rule?.left ?? 0} remaining</summary>
        <p>
          Only these mapped fields while stopped, up to 10 non-conflicting changes in 24 hours. Each creates a revision.
        </p>
        {mixer.map((x) => (
          <button key={x} onClick={() => send("rule", { fields: [x], limit: 10 })}>
            Allow {x}
          </button>
        ))}
        <button onClick={() => send("rule", { fields: [], limit: 1 })}>Disable rule</button>
      </details>
      <h3>Playback and monitoring</h3>
      <label>
        <input type="checkbox" checked={isolated} onChange={(e) => consent(e.target.checked)} />I isolated each part to
        one player and disabled duplicate input monitoring
      </label>
      <details>
        <summary>Sample-aligned playback · 48 kHz</summary>
        <p>Verified audio and dry MIDI preview voices. Keep native outputs silent. {v.playback}</p>
        <label>
          Start frame
          <input type="number" min={0} value={offset} onChange={(e) => start(Number(e.target.value))} />
        </label>
        <label>
          <input type="checkbox" checked={repeat} onChange={(e) => loop(e.target.checked)} />
          Loop from this frame
        </label>
        <button
          disabled={!isolated || !v.parts?.length}
          onClick={() =>
            send("listen", { parts: v.parts?.map((p) => p.id), voices: true, start: offset, loop: repeat, isolated })
          }
        >
          Play in Snoop
        </button>
      </details>
      {!!v.apps.length && (
        <>
          <details>
            <summary>Native transport · timing varies</summary>
            <p>Keep one audible copy of each assigned part. {v.drift ? "Sustained drift. Stop and re-cue." : ""}</p>
            {v.clock?.map((x) => (
              <p key={x.peer}>
                {labels[x.peer]} vs {labels[v.apps[0]!.peer]} ·{" "}
                {x.available ? Math.floor(x.min) + " to " + Math.ceil(x.max) + " ms" : "unknown"}
              </p>
            ))}
            <label>
              Start bar
              <input type="number" min={1} value={bar} onChange={(e) => seek(Number(e.target.value))} />
            </label>
            <button disabled={!isolated} onClick={() => send("transport", { command: "seek", bar, isolated })}>
              Cue all
            </button>
            <button disabled={!isolated} onClick={() => send("transport", { command: "play", bar, isolated })}>
              Play in apps
            </button>
          </details>
          <details>
            <summary>MPK mini IV · {v.destination ?? "off"}</summary>
            <p>
              Enable only the selected Snoop input in the destination app. USB and five-pin DIN are separate. DIN
              remains unverified.
            </p>
            {v.ports.length > 0 && <details><summary>MPK endpoints</summary>
              <ul>{v.ports.map((port) => <li key={port.direction + port.id}>{port.name} · {port.direction} · {port.role} · device {port.deviceId}</li>)}</ul>
            </details>}
            <button onClick={() => send("devices")}>Check USB ports</button>
            <div className="unifiedGrid">
              <label>
                MPK input
                <select
                  value={source}
                  onChange={(e) => {
                    port(e.target.value);
                    setControl("");
                    confirmNativeOff(false);
                  }}
                >
                  <option value="">Choose a device</option>
                  {v.ports
                    .filter((x) => x.direction === "input" && x.role === "music")
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name} · {x.deviceId}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Channel
                <select value={channel} onChange={(e) => ch(e.target.value)}>
                  <option value="all">All channels</option>
                  {Array.from({ length: 16 }, (_, i) => (
                    <option key={i} value={i}>
                      {i + 1}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Track
                <select value={part} onChange={(e) => select(e.target.value)}>
                  {v.links.map((x) => (
                    <option key={x.part}>{x.part}</option>
                  ))}
                </select>
              </label>
              <label>
                Destination
                <select value={locked} onChange={(e) => lock(e.target.value)}>
                  <option value="">Follow track</option>
                  {peers.map((p) => (
                    <option key={p} value={p}>
                      {labels[p]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Transport
                <select value={control} onChange={(e) => { setControl(e.target.value); confirmNativeOff(false); }}>
                  <option value="">Native controls</option>
                  {v.ports
                    .filter((x) => x.direction === "input" && x.deviceId === input?.deviceId && x.role === "control")
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        Snoop · {x.name}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            {control && <label><input type="checkbox" checked={nativeOff} onChange={(e) => confirmNativeOff(e.target.checked)} />
              I disabled native transport assignments. Record adds a marker to an armed take.</label>}
            <button
              disabled={!part || !input || !isolated || (!!control && !nativeOff)}
              onClick={() =>
                send("route", {
                  route: {
                    part,
                    source: input?.id,
                    device: input?.deviceId,
                    channels: channel === "all" ? Array.from({ length: 16 }, (_, i) => i) : [Number(channel)],
                    isolated,
                    ...(locked ? { lock: locked } : {}),
                    ...(control ? { control: Number(control), nativeOff: true } : {}),
                  },
                })
              }
            >
              Apply route
            </button>
            {v.route && (
              <>
                <p>
                  {v.route.part} · {v.route.lock ? "Locked to " + v.route.lock : "Following track"} · input{" "}
                  {v.route.source}
                </p>
                <button onClick={() => send("release")}>Release MIDI route</button>
                {!v.capture.armed && <>
                  <label>Arrangement start (ticks)<input type="number" min={0} value={startTick} onChange={(e) => setStartTick(Number(e.target.value))} /></label>
                  <label>Pre-roll kept in original (ms)<input type="number" min={0} max={30000} value={preRollMs} onChange={(e) => setPreRollMs(Number(e.target.value))} /></label>
                  <button onClick={() => send("arm", { startTick, preRollMs })}>Arm local MIDI capture</button>
                </>}
              </>
            )}
            <p>{v.routeError || "Events " + v.events + " · interruptions " + v.interruptions}</p>
          </details>
        </>
      )}
      {(v.capture.armed || v.capture.error) && (
        <div role="status">
          {v.capture.error ?? "MIDI armed · " + v.capture.count + " events"}{" "}
          <button onClick={() => send("stopTransport")}>Stop transport only</button>
          <button onClick={() => send("markTake")}>Mark take</button>
          <button onClick={() => send("finishTake")}>Disarm and save original</button>
        </div>
      )}
      <details>
        <summary>Links and recovery</summary>
        <button onClick={() => send("take")}>Verify recent MIDI take</button>
        {v.take && (
          <p>
            Revision {v.take.revision} · {v.take.count} events · {v.take.closed ? "Closed" : "Recoverable prefix"}
          </p>
        )}
        <pre>{JSON.stringify(v.links, null, 2)}</pre>
        <button
          onClick={() =>
            void navigator.clipboard
              .writeText(JSON.stringify({ song: v.run?.id, revision: v.revision, mapping: v.links }, null, 2))
              .catch(() => {})
          }
        >
          Copy track assignments
        </button>
        <label>
          Revision
          <input
            type="number"
            min={1}
            max={v.revision}
            value={rev}
            onChange={(e) => revision(Number(e.target.value))}
          />
        </label>
        <label>
          Saved field
          <input value={field} onChange={(e) => fieldName(e.target.value)} />
        </label>
        <label>
          Alternative
          <select value={origin} onChange={(e) => alternative(e.target.value)}>
            {["prior", "current", ...peers].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <button onClick={() => send("alternative", { revision: rev, field, source: origin })}>
          Restore alternative in a new revision
        </button>
        <button onClick={() => send("restore", { revision: rev })}>Copy revision without links</button>
        {v.apps.map((p) => (
          <button key={p.peer} onClick={() => send("disconnect", { peer: p.peer })}>
            Disconnect {labels[p.peer]}
          </button>
        ))}
        <button onClick={() => send("disconnect")}>Save disconnected revision</button>
      </details>
    </>
  );
}
export function UnifiedStudio({
  profile,
  mode,
  show,
  selected,
  transfers,
}: {
  profile?: string;
  mode?: Mode;
  show: (m?: Mode) => void;
  selected: (song: string, n: number) => void;
  transfers: () => void;
}) {
  const [v, set] = useState<View>(),
    [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [count, remaining] = useState(8);
  const modal = useRef<HTMLDialogElement>(null),
    last = useRef(""),
    seq = useRef(0);
  const load = async (body?: Args) => {
    const id = ++seq.current;
    if (body) {
      wait(true);
      fail("");
    }
    try {
      const s = await request<View>("studio", body);
      if (seq.current !== id) return;
      if (!s?.settings || !Array.isArray(s.apps)) throw Error("Production controls require the updated Snoop host.");
      set(s);
      if (s.auto || (s.stage === "Recovering" && last.current !== "Recovering")) show("Session");
      if (s.stage === "Ready" && s.run && s.revision && last.current !== s.run.id + s.revision) {
        last.current = s.run.id + s.revision;
        selected(s.run.id, s.revision);
      } else if (s.stage !== "Ready") last.current = s.stage;
    } catch (e) {
      if (seq.current !== id) return;
      fail(explain(e));
      if (body) void load();
    } finally {
      if (body) wait(false);
    }
  };
  const send: Send = (action, args = {}) => {
    void load({
      action,
      ...([
        "arm",
        "sound",
        "soundSearch",
        "workflow",
        "publishTake",
        "scanReturns",
        "collectReturns",
        "attach",
        "create",
        "listen",
        "transport",
        "resolve",
        "edit",
        "alternative",
        "restore",
        "rule",
        "route",
        "disconnect",
      ].includes(action)
        ? { review: v?.review }
        : {}),
      ...args,
    });
  };
  useEffect(() => {
    if (!busy) void load();
  }, [mode]);
  useEffect(() => {
    if (busy || !v?.run) return;
    const timer = setInterval(() => void load(), 1400);
    return () => clearInterval(timer);
  }, [busy, v?.run?.request]);
  useEffect(() => {
    if (!v?.auto || busy) return;
    const timer = setTimeout(() => {
      if (count > 1) remaining(count - 1);
      else send("auto");
    }, 1000);
    return () => clearTimeout(timer);
  }, [count, v?.auto, busy]);
  useEffect(() => {
    const dialog = modal.current!;
    if (mode && !dialog.open) dialog.showModal();
    if (!mode && dialog.open) dialog.close();
  }, [mode]);
  const dismiss = () => {
    if (v?.auto) send("skip");
    show(undefined);
  };
  const armed = v?.capture?.armed && (
    <span role="status" className="armedBadge">
      ● MIDI · {v.capture.source} → {v.capture.part} · {Math.floor(v.capture.elapsed / 1000)}s · Take {v.capture.takes}{" "}
      · {v.capture.remaining} events left
    </span>
  );
  const stop = (
    <button className="studioStop" onClick={() => send("stop")}>
      <Square /> Stop
    </button>
  );
  return (
    <>
      <button className="studioLaunch" title={v?.run?.title ?? "Unified production"} onClick={() => show("Session")}>
        <AudioLines />
        {v?.run ? v.stage : "Production"}
      </button>
      {!mode && armed}
      {(v?.run || busy) && stop}
      {createPortal(
        <dialog
          ref={modal}
          className="unified"
          aria-labelledby="productionTitle"
          onCancel={(e) => {
            e.preventDefault();
            dismiss();
          }}
        >
          <div className="unifiedTop">
            <div>
              <small>SNOOP STUDIO · {profile ?? "Model optional"}</small>
              {armed}
              <h2 id="productionTitle">{v?.run?.title ?? "Your production"}</h2>
            </div>
            {(v?.run || busy) && stop}
            <button aria-label="Hide production controls" onClick={dismiss}>
              <X />
            </button>
          </div>
          <div className="unifiedBody">
            {error && <p role="alert">{error}</p>}
            <div role="status">
              {busy
                ? "Checking…"
                : v?.reason ||
                  (v?.run &&
                    [v.stage, v.capture.armed ? "MIDI armed" : "", v.revision && "Revision " + v.revision, v.playback]
                      .filter(Boolean)
                      .join(" · "))}
            </div>
            {v && <RecoveryReview v={v} send={send} />}
            {v?.run && v.stage !== "Ready" && (
              <label>
                <input
                  type="checkbox"
                  checked={v.pendingArm ?? false}
                  onChange={(e) => send("pendingArm", { pending: e.target.checked })}
                />
                Request MIDI arm when ready · confirmation required
              </label>
            )}
            {v?.pendingArm && (
              <p role="status">Arm pending. Confirm your MIDI route and arm capture after all apps are ready.</p>
            )}
            {v?.auto && (
              <div>
                <p>
                  Creating {v.preview} in {count} seconds ·{" "}
                  {v.settings.selected.map((p) => labels[p]).join(", ") || "Snoop only"}
                </p>
                <button onClick={() => send("skip")}>Skip once</button>
              </div>
            )}
            {v && mode && (
              <fieldset disabled={busy || v.busy || v.auto}>
                {!v.run ? (
                  <>
                    <div className="productionActions">
                      {(["New", "Resume", "Open"] as const).map((k) => (
                        <button
                          key={k}
                          aria-pressed={k === (mode === "Session" ? "New" : mode)}
                          onClick={() => show(k)}
                        >
                          {k}
                        </button>
                      ))}
                    </div>
                    <Form v={v} send={send} mode={mode ?? "New"} />
                  </>
                ) : (
                  <>
                    {!v.run.selected.length && <p>Snoop only · no connected applications</p>}
                    {v.expected?.map((x) => (
                      <p key={x.peer}>
                        Expected in {x.peer} · {x.name}
                      </p>
                    ))}
                    {v.apps.map((a) => (
                      <details key={a.peer}>
                        <summary>
                          {labels[a.peer]} · {a.status} · {a.document?.name ?? a.detail}
                        </summary>
                        <p>
                          {a.detail} · {a.version ?? "Version unknown"} · {a.linked ? "Linked" : "Unlinked"} ·{" "}
                          {a.playing === undefined ? "Transport unknown" : a.playing ? "Playing" : "Stopped"} · Input{" "}
                          {a.input ?? "unverified"} ·{" "}
                          {a.clock ? "Clock uncertainty " + Math.ceil(a.clock.width) + " ms" : "Clock unknown"}
                        </p>
                        {a.document && (
                          <p>
                            Identity {a.document.identity.slice(0, 12)} · {a.document.tracks.length} tracks
                          </p>
                        )}
                        <p>{a.edition} · {a.access} · {a.monitor}</p>
                        {a.location && <p>{a.location}</p>}
                        {a.relocation && <p role="status">{a.relocation}</p>}
                        {a.fields.map((f) => (
                          <div key={f.field} className="unifiedField">
                            <span>{f.field}</span>
                            <span>
                              {f.write ? "Read and write with verification" : f.observe ? "Read only" : "Unqualified"} · {f.state} · {f.source}
                              <small>{f.requires} · {f.evidence}</small>
                            </span>
                          </div>
                        ))}
                      </details>
                    ))}
                    {v.warnings.map((w) => (
                      <p key={w}>{w}</p>
                    ))}
                    {v.stage === "Review creation" && (
                      <>
                        <p>
                          Create a new song at {v.run.settings.bpm} BPM · {v.run.settings.meter} · {v.run.settings.bars}{" "}
                          bars · {v.run.settings.layout}. Complete any native prompts yourself. Saved files remain if
                          setup stops.
                        </p>
                        {v.run.outputs.map((x) => (
                          <p key={x}>{x}</p>
                        ))}
                        <button className="primary" onClick={() => send("create")}>
                          Create production
                        </button>
                      </>
                    )}
                    {v.stage === "Review links" && <Mapping key={v.review} v={v} send={send} />}
                    {v.stage === "Ready" && <Controls v={v} send={send} transfers={transfers} />}
                    {["Recovering", "Waiting for apps"].includes(v.stage) && (
                      <button onClick={() => send("retry")}>Retry checks</button>
                    )}
                  </>
                )}
              </fieldset>
            )}
            {(v?.run || busy) && (
              <button onClick={() => send("cancel")}>
                {v?.stage === "Ready" ? "End session and keep projects" : "Cancel and keep progress"}
              </button>
            )}
          </div>
        </dialog>,
        document.body,
      )}
    </>
  );
}
