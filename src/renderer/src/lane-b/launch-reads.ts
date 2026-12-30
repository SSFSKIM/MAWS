// RW10 G13 (docs/doperpowers/specs/2026-12-30-rw10-g13-first-answer-design.md): every read of a session's launch, as one of
// three answers: what was read, that what it was asked of is gone (another launch, or another build that places its events
// elsewhere), or that it failed. Nobody else in the window takes a launch's command by its result, so that no failure is
// ever read as nothing being there, and an answer covers what was asked for only where it says so (`covers`): all of it,
// nothing left out, the history there. What isn't covered isn't known yet.
import type { AppSessionId } from '@shared/graph/ids';
import { FIRST_ANSWER_BYTES } from '@shared/graph/light-event';
import type { OpeningBasis } from '@shared/graph/opening-basis';
import type { CommandInput, CommandResult, MawsBridge } from '@shared/ipc/schema';
import type { ContentPage, EarlierPage, EventsSnapshot } from '@shared/ipc/schema/session';

export type LaunchRead<T> = { is: 'read'; answer: T } | { is: 'gone' } | { is: 'failed'; why: string };
type Client = Pick<MawsBridge, 'invoke'>;

const GONE = { is: 'gone' } as const;
type Name = 'session.earlier' | 'session.content' | 'session.recentContent' | 'session.events';
async function read<N extends Name, T>(client: Client, name: N, input: CommandInput<N>, of: (value: Extract<CommandResult<N>, { ok: true }>['value']) => T | null): Promise<LaunchRead<T>> {
  try {
    const result = await client.invoke<Name>(name, input);
    // a host of an older build, which took the session over, knows no such read: the launch is opened as it does there
    if (!result.ok) return result.error.code === 'unknown_command' ? GONE : { is: 'failed', why: result.error.message };
    const answer = of(result.value as Extract<CommandResult<N>, { ok: true }>['value']);
    return answer === null ? GONE : { is: 'read', answer };
  } catch (error) {
    return { is: 'failed', why: error instanceof Error ? error.message : String(error) };
  }
}

export const readPage = (client: Client, { launchId, build }: OpeningBasis, app: AppSessionId, before: { seq: number; idx: number }, again = false): Promise<LaunchRead<EarlierPage>> =>
  build === null ? Promise.resolve(GONE) : read(client, 'session.earlier', { appSessionId: app, launchId, build, before: { seq: before.seq, idx: before.idx }, maxBytes: FIRST_ANSWER_BYTES, ...(again && { retry: true as const }) }, ({ page }) => page);

export const readContent = (client: Client, app: AppSessionId, range: { launchId: string; build?: string; after: number; through: number; maxBytes: number }): Promise<LaunchRead<ContentPage>> =>
  read(client, 'session.content', { appSessionId: app, ...range, after: range.after < 0 ? null : range.after }, ({ page }) => page);

/** The newest content of a launch whose host names no build. */
export const readRecent = (client: Client, app: AppSessionId, maxBytes: number): Promise<LaunchRead<{ launchId: string; page: ContentPage }>> =>
  read(client, 'session.recentContent', { appSessionId: app, maxBytes }, ({ recent }) => recent);

/** What the session did after a row, or all it did, where no opening of it is to be had. */
export const readSince = (client: Client, app: AppSessionId, afterSeq: number | null): Promise<LaunchRead<EventsSnapshot & { covers: boolean }>> =>
  read(client, 'session.events', { appSessionId: app, afterSeq, limit: null }, (answer) => ({ ...answer, covers: answer.complete && answer.omitted === undefined && answer.historyUnavailable !== true && answer.provisional !== true }));
