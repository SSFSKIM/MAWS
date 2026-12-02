// Edit above a compaction over probe 7b's recordings (UX wave U3b, landing 2; docs/doperpowers/plans/2026-11-15-ux-wave-
// U3b-transcript-rows-find.md, decision 35, Interfaces §P, Acceptance 28, Engine facts 22 and 23): ONE and TWO typed and
// answered, `/compact`, THREE typed and answered. In the process that compacted, the engine's rewind onto TWO was
// accepted; in the same session launched again, refused. Each recording is read through the engine host's normaliser
// under a launch of its own, and the session's engine status is set in the sessions store, which the app's adapter reads.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { ChainFollower } from '../../../engine-host/fs/chain-follower';
import { Normalizer } from '../../../engine-host/normalizer';
import { status } from '../../../../test/support/builders';
import { FIXTURE_DIR, loadUxwaveJournal } from '../../../../test/support/fixtures';
import { MemoryFileReader } from '../../../../test/support/memory-reader';
import { useSessions } from '../stores/sessions';
import { compactionLaunchesOf, editCrossing } from './model/answer-actions';
import { rowsOf } from './model/derive';
import { applyEvents, createState } from './model/reduce';
import type { Row } from './model/rows';
import { runningLaunchOf } from './shell';

const APP = '0f0e0d0c-0000-4000-8000-0000000ed17c' as AppSessionId;
const SESSION = '3b14ce59-c71b-487c-8a26-3cd7d0e9737e';

/** A recording's journal through the engine host's normaliser, as launch `launchId` of the session produced it; with
 *  `beforeRewind`, its rows stop where the probe issued its rewind, the moment a person would press Edit. */
function launched(name: string, launchId: string, { beforeRewind = false } = {}): SessionEvent[] {
  const rows = loadUxwaveJournal(name);
  const rewind = beforeRewind ? rows.findIndex((row) => (row.frame as { event?: string }).event === 'uxw_sent') : -1;
  const normalizer = new Normalizer({ appSessionId: APP, launchId, sessionId: null });
  return (rewind < 0 ? rows : rows.slice(0, rewind)).flatMap((row) => normalizer.push(row));
}
/** The file route: the chain follower over the transcript file's bytes. */
async function fromFile(name: string): Promise<SessionEvent[]> {
  const events: SessionEvent[] = [];
  const text = readFileSync(join(FIXTURE_DIR, 'uxwave', `${name}.transcript.jsonl`), 'utf8');
  const follower = new ChainFollower(new MemoryFileReader(text), SESSION as SessionId, null, (e) => e.t === 'events' && events.push(...e.events), { holders: () => 0 });
  await follower.start();
  follower.stop();
  return events;
}
const drawn = (events: SessionEvent[]): Row[] => rowsOf(applyEvents(createState(null, null), events));

/** The window's status for the session, as the sessions store holds it. */
const holds = (over: { launchId: string; process: 'ready' | 'exiting' | 'exited' } | null) =>
  useSessions.setState({ engine: over === null ? new Map() : new Map([[APP, { ...status(APP), ...over }]]) });
/** Each owner's message as `[the word it asks for, whether Edit is drawn]`, Edit by today's test and the mount's rule. */
function edits(rows: Row[]) {
  const crossed = compactionLaunchesOf(rows);
  const running = runningLaunchOf(useSessions.getState().engine.get(APP));
  return rows.flatMap((row) => {
    if (row.kind !== 'user') return [];
    const launches = crossed.get(row.id);
    return [[row.text.match(/word ([A-Z]+)\.|\/compact/)?.[1] ?? row.text.trim(), row.editable && !row.pending && (launches === undefined || editCrossing(launches, running))]];
  });
}

afterEach(() => holds(null));

describe('Edit above a compaction over the recorded sessions (probe 7b)', () => {
  it('in the process that compacted: drawn on ONE and TWO above the boundary, on the /compact bubble and below it; gone when the process ends', () => {
    const rows = drawn(launched('u3b-editcmp-two-above', 'LIVE1', { beforeRewind: true }));
    expect(rows.filter((row) => row.kind === 'boundary' && row.boundaryKind === 'compaction')).toHaveLength(1);
    holds({ launchId: 'LIVE1', process: 'ready' });
    expect(edits(rows)).toEqual([['ONE', true], ['TWO', true], ['/compact', true], ['THREE', true]]);
    for (const process of ['exiting', 'exited'] as const) {
      holds({ launchId: 'LIVE1', process });
      expect(edits(rows), process).toEqual([['ONE', false], ['TWO', false], ['/compact', true], ['THREE', true]]);
    }
    holds(null); // no status in this window
    expect(edits(rows)).toEqual([['ONE', false], ['TWO', false], ['/compact', true], ['THREE', true]]);
  });

  it('after a restart: the boundary is the first launch’s, so the second, running, draws no Edit above it', () => {
    const rows = drawn([...launched('u3b-editcmp-two-above-resumed-first', 'FIRST'), ...launched('u3b-editcmp-two-above-resumed', 'SECOND')]);
    holds({ launchId: 'SECOND', process: 'ready' });
    const [one, two, compact, three, after] = edits(rows);
    expect([one, two, compact, three]).toEqual([['ONE', false], ['TWO', false], ['/compact', true], ['THREE', true]]);
    expect(after).toEqual(['AFTER', true]); // the resumed process's own prompt ("… then the word AFTER."), after its refused rewind
  });

  it('read from the transcript file: the window cannot tell which process compacted, so no Edit above the boundary whatever runs', async () => {
    const rows = drawn(await fromFile('u3b-editcmp-two-above-resumed-first'));
    expect(rows.some((row) => row.kind === 'boundary' && row.boundaryKind === 'compaction')).toBe(true);
    holds({ launchId: 'FIRST', process: 'ready' });
    expect(edits(rows).slice(0, 4)).toEqual([['ONE', false], ['TWO', false], ['/compact', true], ['THREE', true]]);
  });
});
