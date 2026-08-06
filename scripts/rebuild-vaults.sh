#!/usr/bin/env bash
# Rebuild the OKF Utils plugin into ALL live vaults dynamically detected.
# Delegate to the Python script for cross-platform vault discovery.
#
# Usage: bash scripts/rebuild-vaults.sh
#   (runs typecheck → test → build into every detected vault → verify)
#
# The Python script scans ~/Projects for vaults with .obsidian/plugins/okf-utils/
# Use NATIVE Windows paths — esbuild mangles MSYS /c/... and $HOME expansion.
set -euo pipefail
cd "$(dirname "$0")/.."
python scripts/rebuild-vaults.py "$@"
