// What is asked before another machine's setup is changed from here (RW10 G11, P2; drawing 04), for the whole list and for
// one row alike: the machine by its name, each thing with what of it runs there, and one button. The list is main's
// (src/main/machines/setups.ts), made from the look on the page, so what is ticked here is what goes.
import { useId, useState, type ReactNode } from 'react';
import { ITEMS_MAX } from '@shared/customized/act';
import type { ListAnswer, Listed, OnTarget, Option, Thing } from '@shared/customized/list';
import type { MachineRef } from '@shared/machine/ref';
import { takesAddress } from '@shared/plugins/connector-url';
import { CONNECTORS } from '../../customize/connectors/copy';
import { ipc } from '../../ipc/client';
import { Sheet, SheetForm } from '../../sessions/Sheet';
import { CHOICE, DANGER, FIELD, PRIMARY } from '../../sessions/ui';
import { BOTH, sendingWords } from './file-words';
import { Both } from './SeeBoth';
import { askedOf, CHANGE, lineOf, nameOf, optionWords, whyNot } from './change-words';

type List = Extract<ListAnswer, { is: 'list' }>;
/** Options that were ticked or typed, by their line and name; what is typed is here alone, and gone with the sheet. */
type Given = ReadonlyMap<string, { at: number; name: string; value?: string }>;
interface Open { of: Thing | null; list: List; ticked: ReadonlySet<number>; given: Given; seen: ReadonlySet<number>; note: string | null; sending: boolean }
/** `agreed`: the digest of the command that the thing's marketplace asks to run. `catalog`: the item of Discover's that the thing is. */
export interface Asking { agreed?: string; catalog?: string; on?: OnTarget }
/** The list main makes of it, from the last look; that is made once more where another one was made since, or there is none (`look` null). `again`: looks, and says when. */
export async function listOf(machine: MachineRef, look: string | null, of: Thing | null, again: () => Promise<string | null>, more: Asking = {}): Promise<ListAnswer | null> {
  const ask = async (at: string | null): Promise<ListAnswer | null> => {
    if (at === null) return null;
    const answer = await ipc.invoke('customization.list', { machine, look: at, ...(of !== null && { of }), ...more });
    return answer.ok ? answer.value : null;
  };
  const list = await ask(look);
  // a permission or a hook is asked for by its place in that look, which another may give to something else
  const placed = of !== null && /^(entry|run)-/.test(of.do);
  return look === null || (list?.is === 'none' && list.why === 'look' && !placed) ? ask(await again()) : list;
}
export interface Change {
  begin(of: Thing | null, more?: Asking): Promise<void>;
  /** A list is being made. */
  making: boolean;
  /** Why there is none. */
  told: string | null;
  dialog: ReactNode;
}

/** `look`: when what the page shows was read. `again`: looks once more and says when. `sent`: it left. */
export function useChange({ machine, name, linux, look, again, sent }: { machine: MachineRef; name: string; linux: boolean; look: string | null; again(): Promise<string | null>; sent(op: string): void }): Change {
  const [making, setMaking] = useState(false);
  const [told, setTold] = useState<string | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const begin: Change['begin'] = async (of, more) => {
    if (making || open !== null) return;
    setMaking(true);
    setTold(null);
    const list = await listOf(machine, look, of, again, more);
    setMaking(false);
    if (list?.is === 'list') setOpen({ of, list, ticked: new Set(list.things.filter((each) => each.ticked).slice(0, ITEMS_MAX).map(({ at }) => at)), given: new Map(), seen: new Set(), note: null, sending: false });
    else setTold(whyNot(list?.why ?? 'failed', name));
  };
  const confirm = async (from: Open) => {
    setOpen({ ...from, sending: true, note: null });
    const options = [...from.given.values()].filter(({ at, value }) => from.ticked.has(at) && value !== '');
    const answer = await ipc.invoke('customization.change', { machine, question: from.list.question, ticked: [...from.ticked], ...(options.length > 0 && { options }) });
    const said = answer.ok ? answer.value : { is: 'refused' as const, why: 'failed' };
    if (said.is === 'refused' && said.why === 'step-up-cancelled') return setOpen((now) => now && { ...now, sending: false, note: whyNot(said.why, name) });
    setOpen(null);
    if (said.is === 'refused') setTold(whyNot(said.why, name));
    else sent(said.op);
  };
  const close = () => {
    if (open?.sending === true) void ipc.invoke('customization.changing', { machine, question: open.list.question }); // its files are on their way, and nothing is to come of them
    setOpen(null);
  };
  return {
    begin, making, told,
    dialog: open === null ? null : <Question machine={machine} name={name} linux={linux} open={open} onSet={(next) => setOpen((now) => now && { ...now, ...next })} onSeen={(at) => setOpen((now) => now && { ...now, seen: new Set([...now.seen, at]) })} onConfirm={() => void confirm(open)} onClose={close} />,
  };
}

