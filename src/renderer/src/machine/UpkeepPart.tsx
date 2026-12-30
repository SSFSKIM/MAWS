// What is done to a machine's MAWS over SSH from here, on its page (docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-
// design.md; drawing 08): the run as it goes, with SSH's own questions over it and Stop for as long as nothing has begun
// there; what a look found, with the one press that can help; and what became of it all. The run is what this Mac saw, and is
// told where it did nothing; whether something happened there is told by the machine's own word, with its state.
import { useState, type ReactNode } from 'react';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { Condition } from '@shared/machine/condition';
import type { Finding, UpkeepRun } from '@shared/machine/update';
import { endWords, foundWords, helpsAgain, PRESS_LABELS, RUNNING, standsWords, stepsOf } from '@shared/machine/update-words';
import { useShown } from '../app/shown';
import { ChevronDownIcon } from '../app/IconButton';
import { ipc } from '../ipc/client';
import { Question } from '../machines-add/Question';
import { StepMark } from '../machines-add/StepMark';
import { openDialog } from '../sessions/dialogs';
import { PRIMARY, QUIET, SECONDARY } from '../sessions/ui';
import { runOf, useUpkeep } from '../stores/upkeep';
import { MACHINE } from './copy';
import { ToDoThere } from './ToDoThere';
import { begin, failed, openUpdate, updateOffered } from './update';

/** The finding a page shows now: a machine that answers again has nothing left to find out. */
export const useFinding = ({ ref }: MachineState, { phase }: Condition): Finding | null =>
  useUpkeep((s) => {
    const end = runOf(s, ref)?.end;
    return end?.is === 'found' && phase !== 'up' ? end.finding : null;
  });

/** Whether its press can end the silence: an update of a MAWS that runs and answers there doesn't. */
export const helps = (finding: Finding | null): boolean => finding?.press != null && finding.found.is !== 'runs';

/** Whether the update that was refused can be asked for again, which then stands with why it was. */
export const useAgain = ({ ref }: MachineState, { first }: Condition): boolean =>
  useUpkeep((s) => {
    const run = runOf(s, ref);
    return run?.act === 'update' && helpsAgain(run.end) && first?.name !== 'older' && updateOffered(s, ref);
  });

export function UpkeepPart({ entry, condition, now }: { entry: MachineState; condition: Condition; now: number }) {
  const { ref: machine, name, upkeep } = entry;
  const run = useUpkeep((s) => runOf(s, machine));
  const finding = useFinding(entry, condition);
  const again = useAgain(entry, condition);
  const to = upkeep?.to ?? null;
  const going = run !== null && run.end === null;
  const settled = upkeep !== undefined && upkeep.stands !== 'in' && upkeep.stands !== 'unknown';
  // what a later run came to stands in the place of what is over and settled; one that was broken off is what was settled
  const brokenOff = run?.act !== 'look' && run?.end?.is === 'refused' && run.end.why === 'broken-off';
  const answered = settled && brokenOff;
  const end = run === null || answered || (run.act === 'look' && condition.phase === 'up') ? null : endWords(run, name, to);
  const stood = going || (!settled && brokenOff) || (settled && (end !== null || finding !== null)) ? null : standsWords(entry, now);
  const found = finding === null || run === null ? null : foundWords(finding, name, run.host, now, entry.said?.heard?.facts?.platform);
  const running = going ? stepsOf({ ...run, progress: null }, name, to).find(({ state }) => state === 'running')?.words : null;
  const dismiss = () => void ipc.invoke('ssh.upkeep.dismiss', { machine }).then((result) => !result.ok && failed('ssh.upkeep.dismiss', result.error.code));
  const over = end !== null || found !== null || (stood !== null && settled);
  return (
    <>
      <div role="status" className="sr-only">{running}</div>
      {going && <Run run={run} entry={entry} />}
      {(stood !== null || end !== null || found !== null) && (
        <div data-machine-upkeep="" className="mt-4 max-w-[620px] rounded-md border border-border px-3.5 py-3">
          <div role="status" className="flex flex-col gap-1">
            {stood !== null && <p className="m-0 text-fg">{stood}</p>}
            {end !== null && (
              <>
                {end.title !== null && <p className="m-0 font-medium text-fg">{end.title}</p>}
                {end.there === null && <p className={`m-0 ${end.title === null ? 'text-fg' : 'text-fg-muted'}`}>{end.words}</p>}
              </>
            )}
            {found !== null && (
              <>
                {found.there === null && <p className="m-0 text-fg">{found.words}</p>}
                <p className="m-0 text-ui-sm text-fg-muted">{found.asOf}</p>
              </>
            )}
          </div>
          {(end?.there ?? found?.there) != null && <ToDoThere {...(end?.there ?? found!.there)!} />}
          {run?.end?.is === 'refused' && end !== null && run.end.technical !== '' && <Technical text={run.end.technical} />}
          {over && (
            <FindingActs key={finding?.at} entry={entry} finding={finding} again={again}>
              <button type="button" className={QUIET} onClick={dismiss}>{MACHINE.dismiss}</button>
            </FindingActs>
          )}
        </div>
      )}
    </>
  );
}

