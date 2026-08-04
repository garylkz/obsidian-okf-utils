/**
 * Headless check of the tree renderer against jsdom.
 *
 * The widget itself needs a running Obsidian, but `src/render.ts` is pure DOM,
 * so the part most likely to be wrong can be verified here. Run: npm test
 */
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import esbuild from "esbuild";

const { outputFiles } = await esbuild.build({
  entryPoints: ["src/render.ts"],
  bundle: true,
  write: false,
  format: "cjs",
  target: "es2018",
  logLevel: "silent",
});

const dom = new JSDOM("<!doctype html><body></body>");
global.document = dom.window.document;

const module = { exports: {} };
new Function("module", "exports", "document", outputFiles[0].text)(
  module,
  module.exports,
  dom.window.document,
);
const { renderNestedValue, isNestedValue, extractValue, formatKey,
        renderSourcePills, renderGeneratedChips, unwrapParagraph } = module.exports;

// Most checks are about the tree itself, so open it by default; the root
// collapse gets its own checks below.
const options = { maxDepth: 10, collapseFrom: 2, startCollapsed: false };
const render = (value, opts = options) => {
  const el = dom.window.document.createElement("div");
  renderNestedValue(el, value, opts);
  return el;
};
/**
 * Visible text, space-joined per element. The renderer now emits real spaces
 * between inline elements, but joining per-span keeps these assertions readable
 * and independent of exact whitespace.
 * Elements hidden by a collapse are skipped, matching what a reader sees.
 */
const text = (el) =>
  [...el.querySelectorAll("span")]
    .filter((node) => !isHidden(node))
    .map((node) => node.textContent)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

const isHidden = (node) => {
  for (let el = node; el; el = el.parentElement) {
    if (el.style?.display === "none") return true;
  }
  return false;
};

let failures = 0;
const check = (name, fn) => {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failures++;
    console.error(`  FAIL ${name}\n       ${error.message}`);
  }
};

console.log("isNestedValue");
check("plain object is nested", () =>
  assert.equal(isNestedValue({ by: "claude/opus-5" }), true));
check("list of objects is nested", () =>
  assert.equal(isNestedValue([{ id: "a" }]), true));
check("flat string list is NOT nested (tags, aliases stay native)", () =>
  assert.equal(isNestedValue(["logiconsol", "glossary"]), false));
check("scalars are not nested", () => {
  assert.equal(isNestedValue("2026-07-29"), false);
  assert.equal(isNestedValue(42), false);
  assert.equal(isNestedValue(null), false);
});

console.log("extractValue");
// Regression: Obsidian passed the raw value, we assumed { key, type, value },
// so every nested property rendered as an em dash.
check("unwraps a { key, type, value } entry", () =>
  assert.deepEqual(
    extractValue({ key: "generated", type: "okf-nested", value: { by: "a" } }),
    { by: "a" },
  ));
check("passes a raw object value through untouched", () =>
  assert.deepEqual(extractValue({ by: "a", at: "b" }), { by: "a", at: "b" }));
check("passes a raw list through untouched", () =>
  assert.deepEqual(extractValue([{ id: "x" }]), [{ id: "x" }]));
check("does not unwrap an object that merely has a value key", () => {
  const real = { key: "k", value: "v", extra: "not an entry" };
  assert.deepEqual(extractValue(real), real);
});
check("handles null and scalars", () => {
  assert.equal(extractValue(null), null);
  assert.equal(extractValue("text"), "text");
});

console.log("formatKey");
check("capitalizes a simple key", () => assert.equal(formatKey("by"), "By"));
check("splits snake_case into sentence case", () =>
  assert.equal(formatKey("last_modified"), "Last modified"));
check("splits kebab-case too", () =>
  assert.equal(formatKey("usage-window"), "Usage window"));
check("upper-cases known acronyms", () => {
  assert.equal(formatKey("id"), "ID");
  assert.equal(formatKey("url"), "URL");
});
check("leaves an already-capitalized key alone", () =>
  assert.equal(formatKey("Resource"), "Resource"));

