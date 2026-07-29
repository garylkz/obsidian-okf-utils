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
const { renderNestedValue, isNestedValue, extractValue, formatKey } =
  module.exports;

const options = { maxDepth: 10, collapseFrom: 2 };
const render = (value, opts = options) => {
  const el = dom.window.document.createElement("div");
  renderNestedValue(el, value, opts);
  return el;
};
/**
 * Visible text, space-joined per element. Adjacent spans carry no whitespace in
 * the DOM — spacing is CSS `gap` — so raw textContent would run words together.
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
  assert.match(text(el), /by claude\/opus-5/);
  assert.match(text(el), /at 2026-07-28T16:20:00/);
});

check("capitalized keys reach the DOM, acronyms in full caps", () => {
  const el = render(
    [{ id: "wikipedia", last_modified: "2026-06-18" }],
    { ...options, collapseFrom: 99, capitalizeKeys: true },
  );
  const keys = [...el.querySelectorAll(".okf-nested-key")].map(
    (n) => n.textContent,
  );
  assert.deepEqual(keys, ["ID", "Last modified"]);
});

check("capitalization is display-only and can be turned off", () => {
  const el = render([{ id: "wikipedia" }], {
    ...options,
    collapseFrom: 99,
    capitalizeKeys: false,
  });
  assert.equal(el.querySelector(".okf-nested-key").textContent, "id");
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
  assert.match(text(el), /id wikipedia/);
});

check("master toggle appears once there is more than one collapsible node", () => {
  const el = render([{ id: "a" }, { id: "b" }], { ...options, collapseFrom: 99 });
  assert.equal(el.querySelectorAll(".okf-nested-master").length, 1);
});

check("no master toggle for a flat map", () => {
  const el = render({ by: "claude/opus-5", at: "2026-07-29" });
  assert.equal(el.querySelector(".okf-nested-master"), null);
});

check("master toggle collapses and expands every node", () => {
  const el = render([{ id: "a" }, { id: "b" }], { ...options, collapseFrom: 99 });
  const master = el.querySelector(".okf-nested-master");
  const entries = () => [...el.querySelectorAll(".okf-nested-entry")];
  const collapsedCount = () =>
    entries().filter((n) => n.classList.contains("is-collapsed")).length;

  assert.equal(collapsedCount(), 0, "starts expanded");
  master.dispatchEvent(new dom.window.MouseEvent("click"));
  assert.equal(collapsedCount(), 2, "one click collapses both");
  master.dispatchEvent(new dom.window.MouseEvent("click"));
  assert.equal(collapsedCount(), 0, "clicking again expands both");
});

check("master toggle starts in the collapsed state when nodes are collapsed", () => {
  const el = render([{ id: "a" }, { id: "b" }], { ...options, collapseFrom: 0 });
  assert.ok(
    el.querySelector(".okf-nested-master").classList.contains("is-collapsed"),
  );
});

check("scalar types get their own classes", () => {
  const el = render({ count: 3, ok: true, missing: null });
  assert.ok(el.querySelector(".mod-number"));
  assert.ok(el.querySelector(".mod-boolean"));
  assert.ok(el.querySelector(".mod-empty"));
});

check("empty containers render as [] / {}", () => {
  assert.match(text(render({ a: [], b: {} })), /a \[\] b \{\}/);
});

check("depth limit falls back to a JSON preview", () => {
  const deep = { l1: { l2: { l3: { l4: "bottom" } } } };
  const el = render(deep, { maxDepth: 2, collapseFrom: 99 });
  assert.match(text(el), /\{"l4":"bottom"\}/);
});

check("circular values do not hang the renderer", () => {
  const cyclic = { name: "root" };
  cyclic.self = cyclic;
  assert.match(text(render(cyclic, { maxDepth: 10, collapseFrom: 99 })), /circular reference/);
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

check("re-rendering into the same element does not duplicate rows", () => {
  const el = dom.window.document.createElement("div");
  renderNestedValue(el, { by: "a" }, options);
  renderNestedValue(el, { by: "b" }, options);
  assert.equal(el.querySelectorAll(".okf-nested-entry").length, 1);
  assert.match(text(el), /by b/);
});

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
