# Review: origin/bash/voice-server-limits

Base: `git merge-base origin/main origin/bash/voice-server-limits` = b35834a (current origin/main). It is not built on another
`origin/bash/*` branch, so all 27 commits (1235ba2..e2088b0) are its own. Load assumed: a household (a few people, a few
devices). This is what the branch's own docs say it is sized for.

What this change does: It puts limits on server-side voice recordings: an id for each recording, an idle timer, a size,
chunk and length cap, a sliding per-connection frame allowance, one transcription at a time per connection, a process-wide
ledger (3 running, 72 MB), and a 300 s provider timeout with streamed upload. In the browser, a `VoiceSession` class sends
the frames and stops the recorder, and the composer shows one sentence per end reason. The rooms composer no longer posts a
dictation a second time.

## Must fix

1. **A failed transcription silently kills the next recording** (`packages/backend/src/services/ws.ts:1121-1124`, `packages/frontend/src/components/VoiceRecorder.tsx:56-58`)
   - **What this is:** If the provider fails or times out, the server sends `transcription_status` with `reason: 'failed'`. When the
     recorder sees any `reason`, it calls `serverEndedRecording()` on the session that is open right now.
   - **Problem:** `reportVoiceError` sends `reason: 'failed'` with no `recordingId`, so `isStaleVoiceStatus` cannot drop it. Here is the
     case. Someone dictates A and taps stop. The button is live again at once, but the client waits up to 3 s for chunk reads
     (`STOP_WAIT_MS`) before it sends `voice_stop`, and only after that does `processing` arrive. If they start B in that gap and
     A fails, B's recorder is stopped and the mic released, and no `voice_stop` is sent. The server keeps B open, and 60 s later
     sends `idle`. The person then reads "no sound was arriving", which is wrong.
   - **Fix:** `failed` always arrives after the stop, so it never names the open recording. In the effect, change the early
     return to `if (!transcription.reason || transcription.reason === 'failed') return;`. That is one line. (Another fix is to
     put `recordingId` on the failed status, but then the notice for A would be dropped as stale.)
   - **If we skip it:** Now and then a recording disappears without telling anyone, and the person sees the wrong notice a minute later.

## Should fix

2. **The provider timeout has two mechanisms and a test-only knob** (`packages/backend/src/services/ws.ts:1047-1066`, `packages/backend/src/services/voice-recording.ts:76-77`, `packages/backend/src/services/ws-voice.test.ts:305-324, 384-417`)
   - **What this is:** The timer aborts `give.signal`, which goes into `transcribe()`, and it also rejects a `timedOut` promise that
     is raced against the call, "whether or not the service itself honours the signal".
   - **Problem:** The only service, `VoiceService.transcribe`, passes the signal to `fetch`, and `analyzeProsody` checks its own
     signal and returns null on abort. So the race, its `.catch(() => {})` and its comment do nothing more than the signal does.
     The race is only there for the stub in test 305, which ignores the signal. That test also asserts a constant
     (`expect(VOICE_TRANSCRIBE_TIMEOUT_MS).toBe(300_000)`), which checks the source, not behaviour. `voiceTuning` exists only so
     test 385 can shorten the real timer.
   - **Fix:** Delete the race and `timedOut` and `await Promise.all([...])` directly. Delete `voiceTuning` and use
     `VOICE_TRANSCRIBE_TIMEOUT_MS`. Keep one timeout test: test 385, the real request against the stub server, which already
     proves that the abort reaches the wire. Run it with `vi.useFakeTimers({ toFake: ['setTimeout','clearTimeout'] })` as test 305
     does, and delete test 305. About -30 lines.
   - **If we skip it:** Two timeout paths have to be kept in step, and the code says the service may ignore the signal, which is false.

