import { describe, it, expect } from 'vitest';
import { cleanLayout, cleanConnectOrigin, cleanConnectAllow, knownConnectAllow, CONNECT_ALLOW_MAX, UI_LAYOUTS } from './ui.js';

describe('ui.layout', () => {
  it('is rooms or phone', () => {
    expect(UI_LAYOUTS).toEqual(['rooms', 'phone']);
    expect(cleanLayout('rooms')).toBe('rooms');
    expect(cleanLayout('phone')).toBe('phone');
    for (const bad of ['Phone', 'tablet', '', 1, null, undefined, {}]) expect(cleanLayout(bad)).toBeNull();
  });
});

describe('security.connect_allow', () => {
  it('takes https://host and nothing else, lowercased', () => {
    expect(cleanConnectOrigin('https://api.example.com')).toBe('https://api.example.com');
    expect(cleanConnectOrigin(' https://API.Example.com ')).toBe('https://api.example.com');
    expect(cleanConnectOrigin('https://a-b.example.co.uk')).toBe('https://a-b.example.co.uk');
  });
  it('refuses wildcards, paths, ports, queries, credentials, other schemes, IPs and localhost', () => {
    for (const bad of ['https://*.example.com', 'https://example.com/', 'https://example.com/path', 'https://example.com:8443', 'https://example.com?x=1', 'https://user@example.com',
      'http://example.com', 'wss://example.com', '//example.com', 'example.com', 'https://', 'https://example', 'https://1.2.3.4', 'https://localhost', 'https://a.localhost',
      'https://-bad.example.com', 'https://bad-.example.com', 'https://exa mple.com', 'https://exämple.com', '', 5, null, undefined, {}]) {
      expect(cleanConnectOrigin(bad), String(bad)).toBeNull();
    }
  });
  it('refuses anything a browser would read as an IP address: numbers, hex, octal, and a number as the last label', () => {
    for (const bad of ['https://0x7f.0.0.1', 'https://0X7F.0.0.1', 'https://127.1', 'https://2130706433', 'https://0177.0.0.1', 'https://example.123', 'https://example.0x7f',
      'https://a.b.0x1', 'https://example.0x', 'https://1.example.1', 'https://0x7f000001.example.4294967295']) {
      expect(cleanConnectOrigin(bad), bad).toBeNull();
    }
    // A number inside a name, or as an earlier label, is a name.
    for (const good of ['https://123.example.com', 'https://a1.example.com', 'https://example.x1', 'https://0x7f.example.com', 'https://xn--bcher-kva.example']) {
      expect(cleanConnectOrigin(good), good).toBe(good);
    }
  });
  it('a list is clean when every entry is, de-duplicated, at most 20, in the order given', () => {
    expect(cleanConnectAllow([])).toEqual({ ok: true, origins: [] });
    expect(cleanConnectAllow(['https://b.example.com', 'https://a.example.com', 'https://B.example.com'])).toEqual({ ok: true, origins: ['https://b.example.com', 'https://a.example.com'] });
    const twenty = Array.from({ length: CONNECT_ALLOW_MAX }, (_, i) => `https://h${i}.example.com`);
    expect(cleanConnectAllow(twenty).ok).toBe(true);
    expect(cleanConnectAllow([...twenty, 'https://one-more.example.com'])).toEqual({ ok: false, bad: 'more than 20' });
    expect(cleanConnectAllow('https://a.example.com')).toEqual({ ok: false, bad: 'a list' });
    expect(cleanConnectAllow(['https://a.example.com', 'https://*.example.com'])).toEqual({ ok: false, bad: 'https://*.example.com' });
    expect(cleanConnectAllow([3])).toEqual({ ok: false, bad: 'number' });
  });
  it('a hand-edited file drops a bad entry alone and keeps the rest', () => {
    expect(knownConnectAllow(['https://a.example.com', 'nope', 'https://*.x.com', 'https://b.example.com'])).toEqual({ origins: ['https://a.example.com', 'https://b.example.com'], dropped: ['nope', 'https://*.x.com'] });
    expect(knownConnectAllow(undefined)).toEqual({ origins: [], dropped: [] });
    const many = Array.from({ length: 25 }, (_, i) => `https://h${i}.example.com`);
    const k = knownConnectAllow(many);
    expect(k.origins).toHaveLength(20);
    expect(k.dropped).toHaveLength(5);
  });
});