console.log("renderNestedValue");
check("renders an OKF generated map as key/value rows", () => {
  const el = render({ by: "claude/opus-5", at: "2026-07-28T16:20:00" });
  assert.equal(el.querySelectorAll(".okf-nested-entry").length, 2);
  assert.match(text(el), /by: claude\/opus-5/);
  assert.match(text(el), /at: 2026-07-28T16:20:00/);
});

check("capitalized keys reach the DOM, acronyms in full caps", () => {
  const el = render(
    [{ id: "wikipedia", last_modified: "2026-06-18" }],
    { ...options, collapseFrom: 99, capitalizeKeys: true },
  );
  const keys = [...el.querySelectorAll(".okf-nested-key")].map(
    (n) => n.textContent,
  );
  // The trailing colon is part of the text now — there is no stylesheet to add it.
  assert.deepEqual(keys, ["ID:", "Last modified:"]);
});

check("capitalization is display-only and can be turned off", () => {
  const el = render([{ id: "wikipedia" }], {
    ...options,
    collapseFrom: 99,
    capitalizeKeys: false,
  });
  assert.equal(el.querySelector(".okf-nested-key").textContent, "id:");
});

check("renders a sources list with 1-based indices", () => {
  const el = render([
    { id: "wikipedia", resource: "https://en.wikipedia.org/wiki/Chart_of_accounts" },
    { id: "netsuite", resource: "https://www.netsuite.com/" },
  ]);
  const indices = [...el.querySelectorAll(".okf-nested-index")].map(
    (n) => n.textContent,
  );
  assert.deepEqual(indices, ["1.", "2."]);
});

check("nested children start collapsed at collapseFrom", () => {
  const el = render([{ id: "wikipedia" }], { ...options, collapseFrom: 0 });
  const entry = el.querySelector(".okf-nested-entry");
  assert.ok(entry.classList.contains("is-collapsed"));
  assert.match(text(el), /1 key/);
});

check("toggle expands a collapsed child", () => {
  const el = render([{ id: "wikipedia" }], { ...options, collapseFrom: 0 });
  el.querySelector(".okf-nested-toggle").dispatchEvent(
    new dom.window.MouseEvent("click"),
  );
  assert.equal(el.querySelector(".okf-nested-entry").classList.contains("is-collapsed"), false);
  assert.match(text(el), /id: wikipedia/);
});

const collapsedOptions = { ...options, startCollapsed: true };
const isVisible = (el) => el && el.style.display !== "none";

check("starts as a single count row, tree hidden", () => {
  const el = render([{ id: "ref-1" }, { id: "ref-2" }], collapsedOptions);
  assert.ok(isVisible(el.querySelector(".okf-nested-placeholder")));
  assert.equal(isVisible(el.querySelector(".okf-nested-tree")), false);
});

check("count row reads exactly '3 items' / '2 keys', no ellipsis", () => {
  const list = render([{ a: 1 }, { b: 2 }, { c: 3 }], collapsedOptions);
  assert.equal(
    list.querySelector(".okf-nested-placeholder").textContent,
    "3 items",
  );
  const map = render({ by: "claude/opus-5", at: "2026-07-29" }, collapsedOptions);
  assert.equal(
    map.querySelector(".okf-nested-placeholder").textContent,
    "2 keys",
  );
});

check("tapping the count row expands the tree", () => {
  const el = render([{ id: "ref-1" }], collapsedOptions);
  el.querySelector(".okf-nested-placeholder").dispatchEvent(
    new dom.window.MouseEvent("click"),
  );
  assert.ok(isVisible(el.querySelector(".okf-nested-tree")));
  assert.equal(isVisible(el.querySelector(".okf-nested-placeholder")), false);
});

check("the root caret folds it back to the count row", () => {
  const el = render([{ id: "ref-1" }], collapsedOptions);
  el.querySelector(".okf-nested-placeholder").dispatchEvent(
    new dom.window.MouseEvent("click"),
  );
  el.querySelector(".okf-nested-root-toggle").dispatchEvent(
    new dom.window.MouseEvent("click"),
  );
  assert.equal(isVisible(el.querySelector(".okf-nested-tree")), false);
  assert.ok(isVisible(el.querySelector(".okf-nested-placeholder")));
});

check("startCollapsed: false renders the tree immediately", () => {
  const el = render({ by: "claude/opus-5" });
  assert.ok(isVisible(el.querySelector(".okf-nested-tree")));
  assert.equal(isVisible(el.querySelector(".okf-nested-placeholder")), false);
});

