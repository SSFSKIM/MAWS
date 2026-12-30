// The harness of M8's suites (O10 M8; RL3): a started, enrolled endpoint whose channels a test device opens over the
// direct listener at loopback, a fake engine host behind its `dispatch`, `onEvent` and `onAttachment` (lane B), the real
// RL10 socket with a fake sminos on it (lane A), and lane B's records in the suite's hands. The engine host keeps
// journal rows as the real one does: one row yields several events under one `seq`, each event's id is
// `<appSessionId>:<launchId>:<seq>:<i>`, `session.events` answers whole rows after `afterSeq`, and its live events reach
// the endpoint only while an app is attached (O2's seam until O3) and its link to mawsd is up (`onUpstream`).
//
// P5 O7 M2: a fake spine beside the engine host (`FakeSpine`), answering `dispatch('machine', …)`'s `session.get` from the
// records a suite injects and running `session.acquire` under the services' own ledger (`machine.op`, `machine.opQuery`),
// so a session the engine host holds no row for (released, or the host parked) is placed by its record as on a machine.
// Every dispatch is recorded with the `ClientRef` it carried.
//
// P5 O7 M4: the fake spine serves any handler a suite registers (`handle`, or the real services' handlers through
// `bus`), for a call and for `machine.op`'s claimed run alike, and the machine's own events (`emitMachine`: git's, the
// files service's, scm's, `session.changed`) reach the endpoint as `mawsd`'s front sends them, whatever an app does.
//
// P5 O8 M6a: a `machine` dispatch's reader (the endpoint names one for a channel's call or act: the owners' or the
// caller's own) reaches a handler in its context, as `mawsd`'s front writes it (HandlerContext.reader), a claimed run's
// too, and is recorded with the dispatch; a registered `session.get` or `session.list` (the real index's, through `bus`)
// answers in place of the injected records.
//
// P5 O12 M11: `session.list` answers every record the suite injected, by `appId` as the index lists them (the handed-off
// mark's pruning reads it).
//
// P5 O7 M5a: the engine host keeps an artifact store as the real one answers it (`artifact`, `link`): `library.entry`
// answers an artifact with its links (null with none for one it doesn't hold), `artifacts.get` its row, and
// `artifacts.update` runs under the real ledger's `host.artifactOp` (`artifactRuns`); `emitHost` is an engine host event as
// `mawsd`'s permanent link forwards it, app or none. A device may list capabilities
// (`openRemote`'s `capabilities`: `rl2.bytes`).
//
// The org: A, an admin who owns the machine (device a1); B, a member (b1); C, a member with a phone (c1, web-cards).
import * as fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { base64urlEncode, generateSigningKey, keyId, memoryOrgView, NO_CERTIFICATES, type Action, type ByteDuplex, type Channel, type ChannelMessage, type OrgState, type SignedOrgState, type SigningKey } from 'org-protocol';
import { SoftwareAuthenticator } from '../../apps/org-protocol/test-support/authenticator.ts';
import { TestDevice as Device } from '../../apps/org-protocol/test-support/test-device.ts';
import type { SessionEvent } from '@shared/graph/events';
import type { ClientRef, HandlerContext, HandlerOp, Reader } from '@shared/ipc/client';
import type { HostResponse } from '@shared/ipc/host-protocol';
import { OpLedger } from '@shared/host/op-ledger';
import { thrownError } from '@shared/host/runtime';
import type { CommandInput } from '@shared/ipc/schema';
import { validateCommandInput } from '@shared/ipc/validate';
import type { Home } from '@shared/machine/home-folders';
import { opCommands } from '../../src/engine-host/ops';
import { machineOps } from '../../src/services/machine-ops';
import { createEndpoint, type Endpoint } from '../../src/endpoint';
import type { EndpointOptions } from '../../src/endpoint/endpoint';
import type { Offers } from '../../src/endpoint/offers';
import { waitingCount } from '../../src/endpoint/lane-b-pending';
import { EndpointOrg } from '../../src/endpoint/org-sync';
import type { RecordSource, SessionRecord, SessionTarget } from '../../src/endpoint/sources';
import { EndpointState } from '../../src/endpoint/state/store';
import { dialDirect } from './carriers';
import { fakeServices, type FakeServices } from './fake-services';
import type { FakePtyHost } from './fake-pty-host';
import { genesis, iso, memberId, newDevice, successor, type TestDevice } from './org-fixtures';
import { FakeSminos, type Frame } from './rl10/fake-sminos';
import { contentOf, openingOf, recentOf } from '../support/launch-window'; // RW5

export const ORG = 'org-m8';
export const PROJECT = 'proj-m8';
export const CHECKOUT = '/work/m8';
const TAILNET = '100.101.102.108';
export const HUB = 'http://127.0.0.1:9';
const RP_ID = 'hub.example';
export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function until<T>(check: () => T | null | false | undefined, what: string, ms = 3000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = check();
    if (value !== null && value !== false && value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`no ${what} within ${ms} ms`);
    await sleep(5);
  }
}

// ---- The org ----------------------------------------------------------------------------------------------------------

export type Org = { A: string; B: string; C: string; a1: TestDevice; b1: TestDevice; c1: TestDevice; passkey: SoftwareAuthenticator; recovery: SigningKey };

export async function makeOrg(): Promise<Org> {
  // A web-cards device holds no step-up key (RL §5.10); its passkey signs its answers.
  const phone = await newDevice('c1', 'web-cards');
  const passkey = new SoftwareAuthenticator(await generateSigningKey(), base64urlEncode(crypto.getRandomValues(new Uint8Array(16))), RP_ID);
  const c1 = { ...phone, device: { ...phone.device, passkey: passkey.passkey } };
  delete c1.device.stepUpPub;
  return { A: memberId(), B: memberId(), C: memberId(), a1: await newDevice('a1'), b1: await newDevice('b1'), c1, passkey, recovery: await generateSigningKey() };
}

// ---- The engine host, as mawsd's dispatch and events give it ---------------------------------------------------------

