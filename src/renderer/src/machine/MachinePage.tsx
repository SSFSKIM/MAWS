// The page of one of the person's other machines (docs/doperpowers/specs/2026-12-30-rw11-h1-machine-page-design.md, "The
// page"; the drawings of RW11). Its head answers whether one can work there, with the first thing in the way and at most one
// press that mends it; under that what is there and what of it works. It is drawn at once from what this Mac holds, with how
// old that is, and asks the machine once: as it opens, as the person presses, as they come back to it after a while, and as
// a MAWS that began anew there answers. By itself, never by a clock.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { MachineState } from '@shared/ipc/schema/machines';
import { closedNow, endsOlder, looksAfter, type Condition, type Fault, type Press } from '@shared/machine/condition';
import { lastWord } from '@shared/machine/link-phase';
import { checkedAt, checkedWords, headOf, versionsOf, worksOf, type Tone } from '@shared/machine/page-words';
import { isRestart } from '@shared/machine/press';
import type { MachineRef } from '@shared/machine/ref';
import { olderWords } from '@shared/machine/restart-words';
import { LOOK, reachedIt, wayWords } from '@shared/machine/update-words';
import { useShown } from '../app/shown';
import { useNow } from '../app/use-now';
import { ipc } from '../ipc/client';
import { PRIMARY, SECONDARY } from '../sessions/ui';
import { MachineAdministration, MayGive } from '../settings-tab/org/MachineAdministration';
import { useHubAccess } from '../stores/hub-access';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { offerOf, useUpkeep } from '../stores/upkeep';
import { NamedGlyph } from '../ui/glyph';
import { Mark } from '../ui/Mark';
import { SPINNER } from '../ui/spinner';
import { chooseFolderOn, newChatOn } from './acts';
import { useCondition } from './condition';
import { MACHINE } from './copy';
import { mayKnowOf } from './there';
import { Folders } from './Folders';
import { LINK } from './See';
import { Part } from './Part';
import { checkMachine, pressFor, PRESSES } from './presses';
import { ASKING, RESTART_LABELS, useRestart } from './Restart';
import { RunningNow } from './RunningNow';
import { ToDoThere } from './ToDoThere';
import { isPressed, ownLine } from './update';
import { helps, UpkeepPart, useAgain, useFinding } from './UpkeepPart';

/** How long a look stands for a page that is opened again, and how long one is away before coming back is a look again. */
export const LOOK_AGAIN_MS = 60_000;
const lookedAt = new Map<MachineRef, number>();
/** Tests only. */
export const forgetLooks = (): void => lookedAt.clear();

function useLooks(machine: MachineRef, there: boolean, blank: boolean): () => Promise<boolean> {
  const out = useRef(0); // those not answered yet
  const look = useCallback(() => {
    lookedAt.set(machine, Date.now());
    out.current += 1;
    return checkMachine(machine).finally(() => void (out.current -= 1));
  }, [machine]);
  const shown = useShown(); // not behind another page or tab, nor in a hidden window: nobody looks there
  useEffect(() => {
    if (!there || !shown) return;
    const due = () => Date.now() - (lookedAt.get(machine) ?? 0) >= LOOK_AGAIN_MS;
    if (due()) void look();
    let left: number | null = null; // the window stays on screen while the person works in another
    const leave = () => void (left = Date.now());
    const back = () => {
      if (left !== null && Date.now() - left >= LOOK_AGAIN_MS && due()) void look();
      left = null;
    };
    window.addEventListener('blur', leave);
    window.addEventListener('focus', back);
    return () => {
      window.removeEventListener('blur', leave);
      window.removeEventListener('focus', back);
    };
  }, [machine, there, shown, look]);
  useEffect(() => void (blank && shown && out.current === 0 && look()), [blank, shown, look]);
  return look;
}

/** Main asks what has become of a restart that waits there while its page is looked at, as often as it finds that due. */
function useWaiting(entry: MachineState): void {
  const { ref: machine } = entry;
  const on = useShown() && looksAfter(entry);
  useEffect(() => {
    if (!on) return;
    const ask = () => void ipc.invoke('machines.waiting', { machine });
    ask();
    const timer = setInterval(ask, 61_000);
    return () => clearInterval(timer);
  }, [machine, on]);
}

