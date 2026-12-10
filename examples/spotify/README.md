# Spotify

Lets your companion see what you are listening to and change what plays, through Spotify's Web API. It runs a small
third-party connector (the Spotify Local-First Connector 1.1.3, MIT, no dependencies) as a local tool server, the same
way the browser seat does, and works on Linux, macOS and Windows.

**Read the risks at the end before you switch it on.**

## What the companion gets

Four tools. A change is a dry run (it shows what it would do) unless the call sets `execute: true`. That is the
companion's choice, not a lock: it can pass `execute: true` in one step, with no preview (see the risks).

| Tool | What it can do | Can it change anything? |
|---|---|---|
| `spotify_read` | your profile, what is playing now, recent and top listening, saved tracks and albums, devices, the queue, search, album and artist pages, your playlists and their items | No |
| `spotify_playback` | play, pause, resume, next, previous, seek, volume, shuffle, repeat, move playback to another device, add to the queue | Yes: what is playing, on which device |
| `spotify_library` | check, save and remove tracks, albums, episodes and shows in your library | Yes: your saved items |
| `spotify_playlist` | list items, create, rename, change the description or privacy, add, remove, reorder, replace, de-duplicate and merge playlists you own or share | Yes: your playlists, including overwriting one |

The connector's own list of commands and limits is `connector/OPERATIONS.txt`. It cannot play audio itself: it
controls a Spotify app that is already open on one of your devices.

## What Spotify requires

- A Spotify developer app with the Web API on: <https://developer.spotify.com/dashboard>. Create one, add this exact
  redirect URI (scheme, host, port, path, no trailing slash) and save: `http://127.0.0.1:43821/callback`
- Spotify currently requires the owner of such an app (you) to have **Premium**.
- Keep the Client ID and Client Secret to hand. Never paste them into the chat or into `.mcp.json`.

## 1. Store your app's details

The connector keeps the Client ID, Client Secret, redirect address and sign-in token in one place per system:
the macOS Keychain, a Windows file encrypted for your Windows user, and on Linux a plain file (below). Run these
from the Sanctum folder.

**macOS:** `bash examples/spotify/connector/scripts/setup-macos.sh`. It asks for the three values (the secret is
hidden), then goes straight on to sign-in (step 2), so read that first.

**Windows (PowerShell):** `Set-ExecutionPolicy -Scope Process Bypass`, then
`.\examples\spotify\connector\scripts\setup-windows.ps1`. Same as macOS: it signs you in at the end.

**Linux:** run this from the Sanctum folder. It is written for bash (in zsh, `read -p` means something else: type `bash`
first, then run it).

```bash
S=examples/spotify/connector/scripts/store-credential.mjs
read -r -p "Client ID: " V;               printf '%s' "$V" | node $S client-id
read -r -s -p "Client Secret (hidden): " V; echo; printf '%s' "$V" | node $S client-secret
printf '%s' "http://127.0.0.1:43821/callback" | node $S redirect-uri
unset V
```

The details go in `~/.config/spotify-local-first-connector/credentials.json` (under `$XDG_CONFIG_HOME` if you set
it), in a folder created with mode 0700 and a file with 0600. That is outside Sanctum's `data/` folder on purpose:
Sanctum's docs tell you to back `data/` up, and this file must not travel with it. **Keep that folder out of any
backup you share and out of any folder that is synced or committed.** To keep it somewhere else, put
`SPOTIFY_CREDENTIAL_DIR=/your/private/folder` in front of every command in steps 1 and 2 (an `export` does not follow
you into another terminal or SSH session) and set the same value in the `env` of step 3.

**Nothing in that file is encrypted.** A key stored next to the file would protect nothing, so the file is exactly as
sensitive as a password: whoever can read it can use your Spotify as you. The connector refuses to read it if group or
others can, if it is a link or not an ordinary file you own, or if its folder can be written by others, and says the
`chmod` that fixes it.

## 2. Sign in (you, once)

```bash
node examples/spotify/connector/bin/spotify.mjs auth
```

This (macOS and Windows: the setup script does it for you) prints a Spotify address, tries to open your browser, and
waits up to five minutes for Spotify to send you back to `127.0.0.1:43821`. You review and approve the permissions
yourself. **Do this yourself, in your own browser. The companion is never given your Spotify password, and should
not run this command.** When the page says "Spotify connected", check with
`node examples/spotify/connector/bin/spotify.mjs status`: it should show `configured: true` and your profile.

**On a machine with no browser (a server over SSH).** The connector cannot open a browser there; it prints the
address (on stderr) and keeps listening. If something else already uses port 43821 it says so and stops. Spotify sends your browser back to `127.0.0.1:43821`, which on your own
computer is the wrong machine, so forward that port to the server. From your own computer:

```bash
ssh -L 43821:127.0.0.1:43821 you@your-server
```

and run the `auth` command in that SSH session (if you chose your own folder, with `SPOTIFY_CREDENTIAL_DIR=...` in front,
as in step 1). Then open the printed address in a browser on your own computer,
sign in to Spotify and approve. The page opens `127.0.0.1:43821` on your computer; the forward carries it to the
connector, which stores the token. If five minutes pass first, run `auth` again. (If your redirect address uses a
different port, forward that port.)

## 3. Add it to `.mcp.json`

