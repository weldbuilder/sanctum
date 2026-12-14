# An external runtime provider (preview)

- A fourth provider, `external`, hands turns to a companion runtime that runs on its own, over the contract in `docs/EXTERNAL-RUNTIME.md`. It is off unless `sanctum.yaml` sets `agent.provider: external` with `agent.external.preview: true` and `agent.external.url`; the token goes in `.env` (`SANCTUM_RUNTIME_TOKEN` unless `agent.external.token_env` names another). It fails closed: with the flag, address or token missing, it stays on `external`, says why in the log and in the thread, and keeps messages until it is fixed. It never switches to Claude.
- On it, the runtime owns the conversation: threads and messages here are a display copy, and the runtime's threads come in at start and live as the runtime sends them (`events`). A message sent while the runtime is away stays in the thread, marked not sent, and goes under the same id when it answers, from the app or the owner's Telegram or Discord conversation. A message sent during a reply goes into that reply when the runtime can steer. Stop keeps the partial reply. Usage the runtime reports shows on the context meter and in the usage log.
- Optional settings: `call_timeout_seconds` (60), `cancel_grace_seconds` (10), `display_search` (off).

Nothing to edit. Claude, Codex and dsh installs see no change.

---

# Skills and commands reach Claude as text only

- Before each Claude run the app now copies the home's `.claude/skills/` and `.claude/commands/` into its own data folder (`data/home-plugin/.claude`) and hands Claude that copy instead of the home's `.claude`. Skills and slash commands work as before and keep their names.
- Nothing in a skill or command runs by itself any more: inline shell in them is switched off and broken in the copy. A skill that relied on inline shell now shows the command as text.
- A skill's or command's frontmatter is rewritten in the copy to the keys that describe it (`name`, `description`, `when_to_use`, `argument-hint`, `arguments`, `user-invocable`, `disable-model-invocation`, `version`, `paths`, `context`, `agent`). `hooks`, `allowed-tools`, `shell`, `model` and `effort` are dropped. A description with a colon in it, which strict YAML refuses, is now kept.
- A skill or command whose file or folder name holds anything but letters, digits, spaces, `.`, `_` and `-` is left out, with one warning. Rename it to bring it back.
- Everything else in the home's `.claude` is ignored: `hooks/hooks.json`, `agents/`, `output-styles/`, `themes/`, `monitors/`, `bin/`, `.claude-plugin/`, `settings.json`, `.mcp.json`, `.lsp.json`. If your home has any of them, the first run logs one warning naming them and `npm run doctor` shows a WARN. Skill folders whose names start with `_` are left out, and so are links.
- With the shipped `agent.cwd: "."` the repository's own `.claude/CLAUDE.md` and `.claude/skills/` folders (all `_`-prefixed: `_skin-design/`, `_fenced/`) no longer reach the companion; only the skills `README.md` does. To keep a skill folder of your own from the companion, give it a `_` prefix.
- The Claude CLI no longer gathers a git status of the home at the start of a session, and its built-in commit and pull request instructions are off. Harness children run git with `core.fsmonitor`, `log.showSignature` and implicit bare repositories off and optional index writes skipped.
- A Write or Edit into a `.git` folder (or of a file named `.git`) inside the home is now a shell action: refused while Shell is off, receipted while it is on.
- If your data folder sits inside the companion's home (a tenant whose `agent.cwd` holds its own `data/`), Claude runs now get no skills or commands until you move it out; the log says so once.

Nothing to edit. docs/CONFIGURATION.md, "What a Claude run takes from the home's `.claude`", has the details.

---

# The Library reads EPUB books

- The `library` plugin now takes `.epub` books (up to 30 MB) as well as `.txt` and `.md`. EPUB needs **Python 3 on the machine** (`python3`, `python`, or `py -3` on Windows; standard library only, nothing to install). Without it, an EPUB is refused with a sentence and text books work as before. PDF is not supported.
- The text of an EPUB is read by a script in the plugin folder, `plugins/library/parse-ebook.py`, with limits on time (30 seconds), size and entries, and on Linux on memory (512 MB; macOS does not enforce that limit and Windows has none). This reader leaves out pictures, shows footnote marks as plain numbers after the word, sets tables as lines of text, shows a file that holds several chapters as one, and in a nested table of contents may label a chapter with its part's name. In person mode the plugin's digest changes, so ratify it again.

# A permission for outside tools

