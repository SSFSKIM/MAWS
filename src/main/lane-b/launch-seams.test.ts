// RW10 G13 acceptance 5. One journal feeds main (via an endpoint stream) and a local services front.
// Compare what they tell after *each* move, not just after a final read that could heal a missed event.
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import { FIRST_ROWS_BYTES, spelled } from '@shared/graph/light-event';
import { SessionStreams, type StreamHandle } from '@shared/host/stream-catchup';
import type { EventPayload } from '@shared/ipc/schema';
import { FrontStreams } from '../../mawsd/front-streams';
import { FakeEngineHost } from '../../../test/mawsd/fake-engine-host';
import { FakeLink, MINI, deliver, type FakeSub } from '../../../test/lane-b/fake-link';
import { record, status } from '../../../test/support/builders';
import { numbers } from '../../../test/support/launches';
import { RemoteSession } from './remote-session';

const app = 'app-1';
const at = (seq: number) => new Date(1_800_000_000_000 + seq * 1000).toISOString();
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
const key = (event: SessionEvent) => [event.id, event.kind === 'notice.posted' ? event.text.slice(0, 90) : event.kind];
const steps = ['batch', 'page', 'short', 'packed', 'long', 'second', 'rewind', 'same', 'changed', 'older'] as const;

function order(seed: number) {
  const random = numbers(seed);
  const pending = [...steps];
  return steps.map(() => pending.splice(Math.floor(random() * pending.length), 1)[0]!);
}

// A reader that records deliveries verbatim. It asks again only on an explicit invalidation, never on a build change
// it somehow learned elsewhere. A second window's answer is checked separately, not used to repair this reader.
class Reader {
  from = { seq: 1, idx: 0 };
  build?: string;
  events: SessionEvent[] = [];
  again = false;
  next: Reader | null = null;
  rowSizes: number[] = [];
  packed = 0;

  post = (name: string, value: unknown) => {
    if (name === 'session.eventBatch') {
      this.events.push(...(value as EventPayload<'session.eventBatch'>).events.filter((e) => e.seq !== null));
    } else if (name === 'session.opened') {
      const { opening, rows } = value as EventPayload<'session.opened'>;
      if (opening === null) return void (this.again = true);
      if (opening.build) this.rowSizes.push(Buffer.byteLength(JSON.stringify(rows)));
      if (opening.after) {
        this.packed += 1;
        this.events.push(...opening.events);
      }
      else if (this.next) this.next.post(name, value);
      else {
        this.again = false;
        this.build = opening.build;
        this.from = opening.from ?? { seq: 1, idx: 0 };
        this.events = spelled(opening).events.filter((event) => event.seq! > this.from.seq || (event.seq === this.from.seq && Number(event.id.split(':').at(-1)) >= this.from.idx));
      }
    }
  };

  check(host: FakeEngineHost, why: string) {
    expect(this.build, why).toBe(host.firsts ? host.build : undefined);
    expect(this.events.map(key), why).toEqual(host.session(app).rows.slice(this.from.seq - 1).flat().slice(this.from.idx).map(key));
    expect(Math.max(0, ...this.rowSizes), why).toBeLessThanOrEqual(FIRST_ROWS_BYTES);
  }
}

