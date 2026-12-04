# Spec: phone layout step 2, voice (rebuild)

Recovered from the owner's copy of the conversation. The first build (`bash/phone-step2`, 34 commits on phone-layout
step 1, five adversarial passes, then `bash/voice-server-fixes`, seven passes) was lost unpushed. This spec folds
both into one, so the traps found the first time are designed out from the start. See also
`lost-branches-record.md` and `aerie-phone-map.md` in this folder.

## What step 1 already gives (recovered, `bash/phone-layout` 2eff063)

Aerie's phone layout running on Sanctum at `/p/`, 194 carried files with Aerie's copyright line, changed files
marked, `carried.json` and a header test, a Layout choice in Settings, households kept out of the phone layout.

## Scope of step 2

1. **Dictation.** A mic in the phone composer. Tap to record, tap to stop. The words land in the message box for
   the person to read and send. Nothing sends on its own. A cancel control sits beside the timer.
2. **Read aloud** on the companion's messages: a speaker button in the message tray, a "Reading aloud" line, a stop.
3. **Voice-note bubbles** that play: a player with a scrubber, the words underneath, unsafe links refused.
4. **Not set up.** The mic stays visible with a marker and one plain line saying where to switch voice on. Nothing
   hides on its own. Voice switched off is honoured straight after sign-in, without a reload. Signed-out pages make
   no voice requests.
5. Out of scope: the live voice call screen (the server does not yet send streamed audio), rooms as tiles, the
   Studio, home widgets.

## Server

- **Dictation mode.** On main, when a recording stops the server transcribes it and sends it to the companion as a
  message. Add `mode: 'dictation'` on `voice_start`: the transcript goes back to the socket that recorded it and
  nothing is sent or stored. Without the mode the old behaviour is unchanged. This touches the connection the rooms
  layout uses, so it is the riskiest change.
- **Rooms sent dictated messages twice** (older bug, confirmed 4 of 4: two stored messages, two replies, real
  cost). The rooms composer filled the box and submitted while the server had already sent the words. Fix in its
  own commit, no visual change: the words show in the box, the server sends the one message, the box clears. Text
  typed before dictating comes back afterwards; a waiting attachment stays in the box; typing during the pause
  survives.
- **Recording limits** are in `bash/voice-server-limits` (idle 60 s, 24 MB, 30 min, 10,000 chunks, 600 frames a
  minute, recording ids). Step 2 builds on it. `voice_cancel` from the phone must discard the recording on the
  server.
- **Read aloud text** is cleaned on the server before it reaches the speech service (`services/speech-text.ts`,
  `cleanForSpeech`, `limitForSpeech`, `MAX_READ_ALOUD_INPUT` 100,000) and on the phone to decide whether a message
  is speakable (`lib/tts.ts` `cleanForTTS`, `lib/read-aloud.ts` `speakableText`, `speakableTextOrEmpty`).
- Do not add a `voice_out` consent check to `POST /api/tts`, and do not gate the server on `voice.enabled`, until
  the owner decides. The docs say truthfully that the speech key alone turns on voice typing.

## What read aloud must say

- Emphasised words are kept: "That is *not* what I meant" is spoken in full. Stage directions are spoken too
  ("*smiles* Good morning" reads "smiles, good morning"), matching rooms. The owner has not asked for them skipped.
- Maths survives: "2*3*4" and "5 * 3 = 15" reach the speech service intact.
- Labels survive: "Price: $5" and "Note: bring a coat" are spoken in full.
- Bullets lose their markers, dividers are skipped, real symbols stay ("- 5 degrees", "+1 for that").
- Link text is read, the address is not, including link text across two lines.
- Code blocks are not read. A block cut off at the 100,000 limit is dropped only if the whole text closes it.
- Every text rule is linear, with no quantifier on a group. The nine traps in `lost-branches-record.md` are
  requirements.

## Phone behaviour

- **The mic lets go.** Leaving Messages, Back (button, browser back, swipe), Home, the Lock control, hiding the
  page, or leaving while the permission prompt is up cancels the recording and throws it away. Tracks end, the box
  is empty, nothing reaches the speech service. This was a privacy blocker the first time.
- **Server-ended recordings** (idle, too long) stop the recorder, release the mic and show their own sentence.
  Cancelling, Back, locking or switching apps must never produce a late "no sound was arriving" notice
  (`discardOnServer` discards the `:dropped` placeholder; the server stays quiet for it).
- **Sentences**, each plain and blaming no one: mic blocked; no mic; no speech heard; key missing; connection
  dropped ("Nothing was recorded" is wrong for a dropped connection); offline ("You are offline, so voice typing
  can't start", the mic does not open, the line clears when back online, a tap at the instant of reconnecting
  records); idle ("The recording stopped because no sound was arriving."); too long. A provider error becomes one
  plain sentence; raw server text is shown only if non-empty and at most 300 characters, and never raw provider
  text. The sentence is chosen by the machine-readable `reason`, not by matching wording.
- **Recording indicator:** a filled stop square and a pulsing dot by the timer, in the text colour (the accent was
  too faint in four phone themes; worst case measured 3.5:1 across 88 theme combinations), with a floor on the
  pulse and no pulse under reduced motion.
- **The message box keeps its height** (the first build grew it 4 px by accident).
- **The pop-up (toast)** sits above everything that floats above the message box: voice lines, the "Replying to"
  bar, a waiting attachment, the failed-send row, "Stop generating", "Jump to latest". It measures the real top of
  whatever is there, and the header that belongs to Messages (also when Messages was opened from the app drawer).
  It never climbs over the header: on a very short screen it stays under the header and scrolls, overlapping the
  box before the Back button. A scrolled screen cannot push it off the top. It is announced to screen readers.
  "Stop generating" stays tappable for the pop-up's whole life.
- **Step 1 leftovers to fold in:** a very long reaction name ends in an ellipsis instead of being cut at the screen
  edge; the NOTICE line about Byte-Light claims only the part that was carried; resizing must not show a frame of
  overlap on a wrapped reaction row.

## Tests

- Each fix has a test that goes red when the fix is removed (the first build had several that did not; a text match
  on a call name is not a test).
- Component tests used a small home-made helper instead of a new dependency. It runs only in tests.
- The suite also passes in shuffled order.
- Zero real model or speech calls: servers run only inside a loopback-only network namespace with every background
  model call switched off. A bare test server makes about 13 model calls at boot on the owner's sign-in otherwise.

## Still the owner's to decide

Whether the "voice notes" permission also blocks read aloud (lean no); stage directions spoken or skipped (lean
spoken); the voice switch left as is or made real (lean leave; if made real, only an explicit "off" means off);
rooms as link tiles then Aerie's own versions one by one; the trimmed Studio; Aerie's "originally developed by"
line in NOTICE; a real-phone test of the mic letting go on lock.