- Tools from the servers you list in `.mcp.json` (every entry except the Mind's own and the browser seat, whatever it is called) used to run with no receipt and no switch. They now have one: **Outside tools**, a row in Settings, Permissions, like the others. It is on by default, so nothing changes until you turn it off or put the app in Guard mode; an older install gains the row at the next start with no step from you.
- On Claude every outside tool call leaves a receipt (the tool and the argument names, never the values), and with the switch off the servers are not started. Codex and dsh talk to those servers themselves, so the app cannot stop single calls: with the switch off they are not given your servers at all (from their next turn); with it on, dsh's calls are recorded after they ran and Codex's are not receipted. Servers in Codex's own `~/.codex/config.toml` are outside this switch. docs/CONFIGURATION.md, "Permissions and the consent gate", has the table.
- Your companion can ask for a window with `res ask outside_tools 30`.

Nothing to edit.

---

# The companion's door into plugins

- Your companion can now use a plugin that has `internal` routes: `res plugin <id> <METHOD> </path> ['<json>' | file.json]` calls that plugin's internal routes and nothing else. Writes (`POST`, `PUT`, `PATCH`, `DELETE`) go through the same `agent.app_write` switch and consent gate as the companion's other writes; reads do not. `res help plugin` tells the companion how.
- Nothing ships that uses it yet, so there is nothing to turn on. A plugin of your own that returns an `internal` router from `routes.mjs` is now reachable by the companion, so read its internal routes as you would any write access you give it: a plugin's server code is fully trusted, only `POST`, `PUT`, `PATCH` and `DELETE` are gated by `app_write` (a `GET` or `HEAD`, or a handler registered with `all` or `use`, is not), and the web, Telegram, Discord, Google and voice permissions are not consulted for what a route does. The fallback brain (no shell) cannot call it. docs/PLUGINS.md, "The companion's door", has the rules and an example.

Nothing to edit.

---

# The Library page

- The `library` plugin now has its page: a Library tab in the rooms layout with a shelf, a reader, bookmarks and margin notes. It is off until you name it in `plugins.enabled` (or turn it on in Settings, and ratify it in person mode). Books live in `data/library/`, next to the database.
- The page is built from `plugins-src/library/` into `plugins/library/ui/index.html`, which is committed: nothing to build to use it. `npm run build:library` rebuilds it after you change the sources. `npm install` now also installs Svelte and its Vite plugin, for that build only.

Nothing to edit.

---

# Plugin pages as tabs

- A plugin whose manifest has `ui: { tab, icon }` and a `ui/index.html` now gets a tab in the rooms menu, after the built-in rooms and ahead of Settings. Its page is served at `/plugins/<id>/ui/` and opens in a frame. Before this the `ui` field was accepted and ignored, so a plugin that already carries one gets a tab the next time it is enabled and has the page; one without `ui/index.html` gets no tab and one warning in the log.
- The page runs on the app's own address with your signed-in session: the same trust the plugin's server code already has. Read a plugin's `ui/` folder as you would its `routes.mjs`. Only a signed-in person is served, only a plugin that is on and working, and with `plugins.trust: person` only the ratified copy (a file changed after ratification is not served until you ratify again). Details are in `docs/PLUGINS.md`.
- Turning a plugin off in Settings removes its tab. There is no separate "What shows" switch for it yet, and the Custom layout does not show plugin tabs.
- The rooms service worker now leaves `/plugins/` alone (its cache name moved to `sanctum-shell-v33`). Run `npm run build`.

Nothing to edit.

# The Screening Room

- A new app in the Custom layout, Screening, for watching a film or episode on your own service while your companion reads the subtitles in step with you. You paste the subtitles (or pick an `.srt` or `.vtt` file) with a title, and set the position to match your screen; Sanctum keeps the cues and a clock, and your companion can read what has been said so far and never anything after the clock. That limit is in the code that reads the cues, not in a prompt; your companion can also move the clock while `agent.app_write` is on.
- Subtitles come only from you, up to 1 MB each. Nothing is fetched from the internet, and the cues stay in your database.
- Your companion has `res screening` (state, scene, since, start, pause, seek; `res help screening`). Starting, pausing and seeking go through the same app-write switch as its other writes (`agent.app_write`, or Settings, permissions); reading does not. Your own controls in the app do not need it.
- A new table, `screenings`, is created at the next start (`migrations/007_screenings.sql`). Only one screening is kept at a time: loading another replaces it, and "End this screening" removes it.
- Not in this step: your companion speaking up on its own while you watch, following what your phone is playing, and videos kept in the house. The rooms layout has no Screening page.
- Run `npm install` and `npm run build`, then restart.

Nothing to edit.

# The Story Shelf

- A new app in the Custom layout, **The Shelf**: choose-your-own-path books your companion writes and runs. They shelve a book (a title, a genre and its bible), you tap Begin, they write a scene with choices, you make one move (a choice or your own words), and the next scene answers it. Every book keeps its place. This first part has words and choices only: no covers, pictures, state cards or table talk under the page yet.
- Your companion writes with `res shelf ...` (`res help shelf`), through `/api/internal/shelf` (writes behind `agent.app_write`); you read and move through `/api/story-shelf`. A page turn is a turn in its own thread, "The Story Shelf", which sits under Archived in the thread lists. docs/CONFIGURATION.md, "The Story Shelf", has the routes and limits.
- The database gains two tables at start (`story_books`, `story_pages`). Run `npm install` and `npm run build` as usual.

What to add: the skill that tells your companion how a book is written. If their home folder was made before this version, copy `companion-home/.claude/skills/story-shelf/` into their home's `.claude/skills/` (and `companion-home/.agents/skills/story-shelf/` into `.agents/skills/` for Codex). Without it they still get the verbs from `res help shelf` and every page turn.

# The Custom layout

- A second way into Sanctum, beside the painted rooms: the Custom layout (a lock screen, a home screen, an app drawer, Messages, Settings and a few games), served at `/p/`. It is the Aerie project's phone front end (Apache-2.0, credited in NOTICE) running against your Sanctum. Choose it in Settings, Look, "Layout"; the Custom layout's own Settings has "Use the rooms layout" to come back. The choice is `ui.layout` (`rooms` or `phone`, default `rooms`) in your preferences.
- Nothing changes for you until you choose Phone. Two deliberate changes for everyone: an `/api/...` address that does not exist now answers `404` with `{"error":"not_found"}` instead of the rooms page with a 200, and the rooms service worker leaves `/p/` alone (its cache name moved to `sanctum-shell-v32`).
- The Custom layout is one companion only: with `tenants:` set (a household or a host per person) the choice is not offered, `ui.layout` always reads `rooms` and cannot be saved there, and `/p/` says so. This first step carries Messages (history, send, streamed replies, reactions, regenerate, delete, search, threads, slash commands), the settings and look-and-feel, and the single-player games. Not yet there: voice notes and calls, the GIF picker (a GIF the companion sends does show), PDFs, statuses, weather, notes, Spotify, the desktop layout, push, export. (Each thread's Model picker is there.) Wallpapers, custom emoji and your own picture stay on each device for now: they are never sent to Sanctum, and a second device cannot change them.
- Run `npm install` and `npm run build`: there is a new workspace, `packages/phone`, and its build goes to `packages/phone/build`.

Nothing to edit.

# Coming from the first packet

The first version of this starter used a flat home folder: `AGENTS.md`, `IDENTITY.md`
and `TALKING-TO-ME.md`. If that is what you are running and it works, you can stay on
it for Terminal use. You need the three-layer layout only for the app, or if your
companion keeps slipping into a coding-assistant voice.

To move over, inside your existing home folder:

1. Make two folders: `identity` and `config`.
2. Copy `identity/profile.md`, `identity/companion.md`, `config/codex-base-prompt.md`,
   `config/dsh-base-prompt.md` and `start.sh` from this starter's `companion-home` into them. `start.sh` goes in
   the top of the home folder.
3. Move your words across:
   - From `IDENTITY.md`: "Who I am", "What I care about", the drift signals and "What
     I'm building toward" go into `identity/companion.md`. The example lines go under
     "How they sound" in `identity/profile.md`.
   - From `TALKING-TO-ME.md`: everything goes into `identity/profile.md`, under "How to
     talk to me" and "Things about my life that matter".
4. Replace `AGENTS.md` with the one from this starter. It now holds only the rules of
   the folder, because identity has its own files.
5. Keep `HANDOFF.md`, `journal/` and `archive/` exactly as they are.
6. Once it works, delete the old `IDENTITY.md` and `TALKING-TO-ME.md`.

Wake them with `bash start.sh` from now on, instead of plain `codex`.

---

# Coming from the old Discord setting

Before the lanes, Discord was one setting: `discord: { enabled: true, owner_user_id: "..." }`.
That still loads (the old key is read as `owner.user_id`, with one warning), but three things
are different, and one of them stops replies until you act.

**1. Every reply is blocked until you make the lists.** Everything she says on Discord now
passes a word gate first, against a private list of words and names you write. If the list
does not exist, the gate fails closed: nothing is sent, and the app says so (a loud line in
the log at start, and one system line in the daily thread: once per start per daily thread,
so restarting the app the same day does not repeat it). To fix it, run:

```bash
npm run setup
```

It sees that Discord is already on (in `sanctum.yaml`, or by the Discord toggle in Settings:
the wizard reads either), asks for your owner channel, and creates a private
folder (by default `sanctum-private`, beside your companion's home, never inside it) with
`words.txt`, `names.txt` and `exclusions.txt`. **The entries in them are made up.** Open each
file and replace them with your own, and keep the folder private. Replies start again as soon
as `words.txt` exists, even with the example entries in it, and there is no restart. Those
examples are made up and protect nothing of yours, so replace them straight away.

**2. The owner lane is one channel.** Set `discord.owner.channel_id` to the one channel
(in a server only you are in). Only you, in that channel, reach her as the owner. Everyone
else in that channel, and every bot, is ignored. Her replies there live in one thread,
`discord-owner-<hash>`; if you already have a Discord thread for that channel, she keeps
using it instead of making a second. She no longer answers you inside "your most recent web
thread" from a guild channel, and direct messages are not handled.

**3. Other servers are the public lane, and it is off.** Pairing codes and the old
allowed-user and allowed-guild settings no longer let anyone in. To open a public server
(later, one stage at a time), set `discord.public.enabled: true` and list the server in
`discord.public.guild_ids`; she answers only when mentioned. Read `docs/DISCORD-PLAN.md`
first. `discord.paused: true` closes it in one change.

Two things follow from that. A public message is one isolated, read-only run with no memory
and no web thread; it is recorded in a file per channel under `data/discord/public/` that
nothing reads back. And **the ignore rules you set through the Rules API (ignored users,
channels and servers) no longer apply**: nothing reads them. **The pairing and rules screens are gone** from
Settings, and so are their routes (`/api/discord/pairings`, `/api/discord/rules`), the allowed-user,
allowed-guild and require-mention settings, and the pairing code service: none of them admitted anyone any more. **The exclusions file replaces
them**: put `user:<id>`, `thread:<id>` or `channel:<id>` lines in `exclusions.txt` in the
private folder. The owner-id field in Settings stays. Server, channel and user context you wrote in the old
rules is still read into the owner lane's prompt (from the `discord.rules` setting or `data/discord-rules.json`), but nothing
edits it now. If that file is missing or has a line she cannot read, the public lane stays
silent until it is fixed.

A reply the gate withholds is no longer saved in the thread or handed to memory.

`discord.deferMaxAgeMs` is no longer a Settings value (removed): `PUT /api/discord/settings` does not write it and `GET` does not return it. The clock is `discord.deferral_hours` in `sanctum.yaml` (1 to 48, default 24). A value already in your settings database still wins, with a warning, until you clear it.


**A `re:` line that loaded before may not load now, and then every outgoing message is
blocked.** Pattern lines are checked harder at load: a pattern is refused if it matches the
empty string anywhere in a set of ordinary short messages (a lookahead that happens to sit
there), or if it matches any single printable ASCII character on its own (`\.`, `,`, `'`,
`p`, `\d`, `(?=x)`). They would flag nearly everything she writes. A list with such a line
fails the same way a broken list always has: the gate fails closed, nothing is sent, and the
app says so in a boot warning naming the line. Narrow the pattern (a phone number such as
`\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b` still loads) or delete the line, and it recovers with
no restart.

**Public Discord on dsh needs an API key in the environment.** A public run now has its own
empty dsh home, made inside the run's temp folder and removed after it, instead of yours:
dsh applies your home's `cordis.patch.yml` files before the run's own settings, and a patch
there could switch tools back on. So a DeepSeek account sign-in kept in your dsh home does
not reach a public run. Put the route's key in `.env` (`DEEPSEEK_API_KEY`, or the variable
named by `agent.dsh.api_key_env`). Without it the public lane is silent and the log says so
once; the owner lane and everything else are unaffected.

**The Discord queues are kept in the database now.** `migrations/003_discord_queues.sql` adds four tables
(`discord_deferrals`, `discord_followups`, `discord_bot_exchanges`, `discord_bot_replies`); it runs on its own at boot,
and an older database just gains the tables. Messages deferred while you were on the web, follow-ups waiting behind a reply,
and the bot-exchange counters now survive a restart. The queues hold message ids and a speaker label, never text.

---

# Plugins: `plugins.trust` now defaults to `companion`

Before, nothing a plugin ran was allowed until you had read and ratified its exact code. Now
`plugins.trust` defaults to `companion`: your companion can turn plugins on and off and edit them, plugins run
from their live folder, and changes are recorded in `data/plugins/audit.json` for you to review in
Settings → Permissions. An install that relied on ratification (the gate that stops a changed plugin until you
approve it again) must set this in `sanctum.yaml`, then restart:

```yaml
plugins:
  trust: person
```

In `person` mode a change to `plugins.enabled` from Settings is written to `sanctum.yaml` and applies on restart.

---

# Coming from before identity ratification

Two things change for the identity files (`identity/profile.md`, `identity/companion.md`).

**1. Every harness now reads the home's `identity/` folder.** Before, the Claude
harness read paths from the project root and never saw the home's files (it fell back to
`CLAUDE.md`); Codex and dsh read the home. Now all of them read every regular file
directly in `<agent.cwd>/identity/` and ignore `CLAUDE.md` while that folder exists. If you
keep your companion's identity in `CLAUDE.md` and your home has an `identity/` folder
(setup makes one), move the words you want into `identity/companion.md`, or delete the
folder. `identity.profile_path` and `identity.companion_md_path` are now overrides inside
that folder, read from the home.

**2. Changes wait for you.** The first time the app starts it looks at the folder and shows
"Identity not yet ratified" in the chat header. Open Settings → You & them, read the files and
tap **Ratify what is here now**. Until then your companion runs on the files as they are. After
that, a change made any other way (a text editor, your companion, anything on disk) waits for
you there, and every run uses the version you ratified. Back up `data/identity/` with the rest
of `data/`.

---

# The companion harness is now Claude's default frame

One harness prompt now serves all three minds: a shared base plus a short tail for each
(`prompts/README.md` has the map). Three things differ from before.

**1. Claude's default frame changed.** `agent.system_prompt_file` used to be `""` (the
standard coding-assistant preset with your identity appended). It now defaults to
`./prompts/companion-claude.md`, so the system prompt is the harness, then your identity,
then a `[Runtime] Model serving this turn: ...` line. To keep the old behaviour, set it
back and restart (and make sure the home has no `config/companion-claude.md`, which wins
over the key whenever it exists):