export type HostSession = {
  appSessionId: string;
  launchId: string;
  engineSessionId: string | null;
  /** The launch's journal rows, row `seq` at index `seq - 1`, each its events in emission order. */
  rows: SessionEvent[][];
  /**
   * The engine host's ring, as `SessionStream` keeps it: it dropped every event up to and including `evicted` (null:
   * none), cutting rows anywhere, so a read from before it is answered from the journal, or, when the journal can't be
   * read back (`journal` false), from the ring alone, `complete: false`.
   */
  evicted: { seq: number; idx: number } | null;
  journal: boolean;
  items: Array<Record<string, unknown>>;
  requests: Map<string, SessionEvent>;
  queue: Record<string, unknown>;
  catalog: Record<string, unknown>;
  /** P5 O7 M8: the status's `taskListId` (its list, as the engine names it), told only where a suite sets it. */
  taskListId?: string | null;
  /** RW1 (turn-bound Stop): the open turn's id (null: none), which the ledger's status names; absent: not said. */
  turnId?: string | null;
};

const ok = (value: unknown): HostResponse => ({ t: 'res', id: '0', ok: true, value });
const no = (code: 'unknown_command' | 'internal' | 'host_unavailable'): HostResponse => ({ t: 'res', id: '0', ok: false, error: { code, message: code } });

export class FakeEngineHost {
  readonly sessions = new Map<string, HostSession>();
  /** RW5: whether it is a build that opens a launch light. */
  light = true;
  attached = false;
  /** Every dispatched command's name, in order, with its owner and the client it carried (P5 O7 M2: the channel's), and the reader it named (P5 O8 M6a). */
  readonly calls: Array<{ owner: string; name: string; input: unknown; client?: ClientRef; reader?: Reader }> = [];
  /**
   * The machine's services (P5 O7 M2), asked first for every `machine` command; one it doesn't serve falls to `answer`.
   * Every fake host has one, its index empty until a test records a session (the engine host then places each), since a
   * spine that can't answer `session.get` refuses lane B placement `unavailable`.
   */
  spine: FakeSpine | null = new FakeSpine(this);
  /** Answers held before they go (a read a test races): resolved by `release`. */
  readonly #held = new Map<string, Array<() => void>>();
  readonly #holding = new Set<string>();
  /** Commands answered `host_unavailable` (the engine host away, a read timed out) until `heal`. */
  readonly #failing = new Set<string>();
  readonly #events = new Set<(owner: 'engine-host' | 'pty-host' | 'machine', message: { name: string; payload: unknown }) => void>();
  readonly #attachments = new Set<(attached: boolean) => void>();
  readonly #upstreams = new Set<(link: { connected: boolean; generation: number }) => void>();
  #linked = true;
  #generation = 1;
  #launches = 0;
  #ops: ReturnType<typeof opCommands> | null = null;
  /** Each answer the engine host delivered: `<appSessionId> <requestId>`. */
  readonly answered: string[] = [];
  /** Each `session.send` the engine host ran under its op ledger, in order (P5 O7 M1): what a run-once proof reads. */
  readonly runs: Array<{ appSessionId: string; content: unknown; launchId: string }> = [];
  /** `host.op` handlers a suite serves beside `session.send` and `session.answer` (P5 O7 M2b: an interrupt), by name. */
  readonly handlers = new Map<string, (input: unknown) => unknown>();
  /** P5 O7 M5a: the artifact store, by id: each artifact's row and its links to sessions. */
  readonly artifacts = new Map<string, { row: Record<string, unknown>; links: Array<{ artifactId: string; appSessionId: string; role: 'created' | 'edited' | 'viewed' | 'commented'; lastAt: number }> }>();
  /** Each artifact write the ledger ran (`host.artifactOp`), in order, with the input its handler received. */
  readonly artifactRuns: Array<{ name: string; input: unknown }> = [];
  /** P5 O7 M5a: engine-host reads a suite answers (an artifact's `versionState`, its bytes), by name. */
  readonly reads = new Map<string, (input: unknown) => unknown>();

