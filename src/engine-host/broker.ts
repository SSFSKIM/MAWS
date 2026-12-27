// The permission broker (charter §4.6; C3 execution document, Interfaces "Broker"): one pending table for every inbound
// request that needs a human (permissions, AskUserQuestion, plan approval, dialogs, MCP elicitations), with the states
// pending → delivered → confirmed, or retired. Delivery truth is the flushed stdin write of our answer; confirmation is
// the earliest stdout frame carrying the item's tool-use id; an item with no tool-use id retires at the main-lane
// `result` after its delivery; an engine confirm (`isEngineConfirm`), whose id no frame ever carries, retires `answered`
// at its write; an engine `control_cancel_request` retires an item as `abort`; process exit retires
// everything live and reports how many approvals were lost. The broker never emits X1 events (the normaliser is the
// only source): what it has to say beyond its attention items it journals as `meta` rows the normaliser maps — the
// scope-downgrade note (`answer_note`, folded into `permission.resolved.message`) and the undeclared-dialog warning
// (`notice`). Attention items go to main as the session's whole list on every change (`session.brokerItems`).
import type { AttentionItem } from '@shared/graph/attention';
import type { AgentId, AppSessionId, AttentionId, RequestId, SessionId, ToolUseId } from '@shared/graph/ids';
import type { RequestAnswer } from '@shared/engine/answers';
import { CanUseToolRequestSchema, PermissionUpdateSchema, type PermissionUpdate } from '@shared/wire/control';
import { ControlRequestFrameSchema, type ControlRequestFrame } from '@shared/wire/frames';
import { toolCallOf } from '@shared/maws/rpc';
import { isEngineConfirm } from '@shared/engine/engine-confirm'; // board ticket 1120: settled at its write
import { CLEAR_AND_IMPLEMENT_MESSAGE, sameRequest } from './normalizer-controls';
import type { ControlClient } from './rpc';

// The dialog kinds `initialize` declares (§4.1): we render exactly these, so a request for any other kind is never
// answered on the human's behalf (SPEC 45.22.13); it stays pending with a warning.
import { DECLARED_DIALOG_KINDS } from '@shared/engine/initialize';
import { PLAN_NEXT_MODES } from '@shared/sessions/plan-next-mode';
export { DECLARED_DIALOG_KINDS } from '@shared/engine/initialize';

export const TOMBSTONE_LIMIT = 1_000;
export const DENY_MESSAGE = 'Denied by the user in MAWS.';
export const KEEP_PLANNING_MESSAGE = 'Keep planning.';

export type BrokerItemKind = 'permission' | 'question' | 'plan' | 'dialog' | 'elicitation';
export type RetiredReason = 'answered' | 'abort' | 'exit' | 'expired' | 'turn_ended';

export interface BrokerItem {
  attention: AttentionItem;
  request: ControlRequestFrame;
  kind: BrokerItemKind;
  toolUseId: ToolUseId | null;
  deliveredAt: string | null;
  confirmedAt: string | null;
  retiredReason: RetiredReason | null;
}

export interface BrokerDeps {
  appSessionId: AppSessionId;
  client: Pick<ControlClient, 'respond'>; // `respond(id, response, { preface })` journals preface rows with the flushed answer
  meta: (frame: Record<string, unknown>) => void; // journals a meta row (the session's journal-then-normalise path)
  onAttention: (items: AttentionItem[]) => void; // the session's whole broker list, on every change
  onGrant?: (updatedPermissions: PermissionUpdate[]) => void; // the updatedPermissions of a delivered answer, for the grant snapshot
  sessionId?: () => SessionId | null;
  isExiting?: () => boolean;
  now?: () => string;
}

// An answer the broker refuses to write: the wrong kind for the item, or a dialog of a kind the host never declared
// (answering it would claim the human completed or dismissed a dialog MAWS cannot render). The item stays pending.
export class BrokerAnswerMismatch extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BrokerAnswerMismatch';
  }
}

