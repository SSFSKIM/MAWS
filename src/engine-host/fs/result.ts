// X10: an occurrence still on the selected branch, or a file that occurrence reports in its own
// conversation's store. The marker alone is untrusted text. No caller-supplied name reaches open().
import { createHash } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize, relative, sep } from 'node:path';
import type { SessionEvent } from '@shared/graph/events';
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

// Reject links below the known store root, even a link into another session on this machine.
// macOS spells the same temporary root /tmp or /private/tmp.
async function filePage(ask: ResultRead, root: string, reported: string): Promise<ResultAnswer> {
  if (!isAbsolute(reported) || normalize(reported) !== reported) return gone;
  const realRoot = await realpath(root);
  const name = basename(reported);
  const { conversation } = ask.of;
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
    const data = await readFully(file, Math.min(ask.length + 3, bytes - offset), offset);
    if (await realpath(path) !== path || identity(await lstat(path, { bigint: true })) !== identity(info) ||
        identity(await file.stat({ bigint: true })) !== identity(info) || data.length !== Math.min(ask.length + 3, bytes - offset)) return changed;
    return page(ask, version, bytes, offset, data);
  } finally {
    await file.close();
  }
}

export async function resultPage(source: PlaceSource, branch: HistoryBranch, ask: ResultRead, paths: StorePaths, transcript: string): Promise<ResultAnswer> {
  const { item } = ask;
  if (ask.branch && ask.branch !== branch.mark) return changed;
  const { index } = source;
  let position: number | undefined;
  if (item.is === 'event') {
    position = index.position(item.event);
    if (position === undefined || !branch.positions.includes(position)) return gone;
  } else {
    // Look only at the index's placement columns. A finished task's notification names its output;
    // before then the shell call's result names both the task and the file.
    position = branch.positions.findLast(p => {
      const fields = index.fields(p);
      if (item.is === 'message') return fields.kind === 'user.message' && fields.messageUuid === item.message;
      if (item.is === 'call') return fields.kind === item.kind && fields.toolUseId === item.toolUseId;
      if (item.is === 'job' && fields.kind === 'task.notification' && fields.taskId === item.taskId &&
          (!item.toolUseId || fields.toolUseId === item.toolUseId)) return true;
      return item.toolUseId !== undefined && fields.kind === 'tool.result' && fields.toolUseId === item.toolUseId;
    });
  }
  if (position === undefined) return gone;
  const rows = new Map<number, SessionEvent>();
  if (!(await source.pages.readAt([position], rows))) return changed;
  const event = rows.get(position);
  if (!event || event.sessionId !== ask.of.conversation || event.agentId !== (ask.agent ?? null)) return gone;
  if (item.is === 'event' || item.is === 'message' || item.is === 'call') {
    if (item.is === 'event' && (event.id !== item.event || !['tool.result', 'tool.use', 'assistant.block.complete', 'user.message', 'subagent.started'].includes(event.kind))) return gone;
    if (item.is === 'message' && (event.kind !== 'user.message' || event.messageUuid !== item.message)) return gone;
    if (item.is === 'call' && (event.kind !== item.kind || event.toolUseId !== item.toolUseId)) return gone;
    const body = Buffer.from(JSON.stringify(event));
    const offset = start(ask, body.length);
    return offset > body.length ? changed : page(ask, hash(body), body.length, offset, body.subarray(offset, offset + ask.length + 3));
  }
  try {
    if (item.is === 'spill') {
      if (event.kind !== 'tool.result' || event.toolUseId !== item.toolUseId || !event.spillPath) return gone;
      return await filePage(ask, dirname(transcript), event.spillPath);
    }
    let path: string | null = null;
    if (event.kind === 'task.notification' && event.taskId === item.taskId) path = event.outputFile;
    if (event.kind === 'tool.result' && (event.structured as { backgroundTaskId?: unknown } | null)?.backgroundTaskId === item.taskId) {
      const content = typeof event.content === 'string' ? event.content : event.content.map(block => block.type === 'text' ? block.text : '').join('');
      path = /Output is being written to: (\S+)/.exec(content)?.[1]?.replace(/\.$/, '') ?? null;
    }
    return path ? await filePage(ask, paths.taskOutput, path) : gone;
  } catch {
    return gone; // no disclosure of paths or errors from an untrusted marker
  }
}
