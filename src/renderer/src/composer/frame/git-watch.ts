// The location chip's git facts (C7 execution document, "Composer frame" Location; M4 decisions): C4's `git.watch` on
// mount (its answer is the first status), `git.changed` after, `git.unwatch` on unmount; one watch per composer mount.
// Null until the first answer. W9 (H2): a refused watch is answered too, with C4's reason, so the chip can tell a folder
// that is no repository (no branch label) from one git has not answered yet (sessions/branch-label.ts).
// P5 O6 M4: the directory is the session's machine's, which every call names and whose `git.changed` alone it takes.
// P5 O7 M4: and every call names the session, by which another machine bounds the checkout read (the checkout rule).
// perf-under-load M19 (board 951; docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §7a, DL-53): the
// composer keeps its watch while it is off screen (under a page, in a hidden window), so it says whether it is shown: a
// shown root is re-read on a timer, a root only listed is not. When that changes it watches again with the new flag
// before giving back the old watch, so the root is never let go between them; the new watch's answer is its status.
import { useEffect, useRef, useState } from 'react';
import { useShown } from '../../app/shown';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import type { GitStatus } from '@shared/ipc/schema/git';
import { machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../../ipc/client';
import { pathTarget } from '../../ipc/machine';
import { sameValue } from '../../stores/same';

export type GitWatch = { status: GitStatus; error: null } | { status: null; error: string };

const CHECKED_AT: ReadonlySet<string> = new Set(['checkedAt']);
// M19: the same answer as held (a status's read time aside, which nothing draws): a watch taken again on return draws nothing
const sameAnswer = (a: GitWatch, b: GitWatch) => a.error === b.error && (a.status === null || b.status === null ? a.status === b.status : sameValue(a.status, b.status, CHECKED_AT));
// M19 (the high review's finding 6): a status read before the one held (a watch's answer that a `git.changed` overtook)
const older = (held: GitWatch, next: GitWatch) => held.status !== null && next.status !== null && next.status.checkedAt < held.status.checkedAt;

type Held = { machine: MachineRef; directory: string; answer: GitWatch };

export function useGitWatch(appSessionId: AppSessionId, directory: string | null, client: MawsBridge = ipc): GitWatch | null {
  const machine = machineOf(appSessionId);
  const [watch, setWatch] = useState<Held | null>(null);
  const shown = useShown();
  // M19: the root the folder's watches found, kept across a re-watch for a change of `shown`, so a `git.changed` told
  // while the new watch is in flight still reaches the composer
  const root = useRef<{ machine: MachineRef; directory: string; repoRoot: string } | null>(null);
  // M19: the latest watch sent, so a watch given back for a flag change waits until the next one of its folder answered
  const latest = useRef<{ key: string; landed: Promise<unknown> } | null>(null);
  const answered = (at: { machine: MachineRef; directory: string }, answer: GitWatch) =>
    setWatch((held) => (held !== null && held.machine === at.machine && held.directory === at.directory && (sameAnswer(held.answer, answer) || older(held.answer, answer)) ? held : { ...at, answer }));
  useEffect(() => {
    if (!directory) return;
    return client.on('git.changed', (e, from) => {
      const known = root.current;
      if (known !== null && known.machine === machine && known.directory === directory && from.machine === machine && e.repoRoot === known.repoRoot) answered({ machine, directory }, { status: e.status, error: null });
    });
  }, [machine, directory, client]);
  useEffect(() => {
    if (!directory) return;
    let live = true;
    const key = `${machine}\n${appSessionId}\n${directory}`;
    // M19 (finding 7): whether this watch holds anything to give back; a refusal or a timeout holds nothing
    const landed = client.invoke('git.watch', { directory, shown }, pathTarget(machine, appSessionId)).then((result) => {
      if (live) {
        if (!result.ok) answered({ machine, directory }, { status: null, error: result.error.message });
        else {
          root.current = { machine, directory, repoRoot: result.value.repoRoot };
          answered({ machine, directory }, { status: result.value, error: null });
        }
      }
      return result.ok;
    });
    latest.current = { key, landed };
    return () => {
      live = false;
      // Main acquires ownership only after its asynchronous repository reads; release cannot overtake that acquire. M19: the
      // watch that replaces this one for the same folder (a flag change) is answered first, read once this one has been
      const replaced = () => (latest.current !== null && latest.current.key === key ? latest.current.landed : undefined);
      void landed.then(async (held) => {
        await replaced();
        if (held) await client.invoke('git.unwatch', { directory, shown }, pathTarget(machine, appSessionId));
      });
    };
  }, [machine, appSessionId, directory, client, shown]);
  return watch !== null && watch.machine === machine && watch.directory === directory ? watch.answer : null;
}
