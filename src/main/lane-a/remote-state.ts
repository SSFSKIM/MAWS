// A remote lane A session's state (P5 O9 M9, docs/doperpowers/plans/2026-10-28-p5-o9-lane-a.md, "Capabilities", "`model`
// sends only what changed", "`launch` comes from the plane's `presence`"; Decision Log 2026-10-29, the pre-flight's items
// 2 to 4): what one watch's subscription says of the session, folded into `LaneAState`. A remote session's state comes
// only from its subscription, so none of it is a spine file.
//
// - `bridge` is `starting` until the first snapshot; then `none` when the presence names no process ("the session is not
//   running"), no bridge or no launch ("no bridge": an act would be refused `unavailable` with no launch to fence it), or
//   capabilities without `controls` (a sminos older than MW1); else `live`. The link's own state is the machine row's.
// - `turn.running` comes from the plane, never from disk turns (custody, item 2): a main-loop model request is open
//   (opened by a snapshot's `streaming` or a chunk, closed by its `step-end`; sminos's plane closes every open step at
//   its turn's end), or the engine record says the loop is not at rest and the main transcript has not ended its turn.
//   The record alone runs more than a main turn (2.1.312, the O9 M10 sitting): `shell` is an idle loop beside a
//   background shell, `busy` covers background agents still working, `waiting` a panel a command typed at the terminal
//   opened. So the latest main row that marks a turn says whether one runs: its end (`turn_duration`, an interrupt's
//   marker), or a row of a turn running (a prompt that opens one, a response, a tool's result). A command typed at the
//   terminal and the rows around a turn (attachments, notices, a command's records) mark nothing. With no such row
//   seen, the record says alone. RW6: an sminos whose presence carries the main turn's id (`turn`; null: none runs) says it
//   in place of the record and the rows, which come late. `turn.id` is the latest such word or main-loop chunk's turn.
// - `model` and `effort` are, each on its own, what the main loop's latest step-end naming it said (sminos 1.27.12; a
//   present `effort: null` names the default), else the model `read status` gave and no effort; `override` is `read status`'s, since the plane carries none (item 4).
// - `mode` is the later, by its `at`, of the one `read status` reported (sminos 1.27.14), from a bridge that reports one
//   while the presence names the launch it was read under (a new process starts with none), and the one the presence
//   carries (sminos 1.27.16, the bridge's mode as it changes, so an idle session's Shift+Tab shows with no read; its
//   `at` on the read's clock). On the same `at`, the read's, which names the event it came in.
// - `pending` is what the plane says now: a snapshot clears it and the endpoint restates the session's pending requests
//   as `raised` right after it. `settled` keeps the last 100, across snapshots.
// - `accepted` (UX wave U1a, UC-1): the requests main heard the session's machine say it took (`done` to this device's own
//   answer), as the adapter holds them, of those the plane still lists while the bridge is live.
import type { LaneAAct, LaneACatalog, LaneADelivery, LaneALink, LaneAMode, LaneAPresentedAnswer, LaneARaised, LaneASettled, LaneAState, PlaneMessage } from '@shared/ipc/schema/lane-a';
import type { AppSessionId } from '@shared/graph/ids';
import { settles } from '@shared/lane-a/asked';
import { controlsMissingReason } from '@shared/lane-a/bridge';
import { laterMode, presenceModeOf, reportsMode } from '@shared/lane-a/mode';
import { stepEndFields } from '@shared/lane-a/step-end';
import type { StepEnd } from 'desk-hub/protocol';
import { localCommandKind, singleText, startsTurn } from '../../engine-host/fs/backfill';
import { INTERRUPT_MARKER } from '../../engine-host/normalizer-support';
import type { TranscriptRecord } from '@shared/wire/transcript';

/** What the bridge's `read status` says that the plane doesn't: the session's model, its per-request override, and the
 * mode the session last reported (null: none, or a field the bridge doesn't send); `launch`, the presence's when it was
 * read. */
export type StatusRead = { model: string | null; override: LaneAState['override']; mode: LaneAMode | null; launch: string | null };

type Fields = Record<string, unknown>;
const SETTLED_KEPT = 100;
export const NO_BRIDGE = 'no bridge';
export const NOT_RUNNING = 'the session is not running';
const STARTING = 'reading the session from its machine';

const record = (value: unknown): Fields | null => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : null);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : []);
const stepKey = (body: Fields) => JSON.stringify([body.turnId, body.step]);
const isMain = (body: Fields) => (body.agentId ?? null) === null;
/** The engine record's statuses of a main loop at rest: `shell` is one beside a background shell (2.1.312). */
const IDLE_LOOP: ReadonlySet<string> = new Set(['idle', 'shell']);

