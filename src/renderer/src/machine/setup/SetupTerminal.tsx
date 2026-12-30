// The terminal of a machine's setup, in its row: the emulator, what the person is to do now, and why there is none.
import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import type { MachineRef } from '@shared/machine/ref';
import { useTerminals } from '../../stores/terminals';
import { terminals, type TerminalInfo } from '../../terminal/registry';
import { KeysAway } from '../../tools/terminal/KeysAway';
import { TEXT_ACTION } from '../../settings-tab/parts';
import { READY } from './copy';
import { openSetupLine, useSetupRuns, type RunAt, type TerminalLine } from './run';

/** Whether there is no terminal to use, nor was: it couldn't be opened, or was gone before its first prompt. */
export const neverOpened = (info: TerminalInfo | undefined, at: RunAt | undefined): boolean => (info?.status === 'exited' && info.error !== null) || (at === 'starting' && (info?.status === 'exited' || info?.status === 'lost'));

/** `again`: how one that couldn't be opened is tried again, where that is more than opening it. */
export function SetupTerminal({ machine, name, again }: { machine: MachineRef; name: string; again?(): void }) {
  const run = useStore(useSetupRuns, (s) => s.runs.get(machine));
  return <Terminal run={run} name={name} signIn={run?.press === 'sign-in-claude'} again={again} />;
}

export function LineTerminal({ machine, name, label, line }: { machine: MachineRef; name: string; label: string; line: string }) {
  const [run, show] = useState<TerminalLine>();
  useEffect(() => openSetupLine(machine, label, line, show), [machine, label, line]);
  return <Terminal run={run} name={name} manual />;
}

function Terminal({ run, name, signIn, manual, again }: { run: TerminalLine | undefined; name: string; signIn?: boolean; manual?: boolean; again?(): void }) {
  const id = run?.terminal;
  const info = useTerminals((s) => (id === undefined ? undefined : s.terminals.find((terminal) => terminal.id === id)));
  const surface = useRef<HTMLDivElement>(null);
  const [lift, setLift] = useState(0);
  useEffect(() => {
    if (id === undefined) return;
    terminals.mount(id, surface.current!, { focus: true });
    return () => terminals.unmount(id);
  }, [id]);
  if (run === undefined) return null;
  const never = info !== undefined && neverOpened(info, run.at);
  return (
    <div className="mt-2 flex flex-col gap-1.5" data-setup-terminal={run.at}>
      <div className={`relative h-44 overflow-hidden rounded-sm border border-border bg-[var(--term-bg)] ${never ? 'hidden' : ''}`}>
        <div ref={surface} style={lift > 0 ? { transform: `translateY(-${lift}px)` } : undefined} className="absolute inset-0 isolate overflow-hidden p-1.5" />
        {info?.status === 'running' && (info.keysAway !== null || info.inputRefusal !== null) && <KeysAway info={info} name={name} lift={setLift} see={false} />}
      </div>
      {never && (
        <>
          <p role="alert" className="m-0 text-warning">
            {info.error ?? READY.gone(name)}{' '}
            <button type="button" className={TEXT_ACTION} onClick={() => (again !== undefined ? again() : void terminals.respawn(info.id).catch(() => {}))}>{READY.tryAgain}</button>
          </p>
          {run.line !== '' && <Line words={READY.byHand(name)} line={run.line} />}
        </>
      )}
      {run.at === 'untyped' && <Line words={READY.paste} line={run.line} />}
      {!never && <p className="m-0 text-fg-muted">{manual ? (run.at === 'typed' ? READY.pressReturn : 'When you’re done, use Check again. Closing this terminal stops what’s running.') : signIn ? READY.signIn(name) : READY.terminal(name)}</p>}
    </div>
  );
}

/** A line to run there by hand, with a copy of it. */
export function Line({ words, line }: { words: string; line: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className="mt-1 flex flex-col gap-1" data-setup-line="">
      <p className="m-0 text-fg-muted">{words}</p>
      <div className="flex min-w-0 items-start gap-2">
        <code className="min-w-0 flex-1 rounded-sm border border-border bg-bg-raised px-2 py-1 font-mono text-fg select-all [overflow-wrap:anywhere]">{line}</code>
        <button type="button" className={TEXT_ACTION} onClick={() => void navigator.clipboard.writeText(line).then(() => setCopied(true), () => {})}>{copied ? READY.copied : READY.copy}</button>
      </div>
    </div>
  );
}