interface Entry extends BrokerItem {
  answering: boolean;
  // P5 O16 M3a fix wave 1 (D49): restored from an old manager's journal and not listed by the adopted re-initialize's
  // answer, so the engine may no longer hold it; its answer is written and settles it at once (D48 Q3: the engine drops
  // an unknown id silently, so no frame would ever confirm it)
  stale?: boolean;
  // board ticket 1120: the engine host's own, listed nowhere (`accept`'s `quiet` and `holdMs`): one MAWS answers at once,
  // listed only if that write fails, or one held until `hold` fires (then listed pending as any other)
  quiet?: boolean;
  hold?: ReturnType<typeof setTimeout>;
  // RL2's request-bound answer: the journal row whose frame this item is, the row its
  // `*.requested` event's id names (`origin`); moved to the row of the same request sent again unchanged (the stream's
  // pending event is the latest), and null once it came again changed (`accept`) or arrived where no row is known, so no
  // event is this item's. An answer over a link is claimed only on the item of the event it names (`boundOrigin`).
  origin: number | null;
  // RW6: every row this same request arrived in, unchanged: an engine that sends it again (after an adoption) asks the same
  // thing, whichever of its events the card drew; emptied once it came again changed
  arrivals: Set<number>;
  // RL2's request-bound answer: restored by an adopter's fold and not yet listed by its re-initialize's answer nor sent
  // again, so the engine is not yet known to hold it (D49's `stale` is that answer's omission)
  unconfirmed?: boolean;
}

type Frame = Record<string, unknown> & { type?: unknown };

export class PermissionBroker {
  private readonly items = new Map<string, Entry>(); // live items: pending, delivered, confirmed
  private readonly tombstones = new Map<string, RetiredReason>(); // retired items keep their id and reason only, the last TOMBSTONE_LIMIT (the process never exits on its own)
  private lostAtAccept = 0;
  private readonly now: () => string;
  private restoringAt: string | null = null; // P5 O16 M3: a journal row being folded (its time), when nothing is told
  private redeliveryFrom: string | null = null; // P5 O16 M3a fix wave 1: the adopted re-initialize, whose answer lists what the engine holds
  private redeliveryAsked = false; // RL2's request-bound answer: the adopted re-initialize was issued, so a request sent from here on is the engine's now
  private sealed = false; // board ticket 1120: from the handover's freeze or the process's exiting on, no quiet item is listed

  constructor(private readonly deps: BrokerDeps) {
    const now = deps.now ?? (() => new Date().toISOString());
    this.now = () => this.restoringAt ?? now();
  }

  // P5 O16 M3 (Interfaces §D; D24): one row of a launch's journal, folded by an adopter before it consumes anything: the
  // requests and their answers as the old manager journaled them, so the items the human had not answered are pending
  // here again (the engine's redelivery at the re-initialize is a re-delivery, ignored by id), with no meta row written
  // and no attention published. An answer the journal holds delivered its item, as its flushed row did live.
  restore(row: { direction: string; at: string; frame: unknown; seq?: number }): void {
    this.restoringAt = row.at;
    try {
      const f = (row.frame ?? {}) as Frame & { request_id?: unknown; response?: { request_id?: unknown } };
      if (row.direction === 'in') {
        if (f.type === 'control_request') {
          const parsed = ControlRequestFrameSchema.safeParse(f);
          if (parsed.success) this.accept(parsed.data, row.seq === undefined ? {} : { origin: row.seq });
        }
        this.observe(f, row.seq);
      } else if (row.direction === 'out' && f.type === 'control_response') {
        const entry = this.items.get(String(f.response?.request_id));
        if (entry?.attention.state === 'pending') {
          entry.deliveredAt = row.at;
          this.setState(entry, 'delivered', row.at);
          if (isEngineConfirm(entry.toolUseId)) this.retire(entry, 'answered', row.at); // board ticket 1120: settled at its write
        }
      }
    } finally {
      this.restoringAt = null;
    }
  }

  // P5 O16 M3a fix wave 1 (D49): the adopted re-initialize `requestId`; its answer's `pending_*_requests` name the
  // requests the engine still holds, and every pending item held before the answer that they omit becomes stale.
  // RL2's request-bound answer: every item pending now is unconfirmed until that answer lists it or the engine sends it
  // again (an item the ring's replay raised included).
  awaitRedelivery(requestId: string): void {
    this.redeliveryFrom = requestId;
    this.redeliveryAsked = true;
    for (const entry of this.items.values()) if (entry.attention.state === 'pending') entry.unconfirmed = true;
  }

