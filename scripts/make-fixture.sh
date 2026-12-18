#!/usr/bin/env bash
# Generates the deterministic e2e fixture: a visible timecode in every frame
# makes drift measurable on screenshots. Safe to re-run.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
out="${1:-$root/tests/e2e/fixtures/sample.mp4}"
duration="${2:-120}"
mkdir -p "$(dirname "$out")"

if ! command -v ffmpeg >/dev/null 2>&1; then
	echo "ffmpeg is required to generate $out" >&2
	echo "Install ffmpeg or create the H.264 + AAC fixture manually." >&2
	exit 1
fi

ffmpeg -y -hide_banner -loglevel error \
	-f lavfi -i "testsrc=duration=$duration:size=640x360:rate=30" \
	-f lavfi -i "sine=frequency=440:duration=$duration" \
	-pix_fmt yuv420p -c:v libx264 -preset veryfast -c:a aac -movflags +faststart "$out"

printf 'Wrote %s\n' "$out"
