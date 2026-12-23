// The line above another session's conversation in this one's space (session tabs, 2026-12-22, Binding 4): which session it
// is, where it sits, and the way to its own space.
import type { AppSessionId } from '@shared/graph/ids';
import { tabId } from '@shared/ipc/schema/layout';
import { SPACE_COPY } from '../shell/copy';
import { useLayout } from '../stores/layout';
import { TabMark, useTabLabel } from './tab-label';
import { useSessionPlace } from './session-place';

export function GuestHeader({ appSessionId }: { appSessionId: AppSessionId }) {
  const label = useTabLabel({ id: tabId({ kind: 'session', appSessionId }), kind: 'session', appSessionId, pinned: false });
  const place = useSessionPlace(appSessionId);
  return (
    <div data-guest-header={appSessionId} className="flex h-9 shrink-0 items-center gap-2 border-b border-border pr-1.5 pl-3 text-ui">
      <TabMark label={label} />
      <span className="min-w-0 shrink truncate font-medium" title={label.title}>{label.title}</span>
      {place !== null && <span className="min-w-0 flex-1 shrink-[4] truncate text-ui-sm text-fg-muted">{place}</span>}
      <button
        type="button"
        onClick={() => useLayout.getState().openSession(appSessionId)}
        className="ml-auto h-6 shrink-0 rounded-sm border border-border px-2 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2"
      >
        {SPACE_COPY.goTo}
      </button>
    </div>
  );
}
