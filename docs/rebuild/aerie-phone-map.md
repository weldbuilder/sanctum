# Map of Aerie's phone package against Sanctum

Scouted at Aerie commit d33f56d and Sanctum main b35834a. A working note for the phone rebuild, not product documentation.

## Scouting report: Aerie phone carry into Sanctum `/p/` (read-only, nothing modified)

**Headline findings**
- The Aerie phone is a Vite 7 / React 19 SPA with no `base` path, no router library, and absolute asset and API URLs. Carrying it to `/p/` needs changes in at least six places (section 5).
- Sanctum's backend has no message-level TTS (`/api/messages/:id/tts`), no `/api/voice/*`, and no journal or story-shelf routes. It does have the WebSocket voice frames and a different `POST /api/tts`.
- Sanctum has no Aerie provenance at all: no header lines, no NOTICE credit, no `carried.json`.
- Sanctum's `main` has no `phone` branch and no commits mentioning phone or Aerie that touch the phone package.
- Two names in the brief do not exist in Aerie: `read-aloud.ts`, `bubble-audio.ts`, `voice.ts` and `voice-input.ts`. The real files are listed in section 3.

---

### 1. Aerie `packages/phone`

**Size.** 528 files outside `android/` and `public/` (519 under `src/`). `src/` holds 114,972 lines of TS/TSX/CSS, including 125 test files. `App.tsx` is 2,662 lines. `android/` has 28 Java files (5,461 lines).

**Tree (2–3 levels)**
```
/home/user/match-stik/aerie/packages/phone/
  index.html  pet-preview.html  vite.config.ts(75)  capacitor.config.ts(28)  tsconfig.json  package.json
  android/        Capacitor shell; app/src/main/java/com/aerie/phone/*.java (28)
  public/         manifest.json(24)  push-sw.js(43)  icon.svg  fonts/ (woff2 + licences)
  src/
    main.tsx  App.tsx(2662)  types.ts  index.css  pet-preview.tsx
    aerie/      ~48 files; socket.ts(1344) voice-playback.ts(643) voice-recorder.ts(642) protocol.ts(224) api.ts(113) store.ts(137)
    components/ ~150 top-level .tsx, plus cc/ games/ press/ settings/ spotify/ studio/
    lib/        206 files, 86 of them tests
```

**Build and config**
- Vite `^7.0.0` (lock 7.3.7), `@vitejs/plugin-react ^5.0.4`, Tailwind 4 via `@tailwindcss/vite`, `@excalidraw/excalidraw 0.18.1`. Lint is `tsc --noEmit`.
- `base` is not set, so built assets use root-absolute URLs. Dev server on 5174 proxies `/api`, `/emojis`, `/stickers` and `/ws` to port 3002 (`vite.config.ts:55-68`).
- Line 1 of `vite.config.ts` carries the Aerie porting header. A custom plugin copies Excalidraw fonts into `dist/excalidraw-assets`.
- Entry: `index.html` → `src/main.tsx` (StrictMode, `AerieProvider`) → `App.tsx`. `pet-preview.html` is not in the build.
- No PWA plugin and no Workbox. `manifest.json` has `start_url` and `scope` `"/"`. The only service worker is `public/push-sw.js` (no fetch handler), registered by `src/lib/web-push.ts:8,64` at scope `/__aerie-push/`.
- Screens are `useState<OsScreen>` in `App.tsx:194`, with 30 values: locked, home, appdrawer, messages, radar, weather, notes, games, status, integrations, agent, packs, commandcenter, canvas, press, companions, treehouse, memory, journal, fieldnotes, letters, thresholds, toys, shelf, screening, spotify, studio, files, artifacts, pet, inbox. Back handling is in `src/lib/use-browser-back.ts` (pushState and popstate).
- State: `src/aerie/store.ts` is a singleton read through `useSyncExternalStore` (auth, connection, messages, threads, streaming, transcription, context usage). `src/lib/use-settings-sync.ts` syncs settings to the server. Local prefs use localStorage and localforage.
- Auth: `AerieLoginGate.tsx` calls `checkAuth()` (`GET /api/auth/check`), then `login()` (`POST /api/auth/login` with `{password}`). The server sets `aerie_session` (HttpOnly, `backend/src/middleware/auth.ts:34,156`) and `aerie_csrf` (readable by JS, SameSite strict, `csrf.ts:164-190`). `apiFetch` adds `x-csrf-token` on POST, PUT, PATCH and DELETE. The phone never reads `aerie_session` directly.
- WebSocket: same-origin `ws(s)://<host>/ws` (`src/aerie/socket.ts:145-148`), cookie-authenticated.

