// Switching between Sanctum's two layouts. The choice is the `ui.layout`
// preference on the server; the phone app only ever sets it back to rooms.
import { apiFetch } from '../aerie';
import { companionHref } from './companion-scope';

/** Save `ui.layout = rooms`, then leave for the rooms app. Resolves false (and stays) if the save fails. */
export async function useRoomsLayout(): Promise<boolean> {
  try {
    const res = await apiFetch('/api/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ui: { layout: 'rooms' } }),
    });
    if (!res.ok) return false;
  } catch {
    return false;
  }
  window.location.assign(companionHref('/'));
  return true;
}
