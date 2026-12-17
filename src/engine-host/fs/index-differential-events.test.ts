// The transcript index's differential suite, its M4 share (docs/doperpowers/specs/2026-12-12-transcript-index-design.md,
// Design §9 and acceptance 3, 7 and 8): what only an event-delivering follow has. A follow as the service builds one
// that sends events (a session written elsewhere, an agent's transcript), which holds an index and no log, against test
// support's oracle (B-14), which holds a log and no index, over the same bytes on the same schedule: every batch and state
// each sends, in order and in batch bounds, and every answer, compared as JSON text. Then the same inside one follow
// under the shadow check (its sends compared too), a tail-first read's window, and the reports' unit check for every
// follow. Synthetic content and the repository's fixtures.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { WindowBudget } from '@shared/graph/history-window';
import type { AgentId, AppSessionId, EventId, MessageUuid, ParentToolUseId, SessionId } from '@shared/graph/ids';
import { collectCounts } from '@shared/perf/counters';
import { TRANSCRIPT_FIXTURE_DIR } from '../../../test/support/fixtures';
import { compared, coverIndexSources, joinLines, linesIn, LONG_WINDOW, sessionOf, stamp, withAndWithoutCache } from '../../../test/support/index-differential';
import { shadowCacheOf, SHADOW_BUDGETS, shadowFollow, walkAnswers } from '../../../test/support/index-shadow';
import { longTranscript } from '../../../test/support/long-transcript';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { oracleFollow } from '../../../test/support/oracle-follow';
import { Follow, QuietFollow, type FollowOptions, type HistoryRequest } from './follow';
import { IndexShadowError, Shadow } from './follow-shadow';

coverIndexSources('events');

type Outcome = { value: string } | { refused: string; error: unknown };
const outcome = async (call: () => Promise<unknown>): Promise<Outcome> => {
  try {
    return { value: JSON.stringify(await call()) };
  } catch (error) {
    return { refused: error instanceof Error ? error.message : String(error), error };
  }
};
const said = (o: Outcome) => ('value' in o ? { value: o.value } : { refused: o.refused });

// The oracle and the follow under test asked alike (index-differential-production.test.ts's pairing)
function paired(subject: Follow, oracle: Follow) {
  const diffs: string[] = [];
  let checks = 0;
  const judge = async (what: string, ask: (follow: Follow) => Promise<unknown>) => {
    const [want, got] = [await outcome(() => ask(oracle)), await outcome(() => ask(subject))];
    checks += 1;
    if (JSON.stringify(said(want)) !== JSON.stringify(said(got)) && diffs.length < 5) diffs.push(`${what}: log ${JSON.stringify(said(want)).slice(0, 300)} / index ${JSON.stringify(said(got)).slice(0, 300)}`);
    if ('refused' in want) throw want.error;
    return JSON.parse(want.value) as unknown;
  };
  const pair = {
    get log() {
      return oracle.log;
    },
    get transcriptIndex() {
      return subject.transcriptIndex;
    },
    snapshot: (request: HistoryRequest = {}) => judge(`snapshot ${JSON.stringify(request)}`, (follow) => follow.snapshot(request)),
    seamCursor: (journal: readonly MessageUuid[]) => judge(`seam ${JSON.stringify(journal)}`, (follow) => follow.seamCursor(journal)),
  };
  return { pair: pair as unknown as Follow, diffs, checks: () => checks };
}

interface Sent {
  name: string;
  text: string;
}
const recorder = () => {
  const sent: Sent[] = [];
  return { sent, emit: ((name: string, payload: unknown) => (sent.push({ name, text: JSON.stringify(payload) }), true)) as FollowOptions['emit'] };
};
const states = (sent: readonly Sent[]) => sent.filter((s) => s.name === 'fs.followState').map((s) => (JSON.parse(s.text) as { state: string }).state);

// Two follows of the same bytes that send events: the index's as the service builds it, and the oracle
function twins(bytes: Buffer, budget: WindowBudget, extra: Partial<FollowOptions> = {}) {
  const sessionId = (extra.sessionId ?? sessionOf(bytes)) as SessionId;
  const ours = new MemoryFileReader(bytes);
  const theirs = new MemoryFileReader(bytes);
  const [a, b] = [recorder(), recorder()];
  const cache = shadowCacheOf();
  const subject = new Follow({ appSessionId: 'app-events' as AppSessionId, agent: null, emit: a.emit, index: true, ...(cache && { cache }), reader: ours, sessionId, window: budget, ...extra });
  const oracle = oracleFollow({ appSessionId: 'app-events' as AppSessionId, agent: null, emit: b.emit, reader: theirs, sessionId, window: budget, ...extra });
  return { subject, oracle, ours, theirs, ourSent: a.sent, theirSent: b.sent };
}

