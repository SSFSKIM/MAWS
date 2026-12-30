// RW10 G13 (docs/doperpowers/specs/2026-12-30-rw10-g13-first-answer-design.md, "How the parts meet"): what a window holds of
// a launch it opened from a place on, against a host that has all of it: src/renderer/src/lane-b/open-launch.ts over
// generated launches, with live events, pages, lost places and what is taken back falling in any order.
import { describe, expect, it, vi } from 'vitest';
import { beforePlace, liveEventIdOf } from '@shared/graph/event-id';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import { marksApart } from '@shared/graph/light-event';
import { LightLaunch } from '@shared/host/light-launch';
import { addressOf } from '@shared/machine/address';
import type { SessionEventsInterest } from '@shared/ipc/schema';
import type { OpeningAnswer } from '@shared/ipc/schema/session';
import { listenToLaunch, openLaunch, partOf, readEarlier, readOn, watchLaunch, type LaunchReader, type PartLaunch, type Told } from '../../src/renderer/src/lane-b/open-launch';
import { launchOf, numbers } from '../support/launches';

const APP = addressOf('m_0123456789abcdef' as never, 'app' as AppSessionId);
const FROM = { machine: 'here' } as never;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A machine that runs the session: what it did, and what a window asks of it. */
class Host {
  all: SessionEvent[] = [];
  light = new LightLaunch();
  launchId = 'launch';
  build = 'one';
  first = true;
  asked: string[] = [];
  refuse: string | null = null;
  readonly #batch = new Set<{ interest: SessionEventsInterest; listener: (payload: never, from: never) => void }>();
  readonly #opened = new Set<(payload: never, from: never) => void>();

