// A message's line, in one place (spec 2026-12-23, bindings 4 and 9): whom it went to or came from, whether it got there,
// and its words without what wraps them. The row, its copy and find read it from here. A message is a SendMessage, one of
// the sminos plugin's MessageAgent, the brief a SpawnThread started a session with, and every message that arrived.
import { peerLabel } from '@shared/engine/peer-envelope';
import { plainPieces, type PlainPiece } from '@shared/owner/plain-line';
import { MESSAGE } from './copy';
import type { MessageParty, Row } from './rows';
import type { Address } from './sminos';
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

/** Whether it got there, said only where it did not or cannot be told: null for a message that was sent. */
export function deliveryOf(row: MessageRow): { text: string; tone?: 'bad'; why: string | null } | null {
  if (row.flow === 'in' || row.peer === undefined) return null;
  if (row.peer.result === 'pending') return row.peer.started === undefined ? { text: MESSAGE.sending, why: null } : null;
  const parties = partiesOf(row);
  const of = (delivery: MessageParty['delivery']) => parties.filter((party) => party.delivery === delivery);
  const said = (found: MessageParty[], words: string, tone?: 'bad') => ({ text: parties.length === 1 ? words : `${found.length} ${words}`, ...(tone !== undefined && { tone }), why: found.length === 1 ? found[0]!.why : null });
  const failed = of('failed');
  if (failed.length > 0) {
    const words = row.peer.started === undefined ? MESSAGE.failed : MESSAGE.notStarted;
    return row.peer.repaired === true ? said(failed, `${words}, ${row.peer.started === undefined ? MESSAGE.sentLater : MESSAGE.startedLater}`) : said(failed, words, 'bad');
  }
  const unsure = of('unknown').filter((party) => party.why !== null);
  if (unsure.length > 0) return said(unsure, MESSAGE.unsure);
  const held = of('held');
  return held.length > 0 ? said(held, MESSAGE.held) : null;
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
