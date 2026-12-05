// The configuration file as Settings left it, for a tenant: its own tenant.yaml over what it inherits from the process file.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const h = vi.hoisted(() => ({ tenant: null as null | { dir: string; file?: Record<string, unknown> } }));
vi.mock('../tenancy/context.js', async (orig) => ({ ...(await orig<object>()), tenantOrNull: () => h.tenant }));
vi.mock('../tenancy/own-files.js', async (orig) => ({ ...(await orig<object>()), readOwnText: (p: string) => readFileSync(p, 'utf8') }));

import { currentYamlLayer, findConfigPath } from './config-file.js';

let dir = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'cfgfile-')); });
afterEach(() => { h.tenant = null; rmSync(dir, { recursive: true, force: true }); });

describe('currentYamlLayer for a tenant', () => {
  it('reads the tenant\'s own tenant.yaml (never the process file), over what it inherits', () => {
    writeFileSync(join(dir, 'tenant.yaml'), 'voice: { enabled: true }\n');
    h.tenant = { dir, file: { voice: { enabled: false }, identity: { user_name: 'Sam' } } };
    expect(findConfigPath()).toBe(join(dir, 'tenant.yaml'));
    const layer = currentYamlLayer() as { voice: { enabled: boolean }; identity: { user_name: string } };
    expect(layer.voice.enabled).toBe(true);        // the tenant's own file wins
    expect(layer.identity.user_name).toBe('Sam');  // what it inherits shows through
  });
  it('with no tenant.yaml yet, the inherited value shows (the tenant has not changed it)', () => {
    h.tenant = { dir, file: { voice: { enabled: false } } };
    expect((currentYamlLayer() as { voice: { enabled: boolean } }).voice.enabled).toBe(false);
  });
  it('an unreadable file is no layer at all', () => {
    writeFileSync(join(dir, 'tenant.yaml'), 'voice: [unclosed\n');
    h.tenant = { dir, file: {} };
    expect(currentYamlLayer()).toBeNull();
  });
});