```yaml
agent:
  system_prompt_file: ""
```

Claude now finds its frame the way Codex and dsh find theirs: `<home>/config/companion-claude.md`
if it exists, else the file `system_prompt_file` names, else the preset. The file is read fresh
every turn, but the path is read at the first use of the agent, so restart after changing
the path. With neither file present, a set key logs a warning and falls back to the preset.

**Existing homes, single-tenant and tenant: copy the frame in.** The starter home now ships
`config/companion-claude.md`, but an existing home does not have one. Copy
`prompts/companion-claude.md` from this app into `<home>/config/` (or open Settings, system
prompt: the editor opens with the shipped harness, and Save installs it as that copy). A single-tenant home without it
still works, on the shipped file. A tenant home without it has no frame: a tenant's
`agent.system_prompt_file` now defaults to `home/config/companion-claude.md`, so until the
file is there that tenant runs on the preset and the log warns. A saved or copied home frame
no longer follows `npm run prompts:build`.

**2. dsh has a base prompt.** `prompts/dsh-base-prompt.md` is new. Before, a home without
its own `config/dsh-base-prompt.md` ran on dsh's stock persona; now it runs on the harness.

**3. Existing homes keep what they have.** A home's own `config/codex-base-prompt.md` or
`config/dsh-base-prompt.md` beats the shipped fallback, so nothing changes in your home
until you want it to. To take the new harness there, copy the files from this starter's
`companion-home/config/` into your home's `config/` (replacing the Codex one), or delete
your home's copy to use the shipped fallback. Check any edits you made first: the new file
replaces them. The Codex base now rides every message at roughly 2,000 tokens a turn.

