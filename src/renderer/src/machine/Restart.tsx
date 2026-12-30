// A restart asked for from a machine's page (docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md; drawing 07):
// the machine is asked what stops, the person reads it by the names this window has, and confirms. A part that has stopped,
// where nothing stops with it, is restarted by the one press. Where something else is there by then the question is asked
// anew. What came of it is told by the machine's state, and the words are @shared/machine/restart-words'.
import { useId, useState, type ReactNode } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineState } from '@shared/ipc/schema/machines';
import { addressOf, bareOf, isAddress } from '@shared/machine/address';
import type { Fault } from '@shared/machine/condition';
import type { RestartAnswer, RestartPress, StopsAnswer, StopsAsked } from '@shared/machine/press';
import type { MachineRef } from '@shared/machine/ref';
import type { StopsItem } from '@shared/machine/restart';
import { CHANGED, questionOf, refusalWords } from '@shared/machine/restart-words';
import { ipc } from '../ipc/client';
import { Sheet, SheetForm } from '../sessions/Sheet';
import { displayTitle, listedTitle } from '../sessions/title';
import { PRIMARY } from '../sessions/ui';
import { useSessions } from '../stores/sessions';
import { useTerminals } from '../stores/terminals';
import { MACHINE } from './copy';
import { chatsHeldOn } from './there';
import { ToDoThere } from './ToDoThere';

export const ASKING = MACHINE.asking;
export const RESTART_LABELS: Record<RestartPress, string> = { 'restart-chats': MACHINE.restart.chats, 'restart-terminals': MACHINE.restart.terminals, 'end-older-terminals': MACHINE.restart.older };
/** What is mended on the machine itself, so the line to run there is given with the refusal. */
const MENDED_THERE: ReadonlySet<string> = new Set(['no-write', 'older']);

async function askStops(machine: MachineRef, press: RestartPress): Promise<StopsAnswer> {
  const chats = chatsHeldOn(machine, useTerminals.getState().terminals);
  const result = await ipc.invoke('machines.stops', { machine, press, ...(chats.length > 0 && { chats }) });
  return result.ok ? result.value : { answered: false, why: 'unavailable' };
}
async function restart(machine: MachineRef, question: string): Promise<RestartAnswer> {
  const result = await ipc.invoke('machines.restart', { machine, question });
  return result.ok ? result.value : { is: 'refused', why: 'unavailable' };
}

