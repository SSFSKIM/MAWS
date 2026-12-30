// A message's line, in one place (spec 2026-12-23, bindings 4 and 9): whom it went to or came from, whether it got there,
// and its words without what wraps them. The row, its copy and find read it from here. A message is a SendMessage, one of
// the sminos plugin's MessageAgent, the brief a SpawnThread started a session with, and every message that arrived.
import { peerLabel } from '@shared/engine/peer-envelope';
import { plainPieces, type PlainPiece } from '@shared/owner/plain-line';
import { MESSAGE } from './copy';
import type { MessageParty, Row } from './rows';
import { fateWords, LEAST_FAR, someWords, type FateStep } from '@shared/sessions/fate'; // RW10 G7
import { parseAddress, STEP_OF, type Address } from './sminos';
import type { LinePiece } from './told';

type MessageRow = Extract<Row, { kind: 'agent_message' }>;

/** What a name on the line is, for whoever draws it: the party it names, where it names one. */
export type WhoPiece = LinePiece & { party?: MessageParty };

const plain = (text: string): WhoPiece => ({ text, as: 'plain' });

/** An address as a person says it. */
export function nameOf(address: Address, given: string | null = null): string {
  if (address.kind === 'broadcast') {
    if (address.name === 'here') return 'everyone on this machine';
    if (address.name === 'org') return 'everyone';
    if (address.name === 'log') return 'the log';
    return address.project === null ? 'everyone in this project' : `everyone in ${address.project}`;
  }
  if (address.kind === 'agent' && address.id !== null) return `an agent of ${address.id.slice(0, 8)}`;
  if (address.kind === 'agent' && (address.name === 'main' || address.name === 'parent')) return 'its parent';
  return given ?? address.name ?? address.id?.slice(0, 8) ?? address.agent ?? address.written;
}

/** Everyone the message's line names; one for a message that arrived. */
export function partiesOf(row: MessageRow): MessageParty[] {
  const { peer } = row;
  if (peer?.parties !== undefined) return peer.parties;
  const reached = { delivery: 'sent', why: null } as const;
  if (peer?.sender) return [{ name: peerLabel(peer.sender.address, peer.sender.name), address: peer.sender.session === null ? at(peer.sender.address, peer.sender.name) : `@${peer.sender.session}`, ...reached }];
  if (peer?.recipient) {
    const { address, name } = peer.recipient;
    const delivery = peer.result === 'failed' ? 'failed' : peer.result === 'sent' ? 'sent' : 'unknown';
    return [{ name: peerLabel(address, name), address: at(address, name), delivery, why: peer.result === 'unanswered' ? MESSAGE.unanswered : peer.resultText }];
  }
  const agent = row.flow === 'in' ? row.from : row.to;
  return [{ name: agent?.name ?? row.who ?? (row.direction === 'from_child' && row.flow === 'out' ? 'its parent' : 'an agent'), address: null, ...(agent !== null && { agent }), ...reached }];
}
// What MAWS may know a session by: an address or a name, never a socket's path
const at = (address: string, name: string | null): string | null => (/^[a-z]+:/.test(address) || address === '' ? name : address);

const NAMED = 2;
/** The line's who, with what was done where it is more than a message: "**planner** and **builder**", "Started **x** on studio". */
export function whoOf(row: MessageRow): WhoPiece[] {
  const parties = partiesOf(row);
  const named = parties.length <= NAMED + 1 ? parties : parties.slice(0, NAMED);
  const more = parties.length - named.length;
  const names = named.flatMap((party, i): WhoPiece[] => [
    ...(i === 0 ? [] : [plain(i === named.length - 1 && more === 0 ? ' and ' : ', ')]),
    { text: party.name, as: 'name', party },
  ]);
  if (more > 0) names.push(plain(` and ${more} more`));
  const started = row.peer?.started;
  if (started !== undefined) {
    const verb = started.outcome === 'started' ? 'Started ' : started.outcome === 'accepted' || row.peer?.result === 'pending' ? 'Starting ' : 'Start ';
    return [plain(verb), ...names, ...(started.machine === null ? [] : [plain(` on ${started.machine}`)])];
  }
  return row.report === undefined ? names : [plain('Report from '), ...names];
}

