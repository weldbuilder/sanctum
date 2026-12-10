#!/bin/bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export SPOTIFY_KEYCHAIN_SERVICE="${SPOTIFY_KEYCHAIN_SERVICE:-spotify-local-first-connector}"

command -v node >/dev/null || { echo "Node.js 18+ is required: https://nodejs.org/" >&2; exit 1; }
[[ "$(uname -s)" == "Darwin" ]] || { echo "This script is for macOS. Use setup-windows.ps1 on Windows." >&2; exit 1; }

echo "Spotify Local-First Connector — macOS setup"
echo "Keychain service: $SPOTIFY_KEYCHAIN_SERVICE"
echo
read -r -p "Spotify Client ID: " CLIENT_ID
read -r -s -p "Spotify Client Secret (hidden): " CLIENT_SECRET
echo
read -r -p "Redirect URI [http://127.0.0.1:43821/callback]: " REDIRECT_URI
REDIRECT_URI="${REDIRECT_URI:-http://127.0.0.1:43821/callback}"

printf '%s' "$CLIENT_ID" | node "$ROOT/scripts/store-credential.mjs" client-id
printf '%s' "$CLIENT_SECRET" | node "$ROOT/scripts/store-credential.mjs" client-secret
printf '%s' "$REDIRECT_URI" | node "$ROOT/scripts/store-credential.mjs" redirect-uri
unset CLIENT_SECRET

echo
echo "Before continuing, confirm this exact redirect URI is registered in Spotify Developer Dashboard:"
echo "$REDIRECT_URI"
read -r -p "Press Enter to open Spotify authorization, or Ctrl-C to stop... " _
node "$ROOT/bin/spotify.mjs" auth
node "$ROOT/bin/spotify.mjs" status
echo "Setup complete."
