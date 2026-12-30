// Whether a press on another machine may start a session here (RW10 G2; src/shared/sessions/waking.ts). Asked under the
// session's lock, with no process there, before anything of a start has an effect.
import { join } from 'node:path';
import type { SessionRecord } from '@shared/graph/session';
import type { AcquireOutcome } from '@shared/sessions/setup';
import { advancePoint, pointFileName, pointOf, readPointFile } from '@shared/sessions/point';
import type { PressedOn, Undelivered, WakingWhy } from '@shared/sessions/waking';
import { transcriptPathOf } from './context';
import type { Setup } from './setup-steps';

/** Nothing started. An app from before `pressed` shows `message` as it is; a later one words `why` itself. */
export class WakeRefused extends Error {
  constructor(readonly why: WakingWhy) {
    super(why === 'older' ? 'Update MAWS on this Mac to start this session from here: it was stopped, or it ended by itself. Nothing was started.' : `The session was not started (${why}).`);
    this.name = 'WakeRefused';
  }
}

/** Refuses a press on what a person stopped (`resume`: they said to start it), on another conversation, or on one that went on. */
export async function pressedWake(s: Setup, userData: string, record: SessionRecord, pressed: PressedOn, resume: boolean): Promise<void> {
  const { appId, engineSessionId } = record;
  if (engineSessionId === null || engineSessionId !== pressed.conversation) throw new WakeRefused('moved');
  const file = await readPointFile(join(userData, 'engine-host', 'state', pointFileName(appId)));
  const kept = file === null || file === 'unread' || file.read.session !== engineSessionId ? null : file;
  if (kept?.left === 'stopped' && !resume) throw new WakeRefused('stopped');
  const { point } = pressed;
  if (point?.name == null || point.mark === null) return;
  const got = kept === null || kept.open ? null : await advancePoint(await transcriptPathOf(s.env, record.directory, engineSessionId), kept.read);
  const now = got === null ? null : pointOf(got.read, true);
  if (now?.name !== point.name || now.mark !== point.mark) throw new WakeRefused('moved');
}

/** An acquisition's end as what became of the press's words; null: the session is ready for them. */
export function undeliveredOf(outcome: AcquireOutcome): Undelivered | null {
  const no = (why: WakingWhy, said?: string): Undelivered => ({ step: 'undelivered', why, ...(said !== undefined && { said }) });
  switch (outcome.status) {
    case 'ready':
      return null;
    case 'needs_trust':
      return no('trust');
    case 'relay_unreachable':
      return no('relay');
    case 'held':
      return no('elsewhere');
    case 'archived':
      return no('archived');
    case 'missing_directory':
      return no('cwd');
    case 'refused':
      return outcome.reason === 'no_engine_session' ? no('moved') : no('failed', outcome.message);
    case 'invalid':
    case 'failed':
      return no('failed', outcome.message);
  }
}
