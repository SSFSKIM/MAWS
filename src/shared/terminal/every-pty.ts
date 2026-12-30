// Every terminal of the pty host, for who speaks for all of them: the output credit, a remote stream, a quit (RW9 F5).
// `pty.list` leaves out those no session has, a chat's that isn't started yet; a pty host from before `pty.all`, which a
// newer `mawsd` adopts while its terminals live, has none of these.
import type { IpcError } from '../ipc/errors';
import { PtyInfoSchema, type PtyHeld, type PtyInfo } from '../ipc/schema/pty';

type Failed = { ok: false; error: IpcError };

export async function everyPty<F extends Failed>(dispatch: (name: 'pty.all' | 'pty.list') => Promise<{ ok: true; value: unknown } | F>): Promise<{ ok: true; ptys: (PtyInfo | PtyHeld)[]; elsewhere: readonly string[] } | F> {
  let answer = await dispatch('pty.all');
  if (!answer.ok && answer.error.code === 'unknown_command') answer = await dispatch('pty.list');
  if (!answer.ok) return answer;
  const { ptys, elsewhere = [] } = answer.value as { ptys: (PtyInfo | PtyHeld)[]; elsewhere?: readonly string[] };
  return { ok: true, ptys: ptys.map(asSessionsHave), elsewhere };
}

// A session's terminal as every reader knows one, whoever had it before.
const SESSIONS = Object.keys(PtyInfoSchema.shape);
const asSessionsHave = (pty: PtyInfo | PtyHeld): PtyInfo | PtyHeld =>
  pty.appSessionId === null ? pty : (Object.fromEntries(Object.entries(pty).filter(([key]) => SESSIONS.includes(key))) as PtyInfo);
