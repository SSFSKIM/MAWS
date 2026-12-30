// Which of the person's other machines have a thing, on that thing's own page here (RW10 G11, P6): a line for each machine,
// with the presses its page has for it. It says what was seen in this run of the app, and when; a machine nobody looked at
// is said nothing of, until the person has them looked at from here. A press asks in the sheet of that machine's page.
import { useState } from 'react';
import type { MachineState } from '@shared/ipc/schema/machines';
import { useNow } from '../../app/use-now';
import { useLayout } from '../../stores/layout';
import { isListed, useMachines } from '../../stores/machines';
import { NamedGlyph } from '../../ui/glyph';
import { Mark } from '../../ui/Mark';
import { SPINNER } from '../../ui/spinner';
import { conditionNow, useCondition } from '../condition';
import { useChanging } from './Changes';
import { useChange } from './ChangeSheet';
import { endOf, nameOf, whyNot } from './change-words';
import { lookAt, seenOf, useLooks } from './looks';
import { actsFor, addOf, isOf, ON, olderFor, whereOf, type What } from './on-words';
import { RowActs } from './RowActs';
import { setsUp } from './SetupRow';
import { atWords } from './words';
import { LOOK_AGAIN_MS } from '../look-again';

/** The machines the person sets up themselves, as the roster has them. */
export const useOwnMachines = (): MachineState[] => {
  const machines = useMachines((s) => s.machines);
  return [...machines.values()].filter((entry) => isListed(entry) && setsUp(entry));
};
export const openSetup = (machine: MachineState['ref']): void => useLayout.getState().openDestination({ kind: 'machine', ref: machine, view: 'customize' });
const LINK = 'min-w-0 cursor-default truncate rounded-sm text-left text-fg outline-focus hover:underline hover:underline-offset-3 focus-visible:outline-2';

/** `what` null: this isn't a thing another machine would have by itself, and nothing is drawn. `catalog`: the item of Discover's it is, where this Mac hasn't got it. */
export function OnMachines({ what, catalog }: { what: What | null; catalog?: string }) {
  const own = useOwnMachines();
  const out = useLooks((s) => s.out);
  if (what === null || own.length === 0) return null;
  const looks = own.some(({ ref }) => out.has(ref));
  const look = () => { for (const entry of own) if (conditionNow(entry.ref)?.phase === 'up' && olderFor(entry, what) === null && !out.has(entry.ref)) void lookAt(entry.ref); };
  return (
    <section aria-label={ON.title} data-on-machines="" className="@container/machine flex flex-col">
      <h4 className="m-0 mb-1 flex items-center gap-1.5 text-ui font-medium text-fg">
        {ON.title}
        <NamedGlyph label={ON.look} aria-disabled={looks || undefined} onClick={() => !looks && look()} className="inline-flex size-5 cursor-default items-center justify-center rounded-sm text-fg-muted outline-focus hover:bg-bg-hover hover:text-fg focus-visible:outline-2">
          <Mark className="size-3.5"><path d="M16.2 10a6.2 6.2 0 1 1-1.9-4.5M16.4 2.8v3.4H13" /></Mark>
        </NamedGlyph>
      </h4>
      <ul className="m-0 -mx-2 list-none p-0">{own.map((entry) => <Machine key={`${entry.ref} ${entry.bound ?? ''}`} entry={entry} what={what} catalog={catalog} />)}</ul>
    </section>
  );
}

function Machine({ entry, what, catalog }: { entry: MachineState; what: What; catalog: string | undefined }) {
  const { ref: machine, name } = entry;
  const now = useNow();
  const [opened] = useState(Date.now);
  const up = useCondition(machine, now)?.condition.phase === 'up';
  const seen = useLooks((s) => seenOf(entry, s));
  const out = useLooks((s) => s.out.has(machine));
  const again = async () => { const said = await lookAt(machine, entry); return said.is === 'read' ? said.at : null; };
  const { changing, ask, unknown } = useChanging(entry, up, seen?.read.at ?? null, () => void again());
  const change = useChange({ machine, name, linux: entry.said?.heard?.facts?.platform === 'linux', look: seen !== null && now - seen.at < LOOK_AGAIN_MS ? seen.read.at : null, again, sent: (op) => void ask({ op }) });

  const older = up ? olderFor(entry, what) : null;
  const where = seen === null ? null : whereOf(seen.read.beside, what, name, now);
  const at = seen === null || now - seen.at < 60_000 ? null : atWords(seen.at, now);
  const said = where === null ? null : at === null ? where.words : ON.as(where.words, at);
  const under = changing !== null && Date.parse(changing.sent) >= opened ? changing : null; // one from before is told on the machine's own page
  const thing = under?.things.find((each) => isOf(what, each));
  const going = under?.stands === 'going' && thing !== undefined;
  const end = thing === undefined || going ? null : endOf(thing, name, under!.stands);
  const words = !up ? [ON.away, said].filter(Boolean).join('. ') : going ? ON.going : out || change.making ? ON.looking : older ?? said ?? ON.unseen;
  const acts = up && older === null && where !== null && !going ? actsFor(seen!.read.beside, what, entry, where.has).filter((act) => act.thing.do !== 'connector-signin') : []; // a sign-in is waited for on the machine's page
  const more = change.told ?? (unknown ? ON.unknown : thing !== undefined && under?.refused !== undefined ? whyNot(under.refused, name) : end === null || end.part === 'done' ? null : end.words);
  return (
    <li data-on-machine={name} className="flex min-w-0 flex-col rounded-sm px-2 py-0.5 hover:bg-bg-hover">
      <span className="flex min-h-7 min-w-0 items-center gap-2.5">
        <button type="button" className={`${LINK} max-w-[45%] shrink-0`} title={name} onClick={() => openSetup(machine)}>{name}</button>
        <span role="status" className="flex min-w-0 items-center gap-1.5 text-ui-sm text-fg-muted">{(going || ((out || change.making) && up)) && <span aria-hidden className={SPINNER} />}{words}</span>
        {acts.length > 0 && <span className="ml-auto flex shrink-0 items-center gap-1"><RowActs acts={acts} name={`${nameOf(addOf(what))} on ${name}`} begin={(thing) => void change.begin(thing, catalog === undefined || thing.do !== addOf(what).do ? {} : { catalog })} /></span>}
      </span>
      {more !== null && <span role="alert" className="pb-1 text-ui-sm text-fg">{more}</span>}
      {change.dialog}
    </li>
  );
}
