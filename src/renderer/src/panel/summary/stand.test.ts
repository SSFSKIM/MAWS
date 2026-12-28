import { describe, expect, it } from 'vitest';
import { boardItemId } from '@shared/attention/board-item';
import { sheetItemId } from '@shared/attention/sheet-item';
import type { AttentionItem } from '@shared/graph/attention';
import type { LastTurn } from './last-turn';
import { askedSince, runningOf, STAND_COPY, standOf, type StandFacts } from './stand';

const NONE: StandFacts = { offline: false, turn: null, digest: null, held: null, listed: null, asks: null, work: false, compacting: false, read: true, last: null };
const digest = (phase: NonNullable<StandFacts['digest']>['phase'], over: Partial<NonNullable<StandFacts['digest']>> = {}): StandFacts['digest'] => ({ phase, activity: null, turnStartedAt: null, lastTurnEndedAt: null, ...over });
const turn = (over: Partial<LastTurn> = {}): LastTurn => ({ turnId: 'turn:u1' as LastTurn['turnId'], state: 'completed', startedAt: '2026-12-20T10:00:00.000Z', endedAt: '2026-12-20T10:14:00.000Z', activity: null, failures: [], error: null, ...over });
const stand = (facts: Partial<StandFacts>) => standOf({ ...NONE, ...facts }, 'studio');

describe('how a session stands', () => {
  it('works: the running call, since the turn began, by the transcript before the digest', () => {
    const last = turn({ state: 'working', endedAt: null, activity: 'Running the tests' });
    expect(stand({ digest: digest('working', { activity: 'Running npm', turnStartedAt: '2026-12-20T10:00:01.000Z' }), last })).toEqual({ kind: 'working', headline: 'Running the tests', since: last.startedAt, ended: null });
    expect(stand({ digest: digest('working', { activity: 'Running npm', turnStartedAt: '2026-12-20T10:00:01.000Z' }) })).toMatchObject({ headline: 'Running npm', since: '2026-12-20T10:00:01.000Z' });
    expect(stand({ digest: digest('working'), compacting: true })).toMatchObject({ headline: STAND_COPY.compacting });
  });

  it('waits since its oldest request, or since its process says, and never since the turn began', () => {
    const last = turn({ state: 'working', endedAt: null });
    const [asked, blocked] = ['2026-12-20T10:05:00.000Z', '2026-12-20T10:06:00.000Z'];
    expect(stand({ digest: digest('waiting'), asks: asked, last })).toEqual({ kind: 'waiting', headline: 'Waiting for you', since: asked, ended: null });
    expect(stand({ held: { state: 'blocked', since: blocked, what: null }, last })).toMatchObject({ kind: 'waiting', since: blocked });
    expect(stand({ digest: digest('waiting', { turnStartedAt: last.startedAt }), last })).toMatchObject({ kind: 'waiting', since: null });
  });

  it('is held by the oldest request that waits for an answer, and by no task of the board nor question of the sheet', () => {
    const item = (id: string, minute: number, requestId: string | null = id) => ({ id, state: 'pending', createdAt: `2026-12-20T10:0${minute}:00.000Z`, request: { requestId } }) as unknown as AttentionItem;
    expect(askedSince([item('r2', 7), item('r1', 5), item('notice', 1, null), item(boardItemId('t9'), 2), item(sheetItemId('a2a2d000-0000-4000-8000-000000000001', 'q9'), 3)])).toBe('2026-12-20T10:05:00.000Z');
    expect(askedSince([item(boardItemId('t9'), 2)])).toBeNull();
    expect(askedSince([{ ...item('lane-a:r3', 2), kind: 'async_input' } as AttentionItem])).toBeNull(); // a question the agent works on beside
  });

  it('is over: how it ended, when and how long it took', () => {
    expect(stand({ digest: digest('idle'), last: turn() })).toEqual({ kind: 'finished', headline: 'Finished', since: null, ended: { at: '2026-12-20T10:14:00.000Z', tookMs: 14 * 60_000 } });
    expect(stand({ digest: digest('idle'), last: turn({ state: 'stopped' }) })).toMatchObject({ kind: 'stopped' });
    expect(stand({ digest: digest('failed'), last: turn() })).toMatchObject({ kind: 'failed' });
  });

  it('a turn left open in a session that rests is neither finished nor stopped', () => {
    expect(stand({ digest: digest('exited'), last: turn({ state: 'working', endedAt: null }) })).toMatchObject({ kind: 'rest', headline: 'Not running now', ended: null });
  });

  it('a turn that ran when the session was last seen is not said to be over before its machine says how it stands', () => {
    const last = turn({ state: 'working', endedAt: null });
    expect(stand({ kept: 'Catching up with studio…', last })).toEqual({ kind: 'rest', headline: 'Catching up with studio…', since: null, ended: null });
    expect(stand({ kept: 'Catching up with studio…', listed: 'busy', last })).toEqual({ kind: 'working', headline: STAND_COPY.working, since: null, ended: null }); // the listing's word of now, which names no turn
    expect(stand({ kept: 'Catching up with studio…', last: turn() })).toMatchObject({ kind: 'finished' });
  });

  it('nothing run yet is said only once its transcript is read', () => {
    expect(stand({ digest: digest('idle') })).toMatchObject({ kind: 'unstarted' });
    expect(stand({ digest: digest('idle'), read: false })).toMatchObject({ kind: 'rest' });
  });

  it('a machine that is away has no state of now, whatever was last heard', () => {
    expect(stand({ offline: true, listed: 'busy', digest: digest('working') })).toEqual({ kind: 'away', headline: 'studio is offline', since: null, ended: null });
  });

  it('background work after the turn is said as such, with when the turn ended', () => {
    expect(stand({ digest: digest('idle', { background: { waiting: 0 } }), last: turn() })).toMatchObject({ kind: 'background', ended: { at: turn().endedAt } });
  });
});

