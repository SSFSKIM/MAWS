// X10. The editor asks for a single ordinary save. Only the final part can write, so a cut can abandon a prefix
// immediately after the grace, but can never turn a missing answer to the final operation into "not saved".
import { createHash, randomUUID } from 'node:crypto';
import { MESSAGE_MAX_BYTES } from '../../../apps/org-protocol/src/index.ts';
import { GRACE_MS } from '@shared/intent/words';
import { ipcError } from '@shared/ipc/errors';
import { SAVE_PARTS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { CommandName, CommandResult } from '@shared/ipc/schema';
import { FILES_WRITE_MAX_BYTES, MoreSchema, REMOTE_UPLOAD_PART_BYTES } from '@shared/ipc/schema/files';
import type { RemoteLink } from '../machines/remote/link';
import { outcomeAsResult, refusalResult } from './remote-outcomes';

type Result = CommandResult<CommandName>;
type Save = 'files.write' | 'files.writeOutside' | 'folder.write';
type Fields = Record<string, unknown>;

export async function saveAcross(
  link: RemoteLink, name: Save, fields: Fields, whole: () => Promise<Result>, now: () => number, pendingMs: number, pending: () => void,
): Promise<Result> {
  const { content, ...target } = fields;
  if (typeof content !== 'string' || content.length < (MESSAGE_MAX_BYTES - 65536) / 6 || Buffer.byteLength(JSON.stringify(fields)) <= MESSAGE_MAX_BYTES - 65536) return whole();
  const bytes = Buffer.byteLength(content);
  if (bytes > FILES_WRITE_MAX_BYTES) return { ok: false, error: ipcError('invalid_input', 'content too large') };
  const peers = link.peerCapabilities();
  if (!peers) return refusalResult(name, link.name, 'offline');
  if (!peers.includes(SAVE_PARTS_CAPABILITY) || !peers.includes('rl2.paced')) {
    // The original frame may still fit within the conservative envelope allowance.
    return bytes < MESSAGE_MAX_BYTES && Buffer.byteLength(JSON.stringify(fields)) < MESSAGE_MAX_BYTES ? whole() : refusalResult(name, link.name, 'not-offered');
  }

  const body = Buffer.from(content);
  const id = randomUUID();
  const sha256 = createHash('sha256').update(body).digest('hex');
  const notSaved: Result = { ok: false, error: ipcError('host_unavailable', `Not saved: the connection to ${link.name} was lost. Save again.`) };
  let end!: (result: null) => void;
  const cut = new Promise<null>((resolve) => { end = resolve; });
  let lost: number | null = null;
  let resume: (() => void) | undefined;
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expire = () => {
    expired = true;
    end(null);
    resume?.();
  };
  const off = link.onChannel((event) => {
    if (event === 'lost' && lost === null) {
      lost = now();
      timer = setTimeout(expire, GRACE_MS + 1);
    } else if (event === 'current' && lost !== null) {
      if (now() - lost > GRACE_MS) expire();
      clearTimeout(timer);
      lost = null;
      resume?.();
    }
  });
  const waiting = setTimeout(pending, pendingMs);
  try {
    for (let offset = 0; offset < bytes; ) {
      // The channel can close after settling the prefix but before this continuation runs.
      while (lost !== null && !expired) await new Promise<void>(resolve => { resume = resolve; });
      if (expired) return notSaved;
      const peersNow = link.peerCapabilities();
      if (!peersNow?.includes(SAVE_PARTS_CAPABILITY) || !peersNow.includes('rl2.paced')) return refusalResult(name, link.name, 'not-offered');
      const next = Math.min(bytes, offset + REMOTE_UPLOAD_PART_BYTES);
      const part = { id, sha256, bytes, offset, data: body.toString('base64', offset, next) };
      const handle = link.act({ action: `${name}Part`, args: { ...target, part }, requires: SAVE_PARTS_CAPABILITY, executor: 'machine', atOnce: true, sendBy: now() + pendingMs });
      if (next === bytes) return outcomeAsResult(name, link.name, await handle.outcome);
      const answer = await Promise.race([handle.outcome, cut]);
      if (answer === null || expired) return notSaved;
      if (answer.state !== 'done') return answer.state === 'unknown' ? notSaved : outcomeAsResult(name, link.name, answer);
      const more = MoreSchema.safeParse(answer.result);
      if (!more.success || more.data.offset !== next) {
        if (name === 'folder.write' && (answer.result as { status?: unknown } | null)?.status === 'refused') return outcomeAsResult(name, link.name, answer);
        return { ok: false, error: ipcError('internal', 'Not saved: the machine did not confirm the whole transfer.') };
      }
      offset = next;
    }
    return notSaved;
  } finally {
    off();
    clearTimeout(timer);
    clearTimeout(waiting);
  }
}