describe('the seams of a first answer', () => {
  for (const seed of Array.from({ length: 40 }, (_, i) => i + 1)) it(`keeps each contiguous suffix through ${order(seed).join(', ')}`, async () => {
    const host = new FakeEngineHost();
    const session = host.add(app);
    const { launchId } = session;
    const rows = Array.from({ length: 12 }, (_, i) => ({
      id: `${app}:side:${i}`, sessionId: 'eng-1', seq: null, at: at(2000 + i), agentId: null, parentToolUseId: null,
      kind: 'notice.posted', level: 'info', key: null, text: 'x'.repeat(6200),
    } as unknown as SessionEvent));
    const read = async (name: string, input: Record<string, unknown>) => {
      if (name === 'session.appEvents') return { ok: true as const, value: { events: rows } };
      if (name === 'session.status') return { ok: true as const, value: { ...status(app), launchId, lastEventSeq: session.rows.length } };
      return host.answer(name, input);
    };
    const options = { read, log() {}, opens: () => host.light, firsts: () => host.firsts };
    const front = new FrontStreams({ ...options, liveSessions: async () => [app], rows: async () => rows });
    const plane = new SessionStreams({ ...options, available: true, inOneBytes: 32 * 1024 });
    const local = new Reader();
    const remote = new Reader();
    const client = front.follower(local.post);
    const link = new FakeLink();
    link.peers.push('rl2.light-opening', 'rl2.first-answer', 'rl2.ready-mark');
    link.answers.set('session.get', () => ({ ok: true, output: record(app) }));
    let revision = 0;
    const main = new RemoteSession({
      machine: MINI, app, link, emit: (_machine, name, payload) => remote.post(name, payload), revision: () => ++revision,
      timing: { recordRetryMs: [], idleRetryMs: [1000, 30000], idleProbeMaxMs: 60000, batchMax: 2 }, log() {},
    });
    let handle: StreamHandle | undefined;
    let sub: FakeSub | undefined;
    // A channel carries its old cursor and build; a take-back makes a new subscription, carrying neither.
    const connect = (again = false) => {
      const next = link.open()[0]!;
      if (sub === next && !again) return false;
      if (handle) plane.closeStream(handle);
      sub = next;
      handle = plane.openStream({ app, view: 'full', from: 'start', light: true, first: true, cursor: next.at, build: remote.build }, {
        ended: false, backlog: 0, paused() {}, resumed() {}, end(reason) { throw new Error(reason); },
        subbed: (mode, at) => next.sink.subbed(mode, at),
        snap: (at, state) => next.sink.snapshot(at, state),
        opening: (at, state, opening) => {
          next.at = at;
          next.sink.snapshot(at, { ...state, opening });
        },
        ev: (at, event) => deliver(next, at, event),
        ready: (at, missing) => next.sink.ready?.(at, missing),
      });
      return true;
    };
    const write = (count: number, rewind = false, light = false) => {
      for (let i = 0; i < count; ++i) {
        const seq = session.rows.length + 1;
        const base = { sessionId: 'eng-1', at: at(seq), seq, agentId: null, parentToolUseId: null };
        const events = [0, 1].map((n) => ({
          ...base, id: `${app}:${launchId}:${seq}:${n}`,
          ...(rewind && i === count - 1 && n === 1 ? { kind: 'boundary.rewind', targetMessageUuid: 'm-1', precedingAssistantUuid: null, prefillText: null }
            : { kind: 'notice.posted', level: 'info', key: 'k'.repeat(1500), text: `${host.build}.${seq}.${n}` + (light && i === 0 && n === 0 ? 'x'.repeat(150_000) : '') }),
        } as unknown as SessionEvent));
        host.write(app, events, [1]);
      }
    };
    write(seed === 4 ? 5 : 105);
    host.hosts.onRaw('engine-host', ({ name, payload }) => {
      plane.liveEvent(name, payload);
      front.liveEvent(name, payload);
    });
    const both = async () => {
      expect(await main.open()).toBe(true);
      expect(await client.open(app, true)).toBe(true);
    };
    const settle = async () => {
      await turn();
      while (connect()) await turn();
      if (local.again) expect(await client.open(app, true)).toBe(true);
      if (remote.again) expect(await main.open()).toBe(true);
    };
    try {
      await client.follow({ live: true, sessions: [] });
      main.start();
      connect();
      await both();
      remote.check(host, 'main opening');
      local.check(host, 'front opening');
      expect(remote.from.seq > 1).toBe(seed !== 4);
      expect(local.from.seq > 1).toBe(seed !== 4);
      for (const move of order(seed)) {
        if (move === 'batch') write(3);
        else if (move === 'page') {
          for (const reader of [local, remote]) {
            const page = host.answer('session.earlier', { appSessionId: app, launchId, build: reader.build, before: reader.from, maxBytes: 48 * 1024 });
            if (!page.ok) throw new Error('no page');
            const { events, from } = (page.value as { page: { events: SessionEvent[]; from: { seq: number; idx: number } } }).page;
            reader.events.unshift(...events.filter((e) => e.seq! >= from.seq));
            if (events.length > 0) reader.from = from;
          }
        } else if (move === 'second') {
          remote.next = new Reader();
          local.next = new Reader();
          await both();
          remote.next.check(host, 'main, second');
          local.next.check(host, 'front, second');
          remote.next = local.next = null;
        } else {
          host.drop();
          if (move === 'changed' || move === 'older') {
            host.build += '-new';
            host.firsts = move !== 'older';
            // An adopted row can have different content at the very same id.
            session.rows = session.rows.map((row) => row.map((e) => e.kind === 'notice.posted' ? { ...e, text: `${host.build}.${e.id}` } : e));
          }
          write(move === 'long' ? 130 : move === 'packed' || move === 'rewind' ? 12 : 1, move === 'rewind', move === 'packed');
          host.reconnect();
          front.relinked();
          if (['short', 'packed', 'long', 'rewind'].includes(move)) connect(true);
          else plane.relinked();
        }
        await settle();
        remote.check(host, `main after ${move}`);
        local.check(host, `front after ${move}`);
        if (move === 'packed') {
          expect(remote.packed).toBeGreaterThan(0);
          expect(local.packed).toBeGreaterThan(0);
        }
        if (move === 'older') {
          host.firsts = true;
          host.build += '-back';
          plane.relinked();
          front.relinked();
          await settle();
          remote.check(host, 'main after upgrade');
          local.check(host, 'front after upgrade');
        }
      }
      // A host too old even for a light answer must not replay the old cursor into the sparse window.
      host.firsts = host.light = false;
      front.relinked();
      await turn();
      expect(local.again).toBe(true);
      expect(await client.open(app, true)).toBe(false);
    } finally {
      front.stop();
      plane.stop();
      main.stop('closed');
    }
  });
});
