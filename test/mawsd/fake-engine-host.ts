// A fake engine host behind `mawsd`'s host supervisor, as the services front reaches it (P5 O3-D M4): its journal rows as
// the real one keeps them (one row yields several events under one `seq`, each event's id
// `<appSessionId>:<launchId>:<seq>:<i>`; `session.events` answers whole rows after `afterSeq`, from the ring, or the
// journal for a range the ring dropped, or, the journal lost, the ring alone marked `historyUnavailable`), its statuses
// with `lastEventSeq`, and the link: live events reach `onRaw` only while it is up, and each reconnect is a streaming.
// test/endpoint/sub-harness.ts's fake is the endpoint's twin of this one.
import type { SessionEvent } from '@shared/graph/events';
import type { HostSupervisor } from '@shared/host/host-supervisor';
import type { HostResponse } from '@shared/ipc/host-protocol';
import { contentOf, openingOf, recentOf } from '../support/launch-window'; // RW5

export type HostSession = {
  appSessionId: string;
  launchId: string;
  rows: SessionEvent[][];
  /** The ring's oldest kept event is after this one (null: it holds every row). */
  evicted: { seq: number; idx: number } | null;
  /** The journal can be read back. */
  journal: boolean;
  process: 'ready' | 'exited';
  queue: Record<string, unknown>;
  items: unknown[];
  catalog: Record<string, unknown>;
  /** More of the status than the stream needs (a turn, for a mid-turn count). */
  over: Record<string, unknown>;
};

type Raw = (message: { name: string; payload: unknown }) => void;

/** The reads a session's stream makes, which a successor answers once its adoption settled (P5 O16 M4). */
const STREAM_READS: ReadonlySet<string> = new Set(['session.status', 'session.events', 'session.opening', 'session.queue.list', 'session.pendingItems', 'session.catalog', 'session.pendingRequest']);

export class FakeEngineHost {
  readonly sessions = new Map<string, HostSession>();
  /** RW5: whether it is a build that opens a launch light. */
  light = true;
  readonly calls: Array<{ name: string; input: unknown }> = [];
  parkedNow = false;
  #linked = true;
  #launches = 0;
  readonly #raw = new Set<Raw>();
  readonly #streaming = new Set<() => void>();
  readonly #adopting = new Map<string, Promise<void>>();