  // Pending items and delivered ones: what process exit would lose (`EngineSessionStatus.pendingRequests`); a quiet item
  // is the engine host's own, never shown to the person, so no approval of theirs.
  get live(): number {
    let n = 0;
    for (const item of this.items.values()) if ((item.attention.state === 'pending' || item.attention.state === 'delivered') && item.quiet !== true) n += 1;
    return n;
  }

  // Board ticket 1120: every pending item with no answer in flight, quiet ones included, in arrival order.
  pending(): BrokerItem[] {
    return [...this.items.values()].filter((entry) => entry.attention.state === 'pending' && !entry.answering);
  }

  // Board ticket 1120: the handover's freeze, or the process exiting. Every hold stops where it is and no quiet item is
  // listed from here on, though a write already underway settles as it settles: a quiet item left unanswered is the
  // successor's (its fold restores the request as any pending one, listed) or, at an exit, nobody's (lost by no one).
  seal(): void {
    this.sealed = true;
    for (const entry of this.items.values()) this.endHold(entry);
  }

  // A live item (pending, delivered or confirmed); undefined once retired.
  item(requestId: RequestId): BrokerItem | undefined {
    return this.items.get(requestId);
  }

  // RL2's request-bound answer: the journal row of the request event a bound answer to
  // `requestId` must name, for a listed item pending with no answer in flight that the engine is known to hold (neither
  // restored and unconfirmed nor stale); else null, and no bound answer runs on it.
  boundOrigin(requestId: RequestId): number | null {
    const entry = this.items.get(requestId);
    if (!entry || entry.attention.state !== 'pending' || entry.answering || entry.quiet === true || entry.stale === true || entry.unconfirmed === true) return null;
    return entry.origin;
  }

  // RW6: whether the event of journal row `row` shows what is pending under `requestId`. Weaker than `boundOrigin` in what
  // it asks of the engine alone: this Mac's own card answers a restored item before the engine lists it, and clears a stale
  // one (D49), as it did unbound.
  shows(requestId: RequestId, row: number): boolean {
    return this.items.get(requestId)?.arrivals.has(row) === true;
  }

  retiredReason(requestId: RequestId): RetiredReason | null {
    return this.tombstones.get(requestId) ?? null;
  }

  // Every item not yet retired, in arrival order: the session's broker list (a quiet item is in none).
  snapshot(): AttentionItem[] {
    return [...this.items.values()].filter((i) => i.quiet !== true).map((i) => i.attention);
  }

  // An inbound request that needs a human. Hook callbacks and unknown subtypes are not broker items; a request id
  // seen before (a re-delivery) is ignored, unless it asks something else than the restored item pending under it, which no
  // engine evidence confirmed (`unconfirmed`): the engine holds this request, not that one, so a new item takes its place,
  // with this frame's content and origin. Any other held item sent again changed keeps its first content, and no event is
  // its any more (`origin`). Board ticket 1120: `quiet`, a request MAWS answers itself at once: it is
  // listed nowhere (no list is published for it) unless that answer's write fails, when it waits for the person as any
  // other; `holdMs`, one waiting quietly for that long for MAWS's answer, listed pending once the hold ends unanswered.
  // RL2's request-bound answer: `origin`, the journal row the frame arrived in (absent: none known); `unconfirmed`, an
  // adopter's request from before its re-initialize (one the fold restores is so already).
  accept(req: ControlRequestFrame, opts: { quiet?: boolean; holdMs?: number; origin?: number; unconfirmed?: boolean } = {}): void {
    if (this.tombstones.has(req.request_id)) return;
    const held = this.items.get(req.request_id);
    if (held !== undefined) {
      if (sameRequest(held.request.request, req.request)) return;
      held.origin = null;
      held.arrivals.clear();
      if (held.unconfirmed !== true || held.attention.state !== 'pending' || held.answering) return;
    }
    const shaped = shapeOf(req);
    if (!shaped) return;
    const at = this.now();
    const requestId = req.request_id as RequestId;
    const agentId = typeof req.request.agent_id === 'string' ? (req.request.agent_id as AgentId) : null;
    const entry: Entry = {
      attention: {
        id: `${this.deps.appSessionId}:${requestId}` as AttentionId, appSessionId: this.deps.appSessionId, sessionId: this.deps.sessionId?.() ?? null, kind: shaped.kind,
        request: { requestId, toolUseId: shaped.toolUseId, taskId: null, agentId }, summary: shaped.summary, createdAt: at, state: 'pending', stateChangedAt: at, expiresAt: null,
      },
      request: req, kind: shaped.kind, toolUseId: shaped.toolUseId, deliveredAt: null, confirmedAt: null, retiredReason: null, answering: false,
      origin: opts.origin ?? null,
      arrivals: new Set(opts.origin === undefined ? [] : [opts.origin]),
      ...(opts.quiet === true || opts.holdMs !== undefined ? { quiet: true } : {}),
      ...(this.restoringAt !== null || opts.unconfirmed === true ? { unconfirmed: true } : {}),
    };
    this.items.set(requestId, entry);
    if (this.deps.isExiting?.()) {
      // the process is going away: nobody can answer this any more (C3 M3 decision); it counts among the lost
      this.retire(entry, 'exit', at);
      if (entry.quiet !== true) this.lostAtAccept += 1;
      return;
    }
    if (opts.holdMs !== undefined && !this.sealed) {
      entry.hold = setTimeout(() => this.unhold(entry), opts.holdMs);
      (entry.hold as { unref?: () => void }).unref?.();
    }
    if (shaped.kind === 'dialog' && !DECLARED_DIALOG_KINDS.includes(String(req.request.dialog_kind)) && this.restoringAt === null) {
      this.deps.meta({ event: 'notice', level: 'warning', key: `dialog:undeclared:${requestId}`, text: `The engine asked for a "${String(req.request.dialog_kind)}" dialog, which MAWS did not declare; it stays pending.` });
    }
    if (entry.quiet !== true) this.emit();
  }