**REST endpoints.** 232 distinct base paths across about 56 top-level families (extracted from source; `:id` and template variables collapsed).
- auth: `/api/auth/check`, `/login`, `/logout`
- threads: `/api/threads` (GET, POST, `/archived`); `/:id` (GET, PATCH, DELETE); `/:id/messages` (`before`, `around`, `limit`); `/:id/companions[/:cid]`; `/:id/context-usage`; `/:id/fresh-room`; `/:id/wall-load[/:scope/:label]`; `/:id/archive`, `/unarchive`, `/is-treehouse`, `/export`
- messages: `/api/messages/:id` (PATCH, DELETE); `/:id/regenerate`; `/:id/tts`; `/:id/tts/stream` (plus `/:jobId/:index` and `/:jobId/all`)
- voice and read-aloud: `/api/voice/{status,toggle,voices,usage}`, `/api/voice/read-actions-aloud/toggle`, `/api/ring/greeting`, `/api/journal/:id/tts`, `/api/story-shelf/books/:id/pages/:pid/tts`, `/api/secrets/elevenlabs_api_key`, `/api/secrets/elevenlabs_voice_id:<slug>`, `/api/secrets/voice-ids/all`
- settings and companions: `/api/companions[/:id]`, `/api/settings`, `/api/preferences[/providers]`, `/api/app-settings`, `/api/owner-card`, `/api/models[/claude-add|claude-check|lanes|status]`, `/api/usage/{aggregate,claude,codex,events,images,tools}`, `/api/mcp-servers[/test]`, `/api/skills`, `/api/sessions`, `/api/cc`, `/api/claude-code[/install]`, `/api/app/{version,download,crash}`, `/api/audit`, `/api/client-errors`, `/api/statuses[/timing]`
- integrations: `/api/discord/{owner,pairings,people,rooms,rules,settings,status,toggle}`, `/api/telegram/toggle`, `/api/orchestrator/{failsafe,runtime,spontaneous,status,tasks,toggle,triggers,wake-prompts,wake-thread}`, `/api/push/{subscribe,unsubscribe,vapid-public}`
- files and media: `/api/files` (list, bulk-delete, clean-orphans, home, room, shelf, lock, `/:id`), `/api/emojis[/packs]`, `/api/stickers/packs-with-stickers`, `/api/gif/*` (about 17), `/api/studio/*` (about 12), `/api/press/*` (about 7), `/api/videos`, `/media/session`, `/api/artifacts`
- apps: `/api/spotify/*` (about 19), `/api/toys/*` (ack, cloud/*, patterns, sounds, sound-playlists, state), `/api/games/*` (battleship, bingo, cards and art), `/api/letters`, `/api/notes`, `/api/favorites`, `/api/journal`, `/api/memory/*` (blocks, load, load-budget, extraction/status, import/*), `/api/cortex/*`, `/api/self-knowledge`, `/api/xray/*`, `/api/compactions`, `/api/pet`, `/api/field-notes`, `/api/person-weather`, `/api/thresholds/*`, `/api/screening[/clock]`, `/api/treehouse[/messages]`, `/api/canvases`, `/api/search`, `/api/story-shelf/books`, `/api/owner-card`

**WebSocket, client to server.** The phone sends 20 types: `message`, `read`, `switch_thread`, `create_thread`, `sync`, `ping`, `request_status`, `visibility`, `add_reaction`, `remove_reaction`, `pin_thread`, `unpin_thread`, `stop_generation`, `command`, `mcp_reconnect`, `mcp_toggle`, `voice_start`, `voice_audio`, `voice_stop`, `voice_cancel`. `protocol.ts` also declares `voice_mode`, `voice_interrupt`, `canvas_*` (5) and `rewind_files`, but the phone never sends them.

**WebSocket, server to client.** `socket.ts`'s switch handles about 40 types: pong, connected, message, message_edited, message_read, message_deleted, stream_start, stream_token, stream_end, presence, statuses, status_word, battleship_update, card_table_update, story_update, toy_command, spotify_wake, unread_update, thread_created, thread_list, thread_deleted, thread_archived, thread_updated, message_reaction_added and _removed, context_usage, compaction_notice, sync_response, tool_use, tool_result, tool_progress, thinking, generation_stopped, rate_limit, command_result, error, system_status, transcription_status. Declared but with no case in `socket.ts`: `tts_start`, `tts_audio`, `tts_end`, `voice_audio`, `voice_transcript`, `voice_mode_ack`, `canvas_*`, `mcp_status_updated`, `rewind_result`.

### 2. `@aerie/shared`

- There is no path alias. The phone imports the npm workspace package `@aerie/shared` (`"*"`), which resolves to `packages/shared/dist`, so shared must be built first. 32 import statements in 26 phone files; backend imports it in 37 files.
- `packages/shared/src/`: 9 re-exported modules plus 5 tests, about 1,787 lines. Largest: `types.ts` 383, `spotify.ts` 247, `protocol.ts` 144, `story-shelf.ts` 181, `toy-remote.ts` 174, `press-tape.ts` 160.
- Top-level `/home/user/match-stik/aerie/shared/` holds only `discord-worker-v4.0.js` (37,666 bytes). It is not a TS package and the phone does not import it.
- Symbols the phone uses: `messagePreviewText` (`socket.ts`, `lock-unread.ts`); `STORY_LIMITS` and the Story types (`StoryShelfApp`, `lib/story-shelf.ts`); Spotify `isPlayable*Uri`, `SPOTIFY_*_LONGEST` and the `Spotify*View` types (`lib/spotify*.ts`, `components/spotify/`); toy types `ToyRemoteCommand`, `ToyStep`, `ToyRemoteAck`, `ToyPhoneState`, `ToyLight*` (`aerie/toy-remote.ts`, `lib/toy-*`); note roles `NOTE_ROLES`, `isNoteRole`, `noteRoleToken` and related (`lib/note-colors.ts`); `APP_SCREEN_KEYS`, `DESK_SCREEN_KEYS`, `isDeskOwnThemeKey` (`lib/desk.ts`); Press types (`components/press/`).
- Protocol types are copied, not imported (`aerie/protocol.ts` header). The one exception is `ToyRemoteCommand`.

### 3. Features

| Feature | Main files (under `/home/user/match-stik/aerie/packages/phone/src/`) | Approx. size | Backend dependency |
|---|---|---|---|
| Thread/chat view | `components/MessageBubble.tsx` 1309; `MessageSegments.tsx` 301; `StreamingReply.tsx` 107; `RoomBubble.tsx` 87; `RoomTable.tsx` 256; `BubbleSkin.tsx` 293; `CodeBlock.tsx` 51 | ~2,400 | `GET /api/threads/:id/messages`; WS `message`, `stream_*`, `message_edited`/`deleted`/`read`, `sync`, `read`; `PATCH`/`DELETE /api/messages/:id` |
| Markdown | `react-markdown ^10.1` + `remark-gfm ^4` + `remark-breaks ^4`, used in `MessageSegments.tsx`, `MessageBubble.tsx`, `ConversationShelf.tsx`, `LettersApp.tsx`, `JournalApp.tsx`, others. `lib/action-lines.ts` is a rehype plugin. | — | none |
| Thread switcher | `components/ThreadSwitcher.tsx` 874; `ConversationShelf.tsx` 415; `lib/thread-list.ts` 73 | ~1,360 | `/api/threads/*` family (section 1) |
| Composer | `components/ChatInput.tsx` 1352, plus `EmojiPicker`, `GifPicker`, `StickerPicker`, `ShortcodePalette` | ~1,350 | `POST /api/files` (image upload), `GET /api/models`, WS `message` with metadata, `command` |
| Voice input (dictation) | `aerie/voice-recorder.ts` 642 (MediaRecorder, AudioWorklet VAD); `aerie/vad-worklet.ts` 40; `aerie/turn-silence.ts` 32; `aerie/mic-hold.ts` 53; `lib/voice-hold.ts` 18; `lib/mic-owner.ts` 18; `aerie/pocket-voice.ts` 237 (Android overlay bridge) | ~1,000 | WS `voice_start` (`mode`, `mimeType`, `recordingId`), `voice_audio` (base64), `voice_stop`, `voice_cancel`; server `transcription_status` |
| Voice conversation | `components/VoiceModeOverlay.tsx` 1373 | 1,373 | WS `voice_start` with `mode:'conversation'`; `GET /api/voice/status`; `GET /api/ring/greeting` |
| Read aloud / TTS | `lib/tts.ts` 94 (`cleanForTTS`, a pure markup stripper; its header says "talks to ElevenLabs directly", which is stale); `aerie/voice-playback.ts` 643 (`requestMessageTts` at line 433, `requestMessageTtsStream` at 456); `components/ReadAloudButton.tsx` 80 (story pages and journal); `lib/use-bubble-audio.ts` 120 (bubble speaker; plays voice-note URLs directly) | ~940 | `POST /api/messages/:id/tts`, `POST .../tts/stream`, `GET .../tts/stream/:jobId/:index` and `/all`; `POST /api/journal/:id/tts`; `POST /api/story-shelf/books/:id/pages/:pid/tts`; `GET /api/voice/voices`, `/usage`; ElevenLabs secrets |
| Thinking display | `lib/thinking.ts` 156 (`plainThinkingText`, `coalesceThinkingSegments`, `roomSeamLabel`; handles the Codex `[AERIE_THOUGHT]` marker); thinking branch in `MessageSegments.tsx:193`; `StreamingReply.tsx` | ~260 | WS `thinking`, `tool_use`, `tool_result`, `tool_progress`; persisted segments on finalised messages |
| Lock screen and clock | `components/LockScreen.tsx` 275; `LockClock.tsx` 514; `ClockFaces.tsx` 140 (nine faces); `LockGrid.tsx` 360; `LockSpotifyCard.tsx`; `lib/lock-clock.ts` 304; `lib/lock-grid.ts` 117; `lib/lock-cards.ts` 168; `lib/lock-unread.ts` 138; `aerie/lock-unread.ts` 108; `settings/LockPane.tsx` 300 | ~2,500 | `GET /api/threads/:id/messages` (unread); `/api/spotify/now`; `/api/statuses`; `/api/screening/clock`; `/api/thresholds` |
| Home and apps | `components/HomeScreen.tsx` 366; `HomeWidgets.tsx` 1213; `AppDrawer.tsx` 368; `AppShell.tsx` 66; `lib/home-widgets.ts` 375; `lib/apps.ts` 237 (the app registry, about 27 entries) | ~2,600 | Per widget |
| Settings | `components/SettingsDashboard.tsx` 262; `PreferencesApp.tsx` 426; `settings/` (`YouPane` 159, `LaptopPane` 177, `DataPane` 114, `HomePane` 448, `LockPane` 300, `LookPane` 498, `ThemePane` 387); `lib/use-settings-sync.ts` 200 | ~2,700 | `GET/PUT /api/settings`; `/api/preferences[/providers]`; `/api/app-settings`; `/api/secrets/*` |
| Themes and skins | `lib/theme.ts` 1165; `lib/palettes.ts` 1179 (`PALETTES`); `lib/use-app-theme.ts` 134; `lib/bubble-look.ts` 268; `lib/saved-themes.ts` 48; `lib/theme-guard.ts` 31; `lib/system-bar-colors.ts` 44; `components/BubbleSkin.tsx` 293 | ~3,100 | none REST identified |
| Notifications and push | `lib/web-push.ts` 96 (permission, `GET /api/push/vapid-public`, SW registration at `/__aerie-push/`, `POST /api/push/subscribe`); `public/push-sw.js` 43; `aerie/socket.ts` (Notification API); `lib/notify-text.ts` 50; Capacitor `PushNotifications` in `components/settings/use-settings-state.ts`; Android `AerieMessagingService.java`, `AerieIncomingCall.java` | ~200 plus Android | `POST /api/push/subscribe`, `/unsubscribe`; server-side web-push |

Naming corrections: `read-aloud.ts`, `bubble-audio.ts`, `voice.ts` and `voice-input.ts` do not exist. The equivalents are the rows above.

### 4. Aerie backend pieces versus Sanctum's `packages/backend`

| Phone need | Sanctum evidence | Verdict |
|---|---|---|
| `/api/auth/check`, `login`, `logout` | `routes/api.ts:193-195`; `middleware/auth.ts` `sessionCheckHandler` returns `{authenticated, auth_required}`; cookie is `sanctum_session` | Present. No CSRF anywhere in Sanctum, so `apiFetch`'s header is ignored. |
| Thread list, get, patch, delete, archive, pin | `/threads`, `/threads/:id`, `archive`, `unarchive`, `pin` in `routes/api.ts` | Present |
| `GET /threads/:id/messages` | `routes/api.ts:2637` takes `before` and `limit` only | Partial: no `around`, `context-usage`, `companions`, `fresh-room`, `wall-load`, `is-treehouse` or `export` |
| `PATCH`/`DELETE /messages/:id`, `/regenerate` | present | Present |
| `POST /messages/:id/tts`, `/tts/stream`, segment GETs | Absent. Sanctum has `POST /api/tts` (`routes/api.ts:2316`, text body, returns audio/mpeg, no message cache) and `POST /internal/tts` (`api.ts:486`). | **Absent** |
| `/api/voice/*` (status, voices, usage, toggle, refresh, clear-tts-cache, read-actions-aloud) | No voice routes. `services/voice.ts` (`VoiceService`, Groq STT, ElevenLabs TTS) is internal and WS-only. | **Absent** |
| `/api/journal/:id/tts`, story-shelf page TTS | No journal or story-shelf routes | **Absent** |
| WS `voice_start`, `voice_audio`, `voice_stop`, `voice_mode`, `voice_interrupt` | `services/ws.ts:509-525` | Present |
| WS `voice_cancel` (phone sends it in 3 places) | No case in `ws.ts`, so it is ignored | **Absent** |
| WS `transcription_status` (processing, complete, error), `voice_mode_ack` | `ws.ts:970-1089` | Present |
| WS `tts_start`, `tts_audio`, `tts_end` | `ws.ts:1264-1290` (`generateAndStreamTTS`, one base64 chunk; called at `ws.ts:838`). The phone's `socket.ts` does not consume these frames. | Emitted by Sanctum, unused by the phone |
| WS `voice_transcript`, server `voice_audio` | Declared, not emitted | Absent |
| WS `thread_archived`, `message_read`, `statuses`, `status_word`, `battleship_update`, `card_table_update`, `story_update`, `toy_command`, `spotify_wake` | Zero emitters | **Absent** |
| All other server frames the phone consumes | Emitted (message, stream_*, presence, thread_*, reactions, context_usage, compaction_notice, sync_response, tool_*, thinking, rate_limit, command_result, error, system_status, canvas_*) | Present |
| `/api/client-errors` (phone posts 15 times) | Absent | **Absent** (requests will 404) |

The WS path `/ws` matches (`ws.ts:307`).

**Families with no Sanctum route at all (33):** app, app-settings, artifacts, claude-code (partial), client-errors, compactions, cortex, emojis, favorites, field-notes, games, gif, journal, letters, mcp-servers, media, memory, notes (only `/cc/notes`), owner-card, person-weather, pet, press, ring, screening, secrets, self-knowledge, spotify, statuses, story-shelf, studio, thresholds, toys, treehouse, videos, voice, xray.

**Families present (by name):** audit, auth, canvases, cc, companions (household mode only), discord, files, messages, models, orchestrator, preferences, push, search, sessions, settings, skills, stickers, telegram, threads, usage (partial).

### 5. Serving, and what already references `/p/`

- **Aerie.** `backend/src/server.ts:452-476` serves `packages/phone/dist` at the root with `express.static` and an `app.get('*')` fallback that returns `index.html` (404 for `/api/` and `/vendor/`). Other mounts: `/vendor` (`server.ts:222`), `/stickers` (447), `/emojis` (450).
- **Sanctum.** `packages/backend/src/server.ts:302-306` serves `packages/frontend/build` at the root with `app.get('*')` returning `index.html`. This fallback does not exclude `/api/`. There is no `/p` mount and no phone build. `frontend/vite.config.ts` has no `base`.
- `grep` for `/p/` in Sanctum finds only test fixtures: `child-env-auth.test.ts:91`, `plugins.test.ts:1080-1203`, `mind-client.test.ts:35-37`. Nothing references a phone build.
- **Implications for the carry.** (a) The `/p` static mount must sit before the frontend fallback at `server.ts:302-306`. (b) Vite needs `base: '/p/'`. (c) `manifest.json` `start_url` and `scope`, the SW scope and the router base all need `/p/`. (d) Absolute `/api`, `/ws`, `/emojis` and `/stickers` calls still reach the root and work, provided the backend remains same-origin. (e) The `/__aerie-push/` scope constant may need moving under `/p/`.

### 6. Licence mechanics

**Aerie**
- Line 1 of every tracked `.ts/.tsx/.js/.mjs/.cjs/.java/.css/.py` file: `// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.`
- Enforced by `/home/user/match-stik/aerie/packages/backend/src/copyright-header.test.ts`. It runs `git ls-files`, requires more than 100 files, skips `workers/spotify-mcp`, `data`, `logs`, `dist` and `build`, and checks the first three lines for the header.
- `NOTICE` has a "Porting from Aerie" section (lines 6–18) with a copy-ready credit line: `Includes code from Aerie (https://github.com/match-stik/Aerie), Copyright 2026 Aerie Systems, licensed under the Apache License 2.0.` A second test asserts both phrases.
- No `carried.json` or `headers.test` in Aerie.

**Sanctum**
- `carried.json`, `headers.test`, "Aerie" (any case) and "Modified for Sanctum" all return zero hits outside `node_modules` and `.git`. There is no copyright-header test, and source files carry no Aerie line.
- `NOTICE` credits Resonant (Codependent AI) and Theora. It has no Aerie credit.
- Branches: `main`, `bash/hardening`, `bash/notice-plates`, `bash/voice-server-limits`. `git log --all` matches for "phone" or "aerie" touch only frontend files.

### 7. Setup markers and memory wiring

- `scripts/setup.mjs` is an interactive first-time setup wizard. It has no marker concept, and `grep -i marker scripts/` returns nothing. The only "marker" in `docs/` is `docs/ARCHITECTURE.md:560-565`, about Discord attachment markers.
- Aerie has no Revien or mind client: zero hits for `revien`, `mindClient` or `mind-client` in backend, scripts or docs. Its memory code is native: `packages/backend/src/services/memory-{extraction,proposals,mcp,ledger,rounds,blocks,neighbors}.ts`, `cortex-memory-{index,quality}.ts`, and `packages/backend/src/routes/memory-blocks.ts`.
- Sanctum does have Revien: `packages/backend/src/services/revien.ts`, `packages/backend/src/tenancy/revien.ts`, and `NOTICE`.

### 8. Tests and versions

**Tests**
- Phone: 125 `*.test.ts` files (0 `.tsx`): 86 in `lib/`, 11 in `aerie/`, the rest in components. The phone package has no vitest and no test script.
- Root `npm test` runs `scripts/test.mjs`, which collects every `packages/*/src/**/*.test.ts` and runs `node --import tsx --test`. Backend has 294 test files.
- Sanctum uses vitest 3 (lock 3.2.7) with a root `vitest.config.mjs`.

| Item | Aerie | Sanctum | Match? |
|---|---|---|---|
| Node | root `>=22.19` | root `>=20 <25`; Dockerfile `node:22` | Range differs |
| React | phone `^19.0.0`; lock 19.2.7 | frontend `^19.1.0`; lock 19.3.1 | Same major, minor differs |
| Vite | phone `^7.0.0`; lock 7.3.7 | frontend `^7.0.0`; lock 7.3.7 | Match |
| `@vitejs/plugin-react` | phone `^5.0.4` | frontend `^4.5.2` | **Major mismatch** |
| TypeScript | phone `~5.8.2`, nested lock 5.8.3; root and backend `^5.9.3`, lock 5.9.3 | backend and frontend `^5.7`, lock 5.9.3 | **Phone is on a different minor** |
| Tests | node:test via `tsx`, no vitest | vitest `^3` | **Runner mismatch** |
| Capacitor | `core` and `android` 8.5.1; `cli ^7.6.8` | n/a | **Internal mismatch** (cli 7 beside core 8) |

Express `^4.21` and `ws ^8.18` match between the two backends.
