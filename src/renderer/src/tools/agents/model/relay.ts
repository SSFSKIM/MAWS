// The relay's pure half (C8b execution document, Interfaces *The relay*; owner ruling 1 as the review read it; Gate G1
// verdicts (1)-(6); the architect's rulings O1 and O3). The drill-in composer asks the parent, by one `'next'` steer,
// to `SendMessage` the child; three observables are kept apart: (a) the steer answered, (b) the parent's `SendMessage`
// row naming the child, (c) the child's own stream showing the message. On engine 2.1.283 a live child's receipt never
// reaches the wire: its receipt is the `queued_command` attachment in its transcript, which C4 surfaces as a disk-form
// `user.message` once the relay store follows the child (debt wave 4); a resumed child's receipt is its resume start.
import type { SessionEvent } from '@shared/graph/events';
import type { AgentId, AppSessionId, MessageUuid, ToolUseId } from '@shared/graph/ids';
import { isLight } from '@shared/graph/light-event'; // RW5
import { asTyped, NAME_LEFT_OUT, nameSlot, neutraliseGrant, quotesGrant } from '@shared/engine/grant'; // ticket 733a
import { sendMessageOutcome } from '@shared/engine/peer-envelope';
import type { FateStep } from '@shared/sessions/fate'; // RW10 G7
import { parseMessageAgent, sendingTool, STEP_OF, type RecordedRef } from '../../../transcript/model/sminos';
import { RELAY_CONTINUE, RELAY_OPENINGS } from '@shared/maws/relay-text'; // UX wave U6e: the one copy of the form's words the reader claims

export type RelayState =
  | { kind: 'asked'; messageUuid: MessageUuid; sentAt: string; sentSeq: number | null; parentTurnOpenAtSend: boolean; childEndedAt: string | null } // (a) session.steer answered with the uuid; whether the parent had a turn open when it was sent (the line's clause); childEndedAt: the agent turned terminal or exited before the parent forwarded (the line then warns that the forward may resume it)
  | { kind: 'forwarded'; messageUuid: MessageUuid; sentAt: string; toolUseId: ToolUseId; forwardedAt: string; parentRounds: number; childEndedAt: string | null } // (b) the parent's SendMessage tool.use with `to` the agent; stays here for good when no receipt is ever observed; childEndedAt kept from `asked` (a forward to an ended agent resumes it, and its resume start is the receipt)
  | { kind: 'delivered'; deliveredAt: string } // (c) the child's stream shows it; cleared from the store on the next render
  | { kind: 'failed'; message: string }; // session.steer refused (the composer shows it, the draft is kept), or, from `asked`, the engine dropped the steer before starting it (O1)

export interface Relay {
  appSessionId: AppSessionId;
  agentId: AgentId;
  name: string | null; // the sidecar's real `name` or null; the display name (name ?? description) is the view's, not the relay's
  text: string; // what the owner typed, which the child's receipt carries verbatim
  state: RelayState;
}

export const isPending = (state: RelayState) => state.kind === 'asked' || state.kind === 'forwarded';

// R1 routed this wording first time in the idle, busy and foreground cases (verdict (1)). 2.1.283's `Agent` tool takes
// no `name`, so the named clause fires only for a sidecar that carries one.
// Ticket 733a (docs/doperpowers/plans/2026-11-17-ticket-733a-composed-forms.md, Design 3): an agent's name, and a peer's
// name and address, are names a model or another session gave, so each goes by the name's rule: one line, and a name that
// quotes the grant's opening is left out, its clause dropped (a peer is then named by its address). An address that
// quotes the opening refuses the relay: null, which the store shows as the relay's failure (`RELAY_ADDRESS_REFUSED`). The
// person's text is neither framed nor rewritten; the whole passes `neutraliseGrant`, as any text sent as theirs does.
export function relayText(agent: AgentTarget, text: string): string;
export function relayText(target: RelayTarget, text: string): string | null;
export function relayText(agent: RelayTarget, text: string): string | null {
  if (isPeerTarget(agent)) return peerRelayText(agent, text); // E7
  const name = slotted(agent.name);
  return neutraliseGrant(`Relay to agent ${agent.agentId}${name ? ` (named "${name}")` : ''} with SendMessage, verbatim, ${RELAY_CONTINUE}${text}`);
}

/** Ticket 733a (§E): why a relay to a peer whose address quotes the grant's opening is not sent. */
export const RELAY_ADDRESS_REFUSED = "Can't relay to this session: its address reads as a permission grant";

