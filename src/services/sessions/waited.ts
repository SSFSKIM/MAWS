// What has to hold for an acquisition to launch for a waited message. The last look goes after launch preparation,
// on the no-output retry too. No input can ride with this launch, not even the repair of an earlier rewind.
import { join } from 'node:path';
import type { SessionRecord } from '@shared/graph/session';
import type { WaitedLook } from '@shared/host/op-waited';
import { ENGINE_WAITED_SENDS_CAPABILITY } from '@shared/host/socket-protocol';
import { advancePoint, pointFileName, pointOf, readPointFile, stillAtEnd } from '@shared/sessions/point';
import { WAITS_MS, WAITS_SKEW_MS, type Waited, type WaitedWhy } from '@shared/sessions/waited';
import { hostCall, transcriptPathOf } from './context';
import { holderAuthority } from './holders';
import type { Setup } from './setup-steps';

export async function beforeWake(s: Setup, userData: string, record: SessionRecord, wait: Pick<Waited, 'point' | 'until'>, look: WaitedLook): Promise<() => WaitedWhy | null> {
  const { appId: appSessionId, engineSessionId } = record;
  const moved = () => 'moved' as const;
  if (record.archived || engineSessionId === null) return moved;
  const kept = await readPointFile(join(userData, 'engine-host', 'state', pointFileName(appSessionId)));
  if (!kept || kept === 'unread' || kept.read.session !== engineSessionId) return moved;
  if (kept.left === 'stopped' || kept.left === 'fault') return () => 'stopped';
  if (kept.open || kept.left !== 'rest') return moved;
  if (!(await s.hostLists(ENGINE_WAITED_SENDS_CAPABILITY))) return () => 'again';
  const queue = await hostCall(s.dispatch, 'session.queue.list', { appSessionId }).catch(() => null);
  if (!queue || queue.paused || queue.entries.length || queue.steers?.length) return moved;
  const pending = await s.rewinds.pending(appSessionId);
  if (pending()) return moved;
  const path = await transcriptPathOf(s.env, record.directory, engineSessionId);
  const got = await advancePoint(path, kept.read);
  if (!got || got.read.file === '') return moved;
  const point = pointOf(got.read, true);
  if (point.name !== wait.point.name || point.mark !== wait.point.mark) return moved;
  const stands = await look();
  const holder = await holderAuthority({ dispatch: s.dispatch, sessions: s.sessions }, { appSessionId, engineSessionId });
  if (holder.live !== 'none') return holder.live === 'self' ? () => 'again' : moved;
  return () => {
    const now = Date.now();
    if (wait.until <= now || wait.until > now + WAITS_MS + WAITS_SKEW_MS) return 'late';
    const current = s.sessions.get(appSessionId);
    if (current?.engineSessionId !== engineSessionId || current.archived || pending() || !stillAtEnd(path, got.read)) return 'moved';
    return stands();
  };
}
