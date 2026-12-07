// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: emotes as text.
// Discord emote tokens in a message come out as their :name: text (no picture is fetched from Discord), and a
// heading line holding only emotes loses its hashes.

import test from 'node:test';
import assert from 'node:assert/strict';
import { discordEmotesToMarkdown } from './discord-emotes.js';

test('a heading line of emotes loses its hashes and shows their names', () => {
  assert.equal(
    discordEmotesToMarkdown('The gentlest end of it:\n# <a:kissing:15> <:makeout:16>'),
    'The gentlest end of it:\n:kissing: :makeout:',
  );
});

test('an emote inside a sentence shows its name, and a heading with words keeps its hashes', () => {
  assert.equal(
    discordEmotesToMarkdown('Look <:birch_behave:9> here\n# Title <:x:1>'),
    'Look :birch_behave: here\n# Title :x:',
  );
});

test('no address on Discord is ever written into the message', () => {
  assert.ok(!discordEmotesToMarkdown('<a:kissing:15> <:x:1>\n# <:y:2>').includes('discord'));
});

test('a message with no emotes is handed back untouched', () => {
  assert.equal(discordEmotesToMarkdown('# A real heading\n<not an emote>'), '# A real heading\n<not an emote>');
});