  /** Wires the fake into `services`' dispatch, onEvent, onAttachment and onUpstream, its op ledger in the machine's state directory. */
  serve(services: FakeServices): void {
    this.#ops = opCommands({
      ledger: OpLedger.open(services.machine.stateDir, 'host-ops.jsonl'),
      handler: (name) =>
        name === 'session.answer'
          ? (input) => Promise.resolve(this.#answer(input as { appSessionId: string; requestId: string }))
          : name === 'session.send'
            ? (input) => Promise.resolve(this.#send(input as { appSessionId: string; content: unknown }))
            : this.handlers.has(name)
              ? (input) => Promise.resolve(this.#artifactRun(name, input, () => this.handlers.get(name)!(input)))
              : name === 'artifacts.update'
                ? (input) => Promise.resolve(this.#artifactRun(name, input, () => this.#update(input as { artifactId: string } & Record<string, unknown>)))
                : undefined,
      status: (id) => {
        const s = this.sessions.get(id);
        return s === undefined || s.engineSessionId === null ? null : { launchId: s.launchId, engineSessionId: s.engineSessionId, ...(s.turnId === undefined ? {} : { turnId: s.turnId }) };
      },
      pending: (id, requestId) => this.#pending(this.sessions.get(id), requestId),
      // RL2's request-bound answer: the fake's listed request event is its broker item's own, and held
      bound: (id, requestId, eventId) => this.#pending(this.sessions.get(id), requestId)?.id === eventId,
    });
    services.dispatch = (owner, name, input, client, reader) => this.dispatch(owner, name, input, client, reader);
    services.onEvent = (listener) => {
      this.#events.add(listener);
      return () => this.#events.delete(listener);
    };
    services.onAttachment = (listener) => {
      this.#attachments.add(listener);
      return () => this.#attachments.delete(listener);
    };
    services.onUpstream = (listener) => {
      this.#upstreams.add(listener);
      return () => this.#upstreams.delete(listener);
    };
  }

  add(appSessionId: string, engineSessionId: string | null = `eng-${appSessionId}`): HostSession {
    const session: HostSession = {
      appSessionId,
      launchId: `launch-${++this.#launches}`,
      engineSessionId,
      rows: [],
      evicted: null,
      journal: true,
      items: [],
      requests: new Map(),
      queue: { entries: [], paused: false, pauseReason: null },
      catalog: { commands: [], agents: [], skills: [], terminalSlashCommands: [], revision: 1 },
    };
    this.sessions.set(appSessionId, session);
    return session;
  }

  /** A new launch of the session: a new launchId, its journal from row 1. */
  relaunch(appSessionId: string): HostSession {
    const s = this.session(appSessionId);
    s.launchId = `launch-${++this.#launches}`;
    s.rows = [];
    s.evicted = null;
    s.journal = true;
    this.emit('session.status', { appSessionId, status: this.status(s) });
    return s;
  }

  session(appSessionId: string): HostSession {
    const s = this.sessions.get(appSessionId);
    if (s === undefined) throw new Error(`no host session ${appSessionId}`);
    return s;
  }

  /** Writes one journal row of `count` events and returns them; `live` emits them now, cut into batches at `cut`. */
  row(appSessionId: string, count = 1, options: { live?: boolean; cut?: number[] } = {}): SessionEvent[] {
    const s = this.session(appSessionId);
    const seq = s.rows.length + 1;
    const events = Array.from({ length: count }, (_, i) => this.event(s, seq, i, { kind: 'note', text: `row ${seq} event ${i}` }));
    s.rows.push(events);
    if (options.live !== false) this.batches(appSessionId, events, options.cut);
    return events;
  }

  /** RW5: one row of a made-up launch, as it stands, emitted live and cut into batches at `cut`. */
  write(appSessionId: string, events: SessionEvent[], cut: number[] = []): void {
    this.session(appSessionId).rows.push(events);
    this.batches(appSessionId, events, cut);
  }

  /** A request row: the `*.requested` event, its broker item listed, both published. */
  request(appSessionId: string, kind: 'question' | 'permission', requestId: string): SessionEvent {
    const s = this.session(appSessionId);
    const seq = s.rows.length + 1;
    const fields =
      kind === 'question'
        ? { kind: 'question.requested', requestId, toolUseId: `tu-${requestId}`, questions: [{ question: 'Which way?', options: [{ label: 'left' }, { label: 'right' }] }] }
        : { kind: 'permission.requested', requestId, toolUseId: `tu-${requestId}`, toolName: 'Bash', input: { command: 'git log --oneline' } };
    const event = this.event(s, seq, 0, fields);
    s.rows.push([event]);
    s.requests.set(requestId, event);
    this.batches(appSessionId, [event]);
    this.setItems(appSessionId, [...s.items, item(s, requestId, kind)]);
    return event;
  }

  /** The broker's items replaced, and published (while an app is attached). */
  setItems(appSessionId: string, items: Array<Record<string, unknown>>): void {
    const s = this.session(appSessionId);
    s.items = items;
    this.emit('session.brokerItems', { appSessionId, items });
  }

  setQueue(appSessionId: string, queue: Record<string, unknown>): void {
    const s = this.session(appSessionId);
    s.queue = queue;
    this.emit('session.queue', { appSessionId, ...queue });
  }

  /** Live batches of `events`, cut before each index in `cut`. */
  batches(appSessionId: string, events: SessionEvent[], cut: number[] = []): void {
    let from = 0;
    for (const at of [...cut, events.length]) {
      if (at > from) this.emit('session.eventBatch', { appSessionId, events: events.slice(from, at) });
      from = at;
    }
  }

  /** An event to the endpoint, as mawsd forwards it: only while an app is attached (until O3) and the link is up. */
  emit(name: string, payload: unknown): void {
    if (!this.attached || !this.#linked) return;
    for (const listener of this.#events) listener('engine-host', { name, payload });
  }

  /** A machine event (owner `machine`, P5 O7 M4), as `mawsd`'s front sends the spine's: always, app or none. */
  emitMachine(name: string, payload: unknown): void {
    for (const listener of this.#events) listener('machine', { name, payload });
  }

  attach(attached: boolean): void {
    this.attached = attached;
    for (const listener of this.#attachments) listener(attached);
  }

  /** mawsd's link to the engine host ended (a recycle, a crash, a restart), or a fresh one was welcomed (the next generation). */
  upstream(connected: boolean): void {
    this.#linked = connected;
    if (connected) this.#generation += 1;
    for (const listener of this.#upstreams) listener({ connected, generation: this.#generation });
  }

  /** Answers `name` `host_unavailable` until `heal(name)`. */
  fail(name: string): void {
    this.#failing.add(name);
  }

  heal(name: string): void {
    this.#failing.delete(name);
  }

  /** Holds every answer to `name` until `release(name)`. */
  hold(name: string): void {
    this.#holding.add(name);
  }

  release(name: string): void {
    this.#holding.delete(name);
    for (const go of this.#held.get(name) ?? []) go();
    this.#held.delete(name);
  }

  /** The answer is made when the command arrives; one held (`hold`) reaches the endpoint only at its `release`. */
  async dispatch(owner: string, name: string, input: unknown, client?: ClientRef, reader?: Reader): Promise<HostResponse> {
    this.calls.push({ owner, name, input, ...(client === undefined ? {} : { client }), ...(reader === undefined ? {} : { reader }) });
    if (owner === 'machine' && this.spine !== null && !this.#failing.has(name)) {
      const served = await this.spine.dispatch(name, input, client, reader);
      if (served !== null) return served;
    }
    if (owner === 'engine-host' && name === 'host.op' && this.#ops !== null) {
      // The runtime checks every input against the registry before a handler sees it.
      const checked = validateCommandInput(name, input);
      return checked.ok ? ok(await this.#ops.op(checked.value as CommandInput<'host.op'>, { client: {} } as HandlerContext)) : no('internal');
    }
    if (owner === 'engine-host' && name === 'host.artifactOp' && this.#ops !== null) {
      const checked = validateCommandInput(name, input);
      return checked.ok ? ok(await this.#ops.artifactOp(checked.value as CommandInput<'host.artifactOp'>, { client: {} } as HandlerContext)) : no('internal');
    }
    if (owner === 'engine-host' && name === 'host.opQuery' && this.#ops !== null) {
      if (this.#failing.has(name)) return no('host_unavailable');
      const checked = validateCommandInput(name, input);
      return checked.ok ? ok(this.#ops.opQuery(checked.value as CommandInput<'host.opQuery'>)) : no('internal');
    }
    const answer = this.#failing.has(name) ? no('host_unavailable') : this.answer(owner, name, input);
    if (this.#holding.has(name)) await new Promise<void>((resolve) => this.#held.set(name, [...(this.#held.get(name) ?? []), resolve]));
    return answer;
  }

  answer(owner: string, name: string, input: unknown): HostResponse {
    if (owner !== 'engine-host') return no('unknown_command');
    // P5 O7 M5a: the artifact store's reads, keyed by the artifact.
    const artifactId = (input as { artifactId?: unknown } | null | undefined)?.artifactId;
    if (name === 'library.entry' && typeof artifactId === 'string') {
      const held = this.artifacts.get(artifactId);
      return ok(held === undefined ? { artifact: null, links: [] } : { artifact: held.row, links: held.links });
    }
    if (name === 'artifacts.get' && typeof artifactId === 'string' && !this.reads.has(name)) return ok({ artifact: this.artifacts.get(artifactId)?.row ?? null }); // UX wave U10b: a suite's own answer wins (a deleted artifact's)
    const read = this.reads.get(name);
    if (read !== undefined) return ok(read(input));
    const { appSessionId, afterSeq, limit, requestId } = (input ?? {}) as { appSessionId?: string; afterSeq?: number | null; limit?: number | null; requestId?: string };
    const s = appSessionId === undefined ? undefined : this.sessions.get(appSessionId);
    if (name === 'engine.sessions') return ok([...this.sessions.values()].map((x) => this.status(x)));
    if (name === 'engine.prestarts') return ok({ hidden: [] }); // ticket 851: no prestart held hidden, unless a suite says (`reads`)
    if (name === 'engine.pendingItems') return ok({ sessions: [...this.sessions.values()].flatMap((x) => (waitingCount(x.items) > 0 ? [{ appSessionId: x.appSessionId, waiting: waitingCount(x.items) }] : [])) });
    // As the real one refuses a session it runs none of (engine-host/ipc.ts' `unknownSession`).
    if (s === undefined) return appSessionId === undefined ? no('internal') : { t: 'res', id: '0', ok: false, error: { code: 'internal', message: `unknown session ${appSessionId}` } };
    if (!this.light && (name === 'session.opening' || name === 'session.content' || name === 'session.recentContent')) return { t: 'res', id: '0', ok: false, error: { code: 'unknown_command', message: name } };
    switch (name) {
      case 'session.status':
        return ok(this.status(s));
      case 'session.events':
        return ok(this.events(s, afterSeq ?? null, limit ?? null));
      case 'session.pendingItems':
        return ok({ items: s.items });
      case 'session.pendingRequest':
        return ok({ event: this.#pending(s, requestId!) });
      case 'session.queue.list':
        return ok(s.queue);
      case 'session.catalog':
        return ok(s.catalog);
      case 'session.opening': // RW5
        return ok({ opening: openingOf(s.launchId, s.rows, (input as { after?: { launchId: string; seq: number; idx: number } }).after) });
      case 'session.content':
        return ok({ page: (input as { launchId: string }).launchId === s.launchId ? contentOf(s.rows, input as { after: number | null; through: number; maxBytes: number }) : null });
      case 'session.recentContent':
        return ok({ recent: recentOf(s.launchId, s.rows, (input as { maxBytes: number }).maxBytes) });
      default:
        return no('unknown_command');
    }
  }

  /** P5 O7 M5a: an artifact in the store, linked to `sessions` (created by the first), its row as `artifacts.get` answers it. */
  artifact(artifactId: string, sessions: string[] = [], fields: Record<string, unknown> = {}): Record<string, unknown> {
    const at = Date.now();
    const row = { id: artifactId, kind: 'document', title: `artifact ${artifactId.slice(0, 8)}`, createdBy: { kind: 'human' }, createdAt: at, updatedAt: at, lastViewedAt: null, pinned: false, agentEditsAsSuggestions: false, revision: 1, ...fields };
    this.artifacts.set(artifactId, { row, links: sessions.map((appSessionId, i) => ({ artifactId, appSessionId, role: i === 0 ? 'created' : 'edited', lastAt: at })) });
    return row;
  }

  /** The artifact linked to one more session, and the store's `artifacts.changed {change: 'linked'}` published. */
  link(artifactId: string, appSessionId: string): void {
    const held = this.artifacts.get(artifactId);
    if (held === undefined) throw new Error(`no artifact ${artifactId}`);
    held.links.push({ artifactId, appSessionId, role: 'edited', lastAt: Date.now() });
    this.emitHost('artifacts.changed', { artifactId, kind: held.row.kind, revision: held.row.revision, change: 'linked' });
  }

  /** The artifact's links cut to `sessions` (a link the store forgot), its relink published as `link` does. */
  unlink(artifactId: string, keep: string[]): void {
    const held = this.artifacts.get(artifactId);
    if (held === undefined) throw new Error(`no artifact ${artifactId}`);
    held.links = held.links.filter((link) => keep.includes(link.appSessionId));
    this.emitHost('artifacts.changed', { artifactId, kind: held.row.kind, revision: held.row.revision, change: 'linked' });
  }

  /** An engine host event as `mawsd`'s permanent link forwards it to the endpoint, an app attached or not (O3-D). */
  emitHost(name: string, payload: unknown): void {
    for (const listener of this.#events) listener('engine-host', { name, payload });
  }

  /** An artifact write the ledger ran: recorded with the input its handler received, then run. */
  #artifactRun(name: string, input: unknown, run: () => unknown): unknown {
    if (name.startsWith('artifacts.')) this.artifactRuns.push({ name, input });
    return run();
  }

  /** `artifacts.update`: the row's fields set, its revision moved, the store's change published. */
  #update({ artifactId, ...fields }: { artifactId: string } & Record<string, unknown>): Record<string, unknown> {
    const held = this.artifacts.get(artifactId);
    if (held === undefined) throw new Error(`no artifact ${artifactId}`);
    held.row = { ...held.row, ...fields, revision: (held.row.revision as number) + 1, updatedAt: Date.now() };
    this.emitHost('artifacts.changed', { artifactId, kind: held.row.kind, revision: held.row.revision, change: 'updated' });
    return { artifact: held.row };
  }

  /** A request still listed among the broker's items. */
  #pending(s: HostSession | undefined, requestId: string): SessionEvent | null {
    if (s === undefined || !s.items.some((i) => (i.request as { requestId: string }).requestId === requestId)) return null;
    return s.requests.get(requestId) ?? null;
  }

  /** `session.send` run (P5 O7 M1): recorded, and its message is a journal row, so a lane B event. */
  #send({ appSessionId, content }: { appSessionId: string; content: unknown }): { messageUuid: null; disposition: 'queued'; queueId: string } {
    const s = this.session(appSessionId);
    this.runs.push({ appSessionId, content, launchId: s.launchId });
    this.row(appSessionId, 1);
    return { messageUuid: null, disposition: 'queued', queueId: `q${this.runs.length}` };
  }

  /** `session.answer` delivered: the request settles, its item leaving the broker's set. */
  #answer({ appSessionId, requestId }: { appSessionId: string; requestId: string }): { outcome: 'delivered' } {
    const s = this.session(appSessionId);
    this.answered.push(`${appSessionId} ${requestId}`);
    this.setItems(appSessionId, s.items.filter((i) => (i.request as { requestId: string }).requestId !== requestId));
    return { outcome: 'delivered' };
  }

  status(s: HostSession): Record<string, unknown> {
    return { appSessionId: s.appSessionId, launchId: s.launchId, engineSessionId: s.engineSessionId, process: 'ready', ...(s.taskListId === undefined ? {} : { taskListId: s.taskListId }) };
  }

  /**
   * `session.events` as the engine host answers it: every event after `afterSeq`, whole rows at a time up to about
   * `limit`. From the ring when it holds everything after `afterSeq`; else from the journal; else, the journal lost, from
   * the ring alone with `complete: false`, which may begin inside a row.
   */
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

  event(s: HostSession, seq: number, i: number, fields: Record<string, unknown>): SessionEvent {
    return { id: `${s.appSessionId}:${s.launchId}:${seq}:${i}`, sessionId: s.engineSessionId ?? 'unknown', at: iso(Date.now()), seq, agentId: null, parentToolUseId: null, ...fields } as unknown as SessionEvent;
  }
}

/**
 * `mawsd`'s spine as the endpoint's `dispatch('machine', …)` reaches it (P5 O7 M2): `session.get` answers the record a
 * suite set for the session (null for none, so placement falls back to the engine host as before), and `session.acquire`
 * runs under the services' ledger (`machine.op`, `machine.opQuery`, `src/services/machine-ops.ts` over its own
 * `spine-ops.jsonl`), resuming the session onto the engine host from its record (a new launch) unless the host already
 * holds it. Any other name is not the spine's here (null): the engine host fake answers it.
 */
export class FakeSpine {
  /** The index's records by appSessionId: what `session.get` answers. */
  readonly records = new Map<string, Record<string, unknown>>();
  /** Each `session.acquire` the ledger ran, in order. */
  readonly acquired: string[] = [];
  /** The spine's handlers a suite registered (P5 O7 M4), by name: answered for a call and for a claimed `machine.op` run. */
  readonly handlers = new Map<string, (input: unknown, context: HandlerContext) => unknown>();
  /** Each `machine.op` run of a registered handler, with the claim it ran under (`HandlerContext.op`). */
  readonly claimed: Array<{ name: string; input: unknown; op?: HandlerOp }> = [];
  #ops: ReturnType<typeof machineOps> | null = null;

  constructor(private readonly host: FakeEngineHost) {}

  /** The services' ledger in the machine's state directory. */
  serve(services: FakeServices): void {
    // RW10 G2: the wake of `session.send.waking`, which no ledger claims; a suite's own answer stands
    services.wakePressed ??= async (id) => (this.#acquire({ appSessionId: id }), null);
    this.#ops = machineOps({
      ledger: OpLedger.open(services.machine.stateDir, 'spine-ops.jsonl'),
      invoke: async (name, input, context) => {
        if (name === 'session.acquire') return { ok: true, value: this.#acquire(input as { appSessionId: string }) } as never;
        const handler = this.handlers.get(name);
        if (handler === undefined) return { ok: false, error: { code: 'unknown_command', message: name } } as never;
        this.claimed.push({ name, input, ...(context.op === undefined ? {} : { op: context.op }) });
        try {
          return { ok: true, value: await handler(input, context) } as never;
        } catch (error) {
          return { ok: false, error: thrownError(error) } as never; // a typed refusal (its issues) as the bus answers it
        }
      },
    });
  }

  /** Answers `name` with `handler` (the spine's own, or a suite's stand-in). */
  handle(name: string, handler: (input: unknown, context: HandlerContext) => unknown): void {
    this.handlers.set(name, handler);
  }

  /** A bus the real services' `register…Handlers` register into (`handle`). */
  get bus(): { register(name: string, handler: (input: never, context: HandlerContext) => unknown): void } {
    return { register: (name, handler) => this.handle(name, handler as (input: unknown, context: HandlerContext) => unknown) };
  }

  /** A record of the session: a released one when the engine host holds no row for it. */
  set(appSessionId: string, engineSessionId: string | null, fields: Record<string, unknown> = {}): Record<string, unknown> {
    const record = { appSessionId, engineSessionId, ...fields };
    this.records.set(appSessionId, record);
    return record;
  }

  async dispatch(name: string, input: unknown, client?: ClientRef, reader?: Reader): Promise<HostResponse | null> {
    const appSessionId = (input as { appSessionId?: unknown } | null | undefined)?.appSessionId;
    // as mawsd's front gives it (src/mawsd/front.ts): every request through the endpoint is another machine's (`remote`)
    const context = { client: client ?? {}, remote: true, ...(reader === undefined ? {} : { reader }) } as HandlerContext;
    const handler = this.handlers.get(name);
    if (name === 'session.get' && handler === undefined) return ok(typeof appSessionId === 'string' ? (this.records.get(appSessionId) ?? null) : null);
    if (name === 'session.list' && handler === undefined) return ok({ sessions: [...this.records.values()].map((record) => ({ appId: record.appSessionId, ...record })), revision: 1 });
    if (name === 'machine.op' && this.#ops !== null) {
      const checked = validateCommandInput(name, input);
      return checked.ok ? ok(await this.#ops.op(checked.value as CommandInput<'machine.op'>, context)) : no('internal');
    }
    if (name === 'machine.opQuery' && this.#ops !== null) {
      const checked = validateCommandInput(name, input);
      return checked.ok ? ok(this.#ops.opQuery(checked.value as CommandInput<'machine.opQuery'>)) : no('internal');
    }
    if (handler !== undefined) {
      try {
        return ok(await handler(input, context));
      } catch (error) {
        return { t: 'res', id: '0', ok: false, error: thrownError(error) }; // a typed refusal as the front answers it (a timeout's), any other throw `internal`
      }
    }
    return null;
  }

  /** The resume: the session on the engine host again, as a new launch under its record's engine session (or its exited row's). */
  #acquire({ appSessionId }: { appSessionId: string }): { status: 'ready'; appSessionId: string; launched: boolean; joined: boolean } {
    this.acquired.push(appSessionId);
    const row = this.host.sessions.get(appSessionId);
    // P5 O7 M2b: a row the host kept for a launch that ended (`exited`) is resumed as a new launch, as the spine does
    const launched = row === undefined || this.host.status(row).process === 'exited';
    if (row === undefined) this.host.add(appSessionId, (this.records.get(appSessionId)?.engineSessionId as string | null | undefined) ?? `eng-${appSessionId}`);
    else if (launched) this.host.relaunch(appSessionId);
    return { status: 'ready', appSessionId, launched, joined: !launched };
  }
}

export function item(s: HostSession, requestId: string, kind: 'question' | 'permission'): Record<string, unknown> {
  return {
    id: `att-${requestId}`,
    appSessionId: s.appSessionId,
    sessionId: s.engineSessionId,
    kind,
    request: { requestId, toolUseId: `tu-${requestId}`, taskId: null, agentId: null },
    summary: kind,
    createdAt: iso(Date.now()),
    state: 'pending',
    stateChangedAt: iso(Date.now()),
    expiresAt: null,
  };
}

// ---- Records the suite holds for lane B -------------------------------------------------------------------------------

export class Records implements RecordSource {
  readonly map = new Map<string, SessionRecord>();
  readonly #listeners = new Set<(target: SessionTarget) => void>();
  #laneA: RecordSource | null = null;

  /** Lane A's records, sminos's members on RL10: bound once the endpoint exists, its changes passed on. */
  bindLaneA(source: RecordSource): void {
    this.#laneA = source;
    source.onChange((target) => this.#tell(target));
  }

  record(target: SessionTarget): SessionRecord | null {
    if (target.lane === 'A') return this.#laneA?.record(target) ?? null;
    return this.map.get(target.session) ?? null;
  }

  onChange(listener: (target: SessionTarget) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  set(record: SessionRecord, appSessionId = ''): void {
    this.map.set(record.session, record);
    this.#tell({ lane: 'B', session: record.session, appSessionId });
  }

  #tell(target: SessionTarget): void {
    for (const listener of this.#listeners) listener(target);
  }
}

// ---- A started, enrolled endpoint -------------------------------------------------------------------------------------

export type Fixture = {
  /** The org's id, when not the suite's own (ORG). */
  org?: string;
  endpoint: Endpoint;
  services: FakeServices;
  host: FakeEngineHost;
  /** The machine's services beside the engine host (P5 O7 M2). */
  spine: FakeSpine;
  records: Records;
  ref: string;
  key: SigningKey;
  chain: SignedOrgState[];
  port: () => number;
  interest: Array<[string, string, string[]?]>;
  sminos?: FakeSminos;
  /** The pty host, when the suite gave one (P5 O7 M3). */
  pty?: FakePtyHost;
};

export type StartOptions = {
  services?: FakeServices;
  host?: FakeEngineHost;
  records?: Records;
  chain?: SignedOrgState[];
  key?: SigningKey;
  subscriptions?: EndpointOptions['subscriptions'];
  /** The direct listener's handshake limits (P5 O7 M1: a suite that reconnects often from loopback raises them). */
  limits?: NonNullable<EndpointOptions['direct']>['limits'];
  /** A pty host behind `dispatch('pty-host', …)`, `onFrame` and the pty host's events (P5 O7 M3). */
  pty?: FakePtyHost;
  /** P5 O7 M5c review 1: a remote acquisition's bound (`EndpointOptions.acquireWithinMs`). */
  acquireWithinMs?: number;
  /** P5 O7 M9: the home and platform the setup policy reads (a fake home: no suite reads a real protected folder). */
  setup?: Home;
  /** P5 O7 M9's review: the machine's owners in the org's chain (`org.A` alone by default). */
  owners?: string[];
  /** 2026-11-06: the machine's home as the home-root rule reads it (`EndpointOptions.authorization.home`; a fake one). */
  home?: string;
  /** 2026-11-06: the endpoint's environment beside the direct listener's switch (an e2e seam a case reads). */
  env?: Record<string, string>;
  /** P5 O8 M6a: more of the org in its chain's second state (another member, a member's second device). */
  amend?: (state: OrgState) => void;
  /** P5 O8 M6b: another offer table (`EndpointOptions.authorization.offers`: a build without the record acts). */
  offers?: Offers;
  /** Ticket 851 (M4's review, finding 8): the index the project registry reads (`EndpointOptions.projectsSource`); none, no record is signed. */
  projectsSource?: EndpointOptions['projectsSource'];
  /** The question sheet's C6.1: the index's bindings the endpoint reads (`EndpointOptions.sheetBindings`); none, never ready. */
  sheetBindings?: EndpointOptions['sheetBindings'];
  /** The hosted store's H8 (T1): the kinds' sources and switches as `mawsd`'s seams hand them over; none, no kind of the store. */
  store?: Pick<EndpointOptions, 'tasks' | 'question'>;
};

export async function startEndpoint(org: Org, started: Fixture[], options: StartOptions = {}): Promise<Fixture> {
  const host = options.host ?? new FakeEngineHost();
  const services = options.services ?? fakeServices();
  host.serve(services);
  const spine = host.spine ?? new FakeSpine(host);
  spine.serve(services);
  host.spine = spine;
  options.pty?.serve(services);
  const interest: Fixture['interest'] = [];
  services.interest = { report: (viewer, sessions) => void interest.push(['report', viewer, [...sessions]]), drop: (viewer) => void interest.push(['drop', viewer]) };
  const ref = services.machine.ref;
  const key = options.key ?? (await generateSigningKey(true));
  let chain = options.chain;
  if (chain === undefined) {
    const kid = await keyId(key.pub);
    const s1 = await genesis(ORG, org.A, org.a1, org.recovery);
    const s2 = await successor(s1, [org.a1], (s) => {
      s.members.push({ id: org.B, email: 'b@example.com', role: 'member', devices: [org.b1.device] });
      s.members.push({ id: org.C, email: 'c@example.com', role: 'member', devices: [org.c1.device] });
      s.machines.push({ name: 'mini', ref, pub: key.pub, owners: options.owners ?? [org.A] });
      s.machineNames.push({ name: 'mini', ref });
      options.amend?.(s);
    });
    chain = [s1, s2];
    const state = EndpointState.open(services.machine.stateDir);
    state.setMachineKey({ version: 1, keyId: kid, jwk: (await crypto.subtle.exportKey('jwk', key.privateKey)) as JsonWebKey, created: iso(Date.now()) });
    state.setLedger({ version: 1, heldKeys: [kid], grants: {}, highWater: {} });
    state.setEnrollment({ version: 1, state: 'org-listed', name: 'mini', ref, org: ORG, hub: HUB, enrollment: 'e'.repeat(32), credentials: { clientId: 'id', clientSecret: 'secret' }, at: iso(Date.now()) });
    state.setOrg({ version: 1, org: ORG, pinned: { roots: s1.state.root.keys, recoveryPub: org.recovery.pub }, head: null, chain: [], hashes: [], certificates: NO_CERTIFICATES, acceptedTransitions: [], highWater: 0 });
    await new EndpointOrg(state, { log: () => {} }).adopt(chain, []);
  }
  let port = 0;
  const listen = (server: Server) =>
    new Promise<number>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve((port = (server.address() as AddressInfo).port)));
    });
  let endpoint: Endpoint | null = null;
  const records = options.records ?? new Records();
  endpoint = createEndpoint({
    sleep: (ms) => sleep(Math.min(ms, 50)),
    env: { MAWS_ENDPOINT_DIRECT: '1', ...options.env },
    direct: { interfaces: () => ({ utun4: [{ address: TAILNET, family: 'IPv4', internal: false, netmask: '255.255.255.255', mac: '00:00:00:00:00:00', cidr: null }] }), listen, ...(options.limits === undefined ? {} : { limits: options.limits }) },
    authorization: {
      records,
      checkouts: { known: (path) => endpoint?.rl10.members.known(path) ?? false },
      settingsMode: () => 'default',
      ...(options.setup === undefined ? {} : { setup: options.setup }),
      ...(options.home === undefined ? {} : { home: options.home }),
      ...(options.offers === undefined ? {} : { offers: options.offers }),
    },
    subscriptions: options.subscriptions,
    ...(options.acquireWithinMs === undefined ? {} : { acquireWithinMs: options.acquireWithinMs }),
    ...(options.projectsSource === undefined ? {} : { projectsSource: options.projectsSource }),
    ...(options.sheetBindings === undefined ? {} : { sheetBindings: options.sheetBindings }),
    ...options.store,
  });
  records.bindLaneA(endpoint.rl10.members);
  await endpoint.start(services);
  const f: Fixture = { endpoint, services, host, spine, records, ref, key, chain, port: () => port, interest, ...(options.pty === undefined ? {} : { pty: options.pty }) };
  started.push(f);
  await until(() => port !== 0, 'the direct listener bound');
  return f;
}

export async function stopAll(started: Fixture[]): Promise<void> {
  for (const f of started.splice(0)) {
    f.sminos?.close();
    await f.endpoint.stop();
    f.services.cleanup();
  }
}

// ---- sminos on RL10 ---------------------------------------------------------------------------------------------------

/**
 * The fake sminos on the endpoint's RL10 socket, welcomed, reporting lane A session `la-1` (owned by `@machine`);
 * `capabilities`, what its hello advertises (P5 O8 M6b: `record`).
 */
export async function sminos(f: Fixture, members: Array<Record<string, unknown>> = [laneAMember()], capabilities: string[] = []): Promise<FakeSminos> {
  const path = join(f.services.machine.stateDir, 'rl10.json');
  await until(() => fs.existsSync(path), 'rl10.json');
  const info = JSON.parse(fs.readFileSync(path, 'utf8')) as { socket: string; token: string };
  const s = await FakeSminos.open(info.socket);
  s.send({ t: 'hello', protocol: { major: 1, minor: 0 }, capabilities, token: info.token, sminos: { version: 'test' }, policy: { read_only: false, ceiling: 'settings' } });
  await s.next((x) => x.t === 'welcome', 'welcome');
  s.send({ t: 'session', message: { project: PROJECT, machine: 'mini', session: null, kind: 'machine', sub: null, n: null, body: { online: true, policy: { read_only: false, ceiling: 'settings' }, checkouts: [{ path: CHECKOUT, branch: 'main' }], desk: {} } } });
  for (const m of members) s.send({ t: 'member', ...m });
  s.send({ t: 'restated' });
  await until(() => members.every((m) => f.endpoint.rl10.members.get(m.session as string) !== null), 'the members');
  f.sminos = s;
  return s;
}

export function laneAMember(fields: Record<string, unknown> = {}): Record<string, unknown> {
  return { session: 'la-1', alias: 'main', project: PROJECT, lane: 'A', state: 'idle', title: 'main', cwd: CHECKOUT, launch: 'L1', owners: ['@machine'], ownersProof: [], origin: { kind: 'terminal' }, ...fields };
}

/** A plane message as sminos sends it on RL10. */
export function plane(kind: string, body: unknown, fields: { session?: string | null; sub?: string | null; n?: number | null } = {}): Record<string, unknown> {
  return { t: 'session', message: { project: PROJECT, machine: 'mini', session: fields.session === undefined ? 'la-1' : fields.session, kind, sub: fields.sub ?? null, n: fields.n ?? null, body } };
}

/** sminos's answer to the endpoint's next `subscribe`: its snapshot at n 0 (with the session's last host event). */
export async function serve(s: FakeSminos, session?: string): Promise<Frame> {
  const subscribe = await s.next((x) => x.t === 'subscribe' && (session === undefined || x.session === session), 'an upstream subscribe');
  s.send(plane('snapshot', { rows: [{ uuid: 'r1' }], more: false, subagents: [], presence: { record: null, bridge: true }, streaming: [], host: [{ id: { writer: 'mini/host', seq: 1 }, event: { kind: 'message', text: 'hi' } }] }, { session: subscribe.session as string, sub: subscribe.sub as string, n: 0 }));
  return subscribe;
}

/** sminos's next `n` on an upstream subscription of `session`. */
export function counter(session = 'la-1'): (sub: string, kind: string, body: unknown) => Record<string, unknown> {
  const n = new Map<string, number>();
  return (sub, kind, body) => {
    const next = (n.get(sub) ?? 0) + 1;
    n.set(sub, next);
    return plane(kind, body, { session, sub, n: next });
  };
}

// ---- A device on a channel --------------------------------------------------------------------------------------------

export type Remote = { device: Device; channel: Channel; inbox: ChannelMessage[]; carrier: () => ByteDuplex; member: string };

/** A device's channel to the endpoint: over the direct listener unless `dial` gives another carrier. */
export async function openRemote(f: Fixture, who: TestDevice, member: string, options: { dial?: () => Promise<ByteDuplex>; passkey?: SoftwareAuthenticator; capabilities?: string[]; certificates?: import('org-protocol').Certificates } = {}): Promise<Remote> {
  const device = new Device({
    identity: { org: f.org ?? ORG, member, device: who.device.id, clientClass: who.device.class, channelKey: who.channel, build: 'subs', capabilities: options.capabilities ?? [] },
    org: memoryOrgView({ chain: [...f.chain], certificates: options.certificates }),
    ...(who.device.stepUpPub === undefined ? {} : { stepUpKey: who.stepUp }),
    ...(options.passkey === undefined ? {} : { authenticator: options.passkey }),
  });
  const dial = options.dial ?? (() => dialDirect(`ws://127.0.0.1:${f.port()}`));
  let carrier: ByteDuplex | null = null;
  const channel = await device.open(async () => (carrier = await dial()), f.ref);
  const inbox: ChannelMessage[] = [];
  channel.onMessage((m) => void inbox.push(m));
  return { device, channel, inbox, carrier: () => carrier!, member };
}

/** The carrier cut under the channel, with no sealed close (a dropped connection). */
export function drop(r: Remote): void {
  r.carrier().close('dropped');
}

export type Msg = ChannelMessage & Record<string, unknown>;

export const of = (r: Remote, sub: string, from = 0): Msg[] => r.inbox.slice(from).filter((m) => (m as Msg).sub === sub) as Msg[];

export async function waitFor(r: Remote, match: (m: Msg) => boolean, what: string, from = 0, ms = 3000): Promise<Msg> {
  return until(() => r.inbox.slice(from).find((m) => match(m as Msg)) as Msg | undefined, what, ms);
}

export async function subscribe(r: Remote, sub: string, session: { lane: 'A' | 'B'; id: string }, options: { view?: 'full' | 'cards'; cursor?: { epoch: string; seq: number; idx?: number } | null; credit?: number; agentId?: string } = {}): Promise<Msg> {
  const from = r.inbox.length;
  await r.channel.send({ t: 'sub', sub, session, ...(options.view === undefined ? {} : { view: options.view }), ...(options.agentId === undefined ? {} : { agentId: options.agentId }), cursor: options.cursor ?? null, credit: options.credit ?? 4 * 1024 * 1024 });
  return waitFor(r, (m) => m.sub === sub && (m.t === 'subbed' || m.t === 'ended'), `the answer to sub ${sub}`, from);
}

/** A snapshot's pages, from `from`, joined and read (the first complete one). */
export async function snapshot(r: Remote, sub: string, from = 0, ms?: number): Promise<{ epoch: string; seq: number; idx?: number; body: Record<string, unknown> }> {
  return until(() => {
    const pages = of(r, sub, from).filter((m) => m.t === 'snap');
    const last = pages.findIndex((m) => m.last === true);
    if (last < 0) return undefined;
    const mine = pages.slice(0, last + 1);
    const text = mine.map((m) => m.body as string).join('');
    return { epoch: mine[0].epoch as string, seq: mine[0].seq as number, ...(mine[0].idx === undefined ? {} : { idx: mine[0].idx as number }), body: JSON.parse(text) as Record<string, unknown> };
  }, `a snapshot on ${sub}`, ms);
}

/** Every complete snapshot of `sub`, in order, each its pages joined and read. */
export function snapshots(r: Remote, sub: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  let text = '';
  for (const m of of(r, sub).filter((x) => x.t === 'snap')) {
    if (m.page === 0) text = '';
    text += m.body as string;
    if (m.last === true) out.push(JSON.parse(text) as Record<string, unknown>);
  }
  return out;
}

/** Every `ev` of `sub` from `from`, as `[epoch, seq, idx]` cursors with their bodies. */
export function evs(r: Remote, sub: string, from = 0): Array<{ epoch: string; seq: number; idx?: number; body: unknown }> {
  return of(r, sub, from)
    .filter((m) => m.t === 'ev')
    .map((m) => ({ epoch: m.epoch as string, seq: m.seq as number, ...(m.idx === undefined ? {} : { idx: m.idx as number }), body: m.body }));
}

/** An event's cursor as its producer numbered it: the id's launch, row and index within the row. */
export function cursorOf(event: SessionEvent): { epoch: string; seq: number; idx: number } {
  const parts = event.id.split(':');
  return { epoch: parts.at(-3)!, seq: Number(parts.at(-2)), idx: Number(parts.at(-1)) };
}

/** An action sent, and its `ack`'s word: `ok` when accepted, else the refusal's reason. */
export async function act(r: Remote, action: Action): Promise<string> {
  const from = r.inbox.length;
  await r.channel.send({ t: 'act', action });
  const m = await waitFor(r, (x) => x.t === 'ack' && x.opId === action.opId, `the ack of ${action.action}`, from);
  return m.state === 'accepted' ? 'ok' : (m.reason as string);
}

/** An accepted action's outcome, from its `done`. */
export async function done(r: Remote, action: Action, from = 0): Promise<unknown> {
  return (await waitFor(r, (x) => x.t === 'done' && x.opId === action.opId, `the done of ${action.action}`, from)).outcome;
}