// A name by the name's rule, or null where it is left out (or there is none), its clause then not written
function slotted(name: string | null): string | null {
  if (!name) return null;
  const slot = nameSlot(name);
  return slot === NAME_LEFT_OUT ? null : slot;
}

// Ticket 733a (its document, Design 5 and §D): a relay's text read by its own form, as an edit of its row begins: one of
// the three openings the writer begins with at the text's start, and its closing words after it; `head` is the text up to
// and with those words, MAWS's sentence around the names. Null for any other text.
export function readRelay(text: string): { head: string } | null {
  if (!RELAY_OPENINGS.some((opening) => text.startsWith(opening))) return null;
  const close = text.indexOf(RELAY_CONTINUE);
  return close < 0 ? null : { head: text.slice(0, close + RELAY_CONTINUE.length) };
}

// (b): the parent's own SendMessage (a child's is not the relay) addressed to the agent's id or its real name; the
// description never matches.
export function matchesSendMessage(event: SessionEvent, agent: AgentTarget): boolean;
export function matchesSendMessage(event: SessionEvent, peer: PeerTarget, text: string): boolean; // E7
export function matchesSendMessage(event: SessionEvent, agent: RelayTarget, text?: string): boolean {
  if (event.kind !== 'tool.use' || event.agentId !== null) return false;
  if (isPeerTarget(agent)) return matchesPeerSend(event, agent, text ?? ''); // E7
  if (event.toolName !== 'SendMessage') return false;
  const to = (event.input as { to?: unknown } | null)?.to;
  return to === agent.agentId || (agent.name !== null && to === agent.name);
}

function textOf(content: string | { type: string; [key: string]: unknown }[]): string {
  if (typeof content === 'string') return content;
  return content.map((block) => (block.type === 'text' && typeof block.text === 'string' ? block.text : '')).join('\n');
}

// RW5: what happened while the session's link was lost is told with its long texts cut to a head (`isLight`). One whose
// head and whole length are the typed text's carries it (its length as typed, or with the joiner it was sent with); one too
// short for it does not; of any other nothing is known (null), which is evidence of neither.
function carries(held: string, length: number | null, text: string): boolean | null {
  const [head, typed] = [asTyped(held), asTyped(text)];
  if (head.includes(typed)) return true;
  if (length === null || length < typed.length) return false;
  if (typed.startsWith(head) && (length === typed.length || length === neutraliseGrant(text).length)) return true;
  return length > typed.length ? null : false;
}
/** How long what stood in the event's field was, where it was cut. */
const cutOf = (event: SessionEvent, field: string): number | null => (isLight(event) ? (event.light.find(([at]) => at === field || at.startsWith(`${field}.`))?.[1] ?? null) : null);

// (c): a child `user.message` carrying the text, any origin, live form or disk form (O3: so C4's tracked ask, surfacing
// the `queued_command` attachment as a disk-form message, needs no change here); or the resume start of the agent whose
// `prompt` carries it, the `agent-stopped` route's live receipt (relay-to-child.jsonl seq 548).
// Ticket 733a: matched on the text as sent, which `neutraliseGrant` may have given a joiner: both sides are read as typed.
export function matchesReceipt(event: SessionEvent, relay: Relay): boolean {
  if (event.kind === 'user.message') return event.agentId === relay.agentId && carries(textOf(event.content), cutOf(event, 'content'), relay.text) === true;
  if (event.kind === 'subagent.started') return (event.taskId as string) === relay.agentId && carries(event.prompt ?? '', cutOf(event, 'prompt'), relay.text) === true;
  return false;
}

// A failed relay's text returns to the composer's box when the box is empty, never over a draft typed since (O1).
export function restoreDraft(draft: string, relay: Relay | PeerRelay | undefined): string {
  return relay?.state.kind === 'failed' && draft.trim() === '' ? relay.text : draft;
}

// A parent round is one parent assistant message carrying at least one tool_use block: distinct messageUuid among the
// parent's (agentId null) tool_use block completions with fromSeq < seq < toSeq.
export function parentRoundsBetween(events: SessionEvent[], fromSeq: number, toSeq: number): number {
  const rounds = new Set<string>();
  for (const e of events) {
    if (e.kind !== 'assistant.block.complete' || e.agentId !== null || e.block.type !== 'tool_use' || e.seq === null) continue;
    if (e.seq > fromSeq && e.seq < toSeq) rounds.add(e.messageUuid);
  }
  return rounds.size;
}

