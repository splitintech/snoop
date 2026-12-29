import { useState } from "react";
import type { Host } from "@snoop/host";
import type { Args } from "./api";
type View = Awaited<ReturnType<NonNullable<Host["dispatcher"]["studio"]>["view"]>>;
type Props = { v: View; send: (action: string, args?: Args) => void };
function Sounds({ v, send }: Props) {
  const [selections, setSelections] = useState<Record<string, { preset: string; kind: string }>>({});
  return (
    <details>
      <summary>Instruments & prints</summary>
      <p>
        Choose one software instrument at a time. Select the linked track and keep the Library open. A sound mentioned
        in chat still needs review.
      </p>
      {v.instruments.map((p) => {
        const r = p.record;
        const key=JSON.stringify([v.run?.id,v.review,p.id,v.catalogue?.query]);
        const selected = selections[key];
        const catalogue = v.catalogue?.part === p.id ? v.catalogue : undefined;
        const act = (operation: string, data: Args = {}) =>
          send("sound", { sound: { operation, part: p.id, confirm: true, ...data } });
        return (
          <section key={key}>
            <strong>{p.name}</strong>
            <p>
              Edit in {p.edit.join(", ") || "Snoop"} · Plays through {p.player ?? "Snoop"}
            </p>
            <p>
              Original sound · {p.original}
              <br />
              Current print ·{" "}
              {p.stale
                ? "Collect again"
                : (r?.printed?.slice(0, 12) ??
                  v.returns?.rows.find((x) => x.part === p.id)?.hash.slice(0, 12) ??
                  "None")}
            </p>
            {p.kind === "midi" && p.edit.length > 0 && (
              <>
                {p.edit.includes("garageband") && <form className="unifiedLine" onSubmit={(event) => {
                  event.preventDefault();
                  send("soundSearch", { part: p.id, query: String(new FormData(event.currentTarget).get("query")) });
                }}>
                  <label>Search installed GarageBand patches and Audio Units <input name="query" required maxLength={100} /></label>
                  <button>Find sounds</button>
                  {catalogue && <>
                    <label>Installed matches
                      <select value="" onChange={(event) => {
                        if (!event.target.value) return;
                        const patch = catalogue.candidates[Number(event.target.value)];
                        if (patch) setSelections((current) => ({ ...current, [key]: patch }));
                      }}>
                        <option value="">Choose a sound</option>
                        {catalogue.candidates.map((patch, index) => <option key={index} value={index}>{patch.preset} · {patch.kind==='unit'?'Audio Unit':'Library'}</option>)}
                      </select>
                    </label>
                    <span role="status">{catalogue.candidates.length} matches{catalogue.incomplete && " · Some sounds were unavailable, duplicated or outside the results limit"}</span>
                    {catalogue.candidates.some(x=>x.kind==='unit')&&<p>Check activation and select the Audio Unit preset in GarageBand.</p>}
                  </>}
                </form>}
                <form key={JSON.stringify(selected)}
                  className="unifiedLine"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    const pads = (key: string) =>
                      String(f.get(key))
                        .split(",")
                        .map((x) => x.trim());
                    act("prefer", {
                      candidate: {
                        app: f.get("app"),
                        kind: f.get("kind"),
                        preset: f.get("preset"),
                        ...(p.drums ? { pads: pads("pads") } : {}),
                      },
                      locked: f.has("lock"),
                      ...(p.drums ? { map: pads("map") } : {}),
                    });
                  }}
                >
                  <label>
                    Player
                    <select name="app" defaultValue={selected ? "garageband" : undefined}>
                      {p.edit.map((app) => (
                        <option key={app}>{app}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Sound type
                    <select name="kind" defaultValue={selected?.kind}>
                      <option value="library">GarageBand Library</option>
                      <option value="unit">Audio Unit</option>
                      <option value="native">Native preset</option>
                    </select>
                  </label>
                  <label>
                    Exact path or preset ID
                    <input required name="preset" placeholder="Category/Preset" defaultValue={selected?.preset} />
                  </label>
                  {p.drums && (
                    <>
                      <label>
                        Source pads
                        <input required name="map" placeholder="36 kick, 38 snare" />
                      </label>
                      <label>
                        Destination pads
                        <input required name="pads" />
                      </label>
                    </>
                  )}
                  <label>
                    <input type="checkbox" name="lock" />
                    Lock choice
                  </label>
                  <button disabled={r?.locked}>Propose sound</button>
                </form>
                {r && (
                  <>
                    <p>
                      {r.desired} · {r.result} · {r.verified ? "Library path verified" : "Selection unverified"}{" "}
                      {r.peak !== undefined && " · peak " + r.peak.toFixed(4)}
                    </p>
                    <div className="unifiedLine">
                      {r.locked && <button onClick={() => act("unlock")}>Unlock</button>}
                      {r.previous && !r.locked && (
                        <button onClick={() => act("restore")}>Review previous preset</button>
                      )}
                      {r.choice.app === "garageband" && r.choice.kind === "library" && (
                        <>
                          <button onClick={() => act("inspect")}>Check selection</button>
                          <button onClick={() => act("load")}>Load {r.choice.preset}</button>
                        </>
                      )}
                      <button onClick={() => act("manual")}>I verified the native panel</button>
                      {r.choice.app === "garageband" && r.result !== "found" && (
                        <>
                          <button onClick={() => act("audition")}>Play one quiet note</button>
                          <button onClick={() => act("measure")}>Allow app audio measurement and play</button>
                        </>
                      )}
                      {["manual", "selected", "sent", "audible"].includes(r.result) && (
                        <button onClick={() => act("accept")}>I heard and accept this sound</button>
                      )}
                    </div>
                  </>
                )}
              </>
            )}
          </section>
        );
      })}
    </details>
  );
}
function Plans({ v, send }: Props) {
  const { profile, active: p, history, rule } = v.workflow;
  const flow = (mode: string, data: Args = {}) => send("workflow", { flow: { mode, ...data } });
  const ids = v.parts?.filter((x) => x.kind === "midi").map((x) => x.id) ?? [];
  const [intent, set] = useState("");
  return (
    <details>
      <summary>Plan edits & review activity</summary>
      <p>
        {profile?.eligible
          ? (profile.local ? "Local" : "Cloud") + " · " + profile.model + " · " + profile.baseUrl
          : "Choose a current tool-capable profile in Model settings or use manual controls."}
      </p>
      <p>
        Only your typed request and the operation definitions go to this destination. Cloud usage may be billed. Timeout
        45 seconds. Part IDs · {ids.join(", ") || "No MIDI yet"}
      </p>
      <label>
        Requested changes
        <input
          maxLength={1500}
          value={intent}
          onChange={(e) => set(e.target.value)}
          placeholder="Set drums velocity to 80, then set tempo to 105"
        />
      </label>
      <button
        disabled={!intent.trim() || !profile?.eligible}
        onClick={() => flow("draft", { intent, profile: profile!.key, consent: true })}
      >
        Send request to {profile?.model ?? "selected profile"}
      </button>
      <details>
        <summary>Manual plan · no model</summary>
        <form
          className="unifiedLine"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            flow("draft", {
              intent: "Adjust a MIDI part and optionally change tempo",
              manual: {
                steps: [
                  {
                    id: "velocity",
                    op: "velocity",
                    part: f.get("part"),
                    value: Number(f.get("velocity")),
                    optional: false,
                    after: [],
                  },
                  ...(f.has("change")
                    ? [{ id: "tempo", op: "tempo", value: Number(f.get("bpm")), optional: true, after: ["velocity"] }]
                    : []),
                ],
              },
            });
          }}
        >
          <label>
            Part
            <select name="part">
              {ids.map((id) => (
                <option key={id}>{id}</option>
              ))}
            </select>
          </label>
          <label>
            Velocity
            <input name="velocity" type="number" required min={1} max={127} defaultValue={80} />
          </label>
          <label>
            <input type="checkbox" name="change" />
            Also change tempo
          </label>
          <label>
            BPM
            <input type="number" min={30} max={240} defaultValue={100} name="bpm" />
          </label>
          <button disabled={!ids.length}>Review manual plan</button>
        </form>
      </details>
      {p && (
        <section>
          <strong>{p.intent}</strong>
          <p role="status">
            {p.status} · Revision {p.revision} · {p.reason}
          </p>
          <p>
            Each edit saves a Snoop revision. Native transfers require separate review. Stops if the song, profile or
            destination changes.
          </p>
          <ol>
            {p.steps.map((s, i) => (
              <li key={s.id}>
                {s.op === "wait" ? "Open the project in" : s.op} {"part" in s && s.part}{" "}
                {"value" in s ? s.value : "app" in s ? s.app : s.job}
                {" · "}{(s.timeoutMs ?? v.workflow.limits.stepTimeoutMs) / 1000}s limit
                {s.after.length > 0 && <> · after {s.after.join(", ")}</>}
                {s.op === "musicStatus" && <> · {s.destination} · previously authorized limit {s.costLimitCents}¢</>}
                {p.receipts[i] && (
                  <details>
                    <summary>Verified revision {p.receipts[i].revision}</summary>
                    <p>{p.receipts[i].manifest}</p>
                    {p.receipts[i].readback && <p>Verified output {p.receipts[i].readback}</p>}
                  </details>
                )}
                {!p.index && p.status === "waiting for user" && s.optional && (
                  <button onClick={() => flow("remove", { approval: p.approval, id: s.id })}>Remove and review</button>
                )}
              </li>
            ))}
          </ol>
          {p.status === "unknown" && p.dispatch && <button onClick={() => flow("reconcile", { approval: p.approval })}>Verify interrupted edit</button>}
          {["blocked", "waiting for peer", "waiting for user", "waiting for job"].includes(p.status) && (
            <button
              onClick={() => flow(p.status === "waiting for peer" ? "continue" : "approve", { approval: p.approval })}
            >
              {p.status === "waiting for peer" ? "Project is ready" : "Approve remaining steps"}
            </button>
          )}
          {!["complete", "cancelled"].includes(p.status) && (
            <button onClick={() => send("abandon")}>Abandon pending plan</button>
          )}
        </section>
      )}
      {history.map((h) => (
        <details key={h.id}>
          <summary>
            {h.status} · {h.intent}
          </summary>
          {h.receipts.map((r) => (
            <p key={r.id}>
              {r.id} · revision {r.revision} · {r.manifest}
            </p>
          ))}
        </details>
      ))}
      <details>
        <summary>Saved velocity rule</summary>
        <p>
          Only a single velocity edit on the selected part can run automatically. Monitoring, external sends and
          mastering need separate decisions. Stop or end the session to revoke.
        </p>
        {rule ? (
          <>
            <p>
              {rule.name} · {rule.part} · {rule.min}–{rule.max} · {rule.uses} left · expires{" "}
              {new Date(rule.expires).toLocaleTimeString()} · last used{" "}
              {rule.last ? new Date(rule.last).toLocaleTimeString() : "never"}
            </p>
            <button onClick={() => flow("revoke")}>Revoke rule</button>
          </>
        ) : (
          <form
            className="unifiedLine"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              flow("rule", {
                rule: {
                  name: f.get("name"),
                  part: f.get("part"),
                  ...Object.fromEntries(["min", "max", "uses", "minutes"].map((k) => [k, Number(f.get(k))])),
                },
              });
            }}
          >
            <label>
              Name
              <input required name="name" maxLength={60} />
            </label>
            <label>
              Part
              <select name="part">
                {v.links
                  .filter((l) => ids.includes(l.part))
                  .map((l) => (
                    <option key={l.part}>{l.part}</option>
                  ))}
              </select>
            </label>
            {["min", "max", "uses", "minutes"].map((k, i) => (
              <label key={k}>
                {k}
                <input
                  required
                  name={k}
                  type="number"
                  min={1}
                  max={[127, 127, 20, 120][i]}
                  defaultValue={[64, 90, 2, 15][i]}
                />
              </label>
            ))}
            <button disabled={!v.links.length}>Authorize this rule</button>
          </form>
        )}
      </details>
    </details>
  );
}
function Returns({ v, send }: Props) {
  const data = v.folder;
  const parts = v.instruments.filter((p) => !v.returns?.rows.some((r) => r.print === p.id));
  const choices = data?.files.map((f) => (
    <option key={f.name} value={f.name}>
      {f.name} · {f.sha.slice(0, 8)}
    </option>
  ));
  return (
    <details>
      <summary>Collect native audio</summary>
      <p>
        Export dry stereo WAVs with the same start and full tails. Include one mix per app and a separate combined mix.
        Review mute, solo and effects in each app. Snoop leaves the native mixer alone.
      </p>
      <button onClick={() => send("scanReturns")}>Prepare folder & scan WAVs</button>
      {data && (
        <>
          <p>{data.dir}</p>
          {!!data.files.length && (
            <form
              key={data.inventory}
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const rows = parts.map((p) => {
                  const state = f.get("mode-" + p.id);
                  return {
                    part: p.id,
                    state,
                    ...(state === "include"
                      ? {
                          app: f.get("app-" + p.id),
                          file: f.get("file-" + p.id),
                          startFrames: Number(f.get("start-" + p.id)),
                          latency: Number(f.get("latency-" + p.id)),
                        }
                      : {}),
                  };
                });
                const references = Object.fromEntries(
                  v.apps.filter((x) => f.get("ref-" + x.peer)).map((x) => [x.peer, f.get("ref-" + x.peer)]),
                );
                send("collectReturns", {
                  selection: { inventory: data.inventory, rows, mix: f.get("mix"), references, confirm: true },
                });
              }}
            >
              <label>
                Combined mix
                <select required name="mix">
                  <option value="">Choose WAV</option>
                  {choices}
                </select>
              </label>
              {v.apps.map((x) => (
                <label key={x.peer}>
                  {x.peer} mix
                  <select name={"ref-" + x.peer}>
                    <option value="">No contribution</option>
                    {choices}
                  </select>
                </label>
              ))}
              {parts.map((p) => (
                <section key={p.id}>
                  <strong>{p.name}</strong>
                  <div className="unifiedLine">
                    <label>
                      Use
                      <select name={"mode-" + p.id}>
                        {["include", "muted", "not soloed", "unused"].map((k) => (
                          <option key={k}>{k}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      App
                      <select name={"app-" + p.id} defaultValue={p.player}>
                        {v.apps.map((x) => (
                          <option key={x.peer}>{x.peer}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Isolated stem
                      <select name={"file-" + p.id}>
                        <option value="">Select stem</option>
                        {choices}
                      </select>
                    </label>
                    <label>
                      Start frame
                      <input type="number" min={0} defaultValue={0} name={"start-" + p.id} />
                    </label>
                    <label>
                      Leading latency in frames
                      <input type="number" min={0} defaultValue={0} name={"latency-" + p.id} />
                    </label>
                  </div>
                </section>
              ))}
              <label>
                <input type="checkbox" required />I verified the native tracks, patches, effects and mix. These exports
                are current.
              </label>
              <button>Verify and save prints</button>
            </form>
          )}
        </>
      )}
    </details>
  );
}
export function ProductionReview({ v, send }: Props) {
  if (!v.workflow) return null;
  return (
    <div className="productionReview">
      <Sounds v={v} send={send} />
      <Plans v={v} send={send} />
      <Returns v={v} send={send} />
      <details>
        <summary>MIDI takes · {v.takes.length}</summary>
        {v.takes.map((id, i) => (
          <button key={id} onClick={() => send("take", { id })}>
            Inspect take {i + 1}
          </button>
        ))}
        {v.take && (
          <section>
            <p>
              Revision {v.take.revision} · {v.take.count} events · {v.take.closed ? "Finished" : "Incomplete recording"}
            </p>
            <button
              disabled={!!v.route || v.capture.armed}
              onClick={() => send("publishTake", { id: v.take!.id, prefix: !v.take!.closed })}
            >
              {v.take.closed ? "Save editable copy" : "Save recovered prefix"}
            </button>
            <p>Release MIDI monitoring before saving. The raw performance stays intact.</p>
          </section>
        )}
      </details>
    </div>
  );
}
export function RecoveryReview({ v, send }: Props) {
  const log = v.recovery;
  if (!log) return null;
  return (
    <details className="productionReview" open={v.stage === "Recovering" || undefined}>
      <summary>Recovery & storage · {log.unresolved.length} to inspect</summary>
      <p>
        Native changes may already exist. Compare each app with the latest saved revision. Reconnecting never resumes
        recording.
      </p>
      {log.unresolved.map((x) => (
        <section key={x.id}>
          <strong>
            {x.action} · {x.point}
          </strong>
          <p>{x.next}</p>
          <button onClick={() => send("keep", { id: x.id })}>I checked the result · keep both</button>
        </section>
      ))}
      {log.last.map((x) => (
        <p key={x.seq}>
          #{x.seq} · {x.action} · {x.point} {x.revision && " · revision " + x.revision}
        </p>
      ))}
      {v.workflow?.active && <button onClick={() => send("abandon")}>Abandon pending plan</button>}
      {(v.revision || v.last) && <button onClick={() => send("inventory")}>Inspect storage & verify revisions</button>}
      <a
        download="snoop-recovery.json"
        href={"data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(log))}
      >
        Save diagnostic report
      </a>
      {v.disk && (
        <>
          <p>
            {Math.ceil(v.disk.revisionBytes / 1048576)} MiB of revisions · {Math.ceil(v.disk.outputBytes / 1048576)} MiB of outputs · {Math.ceil(v.disk.stateBytes / 1048576)} MiB of host data including captures and {Math.ceil(v.disk.diagnostics/1024)} KiB of diagnostics · {Math.floor(v.disk.free / 1048576)} MiB free ·{" "}
            {v.disk.incomplete.length} incomplete outputs protected
          </p>
          {v.disk.warning && (
            <p role="alert">Storage is low or the song exceeds 20 GiB. Keep original takes and media.</p>
          )}
          {v.disk.revisions.map((r) => (
            <p key={r.revision}>
              Revision {r.revision} · {r.error ?? "Verified"} · protected
            </p>
          ))}
          {!!v.disk.cleanup.length && (
            <button onClick={() => send("cleanup", { ids: v.disk!.cleanup })}>
              Clear {v.disk.cleanup.length} completed diagnostics only
            </button>
          )}
        </>
      )}
    </details>
  );
}
