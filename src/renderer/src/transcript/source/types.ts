// The transcript's input (C6 execution document, Public surface): a source of X1 event batches under the hydration
// protocol, and the player the harness and tests drive a replay with.
import type { SessionEvent } from '@shared/graph/events';
import type { AgentId, EventId, MessageUuid } from '@shared/graph/ids';
import type { StoreApi } from 'zustand';
import type { TranscriptState } from '../model/reduce';

export interface TranscriptSource {
  subscribe(listener: (events: SessionEvent[]) => void): () => void; // batches, in order; the store calls it first
  snapshot(): Promise<SessionEvent[]>; // everything so far; called once, after subscribe
  readonly key?: string; // additive: the store key (`appSessionId`, or `appSessionId:agentId`); absent, the transcript keys the source object
  readonly agentId?: AgentId; // additive: set on a child's source
  // Additive (child source provenance): the source's history changed form (a live child switched to its disk
  // transcript), so the store clears the key's state and runs the hydration protocol again.
  onReset?(listener: () => void): () => void;
  // Additive (the long-transcript window, docs/doperpowers/plans/2026-10-30-long-transcript-window.md): an older page
  // joined the source's history, so the store hydrates the key again from `snapshot()`, staged, keeping what the reader
  // opened; and the older pages themselves, asked as the reader reaches the top (lane A's rule, `useOlderPages`).
  onRebuild?(listener: () => void): () => void;
  readonly older?: OlderPages;
  // Additive (RW5): events the store holds light arrived whole; they take the light ones' place by id. None is news: no
  // other listener of the session's events hears them.
  onContent?(listener: (events: SessionEvent[]) => void): () => void;
  // Additive (RW10 G13): of a launch held from a place on, that place, as of the last snapshot: what the snapshot holds of
  // it before is read and not drawn (`TranscriptState.from`)
  from?(): TranscriptState['from'];
  // Additive: whether the history older than what is loaded holds a message the agent sent the person, or must (lane A,
  // from the style the session runs under), so the to-human view is in force over a window that holds none (the store's
  // `inForce`); false when none does or the source cannot say. The pager's own word for a source with `older`.
  olderMessage?(): boolean;
  // Additive (RW10 P9): the walk back to a message, of a source that pages by other means than `older` (lane A's plane)
  readonly reach?: Required<Pick<OlderPages, 'seek' | 'stopSeek'>>;
}

// A history the host answers one window at a time: whether older history remains, a page on its way, the last page
// that failed and why, and `revision`, which changes with each page the history took in.
export interface OlderPagesState {
  more: boolean;
  loadingOlder: boolean;
  olderFailed: string | null;
  revision: number;
  // Additive: the cron calls older history holds, as the newest window's answer carried them (`cronHistory`), which the
  // Scheduled section folds before the loaded turns' own
  cronHistory?: readonly SessionEvent[];
  // Additive: the history older than what is loaded holds a message to the person, as the last answer said (`olderMessage`)
  olderMessage?: boolean;
  // Additive (RW5, launch.ts): what is older and not loaded begins with events of the running launch, which the key holds
  // light, or its host has (RW10 G13): the line "Loading earlier work" stands above the first row
  unread?: true;
  // Additive (RW10 P3, ../far/window.ts): the last page grew the first text at its start: its row is kept where it ends
  grewAtStart?: boolean;
}

export interface OlderPages {
  readonly state: StoreApi<OlderPagesState>;
  loadOlder(): void;
  // Additive: a jump to a message older than what is loaded walks back to the page holding it (older.ts `seek`), and
  // the reader may give up on the way.
  seek?(target: MessageUuid, progress?: (share: number | null) => void): Promise<SeekResult>;
  stopSeek?(): void;
  // Additive (RW5): of a launch that opened light, its content for what the reader or an action needs whole now (a
  // result too large to travel with the rest, a turn to copy), and for what they will likely want next, of which no
  // failure is said. A source without them holds every event whole.
  whole?(ids: Iterable<EventId>): Promise<WholeResult>;
  ahead?(ids: ReadonlySet<EventId>): void;
  // Additive (RW10 G13): the pages of the running launch back to a place of it, or back to the event a row by that name
  // (`nameOfRow`) is drawn from; `none` when the launch, now all here, has no such event.
  back?(to: { seq: number; idx: number } | { row: string }): Promise<'read' | 'none' | 'failed' | 'stopped'>;
}

/** `whole`: every event asked for is; `too_large`: one passes the most a read carries; `stopped`: the key is read again. */
export type WholeResult = 'whole' | 'too_large' | 'failed' | 'stopped';

// How a seek ended: the message's page is in (`found`, the key rebuilding); the message is not older than what is loaded
// (`held`: in it, on its way, or in no page the source can ask); in none of the history (`absent`); given up or
// superseded (`stopped`); or a page did not load (`failed`).
export type SeekResult = { outcome: 'found' | 'held' | 'absent' | 'stopped' } | { outcome: 'failed'; error: string };

export interface Player {
  play(): void;
  pause(): void;
  step(): void;
  seek(seq: number): void;
  readonly done: boolean;
}