// E7 start: the relay to another session (E7 execution document, Design §4; Decision Log 6). The transcript's Reply under
// a message from another session, and its Message on a `ListAgents` row, ask the session by one `'next'` steer to
// `SendMessage` the owner's text to an address: the envelope's `from` (SPEC 38 §38.24.2: copy it as `to`), or the name
// a listing gave. The observables are the agent relay's (the steer answered, the parent's matching SendMessage) and then
// the send's own result: sent, or failed with the engine's message. An agent target is the C8b shape, unchanged (its
// wording and its key are byte for byte today's: `release()` compares the key with the child transcript's).
export type AgentTarget = { kind?: 'agent'; agentId: AgentId; name: string | null };
export interface PeerTarget {
  kind: 'peer';
  address: string; // what SendMessage's `to` gets
  name: string | null; // the sender's name, which the parent may address it by instead
  mode: 'reply' | 'message'; // answering a message, or a new message from a listing row
}
export type RelayTarget = AgentTarget | PeerTarget;
export const isPeerTarget = (target: RelayTarget): target is PeerTarget => target.kind === 'peer';

export type PeerRelayState =
  // reworded (E11 W-D): the steer's own turn sent to the address in other words, and that send's result once answered
  // unsure (RW5): its words came cut, so whether they are the owner's can't be told
  | { kind: 'asked'; messageUuid: MessageUuid; sentAt: string; parentTurnOpenAtSend: boolean; reworded?: { toolUseId: ToolUseId; unsure?: true; outcome: { said: RelayOutcome; at: string } | null } }
  | { kind: 'forwarded'; messageUuid: MessageUuid; sentAt: string; toolUseId: ToolUseId; forwardedAt: string }
  | { kind: 'sent'; sentAt: string; reworded?: true; refs?: RecordedRef[] } // the SendMessage's result said it went (reworded: in the session's own words)
  // RW10 G7: MessageAgent's words prove less than that: the step it is known to have reached, with what they say of it
  | (Extract<RelayOutcome, { kind: 'recorded' }> & { sentAt: string; reworded?: true })
  // the steer refused or dropped, the send answered `success: false` (or an error), or the steer's own turn ended without
  // sending it; `refs` (RW10 G7) where the message stands in a log all the same, by which it can turn out otherwise
  | { kind: 'failed'; message: string; reworded?: true; refs?: RecordedRef[] };

/** What a send's own result says became of it. `recorded`: neither given to the recipient nor known not to be. `refs`: where it stands in the logs, by which a later step of it is found. */
export type RelayOutcome = { kind: 'sent'; refs?: RecordedRef[] } | { kind: 'recorded'; step: FateStep; machine: string | null; why: string | null; refs?: RecordedRef[] } | { kind: 'failed'; message: string; refs?: RecordedRef[] };
/** Where a relay rests once its send was answered. */
export function settledRelay(outcome: RelayOutcome, sentAt: string, reworded: boolean): PeerRelayState {
  if (outcome.kind === 'failed' && outcome.refs === undefined) return outcome;
  return { ...outcome, ...(outcome.kind !== 'failed' && { sentAt }), ...(reworded && { reworded: true as const }) } as PeerRelayState;
}

export interface PeerRelay {
  appSessionId: AppSessionId;
  target: PeerTarget;
  text: string;
  state: PeerRelayState;
}

export const isPeerPending = (state: PeerRelayState) => state.kind === 'asked' || state.kind === 'forwarded';

// M0 ran the reply wording verbatim on the first try (pass3/e7-peer-a seq 160 → 191).
function peerRelayText(target: PeerTarget, text: string): string | null {
  if (quotesGrant(target.address)) return null; // ticket 733a: no relay to such an address
  const address = nameSlot(target.address);
  const name = slotted(target.name);
  const tail = `with ${sendingTool(target.address)}, to: "${address}", sending exactly this text, ${RELAY_CONTINUE}${text}`;
  if (target.mode === 'message') return neutraliseGrant(`Send a message to ${name ?? address} ${tail}`);
  return neutraliseGrant(`Reply to the cross-session message from ${name ? `${name} (${address})` : address} ${tail}`);
}