/**
 * What a main transcript row says of the main turn (the module's header): its end, a turn running, or nothing. A command's
 * record opens a turn here as a prompt does; the fold leaves out one under the engine's caveat, a command typed at the
 * terminal, which runs no model (a skill's record has no caveat, and its turn runs).
 */
export function turnMark(row: Fields): 'ended' | 'running' | null {
  const parsed = row as TranscriptRecord;
  if (row.type === 'system') return row.subtype === 'turn_duration' ? 'ended' : null;
  if (row.type === 'assistant') return record(row.message)?.model === '<synthetic>' ? null : 'running';
  if (row.type !== 'user') return null;
  const text = singleText(parsed);
  if (text !== null && INTERRUPT_MARKER.test(text.trim()) && record(row.origin)?.kind !== 'human') return 'ended';
  const content = record(row.message)?.content;
  if (Array.isArray(content) && content.some((block) => record(block)?.type === 'tool_result')) return 'running';
  if (record(row.origin)?.kind === 'peer') return 'running'; // a message from another session or an agent: the engine answers it
  return startsTurn(parsed) ? 'running' : null;
}

export class RemoteFold {
  #presence: Fields | null = null;
  #snapshot = false;
  #catalog: LaneACatalog | null = null;
  #open = new Set<string>(); // the main loop's open model requests, by (turnId, step)
  #ended: boolean | null = null; // whether the latest main row that marks a turn is its end; null: none seen
  #turnId: string | null = null; // RW6: the turn last named, by the presence or a main-loop model request; null once it is said to be over
  #caveat: unknown = null; // the uuid of the engine's `<local-command-caveat>` when it is the latest row
  #ranModel: string | null = null; // what the main loop's latest step-end that named it said
  #ranEffort: string | null = null;
  #pending = new Map<string, LaneARaised>();
  #settled = new Map<string, LaneASettled>();
  #conversation: unknown = null; // RW6: where the conversation stands, as the bridge last stated it

  constructor(private readonly session: string) {}

  /** One plane message of the watch's subscription: its snapshot (the envelope) or a later message. */
  message(m: PlaneMessage): void {
    const body = record(m.body);
    if (body === null) return;
    switch (m.kind) {
      case 'snapshot': {
        this.#snapshot = true;
        this.#turnId = null;
        this.#presence = null;
        this.#present(record(body.presence));
        const catalog = record(body.catalog);
        if (catalog !== null && typeof catalog.fingerprint === 'string') this.#catalog = catalog as unknown as LaneACatalog;
        this.#open = new Set((Array.isArray(body.streaming) ? body.streaming : []).map(record).filter((s): s is Fields => s !== null && isMain(s)).map(stepKey));
        // the snapshot's rows, newest first, read in the transcript's order: the latest that marks a turn says
        this.#ended = null;
        this.#caveat = null;
        for (const row of (Array.isArray(body.rows) ? body.rows : []).toReversed()) this.#mark(record(row));
        for (const step of Array.isArray(body.streaming) ? body.streaming : []) this.#ran(record(step));
        this.#pending = new Map();
        this.#conversation = body.conversation;
        return;
      }
      case 'conversation':
        this.#conversation = body;
        return;
      case 'presence':
        return this.#present(body);
      case 'raised':
        if (typeof body.request !== 'string') return;
        this.#settled.delete(body.request); // a later appearance may reuse the same id
        this.#pending.set(body.request, { ...body, session: typeof body.session === 'string' ? body.session : this.session } as unknown as LaneARaised);
        return;
      case 'settled': {
        if (typeof body.request !== 'string') return;
        const appearance = this.#pending.get(body.request)?.appearance;
        this.#pending.delete(body.request);
        this.#settled.delete(body.request);
        this.#settled.set(body.request, { ...body, session: this.session, ...(appearance !== undefined && { appearance, launch: this.launch() }) } as unknown as LaneASettled);
        while (this.#settled.size > SETTLED_KEPT) this.#settled.delete(this.#settled.keys().next().value as string);
        return;
      }
      case 'catalog':
        if (typeof body.fingerprint === 'string') this.#catalog = body as unknown as LaneACatalog;
        return;
      case 'row':
        return this.#mark(record(body.row));
      case 'chunk':
        if (isMain(body)) this.#open.add(stepKey(body));
        this.#ran(body);
        return;
      case 'step-end': {
        if (!isMain(body)) return;
        this.#open.delete(stepKey(body));
        const { model, effort } = stepEndFields(body as unknown as StepEnd);
        // Each on its own: an absent field is one the plane doesn't know, so the last one known stands; a present
        // `effort: null` is the default effort observed, and replaces it.
        if (model !== undefined) this.#ranModel = model;
        if (effort !== undefined) this.#ranEffort = effort;
        return;
      }
      default:
        return;
    }
  }

  /** One main row, in the transcript's order: what it says of the main turn (`turnMark`), a terminal command's record aside. */
  #mark(row: Fields | null): void {
    if (row === null) return;
    const caveat = this.#caveat;
    const kind = localCommandKind(row as TranscriptRecord);
    this.#caveat = kind === 'caveat' ? row.uuid : null;
    if (kind === 'echo' && caveat !== null && caveat !== undefined && row.parentUuid === caveat) return;
    const mark = turnMark(row);
    if (mark !== null) this.#ended = mark === 'ended';
    if (mark === 'ended' && !this.#saysTurn()) this.#turnId = null;
  }

  #present(presence: Fields | null): void {
    const before = this.#presence?.turn;
    this.#presence = presence;
    if (this.#saysTurn() && presence!.turn !== before) this.#turnId = presence!.turn as string | null;
  }

  /** RW6: whether the presence says which main turn runs, or that none does. */
  #saysTurn(): boolean {
    return typeof this.#presence?.turn === 'string' || this.#presence?.turn === null;
  }

