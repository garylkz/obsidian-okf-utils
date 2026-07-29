/**
 * Pure DOM renderer for nested frontmatter values.
 *
 * Deliberately free of Obsidian imports so it can be reasoned about (and tested)
 * on its own. Anything Obsidian-specific — markdown rendering of string values —
 * arrives through the `renderString` callback.
 */

export interface RenderOptions {
  /** Nesting level past which children are replaced by a JSON preview. */
  maxDepth: number;
  /** Depth at which containers start collapsed. 0 collapses everything. */
  collapseFrom: number;
  /** Renders a string value into `el`. Falls back to plain text if omitted. */
  renderString?: (el: HTMLElement, value: string) => void;
  /** Display keys as "Last modified" rather than "last_modified". */
  capitalizeKeys?: boolean;
}

/** Keys that read badly title-cased letter-by-letter. */
const ACRONYMS = new Set(["id", "url", "uri", "api", "okf", "sql", "utc", "iso"]);

/**
 * Presentation only — the underlying YAML key is never modified.
 * `last_modified` → `Last modified`, `usage-count` → `Usage count`, `id` → `ID`.
 */
export function formatKey(key: string): string {
  const words = key.split(/[_-]+/).filter(Boolean);
  if (words.length === 0) return key;

  return words
    .map((word, index) => {
      const lower = word.toLowerCase();
      if (ACRONYMS.has(lower)) return lower.toUpperCase();
      // Only the first word is capitalized: sentence case, matching how
      // Obsidian labels its own properties.
      if (index > 0) return lower;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

/**
 * Obsidian is inconsistent about what it hands a widget's `render`: some builds
 * pass the property entry (`{ key, type, value }`), others the raw value.
 * Unwrap only when the argument is unambiguously an entry, so a genuine object
 * value that happens to contain a `value` key is left alone.
 */
export function extractValue(data: unknown): unknown {
  if (!data || typeof data !== "object" || Array.isArray(data)) return data;
  const record = data as Record<string, unknown>;
  const looksLikeEntry =
    typeof record.key === "string" &&
    "value" in record &&
    Object.keys(record).every((key) => key === "key" || key === "type" || key === "value");
  return looksLikeEntry ? record.value : data;
}

/**
 * True when Obsidian's own property widgets can't usefully display the value:
 * a plain object, or a list holding objects/lists. Flat string lists (`tags`,
 * `aliases`, `systems`) are left alone — the native list widget handles those.
 */
export function isNestedValue(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some((item) => isPlainObject(item) || Array.isArray(item));
  }
  return isPlainObject(value);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return false;
  if (value instanceof Date) return false;
  return true;
}

/** One collapsible node, so the master toggle can drive them all at once. */
interface NodeControl {
  setCollapsed: (collapsed: boolean) => void;
  isCollapsed: () => boolean;
}

export function renderNestedValue(
  container: HTMLElement,
  value: unknown,
  options: RenderOptions,
): void {
  container.textContent = "";
  container.classList.add("okf-nested");

  const controls: NodeControl[] = [];
  renderNode(container, value, 0, new Set<object>(), options, controls);

  if (controls.length > 1) {
    container.appendChild(masterToggleEl(controls));
  }
}

/**
 * Collapses or expands every node in one click. Positioned out of flow so it
 * costs no vertical space.
 */
function masterToggleEl(controls: NodeControl[]): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "okf-nested-master";

  const apply = (collapsed: boolean) => {
    controls.forEach((control) => control.setCollapsed(collapsed));
    button.classList.toggle("is-collapsed", collapsed);
    const label = collapsed ? "Expand all" : "Collapse all";
    button.setAttribute("aria-label", label);
    button.setAttribute("title", label);
  };

  const allCollapsed = controls.every((control) => control.isCollapsed());
  apply(allCollapsed);

  button.addEventListener("click", (event) => {
    event.preventDefault();
    apply(!button.classList.contains("is-collapsed"));
  });

  return button;
}

function renderNode(
  parent: HTMLElement,
  value: unknown,
  depth: number,
  ancestors: Set<object>,
  options: RenderOptions,
  controls: NodeControl[],
): void {
  if (Array.isArray(value)) {
    renderContainerNode(parent, value, depth, ancestors, options, controls, "array");
    return;
  }
  if (isPlainObject(value)) {
    renderContainerNode(parent, value, depth, ancestors, options, controls, "object");
    return;
  }
  parent.appendChild(scalarEl(value, options));
}

function renderContainerNode(
  parent: HTMLElement,
  value: Record<string, unknown> | unknown[],
  depth: number,
  ancestors: Set<object>,
  options: RenderOptions,
  controls: NodeControl[],
  kind: "object" | "array",
): void {
  // A value that contains itself would recurse forever.
  if (ancestors.has(value)) {
    parent.appendChild(noteEl("[circular reference]"));
    return;
  }
  if (depth > options.maxDepth) {
    parent.appendChild(noteEl(previewJson(value)));
    return;
  }

  const entries: [string, unknown][] = Array.isArray(value)
    ? value.map((item, index) => [String(index + 1), item])
    : Object.entries(value);

  if (entries.length === 0) {
    parent.appendChild(noteEl(kind === "array" ? "[]" : "{}"));
    return;
  }

  const nextAncestors = new Set(ancestors);
  nextAncestors.add(value);

  const list = document.createElement("div");
  list.className = `okf-nested-list okf-nested-${kind}`;

  for (const [key, child] of entries) {
    list.appendChild(
      renderEntry(key, child, depth, nextAncestors, options, controls, kind),
    );
  }

  parent.appendChild(list);
}

function renderEntry(
  key: string,
  child: unknown,
  depth: number,
  ancestors: Set<object>,
  options: RenderOptions,
  controls: NodeControl[],
  parentKind: "object" | "array",
): HTMLElement {
  const entry = document.createElement("div");
  entry.className = "okf-nested-entry";

  const line = document.createElement("div");
  line.className = "okf-nested-line";
  entry.appendChild(line);

  // An empty object/list is shown inline as {} / [] — a toggle over nothing is
  // just noise.
  const childIsContainer =
    (isPlainObject(child) || Array.isArray(child)) &&
    depth <= options.maxDepth &&
    !isEmptyContainer(child);

  const label = document.createElement("span");
  label.className =
    parentKind === "array" ? "okf-nested-index" : "okf-nested-key";
  label.textContent =
    parentKind === "array"
      ? `${key}.`
      : options.capitalizeKeys
        ? formatKey(key)
        : key;

  if (childIsContainer) {
    const collapsed = depth >= options.collapseFrom;
    const body = document.createElement("div");
    body.className = "okf-nested-body";
    renderNode(body, child, depth + 1, ancestors, options, controls);

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "okf-nested-toggle";
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.setAttribute("aria-label", `Toggle ${key}`);

    const summary = document.createElement("span");
    summary.className = "okf-nested-summary";
    summary.textContent = summarize(child);

    const apply = (isCollapsed: boolean) => {
      entry.classList.toggle("is-collapsed", isCollapsed);
      body.style.display = isCollapsed ? "none" : "";
      summary.style.display = isCollapsed ? "" : "none";
      toggle.setAttribute("aria-expanded", String(!isCollapsed));
    };

    toggle.addEventListener("click", (event) => {
      event.preventDefault();
      apply(!entry.classList.contains("is-collapsed"));
    });

    line.appendChild(toggle);
    line.appendChild(label);
    line.appendChild(summary);
    entry.appendChild(body);
    apply(collapsed);
    controls.push({
      setCollapsed: apply,
      isCollapsed: () => entry.classList.contains("is-collapsed"),
    });
    return entry;
  }

  line.appendChild(spacerEl());
  line.appendChild(label);
  line.appendChild(
    isEmptyContainer(child)
      ? noteEl(Array.isArray(child) ? "[]" : "{}")
      : scalarEl(child, options),
  );
  return entry;
}

function isEmptyContainer(value: unknown): boolean {
  if (Array.isArray(value)) return value.length === 0;
  if (isPlainObject(value)) return Object.keys(value).length === 0;
  return false;
}

function scalarEl(value: unknown, options: RenderOptions): HTMLElement {
  const el = document.createElement("span");
  el.className = "okf-nested-value";

  if (value === null || value === undefined) {
    el.classList.add("mod-empty");
    el.textContent = "—";
    return el;
  }
  if (typeof value === "boolean") {
    el.classList.add("mod-boolean");
    el.textContent = value ? "true" : "false";
    return el;
  }
  if (typeof value === "number") {
    el.classList.add("mod-number");
    el.textContent = String(value);
    return el;
  }
  if (value instanceof Date) {
    el.classList.add("mod-date");
    el.textContent = value.toISOString();
    return el;
  }

  const text = String(value);
  el.classList.add("mod-string");
  if (options.renderString) {
    options.renderString(el, text);
  } else {
    el.textContent = text;
  }
  return el;
}

function noteEl(text: string): HTMLElement {
  const el = document.createElement("span");
  el.className = "okf-nested-value mod-empty";
  el.textContent = text;
  return el;
}

function spacerEl(): HTMLElement {
  const el = document.createElement("span");
  el.className = "okf-nested-spacer";
  return el;
}

/** "3 items" / "2 keys" — shown in place of a collapsed child. */
function summarize(value: unknown): string {
  if (Array.isArray(value)) {
    return value.length === 1 ? "1 item" : `${value.length} items`;
  }
  if (isPlainObject(value)) {
    const count = Object.keys(value).length;
    return count === 1 ? "1 key" : `${count} keys`;
  }
  return "";
}

function previewJson(value: unknown): string {
  let text: string;
  try {
    text = JSON.stringify(value) ?? "";
  } catch {
    return "[unserializable]";
  }
  return text.length > 120 ? `${text.slice(0, 117)}…` : text;
}
