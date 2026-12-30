// The enrollments this Mac began and that aren't over yet (RW11 H3,
// docs/doperpowers/specs/2026-12-30-rw11-h3-enrollment-design.md, "The app"), in `<userData>/org/attempts.json`. An id is
// written before its code is shown, so an app that is closed, quit or killed ends the attempt at its next sign-in
// (enroll.ts, `sweep`) instead of leaving it to hold the machine's name for a day. An id leaves the file once the hub said
// that the attempt is ended or listed, and no signed state that waits lists its key (enroll.ts, `forget`): the signer knows
// by it whose such a state is. A write that fails is its caller's to answer for: no code is shown and no key is approved
// that isn't on disk here. Nothing of the code is here: it was shown once, and only the hub's id names it.
//
// A file that doesn't read is no attempt known: what it named ends by its own time at the hub. Electron-free.
import type { OrgFiles } from './files';

export const OWN_ATTEMPTS_FILE = 'attempts.json';

/** `pub`: the key its machine posted, once this Mac read it, by which the signed state that lists it is known. */
export type OwnAttempt = { id: string; hub: string; name: string; made: string; pub?: string };
type OwnAttemptsFile = { version: 1; attempts: OwnAttempt[] };

export interface OwnAttempts {
  all(): Promise<OwnAttempt[]>;
  add(attempt: OwnAttempt): Promise<void>;
  posted(id: string, pub: string): Promise<void>;
  drop(id: string): Promise<void>;
  /** This Mac's attempt whose machine posted `pub`, as last read or written; null for any other key. */
  byKey(pub: string): OwnAttempt | null;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isAttempt = (value: unknown): value is OwnAttempt =>
  isObject(value) && ['id', 'hub', 'name', 'made'].every((field) => typeof value[field] === 'string') && (value.pub === undefined || typeof value.pub === 'string');

export function createOwnAttempts(deps: { files: Pick<OrgFiles, 'read' | 'write' | 'check'>; log(line: string): void }): OwnAttempts {
  let attempts: OwnAttempt[] = [];
  const log = (line: string) => deps.log(`own attempts: ${line}`);
  let queue: Promise<unknown> = (async () => {
    const raw = await deps.files.read(OWN_ATTEMPTS_FILE);
    if (raw === null) return;
    if (isObject(raw) && raw.version === 1 && Array.isArray(raw.attempts)) attempts = raw.attempts.filter(isAttempt);
    else log(`${OWN_ATTEMPTS_FILE} is not a file of attempts, treated as absent`);
  })().catch((error: unknown) => log(`${OWN_ATTEMPTS_FILE} did not read: ${(error as Error).message}`));

  /** One change, on disk before it resolves or is seen here; a write that failed rejects, and changed nothing. */
  function change(edit: (held: OwnAttempt[]) => OwnAttempt[]): Promise<void> {
    const run = queue.then(async () => {
      const next = edit(attempts);
      if (next === attempts) return;
      const check = await deps.files.check();
      if (check === null || !check.ok) throw new Error(`${OWN_ATTEMPTS_FILE} not written: ${check === null ? 'the directory does not exist' : check.detail}`);
      const file: OwnAttemptsFile = { version: 1, attempts: next };
      await deps.files.write(OWN_ATTEMPTS_FILE, file);
      attempts = next;
    });
    queue = run.catch((error: unknown) => log((error as Error).message));
    return run;
  }

  return {
    all: () => queue.then(() => [...attempts]),
    add: (attempt) => change((held) => [...held.filter((a) => a.id !== attempt.id), attempt]),
    posted: (id, pub) => change((held) => (held.some((a) => a.id === id && a.pub !== pub) ? held.map((a) => (a.id === id ? { ...a, pub } : a)) : held)),
    drop: (id) => change((held) => (held.some((a) => a.id === id) ? held.filter((a) => a.id !== id) : held)),
    byKey: (pub) => attempts.find((a) => a.pub === pub) ?? null,
  };
}
