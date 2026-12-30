// The page of one of the person's other machines (docs/doperpowers/specs/2026-12-30-rw11-h1-machine-page-design.md, "The
// page"; the drawings of RW11). Its head answers whether one can work there, with the first thing in the way and at most one
// press that mends it; under that what is there and what of it works. It is drawn at once from what this Mac holds, with how
// old that is, and asks the machine once: as it opens, as the person presses, as they come back to it after a while, and as
// a MAWS that began anew there answers. By itself, never by a clock.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MachineState } from '@shared/ipc/schema/machines';
import { closedNow, type Condition, type Fault, type Press } from '@shared/machine/condition';
import { lastWord } from '@shared/machine/link-phase';
import { checkedAt, checkedWords, headOf, versionsOf, worksOf, type Tone } from '@shared/machine/page-words';
import type { MachineRef } from '@shared/machine/ref';
import { useShown } from '../app/shown';
import { useNow } from '../app/use-now';
import { ipc } from '../ipc/client';
import { PRIMARY, SECONDARY } from '../sessions/ui';
import { MachineAdministration, MayGive } from '../settings-tab/org/MachineAdministration';
import { useHubAccess } from '../stores/hub-access';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { useSshAdd } from '../stores/ssh-add';
import { NamedGlyph } from '../ui/glyph';
import { CopyIcon } from '../ui/icons';
import { Mark } from '../ui/Mark';
import { chooseFolderOn, newChatOn } from './acts';
import { useCondition } from './condition';
import { MACHINE } from './copy';
import { mayKnowOf } from './there';
import { Folders } from './Folders';
import { Part } from './Part';
import { checkMachine, pressFor, PRESSES } from './presses';
import { RunningNow } from './RunningNow';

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
  const { first } = condition;
  const hub = useHubAccess((s) => (entry.owner === undefined ? null : s.access));
  const seen = useSessions((s) => s.registry.seen[ref]);
  const here = useMachines((s) => s.machines.get(ipc.localMachine)?.build);
  const said = entry.said?.heard;
  const heard = Math.max(lastWord(entry, null, seen) ?? 0, said === undefined ? 0 : Date.parse(said.at));
  const head = headOf(entry, condition, now, { heard: heard === 0 ? null : heard, hub });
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
      <Acts entry={entry} condition={condition} first={first} look={look} />
      <div className="mt-[26px] border-b border-border">
        {mayKnow === true && <Folders entry={entry} condition={condition} now={now} />}
        {mayKnow !== false && <RunningNow entry={entry} condition={condition} heard={heard === 0 ? null : heard} now={now} />}
        <Part label={MACHINE.parts.works} name="works">
          {works.map(({ words, tone }) => <p key={words} className={`m-0 px-2 ${tone === 'plain' ? 'py-[5px]' : 'pt-[3px] pb-[5px] text-ui-sm'} first:pt-[5px] ${works.length === 1 ? 'text-ui!' : ''} ${INK[tone]}`}>{words}</p>)}
        </Part>
        {mayKnow !== false && (
          <Part label={MACHINE.parts.versions} name="versions">
            <p className={`m-0 px-2 py-[5px] ${condition.asOf === null ? '' : 'text-fg-muted'}`}>{versions.maws}</p>
            <p className="m-0 flex flex-wrap items-baseline gap-x-2 px-2 pt-[3px] pb-[5px] text-ui-sm">
              {versions.rest.map(({ words, tone }, at) => <span key={words} className={INK[tone]}>{at > 0 && <span aria-hidden className="mr-2 text-fg-muted">·</span>}{words}</span>)}
            </p>
          </Part>
        )}
        {entry.owner !== undefined && <MachineAdministration machine={ref} name={name} />}
      </div>
    </>
  );
}

const INK: Record<Tone, string> = { plain: 'text-fg', quiet: 'text-fg-muted', warning: 'text-warning' };

function Acts({ entry, condition, first, look }: { entry: MachineState; condition: Condition; first: Fault | null; look(): Promise<boolean> }) {
  const { ref, name } = entry;
  useSshAdd((s) => s.links); // whether an update is offered moves with the links
  const [going, setGoing] = useState<string | null>(null);
  const [told, setTold] = useState<{ words: string; of: Press } | null>(null);
  const press = first === null ? null : pressFor(first.presses, ref);
  // "Check again" stands beside what is said at all times; as a button it follows what to do there
  const shown = press === 'check' && first!.there === null ? null : press;
  const act = shown === null ? undefined : PRESSES[shown];
  const run = async () => {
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
  return (
    <>
      {first?.there != null && <There {...first.there} />}
      {(act !== undefined || chat || folder) && (
        <div className="mt-4 flex flex-wrap items-center gap-2" data-machine-acts="">
          {act !== undefined && (
            <button type="button" className={shown === 'check' ? SECONDARY : PRIMARY} aria-disabled={going !== null || undefined} onClick={() => void run()}>
              {going ?? act.label}
            </button>
          )}
          {chat && <button type="button" className={SECONDARY} onClick={() => void newChatOn(ref)}>{MACHINE.newChat}</button>}
          {folder && <button type="button" className={SECONDARY} onClick={() => void chooseFolderOn(ref)}>{MACHINE.openFolder}</button>}
          <span role="status" className="ml-1 text-ui-sm text-fg-muted">{stands ? told.words : null}</span>
        </div>
      )}
    </>
  );
}

/** What to do on the machine itself, where nothing here does it. */
function There({ words, line }: { words: string; line: string | null }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className="mt-3 max-w-[620px] text-fg-muted" data-machine-there="">
      <p className="m-0">{words}</p>
      {line !== null && (
        <div className="mt-1.5 flex items-start gap-1 rounded-sm border border-border bg-bg-raised py-1 pr-1 pl-2.5">
          <code className="my-1 min-w-0 flex-1 font-mono text-[12px] leading-5 [overflow-wrap:anywhere] whitespace-pre-wrap text-fg select-text">{line}</code>
          <NamedGlyph label={copied ? MACHINE.copied : MACHINE.copy} onClick={() => void navigator.clipboard.writeText(line).then(() => setCopied(true), () => {})}>
            <CopyIcon className="size-4" />
          </NamedGlyph>
        </div>
      )}
    </div>
  );
}