// The index's sends wait on its first window's read; once that is through, both have sent alike
const sendsAlike = async (ours: readonly Sent[], theirs: readonly Sent[]) => {
  await expect.poll(() => ours.length, { timeout: 5_000, interval: 2 }).toBe(theirs.length);
  expect(ours.map((s) => `${s.name} ${s.text}`)).toEqual(theirs.map((s) => `${s.name} ${s.text}`));
};

const progress = (sessionId: SessionId, n: number): SessionEvent =>
  ({ id: 'workflow:task-1:progress' as EventId, sessionId, at: stamp(n), seq: null, agentId: null, parentToolUseId: null, kind: 'workflow.progress', taskId: 'task-1', workflowName: null, progress: { step: n } }) as unknown as SessionEvent;

const LONGER = Buffer.from(`${longTranscript(60, { cronAt: 7, rewindTo: 40, compactAt: 50 }).join('\n')}\n`);
const AGENT_DIR = join(TRANSCRIPT_FIXTURE_DIR, '9a1d4262-0b43-46ad-acb9-5982f31d209c', 'subagents');
const cases = [
  ['a long session', LONGER, LONG_WINDOW],
  ['a long session at the smallest budget', LONGER, SHADOW_BUDGETS[0]!],
  ...readdirSync(TRANSCRIPT_FIXTURE_DIR).filter((name) => name.endsWith('.jsonl')).sort().map((name) => [name, readFileSync(join(TRANSCRIPT_FIXTURE_DIR, name)), SHADOW_BUDGETS[0]!] as const),
] as const;

withAndWithoutCache('an event-delivering follow from its index against the oracle (acceptance 3 and 8)', () => {
  it.each(cases)('%s: every batch and state sent, and every answer, the oracle\'s', async (_name, bytes, budget) => {
    const lines = linesIn(bytes);
    const cuts = [Math.ceil(lines.length * 0.5), Math.ceil(lines.length * 0.8), lines.length];
    const part = (from: number, to: number) => joinLines(lines.slice(from, to));
    const { subject, oracle, ours, theirs, ourSent, theirSent } = twins(part(0, cuts[0]!), budget);
    await Promise.all([subject.started, oracle.started]);
    expect(subject.log).toEqual([]); // the path that ships: no log kept
    await sendsAlike(ourSent, theirSent);
    // the first window before the `following` that announces it (K-19)
    const following = ourSent.findIndex((s) => s.name === 'fs.followState' && s.text.includes('"following"'));
    expect(following).toBeGreaterThan(0);
    expect(ourSent.slice(0, following).every((s) => s.name === 'session.eventBatch' || s.text.includes('"backfilling"'))).toBe(true);
    const { pair, diffs, checks } = paired(subject, oracle);
    const walk = () => walkAnswers(pair, { cursors: 30, pages: 15 });
    await walk();
    // appended, with the service's own events delivered at the call while the follower's queue is busy (K-17)
    const sessionId = sessionOf(bytes);
    ours.append(part(cuts[0]!, cuts[1]!));
    theirs.append(part(cuts[0]!, cuts[1]!));
    const poked = [subject.poke(), oracle.poke()];
    subject.deliver([progress(sessionId, 1)]);
    oracle.deliver([progress(sessionId, 1)]);
    await Promise.all(poked);
    subject.deliver([progress(sessionId, 2)]);
    oracle.deliver([progress(sessionId, 2)]);
    await sendsAlike(ourSent, theirSent);
    await walk();
    // the file replaced by its own bytes and the rest (another inode: a reload that loses nothing), then appended again
    ours.replace(part(0, cuts[2]!));
    theirs.replace(part(0, cuts[2]!));
    await Promise.all([subject.poke(), oracle.poke()]);
    await sendsAlike(ourSent, theirSent);
    expect(states(ourSent)).toContain('reloading');
    await walk();
    expect(diffs).toEqual([]);
    expect(checks()).toBeGreaterThan(20);
    subject.stop();
    oracle.stop();
    await sendsAlike(ourSent, theirSent);
    expect(states(ourSent).at(-1)).toBe('stopped');
  });

  it.each(readdirSync(AGENT_DIR).filter((name) => name.endsWith('.jsonl')))('an agent\'s own transcript, %s: its sends and answers the oracle\'s', async (name) => {
    const meta = JSON.parse(readFileSync(join(AGENT_DIR, name.replace('.jsonl', '.meta.json')), 'utf8')) as { toolUseId: string };
    const bytes = readFileSync(join(AGENT_DIR, name));
    const agent = { agentId: name.slice('agent-'.length, -'.jsonl'.length) as AgentId, parentToolUseId: meta.toolUseId as ParentToolUseId };
    const lines = linesIn(bytes);
    const half = Math.ceil(lines.length / 2);
    const { subject, oracle, ours, theirs, ourSent, theirSent } = twins(joinLines(lines.slice(0, half)), SHADOW_BUDGETS[0]!, { agent, sessionId: '9a1d4262-0b43-46ad-acb9-5982f31d209c' as SessionId });
    await Promise.all([subject.started, oracle.started]);
    await sendsAlike(ourSent, theirSent);
    ours.append(joinLines(lines.slice(half)));
    theirs.append(joinLines(lines.slice(half)));
    await Promise.all([subject.poke(), oracle.poke()]);
    await sendsAlike(ourSent, theirSent);
    expect(ourSent.some((s) => s.name === 'session.eventBatch' && s.text.includes(`"agentId":"${agent.agentId}"`))).toBe(true);
    const { pair, diffs, checks } = paired(subject, oracle);
    await walkAnswers(pair, { cursors: 30, pages: 15 });
    for (const before of [null, ...oracle.log.slice(1).map((event) => event.id)]) await pair.snapshot({ before, seek: null });
    expect(diffs).toEqual([]);
    expect(checks()).toBeGreaterThan(10);
    subject.stop();
    oracle.stop();
  });
});