const ORDER = ['added', 'raised', 'otherwise', 'asked'] as const;
/** Whether a line can go: what it can't do without is given, and one of values alone has one of them. */
const says = (thing: Listed, given: Given): boolean => {
  if (thing.file !== undefined) return thing.file.must === null || thing.file.must.some((name) => given.has(`${thing.at} ${name}`));
  const has = ({ is, name, address }: Option): boolean => {
    const one = given.get(`${thing.at} ${name}`);
    return is === 'copied' || (one !== undefined && (address === undefined ? one.value !== '' : takesAddress(one.value ?? '', address)));
  };
  if (thing.setting) return thing.options.every((option) => !option.required || has(option));
  return ((thing.do !== 'plugin-set' && thing.do !== 'connector-set') || thing.options.some(has)) && thing.options.every((option) => !option.required || !thing.do.startsWith('connector-') || has(option));
};
function Question({ machine, name, linux, open, onSet, onSeen, onConfirm, onClose }: { machine: MachineRef; onSeen(at: number): void; name: string; linux: boolean; open: Open; onSet(next: Partial<Pick<Open, 'ticked' | 'given'>>): void; onConfirm(): void; onClose(): void }) {
  const { of, list, ticked, given, seen, note, sending } = open;
  const about = useId();
  const { title, lead, act, danger } = askedOf(name, of, ticked.size, list.things[0]);
  const groups = CHANGE.groups(name);
  const tick = (at: number) => { const next = new Set(ticked); if (!next.delete(at)) next.add(at); onSet({ ticked: next }); };
  const give = (at: number, option: string, value: string | boolean) => {
    const next = new Map(given);
    if (value === false) next.delete(`${at} ${option}`);
    else next.set(`${at} ${option}`, { at, name: option, ...(typeof value === 'string' && { value }) });
    onSet({ given: next });
  };
  const going = list.things.filter((each) => ticked.has(each.at));
  const command = list.things.find((each) => each.command !== null)?.command ?? null;
  return (
    <Sheet title={title} describedBy={about} width="w-[min(620px,92vw)]" onClose={onClose} data-setup-change={of === null ? 'all' : of.do}>
      <SheetForm focusSubmit={!danger && command === null} canSubmit={!sending && going.length > 0 && going.length <= ITEMS_MAX && going.every((each) => says(each, given) && (each.file?.both !== true || seen.has(each.at)))} onSubmit={onConfirm} submitLabel={act} submitWait={sending ? (sendingWords(going, name) ?? CHANGE.going(name)) : null} submitClass={danger ? DANGER : PRIMARY}>
        <div id={about}>
          {note !== null && <p role="alert" className="m-0 mb-3 text-fg">{note}</p>}
          {lead !== null && <p className="m-0 mb-3 text-fg-muted">{lead}</p>}
          <div className="-mx-1 max-h-[52vh] overflow-y-auto px-1">
            {ORDER.map((group) => [group, list.things.filter((each) => each.group === group)] as const).filter(([, things]) => things.length > 0).map(([group, things]) => (
              <section key={group} aria-label={groups[group] || undefined} className="border-t border-border py-2.5">
                {groups[group] !== '' && <h3 className="m-0 mb-1.5 text-ui-sm font-normal text-fg-muted">{groups[group]}</h3>}
                <ul className="m-0 list-none p-0">{things.map((each) => <Line sending={sending} key={each.at} thing={each} at={machine} question={list.question} seen={seen.has(each.at)} onSeen={() => onSeen(each.at)} machine={name} linux={linux} alone={of !== null} ticked={ticked.has(each.at)} onTick={() => tick(each.at)} given={given} onGive={(option, value) => give(each.at, option, value)} />)}</ul>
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

function Line({ sending, thing, at, question, seen, onSeen, machine, linux, alone, ticked, onTick, given, onGive }: { sending: boolean; at: MachineRef; question: string; seen: boolean; onSeen(): void; linux: boolean; thing: Listed; machine: string; alone: boolean; ticked: boolean; onTick(): void; given: Given; onGive(option: string, value: string | boolean): void }) {
  const { words, runs, label = CHANGE.runs } = lineOf(thing, machine, linux);
  const both = thing.file?.both === true;
  const [shown, setShown] = useState(both && alone); // the one thing that was pressed is there to be read
  const see = both && !alone ? <> <button type="button" aria-expanded={shown} aria-label={`${BOTH.see}: ${nameOf(thing)}`} className="cursor-default rounded-sm text-fg underline decoration-border-strong underline-offset-2 outline-focus focus-visible:outline-2" onClick={() => setShown(!shown)}>{BOTH.see}</button>{!seen && ' first'}</> : null;
  const texts = both && (shown || seen) ? <div hidden={!shown} className={alone ? '' : 'pl-6'}><Both machine={at} name={machine} question={question} at={thing.at} of={nameOf(thing)} seen={onSeen} /></div> : null;
  const says = <span className="min-w-0 text-ui-sm leading-[18px] text-fg-muted">{words}{runs !== null && <> <span className="text-fg">{label}</span> {runs}</>}{see}</span>;
  const can = thing.no === null;
  const options = thing.options.filter(({ is }) => is === 'chosen' || is === 'typed' || is === 'either').map((option) => <OptionLine sending={sending} key={option.name} of={thing} typed={given.get(`${thing.at} address`)?.value || undefined} option={option} machine={machine} alone={alone} given={given.get(`${thing.at} ${option.name}`)} onGive={(value) => onGive(option.name, value)} />);
  if (alone && !(thing.setting && !thing.ticked)) return <li className="py-[3px]">{says}{options}{texts}</li>;
  return (
    <li>
      <label className={`grid grid-cols-[14px_minmax(0,150px)_minmax(0,1fr)] items-baseline gap-x-2.5 py-1 ${can ? '' : 'text-fg-muted'}`}>
        <input type="checkbox" className={`${CHOICE} relative top-[2px] m-0 size-3.5`} checked={ticked} disabled={sending || !can || (both && !seen)} title={both && !seen ? BOTH.first : undefined} onChange={onTick} />
        <span className={`truncate ${ticked ? 'text-fg' : 'text-fg-muted'}`} title={thing.id}>{nameOf(thing)}</span>
        {says}
      </label>
      {ticked && options}
      {texts}
    </li>
  );
}

/** One value that doesn't go by itself: a box for this Mac's, a field for a secret, or both. */
function OptionLine({ sending, of, typed, option, machine, alone, given, onGive }: { sending: boolean; of: Listed; typed: string | undefined; option: Option; machine: string; alone: boolean; given: { value?: string } | undefined; onGive(value: string | boolean): void }) {
  const id = useId();
  const mine = given !== undefined && given.value === undefined; // this Mac's, by its tick
  const words = <span id={id} className="min-w-0 text-ui-sm leading-[18px] text-fg-muted">{optionWords(option, machine, of, typed)}</span>;
  const grid = `grid items-baseline gap-x-2.5 py-1 ${alone ? 'grid-cols-[minmax(0,150px)_minmax(0,1fr)]' : 'grid-cols-[14px_minmax(0,150px)_minmax(0,1fr)]'}`;
  if (option.address !== undefined) return <Address option={option} machine={machine} value={given?.value ?? ''} onGive={onGive} />;
  if (option.is === 'chosen') return (
    <label className={`grid grid-cols-[14px_minmax(0,126px)_minmax(0,1fr)] items-baseline gap-x-2.5 py-1 ${alone ? '' : 'ml-6'}`}>
      <input disabled={sending} type="checkbox" aria-label={option.title} aria-describedby={id} className={`${CHOICE} relative top-[2px] m-0 size-3.5`} checked={given !== undefined} onChange={(event) => onGive(event.target.checked)} />
      <span className="truncate" title={option.name}>{option.title}</span>
      {words}
    </label>
  );
  return (
    <div className={grid}>
      {!alone && <span />}
      <span className="truncate" title={option.name}>{option.title}</span>
      <span className="flex min-w-0 flex-col gap-1">
        {option.is === 'either' && (
          <label className="flex items-center gap-2">
            <input disabled={sending} type="checkbox" aria-label={CHANGE.mineOf(option.title)} aria-describedby={id} className={`${CHOICE} m-0 size-3.5`} checked={mine} onChange={(event) => onGive(event.target.checked)} />
            <span>{CHANGE.mine}</span>
          </label>
        )}
        {!mine && <input disabled={sending} type="password" autoComplete="off" spellCheck={false} aria-label={CHANGE.typed(option.title, machine)} aria-describedby={id} className={FIELD} value={given?.value ?? ''} onChange={(event) => onGive(event.target.value)} />}
        {words}
      </span>
    </div>
  );
}

/** An address that Discover leaves to the person: a choice, or one of the form it names. It is no key, so it is typed in clear. */
function Address({ option: { title, address }, machine, value, onGive }: { option: Option; machine: string; value: string; onGive(value: string): void }) {
  const id = useId();
  const { among, like } = address!;
  if (among.length > 0) return (
    <fieldset className="m-0 flex flex-col gap-1 border-0 p-0 py-1">
      <legend className="mb-1 p-0 text-ui-sm text-fg-muted">{title}</legend>
      {among.map(({ url, label }) => (
        <label key={url} className="flex items-baseline gap-2">
          <input type="radio" name={id} className={`${CHOICE} m-0`} checked={value === url} onChange={() => onGive(url)} />
          <span className="min-w-0">{label} <span className="font-mono text-ui-sm text-fg-muted">{url}</span></span>
        </label>
      ))}
    </fieldset>
  );
  return (
    <div className="flex flex-col gap-1 py-1">
      <input type="text" autoComplete="off" spellCheck={false} aria-label={CHANGE.typed(title, machine)} aria-describedby={id} aria-invalid={value !== '' && !takesAddress(value, address!)} placeholder="https://" className={`${FIELD} font-mono`} value={value} onChange={(event) => onGive(event.target.value.trim())} />
      <span id={id} className="text-ui-sm text-fg-muted [overflow-wrap:anywhere]">{CONNECTORS.pattern(like ?? '')}</span>
    </div>
  );
}