Copy the `spotify` object from `mcp.example.json` into the `mcpServers` object of the `.mcp.json` in the Sanctum
folder (see [docs/CONFIGURATION.md](../../docs/CONFIGURATION.md), section 9), replace `/ABSOLUTE/PATH/TO/sanctum`
with this checkout's path, and keep the other servers you have.

**Linux and macOS** (as in `mcp.example.json`; the Keychain and the default Linux folder need no setting):

```json
"spotify": {
  "command": "node",
  "args": ["/ABSOLUTE/PATH/TO/sanctum/examples/spotify/connector/mcp/server.mjs"]
}
```

If you chose your own Linux folder in step 1, add `"env": { "SPOTIFY_CREDENTIAL_DIR": "/your/private/folder" }`.
Leave `SPOTIFY_ACCESS_TOKEN` unset in the environment Sanctum runs in: the connector's hosted "bearer" mode reads it,
and when it is present the local server ignores everything you stored.

**Windows** (backslashes doubled in JSON):

```json
"spotify": {
  "command": "node",
  "args": ["C:\\ABSOLUTE\\PATH\\TO\\sanctum\\examples\\spotify\\connector\\mcp\\server.mjs"]
}
```

If Sanctum cannot find `node`, give the full path to it as `command`. Do not put the Client Secret or any token in
this file.

## 4. Restart and check

Restart Sanctum so it reads `.mcp.json`. In **Settings, Status, MCP servers**, `spotify` should show as connected
(on Codex that panel is empty even when the server works). Open Spotify on a phone or computer, start a song, and
ask the companion what is playing. Spotify only lets the connector control a device that is awake: if the device is
missing, start any song on it and leave it playing.

## Switching it off

Remove the `spotify` entry from `.mcp.json` and restart: the companion has no Spotify tools. To end the access
completely, also remove the app's access under Apps at <https://www.spotify.com/account/apps/>, and delete the stored
details (the Linux folder from step 1, the Keychain items under `spotify-local-first-connector`, or
`%APPDATA%\spotify-local-first-connector`).

## The risks, in plain words

- **The companion can change your Spotify.** It can start and stop playback on your devices, change your library, and
  rename, reorder, overwrite or merge your playlists. The worst single calls:
  - `playlist replace` overwrites a playlist's whole contents with the list it is given.
  - `playlist merge` rewrites the destination playlist (the source's items appended, optionally de-duplicated).
  - `playlist remove` takes out **every** occurrence of each track named.
  - `playlist dedupe` rewrites a playlist without its repeated tracks.
  - `library remove` un-saves tracks, albums, episodes or shows.
  - `playlist update` with `public: true` makes a private playlist **public**, for anyone to see.

  None of these can be undone from here.
- **"Dry run first" is a request to the model, not a lock.** The connector only changes things when the call says
  `execute: true`, but the companion makes that call, and can make it in one step with no preview. The tool
  descriptions ask it to preview first and wait for your approval; a model that is confused or has been fed bad text
  can still send `execute: true`. Sanctum's **Outside tools** permission (Settings → Permissions) covers this connector: switched off, the connector is not started at all; switched on, each call leaves a receipt on Claude (the tool and the names of its arguments), while on Codex and dsh the app cannot stop a single call. It does not judge what a call does.
  If you would not let it do something, do not connect it.
- **The companion can read the token file.** Sanctum does not gate file reads, and the file is readable by anything
  running as you. With its shell the companion could also run the connector's command line itself with `--execute`,
  which no permission for outside tools would cover. Treat connecting this as giving the companion your Spotify.
- **What the token allows.** Lasting control of your playback, library and playlists, until you revoke the app's access
  in your Spotify account (<https://www.spotify.com/account/apps/>, remove your app). The macOS Keychain and the Windows store are just as readable by processes running as you; the Linux file is
  weaker only against someone who has the disk or a backup.
- It can only reach what the permissions you approved in step 2 allow: playback, listening history, your playlists
  and your saved library. It cannot follow people, upload covers, or play audio.

## What this folder is

`connector/` is the Spotify Local-First Connector 1.1.3, third-party code under the MIT licence (`connector/LICENSE`,
credited in [THIRD-PARTY.md](../../THIRD-PARTY.md)), carried here because it has no download address to fetch it
from. Only what the local path needs is here: the connector's hosted mode (the server for claude.ai, its Docker and
host files) is **not included**, and `connector/OPERATIONS.txt` still mentions it in two lines. `carried.json` lists
every file with the checksum of the original, and `scripts/spotify-recipe.test.mjs` checks them.

What differs from the original, each file marked at the top (`carried.json` lists them):

- `src/file-store.mjs` (new) and a two-line change in `src/credential-store.mjs`: on Linux and other systems with
  no Keychain or DPAPI the connector used to stop with an error; now it uses the file described in step 1. macOS and
  Windows are unchanged.
- `src/oauth.mjs`: sign-in prints the address, keeps waiting when no browser opens, and says so when its port is busy.
- `mcp/server.mjs` and `src/cli.mjs`: a value that starts with a dash (an album called "-ish") is passed as
  `--name=value`, so it can never be read as a flag such as `--execute`.
- `src/client.mjs`: the "not configured" messages name the store in use instead of always saying Keychain.

The connector's tests run with Sanctum's (`npx vitest run examples/spotify`), or alone with `node --test` inside
`connector/`. None of them reaches Spotify.