describe('an event-delivering follow under the shadow check (Design §9: its sends compared too)', () => {
  it.each(cases.slice(0, 4))('%s: no difference, and its sends among the checks', async (_name, bytes, budget) => {
    const lines = linesIn(bytes);
    const half = Math.ceil(lines.length / 2);
    const sent = recorder();
    const result = await compared(async () => {
      const reader = new MemoryFileReader(joinLines(lines.slice(0, half)));
      const follow = shadowFollow(reader, { sessionId: sessionOf(bytes), window: budget, quiet: false, emit: sent.emit });
      await follow.started;
      reader.append(joinLines(lines.slice(half)));
      await follow.poke();
      follow.deliver([progress(sessionOf(bytes), 1)]);
      await walkAnswers(follow, { cursors: 20, pages: 10 });
      follow.stop();
    });
    expect(result.diffs).toBe(0);
    expect(result.checks).toBeGreaterThan(sent.sent.length); // each send of the log's compared with the index's, and the answers
    expect(states(sent.sent)).toEqual(['backfilling', 'following', 'following', 'stopped']);
  });

  it('a send the index makes otherwise than the log is found, by its place and kind only', () => {
    const shadow = new Shadow('throw');
    shadow.logSent({ name: 'session.eventBatch', payload: { appSessionId: 'a', events: [{ id: 'secret-row' }] } });
    expect(() => shadow.indexSent({ name: 'session.eventBatch', payload: { appSessionId: 'a', events: [] } })).toThrow(new IndexShadowError('[fs] transcript index shadow: send 1: the batch differs'));
    shadow.logSent({ name: 'fs.followState', payload: { state: 'following' } });
    expect(() => shadow.indexSent({ name: 'session.eventBatch', payload: { events: [] } })).toThrow(/send 2: a batch where the log sent a state$/);
  });

  // the panel's scalpel-2#4: an index let go sends nothing more to compare, so the log's sends are no longer kept for it
  it('an index let go: the log\'s sends are no longer queued, the drop still counted as a difference', () => {
    const counts = collectCounts();
    const shadow = new Shadow('count');
    shadow.logSent({ name: 'session.eventBatch', payload: { events: [{ id: 'a' }] } });
    shadow.dropped();
    for (let i = 0; i < 3; i++) shadow.logSent({ name: 'fs.followState', payload: { state: 'following' } });
    expect((shadow as unknown as { sent: unknown[] }).sent).toHaveLength(0);
    expect(counts()['fs.index.shadowDiff']?.n).toBe(1);
  });

  it('two sends JSON cannot write are compared by their structure, never taken for alike by that alone', () => {
    const shadow = new Shadow('throw');
    shadow.logSent({ name: 'session.eventBatch', payload: { events: [{ id: 'a', seq: 1n }] } });
    expect(() => shadow.indexSent({ name: 'session.eventBatch', payload: { events: [{ id: 'b', seq: 2n }] } })).toThrow(/send 1: the batch differs$/);
    shadow.logSent({ name: 'session.eventBatch', payload: { events: [{ id: 'a', seq: 1n }] } });
    expect(() => shadow.indexSent({ name: 'session.eventBatch', payload: { events: [{ id: 'a', seq: 1n }] } })).not.toThrow();
  });
});

