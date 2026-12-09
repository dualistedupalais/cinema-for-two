#!/usr/bin/env bash
# Regenerate Supabase database types, formatted for reproducible CI checks.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
target="$root/src/lib/supabase/database.types.ts"
tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT

npx supabase gen types typescript --local >"$tmp"
npx prettier --parser typescript <"$tmp" >"$target"
