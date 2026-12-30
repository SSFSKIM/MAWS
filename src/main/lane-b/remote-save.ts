// X10. The editor asks for a single ordinary save. Only the final part can write, so a cut can abandon a prefix
// immediately after the grace, but can never turn a missing answer to the final operation into "not saved".
import { sendParts } from '../machines/remote/send-parts';
import { MESSAGE_MAX_BYTES } from '../../../apps/org-protocol/src/index.ts';
import { ipcError } from '@shared/ipc/errors';
import { SAVE_PARTS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import type { CommandName, CommandResult } from '@shared/ipc/schema';
import { FILES_WRITE_MAX_BYTES } from '@shared/ipc/schema/files';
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

  const waiting = setTimeout(pending, pendingMs);
  try {
    const outcome = await sendParts(link, SAVE_PARTS_CAPABILITY, Buffer.from(content), now, part =>
      link.act({ action: `${name}Part`, args: { ...target, part }, requires: SAVE_PARTS_CAPABILITY, executor: 'machine', atOnce: true, sendBy: now() + pendingMs }));
    if (outcome.state === 'refused' && outcome.reason === 'interrupted') return { ok: false, error: ipcError('host_unavailable', `Not saved: the connection to ${link.name} was lost. Save again.`) };
    return outcomeAsResult(name, link.name, outcome);
  } finally {
    clearTimeout(waiting);
  }
}
