#!/usr/bin/env bash
# Generates the deterministic e2e fixture: a visible timecode in every frame
# makes drift measurable on screenshots.
set -euo pipefail

out="${1:-tests/fixtures/test.mp4}"
mkdir -p "$(dirname "$out")"

ffmpeg -y -hide_banner -loglevel error \
	-f lavfi -i "testsrc=duration=120:size=640x360:rate=30" \
	-f lavfi -i "sine=frequency=440:duration=120" \
	-pix_fmt yuv420p -c:v libx264 -preset veryfast -c:a aac "$out"

printf 'Wrote %s\n' "$out"