  // Writes the human's answer. `delivered` once the bytes reached the process; `not_pending` for an unknown id or an
  // item that is no longer pending (or has an answer in flight); `write_failed` leaves the item pending (a quiet one is
  // listed from then on). `preface`: meta rows journaled with the flushed answer, just before its row. RL2's
  // request-bound answer: `origin`, the journal row of the event a bound answer names, written only on an
  // item that event shows (`shows`; else `not_pending`, nothing written and no grant kept).
  async answer(requestId: RequestId, answer: RequestAnswer, opts: { preface?: Record<string, unknown>[]; origin?: number } = {}): Promise<'delivered' | 'not_pending' | 'write_failed'> {
    const entry = this.items.get(requestId);
    if (!entry || entry.attention.state !== 'pending' || entry.answering) return 'not_pending';
    if (opts.origin !== undefined && !this.shows(requestId, opts.origin)) return 'not_pending';
    if (answerKindOf(entry.kind) !== answer.kind && !isQuestionSkip(entry.kind, answer)) throw new BrokerAnswerMismatch(`request ${requestId} is a ${entry.kind} request; a ${answer.kind} answer cannot resolve it`);
    if (entry.kind === 'dialog' && !DECLARED_DIALOG_KINDS.includes(String(entry.request.request.dialog_kind))) {
      throw new BrokerAnswerMismatch(`request ${requestId} asks for a "${String(entry.request.request.dialog_kind)}" dialog, which MAWS did not declare; it cannot be answered`);
    }
    // UX wave U1a §F: a plan's approval names only a mode the check of 2026-11-12 ran; any other is refused, unwritten
    if (answer.kind === 'plan' && answer.mode !== undefined && !PLAN_NEXT_MODES.includes(answer.mode)) {
      throw new BrokerAnswerMismatch(`request ${requestId} is a plan; its approval names ${PLAN_NEXT_MODES.join(' or ')}, not ${answer.mode}`);
    }
    const wire = toWire(entry, answer);
    entry.answering = true;
    this.endHold(entry); // answered: a write that fails lists it at once
    // Delivered at the flushed row, before any frame the session held during the write is observed (M3 re-review).
    const flushed = () => {
      if (entry.attention.state !== 'pending') return;
      const at = this.now();
      entry.deliveredAt = at;
      this.setState(entry, 'delivered', at);
      if (entry.quiet !== true) this.emit();
    };
    // the note is journaled only with a flushed answer, just before its row, so a failed write leaves none behind
    const preface = [...(opts.preface ?? []), ...(wire.note ? [{ event: 'answer_note', requestId, note: wire.note }] : [])];
    try {
      await this.deps.client.respond(requestId, wire.response, { flushed, ...(preface.length > 0 ? { preface } : {}) });
    } catch {
      entry.answering = false;
      if (entry.quiet === true && !this.sealed) {
        delete entry.quiet; // board ticket 1120: MAWS could not answer it, so the person is asked
        this.emit();
      }
      return 'write_failed';
    }
    entry.answering = false;
    flushed(); // a client that does not call `flushed` (tests' fakes) still ends delivered
    // D49 and board ticket 1120: a stale item and an engine confirm are settled on the write (no frame will confirm them)
    if ((entry.stale === true || isEngineConfirm(entry.toolUseId)) && this.retire(entry, 'answered', this.now()) && entry.quiet !== true) this.emit();
    if (wire.grants.length > 0) this.deps.onGrant?.(wire.grants);
    return 'delivered';
  }

