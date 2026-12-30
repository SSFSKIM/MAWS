// The update of another machine's MAWS in a terminal there, after its question was read (../UpkeepQuestion.tsx; docs/
// doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md, "Where there is no link over SSH"): the line typed, the
// person's Return awaited, and the machine asked what it runs once that has ended.
//
// The terminal outlives the restart of the MAWS it is reached through, so for a while the machine is silent and what runs
// goes on: no fault, and told as such for no longer than any update's silence is. What came of it is the build the machine
// names once it answers, whatever the terminal shows.
import { useEffect, useState } from 'react';
import { UNDER_WAY_MS } from '@shared/machine/condition';
import { buildNamed } from '@shared/machine/build';
import type { MachineRef } from '@shared/machine/ref';
import type { UpdateFacts } from '@shared/machine/update';
import { ranWords, terminalAway } from '@shared/machine/update-words';
import { StepMark } from '../../machines-add/StepMark';
import { Sheet } from '../../sessions/Sheet';
import { SECONDARY } from '../../sessions/ui';
import { useCondition } from '../condition';
import { MACHINE } from '../copy';
import { checkMachine } from '../presses';
import { READY } from './copy';
import { beginRun, endRun, useSetupRuns } from './run';
import { SetupTerminal } from './SetupTerminal';
import { keepsEscape, tryEvery, useSetup, useSetupClose } from './sheet';

export function UpdateThere({ machine, name, title, lead, facts, line, onClose }: { machine: MachineRef; name: string; title: string; lead: string | null; facts: UpdateFacts; line: string; onClose(): void }) {
  const run = useSetupRuns((s) => s.runs.get(machine));
  const elsewhere = useSetupRuns((s) => s.elsewhere.has(machine));
  const found = useCondition(machine);
  const up = found?.condition.phase === 'up';
  const begin = () => void beginRun(machine, 'update-maws', line);
  // what runs there already, in this window or since an earlier run of the app, is shown and not begun again
  useSetup(machine, true, { taken: () => !useSetupRuns.getState().runs.has(machine) && begin() });
  const { close, asks } = useSetupClose(machine, name, onClose);

  const [silence, setSilence] = useState<{ since: number; lasts: boolean } | null>(null);
  if (up === (silence !== null)) setSilence(up ? null : { since: Date.now(), lasts: false });
  const since = silence?.since ?? null;
  useEffect(() => {
    if (since === null) return;
    const timer = setTimeout(() => setSilence({ since, lasts: true }), since + UNDER_WAY_MS - Date.now());
    return () => clearTimeout(timer);
  }, [since]);

  // a silent machine's link is asked to try; and once what ran has ended the machine is, until it answered since
  const endedAt = run?.at === 'ended' ? run.endedAt : null;
  const [answeredFor, setAnsweredFor] = useState<number | null>(null);
  useEffect(() => {
    if (up && endedAt === null) return;
    const began = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    const ask = async () => {
      const answered = await checkMachine(machine);
      if (gone) return;
      if (answered) setAnsweredFor(endedAt);
      else timer = setTimeout(() => void ask(), tryEvery(Date.now() - began));
    };
    void ask();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [machine, up, endedAt]);

  const came = ranWords(name, facts, found === null ? null : buildNamed(found.entry));
  const done = up && came.is === 'done';
  const failed = up && !done && endedAt !== null && answeredFor === endedAt;
  const over = done && run !== undefined && run.at !== 'running' && run.closing === null; // the terminal has done its work
  useEffect(() => {
    if (over) void endRun(machine);
  }, [over, machine]);

  const at = run?.at;
  const words =
    found === null ? `${MACHINE.gone(name)}.`
    : run?.closing === 'refused' ? READY.notEnded(name)
    : done ? came.words
    : elsewhere ? READY.elsewhere(name)
    : silence?.lasts === true ? `${found.condition.first?.words ?? found.condition.linking ?? READY.waiting(name)}.`
    : !up ? (at === 'running' ? terminalAway(name) : READY.waiting(name))
    : failed ? came.words
    : at === 'ended' ? READY.checking
    : at === 'running' ? READY.running(name)
    : at === 'typed' ? READY.pressReturn
    : at === 'untyped' ? null // what to do instead is said beside the line
    : READY.opening;
  const works = !done && (at === 'running' || (at === 'ended' && !failed) || (!up && found !== null));
  return (
    <Sheet title={title} width="w-[min(520px,92vw)]" onClose={close} onEscapeKeyDown={keepsEscape} data-update-there={done ? 'done' : (at ?? 'opening')}>
      <div className="flex max-h-[calc(82vh-5.5rem)] flex-col gap-3 text-ui-sm leading-normal">
        <div className="-mx-1 flex min-h-0 flex-col overflow-y-auto px-1">
          {lead !== null && !done && <p className="m-0 mb-3 text-fg-muted">{lead}</p>}
          <div className="flex items-start gap-2">
            {words !== null && <span className="flex h-[1.5em] items-center"><StepMark state={done ? 'done' : failed ? 'failed' : works ? 'running' : 'waiting'} /></span>}
            <p role="status" className="m-0 min-w-0 flex-1 text-fg">{words}</p>
          </div>
          {run !== undefined && <SetupTerminal machine={machine} name={name} />}
        </div>
        {asks || (
          <div className="flex items-center justify-end gap-2 text-ui">
            <button type="button" className={SECONDARY} onClick={close}>{done ? READY.done : READY.close}</button>
            {failed && run?.closing === null && <button type="button" className={SECONDARY} onClick={begin}>{READY.tryAgain}</button>}
          </div>
        )}
      </div>
    </Sheet>
  );
}
