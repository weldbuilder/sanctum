# Review: origin/bash/phone-step2

Base: this branch sits on `origin/bash/phone-layout` and also merges `origin/bash/voice-server-limits` (twice). Only its own work is reviewed: the
diff from a merge of phone-layout and voice-server-limits (`git merge-tree --write-tree`) to the tip, 61 own commits, 70 files. Load assumed: one
household, one person, a phone and a desktop.

"Carried" means a file listed in `packages/phone/carried.json`. This branch adds carried `aerie/voice-recorder.ts`, `aerie/mic-hold.ts`,
`aerie/turn-silence.ts`, `aerie/vad-worklet.ts`, `components/MessageListFrame.tsx` and the rewritten `lib/tts.ts`; everything else it adds is
Sanctum-written.

What this change does: the phone layout gets voice typing (a mic in the composer that records, sends the audio over the socket in a new
`dictation` mode, and drops the words into the box), read aloud for a message, a player for voice notes, and an error toast that moves itself
above floating controls. The server learns `dictation` mode and `voice_cancel`, keeps the audio type per recording, cleans text for speech with a
new cleaner (`speech-text.ts`), and setup-status reports a `voice_typing` fact read from the file on disk.

## Must fix

None found. (The branch has passed correctness checks; I found no case that gives a wrong result.)

## Should fix

1. **The voice-call machinery came along with the recorder, and Sanctum never runs it** (carried, `packages/phone/src/aerie/voice-recorder.ts:L17-39, L170-367, L369-433, L503-529`; whole files `aerie/mic-hold.ts` (53), `aerie/vad-worklet.ts` (40), `aerie/turn-silence.ts` (32))
   - **What this is:** The upstream recorder served both dictation and a hands-free call loop: voice activity detection in an audio worklet, auto-stop on silence, a microphone held open between turns, a "call line" for a car dash.
   - **Problem:** Sanctum's only caller is `startVoiceRecording()` with no options (`components/DictationMic.tsx:L141`). `beginVoiceActivityDetection` returns at once without `autoStopOnSilence` (L197), so the analyser, the worklet and `turn-silence.ts` never run. `setMicrophoneRetention`, `openCallLine` and `setHandsFreeCall` have no caller, so `retainMicrophone` is always false and `shouldHoldLineBetweenTurns` always says no.
   - **Fix:** Delete the three files, the options interface except `mode`, the VAD and analyser block, the retention and call-line block and its uses in `startVoiceRecording`/`releaseStream`; drop them from carried.json. The recorder's header stays, with its "Modified for Sanctum" line.
   - **If we skip it:** About 370 lines of microphone code, the riskiest kind to touch, that nobody runs but everyone must read before changing the recorder.

2. **The phone carries a second copy of the server's speech cleaner, held equal by a test** (Sanctum-written rewrite in carried slot `packages/phone/src/lib/tts.ts:L1-159`; `packages/phone/src/lib/tts.test.ts:L12-34, L61-76`; server `packages/backend/src/services/speech-text.ts:L1-194`)
   - **What this is:** `cleanForTTS` strips markup before speech. The server uses its own `cleanForSpeech` for what is actually spoken; the phone uses its copy only to decide whether the speaker button is enabled.
   - **Problem:** The two are the same rules written twice (the file says so: "The rules here are the server's ..., which a test holds this file to"), and a 20,000-string test exists only to keep them equal. A rule change must be made in both files. `cleanForTTS` also keeps an unused `_speakers` parameter (L147) for an upstream call shape no caller uses.
   - **Fix:** Move `speech-text.ts` (it has no imports) to `packages/shared`, import it in the backend and in `lib/read-aloud.ts`, and delete `lib/tts.ts` with its parity tests. The phone needs `"@sanctum/shared": "*"` and an alias beside `@aerie/shared` in vite.config.ts and tsconfig.json (vitest already has one).
   - **If we skip it:** About 220 lines duplicated, and the next rule fix shows a different "can read aloud" answer on the phone than the server gives.

