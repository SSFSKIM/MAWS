// The location chip's git facts (C7 execution document, "Composer frame" Location; M4 decisions): C4's `git.watch` on
// mount (its answer is the first status), `git.changed` after, `git.unwatch` on unmount; one watch per composer mount.
// Null until the first answer. W9 (H2): a refused watch is answered too, with C4's reason, so the chip can tell a folder
// that is no repository (no branch label) from one git has not answered yet (sessions/branch-label.ts).
// P5 O6 M4: the directory is the session's machine's, which every call names and whose `git.changed` alone it takes.
// P5 O7 M4: and every call names the session, by which another machine bounds the checkout read (the checkout rule).
// perf-under-load M19 (board 951; docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §7a, DL-53): the
// composer keeps its watch while it is off screen (under a page, in a hidden window), so it says whether it is shown: a
// shown root is re-read on a timer, a root only listed is not. When that changes it watches again with the new flag.
// Landing 3's xhigh review (board 951): the composer holds one installed watch, the last that succeeded for its folder.
// A re-watch gives the installed one back only once it succeeded itself, so the root is never let go between them; one
// that failed leaves the installed watch and its status, with no error drawn over it. A watch that answers once another
// is wanted is given back, unless it is of the wanted folder and none is installed: it holds the root until the wanted
// one answers. A change of folder, or the unmount, gives the installed watch back. A session on another machine is
// watched as shown, once: the flag never crosses a machine link (src/main/lane-b/remote-checkout.ts).
// A watch its machine could not answer is asked again once that machine is heard, as the summary's is (stores/git.ts).
import { useEffect, useRef, useState } from 'react';
import { useShown } from '../../app/shown';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import type { GitStatus } from '@shared/ipc/schema/git';
import { machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../../ipc/client';
import { pathTarget } from '../../ipc/machine';
import { onMachineHeard } from '../../ipc/until-answered';
import { UNANSWERED } from '../../stores/git';
import { sameValue } from '../../stores/same';

export type GitWatch = { status: GitStatus; error: null } | { status: null; error: string };

const CHECKED_AT: ReadonlySet<string> = new Set(['checkedAt']);
// M19: the same answer as held (a status's read time aside, which nothing draws): a watch taken again on return draws nothing
const sameAnswer = (a: GitWatch, b: GitWatch) => a.error === b.error && (a.status === null || b.status === null ? a.status === b.status : sameValue(a.status, b.status, CHECKED_AT));
// M19 (the high review's finding 6): a status read before `seenAt`, the newest read time of the answer held (a watch's
// answer that a `git.changed` overtook)
const older = (seenAt: string | null, next: GitWatch) => seenAt !== null && next.status !== null && next.status.checkedAt < seenAt;

type Held = { machine: MachineRef; directory: string; answer: GitWatch };
// A watch sent: its folder (the machine, the session and the directory, which its call names), its flag, and the client
// it was sent through, which it is given back through.
type Watch = { folder: string; machine: MachineRef; appSessionId: AppSessionId; directory: string; shown: boolean; client: MawsBridge };
const giveBack = (given: Watch) => void given.client.invoke('git.unwatch', { directory: given.directory, shown: given.shown }, pathTarget(given.machine, given.appSessionId));

export function useGitWatch(appSessionId: AppSessionId, directory: string | null, client: MawsBridge = ipc): GitWatch | null {
  const machine = machineOf(appSessionId);
  const [watch, setWatch] = useState<Held | null>(null);
  const hostShown = useShown();
  const shown = machine === client.localMachine ? hostShown : true;
  // the answer drawn (the state's) and the newest read time seen for it: an equal answer read later is not drawn again
  // (the render budget's return) and only its time is kept, so a read older than it does not replace the drawn answer
  const held = useRef<{ drawn: Held; seenAt: string | null } | null>(null);
  // M19: the root the folder's watches found, kept across a re-watch for a change of `shown`, so a `git.changed` told
  // while the new watch is in flight still reaches the composer
  const root = useRef<{ machine: MachineRef; directory: string; repoRoot: string } | null>(null);
  const installed = useRef<Watch | null>(null); // the watch held for the composer, given back once replaced
  const wanted = useRef<Watch | null>(null); // the latest watch sent; null once none is (no folder, or unmounted)
  const unanswered = useRef<(() => void) | null>(null); // asks for the wanted one again, where its machine could not answer
  const answered = (at: { machine: MachineRef; directory: string }, answer: GitWatch) => {
    const now = held.current;
    if (now !== null && now.drawn.machine === at.machine && now.drawn.directory === at.directory) {
      if (older(now.seenAt, answer)) return;
      if (sameAnswer(now.drawn.answer, answer)) return void (now.seenAt = answer.status?.checkedAt ?? now.seenAt);
    }
    const drawn = { ...at, answer };
    held.current = { drawn, seenAt: answer.status?.checkedAt ?? null };
    setWatch(drawn);
  };
  useEffect(() => {
    if (!directory) return;
    return client.on('git.changed', (e, from) => {
      const known = root.current;
      if (known !== null && known.machine === machine && known.directory === directory && from.machine === machine && e.repoRoot === known.repoRoot) answered({ machine, directory }, { status: e.status, error: null });
    });
  }, [machine, directory, client]);
  useEffect(() => {
    const mine: Watch | null = directory ? { folder: `${machine}\n${appSessionId}\n${directory}`, machine, appSessionId, directory, shown, client } : null;
    const before = installed.current;
    if (before !== null && before.folder !== mine?.folder) {
      installed.current = null;
      giveBack(before);
    }
    wanted.current = mine;
    unanswered.current = null;
    if (mine === null) return;
    const ask = () => void client.invoke('git.watch', { directory: mine.directory, shown }, pathTarget(machine, appSessionId)).then((result) => {
      const latest = wanted.current;
      const kept = installed.current;
      if (result.ok) {
        if (latest !== mine && (latest?.folder !== mine.folder || kept !== null)) return giveBack(mine);
        if (kept !== null && kept !== mine) giveBack(kept);
        installed.current = mine;
        root.current = { machine, directory: mine.directory, repoRoot: result.value.repoRoot };
        answered({ machine, directory: mine.directory }, { status: result.value, error: null });
        return;
      }
      // M19 (finding 7): a refusal or a timeout holds nothing to give back
      if (latest !== mine || kept?.folder === mine.folder) return;
      if (UNANSWERED.has(result.error.code)) unanswered.current = ask;
      answered({ machine, directory: mine.directory }, { status: null, error: result.error.message });
    });
    ask();
  }, [machine, appSessionId, directory, client, shown]);
  useEffect(() => onMachineHeard(client, (heard) => {
    if (heard !== machine) return;
    const ask = unanswered.current;
    unanswered.current = null;
    ask?.();
  }), [machine, client]);
  useEffect(
    () => () => {
      wanted.current = unanswered.current = null;
      const given = installed.current;
      installed.current = null;
      if (given !== null) giveBack(given);
    },
    [],
  );
  return watch !== null && watch.machine === machine && watch.directory === directory ? watch.answer : null;
}