interface Told { words: string; /** The line to run on the machine belongs beside it. */ there: boolean }
interface Open { press: RestartPress; why: Fault['why']; there: Fault['there']; asked: StopsAsked; note: string | null; refused: Told | null; sending: boolean }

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
export function useRestart({ ref: machine, name }: MachineState, look: () => Promise<boolean>): Restart {
  const [going, setGoing] = useState<RestartPress | null>(null);
  const [told, setTold] = useState<Told | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const why = (press: RestartPress, reason: string): Told => {
    if (reason === 'nothing') void look();
    return { words: refusalWords(reason, name, press), there: MENDED_THERE.has(reason) };
  };
  /** What stops now, or why nothing can be asked. */
  const ask = async (press: RestartPress): Promise<{ asked: StopsAsked; question: string } | Told> => {
    const asked = await askStops(machine, press);
    if (!asked.answered) return why(press, asked.why);
    return asked.question === null ? why(press, asked.can === 'yes' ? 'unavailable' : asked.can) : { asked, question: asked.question };
  };
  const begin = async (press: RestartPress, fault: Fault | null) => {
    if (going !== null || open !== null) return;
    setGoing(press);
    setTold(null);
    let found = await ask(press);
    let changed = false;
    if ('asked' in found && fault?.why === 'stopped' && found.asked.stops.length === 0 && found.asked.known.stops) {
      const answer = await restart(machine, found.question);
      if (answer.is !== 'refused') return setGoing(null);
      changed = answer.why === 'changed';
      found = changed ? await ask(press) : why(press, answer.why);
    }
    setGoing(null);
    if ('asked' in found) setOpen({ press, why: fault?.why, there: fault?.there ?? null, asked: found.asked, note: changed ? CHANGED : null, refused: null, sending: false });
    else setTold(found);
  };
  const confirm = async (from: Open) => {
    const still = (next: Partial<Open>) => setOpen((now) => (now === null ? null : { ...now, sending: false, ...next })); // it may have been closed meanwhile
    setOpen({ ...from, sending: true, note: null });
    const answer = await restart(machine, from.asked.question!);
    if (answer.is !== 'refused') return setOpen(null);
    if (answer.why === 'step-up-cancelled') return still({ note: refusalWords(answer.why, name, from.press) });
    if (answer.why !== 'changed') return still({ refused: why(from.press, answer.why) });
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
  const { title, lead, stops, goesOn, others, act } = questionOf(press, open.why, name, asked);
  if (refused !== null) {
    return (
      <Sheet title={title} describedBy={about} width="w-[min(480px,92vw)]" onClose={onClose}>
        <SheetForm canSubmit={false} onSubmit={() => {}} submitClass={PRIMARY} cancelLabel={MACHINE.close}>
          <div>
            <p id={about} role="alert" className="m-0 text-fg-muted">{refused.words}</p>
            {refused.there && open.there !== null && <ToDoThere {...open.there} />}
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
          <p className="m-0 border-t border-border pt-3 text-fg-muted">{others}</p>
        </div>
      </SheetForm>
    </Sheet>
  );
}

function Row({ label, items, machine, more }: { label: string; items: readonly StopsItem[]; machine: MachineRef; more: readonly string[] }) {
  return (
    <div role="group" aria-label={label} className="grid grid-cols-[76px_minmax(0,1fr)] gap-x-3 border-t border-border py-2.5">
      <span className="pt-px text-ui-sm text-fg-muted">{label}</span>
      <div className="min-w-0">
        {items.length > 0 && (
          // a long list is moved through where it stands
          <ul aria-label={label} tabIndex={items.length > 7 ? 0 : undefined} className="m-0 max-h-[156px] list-none overflow-y-auto p-0 outline-focus focus-visible:outline-2">
            {items.map((item, at) => <li key={at} className="py-px text-fg-muted"><Item item={item} machine={machine} /></li>)}
          </ul>
        )}
        {more.map((words) => <p key={words} className={`m-0 text-fg-muted ${items.length > 0 ? 'mt-0.5 text-ui-sm' : 'py-px first:text-fg not-first:text-ui-sm'}`}>{words}</p>)}
      </div>
    </div>
  );
}

/** A name of the machine's, as this window has it; null: it isn't in any list here. */
const useName = (machine: MachineRef, session: string | undefined): { title: string; terminal: boolean } | null => {
  const id = session === undefined ? null : (addressOf(machine, session) as AppSessionId);
  const record = useSessions((s) => (id === null ? undefined : s.records.get(id)));
  const listed = useSessions((s) => (id === null ? undefined : s.listed.get(id)));
  return record === undefined && listed === undefined ? null : { title: record !== undefined ? displayTitle(record) : listedTitle(listed!), terminal: listed?.lane === 'A' };
};
const folderOf = (cwd: string): string => cwd.split('/').filter(Boolean).at(-1) ?? '/';

function Item({ item, machine }: { item: StopsItem; machine: MachineRef }) {
  const session = useName(machine, item.session);
  const info = useTerminals((s) => (item.kind !== 'terminal' ? undefined : s.terminals.find((one) => one.machine === machine && one.ptyId !== null && (isAddress(one.ptyId) ? bareOf(one.ptyId) : one.ptyId) === item.ptyId)));
  const [name, more] =
    item.kind === 'session' ? [session?.title ?? MACHINE.unlisted, session?.terminal === true ? MACHINE.inATerminal : null]
    : item.kind === 'page' ? [MACHINE.aPage, session === null ? null : MACHINE.pageOf(session.title)]
    : info?.title != null ? [info.title, MACHINE.terminalIn(folderOf(item.cwd))]
    : [MACHINE.aTerminal, MACHINE.terminalOf(folderOf(item.cwd), session?.title ?? (item.chat === undefined ? null : MACHINE.notStarted))];
  return <><span className="text-fg">{name}</span>{more !== null && (item.kind === 'page' ? `, ${more}` : ` ${more}`)}</>;
}