describe('whether it runs, by the one source that knows', () => {
  const running = (facts: Partial<StandFacts>) => runningOf({ ...NONE, ...facts });
  it('a bridge before every record of the session', () => {
    expect(running({ turn: { running: true }, digest: digest('foreign'), held: { state: 'idle', since: null, what: null } })).toBe('working');
    expect(running({ turn: { running: true }, asks: '2026-12-20T10:05:00.000Z' })).toBe('waiting');
    expect(running({ turn: { running: false }, digest: digest('foreign') })).toBe('rest');
    expect(running({ turn: { running: false, unknown: true } })).toBe('unknown');
    // a command it left running is the engine's record's to say, or the listing's of another machine
    expect(running({ turn: { running: false }, listed: 'shell' })).toBe('background');
    expect(running({ turn: { running: false }, held: { state: 'shell', since: null, what: null } })).toBe('background');
  });
  it('works in the background while agents or commands of its own run, whoever holds it, and not over a turn or a request', () => {
    const work = true;
    expect(running({ work, turn: { running: false }, digest: digest('foreign') })).toBe('background'); // a terminal's, by its bridge
    expect(running({ work, digest: digest('foreign'), held: { state: 'idle', since: null, what: null } })).toBe('background');
    expect(running({ work, listed: 'idle' })).toBe('background'); // another machine's
    expect(running({ work, digest: digest('idle') })).toBe('background'); // MAWS's own
    expect(stand({ work, listed: 'idle', last: turn() })).toMatchObject({ kind: 'background', headline: 'Working in the background' });
    expect(running({ work, turn: { running: true } })).toBe('working');
    expect(running({ work, digest: digest('waiting') })).toBe('waiting');
    expect(running({ work, digest: digest('exited') })).toBe('rest'); // its process is gone, and what it ran with it
  });
  it('a listing, where nothing else says', () => {
    expect(running({ listed: 'busy' })).toBe('working');
    expect(running({ listed: 'idle' })).toBe('rest');
    expect(running({ listed: 'done' })).toBe('rest');
    expect(running({ listed: '' })).toBe('unknown');
  });
  it('a terminal’s session that says nothing is not known, not at rest', () => {
    expect(running({ digest: digest('foreign') })).toBe('unknown');
  });
});