/** Its MAWS began anew and nobody looked there since: what the page had from the last look is gone with the one before. */
function unlooked({ said }: MachineState): boolean {
  const { live, may, facts } = said?.heard ?? {};
  return live === true && may?.chat === true && facts?.parts.claude?.is === 'unknown' && facts.parts.claude.looked === undefined && said?.check === undefined;
}

export function MachinePage({ machine }: { machine: MachineRef }) {
  const now = useNow();
  const found = useCondition(machine, now);
  const left = useMachines((s) => s.left.get(machine) ?? null);
  const roster = useMachines((s) => s.roster);
  const whole = useMachines((s) => s.whole);
  const look = useLooks(machine, found !== null, found !== null && unlooked(found.entry));
  return (
    <div className="@container/machine h-full min-h-0 min-w-0 overflow-y-auto bg-bg text-ui text-fg" data-machine-page={machine}>
      <div className="mx-auto w-full max-w-3xl px-4 pt-[34px] pb-6">
        {found === null ? (
          // read last: "none of yours" is said only once the org's machines were read
          <Heading words={roster === 'failed' ? MACHINE.unread : roster === 'unread' || (!whole && left === null) ? MACHINE.notYet : MACHINE.gone(left)} name={left} />
        ) : (
          <Machine entry={found.entry} condition={found.condition} now={now} look={look} />
        )}
      </div>
    </div>
  );
}

/** The machine's name stands out of the words it is in. */
function Heading({ words, name }: { words: string; name: string | null }) {
  const at = name === null || name === '' ? -1 : words.indexOf(name);
  return (
    <h2 className="m-0 text-[22px] leading-[30px] font-medium tracking-[-.025em] text-fg-muted [overflow-wrap:anywhere] @xl/machine:text-[27px] @xl/machine:leading-[34px]">
      {at < 0 ? words : <>{words.slice(0, at)}<b className="font-semibold text-fg">{name}</b>{words.slice(at + name!.length)}</>}
    </h2>
  );
}

function Machine({ entry, condition, now, look }: { entry: MachineState; condition: Condition; now: number; look(): Promise<boolean> }) {
  const { ref, name } = entry;
  // while its link is on its way the head says that alone, and what was found before has nothing to press or to do there
  const first = condition.linking !== null && condition.first?.asOf != null ? null : condition.first;
  useWaiting(entry);
  const hub = useHubAccess((s) => (entry.owner === undefined ? null : s.access));
  const seen = useSessions((s) => s.registry.seen[ref]);
  const here = useMachines((s) => s.machines.get(ipc.localMachine)?.build);
  const said = entry.said?.heard;
  const heard = Math.max(lastWord(entry, null, seen) ?? 0, said === undefined ? 0 : Date.parse(said.at));
  const finding = useFinding(entry, condition);
  const head = headOf(entry, condition, now, { heard: heard === 0 ? null : heard, hub, reached: finding !== null && reachedIt(finding) });
  const again = useAgain(entry, condition);
  const up = condition.phase === 'up';
  const works = worksOf(entry, condition, now);
  const versions = versionsOf(entry, condition, here, now);
  const mayKnow = mayKnowOf(entry);
  return (
    <>
      <Heading words={head.words} name={name} />
      <div className="mt-2 max-w-[620px] text-fg-muted" data-machine-said="">
        {head.more.length > 0 && <>{head.more.join(' ')} </>}
        {first?.name === 'no-right' && <MayGive machine={ref} />}{' '}
        {up && (
          <span className="whitespace-nowrap">
            <span role="status">{checkedWords(entry, now, checkedAt(entry), first?.name === 'unchecked')}</span>{' '}
            <NamedGlyph label={MACHINE.checkAgain} aria-disabled={entry.said?.check === 'asking' || undefined} onClick={() => entry.said?.check !== 'asking' && void look()} className="-my-1 inline-flex size-5 cursor-default items-center justify-center rounded-sm align-middle text-fg-muted outline-focus hover:bg-bg-hover hover:text-fg focus-visible:outline-2">
              <Mark className="size-3.5"><path d="M16.2 10a6.2 6.2 0 1 1-1.9-4.5M16.4 2.8v3.4H13" /></Mark>
            </NamedGlyph>
          </span>
        )}
      </div>
      <UpkeepPart entry={entry} condition={condition} now={now} />
      <Acts entry={entry} condition={condition} first={first} look={look} />
      <div className="mt-[26px] border-b border-border">
        {mayKnow === true && <Folders entry={entry} condition={condition} now={now} />}
        {mayKnow !== false && <RunningNow entry={entry} condition={condition} heard={heard === 0 ? null : heard} now={now} />}
        {endsOlder(entry, condition) && <OlderTerminals entry={entry} now={now} look={look} />}
        <Part label={MACHINE.parts.works} name="works">
          {works.map(({ words, tone }) => <p key={words} className={`m-0 px-2 ${tone === 'plain' ? 'py-[5px]' : 'pt-[3px] pb-[5px] text-ui-sm'} first:pt-[5px] ${works.length === 1 ? 'text-ui!' : ''} ${INK[tone]}`}>{words}</p>)}
        </Part>
        {mayKnow !== false && (
          <Part label={MACHINE.parts.versions} name="versions">
            <p className={`m-0 px-2 py-[5px] ${condition.asOf === null ? '' : 'text-fg-muted'}`}>{versions.maws}</p>
            <p className="m-0 flex flex-wrap items-baseline gap-x-2 px-2 pt-[3px] pb-[5px] text-ui-sm">
              {versions.rest.map(({ words, tone }, at) => <span key={words} className={INK[tone]}>{at > 0 && <span aria-hidden className="mr-2 text-fg-muted">·</span>}{words}</span>)}
            </p>
            {first?.name !== 'older' && !again && <NewerThere entry={entry} />}
          </Part>
        )}
        {entry.owner !== undefined && <MachineAdministration machine={ref} name={name} />}
      </div>
    </>
  );
}

