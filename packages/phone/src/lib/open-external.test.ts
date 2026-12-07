// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: no native browser sheet.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isOpenableExternalUrl } from './open-external.js';

test('only a real web address is handed to a browser', () => {
  assert.equal(isOpenableExternalUrl('https://example.com/a'), true);
  assert.equal(isOpenableExternalUrl('http://example.com'), true);
  assert.equal(isOpenableExternalUrl('javascript:alert(1)'), false);
  assert.equal(isOpenableExternalUrl('file:///etc/passwd'), false);
  assert.equal(isOpenableExternalUrl(null), false);
  assert.equal(isOpenableExternalUrl(undefined), false);
});