---

# Updating from inside the app

From this version the app updates itself: when a newer version is out, a bar on Home and Chat
offers **Update and restart**, asks for your password again, keeps a copy of the current
version in `.update-rollback/` (inside the app folder), builds the new one beside it in `.update-stage/` (the running app is untouched until it is built), and restarts. The new rollback copy is written beside the old one and replaces it only when the swap has succeeded, so a failed swap keeps the previous copy. `npm run update` runs the
same steps. Two things to know when you move over:

- A git checkout with local changes is refused (the changed files are listed). Commit or
  discard them first; nothing is stashed.
- If the app dies during the swap (kill, power cut), the next start puts the previous version back **before anything of the app loads** and starts over from it. The entry point is now
  `packages/backend/boot.mjs` (`npm start`, pm2, systemd and Docker run `node packages/backend/boot.mjs`; the old `dist/server.js` still imports but recovers nothing): it imports
  only node's own modules, recovers, then loads the app. Without a supervisor the process re-executes itself; under pm2 or `SANCTUM_SUPERVISED=1` it exits **75** and the supervisor starts it
  again (the restart must be allowed on exit 75), with a loop guard (`.update-recover.count`: a fourth recovery within 10 minutes is not restarted again). It refuses, and removes nothing, when the
  update state cannot be read or is in a newer format; if git cannot reset the files it keeps the copy and says so. `npm start` runs the same recovery first (it also works if `dist` was
  caught missing), and `npm run update -- --recover` runs only that and retries one that could not finish. **If you start the app yourself (a pm2 ecosystem file, a systemd unit, a Dockerfile), change
  `dist/server.js` or `dist/boot.js` to `packages/backend/boot.mjs`.**
