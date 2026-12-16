/** One element from a snapshot. `path` is the child indexes from the application element. */
export interface AxNode {
  path: number[];
  role: string;
  subrole?: string;
  title?: string;
  description?: string;
  identifier?: string;
  help?: string;
  value?: string | number | boolean;
  enabled?: boolean;
  focused?: boolean;
  selected?: boolean;
  position?: { x: number; y: number };
  size?: { width: number; height: number };
  childCount: number;
  actions?: string[];
}

/** What an action expects to find at a path. The helper refuses with "stale" when it differs. */
export interface Expect {
  role?: string;
  subrole?: string;
  title?: string;
  description?: string;
  identifier?: string;
}

export interface Target {
  path: number[];
  expect?: Expect;
}

/** A target that only acts if the element still has the role and names it had in the snapshot. */
export function targetOf(node: AxNode): Target {
  const expect: Expect = { role: node.role };
  if (node.title) expect.title = node.title;
  if (node.description) expect.description = node.description;
  if (node.identifier) expect.identifier = node.identifier;
  return { path: node.path, expect };
}

/** Lowercase, with the ellipsis character treated as three dots and spaces trimmed. */
export const normalizeLabel = (value: string) => value.replace(/…/g, "...").trim().toLowerCase();

export interface FindQuery {
  /** Matches title, description, identifier or a string value. */
  text?: string;
  role?: string;
  /** Require the whole label to match instead of containing the text. */
  exact?: boolean;
  enabledOnly?: boolean;
}

/** Elements matching a query, best first: exact label matches, then partial, then by tree order. */
export function findNodes(nodes: AxNode[], query: FindQuery): AxNode[] {
  const wanted = query.text === undefined ? undefined : normalizeLabel(query.text);
  const scored: { node: AxNode; score: number; index: number }[] = [];
  nodes.forEach((node, index) => {
    if (query.role && node.role !== query.role) return;
    if (query.enabledOnly && node.enabled === false) return;
    if (wanted === undefined) {
      scored.push({ node, score: 0, index });
      return;
    }
    const labels = [node.title, node.description, node.identifier, typeof node.value === "string" ? node.value : undefined]
      .filter((label): label is string => !!label)
      .map(normalizeLabel);
    if (labels.includes(wanted)) scored.push({ node, score: 0, index });
    else if (!query.exact && labels.some((label) => label.includes(wanted))) scored.push({ node, score: 1, index });
  });
  return scored.sort((a, b) => a.score - b.score || a.index - b.index).map((entry) => entry.node);
}

export interface MenuItem {
  title: string;
  enabled: boolean;
  checked?: boolean;
  shortcut?: { key: string; modifiers: string[] };
  items?: MenuItem[];
}

export interface MenuMatch {
  path: string[];
  enabled: boolean;
  shortcut?: { key: string; modifiers: string[] };
}

/** Every menu item as a path such as ["File", "Export", "Song to Disk…"]. */
export function flattenMenus(menus: MenuItem[], prefix: string[] = []): MenuMatch[] {
  const out: MenuMatch[] = [];
  for (const item of menus) {
    const path = [...prefix, item.title];
    if (prefix.length > 0) out.push({ path, enabled: item.enabled, ...(item.shortcut ? { shortcut: item.shortcut } : {}) });
    if (item.items) out.push(...flattenMenus(item.items, path));
  }
  return out;
}

/** Menu items whose path contains every word of the query, in any order, leaf matches first. */
export function findMenuItems(menus: MenuItem[], query: string): MenuMatch[] {
  const words = normalizeLabel(query).split(/\s+/).filter(Boolean);
  return flattenMenus(menus)
    .filter((match) => {
      const haystack = normalizeLabel(match.path.join(" "));
      return words.every((word) => haystack.includes(word));
    })
    .sort((a, b) => {
      const leaf = (m: MenuMatch) => (words.every((w) => normalizeLabel(m.path.at(-1)!).includes(w)) ? 0 : 1);
      return leaf(a) - leaf(b) || a.path.length - b.path.length;
    });
}
