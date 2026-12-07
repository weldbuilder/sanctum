/** Where the configuration file is and what it says RIGHT NOW (not what was loaded at boot): GET /api/preferences and the setup status read it so a save in Settings shows at once. */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import yaml from 'js-yaml';
import { PROJECT_ROOT, CONFIG_FILE_NAMES } from '../config.js';
import { tenantOrNull } from '../tenancy/context.js';
import { readOwnText } from '../tenancy/own-files.js';
import { overlay } from '../../../../scripts/setup-inherit.mjs';

export function findConfigPath(): string | null {
  // Tenant mode: the tenant's own tenant.yaml, never the process's sanctum.yaml.
  // The file is optional for a tenant (defaults plus .env boot it), so the path is returned
  // whether or not it exists yet; readConfigText treats a missing file as empty, and a PUT creates it.
  const tenant = tenantOrNull('findConfigPath');
  if (tenant) return join(tenant.dir, 'tenant.yaml');
  // Resolve against PROJECT_ROOT (repo root), not process.cwd() — npm workspace
  // scripts run with cwd = packages/backend, where no sanctum.yaml exists.
  for (const name of CONFIG_FILE_NAMES) {
    const p = resolve(PROJECT_ROOT, name);
    if (existsSync(p)) return p;
  }
  return null;
}

/** The config file's text, or '' when a tenant has not created its tenant.yaml yet. */
export function readConfigText(configPath: string): string {
  return existsSync(configPath) ? readOwnText(configPath) : '';
}

/** The yaml layer as the file on disk holds it now (a tenant's over the process's), or null when there is no file or it cannot be read. */
export function currentYamlLayer(): Record<string, unknown> | null {
  try {
    const path = findConfigPath();
    if (!path) return null;
    const parsed = (yaml.load(readConfigText(path)) as Record<string, unknown> | null) ?? {};
    const tenant = tenantOrNull('currentYamlLayer');
    return tenant ? (overlay(tenant.file ?? {}, parsed) as Record<string, unknown>) : parsed;
  } catch { return null; }
}
