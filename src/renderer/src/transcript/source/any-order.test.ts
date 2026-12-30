// RW10 G13 (docs/doperpowers/specs/2026-12-30-rw10-g13-first-answer-design.md): a window's own source and store against a
// host that has all of a long launch, while everything that can come between does, in any order: live events, pages and
// content on their way as others are asked, reads that fail or are cancelled, a link lost and what it held back told as a
// tail or not at all, a host of another build whose places are others, another launch, a followed transcript's batches,
// another reader of the same session, a rewind. Before the launch there is a transcript, which the host may still be reading
// through, and beside both the app's own rows, of which an opening has the newest. Once it is quiet and all is read back, what is drawn is what the whole
// launch makes; no read that failed was taken for an answer on the way, and nothing of one opening for another's.
import { isDeepStrictEqual } from 'node:util';
import { afterEach, beforeEach, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, EventId } from '@shared/graph/ids';
import { spelled } from '@shared/graph/light-event';
import type { MawsBridge } from '@shared/ipc/schema';
import { at, TEST_MACHINE } from '../../../../../test/support/machine';
import { sessionEventsOver } from '../../../../../test/support/fake-client';
import { LAUNCH_READS, launchAnswer, rowsUnder } from '../../../../../test/support/launch-window';
import { launchOf, numbers } from '../../../../../test/support/launches';
import { listenToLaunch, openLaunch, readEarlier } from '../../lane-b/open-launch';
import { useTranscriptStore } from '../../stores/transcript';
import { rowsOf, withAllExpanded } from '../model/derive';
import { applyEvents, createState, type TranscriptState } from '../model/reduce';
import { ipcSourceOver } from './ipc';
import { withAppEvents } from './older';

const APP = at('any-1' as AppSessionId);
const KEY = APP as string;
const store = useTranscriptStore.getState;
const drawn = (state: TranscriptState) => rowsOf(withAllExpanded({ ...state, cut: null }));
const whole = (events: SessionEvent[]) => drawn(applyEvents(createState(null, null), events));
/** The first of the rows that aren't alike, short enough to be read. */
function apart(rows: ReturnType<typeof whole>, wanted: ReturnType<typeof whole>): string {
  const i = rows.findIndex((row, n) => !isDeepStrictEqual(row, wanted[n]));
  const n = i < 0 ? rows.length : i;
  const [is, was] = [rows[n], wanted[n]] as unknown as Record<string, unknown>[];
  const keys = [...new Set([...Object.keys(is ?? {}), ...Object.keys(was ?? {})])].filter((key) => !isDeepStrictEqual(is?.[key], was?.[key]));
  const at = wanted[n] === undefined ? -1 : rows.findIndex(({ id }) => id === wanted[n]!.id);
  return `${rows.length} rows of ${wanted.length}, apart at ${n} (that one stands at ${at}, after ${rows[at - 1]?.id}): ${[is, was].map((row) => JSON.stringify(row === undefined ? null : [row.id, ...keys.map((key) => [key, row[key]])]).slice(0, 700)).join('\n  wanted ')}`;
}
const pause = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms); // a seed is the same run each time

/** A launch's events, `days` later, naming nothing as another's do. */
const named = (events: SessionEvent[], of: string, days: number): SessionEvent[] =>
  (JSON.parse(JSON.stringify(events).replaceAll(/"([a-z]+-\d+)"/g, `"$1-of-${of}"`)) as SessionEvent[]).map((event) => ({ ...event, at: new Date(Date.parse(event.at) + days * 86_400_000).toISOString() }));

/** The machine the session runs on. */
class Machine {
  build = 1;
  launch = 0;
  fails = 0; // of the reads, the share that does
  reading = 0; // how many more asks for it are answered before the transcript is read through
  readonly disk: SessionEvent[]; // before the launch
  readonly rows: SessionEvent[] = []; // the app's own
  readonly #cursors = new Map<string, number | null>();
  readonly launches: { launchId: string; rows: SessionEvent[][] }[] = [];
  #left: SessionEvent[][] = [];
  #ahead = 0; // the rows put in between
  readonly #listeners = new Map<string, Set<(payload: unknown, from: unknown) => void>>();

