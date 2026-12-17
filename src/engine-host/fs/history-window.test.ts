// A long transcript read through the fs service in bounded windows (docs/doperpowers/plans/2026-10-30-long-transcript-window.md):
// the backfill is held, not broadcast; its newest window goes out once; every answer is a window, and the pages before
// each cursor put the whole delivered history back together with no gap and no overlap; a quiet follow emits nothing;
// a follow outlives its session's interest by the release time only; and the silent request records are never parsed.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import { CRON_HISTORY_BYTES, eventBytes, FOLLOW_RELEASED, type WindowBudget } from '@shared/graph/history-window';
import type { AgentId, AppSessionId, EventId, MessageUuid, SessionId, TaskId } from '@shared/graph/ids';
import type { EventName, EventPayload } from '@shared/ipc/schema';
import { validateEventPayload } from '@shared/ipc/validate';
import { longTranscript as transcript, turnLines, LONG_SESSION as SESSION, LONG_DIR as DIR } from '../../../test/support/long-transcript';
import { oracleFollow } from '../../../test/support/oracle-follow';
import { StoreFixture } from '../../../test/support/store-fixture';
import { agentSlice, QuietFollow, UNKNOWN_CURSOR } from './follow';
import { FsService, type InterestSource } from './service';
import { DEBOUNCE_MS, SETTLE_MS } from './watcher';

const APP = 'app-long' as AppSessionId;
type Emitted = { [N in EventName]: { name: N; payload: EventPayload<N> } }[EventName];