/** A press that stands among a part's rows: it does something, but nothing is wrong. */
const ACT = `${LINK} mx-2 mt-1 mb-[5px] text-ui-sm`;

/** The way to this Mac's version, of a machine that is older and lacks nothing for it: where something needs it, the head has it. */
function NewerThere({ entry: { ref, name } }: { entry: MachineState }) {
  const update = useUpkeep((s) => offerOf(s, ref)?.update ?? null);
  const [going, setGoing] = useState(false);
  const [told, setTold] = useState<string | null>(null);
  if (update === null) return null;
  const press = PRESSES['update-maws']!;
  const go = () => {
    if (going) return;
    setGoing(true);
    setTold(null);
    void press.run(ref, name).then(setTold).finally(() => setGoing(false));
  };
  return (
    <div data-machine-newer="">
      {isPressed(update.way) ? (
        <>
          <button type="button" className={ACT} aria-disabled={going || undefined} onClick={go}>{going ? press.going : press.label}</button>
          <span role="status" className="text-ui-sm text-fg-muted">{told}</span>
        </>
      ) : (
        <div className="px-2 pb-[5px] text-ui-sm [&>div]:mt-1"><ToDoThere {...wayWords(update.way, name, ownLine())!} /></div>
      )}
    </div>
  );
}

const INK: Record<Tone, string> = { plain: 'text-fg', quiet: 'text-fg-muted', warning: 'text-warning' };

const UnderWay = ({ children }: { children: ReactNode }) => (
  <p data-machine-under-way="" role="status" className="m-0 flex items-center gap-2 text-ui-sm text-fg-muted"><span aria-hidden className={SPINNER} />{children}</p>
);

/** The terminals of an older service: they work, so all of it is told here and nowhere else. */
function OlderTerminals({ entry, now, look }: { entry: MachineState; now: number; look(): Promise<boolean> }) {
  const restart = useRestart(entry, look);
  const { words, offered } = olderWords(entry, now);
  const press = 'end-older-terminals';
  return (
    <Part label={MACHINE.parts.older} name="older">
      {offered ? (
        <>
          <p className="m-0 px-2 pt-[5px] pb-[3px] text-ui-sm text-fg-muted">{words}</p>
          <button type="button" className={ACT} aria-disabled={restart.going !== null || undefined} onClick={() => void restart.begin(press, null)}>{restart.going === press ? ASKING : `${RESTART_LABELS[press]}…`}</button>
          <span role="status" className="text-ui-sm text-fg-muted">{restart.told?.words}</span>
        </>
      ) : (
        <div className="px-2 py-[5px]"><UnderWay>{words}</UnderWay></div>
      )}
      {restart.dialog}
    </Part>
  );
}