- While an update installs, messages are refused and kept: the web box keeps your text, Discord and Telegram reply once "Updating, back in a minute.", and a skipped
  wake or handoff runs once when the pause ends without a restart.
- Under pm2 (or any supervisor) set nothing new for pm2; for another supervisor add
  `SANCTUM_SUPERVISED=1` and have it restart the app when it exits. Without either, the app
  starts its own replacement.
  [docs/HOSTING.md](docs/HOSTING.md) has a ready systemd unit (`deploy/sanctum.service`) and a Docker image that do this; in a container the image is the update, not `npm run update`.

Full detail: [docs/CONFIGURATION.md](docs/CONFIGURATION.md), "Updating from inside the app".

---

# Codex and dsh: the identity moved into the system prompt

On Claude the identity has always ridden in the system prompt, after the harness. Codex and dsh
now do the same. Before, the identity files were put in front of your message (every turn, or the
first message of a thread). Now:

- **Codex:** the harness base and your identity are written together into one file that is the
  run's `model_instructions_file`. The file is in `<data>/harness/codex-base` (the folder of
  `server.db_path`, or the tenant's data folder), in every mode, made owner-only (not the system temp
  folder: the sandboxed child can write there). A change to the identity makes a new file,
  so it reaches the next run, a resumed thread included; files older than an hour are pruned.
