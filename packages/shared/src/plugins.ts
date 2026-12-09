// What the server and the app both need to know about a plugin's name and tab.

/** A plugin id: the server checks a manifest with it, the app checks the ids in `GET /api/plugins`. */
export const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

/** The names of the built-in rooms in the menu. A plugin's tab may not take one, or it could pass for a room. */
export const ROOM_NAMES: readonly string[] = ['Home', 'Chat', 'Notes', 'Files', 'Browser', 'Command', 'Mind', 'Settings'];
