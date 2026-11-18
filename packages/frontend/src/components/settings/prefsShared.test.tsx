import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NOT_SET_UP_TEXT, PrefsPending, readPrefsReply } from './prefsShared';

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