  // Every stdout frame, after the session journaled it: confirmation by tool-use id, abort, elicitation completion,
  // the turn's end, and the re-delivered requests a control_response envelope may carry.
  // RL2's request-bound answer: `seq`, the frame's journal row (absent: none known).
  observe(frame: unknown, seq?: number): void {
    const f = (frame ?? {}) as Frame;
    const at = this.now();
    let changed = false;
    switch (f.type) {
      case 'user': {
        const content = (f.message as { content?: unknown } | undefined)?.content;
        if (Array.isArray(content)) for (const block of content as { type?: unknown; tool_use_id?: unknown }[]) if (block.type === 'tool_result') changed = this.confirm(block.tool_use_id, at) || changed;
        break;
      }
      case 'tool_progress':
        changed = this.confirm(f.tool_use_id, at);
        break;
      case 'control_request': {
        const redelivered = this.items.get(String(f.request_id));
        const again = redelivered === undefined ? null : ControlRequestFrameSchema.safeParse(f);
        if (redelivered !== undefined && again?.success) {
          if (sameRequest(redelivered.request.request, again.data.request)) {
            if (this.restoringAt === null) redelivered.stale = false; // D49: the engine delivered it again, so it holds it
            if (this.restoringAt === null && this.redeliveryAsked) delete redelivered.unconfirmed;
            if (seq !== undefined) redelivered.arrivals.add(seq);
            redelivered.origin = seq ?? null; // RL2's request-bound answer: its event is the latest one sent for it
          } else this.accept(again.data, { origin: seq, unconfirmed: !this.redeliveryAsked }); // here, at its own row's event, whenever the session dispatches it
        }
        const request = (f.request ?? {}) as { subtype?: unknown; tool_use_id?: unknown; input?: { tool_use_id?: unknown }; message?: unknown };
        if (request.subtype === 'hook_callback') changed = this.confirm(request.tool_use_id ?? request.input?.tool_use_id, at);
        // E1 M5: an SDK MCP server's `tools/call` names the tool use it runs, so the engine acted on the allow; a
        // blocking `maws` ask holds the tool's result until the human answers, and the answered permission must not
        // stand in Needs you for the question meanwhile
        if (request.subtype === 'mcp_message') changed = this.confirm(mcpToolUseOf(request.message), at);
        break;
      }
      case 'system':
        if (f.subtype === 'permission_denied') changed = this.confirm(f.tool_use_id, at);
        else if (f.subtype === 'elicitation_complete') changed = this.retireWhere((e) => e.kind === 'elicitation' && e.request.request.elicitation_id === f.elicitation_id, 'answered', at);
        break;
      case 'control_cancel_request': {
        const entry = this.items.get(String(f.request_id));
        if (entry && (entry.attention.state === 'pending' || entry.attention.state === 'delivered')) changed = this.retire(entry, 'abort', at);
        break;
      }
      case 'result': {
        for (const denial of (Array.isArray(f.permission_denials) ? f.permission_denials : []) as { tool_use_id?: unknown }[]) changed = this.confirm(denial.tool_use_id, at) || changed;
        const mainLane = typeof f.parent_tool_use_id !== 'string' || f.parent_tool_use_id.length === 0;
        const echoReceipt = f.num_turns === 0 && (f.terminal_reason === undefined || f.terminal_reason === null);
        if (mainLane && !echoReceipt) {
          changed = this.retireWhere((e) => e.attention.state === 'confirmed', 'answered', at) || changed;
          changed = this.retireWhere((e) => e.attention.state === 'delivered' && e.toolUseId === null, 'turn_ended', at) || changed;
        }
        break;
      }
      case 'control_response': {
        // An initialize (or any) response may carry the engine's still-open requests (SPEC 45 ControlResponseEnvelope,
        // `pending_permission_requests` / `pending_user_dialog_requests` on the envelope): re-accept what we do not hold.
        const envelope = (f.response ?? {}) as Record<string, unknown>;
        const listed = new Set<string>();
        for (const key of ['pending_permission_requests', 'pending_user_dialog_requests']) {
          const list = envelope[key];
          if (!Array.isArray(list)) continue;
          for (const raw of list) {
            const parsed = ControlRequestFrameSchema.safeParse(raw);
            if (!parsed.success) continue;
            listed.add(parsed.data.request_id);
            this.accept(parsed.data, seq === undefined ? {} : { origin: seq }); // its event is this row's (the normaliser's inboundResponse)
          }
        }
        // P5 O16 M3a fix wave 1 (D49): the adopted re-initialize's answer: what it omits the engine may no longer hold
        if (this.redeliveryFrom !== null && envelope.request_id === this.redeliveryFrom) {
          this.redeliveryFrom = null;
          for (const entry of this.items.values()) {
            if (entry.attention.state !== 'pending') continue;
            if (listed.has(String(entry.attention.request.requestId))) delete entry.unconfirmed; // RL2's request-bound answer: the engine holds it
            else entry.stale = true;
          }
        }
        return; // accept emitted already
      }
    }
    if (changed) this.emit();
  }