check("a scalar value gets no count row to fold", () => {
  const el = render("just text");
  assert.equal(el.querySelector(".okf-nested-placeholder"), null);
  assert.equal(text(el), "just text");
});

check("the summary text expands a collapsed node, like the root count row", () => {
  const el = render([{ id: "ref-1" }], { ...options, collapseFrom: 0 });
  const entry = el.querySelector(".okf-nested-entry");
  assert.ok(entry.classList.contains("is-collapsed"), "starts collapsed");

  el.querySelector(".okf-nested-summary").dispatchEvent(
    new dom.window.MouseEvent("click"),
  );
  assert.equal(entry.classList.contains("is-collapsed"), false);
  assert.match(text(el), /id: ref-1/);
});

check("layer 2 is open by default, deeper levels stay folded", () => {
  const el = render(
    [{ id: "ref-1", window: { from: "2026-06-01" } }],
    { ...options, collapseFrom: 1 },
  );
  const [outer, inner] = el.querySelectorAll(".okf-nested-entry-container");
  assert.equal(outer.classList.contains("is-collapsed"), false, "1. is open");
  assert.ok(inner.classList.contains("is-collapsed"), "its child map is folded");
});

check("an expanded container lays out as a row, so children start inline", () => {
  const el = render([{ id: "ref-1" }], { ...options, collapseFrom: 1 });
  const entry = el.querySelector(".okf-nested-entry-container");
  assert.ok(entry, "container entries carry the row class");
  assert.equal(entry.classList.contains("is-collapsed"), false);
});

check("a scalar row is just its key and value, no filler elements", () => {
  const el = render({ by: "claude/opus-5" });
  const line = el.querySelector(".okf-nested-line");
  assert.deepEqual(
    [...line.children].map((n) => n.className),
    ["okf-nested-key", "okf-nested-value mod-string"],
  );
});

check("scalar types get their own classes", () => {
  const el = render({ count: 3, ok: true, missing: null });
  assert.ok(el.querySelector(".mod-number"));
  assert.ok(el.querySelector(".mod-boolean"));
  assert.ok(el.querySelector(".mod-empty"));
});

check("empty containers render as [] / {}", () => {
  assert.match(text(render({ a: [], b: {} })), /a: \[\] b: \{\}/);
});

check("depth limit falls back to a JSON preview", () => {
  const deep = { l1: { l2: { l3: { l4: "bottom" } } } };
  const el = render(deep, { maxDepth: 2, collapseFrom: 99, startCollapsed: false });
  assert.match(text(el), /\{"l4":"bottom"\}/);
});

check("circular values do not hang the renderer", () => {
  const cyclic = { name: "root" };
  cyclic.self = cyclic;
  assert.match(text(render(cyclic, { maxDepth: 10, collapseFrom: 99, startCollapsed: false })), /circular reference/);
});

check("renderString hook receives string values", () => {
  const seen = [];
  render(
    { title: "[Chart of accounts](https://en.wikipedia.org/wiki/Chart_of_accounts)" },
    {
      ...options,
      renderString: (el, value) => {
        seen.push(value);
        el.textContent = value;
      },
    },
  );
  assert.deepEqual(seen, [
    "[Chart of accounts](https://en.wikipedia.org/wiki/Chart_of_accounts)",
  ]);
});

console.log("renderSourcePills");
check("emits one pill per source, labelled by title", () => {
  const el = dom.window.document.createElement("div");
  renderSourcePills(el, [
    { id: "ollama", resource: "https://github.com/ollama/ollama", title: "Ollama" },
    { id: "vllm", resource: "https://github.com/vllm-project/vllm", title: "vLLM" },
  ], {});
  const pills = [...el.querySelectorAll(".okf-source-pill")];
  assert.equal(pills.length, 2);
  assert.deepEqual(pills.map(p => p.textContent), ["Ollama", "vLLM"]);
});

check("falls back to id, then resource, when title is absent", () => {
  const el = dom.window.document.createElement("div");
  renderSourcePills(el, [
    { id: "src-a", resource: "https://example.com/a" },
    { id: "src-b", resource: "https://example.com/b", title: "" },
  ], {});
  const pills = [...el.querySelectorAll(".okf-source-pill")];
  assert.deepEqual(pills.map(p => p.textContent), ["src-a", "src-b"]);
});

