// How a session held by a process MAWS does not drive stands (`HeldState`): read from that process's registry record
// and, for a background job, its `state.json`, which the engine rewrites the moment they change.
import type { HeldState } from '@shared/triage/facts';
import type { JobState, LiveSessionRecord } from '@shared/wire/store';

const UNKNOWN: HeldState = { state: 'unknown', since: null, what: null };
const STATES = new Set(['busy', 'shell', 'idle', 'waiting']);
// What the engine writes for a job nobody has given a prompt: it is at rest, and asks nothing.
const NOT_STARTED = 'send a prompt to start';

export function heldState(registry: LiveSessionRecord | null, job: JobState | null): HeldState {
  const status = registry?.status;
  if (registry === null || status === undefined || !STATES.has(status)) return UNKNOWN;
  const state = status as 'busy' | 'shell' | 'idle' | 'waiting';
  const at = registry.statusUpdatedAt;
  const since = typeof at === 'number' && Number.isFinite(at) ? new Date(at).toISOString() : null;
  if (state === 'waiting') return { state, since, what: registry.waitingFor ?? null };
  // The job's turn ended on something only the person can give. A turn that runs again leaves the old words in the file.
  if (state !== 'busy' && job?.tempo === 'blocked' && job.needs !== NOT_STARTED) return { state: 'blocked', since, what: typeof job.needs === 'string' ? job.needs : null };
  return { state, since, what: null };
}