  constructor(readonly seed: number, readonly random: () => number) {
    this.disk = named(launchOf(seed + 777, { acts: 60 }), 'disk', -5).filter(({ kind }) => kind !== 'assistant.block.delta').map((event, i) => ({ ...event, seq: null, id: `disk:${i}` }) as SessionEvent);
    this.relaunch();
    const all = [...this.disk, ...this.#left.flat()];
    for (let n = 0; n < 12; n += 1) {
      const { at: time, sessionId } = all[Math.floor((all.length * n) / 40)]!; // most before what the opening holds
      this.rows.push({ id: `any-1:side:${n}`, seq: null, sessionId, at: time, agentId: null, parentToolUseId: null, kind: 'notice.posted', text: `Side ${n}` } as unknown as SessionEvent);
    }
  }
  /** All there is from the `i`th launch on. */
  whole(i: number): SessionEvent[] {
    return withAppEvents(this.rows, [...this.disk, ...this.launches.slice(i).flatMap(({ rows }) => rows.flat())]);
  }
  /** The transcript's events before a cursor, some at a time. */
  #older(before: string): unknown {
    const to = this.#cursors.get(before) ?? null;
    if (to === null) return { ok: false, error: { code: 'invalid_input', message: 'unknown history cursor' } };
    const from = Math.max(0, to - 200);
    return { ok: true, value: { events: this.disk.slice(from, to), lastSeq: 0, complete: true, ...(from > 0 && { earlier: this.#cursor(from, 'page') }) } };
  }
  #cursor(at: number, of: 'page' | 'reading'): EventId {
    const id = `${of}-${this.#cursors.size}` as EventId;
    this.#cursors.set(id, at);
    const reading = [...this.#cursors].filter(([key, stands]) => key.startsWith('reading') && stands !== null);
    if (reading.length > 8) this.#cursors.set(reading[0]![0], null); // the oldest is let go
    return id;
  }

  get now() {
    return this.launches.at(-1)!;
  }
  get left(): number {
    return this.#left.length;
  }
  get lastSeq(): number {
    return this.now.rows.at(-1)?.[0]!.seq ?? 0;
  }

  relaunch(): void {
    const n = this.launches.length;
    const events = launchOf(this.seed + n * 1000, { acts: n === 0 ? 700 : 300, huge: 9000 });
    const own = named(events, String(n), n);
    this.launches.push({ launchId: `launch-${n}`, rows: [] });
    this.#left = rowsUnder('any-1', `launch-${n}`, own);
    this.#ahead = 0;
  }
  /** The next `n` rows happen; `heard` by who listens. */
  write(n: number, heard = true): void {
    for (const row of this.#left.splice(0, n)) this.put(row.map((event) => ({ ...event, seq: event.seq! + this.#ahead, id: this.#id(event.seq! + this.#ahead, nth(event) + this.build - 1) })), heard);
  }
  put(row: SessionEvent[], heard = true): void {
    this.now.rows.push(row);
    if (heard) this.emit('session.eventBatch', { appSessionId: APP, events: row });
  }
  between(event: object): void {
    const { sessionId, at: time } = this.now.rows.at(-1)!.at(-1)!;
    const seq = this.lastSeq + 1;
    this.#ahead += 1;
    this.put([{ id: this.#id(seq, this.build - 1), sessionId, at: time, seq, agentId: null, parentToolUseId: null, ...event } as SessionEvent]);
  }
  /** Another build places what it reads of the same launch its own way: an event of the one stands where another's stood. */
  rebuild(): void {
    this.build += 1;
    const kept = this.now.rows.splice(0);
    this.now.rows = kept.map((row) => row.map((event) => ({ ...event, id: this.#id(event.seq!, nth(event) + 1) })));
  }
  #id(seq: number, n: number): EventId {
    return `any-1:${this.now.launchId}:${seq}:${n}` as EventId;
  }

  emit(name: string, payload: unknown): void {
    for (const listener of [...(this.#listeners.get(name) ?? [])]) listener(payload, { machine: TEST_MACHINE });
  }
  /** What a lost link held back, once it is there again: as a tail after what was heard, or not to be told. */
  back(after: { launchId: string; build: string; seq: number; idx: number } | null): void {
    this.emit('session.opened', { appSessionId: APP, opening: after === null ? null : this.opening({ first: true, after, build: after.build }), rows: this.rows.slice(-2) });
  }
  opening(input: object) {
    return spelled((launchAnswer('session.opening', input, this.now, String(this.build)) as { opening: never }).opening);
  }
  get place() {
    const last = this.now.rows.at(-1)!.at(-1)!;
    return { launchId: this.now.launchId, build: String(this.build), seq: last.seq!, idx: nth(last) };
  }

  readonly #answer = (name: string, input: unknown): unknown => {
    if (this.random() < this.fails && LAUNCH_READS.has(name)) {
      if (this.random() < 0.3) throw new Error('cancelled');
      return { ok: false, error: { code: 'timeout', message: 'not now' } };
    }
    if (name === 'session.earlier') {
      const { page } = launchAnswer(name, input, this.now, String(this.build)) as { page: { from: { seq: number }; beginning: boolean; events: SessionEvent[] } | null };
      if (page === null) return { ok: true, value: { page } };
      const first = page.beginning ? undefined : page.events.find((event) => event.seq! >= page.from.seq);
      const rows = first === undefined ? this.rows : this.rows.filter((row) => row.at >= first.at);
      if (!page.beginning) return { ok: true, value: { page: { ...page, rows } } };
      const isRead = (this.reading -= 1) < 0;
      return { ok: true, value: { page: { ...page, rows, earlier: this.#cursor(this.disk.length, isRead ? 'page' : 'reading'), olderMessageKnown: isRead } } };
    }
    if (name === 'session.events') return typeof (input as { before?: string }).before === 'string' ? this.#older((input as { before: string }).before) : { ok: false, error: { code: 'internal', message: 'not asked for here' } };
    if (LAUNCH_READS.has(name)) return { ok: true, value: launchAnswer(name, input, this.now, String(this.build)) };
    if (name === 'session.open') {
      this.emit('session.opened', { appSessionId: APP, opening: this.opening(input as object), rows: this.rows.slice(-2) });
      return { ok: true, value: { opened: true } };
    }
    if (name === 'session.appEvents') return { ok: true, value: { events: this.rows } };
    return { ok: false, error: { code: 'unknown_command', message: name } };
  };
  readonly client = {
    localMachine: TEST_MACHINE,
    invoke: async (name: string, input: unknown) => {
      await pause(this.random() * 3);
      const answer = this.#answer(name, input);
      if (name !== 'session.open') await pause(this.random() * 6); // on its way, while more happens
      return answer;
    },
    on: (name: string, listener: (payload: unknown, from: unknown) => void) => {
      this.#listeners.set(name, (this.#listeners.get(name) ?? new Set()).add(listener));
      return () => void this.#listeners.get(name)!.delete(listener);
    },
    onSessionEvents: (interest: never, listener: never) => sessionEventsOver(this.client.on as never)(interest, listener),
    pathForFile: () => '',
  } as unknown as MawsBridge;
}
const nth = (event: SessionEvent) => Number(event.id.split(':').at(-1));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  store().detach(KEY);
  store().drop(KEY);
});

it.each(Array.from({ length: 24 }, (_, i) => i + 1))('draws the whole launch in the end, whatever came between (%i)', async (seed) => {
  const random = numbers(seed);
  const machine = new Machine(seed, random);
  if (random() < 0.4) machine.reading = 12;
  machine.write(Math.floor(machine.left * (0.4 + random() * 0.4)), false);
  const source = ipcSourceOver(machine.client, APP);
  const older = source.older!;
  void store().attach(KEY, source);
  const said: string[] = []; // what happened, for a seed that fails
  const others: (() => void)[] = [];
  const quietly = (read: Promise<unknown>) => void read.catch(() => {});
  const acts: Record<string, () => void> = {
    live: () => machine.write(1 + Math.floor(random() * 25)),
    older: () => store().loadOlder(KEY),
    content: () => {
      const { unread = new Set<EventId>(), heads = new Set<EventId>() } = store().entries[KEY]?.state.cut ?? {};
      const all = [...unread, ...heads];
      if (all.length > 0) quietly(older.whole!([all[Math.floor(random() * all.length)]!]));
    },
    ahead: () => older.ahead?.(new Set([...(store().entries[KEY]?.state.cut?.unread ?? [])].slice(-20))),
    another: () => {
      if (others.length < 2) others.push(listenToLaunch(machine.client, { appSessionId: APP }, { events: () => {}, part: () => {}, readAgain: () => quietly(openLaunch(machine.client, APP, () => {})) }));
      quietly(random() < 0.6 ? openLaunch(machine.client, APP, () => {}) : readEarlier(machine.client, APP));
    },
    tail: () => {
      const { place } = machine;
      machine.write(1 + Math.floor(random() * 60), false);
      machine.back(place);
    },
    lost: () => {
      machine.write(1 + Math.floor(random() * 60), false);
      machine.back(null);
    },
    build: () => {
      machine.rebuild();
      machine.back(null);
    },
    disk: () => {
      const event = machine.now.rows.at(-1)!.at(-1)!;
      const child = { kind: 'user.message', messageUuid: `child-${machine.lastSeq}`, content: 'of a child', isReplay: false, isSynthetic: false, origin: 'human', bash: null, agentId: 'child' };
      machine.emit('session.eventBatch', { appSessionId: APP, events: [{ ...event, id: `disk:${machine.lastSeq}`, seq: null, parentToolUseId: null, ...child }, { ...event, ...child, agentId: null, parentToolUseId: null, id: `disk:own-${machine.lastSeq}`, seq: null }] });
    },
    rewind: () => {
      const prompts = machine.now.rows.flat().filter((event) => event.kind === 'user.message' && !event.isSynthetic && event.origin === 'human' && event.messageUuid !== null);
      const to = prompts[Math.floor(prompts.length * random())];
      if (to?.kind === 'user.message') machine.between({ kind: 'boundary.rewind', targetMessageUuid: to.messageUuid, precedingAssistantUuid: null, prefillText: null });
    },
    relaunch: () => {
      machine.relaunch();
      const heard = random() < 0.5;
      machine.write(60 + Math.floor(random() * 300), heard);
      if (!heard || random() < 0.4) machine.back(null);
    },
  };
  const often: [name: string, share: number][] = [['live', 0.3], ['older', 0.2], ['content', 0.08], ['ahead', 0.06], ['another', 0.1], ['tail', 0.06], ['lost', 0.05], ['disk', 0.06], ['rewind', 0.04], ['build', 0.03], ['relaunch', 0.02]];
  machine.fails = 0.2;
  for (let n = 0; n < 90; n += 1) {
    let at = random();
    const name = often.find(([, share]) => (at -= share) < 0)?.[0] ?? 'live';
    if (name === 'relaunch' && machine.launches.length > 1) continue;
    said.push(name);
    acts[name]!();
    if (random() < 0.6) await pass(random() * 8);
  }

  machine.fails = 0;
  for (const off of others) off();
  const wanted = () => machine.launches.map((_, i) => whole(machine.whole(i)));
  const stands = () => {
    const entry = store().entries[KEY]!;
    const { more, loadingOlder } = older.state.getState();
    return entry.phase === 'live' && !more && !loadingOlder && entry.state.from === undefined && (entry.state.cut?.unread.size ?? 0) === 0;
  };
  let settling = 0;
  for (let n = 0; n < 1_500; n += 1, await pass(25)) {
    if (!stands()) {
      store().loadOlder(KEY);
      continue;
    }
    const heads = [...(store().entries[KEY]!.state.cut?.heads ?? [])];
    if (heads.length > 0) await Promise.all([older.whole!(heads), pass(3_000)]);
    else if (wanted().some((rows) => isDeepStrictEqual(drawn(store().entries[KEY]!.state), rows))) return;
    else if ((settling += 1) > 200) break;
  }
  const { phase, state } = store().entries[KEY]!;
  throw new Error(`after ${said.join(' ')}\n${JSON.stringify({ ...older.state.getState(), phase, from: state.from, unread: state.cut?.unread.size, stands: stands() })}\n${wanted().map((rows) => apart(drawn(state), rows)).join('\n')}`);
}, 60_000);