/** How far a message is known to have come to one it names: what was heard of it since, else what its call said at once. */
export const reachOf = (party: MessageParty): FateStep => party.fate?.step ?? STEP_OF[party.delivery];

/** What is to be said of it; null where this machine handed it over, which the call's "sent" says, and while its call still runs (one it is done with is unknown for a reason). */
function sayingOf(party: MessageParty): { text: string; why: string | null } | null {
  const machine = party.machine ?? null;
  if (party.fate !== undefined) {
    const { text, why, twice } = fateWords(party.fate, machine);
    return { text, why: [why, twice].filter((part) => part !== null).join('; ') || null };
  }
  if (party.delivery === 'sent' || (party.delivery === 'unknown' && party.why === null)) return null;
  const { text, why } = fateWords({ step: STEP_OF[party.delivery] }, machine);
  return { text, why: party.why ?? why };
}
/** Why, alone: beside words of the row's own. */
export const whyOf = (party: MessageParty): string | null => sayingOf(party)?.why ?? null;
/** The words beside its name where the message lists everyone it went to; one that failed says why alone, beside its mark. */
export function partyWords(party: MessageParty): string | null {
  const saying = sayingOf(party);
  if (saying === null) return null;
  if (reachOf(party) === 'undelivered') return saying.why ?? saying.text;
  return saying.why === null ? saying.text : `${saying.text}; ${saying.why}`;
}

const alike = (values: readonly (string | null | undefined)[]): boolean => values.every((value) => value === values[0]);
/** Of a message that isn't known to be in the conversation, how far it is known to have come: the least far of those it went to. Null for one that is there, and for one this machine handed over. */
export function deliveryOf(row: MessageRow): { text: string; tone?: 'bad'; why: string | null } | null {
  if (row.flow === 'in' || row.peer === undefined) return null;
  const { started, repaired } = row.peer;
  if (row.peer.result === 'pending') return started === undefined ? { text: MESSAGE.sending, why: null } : null;
  const parties = partiesOf(row);
  const spoken = parties.filter((party) => sayingOf(party) !== null);
  const step = LEAST_FAR.find((far) => spoken.some((party) => reachOf(party) === far));
  if (step === undefined || step === 'entered' || step === 'answered') return null;
  const found = spoken.filter((party) => reachOf(party) === step);
  const lone = found.length === 1 ? found[0]! : null;
  if (step === 'undelivered') {
    const words = started === undefined ? someWords(step) : MESSAGE.notStarted;
    const text = parties.length === 1 ? words : `${found.length} ${words}`;
    const why = lone === null ? null : sayingOf(lone)!.why;
    return repaired === true ? { text: `${text}, ${started === undefined ? MESSAGE.sentLater : MESSAGE.startedLater}`, why } : { text, tone: 'bad', why };
  }
  if (started !== undefined) return { text: MESSAGE.unsure, why: lone?.why ?? null }; // a start names one session
  if (found.length < parties.length) return { text: `${found.length} ${someWords(step)}`, why: lone === null ? null : partyWords(lone) };
  const { why } = sayingOf(found[0]!)!;
  return { text: fateWords({ step }, alike(found.map((party) => party.machine)) ? (found[0]!.machine ?? null) : null).text, why: alike(found.map((party) => sayingOf(party)!.why)) ? why : null };
}

