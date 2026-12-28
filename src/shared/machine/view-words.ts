// What a session's view on another machine (RW4: RemoteViewSchema) means to the person looking at it: the words its tab
// says while the link itself is up (the link's phase has its own, app/machine-mark.ts), and whether a waiting request may
// be answered from it. Main closes controls by these and the window draws by them, so both say the same.
import type { RemoteView } from '../ipc/schema/remote';

/** The words for a session whose stream its machine ended, and for one whose machine lost its own service for it, while the link is up. */
const stoppedWords = (machine: string): string => `${machine} stopped sending this session’s updates`;
const serviceWords = (machine: string): string => `${machine} answers, but the service that runs its sessions doesn’t`;
export const cantOpenWords = (machine: string): string => `${machine} can’t open this session`;
export const catchingUpWords = (machine: string): string => `Catching up with ${machine}…`;
export const requestsUnreadWords = (machine: string): string => `${machine} couldn’t say what waits for an answer here`;

/** RW5: what a tab shows while its machine is asked, or away: the copy this Mac kept, and from when it is ("2h ago", "now"). */
export const savedWords = (ago: string): string => `This is the conversation as of ${ago === 'now' ? 'just now' : ago}`;

/** Whether nothing vouches for the view though the link may be up: its actions close with it. */
export const isStopped = (view: RemoteView): boolean => (view.state === 'last-known' || view.state === 'unknown') && (view.reason === 'service' || view.reason === 'ended');

/** The words of a view its machine stopped vouching for (`isStopped`). */
export const endedWords = (view: RemoteView, machine: string): string => (view.reason === 'service' ? serviceWords : stoppedWords)(machine);

/** Whether the view is on its way to being current: nothing went wrong, and not yet all of it came. */
const isOnItsWay = (view: RemoteView): boolean => view.verifies && (view.state === 'catching-up' || (view.state !== 'current' && (view.reason === null || view.reason === 'route')));

/**
 * RW5: why nothing that acts on the session is offered from a view that was kept from before it was last let go, or null:
 * what it shows of a turn, a request or an answer may be long over. Only a message acts on none of it, and one written
 * while the machine can't be reached waits for it, as from any view.
 */
export function keptWords(view: RemoteView, machine: string, up: boolean, message: boolean): string | null {
  if (view.kept !== true || (message && !up)) return null;
  return up ? (viewLine(view, machine)?.words ?? catchingUpWords(machine)) : `Reconnecting to ${machine}…`;
}

/** How long a view may be on its way before its tab says so: most are through sooner, and a line that flashes tells nothing. */
export const CATCHING_UP_SAID_MS = 1_000;
/** How long a machine may refuse a session it never opened here before the tab says so: one just started there is refused until it is placed. */
export const CANT_OPEN_SAID_MS = 8_000;

/** The tab's line for the view while the link is up, and how long the view stands so before it is said; null for none. */
export function viewLine(view: RemoteView, machine: string): { words: string; afterMs: number } | null {
  if (isStopped(view)) return { words: endedWords(view, machine), afterMs: 0 };
  if (view.reason === 'access') return { words: cantOpenWords(machine), afterMs: CANT_OPEN_SAID_MS };
  if (isOnItsWay(view)) return { words: catchingUpWords(machine), afterMs: CATCHING_UP_SAID_MS };
  if (view.state === 'current' && view.missing.includes('pendingItems')) return { words: requestsUnreadWords(machine), afterMs: 0 };
  return null;
}

/**
 * Why a request waiting in the view can't be answered from it now, or null. On a machine that says when a view is current,
 * only then: the request may have been answered elsewhere since the view was last known. On one that doesn't, as before.
 */
export function answersClosed(view: RemoteView, machine: string): string | null {
  if (!view.verifies) return null;
  if (view.reason === 'not-running' || view.reason === 'access') return null; // nothing waits there, or its own words say why
  if (view.reason === 'route') return `Reconnecting to ${machine}…`;
  return viewLine(view, machine)?.words ?? null;
}
