// A pull request as a tab of a session's space (docs/doperpowers/specs/2026-12-22-pull-requests-design.md, "In a
// session"): one tab for each pull request there, brought forward by a second open, in whichever place it stands. The
// tab lands in the space of the session it was opened from and brings no other session forward (session tabs, Binding 6).
import type { AppSessionId } from '@shared/graph/ids';
import { pullOfUrl, type PullRef } from '@shared/graph/pull-request';
import type { PullState } from '@shared/ipc/schema/pulls';
import { panelHost, shownSession, usePanelHost } from '../panel/host';
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import type { Part } from './store';

export const PULL_TOOL = 'pull-request';
/** What a tab holds: the pull request, and what it was called and stood at when it was read last, for the next start; an open names the part it is about. */
export type PullParams = PullRef & { title?: string; state?: PullState; part?: Part };

// A side thread stands beside its parent's conversation, and so does what is opened from it. A conversation this window
// has no space for (a listed one, read in another's tool) is no place: the tab goes beside what is shown.
function spaceOf(from: AppSessionId | null): AppSessionId | null {
  const { records } = useSessions.getState();
  const lineage = from === null ? null : records.get(from)?.lineage;
  const session = lineage?.kind === 'side-thread' ? lineage.parentAppSessionId : from;
  return session !== null && records.has(session) ? session : shownSession();
}

/** The part of a pull request a GitHub address opens on, where it names one: its files, its checks, or one remark. */
export function partOfUrl(url: string): Part | null {
  const { pathname, hash } = new URL(url);
  const page = pathname.split('/')[5];
  if (page === 'files' || page === 'changes') return hash.startsWith('#r') || hash.startsWith('#discussion_r') ? 'talk' : 'files';
  if (page === 'checks') return 'checks';
  return /^#(?:issuecomment-|discussion_r|pullrequestreview-)/.test(hash) ? 'talk' : null;
}

/** Opens a pull request's address in the app, for the session it was pressed in; false: it is none, or there is no session to put it beside. */
export function openPullUrl(from: AppSessionId | null, url: string): boolean {
  const pull = pullOfUrl(url);
  const session = pull === null || !usePanelHost.getState().tools.has(PULL_TOOL) ? null : spaceOf(from);
  if (pull === null || session === null) return false;
  openPullTab(session, pull, partOfUrl(url));
  return true;
}

/** Opens a pull request as a tab of a session's space, or brings the one it has there forward. */
export function openPullTab(session: AppSessionId | null, pull: PullRef, part: Part | null = null): void {
  if (session === null || !usePanelHost.getState().tools.has(PULL_TOOL)) return;
  const tab = panelHost.addTool<PullParams>(PULL_TOOL, { appSessionId: session, params: { ...pull, ...(part !== null && { part }) } });
  const layout = useLayout.getState();
  if (layout.panelParams[tab] === undefined) layout.setPanelParams(tab, pull);
}
