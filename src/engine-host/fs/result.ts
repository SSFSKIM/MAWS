// X10: an occurrence still on the selected branch, or a file that occurrence reports in its own
// conversation's store. The marker alone is untrusted text. No caller-supplied name reaches open().
import { createHash } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize, relative, sep } from 'node:path';
import { isPersonsPrompt } from '@shared/engine/persons-message';
import type { SessionEvent } from '@shared/graph/events';
import { LINE_CAP } from '@shared/host/socket-protocol';
import type { ResultAnswer, ResultRead } from '@shared/ipc/schema/history';
import { readFully, utf8Cut } from './artifacts';
import type { PlaceSource, HistoryBranch } from './history-branch';
import type { StorePaths } from './paths';

const gone = { is: 'gone', why: 'absent' } as const;
const changed = { is: 'changed' } as const;
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const identity = (s: BigIntStats) => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':');

function page(ask: ResultRead, version: string, bytes: number, offset: number, data: Buffer): ResultAnswer {
  if (ask.version && ask.version !== version) return changed;
  const first = data.subarray(0, ask.length);
  const cut = offset + first.length < bytes ? utf8Cut(first) : { end: first.length, missing: 0 };
  const body = data.subarray(0, cut.end || first.length + cut.missing);
  return { is: 'part', content: body.toString('utf8'), offset, length: body.length, bytes, version, truncated: offset + body.length < bytes };
}

const start = (ask: ResultRead, bytes: number) => ask.tail ? Math.max(0, bytes - ask.length) : ask.offset;

type Body = { bytes: Buffer; version: string; seen: number };

// One LRU for all active readings. A row can exceed the page cache's charge even when its event
// fits the engine line limit. Keep the encoded bytes, not the row, and never a file's contents.
export class ResultBodies {
  private readonly held = new Map<string, Body>();
  private bytes = 0;

  get(key: string): Body | undefined {
    const body = this.held.get(key);
    if (body) {
      this.held.delete(key);
      this.held.set(key, body);
    }
    return body;
  }

  put(key: string, body: Body): void {
    this.remove(key);
    this.held.set(key, body);
    this.bytes += body.bytes.length;
    while (this.bytes > LINE_CAP || this.held.size > 128) this.remove(this.held.keys().next().value!);
  }

  drop(mark: string): void {
    for (const key of this.held.keys()) if (key.startsWith(mark + ':')) this.remove(key);
  }

  private remove(key: string): void {
    const body = this.held.get(key);
    if (body) {
      this.bytes -= body.bytes.length;
      this.held.delete(key);
    }
  }
}

function bodyPage(ask: ResultRead, { bytes, version }: Body): ResultAnswer {
  if (ask.item.is === 'event' && ask.item.digest && ask.item.digest !== version) return changed;
  const offset = start(ask, bytes.length);
  return offset > bytes.length ? changed : page(ask, version, bytes.length, offset, bytes.subarray(offset, offset + ask.length + 3));
}

// Reject links below the known store root, even a link into another session on this machine.
// macOS spells the same temporary root /tmp or /private/tmp.
async function filePage(ask: ResultRead, root: string, reported: string, conversation: string): Promise<ResultAnswer> {
  if (!isAbsolute(reported) || normalize(reported) !== reported) return gone;
  const realRoot = await realpath(root);
  const name = basename(reported);
  if (basename(conversation) !== conversation || conversation === '.' || conversation === '..') return gone;
  const directory = dirname(reported);
  const under = [root, realRoot].find(base => directory.startsWith(base + sep));
  if (!under) return gone;
  const pieces = relative(under, directory).split(sep);
  if (ask.item.is === 'job') {
    if (pieces.length !== 3 || pieces[1] !== conversation || pieces[2] !== 'tasks' || name !== ask.item.taskId + '.output') return gone;
  } else if (pieces.length !== 2 || pieces[0] !== conversation || pieces[1] !== 'tool-results') return gone;
  const path = join(realRoot, ...pieces, name);
  if (await realpath(path) !== path) return gone;
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat({ bigint: true });
    if (!info.isFile() || info.nlink !== 1n || info.size > BigInt(Number.MAX_SAFE_INTEGER)) return gone;
    const version = hash(path + '\0' + identity(info));
    const bytes = Number(info.size);
    const offset = start(ask, bytes);
    if (offset > bytes || (ask.version && ask.version !== version)) return changed;
    const length = Math.min(ask.length + 3, bytes - offset);
    const data = await readFully(file, length, offset);
    // A fresh tail ends at the size we observed before reading, even if the writer has already
    // appended more. A continuation, like a spill, always names the exact original version.
    const freshTail = ask.item.is === 'job' && ask.tail && !ask.version;
    const stands = (now: BigIntStats) => now.isFile() && now.nlink === 1n && (identity(now) === identity(info) ||
      (freshTail && now.dev === info.dev && now.ino === info.ino && now.size > info.size));
    if (data.length !== length || await realpath(path) !== path || !stands(await lstat(path, { bigint: true }))) return changed;
    const after = await file.stat({ bigint: true });
    if (!stands(after)) return changed;
    // A longer rewrite in place also grows the inode. Confirm the requested range still stands.
    if (after.size > info.size && !data.equals(await readFully(file, length, offset))) return changed;
    return page(ask, version, bytes, offset, data);
  } finally {
    await file.close();
  }
}