- **dsh:** the identity follows the harness in the run's persona. Helper runs (digest, handoff,
  outlook) are unchanged: they never carried the identity. The public Discord lane now hands its
  identity to the system slot as well (dsh: after the fixed public base prompt; Claude as before;
  Codex is refused there), instead of in the message as a `[System]` block.
- **Threads started before this change** carry the identity in their stored first message as well as
  in the slot, until that thread is replaced by a new one.
- **The message** now carries only the memory block, the rolling summary, the `[Context]`
  orientation, the history and what was said. History lines say who spoke (`Sam:` and `Echo:`, your
  names from `identity`) under a line naming which of them is the companion, on all three minds.

**`agent.codex.identity_every_turn` and `agent.dsh.identity_every_turn` are gone.** The identity is
in the system prompt on every run, so there is nothing to switch. If your `sanctum.yaml` sets either,
delete the line; left in, it is ignored.

If you keep a Codex home with no `config/codex-base-prompt.md` and no
`agent.codex.base_instructions_file` (`base_instructions_file: ""`), Codex's own prompt still runs
unchanged, with its tool and `apply_patch` guidance: the identity is added through Codex's
`developer_instructions`, which prepends it to the developer message. Keep a base file if you want
the harness there instead.

---

# Pictures and companion-voiced summaries

This release adds image generation and a companion-voiced summarizer, and settles which setting wins when two places
disagree. Nothing here is on by default, and `npm run setup` now offers the two optional blocks (a re-run on an install
that already has them asks nothing new). Run `npm run doctor` afterwards: it says what is on, what is half set up, and what is off.

## What's new

- **Image generation.** Your companion can make pictures (FLUX, through Runware or Replicate). The Files page has a prompt panel,
  and a generated picture is saved as a file and posted into the chat as your companion's own image message.
- **Expression tags.** In a reply, on any harness, `[image: a short visual description]` makes a picture and `[voice]` (or
  `[voice:playful|warm|calm]`, only at the very start) sends the reply as a voice note too. Your companion is told about a tag only
  while its capability is on.
- **One rule for which setting wins:** default, then `sanctum.yaml`, then `.env`, then the app's database (what you save in Settings).
  `GET /api/preferences` and `GET /api/settings` now answer with the value that is really in effect and a `sources` map saying which layer
  it came from, and the `/model` command sets the one chat model (`/model reset` clears it).
- **A summarizer in your companion's own voice.** The rolling summaries your companion reads back as its memory of the thread are
  now written in the first person, with a short version of its identity in front, and you can pick the model that writes them (a
  capable mid-tier model or better; a small or fast one flattens the voice).

## What to add

Both blocks are optional. Image generation, in `sanctum.yaml` (use `runware` or `replicate`):

```yaml
imagegen:
  provider: "runware"
```

