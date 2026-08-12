import esbuild from "esbuild";
import process from "process";
import builtins from "builtin-modules";
import { copyFile, mkdir } from "fs/promises";
import { existsSync, readFileSync } from "fs";
import path from "path";

const banner = `/*
This is a generated file. Source: https://github.com/garylkz/obsidian-okf-utils
*/
`;

// production: minified build into the repo root (for release)
// install:    one-off build into the vault plugin folder
// (default):  watch build into the vault plugin folder
const mode = process.argv[2] ?? "dev";
const prod = mode === "production";

/** Where the local plugin folder lives, from the environment or `.okf-plugin-dir`. */
const PLUGIN_DIR_FILE = ".okf-plugin-dir";

/**
 * MSYS/Git-Bash hands out POSIX paths (`/c/Users/…`). Node on Windows reads
 * those as *relative*, which silently builds into a `c/Users/…` tree inside the
 * repo instead of the vault. Convert them back to a real Windows path.
 */
function normalizePluginDir(dir) {
  const msys = /^\/([a-z])\/(.*)$/i.exec(dir.trim());
  return msys ? `${msys[1].toUpperCase()}:/${msys[2]}` : dir.trim();
}

function resolvePluginDir() {
  const fromEnv = process.env.OKF_PLUGIN_DIR;
  const fromFile = existsSync(PLUGIN_DIR_FILE)
    ? readFileSync(PLUGIN_DIR_FILE, "utf8")
    : "";
  const raw = fromEnv || fromFile;

  if (!raw.trim()) {
    console.error(
      `No plugin folder configured. Set OKF_PLUGIN_DIR, or write the path into ${PLUGIN_DIR_FILE} (git-ignored):\n` +
        `  "<vault>/.obsidian/plugins/okf-utils" > ${PLUGIN_DIR_FILE}\n` +
        `Use "npm run build" instead to build into the repo root.`,
    );
    process.exit(1);
  }

  const dir = normalizePluginDir(raw);
  if (!path.isAbsolute(dir)) {
    console.error(
      `Plugin folder must be an absolute path, got "${dir}". A relative path builds into the repo, not the vault.`,
    );
    process.exit(1);
  }
  return dir;
}

// Dev builds write straight into the vault so Obsidian picks them up on reload.
const outDir = prod ? "." : resolvePluginDir();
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
