// What is asked before another machine's MAWS is updated or restarted over SSH (drawing 07): from what to what and which way,
// what stops, by name where the machine told it, and what goes on. Where it is done at the machine, the same with the line to
// run there, or, where this Mac may open a terminal on it, a press that types the line there (./setup/UpdateThere.tsx).
// Confirming asks for the device's own confirmation, which is main's; what is begun is told on the machine's page.
import { useEffect, useId, useState } from 'react';
import type { MachineRef } from '@shared/machine/ref';
import { FRESH_MS, restartQuestion, updateQuestion, wayWords } from '@shared/machine/update-words';
import { CHANGED } from '@shared/machine/restart-words';
import { closeDialog } from '../sessions/dialogs';
import { Sheet, SheetForm } from '../sessions/Sheet';
import { PRIMARY } from '../sessions/ui';
import { useMachines } from '../stores/machines';
import { MACHINE } from './copy';
import { openMachine } from './open';
import { canTypeOn } from './setup/may';
import { useSetupRuns } from './setup/run';
import { UpdateThere } from './setup/UpdateThere';
import { StopsRow } from './StopsRow';
import { ToDoThere } from './ToDoThere';
import { askUpdate, begin, ownLine, type UpkeepAsk } from './update';

/** `shows`: asked for away from the machine's page, which is opened as it is begun. */
export function UpkeepQuestion({ machine, name, ask: first, shows }: { machine: MachineRef; name: string; ask: UpkeepAsk; shows: boolean }) {
  const [now, setNow] = useState(Date.now);
  const about = useId();
  const [{ ask, note, refused, sending }, set] = useState<{ ask: UpkeepAsk; note: string | null; refused: string | null; sending: boolean }>({ ask: first, note: null, refused: null, sending: false });
  const still = (next: { ask?: UpkeepAsk; note?: string; refused?: string }) => set((was) => ({ ...was, sending: false, note: null, ...next }));
  const update = ask.act === 'update' ? ask : null;
  const read = update === null ? null : Date.parse(update.facts.asOf);
  useEffect(() => {
    if (read === null) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, read + FRESH_MS - Date.now())); // a sheet that is left open says when it was read
    return () => clearTimeout(timer);
  }, [read]);
  const line = update?.facts.way.by === 'line' ? ownLine() : null;
  const types = useMachines((s) => {
    const entry = s.machines.get(machine);
    return line !== null && entry !== undefined && canTypeOn(entry);
  });
  const [typing, setTyping] = useState(() => useSetupRuns.getState().runs.get(machine)?.press === 'update-maws'); // one that runs already is shown, not asked about again
  const { title, lead, stops, goesOn, asOf, act } = update === null ? restartQuestion(name) : updateQuestion(name, update.facts, Math.max(now, Date.parse(update.facts.asOf)), update.found ?? undefined, types);
  const confirm = async () => {
    set((was) => ({ ...was, sending: true, note: null }));
    const not = await begin(machine, name, ask.act, ask.question!);
    if (not === null) {
      closeDialog();
      if (shows) openMachine(machine);
      return;
    }
    if (not.why === 'not-confirmed') return still({ note: not.words });
    if (not.why !== 'changed' || update === null || update.found !== null) return still({ refused: not.words });
    const again = await askUpdate(machine, name);
    still('ask' in again ? { ask: again.ask, note: CHANGED } : { refused: again.words });
  };
  if (typing && update !== null && line !== null) return <UpdateThere machine={machine} name={name} title={updateQuestion(name, update.facts, now).title} lead={updateQuestion(name, update.facts, now).lead} facts={update.facts} line={line} onClose={closeDialog} />;
  if (refused !== null) {
    return (
      <Sheet title={title} describedBy={about} width="w-[min(480px,92vw)]">
        <SheetForm canSubmit={false} onSubmit={() => {}} submitClass={PRIMARY} cancelLabel={MACHINE.close}>
          <p id={about} role="alert" className="m-0 text-fg-muted">{refused}</p>
        </SheetForm>
      </Sheet>
    );
  }
  const there = update === null || types ? null : wayWords(update.facts.way, name, ownLine());
  return (
    <Sheet title={title} describedBy={about} width="w-[min(480px,92vw)]" data-machine-upkeep-question={ask.act}>
      <SheetForm
        focusSubmit={act !== null}
        canSubmit={!sending}
        onSubmit={() => (types ? setTyping(true) : void confirm())}
        submitLabel={act ?? undefined}
        submitWait={sending ? MACHINE.asking : null}
        submitClass={PRIMARY}
        cancelLabel={act === null ? MACHINE.close : undefined}
      >
        <div>
          <div id={about}>
            {note !== null && <p role="alert" className="m-0 mb-3 text-fg">{note}</p>}
            {lead !== null && <p className="m-0 mb-3 text-fg-muted">{lead}</p>}
            <StopsRow label={MACHINE.stops} items={update?.facts.ends?.stops ?? []} machine={machine} more={stops} />
            <StopsRow label={MACHINE.goesOn} items={update?.facts.ends?.goesOn ?? []} machine={machine} more={goesOn} />
            {asOf !== null && <p className="m-0 border-t border-border pt-2.5 text-ui-sm text-fg-muted">{asOf}</p>}
          </div>
          {there !== null && <ToDoThere {...there} />}
        </div>
      </SheetForm>
    </Sheet>
  );
}