  /** The supervisor's slice the front takes. */
  readonly hosts: Pick<HostSupervisor, 'forward' | 'onRaw' | 'onStreaming' | 'parked'> = {
    forward: async (_owner, request) => {
      const held = this.#adopting.get((request.input as { appSessionId?: string } | null)?.appSessionId ?? '');
      if (held !== undefined && STREAM_READS.has(request.name)) await held;
      return this.answer(request.name, request.input);
    },
    onRaw: (_owner, listener) => (this.#raw.add(listener), () => void this.#raw.delete(listener)),
    onStreaming: (_owner, listener) => (this.#streaming.add(listener), () => void this.#streaming.delete(listener)),
    parked: () => this.parkedNow,
  };

  add(appSessionId: string, over: Record<string, unknown> = {}): HostSession {
    const session: HostSession = {
      appSessionId,
      launchId: `launch-${++this.#launches}`,
      rows: [],
      evicted: null,
      journal: true,
      process: 'ready',
      queue: { entries: [], paused: false, pauseReason: null },
      items: [],
      catalog: { commands: [], agents: [], skills: [], terminalSlashCommands: [], revision: 1 },
      over,
    };
    this.sessions.set(appSessionId, session);
    this.emit('session.status', { appSessionId, status: this.status(session) });
    return session;
  }

  session(appSessionId: string): HostSession {
    const s = this.sessions.get(appSessionId);
    if (s === undefined) throw new Error(`no host session ${appSessionId}`);
    return s;
  }

  /** A new launch of the session: a new launchId, its journal from row 1, its first status published. */
  relaunch(appSessionId: string): HostSession {
    const s = this.session(appSessionId);
    s.launchId = `launch-${++this.#launches}`;
    s.rows = [];
    s.evicted = null;
    s.journal = true;
    this.emit('session.status', { appSessionId, status: this.status(s) });
    return s;
  }

  /**
   * The session held for adoption, as a successor engine host holds it from its start (P5 O16 M4; the engine host's
   * ProcessTable.adoptionSettled): unknown to every other command, and its stream's reads answered once the adoption
   * reserves its row (`adopted`: the same launch, its status published) or gives up (`failed`: `unknown session`).
   */
  adopting(appSessionId: string): { adopted(): void; failed(): void } {
    const s = this.session(appSessionId);
    this.sessions.delete(appSessionId);
    let settle: () => void = () => {};
    this.#adopting.set(appSessionId, new Promise<void>((resolve) => (settle = resolve)));
    const end = () => {
      this.#adopting.delete(appSessionId);
      settle();
    };
    return {
      adopted: () => {
        this.sessions.set(appSessionId, s);
        end();
        this.emit('session.status', { appSessionId, status: this.status(s) });
      },
      failed: end,
    };
  }

  /** Writes one journal row of `count` events and returns them; emitted live now unless `live: false`, cut into batches at `cut`. */
  row(appSessionId: string, count = 1, options: { live?: boolean; cut?: number[] } = {}): SessionEvent[] {
    const s = this.session(appSessionId);
    const seq = s.rows.length + 1;
    const events = Array.from({ length: count }, (_, i) => this.event(s, seq, i));
    s.rows.push(events);
    if (options.live !== false) {
      let from = 0;
      for (const at of [...(options.cut ?? []), events.length]) {
        if (at > from) this.emit('session.eventBatch', { appSessionId, events: events.slice(from, at) });
        from = at;
      }
    }
    return events;
  }

  /** RW5: one row of a made-up launch, as it stands, emitted live and cut into batches at `cut`. */
  write(appSessionId: string, events: SessionEvent[], cut: number[] = []): void {
    this.session(appSessionId).rows.push(events);
    let from = 0;
    for (const at of [...cut, events.length]) {
      if (at > from) this.emit('session.eventBatch', { appSessionId, events: events.slice(from, at) });
      from = at;
    }
  }

  /** An event to the front, as the supervisor's onRaw hands it: only while the link is up. */
  emit(name: string, payload: unknown): void {
    if (!this.#linked) return;
    for (const listener of [...this.#raw]) listener({ name, payload });
  }

  /** The link drops (both processes alive): what the host writes meanwhile reaches no one. */
  drop(): void {
    this.#linked = false;
  }

  /** The link is back and streams. */
  reconnect(): void {
    this.#linked = true;
    for (const listener of [...this.#streaming]) listener();
  }

  answer(name: string, input: unknown): HostResponse {
    this.calls.push({ name, input });
    const ok = (value: unknown): HostResponse => ({ t: 'res', id: 'x', ok: true, value });
    const no: HostResponse = { t: 'res', id: 'x', ok: false, error: { code: 'internal', message: `unknown session (${name})` } };
    if (name === 'engine.sessions') return ok([...this.sessions.values()].map((s) => this.status(s)));
    const { appSessionId, afterSeq, limit } = (input ?? {}) as { appSessionId?: string; afterSeq?: number | null; limit?: number | null };
    const s = appSessionId === undefined ? undefined : this.sessions.get(appSessionId);
    if (s === undefined) return no;
    if (!this.light && (name === 'session.opening' || name === 'session.content' || name === 'session.recentContent')) return { t: 'res', id: '0', ok: false, error: { code: 'unknown_command', message: name } };
    switch (name) {
      case 'session.status':
        return ok(this.status(s));
      case 'session.events':
        return ok(this.events(s, afterSeq ?? null, limit ?? null));
      case 'session.queue.list':
        return ok(s.queue);
      case 'session.pendingItems':
        return ok({ items: s.items });
      case 'session.catalog':
        return ok(s.catalog);
      case 'session.opening': // RW5
        return ok({ opening: openingOf(s.launchId, s.rows, (input as { after?: { launchId: string; seq: number; idx: number } }).after) });
      case 'session.content':
        return ok({ page: (input as { launchId: string }).launchId === s.launchId ? contentOf(s.rows, input as { after: number | null; through: number; maxBytes: number }) : null });
      case 'session.recentContent':
        return ok({ recent: recentOf(s.launchId, s.rows, (input as { maxBytes: number }).maxBytes) });
      default:
        return { t: 'res', id: 'x', ok: false, error: { code: 'unknown_command', message: name } };
    }
  }

  status(s: HostSession): Record<string, unknown> {
    return { appSessionId: s.appSessionId, launchId: s.launchId, engineSessionId: `eng-${s.appSessionId}`, process: s.process, lastEventSeq: s.rows.length, ...s.over };
  }

  events(s: HostSession, afterSeq: number | null, limit: number | null): { events: SessionEvent[]; lastSeq: number; complete: boolean; historyUnavailable?: true } {
    const all = s.rows.flat();
    const ev = s.evicted;
    const inRing = (e: SessionEvent) => ev === null || e.seq! > ev.seq || (e.seq === ev.seq && Number(e.id.split(':').at(-1)) > ev.idx);
    let source = all.filter(inRing);
    let complete = true;
    let lost = false;
    if (ev !== null && (afterSeq === null || afterSeq < ev.seq)) {
      if (s.journal) source = all;
      else {
        complete = false;
        lost = true;
      }
    }
    let events = source.filter((e) => afterSeq === null || e.seq! > afterSeq);
    if (limit !== null && events.length > limit) {
      let end = limit;
      while (end < events.length && events[end].seq === events[end - 1].seq) end += 1;
      if (end < events.length) {
        events = events.slice(0, end);
        complete = false;
      }
    }
    return { events, lastSeq: events.at(-1)?.seq ?? afterSeq ?? 0, complete, ...(lost ? { historyUnavailable: true as const } : {}) };
  }

  event(s: HostSession, seq: number, i: number): SessionEvent {
    return { id: `${s.appSessionId}:${s.launchId}:${seq}:${i}`, sessionId: `eng-${s.appSessionId}`, at: new Date().toISOString(), seq, agentId: null, parentToolUseId: null, kind: 'note', text: `row ${seq} event ${i}` } as unknown as SessionEvent;
  }
}
