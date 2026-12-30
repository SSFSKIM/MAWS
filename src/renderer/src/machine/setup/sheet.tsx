// What every sheet with a setup terminal does (./run.ts): it takes the machine's setup while it is open, or waits until the
// window that has it is done, and it asks first where closing it would end what runs.
import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import type { MachineRef } from '@shared/machine/ref';
import { SECONDARY } from '../../sessions/ui';
import { READY } from './copy';
import { closeSetup, endRun, openSetup, useSetupRuns } from './run';

/** How often a machine that doesn't answer yet is tried: often while its own looks are, then rarely, and only while the sheet is open. */
export const tryEvery = (waited: number): number => (waited < 60_000 ? 3_000 : 15_000);
/** How long the sheet waits to hear that what runs there was ended: a machine that says nothing is owed the end, and holds nobody up. */
const ENDS_MS = 3_000;

/** Takes the machine's setup from when `able` on. `taken`: after each try to; `ended`: what was sent there has ended. */
export function useSetup(machine: MachineRef, able: boolean, { taken, ended }: { taken?(): unknown; ended?(): void }): void {
  const took = useEffectEvent(() => taken?.());
  const over = useEffectEvent(() => ended?.());
  useEffect(() => {
    if (!able) return;
    const open = () => {
      void openSetup(machine, () => over());
      took();
    };
    open();
    const again = () => useSetupRuns.getState().elsewhere.has(machine) && open(); // the other window may be done with it
    window.addEventListener('focus', again);
    return () => {
      window.removeEventListener('focus', again);
      void closeSetup(machine, { keep: true });
    };
  }, [able, machine]);
}

/** The sheet's own close, and what it asks instead while something runs; null: nothing to ask. */
export function useSetupClose(machine: MachineRef, name: string, onClose: () => void): { close(): void; leave(): void; asks: ReactNode } {
  const run = useSetupRuns((s) => s.runs.get(machine));
  const [asked, setAsked] = useState(false);
  const leave = () => {
    void closeSetup(machine);
    onClose();
  };
  const end = async () => {
    const refused = endRun(machine).then(() => useSetupRuns.getState().runs.get(machine)?.closing === 'refused');
    if (await Promise.race([refused, new Promise<false>((resolve) => setTimeout(resolve, ENDS_MS, false))])) setAsked(false); // its row says so, and it goes on
    else leave();
  };
  return {
    leave,
    close: () => (run?.at === 'running' ? setAsked(true) : leave()),
    asks: asked && run?.at === 'running' && (
      <div role="alert" className="flex flex-wrap items-center justify-end gap-2">
        <span className="min-w-0 flex-1 text-fg">{READY.stillRuns(name)}</span>
        <button type="button" className={SECONDARY} onClick={() => setAsked(false)}>{READY.keep}</button>
        <button type="button" className={SECONDARY} disabled={run.closing === 'going'} onClick={() => void end()}>{READY.endAndClose}</button>
      </div>
    ),
  };
}

/** A key for the program in the terminal is no close of the sheet. */
export const keepsEscape = (event: KeyboardEvent): void => {
  if ((event.target as HTMLElement | null)?.closest?.('[data-setup-terminal]')) event.preventDefault();
};
