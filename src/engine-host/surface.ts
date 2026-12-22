// One session's remote surface (R2; charter D-9 as amended 2026-10-01, the waves plan's R2 rulings): MAWS attaches once
// per process as surface "desktop" right after `initialize` when the engine advertises `ui_surface_v1`, reads the pane
// roster (what a surface that places panes reads on mount), and detaches as the process ends. The engine's requests to
// the surface (`ui_copy`, `ui_prompt_read`, `ui_prompt_fill`, `ui_prompt_suggest`) wait here for the renderer's answer
// (`session.ui.answer`, from the window showing the session); one no window answers in time is refused just inside the
// engine's own 5 s, so every request the journal holds has its answer beside it. The normaliser turns the request rows
// into `plugin.ask`; nothing here builds an X1 event.
// The mod client repair's U2: what the attach claims is the table's (`SURFACE_SUPPORT`). The rows a mod placed, its
// notifications, and the requests for the selection and for a view leave as events of their own (`SurfacePush`), for the
// graph's union is closed; the rows and the notifications nobody claimed are kept here too, since either may arrive with
// no window open.
import { randomUUID } from 'node:crypto';
import {
  DEFAULT_SURFACE_VIEWPORT, EARLIER_SURFACE_ANSWERS, SURFACE_ANSWER_MS, SURFACE_CLIENT_ID, surfaceOffer,
  type PlacedRow, type SurfaceAnswer, type SurfaceNotification, type SurfaceReply, type SurfaceReplyAsk, type SurfaceSupport,
} from '@shared/engine/surface';
import type { RequestId } from '@shared/graph/ids';
import { isSurfaceRequest, type SurfaceRequestSubtype } from '@shared/wire/control';
import type { EventPayload } from '@shared/ipc/schema';
import { SystemUiNotifyCancelFrameSchema, SystemUiNotifyFrameSchema, SystemUiPlacedFrameSchema, type ControlRequestFrame } from '@shared/wire/frames';
import { uiAttach, uiDetach, uiPanes } from './controls';
import { ControlError, type ControlClient } from './rpc';

// The engine resolves an unanswered request after 5 s; the host refuses at 4 s (shared with the renderer, which acts on
// no request older than that), so the refusal is the answer it reads.
export { SURFACE_ANSWER_MS };
export const SURFACE_CAPABILITY = 'ui_surface_v1';

// What each request answers when no window took it (the engine's own unanswered outcomes, said explicitly).
const REFUSALS: Record<SurfaceRequestSubtype, Record<string, unknown>> = {
  ui_copy: { copied: false },
  ui_prompt_read: { text: '', cursor: 0 },
  ui_prompt_fill: { filled: false },
  ui_prompt_suggest: { shown: false },
  ui_read_selection: {},
  ui_view: { shown: false },
};
const ASK_OF: Record<SurfaceRequestSubtype, SurfaceAnswer['ask'] | SurfaceReplyAsk> = {
  ui_copy: 'copy', ui_prompt_read: 'prompt_read', ui_prompt_fill: 'prompt_fill', ui_prompt_suggest: 'prompt_suggest', ui_read_selection: 'selection', ui_view: 'view',
};

type SurfaceEvent = 'session.ui.placed' | 'session.ui.notified' | 'session.ui.notifyCancelled' | 'session.ui.asked';
export type SurfacePush = { [N in SurfaceEvent]: { name: N; payload: Omit<EventPayload<N>, 'appSessionId'> } }[SurfaceEvent];
// ControlError's codes that are the host's own: any other failure is the engine's refusal.
const OWN_FAILURES: ReadonlySet<string | null> = new Set(['timeout', 'cancelled', 'exited', 'write_failed', 'invalid_response', 'replay_unrecorded']);
const HELD_NOTIFICATIONS = 64; // unclaimed ones of one session; past it the oldest goes
const BOOKED_AHEAD_MS = 7 * 24 * 60 * 60 * 1_000; // the engine's own bound on `at` and `delay_ms`

function wireAnswer(answer: SurfaceAnswer): Record<string, unknown> {
  switch (answer.ask) {
    case 'copy':
      return { copied: answer.copied };
    case 'prompt_read':
      return { text: answer.text, cursor: answer.cursor };
    case 'prompt_fill':
      return { filled: answer.filled };
    case 'prompt_suggest':
      return { shown: answer.shown };
  }
}
const wireReply = (reply: SurfaceReply): Record<string, unknown> =>
  reply.ask === 'view' ? { shown: reply.shown === true } : { ...(reply.text !== undefined && { text: reply.text }), ...(reply.instanceId !== undefined && { instance_id: reply.instanceId }) };