The summarizer, on another model through any OpenAI-compatible endpoint (OpenRouter is the example; confirm the current model id on the
provider's list before you rely on this one). Leave the block out and the chat model writes the summaries, as before:

```yaml
agent:
  summarizer:
    provider: "openai-compat"
    base_url: "https://openrouter.ai/api/v1"
    model: "deepseek/deepseek-chat"
    api_key_env: "SUMMARIZER_API_KEY"
```

The keys go in `.env`, never in the yaml (use the one for your picture provider):

```
RUNWARE_API_KEY=...
REPLICATE_API_TOKEN=...
SUMMARIZER_API_KEY=...
```

**Image generation** is offered to your companion only when the provider is set, its key is in `.env`, and `agent.app_write` is on.
**Voice notes** need `voice.enabled: true`, `ELEVENLABS_API_KEY` in `.env` and a voice id (`voice.elevenlabs_voice_id`). Until pictures are
on, your companion is told in one line that they are not set up here (or that app writes are off), so it can answer "can you make pictures?" truthfully; a line about voice appears only when `voice.enabled` is false. Every
key is in [docs/CONFIGURATION.md](docs/CONFIGURATION.md): `imagegen`, "Inline expression tags" and `summarizer`.

`agent.rolling.model` and `agent.rolling.model_provider` still work for this release (read only while `agent.summarizer.model` and
`agent.summarizer.provider` are empty, with one "deprecated" line in the log). Move them to `agent.summarizer` when you can.

## What changes when you restart

- **A channel's status may read on where it read off.** Discord and Telegram status now show the setting that actually runs (for
  example `DISCORD_ENABLED=true` in `.env` while Settings had it off). Nothing starts that was not already running; the page just no
  longer disagrees with the app.
- **`app_write: no` is now off.** A yaml `no`, `off` or `0` was read as true before; it is read as false now, so an install that wrote
  `agent.app_write: no` and was in fact writing will stop writing (and is not offered pictures). Write `true` if you want it on. Any other
  switch word that is not yes/on/true/1 or no/off/false/0 is logged at load and read as false.
- **An old `/model` row is dropped.** If the database holds the old `agent.model` row, the app ignores it, deletes it and logs one line
  saying so. Your chosen model is the one the `/model` command or the Models editor set (`preferred_model`); `sanctum.yaml` and
  `AGENT_MODEL` win again after `/model reset`.
- **Three dead keys are removed:** `hooks.context_injection`, `google.enabled` and `command_center.care_categories`. One log line names any of
  them still in `sanctum.yaml`; `GOOGLE_ENABLED` is simply no longer read. Delete them from your files.
- **The first fold writes in the new voice.** Summaries already stored are kept as they are. The next time a thread folds, the new
  summary is written by your companion in the first person, so a thread's memory may read differently from that point on.

## What to check

```bash
npm run doctor
```

Its `imagegen` line is OK with a provider and its key, a WARN naming the variable when the provider is set and the key is missing, and an
INFO line when pictures are off. Its `summarizer` lines warn when `openai-compat` lacks its model, base URL or key, and when the model
looks small-tier (haiku, mini, small, lite, nano, or 8b and under). It reads `sanctum.yaml` and `.env`; a value saved in Settings is not
read, so check Settings too.

---

# Setup markers and "What shows"

Every room still shows by default, including the Mind (it used to appear only once it was switched on). What changed:

- A feature that is not set up now carries a small ring (needs setup) or a filled dot (set up, but not working right now): on its menu entry, on the Settings tab that fixes it, and beside the Generate button. Opening the room says in one line what it needs and links to that tab.
- Settings, Look has a "What shows" list: one switch per room and per Files feature. It is saved as `ui.hidden` in your preferences, so it follows you across devices. Nothing is hidden until you switch it off.
- The starter identity files still have `<< ... >>` blanks until you fill them in. Settings, You & them and `npm run doctor` now say so. Nothing is blocked and what you ratified does not change.
- With no `sanctum.yaml`, the Settings tabs say "Sanctum is not set up yet" instead of loading forever (`GET /api/preferences` answers 404 `no_config`).

- HTML comment blocks (`<!-- ... -->`) in the identity files are no longer sent to your companion; the starter files use one for instructions to you. If you wrote something inside a comment meant for your companion to read, move it out of the comment. The ratified copy is unchanged: the comment is still part of the file.
- `ui.hidden` is not inherited by tenants: each tenant starts with nothing hidden.

Nothing to run or edit: the first start after updating needs no change.

---

# Voice recordings have limits

A voice recording is now bounded on the server, so a stuck or runaway recording cannot hold the app's memory.

- **Limits.** A recording that goes quiet, runs too long or too big is ended and its audio dropped; each connection and the whole app have a cap on audio held and on transcriptions at once; the speech provider gets 300 seconds. The room shows a short sentence saying why and releases the microphone. Nothing to set: the numbers are in "Limits on a voice recording" in [docs/CONFIGURATION.md](docs/CONFIGURATION.md).
- **Prosody that hangs.** If the prosody provider (Hume) is still working when the 300 seconds are up, the words are now posted without prosody, instead of the dictation being held for as long as the provider took.
- **A dropped connection.** A recording interrupted by the connection dropping ends at once with a notice that it was lost, instead of silently vanishing. A transcription already running when a connection closes finishes and is posted.
- **A dictation is posted once.** The rooms composer used to post the words a second time after the server had; it no longer does.

---

# Very long messages in the rooms thread

