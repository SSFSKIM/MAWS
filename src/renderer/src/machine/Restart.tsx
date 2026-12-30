// A restart asked for from a machine's page (docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md; drawing 07):
// the machine is asked what stops, the person reads it by the names this window has, and confirms. A part that has stopped,
// where nothing stops with it and nothing is waited for, is restarted by the one press. What happens is by the machine's
// answer, never by what this page had of it before. Where something else is there by then the question is asked
// anew. What came of it is told by the machine's state, and the words are @shared/machine/restart-words'.
import { useId, useState, type ReactNode } from 'react';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { Fault } from '@shared/machine/condition';
import type { RestartAnswer, RestartPress, StopsAnswer, StopsAsked } from '@shared/machine/press';
import type { MachineRef } from '@shared/machine/ref';
import { CHANGED, questionOf, refusalThere, refusalWords } from '@shared/machine/restart-words';
import { ipc } from '../ipc/client';
import { Sheet, SheetForm } from '../sessions/Sheet';
import { PRIMARY } from '../sessions/ui';
import { useTerminals } from '../stores/terminals';
import { MACHINE } from './copy';
import { chatsHeldOn } from './there';
import { ToDoThere } from './ToDoThere';
import { StopsRow as Row } from './StopsRow';

export const ASKING = MACHINE.asking;
export const RESTART_LABELS: Record<RestartPress, string> = { 'restart-chats': MACHINE.restart.chats, 'restart-terminals': MACHINE.restart.terminals, 'end-older-terminals': MACHINE.restart.older };

async function askStops(machine: MachineRef, press: RestartPress): Promise<StopsAnswer> {
  const chats = chatsHeldOn(machine, useTerminals.getState().terminals);
  const result = await ipc.invoke('machines.stops', { machine, press, ...(chats.length > 0 && { chats }) });
  return result.ok ? result.value : { answered: false, why: 'failed' };
}
async function restart(machine: MachineRef, question: string): Promise<RestartAnswer> {
  const result = await ipc.invoke('machines.restart', { machine, question });
  return result.ok ? result.value : { is: 'refused', why: 'failed' };
}

interface Told { words: string; /** What to do on the machine, where that helps. */ there: Fault['there'] }
interface Open { press: RestartPress; asked: StopsAsked; note: string | null; refused: Told | null; sending: boolean }

export interface Restart {
  /** `fault`: what the press mends; null: nothing is wrong. */
  begin(press: RestartPress, fault: Fault | null): Promise<void>;
  /** The press that is out, before anything is shown for it. */
  going: RestartPress | null;
  /** Why the last one did nothing. */
  told: Told | null;
  dialog: ReactNode;
}

/** `look`: reads the machine again, where it isn't as this page has it. */
export function useRestart({ ref: machine, name }: Pick<MachineState, 'ref' | 'name'>, look: () => Promise<boolean>): Restart {
  const [going, setGoing] = useState<RestartPress | null>(null);
  const [told, setTold] = useState<Told | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const why = (press: RestartPress, reason: string): Told => {
    if (reason === 'nothing') void look();
    return { words: refusalWords(reason, name, press), there: null };
  };
  const refused = (press: RestartPress, reason: string): Told => ({ ...why(press, reason), there: refusalThere(reason, name) });
  /** What stops now, or why nothing can be asked. */
  const ask = async (press: RestartPress): Promise<{ asked: StopsAsked; question: string } | Told> => {
    const asked = await askStops(machine, press);
    if (!asked.answered) return why(press, asked.why);
    return asked.question === null ? why(press, asked.can === 'yes' ? 'failed' : asked.can) : { asked, question: asked.question };
  };
  const begin = async (press: RestartPress, fault: Fault | null) => {
    if (going !== null || open !== null) return;
    setGoing(press);
    setTold(null);
    let found = await ask(press);
    let changed = false;
    if ('asked' in found && fault?.why === 'stopped' && found.asked.stops.length === 0 && found.asked.known.stops && found.asked.quiet !== true) {
      const answer = await restart(machine, found.question);
      if (answer.is !== 'refused') return setGoing(null);
      changed = answer.why === 'changed';
      found = changed ? await ask(press) : refused(press, answer.why);
    }
    setGoing(null);
    if ('asked' in found) setOpen({ press, asked: found.asked, note: changed ? CHANGED : null, refused: null, sending: false });
    else setTold(found);
  };
  const confirm = async (from: Open) => {
    const still = (next: Partial<Open>) => setOpen((now) => (now === null ? null : { ...now, sending: false, ...next })); // it may have been closed meanwhile
    setOpen({ ...from, sending: true, note: null });
    const answer = await restart(machine, from.asked.question!);
    if (answer.is !== 'refused') return setOpen(null);
    if (answer.why === 'step-up-cancelled') return still({ note: refusalWords(answer.why, name, from.press) });
    if (answer.why !== 'changed') return still({ refused: refused(from.press, answer.why) });
    const found = await ask(from.press);
    still('asked' in found ? { asked: found.asked, note: CHANGED } : { refused: found });
  };
  return {
    begin, going, told,
    dialog: open === null ? null : <Question machine={machine} name={name} open={open} onConfirm={() => void confirm(open)} onClose={() => setOpen(null)} />,
  };
}

function Question({ machine, name, open, onConfirm, onClose }: { machine: MachineRef; name: string; open: Open; onConfirm(): void; onClose(): void }) {
  const { press, asked, note, refused, sending } = open;
  const about = useId();
  const { title, lead, stops, goesOn, act } = questionOf(press, name, asked);
  if (refused !== null) {
    return (
      <Sheet title={title} describedBy={about} width="w-[min(480px,92vw)]" onClose={onClose}>
        <SheetForm canSubmit={false} onSubmit={() => {}} submitClass={PRIMARY} cancelLabel={MACHINE.close}>
          <div>
            <p id={about} role="alert" className="m-0 text-fg-muted">{refused.words}</p>
            {refused.there !== null && <ToDoThere {...refused.there} />}
          </div>
        </SheetForm>
      </Sheet>
    );
  }
  return (
    <Sheet title={title} describedBy={about} width="w-[min(480px,92vw)]" onClose={onClose} data-machine-restart={press}>
      {/* the keyboard starts at Cancel where terminals end */}
      <SheetForm focusSubmit={press === 'restart-chats'} canSubmit={!sending} onSubmit={onConfirm} submitLabel={act} submitWait={sending ? (press === 'end-older-terminals' ? MACHINE.ending : MACHINE.restarting) : null} submitClass={PRIMARY}>
        <div id={about}>
          {note !== null && <p role="alert" className="m-0 mb-3 text-fg">{note}</p>}
          {lead !== null && <p className="m-0 mb-3 text-fg-muted">{lead}</p>}
          <Row label={MACHINE.stops} items={asked.stops} machine={machine} more={stops} />
          <Row label={MACHINE.goesOn} items={asked.goesOn} machine={machine} more={goesOn} />
        </div>
      </SheetForm>
    </Sheet>
  );
}
