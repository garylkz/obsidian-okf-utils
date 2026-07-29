import esbuild from "esbuild";
import process from "process";
import builtins from "builtin-modules";
import { copyFile, mkdir } from "fs/promises";
import { existsSync } from "fs";
import path from "path";

const banner = `/*
This is a generated file. Source: https://github.com/garylkz/obsidian-okf-properties
*/
`;

// production: minified build into the repo root (for release)
// install:    one-off build into the vault plugin folder
// (default):  watch build into the vault plugin folder
const mode = process.argv[2] ?? "dev";
const prod = mode === "production";

// Dev builds write straight into the vault so Obsidian picks them up on reload.
// Override with OKF_PLUGIN_DIR to target a different vault.
const vaultPluginDir =
  process.env.OKF_PLUGIN_DIR ??
  "C:/Users/aina/Projects/btw-docs/.obsidian/plugins/okf-nested-properties";

const outDir = prod ? "." : vaultPluginDir;
const outfile = path.join(outDir, "main.js");

if (!existsSync(outDir)) {
  await mkdir(outDir, { recursive: true });
}

/** Keep manifest.json and styles.css beside main.js so the plugin loads. */
async function copyAssets() {
  if (path.resolve(outDir) === path.resolve(".")) return;
  await Promise.all([
    copyFile("manifest.json", path.join(outDir, "manifest.json")),
    copyFile("styles.css", path.join(outDir, "styles.css")),
  ]);
}

const context = await esbuild.context({
  banner: { js: banner },
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian",
    "electron",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr",
    ...builtins,
  ],
  format: "cjs",
  target: "es2018",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  outfile,
  minify: prod,
  plugins: [
    {
      name: "copy-assets",
      setup(build) {
        build.onEnd(copyAssets);
      },
    },
  ],
});

if (prod || mode === "install") {
  await context.rebuild();
  await context.dispose();
  console.log(`built — output: ${outfile}`);
  process.exit(0);
} else {
  await context.watch();
  console.log(`watching — output: ${outfile}`);
}
