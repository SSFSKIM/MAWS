// The update of another machine's MAWS in a terminal there, after its question was read (../UpkeepQuestion.tsx; docs/
// doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md, "Where there is no link over SSH"): the line typed, the
// person's Return awaited, and the machine asked what it runs once that has ended. Main is asked before each time it is
// typed. Something else that runs in the machine's setup terminal is left to itself, and the update waits for its end.
//
// The terminal outlives the restart of the MAWS it is reached through, so for a while the machine is silent and what runs
// goes on: no fault, and told as such for no longer than any update's silence is. What came of it is the build the machine
// names once it answers, whatever the terminal shows.
import { useEffect, useRef, useState } from 'react';
import { UNDER_WAY_MS } from '@shared/machine/condition';
import { buildNamed } from '@shared/machine/build';
import type { MachineRef } from '@shared/machine/ref';
import type { UpdateFacts } from '@shared/machine/update';
import { ranWords, terminalAway } from '@shared/machine/update-words';
import { StepMark } from '../../machines-add/StepMark';
import { openDialog } from '../../sessions/dialogs';
import { Sheet } from '../../sessions/Sheet';
import { SECONDARY } from '../../sessions/ui';
import { useTerminals } from '../../stores/terminals';
import { useCondition } from '../condition';
import { MACHINE } from '../copy';
import { checkMachine } from '../presses';
import { READY } from './copy';
import { beginRun, endRun, useSetupRuns } from './run';
import { neverOpened, SetupTerminal } from './SetupTerminal';
import { keepsEscape, tryEvery, useSetup, useSetupClose } from './sheet';

export function UpdateThere({ machine, name, title, lead, facts, line, allowed, onClose }: { machine: MachineRef; name: string; title: string; lead: string | null; facts: UpdateFacts; line: string; allowed(): Promise<boolean>; onClose(): void }) {
  const any = useSetupRuns((s) => s.runs.get(machine));
  const run = any?.press === 'update-maws' ? any : undefined;
  const other = any !== undefined && run === undefined && any.at === 'running' ? any : null;
  const never = useTerminals((s) => run !== undefined && neverOpened(s.terminals.find(({ id }) => id === run.terminal), run.at));
  const elsewhere = useSetupRuns((s) => s.elsewhere.has(machine));
  const found = useCondition(machine);
  const up = found?.condition.phase === 'up';
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  /** An update that is there already, in this window or since an earlier run of the app, is shown and not begun again but by the person. */
  const begin = async (anew = false) => {
    const mine = () => !anew && useSetupRuns.getState().runs.get(machine)?.press === 'update-maws';
    if (mine() || !(await allowed()) || !here.current || mine()) return;
    await beginRun(machine, 'update-maws', line);
  };
  useSetup(machine, true, { taken: () => void begin(), ended: () => void begin() });
  const setup = useSetupClose(machine, name, onClose);
  const close = other === null ? setup.close : onClose; // the other goes on
  const asks = other === null && setup.asks;

  const [lasts, setLasts] = useState(false); // its silence, for longer than a restart's
  if (up && lasts) setLasts(false);
  useEffect(() => {
    if (up) return;
    const timer = setTimeout(() => setLasts(true), UNDER_WAY_MS);
    return () => clearTimeout(timer);
  }, [up]);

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
  const last = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (over) void endRun(machine).then(() => requestAnimationFrame(() => last.current?.focus())); // the keyboard was in the terminal
  }, [over, machine]);

  const at = run?.at;
  const words =
    found === null ? `${MACHINE.gone(name)}.`
    : run?.closing === 'refused' ? READY.notEnded(name)
    : done ? came.words
    : elsewhere ? READY.elsewhere(name)
    : other !== null ? READY.otherRuns(name, other.press)
    : lasts ? `${found.condition.first?.words ?? found.condition.linking ?? READY.waiting(name)}.`
    : !up ? (at === 'running' ? terminalAway(name) : READY.waiting(name))
    : failed ? came.words
    : at === 'ended' ? READY.checking
    : at === 'running' ? READY.running(name)
    : at === 'typed' ? READY.pressReturn
    : at === 'untyped' || never ? null // what to do instead is said beside the line
    : READY.opening;
  const works = !done && (at === 'running' || (at === 'ended' && !failed) || (!up && found !== null));
  return (
    <Sheet title={title} width="w-[min(520px,92vw)]" onClose={close} onEscapeKeyDown={keepsEscape} data-update-there={done ? 'done' : other !== null ? 'other' : (at ?? 'opening')}>
      <div className="flex max-h-[calc(82vh-5.5rem)] flex-col gap-3 text-ui-sm leading-normal">
        <div className="-mx-1 flex min-h-0 flex-col overflow-y-auto px-1">
          {lead !== null && !done && <p className="m-0 mb-3 text-fg-muted">{lead}</p>}
          <div className="flex items-start gap-2">
            {words !== null && <span className="flex h-[1.5em] items-center"><StepMark state={done ? 'done' : failed ? 'failed' : works ? 'running' : 'waiting'} /></span>}
            <p role="status" className="m-0 min-w-0 flex-1 text-fg">{words}</p>
          </div>
          {run !== undefined && <SetupTerminal machine={machine} name={name} again={() => void begin(true)} />}
        </div>
        {asks || (
          <div className="flex items-center justify-end gap-2 text-ui">
            <button ref={last} type="button" className={SECONDARY} onClick={close}>{done ? READY.done : READY.close}</button>
            {other !== null && !done && !elsewhere && <button type="button" className={SECONDARY} onClick={() => openDialog({ kind: 'setUpMachine', machine })}>{READY.showIt}</button>}
            {failed && run?.closing === null && <button type="button" className={SECONDARY} onClick={() => void begin(true)}>{READY.tryAgain}</button>}
          </div>
        )}
      </div>
    </Sheet>
  );
}
