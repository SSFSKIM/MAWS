// The bounded part of X9. An edge names a gap in a branch, optionally inside its next event's
// text. At the very end it is still a gap, so asking after it again can read new work.
import { createHash } from 'node:crypto';
import type { SessionEvent } from '@shared/graph/events';
import { pieceText, withPieceText, type HistoryAnswer, type HistoryEdge, type HistoryStretch } from '@shared/graph/history-place';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { HistoryWindowInput } from '@shared/ipc/schema/history';
import type { FileReader } from './chain-follower';
import { jsonFloor } from './follow-index';
import type { HistoryBranch, PlaceSource } from './history-branch';

export type Gap = { at: number; offset: number };
export const gap = (at: number, offset = 0): Gap => ({ at, offset });
const bytes = (item: unknown) => Buffer.byteLength(JSON.stringify(item));

export function encode(branch: string, { at, offset }: Gap): HistoryEdge {
  const b = Buffer.allocUnsafe(8);
  b.writeUInt32BE(at);
  b.writeUInt32BE(offset, 4);
  return (branch + '.' + b.toString('base64url')) as HistoryEdge;
}

export function decode(edge: HistoryEdge, branch: string, count: number): Gap | null {
  if (!edge.startsWith(branch + '.')) return null;
  const b = Buffer.from(edge.slice(branch.length + 1), 'base64url');
  if (b.length !== 8) return null;
  const g = gap(b.readUInt32BE(), b.readUInt32BE(4));
  return encode(branch, g) === edge && (g.at < count || (g.at === count && !g.offset)) ? g : null;
}

const splitPair = (s: string, i: number) => i > 0 && i < s.length && s.charCodeAt(i - 1) >= 0xd800 && s.charCodeAt(i - 1) <= 0xdbff && s.charCodeAt(i) >= 0xdc00 && s.charCodeAt(i) <= 0xdfff;

// At most the ask's worth of text examined. A JSON character costs one to six bytes, not its
// UTF-16 length. Count them directly rather than serialising a 9 MiB prompt on every ask.
function take(s: string, at: number, direction: 1 | -1, budget: number): number {
  let cursor = at;
  while (budget > 0 && (direction === 1 ? cursor < s.length : cursor > 0)) {
    const i = direction === 1 ? cursor : cursor - 1;
    const code = s.charCodeAt(i);
    const pair = code >= 0xd800 && code <= 0xdfff && splitPair(s, cursor + direction);
    const width = pair ? 2 : 1;
    let cost: number;
    if (code < 32) cost = (code >= 8 && code <= 13 && code !== 11) ? 2 : 6;
    else if (code === 34 || code === 92) cost = 2;
    else if (code < 128) cost = 1;
    else if (code < 2048) cost = 2;
    else if (code >= 0xd800 && code <= 0xdfff) cost = pair ? 4 : 6;
    else cost = 3;
    if (cost > budget) break;
    cursor += width * direction;
    budget -= cost;
  }
  return cursor;
}

// The transcript opens an agent by its result's agentId, and names a workflow only from
// the complete launch tuple. An acknowledgement of a background launch isn't a completed report.
function launchOf(value: unknown) {
  if (typeof value !== 'object' || value === null) return null;
  const { agentId, taskId, runId, status, isAsync } = value as Record<string, unknown>;
  const workflow = status === 'async_launched' && typeof taskId === 'string' && typeof runId === 'string';
  if (!workflow && typeof agentId !== 'string') return null;
  return {
    ...(typeof agentId === 'string' && { agentId }),
    ...(status === 'async_launched' && { status }),
    ...(isAsync === true && { isAsync }),
    ...(workflow && { taskId, runId }),
  };
}

// Results and files are named, not pieces of the conversation. Keep their ids and the name
// of a call, but never part of a JSON argument as if it were the whole input.
function withoutPayload(event: SessionEvent): SessionEvent | null {
  switch (event.kind) {
    case 'tool.use': return { ...event, input: {} };
    case 'tool.result': return { ...event, content: '', structured: launchOf(event.structured) };
    case 'assistant.block.complete': {
      const { type, name, id } = event.block;
      return { ...event, block: type === 'tool_use' ? { type, name, id, input: {} } : { type } };
    }
    case 'user.message': return { ...event, content: '', bash: null };
    case 'subagent.started': return { ...event, prompt: null };
    default: return null;
  }
}

