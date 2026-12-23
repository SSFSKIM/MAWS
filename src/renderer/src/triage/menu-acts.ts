// Go ▸ Complete session and Archive session, and their rows in the palette: the acts of a session's row, for the session on
// screen.
import { registerAction } from '../keymap/actions-runtime';
import { tabOnScreen, useLayout } from '../stores/layout';
import { archive, complete } from './acts';

export function registerTriageActions(): () => void {
  const offs = ([['session.complete', complete], ['session.archive', archive]] as const).map(([id, run]) =>
    registerAction(id, () => {
      const tab = tabOnScreen(useLayout.getState());
      if (tab?.kind === 'session') void run(tab.appSessionId);
    }));
  return () => offs.forEach((off) => off());
}