function Run({ run, entry: { name, upkeep } }: { run: UpkeepRun; entry: MachineState }) {
  const [stopping, setStopping] = useState<number | null>(null);
  const shown = useShown();
  const steps = stepsOf(run, name, upkeep?.to ?? null);
  const title = RUNNING.title(run.act, name);
  // main takes the stop back from who pressed it too; before anything could begin there, nothing else does
  const stops = stopping === run.run || (!run.stoppable && run.step !== 'copying' && run.step !== 'acting');
  const stop = () => {
    setStopping(run.run);
    void ipc.invoke('ssh.upkeep.cancel', { run: run.run }).then((result) => {
      if (!result.ok) failed('ssh.upkeep.cancel', result.error.code);
      if (!result.ok || !result.value.stopped) setStopping(null);
    });
  };
  return (
    <div data-machine-run={run.act} className="mt-4 max-w-[620px]">
      <ol aria-label={title} className="m-0 flex list-none flex-col gap-1.5 p-0 text-ui-sm">
        {steps.map(({ id, state, words }) => (
          <li key={id} data-state={state} aria-current={state === 'running' ? 'step' : undefined} className="flex items-center gap-2">
            <StepMark state={state} />
            <span className={`min-w-0 tabular-nums ${state === 'waiting' ? 'text-fg-muted' : 'text-fg'}`}>{words}</span>
          </li>
        ))}
      </ol>
      <div className="mt-3 flex min-h-8 items-center gap-2 text-ui-sm text-fg-muted">
        {stops ? MACHINE.stopping : run.stoppable ? <button type="button" className={SECONDARY} onClick={stop}>{MACHINE.stop}</button> : RUNNING.noWayBack}
      </div>
      {shown && run.prompt !== null && <Question key={run.prompt.id} of="ssh.upkeep" run={run.run} host={run.host} title={title} prompt={run.prompt} />}
    </div>
  );
}

/** The one press that can help with what was found, or that asks anew for what was refused; what came of it, and what else stands in the row. */
function FindingActs({ entry: { ref: machine, name }, finding, again, children }: { entry: MachineState; finding: Finding | null; again: boolean; children: ReactNode }) {
  const [going, setGoing] = useState(false);
  const [told, setTold] = useState<string | null>(null);
  const press = finding?.press ?? null;
  const go = async () => {
    if (going) return;
    setTold(null);
    if (press === null) {
      setGoing(true);
      setTold(await openUpdate(machine, name));
      return setGoing(false);
    }
    if (press.act !== 'start') return openDialog({ kind: 'upkeep', machine, name, shows: false, ask: press.act === 'update' ? { ...press, found: finding!.found.is } : press });
    setGoing(true);
    const not = await begin(machine, name, 'start', press.question);
    setGoing(false);
    setTold(not?.words ?? null);
  };
  return (
    <div className={`mt-3 flex flex-wrap items-center gap-2 ${press === null && !again ? '-ml-2.5' : ''}`}>
      {press !== null && <button type="button" className={helps(finding) ? PRIMARY : SECONDARY} aria-disabled={going || undefined} onClick={() => void go()}>{going ? MACHINE.asking : PRESS_LABELS[press.act]}</button>}
      {press === null && again && <button type="button" className={SECONDARY} aria-disabled={going || undefined} onClick={() => void go()}>{going ? MACHINE.asking : PRESS_LABELS.update}</button>}
      {children}
      <span role="status" className="text-ui-sm text-fg-muted">{told}</span>
    </div>
  );
}

function Technical({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="-ml-1.5 inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-ui-sm text-fg-muted outline-focus hover:bg-bg-hover hover:text-fg focus-visible:outline-2">
        <ChevronDownIcon className={`size-3 transition-transform motion-reduce:transition-none ${open ? '' : '-rotate-90'}`} />
        {MACHINE.technical}
      </button>
      {open && <pre tabIndex={0} aria-label={MACHINE.technical} className="m-0 mt-1 max-h-40 overflow-auto font-mono text-ui-sm whitespace-pre-wrap text-fg-muted outline-focus select-text focus-visible:outline-2">{text}</pre>}
    </div>
  );
}