describe('a long transcript is read in windows', () => {
  let fixture: StoreFixture;
  let service: FsService | null;
  let emitted: Emitted[];
  beforeEach(async () => {
    fixture = await StoreFixture.create();
    service = null;
    emitted = [];
  });
  afterEach(async () => {
    service?.stop();
    await fixture.dispose();
  });

  const SMALL: WindowBudget = { soft: 6 * 1024, hard: 64 * 1024 }; // about four of the turns above
  const start = async (options: { reconcileMs?: number; releaseMs?: number; oracle?: typeof oracleFollow } = {}) => {
    service = new FsService({
      paths: fixture.paths,
      emit: (name, payload) => {
        const checked = validateEventPayload(name, payload);
        if (!checked.ok) throw new Error(`invalid ${name}: ${JSON.stringify(checked.issues)}`);
        emitted.push({ name, payload } as Emitted);
        return true;
      },
      window: SMALL,
      ...options,
    });
    await service.start();
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS + DEBOUNCE_MS + 50));
    service.bind([{ sessionId: SESSION, appSessionId: APP }]);
    return service;
  };
  const batches = () => emitted.flatMap((e) => (e.name === 'session.eventBatch' && e.payload.appSessionId === APP ? e.payload.events : []));
  const ids = (events: readonly SessionEvent[]) => events.map((e) => e.id);
  const userTexts = (events: readonly SessionEvent[]) => events.flatMap((e) => (e.kind === 'user.message' && typeof e.content === 'string' ? [e.content.split(' ').slice(0, 2).join(' ')] : []));

  // Every page from the newest back to the first, oldest first.
  async function allPages(fs: FsService): Promise<{ pages: SessionEvent[][]; whole: SessionEvent[] }> {
    const pages: SessionEvent[][] = [];
    let page = await fs.eventsSnapshot(APP, null);
    pages.unshift(page.events);
    while (page.earlier !== undefined) {
      page = await fs.eventsSnapshot(APP, null, { before: page.earlier });
      pages.unshift(page.events);
    }
    return { pages, whole: pages.flat() };
  }

  it('holds the backfill, sends only its newest window once, and pages back to the first event with no gap or overlap', async () => {
    await fixture.addTranscript(DIR, SESSION, transcript(40));
    const fs = await start();
    const first = await fs.eventsSnapshot(APP, null);
    expect(first.complete).toBe(true);
    expect(first.earlier).toBe(first.events[0]!.id);
    expect(first.events[0]!.kind).toBe('turn.started'); // whole turns
    expect(first.events.reduce((bytes, event) => bytes + eventBytes(event), 0)).toBeLessThanOrEqual(SMALL.soft);
    expect(userTexts(first.events).at(-1)).toBe('prompt 40');
    // The batches are the window, nothing older: the backfill was held.
    expect(ids(batches())).toEqual(ids(first.events));

    const { pages, whole } = await allPages(fs);
    expect(pages.length).toBeGreaterThan(5);
    expect(whole[0]!.kind).toBe('session.started');
    expect(new Set(ids(whole)).size).toBe(whole.length); // no overlap
    expect(userTexts(whole)).toEqual(Array.from({ length: 40 }, (_, i) => `prompt ${i + 1}`)); // no gap
    for (const page of pages.slice(1)) expect(page[0]!.kind).toBe('turn.started');
    expect(ids(batches())).toEqual(ids(first.events)); // paging sends nothing
  });

  it('says where each page stands to a message a jump seeks, so the walk back ends on its page, or at once when it is in none', async () => {
    await fixture.addTranscript(DIR, SESSION, transcript(40));
    const fs = await start();
    const first = await fs.eventsSnapshot(APP, null);
    expect(first.sought).toBeUndefined(); // the open asks nothing of the kind, and answers one window as before
    const target = 'a3' as MessageUuid; // turn 3's reply, many pages back
    let page = await fs.eventsSnapshot(APP, null, { before: first.earlier!, seek: target });
    expect(page.sought).toMatchObject({ at: 'earlier' });
    const behind = page.sought!.behind;
    const firstLength = page.events.length;
    let walked = 0;
    let pages = 1;
    while (page.sought?.at === 'earlier') {
      walked += page.events.length;
      page = await fs.eventsSnapshot(APP, null, { before: page.earlier!, seek: target });
      pages += 1;
    }
    expect(pages).toBeGreaterThan(3);
    expect(page.sought).toEqual({ at: 'page', behind: 0 });
    // `behind` counted the events between the first page asked and the message's first event
    const at = page.events.findIndex((e) => 'messageUuid' in e && e.messageUuid === target);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(behind).toBe(walked - firstLength + page.events.length - at);
    // Not in the history at all: said on the first page asked, with nothing walked
    expect((await fs.eventsSnapshot(APP, null, { before: first.earlier!, seek: 'gone' as MessageUuid })).sought).toEqual({ at: 'absent', behind: 0 });
    // At or after the cursor: in what the reader already holds
    expect((await fs.eventsSnapshot(APP, null, { before: first.earlier!, seek: 'a40' as MessageUuid })).sought).toEqual({ at: 'newer', behind: 0 });
  });

  it('carries on the newest window the cron calls before it, small and only there, the window itself one window within its budget', async () => {
    await fixture.addTranscript(DIR, SESSION, transcript(40, { cronAt: 3 })); // turn 3 schedules a job, many pages back
    const fs = await start();
    const first = await fs.eventsSnapshot(APP, null);
    expect(first.events.reduce((bytes, event) => bytes + eventBytes(event), 0)).toBeLessThanOrEqual(SMALL.soft); // the open: one window
    expect(userTexts(first.events)).not.toContain('prompt 3');
    const crons = first.cronHistory!;
    expect(crons.map((e) => e.kind)).toEqual(['turn.started', 'tool.use', 'tool.result']);
    expect(crons[0]).toMatchObject({ userMessageUuid: 'u3' });
    expect(crons[1]).toMatchObject({ toolName: 'CronCreate', input: { cron: '0 3 * * *', prompt: 'nightly check' } });
    expect(crons.reduce((bytes, event) => bytes + eventBytes(event), 0)).toBeLessThanOrEqual(CRON_HISTORY_BYTES);
    // the events are the follow's own, which the page that holds them brings again (deduplicated by id)
    const { whole } = await allPages(fs);
    expect(crons.every((event) => whole.some((e) => e.id === event.id))).toBe(true);
    // a page before a cursor carries none, nor a window with nothing older
    expect((await fs.eventsSnapshot(APP, null, { before: first.earlier! })).cronHistory).toBeUndefined();
  });

  // P5 O7 M4 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, acceptance 12): a read behind a bounded channel
  // names its budget, the answer's UTF-8 JSON size; the window keeps within it as a hard bound, and `earlier` reaches
  // what it left out
  describe('within a byte budget', () => {
    const answerBytes = (page: object) => Buffer.byteLength(JSON.stringify({ ...page, lastSeq: 0 })); // as ipc.ts answers it
    // Every page from the newest back under `maxBytes`, oldest first, and those that left an event out.
    async function boundedPages(fs: FsService, maxBytes: number) {
      const pages: SessionEvent[][] = [];
      const omitted: { page: number; omitted: NonNullable<Awaited<ReturnType<FsService['eventsSnapshot']>>['omitted']>; cursor: EventId | undefined }[] = [];
      let page = await fs.eventsSnapshot(APP, null, { maxBytes });
      for (let n = 0; ; n++) {
        expect(answerBytes(page), `page ${n}`).toBeLessThanOrEqual(maxBytes);
        pages.unshift(page.events);
        if (page.omitted) omitted.push({ page: n, omitted: page.omitted, cursor: page.earlier });
        if (page.earlier === undefined) break;
        page = await fs.eventsSnapshot(APP, null, { before: page.earlier, maxBytes });
      }
      return { pages, whole: pages.flat(), omitted };
    }
    // One turn whose reply is `blocks`, one assistant block each.
    const turnOf = (n: number, parent: string, blocks: string[]) => {
      const base = { sessionId: SESSION, cwd: DIR, version: '2.1.312', isSidechain: false, userType: 'external', timestamp: new Date(Date.parse('2026-09-01T01:00:00.000Z') + n * 1000).toISOString() };
      return [
        JSON.stringify({ ...base, type: 'user', uuid: `u${n}`, parentUuid: parent, message: { role: 'user', content: `prompt ${n}` } }),
        ...blocks.map((text, b) => JSON.stringify({ ...base, type: 'assistant', uuid: `a${n}-${b}`, parentUuid: b === 0 ? `u${n}` : `a${n}-${b - 1}`, message: { id: `msg_${n}_${b}`, role: 'assistant', model: 'm', content: [{ type: 'text', text }] } })),
        JSON.stringify({ ...base, type: 'system', subtype: 'turn_duration', uuid: `d${n}`, parentUuid: `a${n}-${blocks.length - 1}`, durationMs: 1000 }),
      ];
    };

    it('counts UTF-8, not JSON length, and pages back through `earlier` to the first event with no gap or overlap', async () => {
      // Hangul in place of the padding: three UTF-8 bytes to each character the JSON length counts once
      await fixture.addTranscript(DIR, SESSION, transcript(40).map((line) => line.replaceAll('xxxxxxxxxx', '가나다라마바사아자차')));
      const fs = await start();
      const open = await fs.eventsSnapshot(APP, null);
      expect(answerBytes(open)).toBeGreaterThan(6 * 1024); // unbounded, the window passes the budget below
      const { whole: unbounded } = await allPages(fs);
      const { pages, whole, omitted } = await boundedPages(fs, 6 * 1024);
      expect(omitted).toEqual([]);
      expect(pages.length).toBeGreaterThan(10);
      expect(ids(whole)).toEqual(ids(unbounded)); // no gap, no overlap
      for (const page of pages.slice(1)) expect(page[0]!.kind).toBe('turn.started'); // whole turns where they fit
    });

    it('cuts a turn alone past the budget rather than keep it whole, and its cursor reaches the rest of that turn', async () => {
      await fixture.addTranscript(DIR, SESSION, [...transcript(4), ...turnOf(5, 'd4', Array.from({ length: 10 }, (_, b) => `block ${b} ${'y'.repeat(2000)}`))]);
      const fs = await start();
      const maxBytes = 8 * 1024;
      const newest = await fs.eventsSnapshot(APP, null, { maxBytes });
      expect(answerBytes(newest)).toBeLessThanOrEqual(maxBytes);
      expect(newest.events[0]!.kind).not.toBe('turn.started'); // the turn is about 21 KB: cut, not kept whole
      expect(newest.earlier).toBe(newest.events[0]!.id);
      const { whole: unbounded } = await allPages(fs);
      const { whole, omitted } = await boundedPages(fs, maxBytes);
      expect(omitted).toEqual([]);
      expect(ids(whole)).toEqual(ids(unbounded));
    });

    it('leaves out an event alone past the budget, saying what it left, with a cursor past it, and pages on to the first event', async () => {
      const big = `the long reply ${'z'.repeat(20_000)}`;
      await fixture.addTranscript(DIR, SESSION, [...transcript(4), ...turnOf(5, 'd4', [big, 'a short close'])]);
      const fs = await start();
      const maxBytes = 8 * 1024;
      const { whole: unbounded } = await allPages(fs);
      const { whole, omitted } = await boundedPages(fs, maxBytes);
      const left = unbounded.find((event) => event.kind === 'assistant.block.complete' && event.block.type === 'text' && event.block.text === big)!;
      expect(omitted).toEqual([{ page: expect.any(Number), omitted: { events: 1, bytes: Buffer.byteLength(JSON.stringify(left)), seq: null }, cursor: left.id }]);
      expect(ids(whole)).toEqual(ids(unbounded.filter((event) => event !== left))); // everything else, in order, once
    });

    // ticket 777, the review's second round: the seam's last row alone past the budget is left out like any other, and
    // the pages before the seam go on past it, the earlier process's exit at their end once
    it('pages before a live launch’s seam past its last row alone over the budget, ending with the earlier process’s exit', async () => {
      const big = `the long reply ${'z'.repeat(20_000)}`;
      await fixture.addTranscript(DIR, SESSION, [...transcript(4), ...turnOf(5, 'd4', [big]).slice(0, -1), ...turnOf(6, 'a5-0', ['six'])]);
      const fs = await start();
      const maxBytes = 8 * 1024;
      const { whole: unbounded } = await allPages(fs);
      const seam = (await fs.historySeam(APP, async () => ['u6'] as MessageUuid[]))!;
      const pages: SessionEvent[][] = [];
      const omitted: number[] = [];
      for (let earlier: EventId | undefined = seam; earlier !== undefined; ) {
        const page = await fs.eventsSnapshot(APP, null, { before: earlier, maxBytes }, true);
        expect(answerBytes(page)).toBeLessThanOrEqual(maxBytes);
        if (page.omitted) {
          omitted.push(page.omitted.events);
          expect(page.events, 'the page that left the row out holds nothing, so a reader reads on past it').toEqual([]);
        }
        pages.unshift(page.events);
        earlier = page.earlier;
      }
      const read = pages.flat();
      const left = unbounded.find((event) => event.kind === 'assistant.block.complete' && event.block.type === 'text' && event.block.text === big)!;
      const before = unbounded.slice(0, unbounded.findIndex((event) => event.kind === 'turn.started' && event.userMessageUuid === 'u6'));
      expect(before.at(-1)!.id).toBe(left.id); // the seam's last row is the one past the budget
      expect(omitted).toEqual([1]);
      expect(read.filter((event) => event.kind === 'process.exited')).toHaveLength(1);
      expect(read.at(-1)!.kind).toBe('process.exited');
      expect(ids(read.slice(0, -1))).toEqual(ids(before.filter((event) => event !== left)));
    });

    it('bounds the first N events the same way', async () => {
      await fixture.addTranscript(DIR, SESSION, transcript(12));
      const fs = await start();
      const maxBytes = 4096;
      const first = await fs.eventsSnapshot(APP, null, { limit: 1000, maxBytes });
      expect(answerBytes(first)).toBeLessThanOrEqual(maxBytes);
      expect(first.events.length).toBeGreaterThan(0);
      expect(ids(first.events)).toEqual(ids((await fs.eventsSnapshot(APP, null, { limit: 1000 })).events.slice(0, first.events.length)));
    });
  });

  it('answers the first N events for a limit, one agent\'s slice for an agent id, and refuses a cursor it never gave', async () => {
    await fixture.addTranscript(DIR, SESSION, transcript(12));
    const fs = await start();
    const firstFive = await fs.eventsSnapshot(APP, null, { limit: 5 });
    expect(firstFive.events).toHaveLength(5);
    expect(firstFive.events[0]!.kind).toBe('session.started');
    expect(firstFive.earlier).toBeUndefined();
    // The transcript has no agents: the slice is the parent's exits alone, the one its backfill supplies (nothing holds
    // the session, so its process is gone; X-168, whether or not the last turn ended)
    expect((await fs.eventsSnapshot(APP, null, { agentId: 'agent-1' as AgentId })).events.map((e) => [e.kind, e.agentId, e.seq])).toEqual([['process.exited', null, null]]);
    await expect(fs.eventsSnapshot(APP, null, { before: 'nowhere' as EventId })).rejects.toThrow(UNKNOWN_CURSOR);
  });

  it('starts a window at the turn a rewind inside it rewound to', async () => {
    // 30 turns, then a prompt on turn 26's end: turns 27 to 30 are abandoned, the rewind's target is turn 27's prompt.
    await fixture.addTranscript(DIR, SESSION, transcript(30, { rewindTo: 26 }));
    const fs = await start();
    let page = await fs.eventsSnapshot(APP, null);
    const window = [...page.events];
    while (!window.some((e) => e.kind === 'boundary.rewind') && page.earlier !== undefined) {
      page = await fs.eventsSnapshot(APP, null, { before: page.earlier });
      window.unshift(...page.events);
    }
    const rewind = page.events.find((e) => e.kind === 'boundary.rewind');
    expect(rewind).toMatchObject({ kind: 'boundary.rewind', targetMessageUuid: 'u27' });
    // The page that carries the rewind also carries the turn it targets.
    expect(page.events.some((e) => e.kind === 'turn.started' && e.userMessageUuid === 'u27')).toBe(true);
  });

  it('pages across a compaction like any boundary', async () => {
    await fixture.addTranscript(DIR, SESSION, transcript(24, { compactAt: 12 }));
    const fs = await start();
    const { whole } = await allPages(fs);
    expect(whole.filter((e) => e.kind === 'boundary.compaction')).toHaveLength(1);
    expect(userTexts(whole)).toEqual(Array.from({ length: 24 }, (_, i) => `prompt ${i + 1}`));
  });

  it('reads a live session\'s older pages through a quiet follow that emits nothing', async () => {
    await fixture.addTranscript(DIR, SESSION, transcript(20));
    const fs = await start();
    const page = await fs.eventsSnapshot(APP, null, {}, true);
    expect(page.events.length).toBeGreaterThan(0);
    const older = await fs.eventsSnapshot(APP, null, { before: page.earlier! }, true);
    expect(older.events.length).toBeGreaterThan(0);
    expect(emitted.filter((e) => (e.name === 'session.eventBatch' || e.name === 'fs.followState') && e.payload.appSessionId === APP)).toEqual([]);
    await fs.unfollow(APP, null); // ticket 1176: the session's unfollow keeps its history follow, quiet as it was
    expect(fs.state().followed).toEqual([{ appSessionId: APP, agentId: null }]);
    expect(emitted.filter((e) => (e.name === 'session.eventBatch' || e.name === 'fs.followState') && e.payload.appSessionId === APP)).toEqual([]);
    await fs.unbind(APP); // the binding cleared: the history goes
    expect(fs.state().followed).toEqual([]);
  });

  // UX wave, ticket 777: a live launch's stream is that launch's alone; the session's history before it is the
  // transcript's, up to the seam where the launch's messages begin in it, else to its end (none written yet).
  it('answers the cursor before a live launch\'s seam, whose pages are the transcript\'s rows before it and none of the launch\'s', async () => {
    // turn 21 never ended on disk (an SDK process's, which writes no turn_duration); a later process wrote turn 22
    const unended = turnLines(21, 'd20', 21).lines.slice(0, 3);
    await fixture.addTranscript(DIR, SESSION, [...transcript(20), ...unended, ...turnLines(22, 'a21', 22).lines]);
    const fs = await start();
    const pagesBefore = async (cursor: EventId): Promise<SessionEvent[]> => {
      const pages: SessionEvent[][] = [];
      for (let earlier: EventId | undefined = cursor; earlier !== undefined; ) {
        const page = await fs.eventsSnapshot(APP, null, { before: earlier }, true);
        pages.unshift(page.events);
        earlier = page.earlier;
      }
      return pages.flat();
    };
    const newest = await fs.eventsSnapshot(APP, null, {}, true);
    const whole = [...(await pagesBefore(newest.earlier!)), ...newest.events];
    // the earlier process ended before the launch: the seam's page closes what it left open, as a holder-less read does
    const closed = (events: readonly SessionEvent[], upTo: number) => {
      // after an exit the log holds (this holder-less read's own, at its end), none again
      if (whole[upTo - 1]!.kind === 'process.exited') return expect(ids(events)).toEqual(ids(whole.slice(0, upTo)));
      const closer = events.at(-1)!;
      expect(closer).toMatchObject({ kind: 'process.exited', reason: 'unknown', at: whole[upTo - 1]!.at, seq: null, agentId: null });
      expect(ids(events.slice(0, -1))).toEqual(ids(whole.slice(0, upTo)));
    };
    // none of the launch's messages in the transcript: the seam is its end, and the pages reach its last event
    const end = await fs.historySeam(APP, async () => []);
    expect(end).not.toBeNull();
    closed(await pagesBefore(end!), whole.length);
    expect(await fs.historySeam(APP, async () => ['elsewhere' as MessageUuid])).toBe(end);
    // the launch began at turn 15 (its prompt, then its reply): the rows before that turn, whole
    const seam = await fs.historySeam(APP, async () => ['u15', 'a15', 'u16'] as MessageUuid[]);
    const first = whole.findIndex((event) => event.kind === 'turn.started' && event.userMessageUuid === 'u15');
    expect(first).toBeGreaterThan(0);
    closed(await pagesBefore(seam!), first);
    expect(userTexts(await pagesBefore(seam!)).at(-1)).toBe('prompt 14');
    // a launch from turn 22: the pages end with turn 21, which the earlier process left open, closed by the seam's exit
    const after21 = whole.findIndex((event) => event.kind === 'turn.started' && event.userMessageUuid === 'u22');
    closed(await pagesBefore((await fs.historySeam(APP, async () => ['u22'] as MessageUuid[]))!), after21);
    // the earliest of the launch's messages the transcript holds decides, in whatever order the journal names them
    expect(await fs.historySeam(APP, async () => ['elsewhere', 'a15', 'u15'] as MessageUuid[])).toBe(seam);
    // a launch from the transcript's first message (a session always run here) has none before it, only the session's
    // start the log opens with
    expect(whole[0]!.kind).toBe('session.started');
    expect(await fs.historySeam(APP, async () => ['u1'] as MessageUuid[])).toBeNull();
    // a seam cursor whose event this log does not hold (a transcript the session was rebound to since) is one it never gave
    await expect(fs.eventsSnapshot(APP, null, { before: 'history-seam:elsewhere' as EventId }, true)).rejects.toThrow(UNKNOWN_CURSOR);
    expect(emitted.filter((e) => (e.name === 'session.eventBatch' || e.name === 'fs.followState') && e.payload.appSessionId === APP)).toEqual([]);
  });

  it('stops a follow once its session has been out of every client\'s interest for the release time', async () => {
    await fixture.addTranscript(DIR, SESSION, transcript(4));
    const fs = await start({ reconcileMs: 20, releaseMs: 150 });
    let set: ReadonlySet<AppSessionId> = new Set([APP]);
    const listeners = new Set<() => void>();
    const interest: InterestSource = { set: () => set, onChange: (listener) => (listeners.add(listener), () => listeners.delete(listener)) };
    fs.watchInterest(interest);
    await fs.eventsSnapshot(APP, null);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(fs.state().followed).toEqual([{ appSessionId: APP, agentId: null }]); // held open: kept
    set = new Set();
    for (const listener of listeners) listener();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(fs.state().followed).toEqual([{ appSessionId: APP, agentId: null }]); // within the release time
    await expect.poll(() => fs.state().followed, { timeout: 2000, interval: 20 }).toEqual([]);
    // Its stop says it was released, so a source still attached knows to read the history again.
    const lastState = () => emitted.flatMap((e) => (e.name === 'fs.followState' && e.payload.appSessionId === APP ? [e.payload] : [])).at(-1);
    expect(lastState()).toMatchObject({ state: 'stopped', message: FOLLOW_RELEASED });
    // A later read follows it again from the start.
    expect((await fs.eventsSnapshot(APP, null)).events.length).toBeGreaterThan(0);
    // Any other stop (a resume's unfollow) says nothing of a release.
    await fs.unfollow(APP, null);
    expect(lastState()).toMatchObject({ state: 'stopped', message: null });
  });

  // perf-under-load M12 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-52): a quiet follow (the older
  // pages of a session MAWS's own engine writes) is let go once its session has been unshown for the release time, though
  // a tab keeps it in interest; a follow that sends events is kept while its session is in interest, shown or not.
  describe('the release keyed on what is shown (perf-under-load M12)', () => {
    const source = (interest: AppSessionId[], shown: AppSessionId[] | null) => {
      const now = { interest: new Set(interest), shown: shown === null ? null : new Set(shown) };
      const listeners = new Set<() => void>();
      const value: InterestSource = { set: () => now.interest, onChange: (listener) => (listeners.add(listener), () => listeners.delete(listener)), ...(shown !== null && { shown: () => now.shown! }) };
      const set = (next: { interest?: AppSessionId[]; shown?: AppSessionId[] }) => {
        if (next.interest) now.interest = new Set(next.interest);
        if (next.shown) now.shown = new Set(next.shown);
        for (const listener of listeners) listener();
      };
      return { value, set };
    };
    const FOLLOWED = [{ appSessionId: APP, agentId: null }];

    // The history follow's rest (the transcript index's spec, M2): awake, dormant or waking
    const restOf = (fs: FsService) => [...(fs as unknown as { follows: Map<string, { follow: { rest: string } }> }).follows.values()].map(({ follow }) => follow.rest);

    // The transcript index, M2 (its spec, Design §6): released while its tab stays open, the quiet follow keeps its index
    // dormant; it is stopped once its session leaves interest
    it('keeps a quiet follow dormant once its session has been unshown for the release time in a tab, and stops it once out of interest; shown again, it wakes', async () => {
      await fixture.addTranscript(DIR, SESSION, transcript(4));
      const fs = await start({ reconcileMs: 20, releaseMs: 150 });
      const interest = source([APP], [APP]);
      fs.watchInterest(interest.value);
      await fs.eventsSnapshot(APP, null, {}, true); // a live session's older pages
      const kinds = () => [...(fs as unknown as { follows: Map<string, { follow: object }> }).follows.values()].map(({ follow }) => follow.constructor.name);
      expect(kinds()).toEqual([QuietFollow.name]); // named apart in a heap snapshot's owners
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(restOf(fs)).toEqual(['awake']); // shown: kept awake
      interest.set({ shown: [] }); // its tab stays open, another tab is in front
      await new Promise((resolve) => setTimeout(resolve, 60));
      expect(restOf(fs)).toEqual(['awake']); // within the release time
      await expect.poll(() => restOf(fs), { timeout: 2000, interval: 20 }).toEqual(['dormant']);
      expect(fs.state().followed).toEqual(FOLLOWED); // its index kept
      interest.set({ shown: [APP] }); // switched back: it wakes, and its first page is answered from its index
      expect((await fs.eventsSnapshot(APP, null, {}, true)).events.length).toBeGreaterThan(0);
      await expect.poll(() => restOf(fs), { timeout: 2000, interval: 20 }).toEqual(['awake']);
      interest.set({ shown: [] });
      await expect.poll(() => restOf(fs), { timeout: 2000, interval: 20 }).toEqual(['dormant']);
      interest.set({ interest: [] }); // its tab closed: the dormant index goes
      await expect.poll(() => fs.state().followed, { timeout: 2000, interval: 20 }).toEqual([]);
      expect(emitted.filter((e) => (e.name === 'session.eventBatch' || e.name === 'fs.followState') && e.payload.appSessionId === APP)).toEqual([]); // quiet to the end
      interest.set({ interest: [APP], shown: [APP] }); // opened again: the first page follows it again, as a first page does
      expect((await fs.eventsSnapshot(APP, null, {}, true)).events.length).toBeGreaterThan(0);
      expect(fs.state().followed).toEqual(FOLLOWED);
    });

    // M12's review: a transcript that stays mounted while it is unshown (the board covering the main area, a minimised
    // window) asks for no first page when it is shown again, so the follow comes back ahead of the reader's next page: a
    // dormant one wakes (M2), and one let go (no index: test support's oracle) is followed again
    it('wakes a dormant quiet follow as soon as its session is shown, with no page asked', async () => {
      await fixture.addTranscript(DIR, SESSION, transcript(4));
      const fs = await start({ reconcileMs: 20, releaseMs: 150 });
      const interest = source([APP], [APP]);
      fs.watchInterest(interest.value);
      await fs.eventsSnapshot(APP, null, {}, true);
      interest.set({ shown: [] });
      await expect.poll(() => restOf(fs), { timeout: 2000, interval: 20 }).toEqual(['dormant']);
      interest.set({ shown: [APP] }); // shown again; no page is asked
      await expect.poll(() => restOf(fs), { timeout: 2000, interval: 20 }).toEqual(['awake']);
      expect(emitted.filter((e) => (e.name === 'session.eventBatch' || e.name === 'fs.followState') && e.payload.appSessionId === APP)).toEqual([]);
    });

    it('starts a released quiet follow that kept no index again as soon as its session is shown, with no page asked', async () => {
      await fixture.addTranscript(DIR, SESSION, transcript(4));
      const fs = await start({ reconcileMs: 20, releaseMs: 150, oracle: oracleFollow });
      const interest = source([APP], [APP]);
      fs.watchInterest(interest.value);
      await fs.eventsSnapshot(APP, null, {}, true);
      interest.set({ shown: [] });
      await expect.poll(() => fs.state().followed, { timeout: 2000, interval: 20 }).toEqual([]);
      interest.set({ shown: [APP] }); // shown again; no page is asked
      await expect.poll(() => fs.state().followed, { timeout: 2000, interval: 20 }).toEqual(FOLLOWED);
      const kinds = [...(fs as unknown as { follows: Map<string, { follow: object }> }).follows.values()].map(({ follow }) => follow.constructor.name);
      expect(kinds).toEqual([QuietFollow.name]);
      expect(emitted.filter((e) => (e.name === 'session.eventBatch' || e.name === 'fs.followState') && e.payload.appSessionId === APP)).toEqual([]);
      // a session shown that never had a follow here gets none ahead of its first page
      const OTHER = 'app-other' as AppSessionId;
      interest.set({ interest: [APP, OTHER], shown: [APP, OTHER] });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(fs.state().followed).toEqual(FOLLOWED);
    });

    it('keeps a follow that sends events while its session is in interest, however long it is unshown', async () => {
      await fixture.addTranscript(DIR, SESSION, transcript(4));
      const fs = await start({ reconcileMs: 20, releaseMs: 150 });
      const interest = source([APP], []);
      fs.watchInterest(interest.value);
      await fs.eventsSnapshot(APP, null); // a session no engine of MAWS's writes: its follow sends what is appended
      expect([...(fs as unknown as { follows: Map<string, { follow: object }> }).follows.values()].map(({ follow }) => follow.constructor.name)).toEqual(['Follow']);
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(fs.state().followed).toEqual(FOLLOWED);
      interest.set({ interest: [] }); // its tab closed: let go after the release time, as before
      await expect.poll(() => fs.state().followed, { timeout: 2000, interval: 20 }).toEqual([]);
    });

    it('keeps every follow in interest for a client that names nothing shown, as before', async () => {
      await fixture.addTranscript(DIR, SESSION, transcript(4));
      const fs = await start({ reconcileMs: 20, releaseMs: 150 });
      const interest = source([APP], null);
      fs.watchInterest(interest.value);
      await fs.eventsSnapshot(APP, null, {}, true);
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(fs.state().followed).toEqual(FOLLOWED);
    });

    it('keeps reading a tabbed session\'s agent list while it is unshown', async () => {
      await fixture.addTranscript(DIR, SESSION, transcript(2));
      const fs = await start({ reconcileMs: 20, releaseMs: 150 });
      fs.watchInterest(source([APP], []).value);
      expect((fs as unknown as { agentsRead(sessionId: string): boolean }).agentsRead(SESSION)).toBe(true); // keyed on interest, not on shown
    });
  });

  it('never parses the records it drops, and parses a line that only mentions them later on', async () => {
    const lines = transcript(3);
    const mention = JSON.stringify({ type: 'user', uuid: 'm1', parentUuid: 'd3', sessionId: SESSION, cwd: DIR, message: { role: 'user', content: 'the line {"type":"api-request" and {"type":"file-history-snapshot" in a prompt' } });
    // Torn lines: one opening as a record the follower drops is known by its first key and never parsed (so never counted
    // as skipped: tail-first, 2026-11-24, every dropped type); one of a type that merely starts alike, and one of a type
    // whose facts the follower reads (`last-prompt`), are parsed, fail and are counted.
    const dropped = ['api-request', 'file-history-snapshot', 'api-request-blob', 'queue-operation', 'attribution-snapshot'].map((type) => `{"type":"${type}","torn`);
    await fixture.addTranscript(DIR, SESSION, [...lines, mention, ...dropped, '{"type":"api-request-blobs","torn', '{"type":"last-prompt","torn']);
    const fs = await start();
    const page = await fs.eventsSnapshot(APP, null);
    expect(userTexts(page.events).at(-1)).toBe('the line');
    expect(emitted.flatMap((e) => (e.name === 'fs.followState' && e.payload.appSessionId === APP ? [e.payload.skippedLines] : [])).at(-1)).toBe(2);
  });
});

