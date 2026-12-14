// Isolated mode (docs/CONFIGURATION.md "Isolated mode"): an install that runs beside a live one, to test or rehearse a migration. Production memory
// services are neither written nor read (a read can change a service's own state: ranking, counters, audit), unless that service is marked as an
// isolated test service of its own (`revien.isolated: true`, `integrations.mind_cloud.isolated: true`).
import { getSanctumConfig } from '../config.js';
import { getProcessConfig, tenancyEnabled } from '../tenancy/context.js';

/** This install is isolated: its own `isolated: true`, or, in a household, the operator's (which holds for every companion). */
export function isolatedInstall(): boolean {
  if (getSanctumConfig().isolated === true) return true;
  if (!tenancyEnabled()) return false;
  try { return getProcessConfig().isolated === true; } catch { return false; } // no process config (a test harness): only the tenant's own counts
}