/** Beside what else a silent machine offers: what is there, over the way of its own that this Mac has. */
function LookPress({ machine, name }: { machine: MachineRef; name: string }) {
  const note = useId();
  const [going, setGoing] = useState(false);
  const [told, setTold] = useState<string | null>(null);
  const press = PRESSES['look-over-ssh']!;
  const go = () => {
    if (going) return;
    setGoing(true);
    setTold(null);
    void press.run(machine, name).then(setTold).finally(() => setGoing(false));
  };
  return (
    <span className="contents" data-machine-look="">
      <button type="button" className={SECONDARY} aria-disabled={going || undefined} aria-describedby={note} onClick={go}>{going ? press.going : press.label}</button>
      <span id={note} className="text-ui-sm text-fg-muted">{LOOK.note}</span>
      <span role="status" className="text-ui-sm text-fg-muted">{told}</span>
    </span>
  );
}

function Acts({ entry, condition, first, look }: { entry: MachineState; condition: Condition; first: Fault | null; look(): Promise<boolean> }) {
  const { ref, name } = entry;
  const offer = useUpkeep((s) => offerOf(s, ref));
  const other = helps(useFinding(entry, condition)); // the one filled button is what was found to help
  const restart = useRestart(entry, look);
  const [going, setGoing] = useState<string | null>(null);
  const [told, setTold] = useState<{ words: string; of: Press } | null>(null);
  const press = first === null ? null : pressFor(first.presses, ref);
  // "Check again" stands beside what is said at all times; as a button it follows what to do there
  const shown = press === 'check' && first!.there === null ? null : press;
  const act = shown === null ? undefined : PRESSES[shown];
  // three dots where a question comes first: nothing stops with a part that has stopped already
  const label = isRestart(shown) ? `${RESTART_LABELS[shown]}${first!.why === 'stopped' ? '' : '…'}` : act?.label;
  const run = async () => {
    if (isRestart(shown)) return restart.begin(shown, first);
    if (act === undefined || shown === null || going !== null) return;
    setTold(null);
    setGoing(act.going ?? act.label);
    const answer = await (shown === 'check' || shown === 'try' ? look().then((ok) => (ok ? null : shown === 'try' ? `${name} still doesn’t answer.` : `${name} didn’t answer that check.`)) : act.run(ref, name)).catch((error: unknown) => {
      console.warn('[machine] a press failed', error);
      return null;
    });
    setGoing(null);
    setTold(answer === null ? null : { words: answer, of: shown });
  };
  const up = condition.phase === 'up';
  // what a try or a check came to goes once the machine has answered another
  const stands = told !== null && (told.of === 'try' ? first?.name === 'silent' : told.of === 'check' ? entry.said?.check === 'failed' : told.of === shown);
  const chat = up && condition.does.chat.is !== 'no' && closedNow(condition, 'chat') === null;
  const folder = up && entry.owner !== false && condition.does.folder.is !== 'no';
  const looks = offer?.look != null && first?.presses.includes('look-over-ssh') === true;
  const there = isRestart(shown) ? (restart.told?.there ?? null) : first?.name === 'older' && offer?.update != null && !isPressed(offer.update.way) ? wayWords(offer.update.way, name, ownLine()) : (first?.there ?? null);
  return (
    <>
      {there !== null && <ToDoThere {...there} />}
      {first !== null && first.kind === 'service' && first.name !== 'under-way' && first.presses.length === 0 && <div className="mt-3"><UnderWay>{MACHINE.saysWhen}</UnderWay></div>}
      {(label !== undefined || chat || folder || looks) && (
        <div className="mt-4 flex flex-wrap items-center gap-2" data-machine-acts="">
          {label !== undefined && (
            <button type="button" className={shown === 'check' || other ? SECONDARY : PRIMARY} aria-disabled={going !== null || restart.going !== null || undefined} onClick={() => void run()}>
              {restart.going !== null ? ASKING : (going ?? label)}
            </button>
          )}
          {chat && <button type="button" className={SECONDARY} onClick={() => void newChatOn(ref)}>{MACHINE.newChat}</button>}
          {folder && <button type="button" className={SECONDARY} onClick={() => void chooseFolderOn(ref)}>{MACHINE.openFolder}</button>}
          {looks && <LookPress machine={ref} name={name} />}
          <span role="status" className="ml-1 text-ui-sm text-fg-muted">{isRestart(shown) ? restart.told?.words : stands ? told.words : null}</span>
        </div>
      )}
      {restart.dialog}
    </>
  );
}