export async function resultPage(source: PlaceSource, branch: HistoryBranch, ask: ResultRead, paths: StorePaths, transcript: string, cache: ResultBodies): Promise<ResultAnswer> {
  const { item } = ask;
  if (ask.branch && ask.branch !== branch.mark) return { is: 'stale' };
  const { index } = source;
  const eventPosition = item.is === 'event' ? index.position(item.event) : null;
  if (eventPosition === undefined) return gone;
  const matches = (p: number) => {
    if (item.is === 'event') return eventPosition === p;
    const fields = index.fields(p);
    if (item.is === 'message') return fields.kind === 'user.message' && fields.messageUuid === item.message;
    if (item.is === 'call') return fields.kind === item.kind && fields.toolUseId === item.toolUseId;
    if (item.is === 'spill') return fields.kind === 'tool.result' && fields.toolUseId === item.toolUseId;
    if (item.toolUseId !== undefined && fields.toolUseId !== item.toolUseId) return false;
    return (fields.kind === 'task.notification' && fields.taskId === item.taskId) ||
      (fields.kind === 'tool.result' && fields.backgroundTaskId === item.taskId);
  };
  // A mark belongs to one ordered reading. It survives only appends, so only new matches can
  // change a cached selection. Places rechecks the lease and the file around hits as around misses.
  const seen = branch.positions.length;
  const key = item.is === 'job' || item.is === 'spill' ? null : branch.mark + ':' + hash(JSON.stringify([ask.of.conversation, ask.agent, item, eventPosition]));
  const cached = key && cache.get(key);
  if (cached && !branch.positions.slice(cached.seen).some(matches)) {
    cached.seen = seen;
    return bodyPage(ask, cached);
  }
  const positions = item.is === 'message' ? branch.positions.filter(matches) : [];
  if (item.is !== 'message') {
    const last = branch.positions.findLast(matches);
    if (last === undefined) return gone;
    positions.push(last);
  }
  const first = positions[0];
  if (first === undefined) return gone;
  const rows = new Map<number, SessionEvent>();
  if (!(await source.pages.readAt(positions, rows))) return changed;
  let event = rows.get(first);
  if (item.is === 'message') {
    // A joined prompt and its answer envelopes are separate occurrences under the same UUID.
    event = undefined;
    for (const p of positions) {
      const candidate = rows.get(p);
      if (candidate?.kind !== 'user.message' || candidate.messageUuid !== item.message) return gone;
      if (!isPersonsPrompt(candidate)) continue;
      if (event) return gone;
      event = candidate;
    }
  }
  if (!event || event.sessionId !== ask.of.conversation || event.agentId !== (ask.agent ?? null)) return gone;
  if (item.is === 'event' || item.is === 'message' || item.is === 'call') {
    if (item.is === 'event' && (event.id !== item.event || !['tool.result', 'tool.use', 'assistant.block.complete', 'user.message', 'subagent.started'].includes(event.kind))) return gone;
    if (item.is === 'call' && (event.kind !== item.kind || event.toolUseId !== item.toolUseId)) return gone;
    const bytes = Buffer.from(JSON.stringify(event));
    if (bytes.length > LINE_CAP) return { is: 'unavailable' };
    const body = { bytes, version: hash(bytes), seen };
    if (key && bytes.length > ask.length) cache.put(key, body);
    return bodyPage(ask, body);
  }
  // A continued conversation may keep an agent's own sidecar in the original store. Only the
  // verified host listing can choose that transcript; the caller supplies no path or predecessor.
  const physical = ask.agent ? basename(transcript, '.jsonl') : ask.of.conversation;
  try {
    if (item.is === 'spill') {
      if (event.kind !== 'tool.result' || event.toolUseId !== item.toolUseId || !event.spillPath) return gone;
      return await filePage(ask, dirname(transcript), event.spillPath, physical);
    }
    let path: string | null = null;
    if (event.kind === 'task.notification' && event.taskId === item.taskId) {
      path = event.outputFile;
      if (!path) {
        // A stopped job may have only a partial log. Its notification can omit the original
        // location; use only this very launch, on this branch, with both identities unchanged.
        const tool = event.toolUseId ?? item.toolUseId;
        const launch = branch.positions.findLast(p => {
          if (p >= first) return false;
          const fields = index.fields(p);
          return fields.kind === 'tool.result' && fields.backgroundTaskId === item.taskId && (!tool || fields.toolUseId === tool);
        });
        if (launch === undefined || !(await source.pages.readAt([launch], rows))) return gone;
        event = rows.get(launch);
        if (!event || event.sessionId !== ask.of.conversation || event.agentId !== (ask.agent ?? null)) return gone;
      }
    }
    if (event.kind === 'tool.result' && (event.structured as { backgroundTaskId?: unknown } | null)?.backgroundTaskId === item.taskId) {
      const content = typeof event.content === 'string' ? event.content : event.content.map(block => block.type === 'text' ? block.text : '').join('');
      path = /Output is being written to: (\S+)/.exec(content)?.[1]?.replace(/\.$/, '') ?? null;
    }
    return path ? await filePage(ask, paths.taskOutput, path, physical) : gone;
  } catch {
    return gone; // no disclosure of paths or errors from an untrusted marker
  }
}
