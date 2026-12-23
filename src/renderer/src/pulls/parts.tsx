// What the parts of a pull request's view share: its looks, and the context each part reads the pull request from.
import { createContext, useContext } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { PullCheck, PullView } from '@shared/ipc/schema/pulls';
import { CheckIcon, CloseIcon } from '../ui/icons';
import { QuietSpinner } from '../ui/spinner';
import { VIEW } from './copy';
import { SkipIcon } from './icons';
import type { Ask } from './quote';
import type { Author } from './sessions';
import type { Tone } from './standing';

export const NOTE = 'm-0 mb-2 text-ui text-fg-muted [overflow-wrap:anywhere]';
export const ROW = 'flex min-h-8 items-center gap-2.5 rounded-sm px-2.5 outline-focus -outline-offset-2 hover:bg-bg-hover focus-visible:outline-2';
export const LINK = 'cursor-default rounded-sm text-fg-muted underline underline-offset-2 outline-focus hover:text-fg focus-visible:outline-2';
export const TONE: Record<Tone, string> = { good: 'text-success', warn: 'text-warning', bad: 'text-danger', quiet: 'text-fg-muted', info: 'text-info' };

export const Added = ({ count }: { count: number }) => <span className="text-success">+{count.toLocaleString()}</span>;
export const Removed = ({ count }: { count: number }) => <span className="text-danger">−{count.toLocaleString()}</span>;

export function CheckMark({ state }: { state: PullCheck['state'] }) {
  if (state === 'running') return <span className="grid size-4 place-items-center"><QuietSpinner label={VIEW.checkState.running} /></span>;
  if (state === 'passed') return <CheckIcon className="size-4 text-success" />;
  if (state === 'failed') return <CloseIcon className="size-4 text-danger" />;
  return <SkipIcon className="size-4 text-fg-faint" />;
}

/** What was asked for and did not come, with its way to ask again. */
export const Unread = ({ words, busy, again, className }: { words: string; busy: boolean; again(): void; className: string }) => (
  <p className={className}>{words} <button type="button" disabled={busy} onClick={again} className={LINK}>{VIEW.tryAgain}</button></p>
);

export interface Likely { id: AppSessionId; note: string }

export interface PullUi {
  place: string; // where it is drawn (`usePulls`' parts)
  view: PullView; // as shown: at the commit the view stays at
  fresh: boolean; // newer commits arrived: nothing is merged or approved until they are looked at
  author: Author;
  likely: readonly Likely[]; // those offered first where it asks which session
  send(ask: Ask): void; // into a session's message box, asking which where nothing says
  session: AppSessionId | null; // the one it goes to unasked
}
export const PullContext = createContext<PullUi | null>(null);
export function usePullUi(): PullUi {
  const ui = useContext(PullContext);
  if (ui === null) throw new Error('a part of a pull request is drawn outside its view');
  return ui;
}
