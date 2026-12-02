// Which holders MAWS can act on: "Take over here" ends an interactive terminal (signalled) or a `--bg` job by the id
// `claude stop` takes; Attach joins a job's process. A job MAWS cannot name is left to "Fork a copy". Board 940
// (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §2 and §6): a job holder with no pid is custody, the
// engine moving the session to its background host before the worker registers; it names no process, so nothing
// attaches to it or takes it over. Imports types alone: the lane A port, desk-web and e2e:remote (through
// `app/session-actions.ts`) read these rules without loading a store.
import type { ForeignHolder, SessionRecord } from '@shared/graph/session';

export const canTakeOver = (holder: ForeignHolder): boolean => holder.kind === 'terminal' || (holder.jobId !== null && holder.pid !== null);
export const canAttach = (holder: SessionRecord['holder']): boolean => holder.kind === 'background_job' && holder.jobId !== null && holder.pid !== null;