  readonly client = {
    invoke: async (name: string, input: never) => {
      this.asked.push(name);
      await tick();
      if (this.refuse === name) return { ok: false, error: { code: 'timeout', message: 'not now' } };
      if (name === 'session.open') return this.#open((input as { first?: true }).first === true);
      if (name === 'session.earlier') return this.#earlier(input);
      return { ok: true, value: { events: this.all, lastSeq: this.all.at(-1)?.seq ?? 0, complete: true } };
    },
    on: (_name: string, listener: (payload: never, from: never) => void) => (this.#opened.add(listener), () => void this.#opened.delete(listener)),
    onSessionEvents: (interest: SessionEventsInterest, listener: (payload: never, from: never) => void) => {
      const entry = { interest, listener };
      this.#batch.add(entry);
      return () => void this.#batch.delete(entry);
    },
  } as never as Parameters<typeof openLaunch>[0];

  write(events: SessionEvent[], heard = true): void {
    this.all.push(...events);
    this.light.push(events);
    if (heard) for (const { interest, listener } of [...this.#batch]) if (interest.kinds === undefined || events.some((event) => interest.kinds!.includes(event.kind))) listener({ appSessionId: APP, events } as never, FROM);
  }
  say(opening: OpeningAnswer | null): void {
    for (const listener of [...this.#opened]) listener({ appSessionId: APP, opening, rows: [] } as never, FROM);
  }
  #open(first: boolean) {
    const { events, bytes, ...told } = first && this.first ? this.light.first() : { ...this.light.opening(), kind: undefined };
    void bytes;
    this.say({ launchId: this.launchId, ...told, ...marksApart(events), ...(told.kind !== undefined && { build: this.build }) } as OpeningAnswer);
    return { ok: true, value: { opened: true } };
  }
  #earlier({ launchId, build, before, maxBytes }: { launchId: string; build: string; before: { seq: number; idx: number }; maxBytes: number }) {
    const page = launchId !== this.launchId || build !== this.build ? null : this.light.earlier(before, maxBytes);
    if (page === null) return { ok: true, value: { page: null } };
    return { ok: true, value: { page: { ...page, ...marksApart(page.events), ...(page.beginning && { earlier: 'cursor' }) } } };
  }
}

const ids = (events: readonly SessionEvent[]) => events.map(({ id }) => id);
/** Launches whose first answer isn't the whole of them. */
const LONG = { acts: 900, huge: 9000 };
const settled = (events: readonly SessionEvent[]) => events.filter((event) => event.kind !== 'assistant.block.delta');

/** A reader that keeps what it hears, as the transcript does. */
function reader(host: Host, interest: SessionEventsInterest = { appSessionId: APP }) {
  const said: string[] = [];
  let events: SessionEvent[] = [];
  let part: PartLaunch | null = null;
  const off = listenToLaunch(host.client, interest, {
    takesBack: true,
    events: (told: Told) => {
      said.push(told.how);
      events = told.how === 'whole' ? [...told.events] : [...events, ...told.events];
      if (told.how === 'whole') part = null;
    },
    part: ({ how, launch }) => {
      said.push(how);
      [events, part] = [[...launch.events], launch];
    },
    readAgain: () => void said.push('again'),
  } as LaunchReader);
  return { said, off, get events() { return events; }, get part() { return part; } };
}

describe('a launch held from a place on', () => {
  it('is told from there with its witnesses, goes on live, and is told again whole with each page', async () => {
    const host = new Host();
    host.write(launchOf(1, LONG));
    const window = reader(host);
    expect(await openLaunch(host.client, APP, () => {})).toBe(true);
    const first = window.part!;
    expect(first.from.seq).toBeGreaterThan(1);
    expect(first.events.some((event) => beforePlace(event, first.from))).toBe(true);
    expect(await readEarlier(host.client, APP)).toBe('read');
    expect(window.said).toEqual(['first', 'more']);
    expect(window.part!.from.seq).toBeLessThan(first.from.seq);
    expect(await readEarlier(host.client, APP, () => false)).toBe('read');
    expect(window.part).toMatchObject({ beginning: true, earlier: 'cursor' });
    expect(new Set(ids(window.events))).toEqual(new Set(ids(host.light.opening().events)));
    expect(await readEarlier(host.client, APP)).toBe('none');
    window.off();
    await tick(); // one that starts over listens again in the same step
    expect(partOf(host.client, APP), 'let go with its last reader').toBeNull();
  });

  it('takes up an answer that reaches back to it, and starts over from one that has a gap to it', async () => {
    const all = launchOf(2, LONG);
    const host = new Host();
    const cut = Math.floor(all.length / 2);
    host.write(all.slice(0, cut));
    const window = reader(host);
    await openLaunch(host.client, APP, () => {});
    await readEarlier(host.client, APP);
    const { from } = window.part!;
    host.say(null);
    host.write(all.slice(cut, cut + 3), false);
    await openLaunch(host.client, APP, () => {});
    expect(window.part!.from, 'its pages stand').toEqual(from);
    expect(ids(window.events).slice(-3)).toEqual(ids(all.slice(cut, cut + 3)));
    host.say(null);
    host.write(all.slice(cut + 3), false);
    await openLaunch(host.client, APP, () => {});
    expect(window.part!.from.seq).toBeGreaterThan(all[cut]!.seq!);
    expect(window.events.filter((event) => !beforePlace(event, window.part!.from))).toHaveLength(host.light.first().events.filter((event) => !beforePlace(event, window.part!.from)).length);
  });

  it('asks for the launch anew when something is taken back, and tells who folds that nothing until it has it', async () => {
    const host = new Host();
    const all = launchOf(3, LONG);
    host.write(all);
    const window = reader(host);
    const other = vi.fn();
    listenToLaunch(host.client, { appSessionId: APP, kinds: ['boundary.rewind'] }, { events: ({ how }) => other(how), part: () => {}, readAgain: () => {} });
    await openLaunch(host.client, APP, () => {});
    const last = all.at(-1)!;
    const after = (n: number, more: object) => ({ ...last, id: `app:launch:${last.seq! + n}:0`, seq: last.seq! + n, agentId: null, parentToolUseId: null, ...more }) as unknown as SessionEvent;
    host.write([after(1, { kind: 'boundary.rewind', targetMessageUuid: 'm-1', precedingAssistantUuid: null, prefillText: null })]);
    host.write([after(2, { kind: 'turn.started', userMessageUuid: 'm-new', origin: 'human' })]);
    expect(window.said, 'what is drawn stays').toEqual(['first']);
    expect(other, 'who folds no such thing hears it as it comes').toHaveBeenCalledWith('live');
    await tick();
    await tick();
    expect(window.said).toEqual(['first', 'first']);
    expect(ids(window.events).slice(-2)).toEqual(['app:launch:' + (last.seq! + 1) + ':0', 'app:launch:' + (last.seq! + 2) + ':0']);
  });

  it('has every reader read again when its host has another build or launch, or can’t be asked for what was taken back', async () => {
    for (const change of ['build', 'launchId', 'refused'] as const) {
      const host = new Host();
      const all = launchOf(4, LONG);
      host.write(all);
      const window = reader(host);
      await openLaunch(host.client, APP, () => {});
      if (change === 'refused') {
        host.refuse = 'session.open';
        const last = all.at(-1)!;
        host.write([{ ...last, id: `app:launch:${last.seq! + 1}:0`, seq: last.seq! + 1, agentId: null, parentToolUseId: null, kind: 'boundary.rewind', targetMessageUuid: 'm-1', precedingAssistantUuid: null, prefillText: null } as unknown as SessionEvent]);
        await tick();
        await tick();
      } else {
        host[change] = 'another';
        expect(await readEarlier(host.client, APP)).toBe('gone');
      }
      expect(window.said).toEqual(['first', 'again']);
    }
  });

  it('gives a reader who has the launch from its start what a second reader’s answer brings, and takes nothing from it', async () => {
    const host = new Host();
    const all = launchOf(12, LONG);
    const short = all.slice(0, 40);
    host.write(short);
    const window = reader(host);
    await openLaunch(host.client, APP, () => {});
    expect(window.said).toEqual(['whole']);
    host.write(all.slice(40)); // past what one answer holds
    let part: PartLaunch | undefined;
    await openLaunch(host.client, APP, (launch) => (part = launch.part));
    expect(part, 'the second’s own answer').toBeDefined();
    expect(ids(part!.events).slice(-5)).toEqual(ids(window.events).slice(-5));
    expect(window.said, 'nothing new to the first').toEqual(['whole', 'live']);
  });

  it('has the readers of a launch held in part read again when another reader’s answer, told whole, takes its place', async () => {
    const host = new Host();
    host.write(launchOf(14, LONG));
    const window = reader(host);
    await openLaunch(host.client, APP, () => {});
    // the next launch comes live, on a stream that never broke
    host.launchId = 'next';
    [host.all, host.light] = [[], new LightLaunch()];
    host.write(launchOf(15, { acts: 5 }).map((event) => ({ ...event, id: event.id.replace(':launch:', ':next:') }) as SessionEvent));
    expect(window.said).toEqual(['first', 'live']);
    await openLaunch(host.client, APP, () => {}); // an agents' panel
    expect(window.said).toEqual(['first', 'live', 'whole', 'again']);
  });

  it('reads on in the launch opened next where the one it read is gone, and says so where none comes', async () => {
    const host = new Host();
    host.write(launchOf(13, LONG));
    const window = reader(host);
    await openLaunch(host.client, APP, () => {});
    host.build = 'two';
    const read = readOn(host.client, APP, ({ beginning }) => beginning);
    await vi.waitFor(() => expect(window.said).toContain('again'));
    await openLaunch(host.client, APP, () => {});
    expect(await read).toBe('read');
    expect(window.part).toMatchObject({ build: 'two', beginning: true });

    host.build = 'three';
    host.say(null);
    vi.useFakeTimers();
    const none = expect(readOn(host.client, APP)).rejects.toThrow('not opened again');
    await vi.advanceTimersByTimeAsync(11_000);
    await none;
    vi.useRealTimers();
  });

  it('says that a page failed, keeps what came before it, and goes on from there', async () => {
    const host = new Host();
    host.write(launchOf(5, LONG));
    const window = reader(host);
    await openLaunch(host.client, APP, () => {});
    const { from } = window.part!;
    let pages = 0;
    await expect(readEarlier(host.client, APP, () => (pages === 1 ? ((host.refuse = 'session.earlier'), false) : false), () => void (pages += 1))).rejects.toThrow('not now');
    expect(window.said).toEqual(['first', 'more']);
    expect(window.part!.from.seq).toBeLessThan(from.seq);
    host.refuse = null;
    await readEarlier(host.client, APP, () => false);
    expect(window.part!.beginning).toBe(true);
  });

  it('goes on with the launch that follows it, whose events are no witnesses', async () => {
    const host = new Host();
    host.write(launchOf(6, LONG));
    const window = reader(host);
    await openLaunch(host.client, APP, () => {});
    const next = launchOf(7, { acts: 5 }).map((event) => ({ ...event, id: event.id.replace(':launch:', ':next:') }) as SessionEvent).filter(({ kind }) => !kind.startsWith('boundary'));
    host.write(next);
    const { events, from } = partOf(host.client, APP)!;
    expect(ids(events).slice(-next.length)).toEqual(ids(next));
    expect(events.slice(-next.length).some((event) => beforePlace(event, from))).toBe(false);
    expect(window.said).toEqual(['first', 'live']);
  });

  it('opens whole where the launch is short, and as before from a host that knows no parts', async () => {
    for (const short of [true, false]) {
      const host = new Host();
      host.first = short;
      host.write(launchOf(8, short ? { acts: 5 } : LONG));
      const window = reader(host);
      await openLaunch(host.client, APP, () => {});
      expect(window.said).toEqual(['whole']);
      expect(partOf(host.client, APP)).toBeNull();
      expect(ids(window.events)).toEqual(ids(host.light.opening().events));
    }
  });

  it('reads a launch back for who waits for word of something, as far as that can be', async () => {
    const host = new Host();
    const all = launchOf(9, LONG);
    host.write(all);
    await openLaunch(host.client, APP, () => {});
    const from = host.light.first().from!;
    const told = all.filter((event) => event.kind === 'user.message' && event.agentId === null && beforePlace(event, from)).at(-1) as Extract<SessionEvent, { kind: 'user.message' }> & { messageUuid: string };
    const heard = new Set<string>();
    const hear = (events: readonly SessionEvent[]) => events.forEach((event) => event.kind === 'user.message' && heard.add(String(event.messageUuid)));
    const off = watchLaunch(host.client, APP, ['user.message'], hear, () => {}, { since: Date.parse(told.at) - 1, heard: () => heard.has(told.messageUuid) });
    await vi.waitFor(() => expect(heard.has(told.messageUuid)).toBe(true));
    off();
    expect(host.asked.filter((name) => name === 'session.earlier').length).toBeLessThan(4);
  });

  // The seams, in every order: what is held from its `from` on is what the host has from there on, once each, in order
  it.each(Array.from({ length: 60 }, (_, seed) => seed + 100))('holds what the host has from there on, whatever happens between: %i', async (seed) => {
    const random = numbers(seed);
    const all = launchOf(seed, { acts: 700, huge: 9000 });
    const host = new Host();
    let at = Math.floor(all.length * (0.3 + random() * 0.4));
    host.write(all.slice(0, at));
    const window = reader(host);
    const waits: Promise<unknown>[] = [openLaunch(host.client, APP, () => {})];
    const check = () => {
      const { part, events } = window;
      if (part === null) return;
      const own = events.filter((event) => !beforePlace(event, part.from));
      const wanted = settled(host.all.filter((event) => !beforePlace(event, part.from) && (event.seq! < events.at(-1)!.seq! || (event.seq === events.at(-1)!.seq && liveEventIdOf(event.id)!.n <= liveEventIdOf(events.at(-1)!.id)!.n))));
      const held = new Set(ids(own));
      expect(wanted.filter(({ id, kind }) => !held.has(id) && kind !== 'plugin.ask' && kind !== 'plugin.invalidate' && !host.light.opening().events.every((event) => event.id !== id)).map(({ id }) => id)).toEqual([]);
      expect(new Set(ids(events)).size).toBe(events.length);
      expect(events.map(({ seq }) => seq!)).toEqual(events.map(({ seq }) => seq!).sort((a, b) => a - b));
    };
    while (at < all.length) {
      const step = random();
      if (step < 0.7) {
        const n = 1 + Math.floor(random() * 40);
        const lost = random() < 0.08;
        host.write(all.slice(at, at + n), !lost);
        at += n;
        if (lost) {
          host.say(null);
          waits.push(openLaunch(host.client, APP, () => {}));
          await tick(); // the machine's next events wait for its answer, as its stream does
          await tick();
        }
      } else if (step < 0.8) waits.push(readEarlier(host.client, APP));
      else if (step < 0.85) waits.push(openLaunch(host.client, APP, () => {}));
      else await tick();
      if (random() < 0.3) await tick();
    }
    await Promise.all(waits);
    await vi.waitFor(() => expect(partOf(host.client, APP)?.events.at(-1)?.id ?? window.events.at(-1)?.id).toBe(window.events.at(-1)?.id));
    check();
    await readEarlier(host.client, APP, () => false);
    check();
    expect(window.part?.beginning ?? true).toBe(true);
  });
});
