import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NOT_SET_UP_TEXT, PREFS_CSS, PrefsPending, readPrefsReply, bodyForSaveAll } from './prefsShared';

describe('readPrefsReply', () => {
  it('404 no_config is "setup has not run"; a good body is the preferences; anything else is a failure', () => {
    expect(readPrefsReply(404, { error: 'no_config', message: 'Run setup first' })).toEqual({ kind: 'no_config' });
    const prefs = { identity: { companion_name: 'Echo' } };
    expect(readPrefsReply(200, prefs)).toEqual({ kind: 'ready', prefs });
    expect(readPrefsReply(200, { error: 'No config file found' })).toEqual({ kind: 'failed' });
    expect(readPrefsReply(500, { error: 'Failed to read preferences' })).toEqual({ kind: 'failed' });
    expect(readPrefsReply(404, null)).toEqual({ kind: 'failed' });
  });
});

describe('PrefsPending', () => {
  it('says Loading while it waits, and the not-set-up sentence when the server says setup has not run', () => {
    expect(renderToStaticMarkup(<PrefsPending notSetUp={false} />)).toContain('Loading…');
    const out = renderToStaticMarkup(<PrefsPending notSetUp />);
    expect(out).toContain(NOT_SET_UP_TEXT);
    expect(out).not.toContain('Loading');
    expect(out).not.toContain('Open setup');
  });
  it('offers the in-app setup where the tab has one', () => {
    expect(renderToStaticMarkup(<PrefsPending notSetUp onSetup={() => {}} />)).toContain('Open setup');
  });
});

describe('bodyForSaveAll', () => {
  it('leaves out ui and security: they save from their own controls, so a stale tab cannot undo them', () => {
    const draft = { identity: { companion_name: 'Echo' }, ui: { hidden: ['mind'], layout: 'rooms' }, security: { connect_allow: ['https://a.example.com'] }, sources: { 'ui.layout': 'default' } };
    const body = bodyForSaveAll(draft as never) as Record<string, unknown>;
    expect(body).toEqual({ identity: { companion_name: 'Echo' }, sources: { 'ui.layout': 'default' } });
    expect(draft.ui.layout).toBe('rooms'); // the draft itself is not touched
  });
  it('is the draft as it was when it has neither', () => {
    const draft = { identity: { companion_name: 'Echo' } };
    expect(bodyForSaveAll(draft as never)).toEqual(draft);
  });
});

describe('the preferences radio', () => {
  it('is drawn for a dark plate on Hedgewitch only, so its unselected radio is empty and no other skin moves', () => {
    const rules = PREFS_CSS.split('\n').filter((l) => l.includes('color-scheme'));
    expect(rules).toHaveLength(1);
    expect(rules[0]).toContain('data-material="hedgewitch"');
    expect(rules[0]).toContain(':root:not([data-material])');
    expect(rules[0]).toContain('.prefs-radio-opt input');
    expect(rules[0]).toContain('color-scheme: dark');
  });
});