describe('one agent\'s slice of its parent\'s history', () => {
  const AGENT = 'agent-1' as AgentId;
  const base = (n: number, agentId: AgentId | null) => ({ id: `e${n}` as EventId, sessionId: SESSION as SessionId, at: new Date(Date.UTC(2026, 9, 30, 10, 0, n)).toISOString(), seq: null, agentId, parentToolUseId: null });
  const started = { ...base(0, AGENT), kind: 'subagent.started', taskId: AGENT as string as TaskId, toolUseId: null, description: 'Survey', subagentType: null, isBackground: true, spawnDepth: 1, prompt: null } as SessionEvent;
  const own = (n: number) => ({ ...base(n, AGENT), kind: 'notice.posted', level: 'info', text: 'x'.repeat(200), key: null }) as SessionEvent;
  const parentsOwn = { ...base(11, null), kind: 'notice.posted', level: 'info', text: 'the parent', key: null } as SessionEvent;
  const exit = { ...base(12, null), kind: 'process.exited', code: 0, signal: null, reason: 'quit', lostAttentionCount: 0, budget: null } as SessionEvent;
  const events = [started, ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(own), parentsOwn, exit];
  const ids = (slice: readonly SessionEvent[]) => slice.map((event) => event.id);

  it('keeps the child\'s start and the parent\'s exits past the cap, which cuts only the agent\'s own events, newest first', () => {
    const hard = [8, 9, 10].reduce((bytes, n) => bytes + eventBytes(own(n)), 0); // the agent's newest three
    expect(ids(agentSlice(events, AGENT, hard))).toEqual(['e0', 'e8', 'e9', 'e10', 'e12']);
    expect(ids(agentSlice(events, AGENT, null))).toEqual(['e0', 'e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8', 'e9', 'e10', 'e12']); // a live page: uncapped
  });
});
