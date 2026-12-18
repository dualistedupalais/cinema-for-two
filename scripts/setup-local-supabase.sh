#!/usr/bin/env bash
# Starts the local Supabase stack and fills PUBLIC_SUPABASE_URL / PUBLIC_SUPABASE_KEY
# in .env.local. Safe to re-run.
set -euo pipefail

cd "$(dirname "$0")/.."

if ! docker info >/dev/null 2>&1; then
	cat >&2 <<'EOF'
Cannot access the Docker daemon.

The Docker service is installed, but the current shell is not in the `docker`
group (or the daemon is not running). Log out and back in, then run:

  groups | grep docker
  ./scripts/setup-local-supabase.sh
EOF
	exit 1
fi

echo "Starting Supabase (the first run downloads container images)..."
npx supabase start

echo "Reading local API URL and anon key..."
status_env="$(npx supabase status -o env | tr -d '\r')"

read_status() {
	# Accept both `KEY=value` and `export KEY=value`.
	printf '%s\n' "$status_env" | sed -n "s/^\(export \)\\{0,1\\}$1=//p" | tr -d '"' | head -n1
}

api_url="$(read_status API_URL)"
[ -n "$api_url" ] || api_url="$(read_status SUPABASE_URL)"
anon_key="$(read_status ANON_KEY)"
if [ -z "$anon_key" ]; then
	# Newer CLI versions call the public key PUBLISHABLE_KEY.
	anon_key="$(read_status PUBLISHABLE_KEY)"
fi

if [ -z "$api_url" ] || [ -z "$anon_key" ]; then
	echo "Could not read API_URL/ANON_KEY from 'supabase status -o env'." >&2
	exit 1
fi

if [ ! -f .env.local ]; then
	cp .env.example .env.local
fi

tmp="$(mktemp)"
awk -v url="$api_url" -v key="$anon_key" '
	/^PUBLIC_SUPABASE_URL=/ { print "PUBLIC_SUPABASE_URL=" url; next }
	/^PUBLIC_SUPABASE_KEY=/ { print "PUBLIC_SUPABASE_KEY=" key; next }
	{ print }
' .env.local >"$tmp"
mv "$tmp" .env.local

# Make sure both keys exist even if the file was hand-written without them.
grep -q '^PUBLIC_SUPABASE_URL=' .env.local || printf 'PUBLIC_SUPABASE_URL=%s\n' "$api_url" >>.env.local
grep -q '^PUBLIC_SUPABASE_KEY=' .env.local || printf 'PUBLIC_SUPABASE_KEY=%s\n' "$anon_key" >>.env.local

echo "Done. .env.local now points at $api_url (anon key written, not printed)."
echo "Start the app with: npm run dev"
