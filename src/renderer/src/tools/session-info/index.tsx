// The Session info tool (C11 execution document, Interfaces "Session info tool"; X5 as C8a landed it): one tab per
// session, pinnable, registered with C8a's host through `registerPanelTool`; the six sections in `SessionInfoView`.
import { Mark } from '../../ui/Mark';
import type { PanelTool } from '../../panel/tool';
import { INFO } from './copy';
import { SessionInfoView, type SessionInfoState } from './SessionInfoView';

export const SESSION_INFO_TOOL_ID = 'session-info';

function InfoIcon({ className }: { className?: string }) {
  return (
    <Mark className={className}>
      <circle cx="10" cy="10" r="7.8" />
      <path d="M9.1 9.4h1v4.5h.85" strokeWidth="1.8" />
      <circle cx="10" cy="6.1" r="1.05" fill="currentColor" stroke="none" />
    </Mark>
  );
}

export const sessionInfoTool: PanelTool<SessionInfoState> = {
  id: SESSION_INFO_TOOL_ID,
  title: INFO.title,
  icon: InfoIcon,
  pinnable: true,
  multiInstance: false,
  createState: () => ({ openedAt: new Date().toISOString() }),
  beforeClose: async () => true,
  dispose: () => {},
  render: SessionInfoView,
};

export { autoModeLane, reviewsOf, type Lane } from './lane';
export { SessionInfoView, type SessionInfoState } from './SessionInfoView';
