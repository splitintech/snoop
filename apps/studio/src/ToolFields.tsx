import { useId, useState } from "react";
import { ChevronDown, Plus, X } from "lucide-react";
import type { Args } from "./api";
import { words } from "./toolLibrary";

type Schema = {
  type?: string;
  description?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  minItems?: number;
  maxItems?: number;
  default?: unknown;
  const?: unknown;
  enum?: unknown[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  prefixItems?: Schema[];
  anyOf?: Schema[];
};

const labels: Record<string, string> = {
  track: "Track number",
  songId: "Song ID",
  revision: "Revision",
  bpm: "Tempo (BPM)",
  durationSeconds: "Duration (seconds)",
  bar: "Bar number",
  path: "File path",
  passive: "Check without asking for permission",
  on: "Setting",
  kind: "Type",
  spec: "Score",
  params: "Settings",
  output: "Output file",
  partIds: "Parts",
  port: "MIDI port",
  pan: "Stereo position",
};
const choices: Record<string, string> = {
  true: "On",
  false: "Off",
  software: "Software instrument",
  drummer: "Drummer",
  audio: "Audio",
  playhead: "Go to bar",
  status: "Check status",
  continue: "Resume",
  mix: "Full mix",
  stems: "Separate tracks",
};
export const fieldLabel = (key: string) => labels[key] ?? words(key);
const choiceLabel = (v: unknown) => choices[String(v)] ?? words(String(v));
const record = (v: unknown): v is Args => !!v && typeof v === "object" && !Array.isArray(v);

function hint(schema: Schema) {
  const s = schema.description;
  if (!s || s.length > 122 || /[{}<>\x60_]|JSON|schema|[a-z][A-Z]|\bAX\w+|[;:]/.test(s)) return null;
  return s;
}

type Props = { schema: Schema; value: unknown; set: (value: unknown) => void; name: string; required: boolean };
function Item({ schema, value, set, name, required }: Props) {
  const id = useId();
  const [mode, setMode] = useState(0);
  const [raw, setRaw] = useState("");
  const [keys, setKeys] = useState<number[]>([]);
  const [nextKey, advance] = useState(0);
  const options = schema.anyOf;
  if (options?.length && !options.every((x) => x.const !== undefined)) {
    return (
      <div className="toolVariant">
        <label>
          {name} format
          <select
            value={mode}
            onChange={(e) => {
              setMode(Number(e.target.value));
              set(undefined);
            }}
          >
            {options.map((o, i) => (
              <option key={i} value={i}>
                {hint(o) ?? words(o.type ?? "Custom")} ({i + 1})
              </option>
            ))}
          </select>
        </label>
        <Item key={mode} schema={options[mode]!} name={name} value={value} set={set} required={required} />
      </div>
    );
  }
  const note = hint(schema);
  const legend = (
    <>
      {name}
      {!required && <small>Optional</small>}
    </>
  );
  if (schema.type === "object" && schema.properties && Object.keys(schema.properties).length) {
    const present = record(value);
    return (
      <fieldset className="toolGroup">
        <legend>{legend}</legend>
        {note && <small>{note}</small>}
        {(required || present) && <ToolFields schema={schema} args={present ? value : {}} change={set} />}
        {!required && (
          <button type="button" onClick={() => set(present ? undefined : {})}>
            {present ? <X /> : <Plus />}
            {present ? "Remove" : "Set up"} {name}
          </button>
        )}
      </fieldset>
    );
  }
  if (schema.type === "array" && (schema.items || schema.prefixItems)) {
    const items: unknown[] = Array.isArray(value) ? value : [];
    const min = required || items.length ? Math.max(1, schema.minItems ?? 1) : 0;
    const max = schema.maxItems ?? schema.prefixItems?.length ?? Infinity;
    return (
      <fieldset className="toolGroup">
        <legend>{legend}</legend>
        {note && <small>{note}</small>}
        {items.map((item, i) => (
          <div key={keys[i] ?? i} className="toolArray">
            <Item
              schema={schema.prefixItems?.[i] ?? schema.items ?? {}}
              name={name + " " + (i + 1)}
              required
              value={item}
              set={(next) => set(items.map((x, j) => (j === i ? next : x)))}
            />
            <button
              type="button"
              className="icon"
              aria-label={"Remove " + name + " " + (i + 1)}
              onClick={() => {
                setKeys(keys.filter((_, j) => j !== i));
                set(items.length === 1 ? undefined : items.filter((_, j) => j !== i));
              }}
            >
              <X />
            </button>
          </div>
        ))}
        {items.length < max && (
          <button
            type="button"
            onClick={() => {
              setKeys([...keys, nextKey]);
              advance(nextKey + 1);
              set([...items, undefined]);
            }}
          >
            <Plus />
            Add {name}
          </button>
        )}
        {items.length < min && (
          <small>
            Choose at least {min} {min === 1 ? "item" : "items"}.
          </small>
        )}
      </fieldset>
    );
  }
  const values =
    schema.enum ??
    options?.map((o) => o.const) ??
    (schema.type === "boolean" ? [true, false] : schema.const !== undefined ? [schema.const] : undefined);
  const numeric = schema.type === "integer" || schema.type === "number";
  const min =
    schema.minimum === Number.MIN_SAFE_INTEGER
      ? undefined
      : (schema.minimum ??
        (schema.type === "integer" && schema.exclusiveMinimum !== undefined ? schema.exclusiveMinimum + 1 : undefined));
  const max = schema.maximum === Number.MAX_SAFE_INTEGER ? undefined : schema.maximum;
  const placeholder =
    schema.default != null
      ? "Default · " + String(schema.default)
      : min != null && max != null
        ? min + " – " + max
        : "";
  const common = { id, required, "aria-describedby": note ? id + "-help" : undefined };
  return (
    <div className="toolField">
      <label htmlFor={id}>{legend}</label>
      {values ? (
        <select
          {...common}
          value={value === undefined ? "" : String(values.indexOf(value))}
          onChange={(e) => set(e.target.value === "" ? undefined : values[Number(e.target.value)])}
        >
          <option value="">
            {schema.default != null && !required
              ? "Default · " + choiceLabel(schema.default)
              : required
                ? "Choose…"
                : "Use default"}
          </option>
          {values.map((v, i) => (
            <option key={i} value={i}>
              {choiceLabel(v)}
            </option>
          ))}
        </select>
      ) : numeric || schema.type === "string" ? (
        <input
          {...common}
          value={String(value ?? "")}
          type={numeric ? "number" : "text"}
          min={min}
          max={max}
          step={schema.type === "integer" ? 1 : "any"}
          minLength={schema.minLength}
          maxLength={schema.maxLength}
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          onChange={(e) => set(e.target.value === "" ? undefined : numeric ? e.target.valueAsNumber : e.target.value)}
        />
      ) : schema.type === "null" ? (
        <select
          {...common}
          value={value === null ? "null" : ""}
          onChange={(e) => set(e.target.value ? null : undefined)}
        >
          <option value="">Choose…</option>
          <option value="null">Clear value</option>
        </select>
      ) : (
        <details className="toolStructured" open={required || undefined}>
          <summary>
            Paste {name.toLowerCase()} data <ChevronDown />
          </summary>
          <textarea
            {...common}
            rows={3}
            placeholder="Paste the complete JSON value"
            value={raw}
            spellCheck={false}
            onChange={(e) => {
              const field = e.currentTarget;
              setRaw(field.value);
              field.setCustomValidity("");
              try {
                set(field.value ? JSON.parse(field.value) : undefined);
              } catch {
                field.setCustomValidity("Check this value’s JSON format.");
                set(undefined);
              }
            }}
          />
        </details>
      )}
      {note && <small id={id + "-help"}>{note}</small>}
    </div>
  );
}

// Empty optional values must stay absent. In particular, false and zero
// are real user choices and must survive through the exact-input review.
export function ToolFields({
  schema,
  args,
  change,
  main = false,
}: {
  schema: Schema;
  args: Args;
  change: (v: Args) => void;
  main?: boolean;
}) {
  const fields = Object.entries(schema.properties ?? {}).sort(
    ([a], [b]) => Number(!!schema.required?.includes(b)) - Number(!!schema.required?.includes(a)),
  );
  const first = Math.max(3, schema.required?.length ?? 0);
  const render = ([key, field]: [string, Schema]) => (
    <Item
      key={key}
      schema={field}
      name={fieldLabel(key)}
      required={schema.required?.includes(key) ?? false}
      value={args[key]}
      set={(v) => {
        const next = { ...args, [key]: v };
        if (v === undefined) delete next[key];
        change(next);
      }}
    />
  );
  if (!main || fields.length <= first + 1) return <>{fields.map(render)}</>;
  return (
    <>
      {fields.slice(0, first).map(render)}
      <details className="toolMore">
        <summary>
          More options <ChevronDown />
        </summary>
        {fields.slice(first).map(render)}
      </details>
    </>
  );
}

export function incomplete(schema: Schema, args: unknown): string | undefined {
  if (schema.anyOf) return;
  if (schema.type === "array" && Array.isArray(args)) {
    if (args.length < (schema.minItems ?? 0)) return "Add the remaining items before continuing.";
    for (const [i, value] of args.entries()) {
      if (value === undefined) return "Complete or remove the empty item.";
      const error = incomplete(schema.prefixItems?.[i] ?? schema.items ?? {}, value);
      if (error) return error;
    }
  }
  if (schema.properties) {
    const input = record(args) ? args : {};
    for (const [key, sub] of Object.entries(schema.properties)) {
      if (input[key] === undefined) {
        if (schema.required?.includes(key)) return "Please complete " + fieldLabel(key) + ".";
        continue;
      }
      const error = incomplete(sub, input[key]);
      if (error) return error;
    }
  }
}

// Display exact typed values. The full original payload is also available
// in the technical disclosure, including host verification metadata.
export function Values({ value, depth = 0 }: { value: unknown; depth?: number }) {
  if (value === null || value === undefined) return <>None</>;
  if (typeof value === "boolean") return <>{value ? "Yes" : "No"}</>;
  if (typeof value !== "object") return <>{String(value)}</>;
  const pairs = Object.entries(value);
  if (!pairs.length) return <>{Array.isArray(value) ? "No items" : "No additional settings"}</>;
  return <ValueRows pairs={pairs} numbered={Array.isArray(value)} depth={depth} />;
}

function ValueRows({ pairs, numbered, depth }: { pairs: [string, unknown][]; numbered: boolean; depth: number }) {
  const [limit, more] = useState(20);
  const [open, toggle] = useState(depth < 3);
  if (!open)
    return (
      <button type="button" onClick={() => toggle(true)}>
        View {pairs.length} {pairs.length === 1 ? "item" : "items"}
      </button>
    );
  return (
    <>
      <dl className="toolValues">
        {pairs.slice(0, limit).map(([key, v]) => (
          <div key={key}>
            <dt>{numbered ? Number(key) + 1 : fieldLabel(key)}</dt>
            <dd>
              <Values value={v} depth={depth + 1} />
            </dd>
          </div>
        ))}
      </dl>
      {limit < pairs.length && (
        <button type="button" onClick={() => more((n) => n + 20)}>
          Show more ({pairs.length - limit} remaining)
        </button>
      )}
    </>
  );
}