3. **The sentences for each voice error are written twice, and have already drifted** (Sanctum-written, `packages/phone/src/lib/voice-lines.ts:L4-27`, `packages/phone/src/aerie/socket.ts:L768`; rooms `packages/frontend/src/components/voiceSession.ts:L182-193, L207`; type `packages/shared/src/protocol.ts:L16`)
   - **What this is:** The server sends a `reason` (idle, too_long, busy, server_busy, lost, too_fast, failed, ...). Each app turns it into one plain sentence.
   - **Problem:** The phone and the rooms each keep their own list of reasons and their own sentences, and neither uses the shared `TranscriptionReason`. A commit on this branch says the goal is "the same plain sentence as the rooms", yet today `too_fast`, `too_long`, `idle` and `failed` read differently (phone: "That recording sent audio faster than the server accepts"; rooms: "That recording was arriving faster than it could be taken in"). The end-reason list is also spelled out again inline in socket.ts:L768.
   - **Fix:** Put one `Record<TranscriptionReason, string>` and an `END_REASONS` list in `packages/shared` next to the type; the phone adds only its own client reasons (`mic_blocked`, `offline`, ...). Use it in voice-lines.ts, socket.ts and voiceSession.ts. About -40 lines.
   - **If we skip it:** A new server reason gets a sentence in one app and a generic line in the other, and the wording keeps drifting.

4. **A second copy of the fake React hook runtime for tests** (Sanctum-written, `packages/phone/src/test-helpers/hookRuntime.ts:L1-117`; original `packages/frontend/src/test-helpers/hookRuntime.ts:L1-103`)
   - **What this is:** A small stand-in for React's hooks so component tests can mount without a DOM.
   - **Problem:** The phone copy is the rooms file plus `useSyncExternalStore`, `useLayoutEffect` and a `stopPropagation` on click; its header says "the phone package's own copy ... (the two packages share no code)". But phone tests already import other packages' source by path (`lib/tts.test.ts:L3` imports the backend). A fix to the runtime now has to be made twice.
   - **Fix:** Add the two hooks and `stopPropagation` to the frontend file, import it from the phone tests by relative path, delete the phone copy and its sanctumOnly entry. About -100 lines.
   - **If we skip it:** Two test runtimes drift; a test passes in one package and the same pattern fails in the other.

5. **Two transcription paths in one function, each with its own timeout race** (Sanctum-written, `packages/backend/src/services/ws.ts:L1013-1148`, see `L1042` and `L1089`)
   - **What this is:** `handleVoiceStop` turns a finished recording into text, then either returns the words (dictation) or posts them as a message (rooms).
   - **Problem:** The dictation branch (L1062-1078) copies the rooms branch's abort controller, `setTimeout(voiceTuning.transcribeMs)`, never-resolving race promise and error reporting, and the second `const give` (L1089) shadows the first (L1042). Changing the timeout or the error rule means editing both.
   - **Fix:** One timed transcribe block: run prosody only when not dictation, and after `tell({status:'complete'})` return when dictation. Keep the outer `give` and its `calledOff` check. About -15 lines.
   - **If we skip it:** The next timeout fix lands in one branch only.

6. **A component extracted only so a test can read its padding** (carried slot `packages/phone/src/components/MessageListFrame.tsx:L1-16`, test `components/MessageListFrame.test.tsx:L1-53`, use `App.tsx:L1596, L1642`)
   - **What this is:** The `<main>` that scrolls the messages, moved out of App.tsx into its own file.
   - **Problem:** The file says why: "moved here so its bottom padding ... can be tested". It adds a carried.json entry, a header, a 53-line test with a mocked React, and its class list still says `pb-6` while the inline style overrides the bottom padding.
   - **Fix:** Put the `<main>` back in App.tsx with `data-message-list` and `style={{ paddingBottom: 'calc(1.5rem + var(--float-reserve, 0px))' }}` (and drop `pb-6`); delete the file, its test and its carried.json entry. The behaviour stays covered by `lib/float-reserve.test.ts`. About -65 lines.
   - **If we skip it:** One more file, header and manifest entry for a single element.

