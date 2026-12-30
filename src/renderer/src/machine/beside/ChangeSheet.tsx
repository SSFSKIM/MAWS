// What is asked before another machine's setup is changed from here (RW10 G11, P2; drawing 04), for the whole list and for
// one row alike: the machine by its name, each thing with what of it runs there, and one button. The list is main's
// (src/main/machines/setups.ts), made from the look on the page, so what is ticked here is what goes.
import { useId, useState, type ReactNode } from 'react';
import type { ListAnswer, Listed, Thing } from '@shared/customized/list';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../../ipc/client';
import { Sheet, SheetForm } from '../../sessions/Sheet';
import { CHOICE, DANGER, PRIMARY } from '../../sessions/ui';
import { askedOf, CHANGE, lineOf, nameOf, whyNot } from './change-words';

type List = Extract<ListAnswer, { is: 'list' }>;
interface Open { of: Thing | null; list: List; ticked: ReadonlySet<number>; note: string | null; sending: boolean }
export interface Change {
  /** `agreed`: the digest of the command that the thing's marketplace asks to run. */
  begin(of: Thing | null, agreed?: string): Promise<void>;
  /** A list is being made. */
  making: boolean;
  /** Why there is none. */
  told: string | null;
  dialog: ReactNode;
}

/** `look`: when what the page shows was read. `again`: looks once more and says when. `sent`: it left. */
export function useChange({ machine, name, look, again, sent }: { machine: MachineRef; name: string; look: string | null; again(): Promise<string | null>; sent(): void }): Change {
  const [making, setMaking] = useState(false);
  const [told, setTold] = useState<string | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const ask = async (at: string | null, of: Thing | null, agreed: string | undefined): Promise<ListAnswer | null> => {
    if (at === null) return null;
    const answer = await ipc.invoke('customization.list', { machine, look: at, ...(of !== null && { of }), ...(agreed !== undefined && { agreed }) });
    return answer.ok ? answer.value : null;
  };
  const begin: Change['begin'] = async (of, agreed) => {
    if (making || open !== null) return;
    setMaking(true);
    setTold(null);
    let list = await ask(look, of, agreed);
    if (list?.is === 'none' && list.why === 'look') list = await ask(await again(), of, agreed); // another window looked since
    setMaking(false);
    if (list?.is === 'list') setOpen({ of, list, ticked: new Set(list.things.filter((each) => each.ticked).map(({ at }) => at)), note: null, sending: false });
    else setTold(whyNot(list?.why ?? 'failed', name));
  };
  const confirm = async (from: Open) => {
    setOpen({ ...from, sending: true, note: null });
    const answer = await ipc.invoke('customization.change', { machine, question: from.list.question, ticked: [...from.ticked] });
    const said = answer.ok ? answer.value : { is: 'refused' as const, why: 'failed' };
    if (said.is === 'refused' && said.why === 'step-up-cancelled') return setOpen((now) => now && { ...now, sending: false, note: whyNot(said.why, name) });
    setOpen(null);
    if (said.is === 'refused') setTold(whyNot(said.why, name));
    else sent();
  };
  return {
    begin, making, told,
    dialog: open === null ? null : <Question name={name} open={open} onTick={(ticked) => setOpen({ ...open, ticked })} onConfirm={() => void confirm(open)} onClose={() => setOpen(null)} />,
  };
}

const ORDER = ['added', 'raised', 'otherwise', 'asked'] as const;
function Question({ name, open, onTick, onConfirm, onClose }: { name: string; open: Open; onTick(ticked: ReadonlySet<number>): void; onConfirm(): void; onClose(): void }) {
  const { of, list, ticked, note, sending } = open;
  const about = useId();
  const { title, lead, act, danger } = askedOf(name, of, ticked.size);
  const groups = CHANGE.groups(name);
  const tick = (at: number) => { const next = new Set(ticked); if (!next.delete(at)) next.add(at); onTick(next); };
  const command = list.things.find((each) => each.command !== null)?.command ?? null;
  return (
    <Sheet title={title} describedBy={about} width="w-[min(620px,92vw)]" onClose={onClose} data-setup-change={of === null ? 'all' : of.do}>
      <SheetForm focusSubmit={!danger && command === null} canSubmit={!sending && ticked.size > 0} onSubmit={onConfirm} submitLabel={act} submitWait={sending ? CHANGE.going(name) : null} submitClass={danger ? DANGER : PRIMARY}>
        <div id={about}>
          {note !== null && <p role="alert" className="m-0 mb-3 text-fg">{note}</p>}
          {lead !== null && <p className="m-0 mb-3 text-fg-muted">{lead}</p>}
          <div className="max-h-[52vh] overflow-y-auto">
            {ORDER.map((group) => [group, list.things.filter((each) => each.group === group)] as const).filter(([, things]) => things.length > 0).map(([group, things]) => (
              <section key={group} aria-label={groups[group] || undefined} className="border-t border-border py-2.5">
                {groups[group] !== '' && <h3 className="m-0 mb-1.5 text-ui-sm font-normal text-fg-muted">{groups[group]}</h3>}
                <ul className="m-0 list-none p-0">{things.map((each) => <Line key={each.at} thing={each} machine={name} alone={of !== null} ticked={ticked.has(each.at)} onTick={() => tick(each.at)} />)}</ul>
              </section>
            ))}
          </div>
          {command !== null && (
            <div className="border-t border-border py-2.5">
              <p className="m-0 mb-1.5 text-fg">{CHANGE.command(name)}</p>
              <pre tabIndex={0} aria-label={CHANGE.command(name)} className="m-0 max-h-40 overflow-auto rounded-sm border border-border bg-bg px-2.5 py-2 font-mono text-ui-sm whitespace-pre-wrap outline-focus focus-visible:outline-2">{command}</pre>
            </div>
          )}
          <p className="m-0 border-t border-border pt-2.5 text-ui-sm text-fg-muted">{CHANGE.chats(name)}</p>
        </div>
      </SheetForm>
    </Sheet>
  );
}

function Line({ thing, machine, alone, ticked, onTick }: { thing: Listed; machine: string; alone: boolean; ticked: boolean; onTick(): void }) {
  const { words, runs } = lineOf(thing, machine);
  const says = <span className="min-w-0 text-ui-sm leading-[18px] text-fg-muted">{words}{runs !== null && <> <span className="text-fg">{CHANGE.runs}</span> {runs}</>}</span>;
  const can = thing.no === null;
  if (alone) return <li className="py-[3px]">{says}</li>;
  return (
    <li>
      <label className={`grid grid-cols-[14px_minmax(0,150px)_minmax(0,1fr)] items-baseline gap-x-2.5 py-1 ${can ? '' : 'text-fg-muted'}`}>
        <input type="checkbox" className={`${CHOICE} relative top-[2px] m-0 size-3.5`} checked={ticked} disabled={!can} onChange={onTick} />
        <span className={`truncate ${ticked ? 'text-fg' : 'text-fg-muted'}`} title={thing.id}>{nameOf(thing)}</span>
        {says}
      </label>
    </li>
  );
}