// Who a sent message named, as far as two of them can be told to be one session: by the session (and the subagent of it)
// that its machine says the message was for, or an id in its address; then by its address, an agent of this transcript by
// its task, and by name only what has neither
interface Named { id: string | null; agent: string | null; address: string | null; task: string | null; name: string }
export function namedBy(row: MessageRow, party: MessageParty): Named {
  const native = row.peer?.parties === undefined ? row.peer?.recipient?.address : undefined; // SendMessage's `to`: an address of the engine's, or a name
  const address = native === undefined ? party.address : /^[a-z]+:/.test(native) || native.startsWith('@') ? native : null;
  const at = [party.fate?.to, address].flatMap((one) => (one?.startsWith('@') === true ? [parseAddress(one)] : [])).find(({ id }) => id !== null);
  return { id: at?.id ?? null, agent: at?.agent ?? null, address, task: party.agent?.taskId ?? null, name: party.name.replace(/^@/, '').toLowerCase() };
}
function sameAddress(one: string, other: string): boolean {
  if (!one.startsWith('@') || !other.startsWith('@')) return one === other;
  const [a, b] = [parseAddress(one), parseAddress(other)];
  return a.id === b.id && a.project?.toLowerCase() === b.project?.toLowerCase() && a.name?.toLowerCase() === b.name?.toLowerCase();
}
function sameId(one: string, other: string, named: () => boolean): boolean {
  const [short, long] = [one.toLowerCase(), other.toLowerCase()].sort((x, y) => x.length - y.length) as [string, string];
  return long.startsWith(short) && (short.length >= SHORT_ID || named()); // a pin of a few letters says which of one name
}
const SHORT_ID = 8;
const NO_NAME = /^an agent\b/; // what the line calls one it has no name for
/** Whether two messages are known to have named the same session or agent. One name under two addresses is not, nor is one address that was two sessions'. */
export function sameRecipient(one: Named, other: Named): boolean {
  if (one.id !== null && other.id !== null) {
    const nameIn = ({ address }: Named) => (address === null ? null : (parseAddress(address).name?.toLowerCase() ?? null));
    return one.agent === other.agent && sameId(one.id, other.id, () => nameIn(one) !== null && nameIn(one) === nameIn(other));
  }
  if (one.address !== null || other.address !== null) return one.address !== null && other.address !== null && sameAddress(one.address, other.address);
  if (one.task !== null && other.task !== null) return one.task === other.task;
  return one.name === other.name && !NO_NAME.test(one.name);
}

/** What a session is known by, so that rows naming the same one can find each other. */
export const keysOf = (party: MessageParty): string[] => [party.address, party.agent === undefined ? party.name : party.agent.taskId].filter((key): key is string => key !== null).map((key) => key.replace(/^@/, '').toLowerCase());

const ALONE = /^\s*(?:<([a-z][a-z0-9]*(?:-[a-z0-9]+)+)(?:\s[^<>]*)?\/>|<([a-z][a-z0-9]*(?:-[a-z0-9]+)+)(?:\s[^<>]*)?><\/\2>)[ \t]*\n?/;
const AROUND = /^\s*<([a-z][a-z0-9]*(?:-[a-z0-9]+)+)(?:\s[^<>]*)?>\n?([\s\S]*?)\n?<\/\1>\s*$/;
/** A message's words without the tags a sender's tools put before or around them, which speak to a model. */
export function unwrapped(text: string): string {
  let words = text;
  for (let i = 0; i < 8; i += 1) {
    const next = AROUND.exec(words)?.[2] ?? words.replace(ALONE, '');
    if (next === words || next.trim() === '') break;
    words = next;
  }
  return words === text ? text : words.replace(/^\s*\n/, '');
}

const ADDRESSED = /^\s*(?:@[\w./-]+[,:]?\s+)+(?=\S)/;
/** Its words for the closed row, whose line has already said whom it went to. */
export const withoutAddress = (text: string): string => text.replace(ADDRESSED, '');

const PREVIEWED = 2000; // characters read for their marks: many times what two lines show
const FENCE = /^\s*(?:```|~~~)/;
/** A message's words as its closed row draws them: without the marks Markdown draws with, code told apart as code. */
export function previewOf(text: string): PlainPiece[] {
  const cut = text.length <= PREVIEWED ? -1 : text.indexOf('\n', PREVIEWED);
  const head = cut === -1 ? text.slice(0, text.length <= PREVIEWED ? undefined : PREVIEWED) : text.slice(0, cut);
  if (!/[`*#[>~_-]|^\s*\d+[.)]/m.test(head)) return [{ text, code: false }];
  const pieces: PlainPiece[] = [];
  let fenced = false;
  let first = true;
  for (const line of head.split('\n')) {
    if (FENCE.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (!first) pieces.push({ text: '\n', code: false });
    first = false;
    if (fenced) pieces.push({ text: line, code: true });
    else pieces.push(...plainPieces(line));
  }
  const rest = text.slice(head.length);
  return rest === '' ? pieces : [...pieces, { text: rest, code: false }];
}