describe('a tail-first read\'s follow from its index (Design §9, M4)', () => {
  it('answers the tail window the oracle answers, from every start a rung could take', async () => {
    const lines = linesIn(LONGER);
    let offset = 0;
    const starts: number[] = [];
    lines.forEach((line, i) => {
      if (i > 0 && i % 7 === 0) starts.push(offset);
      offset += line.length + 1;
    });
    let windows = 0;
    for (const startAt of starts) {
      const { subject, oracle } = twins(LONGER, LONG_WINDOW, { startAt, quiet: true });
      await Promise.all([subject.started, oracle.started]);
      const [ours, theirs] = [await subject.tailWindow(), await oracle.tailWindow()];
      expect(JSON.stringify(ours)).toBe(JSON.stringify(theirs));
      if (theirs !== null) windows += 1;
      expect(subject.log).toEqual([]);
      subject.stop();
      oracle.stop();
    }
    expect(windows).toBeGreaterThan(3); // the comparison is not an empty one
  });

  it('under the shadow check, compares the index\'s tail window with the log\'s', async () => {
    const startAt = linesIn(LONGER).slice(0, Math.floor(linesIn(LONGER).length * 0.7)).reduce((sum, line) => sum + line.length + 1, 0);
    let page: unknown = null;
    const result = await compared(async () => {
      const follow = shadowFollow(new MemoryFileReader(LONGER), { sessionId: sessionOf(LONGER), window: LONG_WINDOW, startAt });
      await follow.started;
      page = await follow.tailWindow();
      follow.stop();
    });
    expect(page).not.toBeNull();
    expect(result).toMatchObject({ checks: 1, diffs: 0 });
  });
});

describe("acceptance 7's unit check, for every follow: a report moves with what it holds, not with its payload", () => {
  const transcript = (turns: number, pad: number) => Buffer.from(`${longTranscript(turns).map((line) => line.replaceAll('x'.repeat(600), 'y'.repeat(pad))).join('\n')}\n`);
  const kinds: Array<[string, (bytes: Buffer) => Follow]> = [
    ['an event-delivering follow', (bytes) => new Follow({ appSessionId: 'app-7' as AppSessionId, sessionId: sessionOf(bytes), agent: null, reader: new MemoryFileReader(bytes), emit: () => true, index: true })],
    ['an agent\'s follow', (bytes) => new Follow({ appSessionId: 'app-7' as AppSessionId, sessionId: sessionOf(bytes), agent: { agentId: 'agent-7' as AgentId, parentToolUseId: null }, reader: new MemoryFileReader(bytes), emit: () => true, index: true })],
    ['a tail-first read\'s follow', (bytes) => new QuietFollow({ appSessionId: 'app-7' as AppSessionId, sessionId: sessionOf(bytes), agent: null, reader: new MemoryFileReader(bytes), emit: () => true, index: true, startAt: linesIn(bytes).slice(0, 40).reduce((sum, line) => sum + line.length + 1, 0) })],
  ];
  it.each(kinds)('%s: two transcripts with the same rows and events, one with ten times the payload, report alike but for literal', async (_kind, make) => {
    const reports = [];
    for (const pad of [300, 3_000]) {
      const follow = make(transcript(30, pad));
      await follow.started;
      expect(follow.log).toEqual([]);
      reports.push(follow.indexReport()!);
      follow.stop();
    }
    const [small, large] = reports as [NonNullable<(typeof reports)[0]>, NonNullable<(typeof reports)[0]>];
    expect(small.occurrences).toBeGreaterThan(50);
    expect({ ...large, bytes: { ...large.bytes, literal: 0 } }).toEqual({ ...small, bytes: { ...small.bytes, literal: 0 } });
  });
});
