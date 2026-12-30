// Why a port of another machine could not be opened on this Mac, as `remote.forward.open` answers it (src/main/lane-b): one
// reading for a refused link (the renderer's) and for a tab whose own load needed the port (main's, `BrowserTab.failed`).
import type { IpcError } from '../ipc/errors';

export const FORWARD_REFUSALS = [
  'unreachable', // the machine is not connected
  'grade', // this person may not
  'not-offered', // an older MAWS there
  'cancelled', // the confirmation was
  'unasked', // a page went there by itself, and the port wasn't open
  'unnamed', // a loopback address no port can be opened for (127.0.0.2, app.localhost)
] as const;
export type ForwardRefusal = (typeof FORWARD_REFUSALS)[number];

/** Null: none of these; the error's own message says it. */
export function forwardRefusal(error: Pick<IpcError, 'code' | 'issues'>): ForwardRefusal | null {
  if (error.code === 'host_unavailable') return 'unreachable';
  const refusal = typeof error.issues === 'object' && error.issues !== null ? (error.issues as { refusal?: unknown }).refusal : undefined;
  if (error.code !== 'internal') return null;
  return refusal === 'grade' || refusal === 'not-offered' ? refusal : refusal === 'step-up-cancelled' ? 'cancelled' : null;
}