3. **The list of end reasons is written out in four places, and three stale comments name only two of them** (`packages/backend/src/services/voice-recording.ts:36`, `packages/shared/src/protocol.ts:68`, `packages/frontend/src/store/chat.ts:102-103`, `packages/frontend/src/components/voiceSession.ts:182-207`)
   - **What this is:** The seven reasons (`idle | too_long | busy | server_busy | lost | too_fast | failed`) are typed in by hand in
     each package. `voiceEndedNotice` is a 7-branch `if` chain, and `transcriptionFromStatus` checks the reason with a second
     7-term `||` chain.
   - **Problem:** An 8th reason has to be added in six places. If one is missed, the reason is quietly dropped to `null`. The
     comments at `chat.ts:102` ("'idle', 'too_long'"), `VoiceRecorder.tsx:55` ("idle, too long") and `Composer.tsx:746`
     ("no sound for a while, or too long") are already out of date.
   - **Fix:** Export `type VoiceEndReason` once from `@sanctum/shared` (protocol.ts) and import it in the other three places. In
     `voiceSession.ts`, make the sentences a `const VOICE_NOTICES: Record<VoiceEndReason, string>`. Then `voiceEndedNotice` is
     `reason ? VOICE_NOTICES[reason] ?? null : null`, and the check is `m.reason in VOICE_NOTICES`. Change the three comments to
     "the server ended it". About -15 lines.
   - **If we skip it:** The next reason someone adds is shown as a generic failure, and nothing turns red.

4. **The dictation helper was moved into `@sanctum/shared` only so a backend test could import it, and that test re-tests the composer by reading its source** (`packages/shared/src/dictation-box.ts`, `packages/backend/src/services/ws-voice-double-send.test.ts:102-188`)
   - **What this is:** `landTranscript` and `boxAfterDictation` are frontend-only logic. The backend test drives them against the
     real server, and it also greps `Composer.tsx` as text (`readFileSync(...Composer.tsx)`, then
     `expect(body).not.toMatch(/submit\(|.../)`, lines 171-177).
   - **Problem:** `Composer.dictation.test.tsx` (added later, in 1dd8f4b) mounts the real Composer and proves that it sends nothing.
     So the source-text test is superseded, and it breaks on harmless renames. The test at lines 178-187 asserts that an
     `attachments` array is unchanged, but that array is never passed to anything, so it cannot fail. The test at line 82 already
     proves that the server posts once.
   - **Fix:** Move `dictation-box.ts` to `packages/frontend/src/components/` and remove the export from `shared/src/index.ts`. Move
     the `boxAfterDictation` unit test (161-169) next to it. Delete the backend file's composer sections (102-159 and 171-188).
     About -75 lines.
   - **If we skip it:** Shared code that only the frontend uses, a test that pins source text, and a test that cannot fail.

5. **The tests pin the same rule two or three times** (`voice-recording.test.ts`, `ws-voice.test.ts`, `VoiceEndedNotice.test.tsx`, `voiceNoticeWiring.test.tsx`)
   - **What this is:** Tests were added one per review round.
   - **Problem:** These pairs prove the same thing:
     - The sliding window has three describes: `voice-recording.test.ts:238-245`, `427-455` and `667-681`. The property test at
       429-442 covers all of them.
     - "The process limits, exactly" (640-665) repeats 526-598, with a second copy of the `finishOn` helper (`finishOnPlain`, 638).
     - In `ws-voice.test.ts`, the rate tests at 326-347 repeat 349-382: too_fast after a flood (327 and 361), and a stop taken at
       the spent allowance (339 and 350).
     - The notice sentences are asserted word for word in both `VoiceEndedNotice.test.tsx:7-13` and `voiceNoticeWiring.test.tsx:81-96`.
       `transcriptionFromStatus` keeping each reason is asserted in `VoiceEndedNotice.test.tsx:28-37` and again through the real
       store in `voiceNoticeWiring.test.tsx:54-62`.
   - **Fix:** Keep the property test for the window, 526-598 for the process limits, and 349-382 for rate. Keep the wiring file
     for notices, and in `VoiceEndedNotice.test.tsx` keep only the "no jargon" check. About -110 lines.
   - **If we skip it:** Every wording or limit change means editing two or three tests that say the same thing.

6. **`namesOpenRecording` and `namesOpen` are the same check** (`packages/backend/src/services/voice-recording.ts:50-58, 159, 180, 202-205`)
   - **What this is:** An exported free function, plus a method that wraps it with `this.open &&`.
   - **Problem:** `audio()` and `stop()` repeat `!this.open || !namesOpenRecording(this.id, id)`, which is exactly `!this.namesOpen(id)`.
     The free function is exported only for its own unit test (`voice-recording.test.ts:14-23`).
   - **Fix:** Put the body inside `namesOpen`, call `this.namesOpen(id)` at the two call sites, and delete the export and its test.
     The behaviour is still covered by the "VoiceRecording ids" tests. About -12 lines.
   - **If we skip it:** Two names for one rule.