// The parent's own SendMessage to the address (or the sender's name) whose message carries the owner's text: the
// envelope's trailer tells the agent to answer the same sender on its own (M0 saw it, seq 130), which must not satisfy
// the owner's relay.
function matchesPeerSend(event: Extract<SessionEvent, { kind: 'tool.use' }>, target: PeerTarget, text: string): boolean {
  return sendsToPeer(event, target) && sendCarries(event, text) === true;
}
/** Whether a send's message carries the text; null where it came cut and can't be told (RW5). */
export function sendCarries(event: Extract<SessionEvent, { kind: 'tool.use' }>, text: string): boolean | null {
  const input = (event.input ?? {}) as { message?: unknown; content?: unknown };
  const field = typeof input.message === 'string' ? 'message' : 'content';
  const message = input[field];
  return text !== '' && carries(typeof message === 'string' ? message : '', cutOf(event, `input.${field}`), text); // ticket 733a: as typed, as the receipt
}

// E11 W-D: the parent's own SendMessage to the address (or the sender's name), whatever it carries.
export function sendsToPeer(event: SessionEvent, target: PeerTarget): event is Extract<SessionEvent, { kind: 'tool.use' }> {
  if (event.kind !== 'tool.use' || event.agentId !== null || event.toolName !== sendingTool(target.address)) return false;
  const to = (event.input as { to?: unknown } | null)?.to;
  const reaches = (one: unknown) => one === target.address || (target.name !== null && one === target.name);
  return Array.isArray(to) ? to.some(reaches) : reaches(to);
}

/** What a relayed message's own call says became of it, by the tool that sent it. */
export function relayOutcome(target: PeerTarget, result: Extract<SessionEvent, { kind: 'tool.result' }>): RelayOutcome {
  if (sendingTool(target.address) === 'SendMessage') {
    const outcome = sendMessageOutcome(result);
    return outcome.ok ? { kind: 'sent' } : { kind: 'failed', message: outcome.message };
  }
  const read = parseMessageAgent({ to: target.address, message: '' }, { text: textOf(result.content), isError: result.isError });
  const sent = read?.to[0];
  if (read === null || sent === undefined) return { kind: 'recorded', step: 'unknown', machine: null, why: null };
  const refs = read.refs.length > 0 && { refs: read.refs };
  if (sent.delivery === 'sent') return { kind: 'sent', ...refs };
  if (sent.delivery === 'failed') return { kind: 'failed', message: sent.why ?? 'not delivered', ...refs };
  return { kind: 'recorded', step: STEP_OF[sent.delivery], machine: sent.machine, why: sent.why, ...refs };
}

/** RW10 G7: what a person typed to be sent to the address, where the event is the ask for it (`peerRelayText`'s words); null for any other. */
function askedFor(event: SessionEvent, { address }: PeerTarget): string | null {
  if (event.kind !== 'user.message' || event.agentId !== null) return null;
  const text = textOf(event.content);
  const head = readRelay(text)?.head;
  return head?.endsWith(` with ${sendingTool(address)}, to: "${nameSlot(address)}", sending exactly this text, ${RELAY_CONTINUE}`) === true ? asTyped(text.slice(head.length)) : null;
}
/**
 * RW10 G7: the last reply a person asked for to the address and what its call said, read back from the conversation (in
 * order, the turns still shown), which outlives the store. Null where there is none, and where the last has no answer
 * yet or its words came cut: an earlier one is not in its place.
 */
export function replyIn(turns: readonly { events: readonly SessionEvent[]; state: 'open' | 'closed' }[], target: PeerTarget): Pick<PeerRelay, 'text' | 'state'> | null {
  const own = turns.findLast(({ events }) => events.some((event) => askedFor(event, target) !== null));
  if (own === undefined) return null;
  const at = own.events.findLastIndex((event) => askedFor(event, target) !== null);
  const ask = own.events[at]!;
  const text = askedFor(ask, target)!;
  if (cutOf(ask, 'content') !== null || text === '') return null;
  // the ask may stand in a turn of its own while the session sends from the one it was in
  const since = turns.flatMap(({ events }) => events.filter((event) => Date.parse(event.at) >= Date.parse(ask.at)));
  const verbatim = since.find((event) => event.kind === 'tool.use' && matchesSendMessage(event, target, text));
  const send = verbatim ?? (own.state === 'closed' ? own.events.slice(at + 1).findLast((event) => sendsToPeer(event, target)) : undefined);
  if (send?.kind !== 'tool.use') return null;
  const result = since.find((event) => event.kind === 'tool.result' && event.agentId === null && event.toolUseId === send.toolUseId);
  if (result?.kind !== 'tool.result') return null;
  return { text, state: settledRelay(relayOutcome(target, result), result.at, verbatim === undefined && sendCarries(send, text) !== null) };
}
// E7 end
