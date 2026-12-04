# Record of the work lost on 4 December 2026

Seven branches were built and verified in a cloud container and never pushed. The container was replaced and they
were lost. Three were recovered whole from a bundle (`bash/setup-markers` 6c6bb7a, `bash/memory-wiring` 346ae8f,
`bash/phone-layout` 2eff063). This file records what is known of the rest, so the rebuild has a written source.
Rule since then: every commit is pushed as it is made, and nothing that matters lives only in a temp folder.

## Still lost

- `bash/phone-step2` (34 commits on phone-layout, tip b9a70b9): voice input and read aloud on the phone.
- `bash/voice-server-fixes` (45 commits on phone-step2, tip ca2026a). Its rooms and server half is rebuilt as
  `bash/voice-server-limits`; its phone half and the read-aloud cleaner are not.
- `bash/notice-plates` (8 commits): being rebuilt under the same name.
- `bash/hardening` (10 commits): part one rebuilt under the same name.

## Voice branch: what it did

Server (`ws.ts`): `VOICE_IDLE_MS` 60 s; `MAX_RECORDING_BYTES` 24,000,000; `VOICE_FRAMES_PER_MIN` 600 per socket, not
reset by `voice_start`; `MAX_RECORDING_CHUNKS` 10,000; `VOICE_MAX_MS` 30 min, checked on chunk arrival; empty chunks
ignored but counted; malformed recording ids rejected (`namesOpenRecording`); `transcription_status` carries
`reason: 'idle' | 'too_long'`; a `:dropped` placeholder id is quiet on an idle drop.

Rooms recorder: per-chunk 3 s read give-up with a gave-up flag; `STOP_WAIT_MS` 3 s in total; `voice_stop` sent once
(`stopSent`); tap guard released in a `finally`.

Phone: `plainVoiceError(raw, reason)` picks its sentence by reason and shows server text only if it is non-empty and
at most 300 characters; `discardOnServer` discards `${id}:dropped`.

Read aloud: backend `services/speech-text.ts` with `cleanForSpeech` and `limitForSpeech`
(`MAX_READ_ALOUD_INPUT` 100,000). Phone `lib/tts.ts` `cleanForTTS`, `lib/read-aloud.ts` `speakableText`,
`stripMarkdownImages`, `stripFileBlocks`, `speakableTextOrEmpty` (a throw means no read aloud for that message,
never a broken thread).

Traps found by seven verification passes, each of which the rebuild must avoid:

1. Empty voice frames exempt from rate limiting let memory grow without bound.
2. A phantom notice on the phone after an idle drop of a `:dropped` placeholder.
3. Link rule `[^\]]{1,300}` slow on runs of `[`: every text rule must be linear.
4. A lookbehind arithmetic rule quadratic on runs of spaces or tabs. The safe form starts at the star:
   `/\*(?<=\d[ \t]*\*)(?=[ \t]*\d)/g`.
5. Picture-link and file-marker rules on the phone, run on every bubble draw, were quadratic.
6. `limitForSpeech`: a fence open at the cut is closed only when the whole text has a later closing mark; a closing
   mark that straddles the cut is cut back to its start; trailing backticks are stripped before the added fence; on
   an even count a mark starting in the last two characters is cut off. The bounded check looks only at `cut-2` and
   `cut-1`.
7. A quantifier on a group overflows the stack on lines of millions of marks: the rule line
   `^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$` and the list rule `(?:\*[ \t]+)+`. Write them without a repeated group.
8. Timing tests use absolute bounds sized so an old rule fails by more than five times but stalls tens of seconds,
   not minutes; equivalence tests run the source's own functions against a reference kept in the test, on a fixed
   seed of about 20,000 strings.
9. Tests that share a list of sent messages fail about one run in twenty.

Rulings that still hold: no `voice_out` consent check on `POST /api/tts`, and nothing gated on `voice.enabled`,
until the owner decides.

## Notice plates: what was approved

The composer notice (`.upload-error`) wears each skin's chat-bar surface, its error ink and its own edge.
Hedgewitch has its own rule (`background: var(--composer-bg); color: var(--status-error-text);
border-color: var(--amber)`). `NOTICE_PLATE` in `materials.ts` holds smoked-copper, midnight-ink, botanical-linen,
indigo-silk and mounted-paper; `noticePlateCss()` in `skins-css.ts` writes the rules. Velvet and Hedgewitch are not
in the set. Celestial is included by the owner's word, for this notice only.

- Library's edge is its tan, because the dark rim is too faint on the wood.
- In Extra readable the notice wears whatever the chat bar wears. Measured there: Library 5.64, Cloister 9.35,
  Greenhouse 8.94, Celestial 9.72. Lowest in normal mode across seven skins and three widths: 5.49. Gate 4.6.
- Guard tests pin the five skins by name with each one's surface and edge.
- With no notice showing nothing moves on Home, Chat, Settings, Files or Notes. Velvet is identical.
- Open: at 320 px the notice covers the time and actions row under the last message in some skins. The fix is
  spacing in the message list, a separate change the owner has not yet asked for.

## Hardening: what it did

- Phone: nested list markers (about 2 KB) crashed the thread through react-markdown. Fix: a nesting guard
  (`MAX_CONTAINER_DEPTH` 24), `SafeMarkdown` with a try/catch and a boundary, plain text on failure.
- Rooms: the same through marked. Rebuilt.
- Save to canvas: quadratic link rule in `deriveCanvasTitle`. Rebuilt, with the same rule in read aloud and the
  notes list. On the phone the same shape was in `thinking.ts` and `lock-clock.ts` (and an unfixed `[FILE:` rule).
- Sockets: `RATE_LIMITED_REPLY_MS` 1000 (one reply a second, not one per dropped frame);
  `MAX_SOCKETS_PER_USER` 12, the 13th refused with close code 1013 after reaping dead sockets that have no open
  recording; `WS_MAX_PAYLOAD_BYTES` 1 MiB. Not yet verified when lost: whether the cap could lock the owner out,
  whether companion sockets count against it, whether any ordinary message exceeds 1 MiB.
- Rooms composer: the mic stayed mounted when a reply began (`hidden` prop on the recorder), so a reply in the open
  thread no longer ended and posted a recording. Visible change, not yet shown to the owner.
- Not fixed: marked is quadratic on unmatched emphasis (about 14 KB can freeze the thread for two seconds).
  Proposal on file: escape emphasis marks past about 400 in one paragraph.
- Left to the owner: what leaving the chat does to a recording, and a cancel control for rooms.
