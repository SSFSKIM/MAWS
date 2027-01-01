// X10: at most one part on its way. A prefix can expire; a possible commit must be asked about.
import { createHash, randomUUID } from 'node:crypto';
import { GRACE_MS } from '@shared/intent/words';
import { MoreSchema, REMOTE_UPLOAD_PART_BYTES, type SavePart } from '@shared/ipc/schema/files';
import type { ActHandle, ActOutcome, RemoteLink } from './link';

/** Time moving bytes doesn't spend reconnect grace. One longer absence ends the whole transfer. */
export function transferGrace(link: RemoteLink, now: () => number) {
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
  const changed = (event: 'lost' | 'current') => {
    if (expired) return;
    if (event === 'lost' && lost === null) {
      lost = link.channelLostAt?.() ?? now();
      const left = GRACE_MS - (now() - lost);
      if (left < 0) return expire();
      timer = setTimeout(expire, left + 1);
    } else if (event === 'current' && lost !== null) {
      if (now() - lost > GRACE_MS) expire();
      clearTimeout(timer);
      lost = null;
      resume?.();
    }
  };
  const off = link.onChannel(changed);
  const unwatch = link.onTransferBreak?.(expire);
  if (link.peerCapabilities() === null) changed('lost');
  return {
    cut,
    get expired() { return expired || (lost !== null && now() - lost > GRACE_MS); },
    get away() { return lost !== null; },
    wait: () => new Promise<void>(resolve => { resume = resolve; }),
    close() { off(); unwatch?.(); clearTimeout(timer); },
  };
}

export async function sendParts(link: RemoteLink, capability: string, body: Buffer, now: () => number, make: (part: SavePart, last: boolean) => ActHandle, mode: 'effect' | 'stage' = 'effect'): Promise<ActOutcome & { interrupted?: true }> {
  const bytes = body.length;
  const id = randomUUID();
  const sha256 = createHash('sha256').update(body).digest('hex');
  const interrupted = { state: 'refused', reason: 'interrupted' } as const;
  const grace = transferGrace(link, now);
  try {
    for (let offset = 0; offset < bytes; ) {
      // The channel can close after settling the prefix but before this continuation runs.
      while (grace.away && !grace.expired) await grace.wait();
      if (grace.expired) return interrupted;
      const peers = link.peerCapabilities();
      if (!peers?.includes(capability) || !peers.includes('rl2.paced')) return { state: 'refused', reason: 'not-offered' };
      const next = Math.min(bytes, offset + REMOTE_UPLOAD_PART_BYTES);
      const part = { id, sha256, bytes, offset, data: body.toString('base64', offset, next) };
      const handle = make(part, next === bytes);
      if (next === bytes) {
        // The commit still needs an answer, but a long interruption cancels any following act (a caption).
        // A content-addressed staging is not the Send. Release its draft on a long cut even while the query continues.
        const answer = await (mode === 'stage' ? Promise.race([handle.outcome, grace.cut]) : handle.outcome);
        if (answer === null) return interrupted;
        return grace.expired ? { ...answer, interrupted: true } : answer;
      }
      const answer = await Promise.race([handle.outcome, grace.cut]);
      if (answer === null || grace.expired || answer.state === 'unknown') return interrupted;
      if (answer.state !== 'done') return answer;
      const more = MoreSchema.safeParse(answer.result);
      if (!more.success || more.data.offset !== next) {
        const result = answer.result as { status?: unknown; ok?: unknown } | null;
        if (result?.status === 'refused' || result?.ok === false) return answer;
        return interrupted;
      }
      offset = next;
    }
    return interrupted;
  } finally {
    grace.close();
  }
}
