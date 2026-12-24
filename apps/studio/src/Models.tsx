import { useState } from "react";
import { Check, KeyRound, Trash2, RefreshCw, Plus } from "lucide-react";
import { explain, request, type Args, type Models, type Profile } from "./api";
import { ErrorLine } from "./Elements";

export function ModelPanel({ models, changed }: { models: Models; changed: (m: Models) => void }) {
  const [adding, add] = useState(!models.profiles.length),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [remove, setRemove] = useState("");
  const [provider, setProvider] = useState("lm-studio"),
    [base, setBase] = useState(models.presets["lm-studio"] || ""),
    [protocol, setProtocol] = useState("openai");
  const [key, setKey] = useState(""),
    [choices, setChoices] = useState<string[]>([]),
    [model, setModel] = useState(""),
    [id, setId] = useState(""),
    [share, setShare] = useState(false);
  const destination: Args = {
    provider,
    baseUrl: base.trim(),
    ...(provider === "custom" ? { protocol } : {}),
    ...(key ? { apiKey: key } : {}),
  };
  function resetTarget() {
    setChoices([]);
    setKey("");
    setModel("");
    setShare(false);
    setError("");
  }
  async function perform(fn: () => Promise<void>) {
    setPending(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(explain(e));
    } finally {
      setPending(false);
    }
  }
  const refresh = async () => {
    changed(await request<Models>("models"));
    setRemove("");
  };
  function update(p: Profile, op: string) {
    void perform(async () => {
      try {
        await request("models/" + p.id + op, op ? {} : undefined, op ? "POST" : "DELETE");
      } finally {
        await refresh();
      }
    });
  }
  return (
    <>
      <p>Slash commands work without a model. A model connection sends your chat to the selected endpoint.</p>
      {models.profiles.map((p) => (
        <div className="profile" key={p.id}>
          <div className="inline">
            <b>{p.id}</b>
            {models.active === p.id && (
              <span className="success">
                <Check /> Active
              </span>
            )}
          </div>
          <p>
            {p.model} · {p.mode === "tools" ? "Tool calling" : "Chat only"} · {p.local ? "Local" : "Remote"}
          </p>
          <code>{p.baseUrl}</code>
          <p>
            {p.shareResults ? "Tool results shared" : "Summaries only"}
            {p.hasKey ? " · Key in Keychain" : ""}
          </p>
          {p.hasKey && (
            <details>
              <summary>Rotate API key</summary>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = event.currentTarget;
                  const apiKey = String(new FormData(form).get("replacement"));
                  form.reset();
                  void perform(async () => {
                    await request("models/" + p.id + "/rotate", { apiKey });
                    await refresh();
                  });
                }}
              >
                <label>
                  New key for {p.baseUrl}
                  <input type="password" name="replacement" required autoComplete="off" />
                </label>
                <small>Tests the new key with the saved endpoint before replacing it. API charges may apply.</small>
                <button disabled={pending}>Test and replace</button>
              </form>
            </details>
          )}
          <div className="actions">
            {models.active !== p.id && (
              <button disabled={pending} onClick={() => update(p, "/select")}>
                Use model
              </button>
            )}
            <button disabled={pending} onClick={() => update(p, "/probe")}>
              <RefreshCw />
              Test connection
            </button>
            {remove === p.id ? (
              <>
                <button className="danger" disabled={pending} onClick={() => update(p, "")}>
                  Delete profile and key
                </button>
                <button onClick={() => setRemove("")}>Keep</button>
              </>
            ) : (
              <button aria-label={"Remove " + p.id} disabled={pending} onClick={() => setRemove(p.id)}>
                <Trash2 />
              </button>
            )}
          </div>
        </div>
      ))}
      {!adding ? (
        <button className="primary" onClick={() => add(true)}>
          <Plus />
          Add model
        </button>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void perform(async () => {
              await request("models", { ...destination, model: model.trim(), id: id.trim(), shareResults: share });
              setKey("");
              setModel("");
              setId("");
              setChoices([]);
              add(false);
              await refresh();
            });
          }}
        >
          <fieldset disabled={pending}>
            <label>
              Provider
              <select
                value={provider}
                onChange={(e) => {
                  const v = e.target.value;
                  setProvider(v);
                  setBase(models.presets[v] || "");
                  resetTarget();
                }}
              >
                {Object.keys(models.presets).map((k) => (
                  <option key={k} value={k}>
                    {(
                      {
                        "lm-studio": "LM Studio",
                        ollama: "Ollama",
                        gemini: "Google Gemini",
                        openai: "OpenAI",
                        openrouter: "OpenRouter",
                        anthropic: "Anthropic",
                        custom: "Custom endpoint",
                      } as Record<string, string>
                    )[k] || k}
                  </option>
                ))}
              </select>
            </label>
            {provider === "custom" && (
              <label>
                Protocol
                <select
                  value={protocol}
                  onChange={(e) => {
                    resetTarget();
                    setProtocol(e.target.value);
                  }}
                >
                  <option value="openai">OpenAI compatible</option>
                  <option value="anthropic">Anthropic Messages</option>
                </select>
              </label>
            )}
            <label>
              API base URL
              <input
                type="url"
                required
                value={base}
                onChange={(e) => {
                  resetTarget();
                  setBase(e.target.value);
                }}
              />
            </label>
            <label>
              API key
              <input
                type="password"
                placeholder="Optional for local models"
                autoComplete="off"
                spellCheck={false}
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
            </label>
            <small>
              <KeyRound /> Credentials are stored in macOS Keychain after a successful test.
            </small>
            <div className="inline">
              <label>
                Model ID
                <input
                  list="choices"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  required
                  placeholder="Enter or discover a model"
                />
              </label>
              <button
                type="button"
                disabled={!base.trim()}
                onClick={() =>
                  void perform(async () => {
                    const { models: ids } = await request<{ models: string[] }>("models/discover", destination);
                    if (!ids.length) throw Error("No models found. Enter a model ID manually.");
                    setChoices(ids);
                    setModel(ids[0]!);
                  })
                }
              >
                Discover
              </button>
            </div>
            <datalist id="choices">
              {choices.map((m) => (
                <option value={m} key={m} />
              ))}
            </datalist>
            <label>
              Profile name
              <input
                required
                maxLength={48}
                pattern={"[a-z0-9][a-z0-9_\\-]*"}
                placeholder="e.g. studio-local"
                value={id}
                onChange={(e) => setId(e.target.value)}
              />
            </label>
            <label className="check">
              <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} /> Share full tool
              results with this model
            </label>
            <small>Testing sends a sample request to this endpoint. Provider charges may apply.</small>
            <button className="primary" disabled={pending}>
              Test and save
            </button>
          </fieldset>
        </form>
      )}
      {pending && <p role="status">Connecting…</p>}
      <ErrorLine message={error} />
    </>
  );
}