  // The process is gone: every live item retires `exit` and counts as lost (plus those that arrived while exiting);
  // confirmed items retire `answered`. The count rides on `process.exited.lostAttentionCount`.
  processExited(): { lost: number } {
    const at = this.now();
    let lost = this.lostAtAccept;
    this.lostAtAccept = 0;
    let changed = false;
    for (const entry of [...this.items.values()]) {
      if (entry.attention.state === 'pending' || entry.attention.state === 'delivered') {
        if (entry.quiet !== true) lost += 1; // board ticket 1120: a quiet item was never the person's to lose
        changed = this.retire(entry, 'exit', at) || changed;
      } else if (entry.attention.state === 'confirmed') {
        changed = this.retire(entry, 'answered', at) || changed;
      }
    }
    if (changed) this.emit();
    return { lost };
  }

  private confirm(toolUseId: unknown, at: string): boolean {
    if (typeof toolUseId !== 'string') return false;
    let changed = false;
    for (const entry of this.items.values()) {
      // Only a delivered item confirms: the session holds inbound frames while an answer's write is in flight, so a
      // frame proving the engine acted on the answer is always observed after the flushed row (M3 re-review).
      if (entry.toolUseId !== toolUseId || entry.attention.state !== 'delivered') continue;
      entry.confirmedAt = at;
      this.setState(entry, 'confirmed', at);
      changed = true;
    }
    return changed;
  }

  private retireWhere(predicate: (entry: Entry) => boolean, reason: RetiredReason, at: string): boolean {
    let changed = false;
    for (const entry of [...this.items.values()]) if (predicate(entry)) changed = this.retire(entry, reason, at) || changed;
    return changed;
  }

  private retire(entry: Entry, reason: RetiredReason, at: string): boolean {
    if (!this.items.has(entry.attention.request.requestId!)) return false;
    this.endHold(entry);
    entry.retiredReason = reason;
    this.setState(entry, 'retired', at);
    this.items.delete(entry.attention.request.requestId!);
    this.tombstones.set(entry.attention.request.requestId!, reason);
    if (this.tombstones.size > TOMBSTONE_LIMIT) this.tombstones.delete(this.tombstones.keys().next().value!);
    return true;
  }

  // Board ticket 1120: a hold ended unanswered lists its item, pending, unless an answer is in flight (whose failed write
  // lists it) or the item is gone.
  private unhold(entry: Entry): void {
    entry.hold = undefined;
    if (this.sealed || this.items.get(entry.attention.request.requestId!) !== entry || entry.quiet !== true || entry.answering || entry.attention.state !== 'pending') return;
    delete entry.quiet;
    this.emit();
  }