  /** RW6: a main-loop model request names the turn it runs in. */
  #ran(step: Fields | null): void {
    if (step !== null && isMain(step) && typeof step.turnId === 'string') this.#turnId = step.turnId;
  }

  /** The main loop's turn: whether one runs and, where something named it, its id. */
  #turn(): LaneAState['turn'] {
    const status = record(this.#presence?.record)?.status;
    const recorded = typeof status === 'string' && !IDLE_LOOP.has(status) && this.#ended !== true;
    const running = this.#open.size > 0 || (this.#saysTurn() ? this.#presence?.turn !== null : recorded);
    return { running, unknown: false, ...(running && this.#turnId !== null && { id: this.#turnId }) };
  }

  hasSnapshot(): boolean {
    return this.#snapshot;
  }

  /** The launch an act names in its context: the presence's, once the bridge is live. */
  launch(): string | null {
    return typeof this.#presence?.launch === 'string' ? this.#presence.launch : null;
  }

  /** RW6: as stated, unread (src/main/sessions/stated.ts); nothing from an sminos that states none. */
  wakes(): boolean {
    return this.#presence?.record === null && this.#presence.wake === true;
  }

  conversation(): unknown {
    return this.#conversation;
  }

  catalog(): LaneACatalog | null {
    return this.#catalog;
  }

  raised(request: string): LaneARaised | null {
    return this.#pending.get(request) ?? null;
  }

  settledOf(request: string, shown?: LaneAPresentedAnswer): LaneASettled | null {
    const settlement = this.#settled.get(request);
    return settlement && settles(settlement, shown) ? settlement : null;
  }

  state({ appSessionId, status, deliveries, link, acts, accepted }: { appSessionId: string; status: StatusRead | null; deliveries: LaneADelivery[]; link?: LaneALink; acts?: LaneAAct[]; accepted?: readonly string[] }): LaneAState {
    const presence = this.#presence;
    const capabilities = record(presence?.capabilities);
    const controls = record(capabilities?.controls);
    const sminos = typeof capabilities?.sminos === 'string' ? capabilities.sminos : null;
    const bridge = this.#bridge();
    return {
      appSessionId: appSessionId as AppSessionId,
      engineSessionId: this.session,
      ...bridge,
      launch: this.launch(),
      sminos,
      ops: strings(capabilities?.ops),
      reads: strings(capabilities?.reads),
      controls: (controls ?? {}) as LaneAState['controls'],
      turn: this.#turn(),
      model: this.#ranModel ?? status?.model ?? null,
      effort: this.#ranEffort,
      override: status?.override ?? null,
      mode: laterMode(reportsMode(sminos) && status !== null && status.launch === this.launch() ? status.mode : null, presenceModeOf(presence)),
      catalog: this.#catalog === null ? null : { fingerprint: this.#catalog.fingerprint },
      pending: [...this.#pending.values()],
      settled: [...this.#settled.values()],
      deliveries,
      ...(link !== undefined && { link }),
      ...(acts !== undefined && { acts }),
      ...(accepted !== undefined && { accepted: bridge.bridge === 'live' ? accepted.filter((request) => this.#pending.has(request)) : [] }),
    };
  }

  #bridge(): Pick<LaneAState, 'bridge' | 'reason'> {
    if (!this.#snapshot) return { bridge: 'starting', reason: STARTING };
    const presence = this.#presence;
    if (presence === null || presence.record === null || presence.record === undefined) return { bridge: 'none', reason: NOT_RUNNING };
    if (presence.bridge !== true || this.launch() === null) return { bridge: 'none', reason: NO_BRIDGE };
    const capabilities = record(presence.capabilities);
    if (record(capabilities?.controls) === null) return { bridge: 'none', reason: controlsMissingReason(capabilities?.sminos) };
    return { bridge: 'live', reason: null };
  }
}