7. **Tests that read CSS and class strings instead of behaviour** (Sanctum-written, `packages/phone/src/lib/rec-dot.test.ts:L1-29`, `packages/phone/src/lib/reaction-cell.test.ts:L10-17`, `packages/phone/src/components/message-tray.test.tsx` "a long reaction name" block)
   - **What this is:** Checks that the recording dot pulses by size, and that a long reaction name ends in an ellipsis.
   - **Problem:** rec-dot.test parses `index.css` with a hand-written brace matcher and looks for `scale(0.7)`, `0%, 100%`, `50%` and the absence of the word `opacity`. The other two look for Tailwind class names in a string (`inline-block`, `text-ellipsis`, not `shrink-0`). Writing the same rule another way breaks them; breaking the look in the browser does not.
   - **Fix:** Delete them. If the dot's contrast must be held, that is a screenshot check, not a text match. About -45 lines.
   - **If we skip it:** Every restyle needs a test edit that proves nothing.

## Nice to have

8. **A third ping-and-wait loop in the socket** (Sanctum edit in carried `packages/phone/src/aerie/socket.ts:L172-222`)
   - **What this is:** `watchLiveness` probes the line every 5 s while recording and gives up after two unanswered 8 s waits.
   - **Problem:** The socket already has a 30 s heartbeat with a pong timeout (L224-237, which this branch made set 'reconnecting') and a ping-on-wake check (L950-963). All three send a ping and wait for an answer, with their own timers and timestamps (`lastPongAt` and the new `lastInboundAt`).
   - **Fix:** Let the heartbeat take an interval and a miss count; while recording call it with 5 s and 2. DictationMic already reacts to `connectionState !== 'connected'`. About -30 lines.
   - **If we skip it:** Liveness rules live in three places in one file.

9. **Small leftovers** (Sanctum-written)
   - **What this is:** Bits with no reader.
   - **Problem:** `cancelsIgnored` is incremented (`backend/src/services/voice-recording.ts:L115`, `ws.ts:L466`) and never read, not even by a test. `NO_RETRY_REASONS` (`phone/src/lib/voice-lines.ts:L46`) has no user. `clock` in `DictationMic.tsx:L30` repeats `formatClock` from `lib/audio-safe.ts:L19`. `voiceNotesOf(km.metadata)` runs twice on one line (`aerie/adapter.ts:L156`). `typing?` is optional and gets a made-up `{ switch: 'unset', speechKey: true }` fallback (`backend/src/services/setup-status.ts:L48, L258`) though `gatherFacts` always sets it. `GET /preferences` (`routes/api.ts:L1765-1772`) still parses and overlays the file by hand, the same as the new `currentYamlLayer()`.
   - **Fix:** Delete or reuse each. About -12 lines.
   - **If we skip it:** Small, but each one sends a reader looking for a caller.

Verdict: Ship. Fix 1, 2 and 3 first if possible: they are the largest dead or duplicated pieces, and 3 is already showing different words in the two apps.

Lean: -900 lines possible (about 370 call/VAD code, 220 cleaner copy and parity tests, 40 sentences, 100 hook runtime, 15 transcription paths, 65 list frame, 45 text-matching tests, 30 liveness, 12 leftovers).

Not checked: the upstream recorder at d33f56d was not available, so Sanctum's edits inside `aerie/voice-recorder.ts` were judged only by what Sanctum calls; the ErrorToast/toast-place/float-reserve measuring (about 170 lines) may be replaceable by CSS stacking, but I could not prove the short-screen cases without a browser; I did not run tsc or the tests; docs and NOTICE were not reviewed.
