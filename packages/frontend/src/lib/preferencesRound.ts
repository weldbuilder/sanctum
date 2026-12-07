import { BASE } from './base';
import { commandCenterOn, forgetCommandCenterAnswer } from './commandCenterOn';
import { useHidden } from '../store/hidden';
import { useLayout } from '../store/layout';
import { useSetupStatus } from '../store/setupStatus';

/** What the app reads when it opens, comes back to the front, or saves preferences. Hidden goes first: its read is the one request the layout and the Command Center then share (lib/readPreferences.ts). */
export function refreshFromServer(force: boolean): void {
  void useHidden.getState().refresh(force);
  void useLayout.getState().refresh();
  void commandCenterOn(BASE);
  void useSetupStatus.getState().refresh(force);
}

/** After a preferences save: the Command Center answer may have changed, and every read is a fresh one. */
export function onPreferencesSaved(): void {
  forgetCommandCenterAnswer();
  refreshFromServer(true);
}
