#!/usr/bin/env python3
"""
Rebuild the OKF Utils plugin into ALL live vaults dynamically detected.

Scans ~/Projects for Obsidian vaults (directories containing .obsidian/plugins/okf-utils/)
and rebuilds the plugin into each one. Falls back to a known list if ~/Projects
is not the right parent.

Uses native Windows paths for OKF_PLUGIN_DIR — esbuild mangles MSYS /c/...
and $HOME expansion into \\c\\... and silently falls back.

Usage:
    python scripts/rebuild-vaults.py [--projects-dir /c/Users/aina/Projects]
    python scripts/rebuild-vaults.py --check     # dry-run: list detected vaults
"""
import argparse
import subprocess
import sys
from pathlib import Path

# Known active vaults — used as fallback if auto-detection misses them,
# and documented in skills so the user can audit the set.
KNOWN_VAULTS = ["btw-docs", "smart_stowage", "olympus"]


def find_vaults(projects_dir: Path) -> list[Path]:
    """Find all directories under projects_dir that have .obsidian/plugins/okf-utils/."""
    plugin_subpath = Path(".obsidian/plugins/okf-utils/manifest.json")
    vaults = []

    if not projects_dir.is_dir():
        print(f"WARN: projects dir {projects_dir} does not exist", file=sys.stderr)
        return []

    for child in sorted(projects_dir.iterdir()):
        if not child.is_dir():
            continue
        if (child / plugin_subpath).is_file():
            vaults.append(child)

    # Ensure KNOWN_VAULTS are included even if auto-detection misses them
    for name in KNOWN_VAULTS:
        candidate = projects_dir / name
        if candidate.is_dir() and candidate not in vaults:
            if (candidate / plugin_subpath).is_file():
                vaults.append(candidate)
            else:
                print(
                    f"WARN: known vault '{name}' exists but plugin not installed there "
                    f"(.obsidian/plugins/okf-utils/ missing). Run install first.",
                    file=sys.stderr,
                )

    return sorted(set(vaults))


def to_windows_path(p: Path) -> str:
    """Convert a Path to a native Windows path string for OKF_PLUGIN_DIR."""
    # Path.as_posix() on Windows gives backslashes; we want forward slashes
    # which esbuild handles correctly as native Windows paths.
    s = str(p.resolve())
    # Ensure forward slashes (esbuild on Windows accepts these)
    return s.replace("\\", "/")


def main():
    parser = argparse.ArgumentParser(
        description="Rebuild OKF Utils plugin into all detected vaults"
    )
    parser.add_argument(
        "--projects-dir",
        default=str(Path.home() / "Projects"),
        help="Parent directory containing Obsidian vaults (default: ~/Projects)",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Dry-run: list detected vaults without building",
    )
    args = parser.parse_args()

    projects_dir = Path(args.projects_dir).expanduser().resolve()
    vaults = find_vaults(projects_dir)

    if not vaults:
        print("ERROR: No vaults with okf-utils plugin found.", file=sys.stderr)
        print(f"  Scanned: {projects_dir}", file=sys.stderr)
        print(f"  Expected plugin at: <vault>/.obsidian/plugins/okf-utils/manifest.json", file=sys.stderr)
        sys.exit(1)

    print(f"Found {len(vaults)} vault(s) with okf-utils installed:")
    for v in vaults:
        print(f"  - {v.name}")

    if args.check:
        print("\n(Dry run — no builds performed.)")
        return

    import os

    repo_root = Path(__file__).resolve().parent.parent

    # Use shell=True so MSYS PATH resolution works (npx, node, npm are found
    # via the MSYS bash environment, not via raw Windows CreateProcess).
    shell = (os.name == "nt")

    # Step 1: typecheck
    print("\n=== typecheck ===")
    result = subprocess.run(
        "npx tsc -noEmit -skipLibCheck",
        cwd=repo_root,
        shell=shell,
    )
    if result.returncode != 0:
        print("ERROR: typecheck failed — aborting build.", file=sys.stderr)
        sys.exit(1)

    # Step 2: test
    print("\n=== test ===")
    result = subprocess.run(
        "node scripts/smoke-render.mjs",
        cwd=repo_root,
        shell=shell,
    )
    if result.returncode != 0:
        print("ERROR: tests failed — aborting build.", file=sys.stderr)
        sys.exit(1)

    # Step 3: build into each vault
    for vault in vaults:
        plugin_dir = vault / ".obsidian/plugins/okf-utils"
        win_path = to_windows_path(plugin_dir)
        print(f"\n=== build {vault.name} ===")
        print(f"  OKF_PLUGIN_DIR = {win_path}")

        env = dict(os.environ)
        env["OKF_PLUGIN_DIR"] = win_path
        result = subprocess.run(
            "npm run install:vault",
            cwd=repo_root,
            env=env,
            shell=shell,
        )
        if result.returncode != 0:
            print(f"ERROR: build into {vault.name} failed.", file=sys.stderr)

    # Step 4: verify
    print("\n=== verify installed ===")
    for vault in vaults:
        main_js = vault / ".obsidian/plugins/okf-utils/main.js"
        manifest = vault / ".obsidian/plugins/okf-utils/manifest.json"

        issues = []
        if not main_js.exists():
            issues.append("main.js missing")
        else:
            # grep for okf-generated-chip (non-zero count expected)
            grep_result = subprocess.run(
                ["grep", "-c", "okf-generated-chip", str(main_js)],
                capture_output=True, text=True,
            )
            count = grep_result.stdout.strip()
            if count == "0":
                issues.append(f"okf-generated-chip not found in main.js (count={count})")

        if not manifest.exists():
            issues.append("manifest.json missing")
        else:
            grep_result = subprocess.run(
                ["grep", '"version"', str(manifest)],
                capture_output=True, text=True,
            )
            print(f"  {vault.name}: {grep_result.stdout.strip()}")

        if issues:
            print(f"  {vault.name}: ISSUES — {', '.join(issues)}")
        else:
            print(f"  {vault.name}: OK ✓")

    print("\ndone.")


if __name__ == "__main__":
    main()