  private endHold(entry: Entry): void {
    if (entry.hold === undefined) return;
    clearTimeout(entry.hold);
    entry.hold = undefined;
  }

  private setState(entry: Entry, state: AttentionItem['state'], at: string): void {
    entry.attention = { ...entry.attention, state, stateChangedAt: at };
  }

  private emit(): void {
    if (this.restoringAt !== null) return; // P5 O16 M3: a fold tells nothing; the adopter publishes the list once
    this.deps.onAttention(this.snapshot());
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Request shapes and answers on the wire

function shapeOf(req: ControlRequestFrame): { kind: BrokerItemKind; toolUseId: ToolUseId | null; summary: string } | null {
  const request = req.request as Record<string, unknown> & { subtype: string };
  switch (request.subtype) {
    case 'can_use_tool': {
      const toolUseId = typeof request.tool_use_id === 'string' ? (request.tool_use_id as ToolUseId) : null;
      const input = (request.input ?? {}) as { command?: unknown; description?: unknown; questions?: { question?: unknown }[] };
      if (request.tool_name === 'AskUserQuestion') return { kind: 'question', toolUseId, summary: String(input.questions?.[0]?.question ?? 'Question') };
      if (request.tool_name === 'ExitPlanMode') return { kind: 'plan', toolUseId, summary: 'Plan ready for review' };
      const name = String(request.display_name ?? request.tool_name);
      const detail = typeof input.command === 'string' ? input.command : typeof request.description === 'string' ? request.description : typeof input.description === 'string' ? input.description : '';
      return { kind: 'permission', toolUseId, summary: detail.length > 0 ? `${name}: ${detail.slice(0, 80)}` : name };
    }
    case 'elicitation':
      return { kind: 'elicitation', toolUseId: null, summary: String(request.mcp_server_name ?? 'MCP server') };
    case 'request_user_dialog':
      return { kind: 'dialog', toolUseId: typeof request.tool_use_id === 'string' ? (request.tool_use_id as ToolUseId) : null, summary: String(request.dialog_kind) };
    default:
      return null;
  }
}

function answerKindOf(kind: BrokerItemKind): RequestAnswer['kind'] {
  return kind;
}

// A question skipped: the plain permission deny the terminal's Escape writes for the engine's question tool, which the
// engine takes as a declined question and the turn goes on (pass3/question-deny seq 110 to 154; debt wave 3). It is
// written as any permission deny; no other cross-kind answer is admitted.
function isQuestionSkip(kind: BrokerItemKind, answer: RequestAnswer): boolean {
  return kind === 'question' && answer.kind === 'permission' && answer.decision === 'deny';
}

interface Wire {
  response: Record<string, unknown>;
  grants: PermissionUpdate[]; // the updatedPermissions sent
  note: string | null; // why the answer differs from what the human chose
}

function toWire(entry: Entry, answer: RequestAnswer): Wire {
  const request = entry.request.request as Record<string, unknown>;
  switch (answer.kind) {
    case 'permission':
      return permissionWire(request, answer);
    case 'question':
      return { response: { behavior: 'allow', updatedInput: { ...((request.input ?? {}) as object), answers: answer.answers } }, grants: [], note: null };
    case 'plan':
      // the engine strips plan/planFilePath and restores the pre-plan mode (SPEC 21 §6.7). UX wave U1a §F: a named mode is
      // the terminal's own `setMode` update beside the allow, which the engine applies instead; it is no grant
      if (answer.outcome === 'implement' && answer.mode !== undefined) return { response: { behavior: 'allow', updatedInput: request.input, updatedPermissions: [{ type: 'setMode', mode: answer.mode, destination: 'session' }] }, grants: [], note: null };
      if (answer.outcome === 'implement') return { response: { behavior: 'allow', updatedInput: request.input }, grants: [], note: null };
      if (answer.outcome === 'keep_planning') return { response: { behavior: 'deny', message: answer.feedback ?? KEEP_PLANNING_MESSAGE }, grants: [], note: null };
      // `interrupt` ends the turn at the deny (as deny_and_stop does): without it the model read the message as approval
      // and implemented in plan mode in the same turn (M6, live 3.20); the session runs the rest after the turn's result
      return { response: { behavior: 'deny', message: CLEAR_AND_IMPLEMENT_MESSAGE, interrupt: true }, grants: [], note: null };
    case 'dialog':
      return { response: answer.result === undefined ? { behavior: answer.behavior } : { behavior: answer.behavior, result: answer.result }, grants: [], note: null };
    case 'elicitation':
      return { response: answer.content === undefined ? { action: answer.action } : { action: answer.action, content: answer.content }, grants: [], note: null };
  }
}

function permissionWire(request: Record<string, unknown>, answer: Extract<RequestAnswer, { kind: 'permission' }>): Wire {
  if (answer.decision !== 'allow') {
    const response: Record<string, unknown> = { behavior: 'deny', message: answer.message ?? DENY_MESSAGE, decisionClassification: 'user_reject' };
    if (answer.decision === 'deny_and_stop') response.interrupt = true; // aborts the whole turn (SPEC 45.19.3)
    return { response, grants: [], note: null };
  }
  const req = CanUseToolRequestSchema.safeParse(request);
  const fields = (req.success ? req.data : request) as Record<string, unknown>;
  // An ask rule outranks any allow rule (§4.6), so a prompt it raised offers no always-allow scope. The card (C7) never
  // offers one; this is the guard, answering once and saying so.
  const guard = fields.suppress_always_allow_rule === true ? 'always-allow suppressed' : fields.decision_reason_type === 'rule' || (fields.matched_ask_rule !== undefined && fields.matched_ask_rule !== null) ? 'ask rule' : null;
  const scope = guard !== null ? 'once' : answer.scope!;
  const response: Record<string, unknown> = { behavior: 'allow', updatedInput: answer.updatedInput ?? request.input, decisionClassification: scope === 'once' ? 'user_temporary' : 'user_permanent' };
  const note = guard !== null && answer.scope !== 'once' ? `scope downgraded: ${guard}` : null;
  if (scope === 'once') return { response, grants: [], note };
  const update = scope === 'session' ? sessionRule(request) : localSettingsRule(request);
  response.updatedPermissions = [update];
  return { response, grants: [update], note };
}

function addRulesSuggestions(request: Record<string, unknown>): Extract<PermissionUpdate, { rules: unknown }>[] {
  const suggestions = Array.isArray(request.permission_suggestions) ? request.permission_suggestions : [];
  const out: Extract<PermissionUpdate, { rules: unknown }>[] = [];
  for (const raw of suggestions) {
    const parsed = PermissionUpdateSchema.safeParse(raw);
    if (parsed.success && parsed.data.type === 'addRules') out.push(parsed.data as Extract<PermissionUpdate, { rules: unknown }>);
  }
  return out;
}

// The rule the request itself names when the engine suggested none: the Bash command, or the whole tool otherwise
// (the pass-2 grant fixtures' shape, `grant-reapply-start` seq 32).
function ruleFromRequest(request: Record<string, unknown>, destination: string): PermissionUpdate {
  const toolName = String(request.tool_name);
  const command = (request.input as { command?: unknown } | undefined)?.command;
  const rule = toolName === 'Bash' && typeof command === 'string' ? { toolName, ruleContent: command } : { toolName };
  return { type: 'addRules', rules: [rule], behavior: 'allow', destination };
}

function sessionRule(request: Record<string, unknown>): PermissionUpdate {
  const [first] = addRulesSuggestions(request);
  return first ? { ...first, destination: 'session' } : ruleFromRequest(request, 'session');
}

function localSettingsRule(request: Record<string, unknown>): PermissionUpdate {
  const suggestions = addRulesSuggestions(request);
  const local = suggestions.find((s) => s.destination === 'localSettings');
  if (local) return local; // the suggestion as the engine sent it
  return suggestions[0] ? { ...suggestions[0], destination: 'localSettings' } : ruleFromRequest(request, 'localSettings');
}

// The tool use an `mcp_message` `tools/call` runs (`_meta["claudecode/toolUseId"]`), whichever SDK server it addresses.
function mcpToolUseOf(message: unknown): ToolUseId | null {
  const m = (message ?? {}) as { method?: unknown; params?: unknown };
  if (m.method !== 'tools/call' || typeof m.params !== 'object' || m.params === null || Array.isArray(m.params)) return null;
  return toolCallOf(m.params as Record<string, unknown>).toolUseId;
}
