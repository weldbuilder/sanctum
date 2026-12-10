// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: smaller registry.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { migrateAppIds, APPS, trimTrailingEmpty, drawerColumnsOf, seedLayoutFrom } from './apps';

test('the registry holds the apps this build carries, and Messages is on the dock', () => {
  assert.deepEqual(APPS.map((a) => a.id), ['messages', 'settings', 'games', 'screening', 'shelf']);
  assert.ok(APPS.find((a) => a.id === 'messages')?.dock);
});

test('saved dock and layout ids pass through unchanged: this build keeps no retired aliases', () => {
  assert.deepEqual(migrateAppIds(['messages', 'games', 'messages']), ['messages', 'games']);
});

test('empty rows after the last app are trimmed, and gaps between apps stay', () => {
  // Each rearrange used to save two padded empty rows onto the end, so a
  // drawer moved about three times scrolled six rows into nothing.
  assert.deepEqual(trimTrailingEmpty(['a', null, 'b', null, null, null, null, null, null, null, null]), ['a', null, 'b']);
  assert.deepEqual(trimTrailingEmpty([null, 'a']), [null, 'a']);
  assert.deepEqual(trimTrailingEmpty([null, null]), []);
  assert.deepEqual(trimTrailingEmpty(['a', 'b']), ['a', 'b']);
});

test('the drawer is four in a row unless their person picks five', () => {
  assert.equal(drawerColumnsOf(undefined), 4);
  assert.equal(drawerColumnsOf(5), 5);
  assert.equal(drawerColumnsOf('5'), 4);
  assert.equal(drawerColumnsOf(6), 4);
});

test('a row size opened for the first time starts from the other order, without its gaps', () => {
  assert.deepEqual(seedLayoutFrom(['a', null, 'b', 'c', null, 'd']), ['a', 'b', 'c', 'd']);
});
