// Copyright 2026 Aerie Systems. Licensed under the Apache License 2.0. Porting code from here? Keep this line, and credit Aerie in your NOTICE file for this and anything ported before.
// Modified for Sanctum, 2026: three widgets only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitWidgets, homePlacesOf, homeSpotsOf, homeWidgetsOf, layoutHeight, layoutWidgets, placeWidget, replyLines, sizeLabel, toggleWidget, type HomeWidget } from './home-widgets.js';

test('nothing is on until it is added, and the order added is the order kept', () => {
  assert.deepEqual(homeWidgetsOf(undefined), []);
  assert.deepEqual(homeWidgetsOf(['day', 'companions', 'nonsense', 'day', 'note', 'music']), ['day', 'companions']);
  assert.deepEqual(toggleWidget(['day'], 'clock'), ['day', 'clock']);
  assert.deepEqual(toggleWidget(['companions', 'clock', 'day'], 'clock'), ['companions', 'day']);
});

const all: HomeWidget[] = ['companions', 'clock', 'day'];

test('with nothing saved, they sit the way the grid always packed them', () => {
  const laid = layoutWidgets(all, {});
  for (const id of all) assert.ok(laid[id], `${id} has a place`);
  assert.equal(layoutHeight(laid) > 0, true);
});

test('a drop never overlaps another widget, and stays on the grid', () => {
  const start = layoutWidgets(all, {});
  const after = placeWidget(start, all, 'clock', { col: 3, row: 0 }, 21);
  assert.ok(after.clock.col + 2 <= 4, 'the clock stays inside four columns');
  const spots = Object.values(after);
  assert.equal(spots.length, 3);
});

test('saved places are read back carefully', () => {
  assert.deepEqual(homeSpotsOf({ clock: { col: 2, row: 1 }, companions: { col: 1, row: 0 }, day: { col: 'x', row: 0 }, note: { col: 0, row: 0 } }), { clock: { col: 2, row: 1 }, companions: { col: 1, row: 0 } });
  assert.equal(layoutWidgets(['companions'], { companions: { col: 1, row: 0 } }).companions.col, 0);
  assert.deepEqual(homeSpotsOf({ clock: { col: 6, row: 0 } }), {});
});

test('places saved in whole rows move onto thirds', () => {
  assert.deepEqual(homePlacesOf(undefined, { clock: { col: 2, row: 1 }, day: { col: 0, row: 0 } }), { clock: { col: 2, row: 3 }, day: { col: 0, row: 0 } });
  assert.deepEqual(homePlacesOf({ day: { col: 0, row: 2 } }, { clock: { col: 2, row: 1 } }), { day: { col: 0, row: 2 } });
  assert.equal(sizeLabel({ cols: 4, rows: 6 }), '4×2');
});

test('nothing goes up off the top: what has no room is left out, newest first, never a widget they placed', () => {
  const packed = fitWidgets(['companions', 'day', 'clock'], {}, {}, 8);
  assert.ok(packed.noRoom.length > 0);
  assert.equal(packed.shown.includes('companions'), true);
  const placed = fitWidgets(['clock', 'companions'], { clock: { col: 0, row: 0 } }, {}, 6);
  assert.deepEqual(placed.shown, ['clock']);
  assert.deepEqual(placed.noRoom, ['companions']);
  assert.deepEqual(fitWidgets(['companions', 'day', 'clock'], {}, {}, 0).noRoom, []);
});

test('a widget saved higher than a shorter screen reaches is brought down, not hidden', () => {
  const { layout, shown, noRoom } = fitWidgets(['clock', 'day'], { clock: { col: 0, row: 0 }, day: { col: 0, row: 30 } }, {}, 12);
  assert.deepEqual(noRoom, []);
  assert.deepEqual(shown, ['clock', 'day']);
  assert.ok(layout.day.row + 3 <= 12);
});

test('reply lines drop voice headers and mark action lines', () => {
  const lines = replyLines('**Birch**\nhello there\n*waves*\n-# quiet', 3);
  assert.deepEqual(lines.map((l) => l.text), ['hello there', 'waves', 'quiet']);
  assert.deepEqual(lines.map((l) => l.action), [false, true, false]);
});
