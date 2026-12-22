// The word for what the person opened from another session's conversation (Binding 6 of session tabs, 2026-12-22): it is a
// tab of that session now and the screen stays as it is, so a toast says where it went, with the way there.
import { registerElsewhere, useLayout } from '../stores/layout';
import { toast } from '../stores/notices';
import { titleOf } from '../triage/copy';
import { SPACE_COPY } from './copy';

export const connectElsewhere = (): (() => void) =>
  registerElsewhere((session) =>
    void toast({
      id: 'elsewhere', level: 'info', text: SPACE_COPY.openedIn(titleOf(session)), dismissible: true,
      actions: [{ label: SPACE_COPY.goTo, run: () => useLayout.getState().goTo(session) }],
    }));