A line that stacks more than 24 list or quote markers is now drawn with the extra markers as plain text, and a message the display library cannot parse is shown as plain text instead of crashing the rooms thread; every other message draws as before. The library is still slow on some inputs and this release does not change that: long runs of emphasis marks that never close (about 15 KB freezes the thread for two seconds) and some tangles of links and brackets (about 12 KB). The cure is drawing messages off the main thread with a time limit, which is not in this release.

---

# Limits on the connection, and recording through a reply

- **Refused frames are answered once a second.** A connection over its allowance (120 messages a minute, the voice allowance, frame size, or text that is not JSON) is told at most once a second; the rest are dropped silently. Text that is not JSON now counts toward the 120 a minute.
- **At most 12 connections per person.** The 13th is closed at once with code 1013, and the rooms app says so in its banner and retries after 10, 20, 30, then 60 seconds; only connections that show no sign of life for 8 seconds are ever ended to make room. The details are under "Limits on the connection itself" in [docs/CONFIGURATION.md](docs/CONFIGURATION.md).
- **One frame is at most 1 MiB.** A larger one closes that connection (code 1009). Nothing the apps send is larger than 512 KB.
- **A reply no longer ends a recording in the rooms app.** If a reply starts while you are recording (a message from another window, a wake, a scheduled turn), the recorder stays, with its stop square and timer beside Stop.
- **Nothing to set.** See "Limits on the connection itself" in [docs/CONFIGURATION.md](docs/CONFIGURATION.md).

---

# Voice typing and read aloud on the Custom layout

- **Dictation.** The Custom layout (`/p/`) has a mic in the message box: tap to record, tap to stop, and the words land in the box for you to read and send. Nothing sends on its own. A cancel control sits beside the timer. The recording lets go of the microphone and is thrown away when you leave Messages (Back, Home, Lock), hide the page, or lose the connection.
- **How it talks to the server.** The phone starts a recording with `mode: 'dictation'`: the words come back to that connection only, and nothing is posted to your companion or stored. Without the mode the server behaves as before (the words are posted as your message). `voice_cancel` throws away the recording that is open. A dictation you cancel or leave while it is being turned into text is stopped (its request to the speech service is closed). While a recording runs the phone watches the line: a slow link (a 6 second round trip) is fine, and a link that stops answering lets the mic go within about 21 seconds, with the "connection dropped" sentence. Dictation shares the per-connection limits (one transcription at a time, the audio budget, the frame allowance).
- **Rooms layout.** Dictating in the rooms composer used to store the words twice and trigger two replies (the server posted them and the composer posted them again). The server now posts them once and the box goes back to what it held.
- **Read aloud.** The speaker button in a companion message's tray reads it aloud through `POST /api/tts`, which now cleans the text with a new linear cleaner (emphasis, labels and maths are kept; link addresses and code are not read) and looks at the first 100,000 characters only. A companion's voice note plays in the bubble with a scrubber.
- **Voice off.** The phone reads whether voice typing can be used (`voice_typing` in `GET /api/setup-status`) after you sign in, each time you come back to Messages, and each time you tap a marked mic. Only an explicit `voice.enabled: false` switches it off: the mic stays, marked, and says where to switch it on. A tap starts recording at once, from what the phone last knew (nothing is waited for between the tap and the microphone). The phone asks the house about the switch in the background: when Messages comes in front, when the page becomes visible, and in parallel with each tap, with a 5 second limit and failures ignored. If the answer says voice is off and it arrives within about 2 seconds of the tap, the recording that tap started is ended cleanly with the "voice is switched off" sentence; a recording that has run longer is never ended by an answer, and the mic is marked off for the next tap. A mic already marked off or without its key says why and records nothing, and its line goes by itself when a later answer says it is ready (so switching voice on in Settings needs no restart and no reload). A late answer, or a microphone that arrives after the person has left Messages, hidden the page or locked, is checked first and handed back at once, so nothing is ever recorded out of sight; a second tap while the microphone is still being asked for cancels that start. If the connection drops while the words are being turned into text, or the answer takes more than about 320 seconds, the phone says the words were lost and the next tap records (the 320 second timer is a safety net the real server does not reach: its own request to the speech service gives up at 300 seconds and answers with a failure first). With the switch never set or on, the speech key (`GROQ_API_KEY`) decides: without it the mic stays, marked, and says voice typing needs the key and where to add it; the key is read when Sanctum starts, so adding it needs a restart. On an install where the switch was never touched, Settings draws it as off (that is its default) while the phone still records, because "never set" follows the speech key; tapping the switch in Settings once writes `true` and tapping it again writes an explicit `false`, which is the "off" the phone honours. Nothing is gated on the switch on the server: the speech key alone turns on voice typing, in the rooms layout and on the phone.
