// RW5: a window that opens a session's launch, for the proof that one ordered stream leaves it nothing to guard against
// (test/lane-b/remote.test.ts and src/mawsd/front-streams.test.ts, over generated launches): the parts of the
// transcript's source that take what is told (lane-b/open-launch.ts, source/launch.ts, the reducer), with none of its
// other business. An event told twice, or out of its launch's order, is a fault here, where the store would pass over it.
import { isDeepStrictEqual } from 'node:util';
import { expect } from 'vitest';
import { marksApart, spelled, type OpeningEvent } from '@shared/graph/light-event';
import type { SessionEvent } from '@shared/graph/events';
import { liveEventIdOf } from '@shared/graph/event-id';
import type { AppSessionId, EventId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { LightLaunch, type LaunchPlace } from '@shared/host/light-launch';
import type { CommandName, CommandResult, EventName, MawsBridge } from '@shared/ipc/schema';
import type { ContentPage, OpeningAnswer } from '@shared/ipc/schema/session';
import { listenToLaunch, openLaunch } from '../../src/renderer/src/lane-b/open-launch';
import { rowsOf, withAllExpanded } from '../../src/renderer/src/transcript/model/derive';
import { applyEvents, createState, replaceEvents, type TranscriptState } from '../../src/renderer/src/transcript/model/reduce';
import { LaunchPages, launchPages } from '../../src/renderer/src/transcript/source/launch';
import { HistoryPager } from '../../src/renderer/src/transcript/source/older';
import { launchOf, numbers } from './launches';

/** `session.opening`, `session.content` and `session.recentContent` over a launch's rows, as the engine host answers them (src/engine-host/ipc.ts, session-stream.ts). */
export function openingOf(launchId: string, rows: readonly (readonly SessionEvent[])[], after?: LaunchPlace & { launchId: string }): OpeningAnswer {
  const light = new LightLaunch(4096);
  light.push(rows.flat());
  const since = after?.launchId === launchId ? { seq: after.seq, idx: after.idx } : null;
  if (since === null) {
    const { text, lastSeq, lastIdx, lightThrough } = light.text();
    return { launchId, events: [], light: [], text, lastSeq, lastIdx, lightThrough };
  }
  const { events, lastSeq, lastIdx, lightThrough } = light.opening(since);
  return { launchId, ...marksApart(events as OpeningEvent[]), lastSeq, lastIdx, lightThrough, after: since } as OpeningAnswer;
}
export function contentOf(rows: readonly (readonly SessionEvent[])[], { after, through, maxBytes }: { after: number | null; through: number; maxBytes: number }): ContentPage {
  const light = lightOf(rows);
  const taken: SessionEvent[] = [];
  let bytes = 0;
  for (const all of rows) {
    const row = all.filter((event) => event.seq! > (after ?? -1) && event.seq! <= through && light.holds(event));
    if (row.length === 0) continue;
    const size = Buffer.byteLength(JSON.stringify(row));
    if (bytes + size > maxBytes) {
      if (taken.length > 0) return { events: taken, lastSeq: taken.at(-1)!.seq!, complete: false };
      return { events: [], lastSeq: row[0]!.seq!, complete: false, omitted: { events: row.length, bytes: size, seq: row[0]!.seq } };
    }
    taken.push(...row);
    bytes += size;
  }
  return { events: taken, lastSeq: taken.at(-1)?.seq ?? through, complete: true };
}

export function recentOf(launchId: string, rows: readonly (readonly SessionEvent[])[], maxBytes: number): { launchId: string; page: ContentPage } | null {
  const light = new LightLaunch(4096);
  light.push(rows.flat());
  const range = light.recent(maxBytes);
  return range === null ? null : { launchId, page: contentOf(rows, { ...range, maxBytes }) };
}

// A host keeps the light form of its launch as it passes: `rows` only grows
const lights = new WeakMap<object, { rows: number; light: LightLaunch }>();
function lightOf(rows: readonly (readonly SessionEvent[])[]): LightLaunch {
  const kept = lights.get(rows) ?? { rows: 0, light: new LightLaunch() };
  lights.set(rows, kept);
  for (const row of rows.slice(kept.rows)) kept.light.push(row);
  kept.rows = rows.length;
  return kept.light;
}

/** RW10 G13: what a host answers of a launch to one of the reads above, or to a first answer, a page before it and its tally. `build` is its own; what another build named is not its. */
export function launchAnswer(name: string, input: unknown, { launchId, rows }: { launchId: string; rows: readonly (readonly SessionEvent[])[] }, build: string, firsts = true): unknown {
  const asked = input as { launchId: string; build?: string; first?: boolean; after?: LaunchPlace & { launchId: string }; before: LaunchPlace; maxBytes: number };
  const light = () => lightOf(rows);
  switch (name) {
    case 'session.opening': {
      if (!firsts || asked.first !== true) return { opening: openingOf(launchId, rows, asked.after) };
      const { events, bytes, ...answer } = light().first(asked.build === build && asked.after?.launchId === launchId ? { seq: asked.after.seq, idx: asked.after.idx } : null);
      void bytes;
      return { opening: { ...answer, launchId, build, ...marksApart(events) } };
    }
    case 'session.earlier': {
      const page = firsts && asked.launchId === launchId && asked.build === build ? light().earlier(asked.before, asked.maxBytes) : null;
      if (page === null) return { page };
      const { events, ...answer } = page;
      return { page: { ...answer, ...marksApart(events), ...(page.beginning && { olderMessageKnown: true }) } };
    }
    case 'session.tally':
      return { tally: light().tally(launchId) };
    case 'session.content':
      return { page: asked.launchId === launchId && (asked.build === undefined || asked.build === build) ? contentOf(rows, input as { after: number | null; through: number; maxBytes: number }) : null };
    case 'session.recentContent':
      return { recent: recentOf(launchId, rows, asked.maxBytes) };
  }
  return undefined;
}
/** The reads only a host that opens a launch light knows, and those of a host that answers first. */
export const LAUNCH_READS: ReadonlySet<string> = new Set(['session.opening', 'session.content', 'session.recentContent', 'session.earlier', 'session.tally']);
export const FIRST_READS: ReadonlySet<string> = new Set(['session.earlier', 'session.tally']);

/** A made-up launch's rows under the ids the engine host gives them. */
export function rowsUnder(app: string, launchId: string, events: readonly SessionEvent[]): SessionEvent[][] {
  const rows = new Map<number, SessionEvent[]>();
  for (const event of events) {
    const id = `${app}:${launchId}:${event.seq}:${event.id.split(':').at(-1)}` as EventId;
    rows.set(event.seq!, [...(rows.get(event.seq!) ?? []), { ...event, id }]);
  }
  return [...rows.values()];
}

/** `session.opened` as the window's client hands it on (src/renderer/src/ipc/client.ts). */
const readAsWindow = (payload: never): never => {
  const { opening, ...rest } = payload as { opening: OpeningAnswer | null };
  return { ...rest, opening: opening && spelled(opening) } as never;
};

export class LaunchWindow {
  /** How it was told so far: launches opened light, tails, words that it is to ask again, histories read, parts told again. */
  readonly heard = { light: 0, tails: 0, lost: 0, histories: 0, parts: 0 };
  /** Every event drawn since the launch was last opened, in the order it was told. */
  told: SessionEvent[] = [];
  state: TranscriptState = createState(null, null);
  readonly faults: string[] = [];
  readonly pages: LaunchPages;
  opens = 0;
  #run = 0;
  #opening = false;
  #held: SessionEvent[][] | null = null;
  #moved = false;
  #light = false;
  readonly #pager: HistoryPager;
  readonly #address: AppSessionId;
  readonly #client: Pick<MawsBridge, 'invoke' | 'on' | 'onSessionEvents'>;

  /** `listen` hears every event of the session's machine, in order. */
  constructor(readonly app: string, invoke: (name: CommandName, input: unknown) => Promise<CommandResult<CommandName>>, listen: (listener: (name: EventName, payload: never) => void) => () => void) {
    const address = addressOf('m_0123456789abcdef' as never, app as AppSessionId); // the window's name for it, as its bridge has it
    this.#address = address;
    const lifted = <T>(payload: T): T => ({ ...payload, appSessionId: address });
    this.#client = {
      invoke: ((name: CommandName, input: object) => invoke(name, { ...input, appSessionId: app })) as unknown as MawsBridge['invoke'],
      on: ((name: EventName, listener: (payload: never) => void) => listen((said, payload) => void (said === name && listener(said === 'session.opened' ? lifted(readAsWindow(payload)) : payload)))) as unknown as MawsBridge['on'],
      onSessionEvents: ((_interest: unknown, listener: (batch: never, from: never) => void) =>
        listen((said, payload) => void (said === 'session.eventBatch' && (payload as { appSessionId: string }).appSessionId === app && listener(lifted(payload), {} as never)))) as unknown as MawsBridge['onSessionEvents'],
    };
    const pager = new HistoryPager(() => Promise.reject(new Error('no transcript')), (page) => page, () => {});
    this.#pager = pager;
    pager.onRebuild(() => { // as the source's snapshot answers it (source/ipc.ts)
      const history = pager.takeRebuilt();
      if (history === null) void this.open();
      else this.#start(history, true);
    });
    this.pages = launchPages(pager, this.#client, address);
    this.pages.onContent((events) => (this.state = replaceEvents(this.state, events)));
    const missed = (opening: OpeningAnswer | null) => {
      if (this.#opening || this.opens === 0) return;
      if (this.#held !== null) return void (this.#moved = true);
      const events = opening === null ? null : this.pages.goesOn(opening);
      this.heard[events === null ? 'lost' : 'tails'] += 1;
      if (events === null) void this.open();
      else this.#live(events);
    };
    listenToLaunch(this.#client, { appSessionId: address }, {
      takesBack: true,
      part: ({ launch }) => { // RW10 G13
        if (this.#opening || this.opens === 0) return;
        if (this.#held !== null) return void (this.#moved = true);
        if (!this.pages.isNews(launch)) return;
        this.heard.parts += 1;
        const { events, earlier, olderMessage } = this.pages.again(launch);
        pager.remade(events, earlier, olderMessage, this.pages.behind);
        this.pages.hasLanded();
      },
      events: (told) => {
        if (told.how === 'whole') return;
        if (told.how === 'missed') return missed(told.opening);
        this.pages.heard(told.events);
        if (this.#held !== null) this.#held.push([...told.events]);
        else this.#live(told.events);
      },
      readAgain: () => missed(null),
    });
  }

  async open(): Promise<void> {
    const run = ++this.#run;
    this.opens += 1;
    this.#held = [];
    this.#opening = true;
    this.#moved = false;
    this.pages.forget();
    let drawn = false;
    await openLaunch(this.#client, this.#address, (launch) => {
      if (run !== this.#run) return;
      const events = launch.part === undefined ? this.pages.opened(launch) : (this.pages.openedPart(launch.part)?.events ?? null);
      if (events === null) return;
      drawn = true;
      this.#held = [];
      this.#pager.started(events, null, [], false, this.pages.behind);
      this.#start(events, true);
    });
    if (run !== this.#run) return;
    this.#opening = false;
    if (!drawn) {
      const answer = (await this.#client.invoke('session.events', { appSessionId: this.#address, afterSeq: null, limit: null })) as CommandResult<'session.events'>;
      if (run !== this.#run) return;
      this.#start(answer.ok ? answer.value.events : [], false);
      this.#moved ||= !answer.ok;
    }
    const held = this.#held ?? [];
    this.#held = null;
    for (const batch of held) this.#live(batch);
    if (this.#moved) setTimeout(() => void (run === this.#run && this.open()), 20);
  }

  #start(events: SessionEvent[], light: boolean): void {
    this.told = [];
    this.#light = light;
    this.heard[light ? 'light' : 'histories'] += 1;
    this.state = createState(null, null, this.pages.from);
    this.#draw(events);
  }

  #live(events: readonly SessionEvent[]): void {
    this.#pager.delivered(events);
    this.#draw(events);
  }

  #draw(events: readonly SessionEvent[]): void {
    const known = new Set(this.told.map((event) => event.id));
    const fresh = events.filter((event) => !known.has(event.id));
    if (this.#light && fresh.length < events.length) this.faults.push(`told again: ${events.filter((event) => known.has(event.id)).map((event) => event.id).join(', ')}`);
    for (const event of fresh) {
      const [last, next] = [this.told.at(-1), event].map((each) => (each === undefined ? null : liveEventIdOf(each.id)));
      if (last && next && last.launchId === next.launchId && (event.seq! < this.told.at(-1)!.seq! || (event.seq === this.told.at(-1)!.seq && next.n <= last.n))) this.faults.push(`${event.id} came after ${this.told.at(-1)!.id}`);
      this.told.push(event);
    }
    this.state = applyEvents(this.state, fresh);
  }

  /** What of the launch is older than what is here, and what of its content is light now, read; the heads too. */
  async readAll(): Promise<void> {
    await this.pages.back({ seq: 0, idx: -1 });
    const { unread, heads } = this.state.cut ?? {};
    if (unread !== undefined && unread.size > 0) await this.pages.whole([...unread]);
    if (heads !== undefined && heads.size > 0) await this.pages.whole([...heads]);
  }
}

/** The fake engine host a made-up session runs on. */
export interface LaunchHost {
  launchId(): string;
  write(events: SessionEvent[], cut: number[]): void;
  relaunch(): void;
}

/**
 * A made-up session works on `host` while `window` opens it, reads its content, opens it again, and `troubles` come
 * between; then all is `quiet`. What the window draws is what the whole of the launches it was told makes, and nothing came to
 * it twice or out of order at any time.
 */
export async function playLaunch(seed: number, host: LaunchHost, window: LaunchWindow, troubles: readonly (() => void)[], quiet: () => void, size: { acts?: number; huge?: number } = {}): Promise<void> {
  const random = numbers(seed);
  const launches: { launchId: string; rows: SessionEvent[][] }[] = [];
  let left: SessionEvent[][] = [];
  const begin = (n: number) => {
    launches.push({ launchId: host.launchId(), rows: [] });
    left = rowsUnder(window.app, host.launchId(), launchOf(seed + n * 1000, { acts: 40, ...size }));
  };
  const write = () => {
    const row = left.shift()!;
    launches.at(-1)!.rows.push(row);
    host.write(row, row.length > 1 && random() < 0.5 ? [1 + Math.floor(random() * (row.length - 1))] : []);
  };
  const often = 40 / (size.acts ?? 40); // as much comes between in a long one as in a short one
  begin(0);
  for (let n = Math.floor(left.length * (size.acts === undefined ? random() * 0.8 : 0.9 + random() * 0.08)); n > 0; n -= 1) write(); // of a long one, enough that it is opened from a place on
  void window.open();
  for (let relaunches = 0; left.length > 0; ) {
    const act = random();
    if (act >= 0.25) write();
    else if (act < 0.05 * often) window.pages.loadOlder();
    else if (act < 0.08 * often) void window.open();
    else if (act < 0.11 * often) troubles[Math.floor(random() * troubles.length)]!();
    else await new Promise((resolve) => setTimeout(resolve, random() < 0.8 ? 0 : 15 * random()));
    if (left.length === 0 && relaunches === 0 && random() < 0.6) {
      relaunches += 1;
      host.relaunch();
      begin(relaunches);
    }
  }
  quiet();
  const drawn = (state: TranscriptState) => rowsOf(withAllExpanded({ ...state, cut: null }));
  const whole = () => {
    const first = launches.findIndex(({ launchId }) => launchId === liveEventIdOf(window.told[0]?.id ?? ('' as EventId))?.launchId);
    return drawn(applyEvents(createState(null, null), launches.slice(Math.max(first, 0)).flatMap(({ rows }) => rows.flat())));
  };
  // a long launch takes a hundred reads, twenty seconds of a busy runner: what fails is eight seconds that bring nothing
  for (let until = Date.now() + 8000, last = window.state, first = true; ; first = false) {
    await window.readAll();
    const changed = window.state !== last;
    if (changed) [until, last] = [Date.now() + 8000, window.state];
    // Both ends of the link run on this thread. Refolding the same launch every poll starves the answer in flight.
    if (first || changed) {
      const { cut } = window.state;
      if ((cut === null || (cut.unread.size === 0 && cut.heads.size === 0)) && isDeepStrictEqual(drawn(window.state), whole())) break;
    }
    if (Date.now() > until) {
      expect(drawn(window.state), `seed ${seed}: what is drawn at the end`).toEqual(whole());
      throw new Error(`seed ${seed}: some of it is still light`);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  expect(window.faults, `seed ${seed}`).toEqual([]);
}