export async function placeWindow(source: PlaceSource, list: HistoryBranch, ask: HistoryWindowInput, conversation: SessionId, appSessionId: AppSessionId | null, reader: FileReader): Promise<HistoryAnswer> {
  const { from, maxBytes } = ask;
  const session: HistoryStretch['session'] = ask.ended && 'conversation' in ask.of && ask.of.conversation === conversation
    ? { is: 'ended', at: list.lastMessageAt, title: await list.title(reader) }
    : { is: 'there', appSessionId };
  const { positions, mark, turns } = list;
  const n = positions.length;
  const stale = { is: 'stale' } as const;
  const memo = new Map<number, SessionEvent>();
  const eventAt = async (at: number, step: number) => {
    const p = positions[at]!;
    if (!memo.has(p)) {
      // Share the page cache and the index's joined, checked range reads. Stop a batch before
      // an unrelated large row. The row itself brings all its siblings into the memo.
      const wanted = [];
      let cost = 0;
      for (let i = at; i >= 0 && i < n && wanted.length < 48; i += step) {
        const q = positions[i]!;
        if (memo.has(q)) break;
        const uuid = source.index.sourceOf(q);
        cost += uuid === null ? source.index.formBytes(q) : source.follower.rowOf(uuid)?.length ?? 0;
        if (wanted.length && cost > Math.min(maxBytes * 2, 262144)) break;
        wanted.push(q);
      }
      if (!(await source.pages.readAt(wanted, memo))) return null;
    }
    const event = memo.get(p);
    // Enrich the window's own copy, never the shared page or live stream.
    if ((event?.kind === 'subagent.message' || event?.kind === 'notice.posted') && !event.sourceUuid) {
      const sourceUuid = list.messageAt(p);
      if (sourceUuid) memo.set(p, { ...event, sourceUuid });
    }
    return memo.get(p) ?? null;
  };
  const envelope = (start: Gap, end: Gap): HistoryStretch => ({
    is: 'window', conversation, branch: mark, events: [],
    before: start.at === 0 && !start.offset ? null : encode(mark, start),
    after: encode(mark, end), end: end.at === n,
    session,
  });
  let at: number;
  let offset = 0;
  const backward = 'before' in from || 'end' in from;
  const around = 'around' in from ? from.around : null;
  if ('around' in from) {
    const { message, block, words } = from.around;
    const first = list.messages.get(message);
    if (first === undefined) {
      const why = 'appSessionId' in ask.of ? 'not-here' : list.replaced.has(message) ? 'replaced' : source.index.firstMessage(message) >= 0 ? 'rewound' : 'absent';
      return { is: 'gone', why };
    }
    at = first;
    const row = source.index.sourceOf(positions[first]!);
    let foundWords = false;
    for (let i = first; i < n; i++) {
      const fields = source.index.fields(positions[i]!);
      // One block may also emit a tool.use and a subagent.started before the next block.
      if (fields.messageUuid !== message && source.index.sourceOf(positions[i]!) !== row) break;
      if (fields.messageUuid !== message || (fields.kind !== 'user.message' && fields.kind !== 'assistant.block.complete')) continue;
      const event = await eventAt(i, 1);
      if (!event) return stale;
      if (event.kind === 'user.message') { at = i; break; }
      if (block !== undefined && event.kind === 'assistant.block.complete' && event.blockIndex === block) { at = i; break; }
      if (!foundWords && words && pieceText(event)?.includes(words)) {
        at = i;
        foundWords = true;
      }
      if (block === undefined && (foundWords || !words)) break;
    }
  } else {
    if ('branch' in from && from.branch !== mark) return stale;
    const g = 'end' in from ? gap(n) : decode('on' in from ? from.on : 'before' in from ? from.before : from.after, mark, n);
    if (!g) return stale;
    offset = g.offset;
    at = g.at - ((backward || ('on' in from && g.at === n)) && !offset ? 1 : 0);
    if (at < 0 || at >= n) return envelope(g, g);
  }

  const event = await eventAt(at, backward ? -1 : 1);
  if (!event) return stale;
  const single = envelope(gap(at), gap(at + 1));
  const room = maxBytes - bytes(single);
  const inside = offset ? pieceText(event) : null;
  if (offset && (!inside || offset >= inside.length || splitPair(inside, offset))) return stale;
  if ((offset && !('on' in from)) || jsonFloor(event) > room || bytes(event) > room) {
    const text = inside ?? pieceText(event);
    const attached = event.kind === 'user.message' && Array.isArray(event.content) && event.content.some((b) => b.type !== 'text');
    const image = event.kind === 'user.message' && Array.isArray(event.content) ? event.content.find(b => b.type === 'image') : undefined;
    const data = (image?.source as { data?: unknown } | undefined)?.data;
    const picture = typeof data === 'string' ? Math.max(0, Math.floor(data.length * 3 / 4) - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0)) : undefined;
    // The same id can name a rewrite. Only readers asking for X10 get the payload witness;
    // the previous history schema is strict, also on older app/daemon pairs.
    const payload = !text || attached ? JSON.stringify(event) : null;
    const omitted = payload === null ? undefined : [{ event: event.id, bytes: Buffer.byteLength(payload), ...(ask.results && {
      digest: createHash('sha256').update(payload).digest('hex'), ...(picture !== undefined && { picture }),
    }) }];
    if (!text) {
      const stub = withoutPayload(event);
      if (!stub) return { is: 'unavailable' };
      const answer = { ...single, events: [stub], omitted };
      // Even an id can exceed the budget. Leave the result readable without inventing a shorter id.
      if (stub.kind === 'tool.result' && stub.structured !== null && bytes(answer) > maxBytes) stub.structured = null;
      return answer;
    }
    const stem = withPieceText(event, '');
    // The longest possible envelope for a part, including a non-null edge on each side.
    const budget = maxBytes - bytes({ ...envelope(gap(at, 1), gap(at, 1)), events: [stem], omitted, pieces: [{ event: event.id, from: text.length, to: text.length, of: text.length }] });
    if (budget < 6) return { is: 'unavailable' };
    let start = offset;
    let end: number;
    if (backward) {
      end = offset || text.length;
      start = take(text, end, -1, budget);
    } else {
      let hit = 'on' in from ? offset : around?.words ? text.indexOf(around.words) : -1;
      if (hit < 0 && around?.block && event.kind === 'user.message' && Array.isArray(event.content) && around.block < event.content.length) {
        hit = event.content.slice(0, around.block).reduce((length, b) => length + (b.type === 'text' && typeof b.text === 'string' ? b.text.length : 0), 0);
      }
      if (hit > 0) start = take(text, splitPair(text, hit) ? hit - 1 : hit, -1, Math.floor(budget / 3));
      end = take(text, start, 1, budget);
    }
    return {
      ...envelope(gap(at, start), end === text.length ? gap(at + 1) : gap(at, end)),
      events: [withPieceText(event, text.slice(start, end))],
      pieces: [{ event: event.id, from: start, to: end, of: text.length }], ...(omitted && { omitted }),
    };
  }

  // Grow through the requested turn, and then alternate whole turns on either side.
  // Only the turn we started in can be split. A direction's first event never overlaps its edge.
  let left = at;
  let right = at + 1;
  let used = bytes(event);
  const normal = bytes(envelope(gap(1), gap(n - 1)));
  const fits = (l: number, r: number, size: number) => size + normal - (l === 0 ? encode(mark, gap(0)).length - 2 : 0) - (r === n ? 1 : 0) <= maxBytes;
  async function grow(step: 1 | -1, partial: boolean): Promise<boolean> {
    let l = left;
    let r = right;
    let size = used;
    for (;;) {
      const i = step === 1 ? r : l - 1;
      if (i < 0 || i >= n) return false;
      const e = await eventAt(i, step);
      if (!e) throw new Error('transcript changed');
      if (jsonFloor(e) > maxBytes - size || !fits(Math.min(l, i), Math.max(r, i + 1), size += 1 + bytes(e))) return false;
      l = Math.min(l, i);
      r = Math.max(r, i + 1);
      const done = step === 1 ? r === n || turns.has(r) : !l || turns.has(l);
      if (partial || done) { left = l; right = r; used = size; }
      if (done) return true;
    }
  }
  let earlier = backward || around !== null || 'on' in from;
  let later = !backward;
  if (earlier && !turns.has(left) && left > 0) earlier = await grow(-1, true);
  if (later && !turns.has(right) && right < n) later = await grow(1, true);
  while (earlier || later) {
    if (earlier) earlier = await grow(-1, false);
    if (later) later = await grow(1, false);
  }
  return { ...envelope(gap(left), gap(right)), events: positions.slice(left, right).map(p => memo.get(p)!) };
}
