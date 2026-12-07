/** Fired on the window after a preferences save succeeds, so what depends on them (the markers, the hidden list) reads again. */
export const PREFS_SAVED_EVENT = 'sanctum:prefs-saved';
export const announcePrefsSaved = (): void => { try { window.dispatchEvent(new Event(PREFS_SAVED_EVENT)); } catch { /* no window */ } };
