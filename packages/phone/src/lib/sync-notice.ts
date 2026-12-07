// When the house does not take the settings, the person is told once, in plain words, and not again until a save has worked.
export const SYNC_FAILED_MESSAGE = 'Your settings are saved on this phone, but not in Sanctum. They will not follow you to another device until that works.';

/** Returns a function to call with each save's outcome; it speaks on the first failure of a run. */
export function makeSyncNotifier(say: (message: string) => void): (saved: boolean) => void {
  let told = false;
  return (saved) => {
    if (saved) { told = false; return; }
    if (told) return;
    told = true;
    say(SYNC_FAILED_MESSAGE);
  };
}