7. **An unused re-export and a stale rate comment in ws.ts** (`packages/backend/src/services/ws.ts:76-77, 460-463`)
   - **What this is:** Line 77 re-exports nine voice constants from `voice-recording.js`. Lines 460-463 pick the frames for the
     voice allowance with `startsWith('voice_')` and three exclusions, under a comment that says start and stop "count in both".
   - **Problem:** Nothing imports the constants from `ws.js`, because the tests import from `voice-recording.js`. `voice_stop` is
     excluded from the voice allowance, so the comment is wrong. The condition really means `voice_start` or `voice_audio`.
   - **Fix:** Delete lines 76-77. Write the condition as `msgType === 'voice_start' || msgType === 'voice_audio'`, with the comment
     "audio counts only here; start counts here and in the general limit; a stop never counts here". About -3 lines.
   - **If we skip it:** The next reader trusts a comment that describes different code.

8. **Two lists remember the same thing** (`packages/backend/src/services/voice-recording.ts:113-115, 143, 150-154`)
   - **What this is:** `known` holds the started ids and `lostSent` holds the ids already answered with `lost`. Each is capped at 32,
     and both are only read together, to mean "do not answer lost for this id".
   - **Problem:** One list does the same job. If evicting an old id means it gets answered again, the client already drops that as
     stale (`isStaleVoiceStatus`).
   - **Fix:** Delete `lostSent`. In `noteUnknown`, push the id into `known` with the same cap. About -4 lines.
   - **If we skip it:** Two fields and two caps to read for one rule.

9. **Test-only state in `VoiceSession`** (`packages/frontend/src/components/voiceSession.ts:43-44, 70, 116-117`)
   - **What this is:** The `gaveUp` and `stopSent` fields.
   - **Problem:** `stopSent` is only set inside `finish()`, which already runs once (guarded by `finished`), so it cannot change the
     result. `gaveUp` is never read by the app. Both are there for assertions in `voiceSession.test.ts:41-51, 137`, which can
     check the sent frames instead.
   - **Fix:** Delete both fields and assert on `sent` in those tests. About -4 lines.
   - **If we skip it:** State that looks meaningful but is not.

10. **The configuration docs repeat UPGRADE.md and describe internals** (`docs/CONFIGURATION.md:1029-1037`, `UPGRADE.md:334-346`)
    - **What this is:** Five long paragraphs. They cover the 32-id memory, a measured "94 MB vs 24 MB", which limit a stop is
      exempt from, and how a few refused frames are tolerated.
    - **Problem:** These are implementation details that change with the code. The UPGRADE section already lists every limit.
    - **Fix:** Keep one short list of the user-visible limits in CONFIGURATION.md and point UPGRADE.md at it. Drop the measurement,
      the id memory and the per-message-type rate details. About -3 long paragraphs.
    - **If we skip it:** The docs go out of date with the next tuning change.

## Nice to have

11. **Leftovers from the review rounds** (`voice-recording.test.ts:641, 655`, `voiceNoticeWiring.test.tsx:54, 79`, `packages/backend/src/services/voice.ts:64-72`)
    - **What this is:** Test names carry review ticket tags ("(LG8)", "(LG9)", "(R3)", "(R4)"). In `voice.ts`, the new `whisperUrl`
      field was put between `transcribe`'s doc comment and the method, so that doc now sits above the field.
    - **Problem:** The tags mean nothing to a later reader, and the doc comment describes the wrong member.
    - **Fix:** Drop the tags, and move `whisperUrl` above the doc comment. 0 lines.
    - **If we skip it:** Small confusion when reading.

Verdict: fix 1 first; 2 and 4 are the biggest cleanups.
Lean: -255 lines possible.
Not checked: no tests or `tsc` were run (all findings are from reading code and grepping callers), and the browser flow in finding 1 was not reproduced live.