check("clicking a pill calls openUrl with its resource", () => {
  const seen = [];
  const el = dom.window.document.createElement("div");
  renderSourcePills(el, [
    { id: "x", resource: "https://example.com/x", title: "X" },
  ], { openUrl: (u) => seen.push(u) });
  el.querySelector(".okf-source-pill").dispatchEvent(
    new dom.window.MouseEvent("click", { bubbles: true }),
  );
  assert.deepEqual(seen, ["https://example.com/x"]);
});

check("records the resource as a data attribute / title", () => {
  const el = dom.window.document.createElement("div");
  renderSourcePills(el, [
    { id: "x", resource: "https://example.com/x", title: "X" },
  ], {});
  const pill = el.querySelector(".okf-source-pill");
  assert.equal(pill.getAttribute("data-resource"), "https://example.com/x");
});

check("re-rendering into the same element does not duplicate rows", () => {
  const el = dom.window.document.createElement("div");
  renderNestedValue(el, { by: "a" }, options);
  renderNestedValue(el, { by: "b" }, options);
  assert.equal(el.querySelectorAll(".okf-nested-entry").length, 1);
  assert.match(text(el), /by: b/);
});

console.log("renderGeneratedChips");
check("emits one value-only chip per field, in order", () => {
  const el = dom.window.document.createElement("div");
  renderGeneratedChips(el, {
    by: "reference_agent/gemini-2.5-pro",
    at: "2026-05-28T14:30:00Z",
  }, {});
  const chips = [...el.querySelectorAll(".okf-generated-chip")];
  assert.equal(chips.length, 2);
  assert.deepEqual(
    chips.map((c) => c.textContent),
    ["reference_agent/gemini-2.5-pro", "2026-05-28T14:30:00Z"],
  );
});

check("each chip carries its field name for styling", () => {
  const el = dom.window.document.createElement("div");
  renderGeneratedChips(el, { by: "claude/opus-5", at: "2026-01-01T00:00:00Z" }, {});
  assert.deepEqual(
    [...el.querySelectorAll(".okf-generated-chip")].map((c) => c.getAttribute("data-field")),
    ["by", "at"],
  );
});

check("chips are non-interactive display spans (no role)", () => {
  const el = dom.window.document.createElement("div");
  renderGeneratedChips(el, { by: "human:ahormati", at: "2026-04-12T09:00:00Z" }, {});
  const chip = el.querySelector(".okf-generated-chip");
  assert.equal(chip.getAttribute("role"), null);
});

check("re-rendering into the same element does not duplicate chips", () => {
  const el = dom.window.document.createElement("div");
  renderGeneratedChips(el, { by: "a/1", at: "2026-01-01T00:00:00Z" }, {});
  renderGeneratedChips(el, { by: "b/2", at: "2026-02-02T00:00:00Z" }, {});
  assert.equal(el.querySelectorAll(".okf-generated-chip").length, 2);
  assert.equal(el.querySelector(".okf-generated-chip").textContent, "b/2");
});

console.log("unwrapParagraph");
// MarkdownRenderer always emits a block <p>; with no stylesheet, leaving it in
// puts every value on its own line with the theme's paragraph margins.
const html = (markup) => {
  const el = dom.window.document.createElement("span");
  el.innerHTML = markup;
  unwrapParagraph(el);
  return el.innerHTML;
};

check("lifts a single wrapping paragraph", () =>
  assert.equal(html("<p>claude/opus-5</p>"), "claude/opus-5"));
check("keeps the inline markup inside it", () =>
  assert.equal(html('<p>see <a href="https://x">Title</a></p>'), 'see <a href="https://x">Title</a>'));
check("leaves genuine multi-block output alone", () =>
  assert.equal(html("<p>one</p><p>two</p>"), "<p>one</p><p>two</p>"));
check("leaves a non-paragraph child alone", () =>
  assert.equal(html("<ul><li>a</li></ul>"), "<ul><li>a</li></ul>"));
check("is safe on empty output", () => assert.equal(html(""), ""));

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