export interface SessionSurfaceDeps {
  log: (message: string) => void;
  touch: () => void; // the status carries `uiSurface` while attached
  push?: (push: SurfacePush) => void;
  answerMs?: number;
  support?: SurfaceSupport; // SURFACE_SUPPORT (tests)
}

export class SessionSurface {
  readonly clientId = SURFACE_CLIENT_ID;
  private state: 'detached' | 'attaching' | 'attached' | 'ended' = 'detached';
  private readonly asks = new Map<RequestId, { subtype: SurfaceRequestSubtype; timer: ReturnType<typeof setTimeout> }>();

  private rows: PlacedRow[] = [];
  private unclaimed: SurfaceNotification[] = [];

  constructor(private readonly deps: SessionSurfaceDeps) {}

  // What a window or an app that comes later reads: the pushes are not sent again.
  get held(): { placed: PlacedRow[]; notifications: SurfaceNotification[] } {
    return { placed: [...this.rows], notifications: [...this.unclaimed] };
  }

  get attached(): boolean {
    return this.state === 'attached';
  }

  // The fields every surface request carries (the attach's own client).
  get address(): { surface: 'desktop'; client_id: string } {
    return { surface: 'desktop', client_id: this.clientId };
  }

  // Attaches when the engine advertises the protocol, once per process; a refusal or a failure leaves the session
  // without plugin drawings and says why in the log, never failing the launch.
  async attach(client: ControlClient, capabilities: readonly string[] | undefined): Promise<void> {
    if (this.state !== 'detached' || !capabilities?.includes(SURFACE_CAPABILITY)) return;
    this.state = 'attaching';
    try {
      await this.offer(client);
      if (this.state !== 'attaching') return; // detach/exit invalidates even an answer whose continuation was queued
      this.state = 'attached';
      this.deps.touch();
      await uiPanes(client, { client_id: this.clientId }); // the answer becomes `plugin.panes` (the normaliser)
    } catch (error) {
      if (this.state === 'attaching') this.state = 'detached';
      this.deps.log(`the engine surface did not attach: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async offer(client: ControlClient): Promise<void> {
    const { answers, draws } = surfaceOffer(this.deps.support);
    const attach = { ...this.address, viewport: { ...DEFAULT_SURFACE_VIEWPORT } };
    try {
      await uiAttach(client, { ...attach, answers, draws });
    } catch (error) {
      const longer = draws.length > 0 || answers.some((name) => !(EARLIER_SURFACE_ANSWERS as readonly string[]).includes(name));
      if (!longer || !(error instanceof ControlError) || OWN_FAILURES.has(error.code) || this.state !== 'attaching') throw error;
      this.deps.log(`the engine refused the surface's whole offer (${error.message}); attaching with the earlier one`);
      await uiAttach(client, { ...attach, answers: [...EARLIER_SURFACE_ANSWERS] });
    }
  }

  // The engine's pushes no X1 event carries, as they arrive; while hidden (a prestart's row) nothing is kept or told.
  observe(frame: { type?: unknown; subtype?: unknown }): void {
    if (frame.type !== 'system') return;
    if (frame.subtype === 'ui_placed') {
      const read = SystemUiPlacedFrameSchema.safeParse(frame);
      if (read.success) this.place(read.data.rows.map((row) => ({ plugin: row.plugin, id: row.id, requestId: row.request_id, afterUuid: row.after_uuid ?? null })));
    } else if (frame.subtype === 'ui_notify') {
      const read = SystemUiNotifyFrameSchema.safeParse(frame);
      if (!read.success) return;
      const { plugin, source, title, text, key = null, delay_ms: delay, at } = read.data;
      const now = Date.now();
      const due = at ?? (delay === undefined ? null : now + delay);
      const notification: SurfaceNotification = {
        id: randomUUID(), plugin, source, title, text, key, sentAt: new Date(now).toISOString(),
        dueAt: due === null || !(due > now) ? null : new Date(Math.min(due, now + BOOKED_AHEAD_MS)).toISOString(), untilBack: read.data.until_back === true, rewritten: read.data.rewritten === true,
      };
      this.unclaimed = [...this.unclaimed.filter((held) => key === null || held.source !== source || held.key !== key), notification].slice(-HELD_NOTIFICATIONS);
      this.deps.push?.({ name: 'session.ui.notified', payload: { notification } });
    } else if (frame.subtype === 'ui_notify_cancel') {
      const read = SystemUiNotifyCancelFrameSchema.safeParse(frame);
      if (!read.success) return;
      const { plugin, source, key = null } = read.data;
      this.unclaimed = this.unclaimed.filter((held) => held.source !== source || (key !== null && held.key !== key));
      this.deps.push?.({ name: 'session.ui.notifyCancelled', payload: { plugin, source, key } });
    }
  }

  // The conversation was cleared: its placed rows went with it, which the engine does not say. Told with none held here
  // too: a window may still draw the rows of an engine before this one.
  conversationReset(): void {
    this.place([]);
  }

  private place(rows: PlacedRow[]): void {
    this.rows = rows;
    this.deps.push?.({ name: 'session.ui.placed', payload: { rows } });
  }

  // True for the one caller that is to raise it: two windows, or a window and the menu bar's app, may both be told.
  claim(id: string): boolean {
    const before = this.unclaimed.length;
    this.unclaimed = this.unclaimed.filter((held) => held.id !== id);
    return this.unclaimed.length < before;
  }

  // The session is ending: no later attach is allowed for this process. An in-flight attach already went onto the
  // pipe, so its detach follows it before `end_session`, without waiting for the attach answer's continuation.
  detach(client: ControlClient | null): void {
    const active = this.state === 'attaching' || this.state === 'attached';
    this.state = 'ended';
    if (!active) return;
    if (client) uiDetach(client, { client_id: this.clientId }).catch(() => {}); // the exit is the answer that matters
    this.deps.touch();
  }

  // One of the engine's requests to the surface: held for the renderer, refused at SURFACE_ANSWER_MS.
  accept(req: ControlRequestFrame, respond: (requestId: RequestId, response: unknown) => Promise<void>): void {
    const subtype = req.request.subtype;
    if (!isSurfaceRequest(subtype)) return;
    const requestId = req.request_id as RequestId;
    const timer = setTimeout(() => {
      if (!this.asks.delete(requestId)) return;
      respond(requestId, REFUSALS[subtype]).catch((error: unknown) => this.deps.log(`${subtype} refusal not written: ${error instanceof Error ? error.message : String(error)}`));
    }, this.deps.answerMs ?? SURFACE_ANSWER_MS);
    (timer as { unref?: () => void }).unref?.();
    this.asks.set(requestId, { subtype, timer });
    if (subtype !== 'ui_read_selection' && subtype !== 'ui_view') return; // the others are the normaliser's `plugin.ask`
    const text = (key: string): string | null => (typeof req.request[key] === 'string' ? req.request[key] : null);
    this.deps.push?.({ name: 'session.ui.asked', payload: { requestId, at: new Date().toISOString(), ask: ASK_OF[subtype], plugin: text('plugin'), agentId: text('agent_id'), answersPress: text('answers_press') } });
  }

  // Ticket 851, M2 (D2): a request of a prestart's hidden row, answered at once as one no window took (`copied: false`,
  // an empty box, `filled: false`, `shown: false`, no selection); nothing waits and nothing reaches a window.
  refuse(req: ControlRequestFrame, respond: (requestId: RequestId, response: unknown) => Promise<void>): void {
    const subtype = req.request.subtype;
    if (!isSurfaceRequest(subtype)) return;
    respond(req.request_id as RequestId, REFUSALS[subtype]).catch((error: unknown) => this.deps.log(`${subtype} refusal not written: ${error instanceof Error ? error.message : String(error)}`));
  }

  // The renderer's answer: written once, while the request still waits; an answer of another kind is refused.
  answer(requestId: RequestId, answer: SurfaceAnswer, respond: (requestId: RequestId, response: unknown) => Promise<void>): Promise<'delivered' | 'not_pending'> {
    return this.settle(requestId, answer.ask, wireAnswer(answer), respond);
  }

  // The same for a request `session.ui.asked` carried, and for no other: `ask` is open on the wire.
  async reply(requestId: RequestId, reply: SurfaceReply, respond: (requestId: RequestId, response: unknown) => Promise<void>): Promise<'delivered' | 'not_pending'> {
    if (reply.ask !== 'selection' && reply.ask !== 'view') throw new Error(`a surface's reply answers a selection or a view, not ${reply.ask}`);
    return this.settle(requestId, reply.ask, wireReply(reply), respond);
  }

  private async settle(requestId: RequestId, ask: string, response: Record<string, unknown>, respond: (requestId: RequestId, response: unknown) => Promise<void>): Promise<'delivered' | 'not_pending'> {
    const pending = this.asks.get(requestId);
    if (!pending) return 'not_pending';
    if (ASK_OF[pending.subtype] !== ask) throw new Error(`${pending.subtype} ${requestId} cannot take a ${ask} answer`);
    this.asks.delete(requestId);
    clearTimeout(pending.timer);
    await respond(requestId, response);
    return 'delivered';
  }

  pending(requestId: RequestId): boolean {
    return this.asks.has(requestId);
  }

  // The process is gone: nothing is attached and nothing waits.
  processExited(): void {
    for (const { timer } of this.asks.values()) clearTimeout(timer);
    this.asks.clear();
    this.state = 'ended';
  }
}
