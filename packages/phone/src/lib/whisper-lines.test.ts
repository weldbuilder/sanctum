// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: unused code removed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { whispersToHeadings } from './whisper-lines.ts';

test('a marker just inside the italics still whispers, and the italics stay', () => {
  assert.equal(whispersToHeadings('*-# whispering*\n-# small\nplain'), '###### *whispering*\n###### small\nplain');
  assert.equal(whispersToHeadings('a *-# b*'), 'a *-# b*');
  assert.equal(whispersToHeadings('-#no space\na -# b'), '-#no space\na -# b', 'only a line that opens with the marker and a space whispers');
  assert.equal(whispersToHeadings('-# -# twice'), '###### -# twice', 'one marker is used');
});
