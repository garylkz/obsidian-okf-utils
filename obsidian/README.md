# OKF Utils (Obsidian plugin)

The Obsidian plugin for working with [Open Knowledge Format](https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/okf/SPEC.md) vaults. Named for the collection it's meant to grow into; part of the OKF Utils repo.

## Nested property rendering

Renders **nested frontmatter** — objects, and lists of objects — as a readable tree in the Properties panel, instead of the JSON one-liner Obsidian shows today:

```
review   {"by":"claude/opus-5","at":"2026-07-28T16:20:00"}
```

becomes

```
review
2 keys ▸            ← click to expand
by: claude/opus-5
at: 2026-07-28T16:20:00
```

Rows are plain text with no indentation of their own — see [Styling](#styling) for the snippet that indents nested levels.

Built for OKF v0.2 vaults, whose `generated` and `sources` fields are nested by spec, but it applies to any nested frontmatter. Those two have dedicated renderers (chips and pills); everything else gets the tree.

## Why

Obsidian's Properties panel has no widget for nested maps. The [feature request](https://forum.obsidian.md/t/properties-bases-support-multi-level-yaml-mapping-of-mappings-nested-attributes-nested-properties/63826) has been open since July 2023 with no official commitment, and the documented advice is to view nested properties in Source mode. That pushes vaults toward flattening their frontmatter, which is lossy for every other consumer — agents, Dataview, static site generators — all of which handle nested YAML natively.

## What it does

- Objects render as key/value rows; lists render with 1-based indices.
- Nested children are collapsible, and start collapsed past a configurable depth.
- String values render as markdown, so `"[Title](https://…)"` becomes a clickable link.
- Empty containers show inline as `{}` / `[]`; cycles and runaway depth are guarded.
- The `generated` object renders as value-only chips (actor, timestamp); `sources` renders as clickable pills labelled by title.
- Flat values are untouched — `tags`, `aliases`, dates and text keep their native widgets.

## Styling

The shipped stylesheet covers **only** the `sources` pills and `generated` chips, in Obsidian's own CSS variables so both themes follow along. Everything else — the nested tree, its keys, values and carets — is deliberately unstyled and inherits your theme.

The markup carries structural `okf-*` class names throughout, so a vault CSS snippet can style the tree or override the pills:

| Class | What it marks |
|---|---|
| `.okf-nested` / `.okf-nested-tree` | Wrapper and tree root |
| `.okf-nested-list` / `.okf-nested-entry` | One container level, one row |
| `.okf-nested-body` | A container entry's children — the indent hook |
| `.okf-nested-key` / `.okf-nested-index` | Object key, list index |
| `.okf-nested-value` | Value, plus `.mod-string` / `.mod-number` / `.mod-boolean` / `.mod-date` / `.mod-empty` |
| `.okf-nested-toggle` / `.okf-nested-root-toggle` | Collapse carets |
| `.okf-nested-placeholder` / `.okf-nested-summary` | Count rows ("3 items") |
| `.okf-source-pill` / `.okf-generated-chip` | Sources pills, generated chips — the styled ones |

Nesting has no visual indent without a snippet; `.okf-nested-body > .okf-nested-list { padding-left: 8px }` restores it.

## What it does not do

**Rendering only.** Nested values are read-only here; edit them in Source mode. If you want in-panel editing of nested properties, use [mnaoumov/obsidian-nested-properties](https://github.com/mnaoumov/obsidian-nested-properties), which is a fuller implementation.

## Caveat: internal API

Obsidian exposes no public API for property widgets. This plugin registers into `app.metadataTypeManager.registeredTypeWidgets` and patches `getTypeInfo`, both **internal and unofficial** — a future Obsidian release can change them without notice.

Failure is designed to be boring: the internal shape is feature-detected on load, every patched path is wrapped, and any problem degrades to Obsidian's stock rendering plus a single notice. It should never break the Properties panel.

## Settings

| Setting | Default | Purpose |
|---|---|---|
| Render nested properties | on | Master switch; off restores stock rendering |
| Start collapsed | on | Each nested property shows as one count row ("3 items") until clicked |
| Collapse from depth | 1 | Once open, the depth at which children start collapsed. 0 keeps every level folded until clicked |
| Maximum depth | 10 | Past this, values show as a truncated JSON preview |
| Render string values as markdown | on | Makes links inside values clickable |
| Capitalize keys | on | Shows `last_modified` as "Last modified" and `id` as "ID" — display only |
| Debug logging | off | Logs widget routing to the console |
| Render sources as pills | on | Shows `sources` as clickable pills labelled by title; clicking opens the source URL |
| Render generated as chips | on | Shows `generated` as value-only chips (actor, timestamp) instead of a key/value tree |

## Development

```bash
npm install
npm test              # headless renderer checks (jsdom)
npm run dev           # watch build into the vault plugin folder
npm run install:vault # one-off build into the vault plugin folder
npm run build         # typecheck + minified build into obsidian/
```

`dev` and `install:vault` need to know where your vault's plugin folder is. Set it once in a git-ignored `.okf-plugin-dir` file (inside `obsidian/`), or pass `OKF_PLUGIN_DIR` in the environment:

```bash
echo "<vault>/.obsidian/plugins/okf-utils" > .okf-plugin-dir
```

`npm run build` ignores both and writes into `obsidian/`.

`src/render.ts` is pure DOM with no Obsidian imports, which is what makes `npm test` possible without a running Obsidian. `src/widget.ts` holds everything that touches internal APIs.

## Install

Not in the community plugin directory. Copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/okf-utils/`, then enable it under Settings → Community plugins (Restricted Mode must be off).

## License

MIT
