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
  /** Fold the whole value into a single count row until clicked. Default true. */
  startCollapsed?: boolean;
}

/**
 * The plugin ships no stylesheet, so anything a reader needs to see has to be
 * real text: the collapse carets and the separators between a key and its
 * value. Style them from a vault CSS snippet via the `okf-nested-*` classes.
 */
const CARET_OPEN = "▾";
const CARET_CLOSED = "▸";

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

export function renderNestedValue(
  container: HTMLElement,
  value: unknown,
  options: RenderOptions,
): void {
  container.textContent = "";
  container.classList.add("okf-nested");

  const tree = document.createElement("div");
  tree.className = "okf-nested-tree";
  renderNode(tree, value, 0, new Set<object>(), options);

  // A scalar has nothing to fold away — render it bare.
  if (!isPlainObject(value) && !Array.isArray(value)) {
    container.appendChild(tree);
    return;
  }

  container.appendChild(rootToggleEl(tree, value, options));
  container.appendChild(tree);
}

/**
 * A span rather than a `<button>`: Obsidian styles buttons inside
 * `.metadata-property-value` with selectors that outrank a plain class, so a
 * real button arrives with chrome we can't reliably strip. `role`/`tabindex`
 * keep it operable by keyboard.
 */
function clickableEl(className: string): HTMLElement {
  const el = document.createElement("span");
  el.className = className;
  el.setAttribute("role", "button");
  el.setAttribute("tabindex", "0");
  el.addEventListener("keydown", (event) => {
    const key = (event as KeyboardEvent).key;
    if (key !== "Enter" && key !== " ") return;
    event.preventDefault();
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  return el;
}

/**
 * Folds the entire value into one row showing its size ("3 items"), which is
 * itself the control that opens it again. Once open, the caret at the top of
 * the tree folds it back — the same affordance the nodes inside use.
 */
function rootToggleEl(
  tree: HTMLElement,
  value: unknown,
  options: RenderOptions,
): HTMLElement {
  const summary = clickableEl("okf-nested-placeholder");
  summary.textContent = summarize(value);

  const caret = clickableEl("okf-nested-root-toggle");
  caret.setAttribute("aria-label", "Collapse");
  caret.textContent = CARET_OPEN;
  tree.insertBefore(caret, tree.firstChild);

  const apply = (collapsed: boolean) => {
    summary.style.display = collapsed ? "" : "none";
    tree.style.display = collapsed ? "none" : "";
    summary.setAttribute("aria-expanded", String(!collapsed));
  };

  summary.addEventListener("click", (event) => {
    event.preventDefault();
    apply(false);
  });
  caret.addEventListener("click", (event) => {
    event.preventDefault();
    apply(true);
  });

  apply(options.startCollapsed !== false);
  return summary;
}

function renderNode(
  parent: HTMLElement,
  value: unknown,
  depth: number,
  ancestors: Set<object>,
  options: RenderOptions,
): void {
  if (Array.isArray(value)) {
    renderContainerNode(parent, value, depth, ancestors, options, "array");
    return;
  }
  if (isPlainObject(value)) {
    renderContainerNode(parent, value, depth, ancestors, options, "object");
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
      renderEntry(key, child, depth, nextAncestors, options, kind),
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
  parentKind: "object" | "array",
): HTMLElement {
  const entry = document.createElement("div");
  entry.className = "okf-nested-entry";

  const line = document.createElement("div");
  line.className = "okf-nested-line";
  entry.appendChild(line);

  const childIsContainer = hasToggle(child, depth, options);

  const label = document.createElement("span");
  label.className =
    parentKind === "array" ? "okf-nested-index" : "okf-nested-key";
  // The colon used to come from CSS; without a stylesheet it has to be text,
  // or the key runs straight into its value.
  label.textContent =
    parentKind === "array"
      ? `${key}.`
      : `${options.capitalizeKeys ? formatKey(key) : key}:`;

  if (childIsContainer) {
    const collapsed = depth >= options.collapseFrom;
    const body = document.createElement("div");
    body.className = "okf-nested-body";
    renderNode(body, child, depth + 1, ancestors, options);

    const toggle = clickableEl("okf-nested-toggle");
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.setAttribute("aria-label", `Toggle ${key}`);

    // The size text is the control that opens the node, mirroring the root's
    // count row — so a collapsed node is expanded by clicking what it says,
    // not by hunting for the caret.
    const summary = clickableEl("okf-nested-summary");
    summary.textContent = summarize(child);

    const apply = (isCollapsed: boolean) => {
      entry.classList.toggle("is-collapsed", isCollapsed);
      body.style.display = isCollapsed ? "none" : "";
      summary.style.display = isCollapsed ? "" : "none";
      toggle.textContent = isCollapsed ? CARET_CLOSED : CARET_OPEN;
      toggle.setAttribute("aria-expanded", String(!isCollapsed));
    };

    toggle.addEventListener("click", (event) => {
      event.preventDefault();
      apply(!entry.classList.contains("is-collapsed"));
    });
    summary.addEventListener("click", (event) => {
      event.preventDefault();
      apply(false);
    });

    appendSpaced(line, toggle, label, summary);
    entry.appendChild(body);
    // Laid out as a row so the child's first key/value sits on the label's own
    // line rather than starting a line below it.
    entry.classList.add("okf-nested-entry-container");
    apply(collapsed);
    return entry;
  }

  const value = isEmptyContainer(child)
    ? noteEl(Array.isArray(child) ? "[]" : "{}")
    : scalarEl(child, options);

  appendSpaced(line, label, value);
  return entry;
}

/**
 * Whether this child renders with its own collapse toggle. An empty object or
 * list does not — a toggle over nothing is just noise — nor does anything past
 * the depth limit, which becomes a JSON preview instead.
 */
function hasToggle(
  child: unknown,
  depth: number,
  options: RenderOptions,
): boolean {
  return (
    (isPlainObject(child) || Array.isArray(child)) &&
    depth <= options.maxDepth &&
    !isEmptyContainer(child)
  );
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

/**
 * Appends inline elements with a real space between them. Adjacent spans carry
 * no whitespace of their own, and with no stylesheet there is no `gap` to
 * separate them — "By:claude/opus-5" without this.
 */
function appendSpaced(parent: HTMLElement, ...children: HTMLElement[]): void {
  children.forEach((child, index) => {
    if (index > 0) parent.appendChild(document.createTextNode(" "));
    parent.appendChild(child);
  });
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

/**
 * Lifts a single wrapping `<p>` out of markdown-rendered output.
 *
 * Obsidian's MarkdownRenderer always emits block paragraphs, which carry the
 * theme's paragraph margins. With no stylesheet to flatten them, a one-line
 * value would otherwise sit on its own line with a gap above and below.
 * Multi-block output is left alone — it genuinely is a block.
 */
export function unwrapParagraph(el: HTMLElement): void {
  const only = el.children.length === 1 ? el.firstElementChild : null;
  if (!only || only.tagName !== "P") return;
  while (only.firstChild) el.insertBefore(only.firstChild, only);
  only.remove();
}

/** Options for {@link renderSourcePills}. */
export interface PillOptions {
  /** Called with a source's `resource` when its pill is activated. */
  openUrl?: (url: string) => void;
}

/**
 * Renders an OKF `sources` array as a row of pills. Each pill shows the
 * source `title` (falling back to `id`, then `resource`), and activates
 * `openUrl` with the `resource` on click / Enter / Space.
 */
export function renderSourcePills(
  container: HTMLElement,
  value: unknown,
  options: PillOptions = {},
): void {
  container.textContent = "";
  container.classList.add("okf-sources");
  if (!Array.isArray(value)) return;

  const row = document.createElement("div");
  row.className = "okf-source-pills";

  for (const item of value) {
    if (!isPlainObject(item)) continue;
    const obj = item as Record<string, unknown>;
    const resource = typeof obj.resource === "string" ? obj.resource : "";
    const label =
      (typeof obj.title === "string" && obj.title) ||
      (typeof obj.id === "string" && obj.id) ||
      resource ||
      "(untitled source)";

    const pill = clickableEl("okf-source-pill");
    pill.textContent = label;
    if (resource) {
      pill.setAttribute("data-resource", resource);
      pill.setAttribute("title", resource);
      pill.addEventListener("click", (event) => {
        event.preventDefault();
        options.openUrl?.(resource);
      });
    } else {
      pill.classList.add("mod-static");
    }
    if (row.firstChild) row.appendChild(document.createTextNode(" "));
    row.appendChild(pill);
  }

  container.appendChild(row);
}

/** Options for {@link renderGeneratedChips}. */
export interface ChipOptions {
  /** Renders a string value into `el`. Falls back to plain text if omitted. */
  renderString?: (el: HTMLElement, value: string) => void;
}

/**
 * Renders an OKF `generated` object as one value-only chip per scalar field
 * (e.g. `by` and `at`), mirroring the `sources` pills but non-interactive.
 * Nested/container values within `generated` are rendered as plain text.
 *
 * Each chip carries its field name as `data-field`, so a stylesheet can colour
 * the actor differently from the timestamp.
 */
export function renderGeneratedChips(
  container: HTMLElement,
  value: unknown,
  options: ChipOptions = {},
): void {
  container.textContent = "";
  container.classList.add("okf-generated-chips");
  if (!isPlainObject(value)) return;

  const row = document.createElement("div");
  row.className = "okf-generated-chip-row";

  for (const [key, child] of Object.entries(value)) {
    const chip = document.createElement("span");
    chip.className = "okf-generated-chip";
    // The value is shown without its key, so the field name is carried as an
    // attribute instead — it is the only handle CSS has for telling the actor
    // chip apart from the timestamp.
    chip.setAttribute("data-field", key);
    const text = scalarChipText(child);
    if (options.renderString && typeof child === "string") {
      options.renderString(chip, text);
    } else {
      chip.textContent = text;
    }
    if (row.firstChild) row.appendChild(document.createTextNode(" "));
    row.appendChild(chip);
  }

  container.appendChild(row);
}

/** Stringifies a scalar the way a chip should show it. */
function scalarChipText(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (value instanceof Date) return value.toISOString();
  return String(value);
}
