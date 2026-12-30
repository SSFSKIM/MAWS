// What a machine's page says at its head, of what works there and of the versions (docs/doperpowers/specs/
// 2026-12-30-rw11-h1-machine-page-design.md, "The page"). It answers one question first, whether one can work there, and
// says no more than ./condition knows: what isn't so now has its time, and what nobody said is not known.
import { formatAgo, formatDate } from '../app/date-format';
import type { MachineState } from '../ipc/schema/machines';
import { atTime } from './at-time';
import { conditionOf, faultWords, lookedThen, type Condition, type Fault, type FaultName, type LinkWhy } from './condition';
import { askedWords } from './restart-words';
import { ACTIVITIES, type Activity, type PartSays } from './says';
import { RUNNING } from './update-words';

const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);
const list = (words: readonly string[], last = 'and'): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} ${last} ${words.at(-1)!}`);
export { atTime };

const NAMES: Record<Activity, string> = { chat: 'chats', session: 'sessions in a terminal', terminal: 'terminals', folder: 'files', page: 'pages' };
/** What of it isn't to be had, where the rest of it is: a session goes on there, and a chat's files are read as always. */
const LACKS: Record<Activity, string> = { ...NAMES, session: 'control of sessions in a terminal', folder: 'a folder before a chat' };
const BUT_NOT: Record<Activity, string> = { chat: 'start a chat', session: 'answer sessions in a terminal', terminal: 'open a terminal', folder: 'open a folder', page: 'see its pages' };

/**
 * How it is with an activity, for the page: what a look found good stands while its age is said beside it and the next
 * look is on its way, and is not known once that one failed.
 */
export const isNow = ({ said }: MachineState, { does }: Condition, each: Activity): 'yes' | 'no' | 'unknown' =>
  does[each].is === 'yes' && said?.check === 'failed' && said.heard?.facts?.needs[each]?.includes('claude') === true ? 'unknown' : does[each].is;

export interface Head {
  /** Holds the machine's name, which the page sets apart. */
  words: string;
  /** What more there is to know of it, each a sentence. */
  more: readonly string[];
}

const THEN: Partial<Record<FaultName, (machine: string, fault: Fault) => string>> = {
  chats: (_, { why, short }) => `No chat there can be started${why === 'record' ? ' or answered' : ', read or answered'} until ${why === 'record' && short !== 'restarting' ? 'then' : 'it runs again'}.`,
  terminals: () => 'No terminal there can be opened or used until it runs again.',
  'claude-missing': () => 'Chats there get no answer until it is.',
  'claude-signed-out': () => 'Chats there get no answer until somebody signs in.',
  'sminos-missing': () => 'Without it, sessions started in a terminal can’t be answered or stopped from here.',
  'sminos-stopped': () => 'Sessions started in a terminal can’t be answered or stopped from here until it does. They don’t end because of it.',
  'sminos-apart': () => 'Sessions started in a terminal can’t be answered or stopped from here until it is. They don’t end because of it.',
  'org-old': (_, { renewal }) => {
    switch (renewal) {
      case 'here': return 'To renew the state for all the org’s machines, choose Re-sign now in Org settings.';
      case 'admin': return 'An admin must renew the org’s state before its machines can take requests again.';
      case 'pending': return 'This Mac has signed a new state that’s still waiting. See its status in Org settings.';
      case 'sign-in': return 'Your org sign-in expired. Sign in again to check for a newer state.';
      case 'blocked': return 'This Mac can’t sign a new state. Org settings shows what needs fixing.';
      default: return 'It takes requests again once it has a newer state from the org.';
    }
  },
  removed: () => 'One of its owners, or an admin of the org, can let it in again.',
};
const sentence = (words: string): string => (/[.!?…]$/.test(words) ? words : `${words}.`);

/** `heard`: when the machine was last heard from, `lastWord`'s; `hub`: what the hub says to this Mac; `reached`: a look over SSH got to it, so it is on. */
interface Given { heard: number | null; hub: LinkWhy['hub']; reached?: boolean }

function silence(machine: string, now: number, { heard, hub, reached = false }: Given): string[] {
  return [
    heard === null ? 'When it was last heard from isn’t known here.' : `Last heard from at ${atTime(heard, now)}${now - heard < 60_000 ? '' : `, ${formatAgo(now - heard)}`}.`,
    `This Mac is online and keeps trying${hub === 'connected' ? ', and the hub answers' : ''}.`,
    ...(reached ? [] : [`Nobody can tell from here whether ${machine} is off, asleep or off its network.`]),
  ];
}

export function headOf(entry: MachineState, condition: Condition, now: number, given: Given): Head {
  const { words, more } = standing(entry, condition, now, given);
  return { words, more: [...more, ...askedWords(entry, condition, now)] };
}
function standing(entry: MachineState, condition: Condition, now: number, given: Given): Head {
  const { name: machine, said } = entry;
  const { phase, linking, does, first, older, underWay } = condition;
  if (underWay !== null && (first === null || first.name === 'under-way' || phase === 'up')) {
    const { at, stands, quiet } = entry.upkeep!;
    return {
      words: underWay.words,
      more: [
        ...(stands === 'going' ? [RUNNING.asked(atTime(Date.parse(at), now))] : []), // else it is said with what became of it
        phase === 'up' && quiet === null ? RUNNING.before : underWay.act !== 'update' || (phase !== 'up' && (quiet === null || Date.parse(entry.since) < Date.parse(quiet))) ? RUNNING.back(machine) : RUNNING.silence(machine),
        ...(first === null || first.name === 'under-way' ? [] : [sentence(faultWords(first, now))]),
      ],
    };
  }
  if (first !== null && (first.asOf === null || first.name === 'silent')) {
    const then = THEN[first.name]?.(machine, first);
    if (first.name === 'silent') return { words: first.words, more: silence(machine, now, given) };
    if (first.blocks.includes('chat') && does.chat.is === 'no') return { words: first.words, more: then === undefined ? [] : [then] };
  }
  if (linking !== null) return { words: linking, more: [] };
  const no = ACTIVITIES.filter((each) => does[each].is === 'no');
  const [bar] = no.map((each) => does[each].why).filter((why): why is Fault => why !== null);
  if (no.includes('chat') && bar !== undefined) return { words: bar.words, more: [] };
  if (isNow(entry, condition, 'chat') !== 'yes') {
    // reached, and what works there is not known: it is too old to say, or hasn't said it yet
    const why = older ? `What works there isn’t known: the MAWS on ${machine} is too old to say.` : first !== null ? sentence(faultWords(first, now)) : said?.check === 'asking' ? null : 'What works there isn’t known yet.';
    return { words: phase === 'up' ? `${machine} answers` : machine, more: why === null ? [] : [why] };
  }
  if (no.length === 0 || bar === undefined) return { words: `You can work on ${machine}`, more: first === null ? [] : [sentence(faultWords(first, now))] };
  const except = no.length === 1 && no[0] === 'session' ? ', except in terminal sessions' : `, but not ${list(no.map((each) => BUT_NOT[each]), 'or')}`;
  return { words: `You can work on ${machine}${except}`, more: [sentence(bar.words), ...(THEN[bar.name] === undefined ? [] : [THEN[bar.name]!(machine, bar)])] };
}

export type Tone = 'plain' | 'quiet' | 'warning';
export interface Line { words: string; tone: Tone }

/** What works there now, what doesn't, what one has no right to and what isn't known, each once and by its name. */
export function worksOf(entry: MachineState, condition: Condition, now: number): Line[] {
  const { does, phase, first, faults } = condition;
  if (phase !== 'up' || first?.kind === 'route') {
    const heard = entry.said?.heard;
    if (heard?.facts === undefined) return [{ words: 'Not known now.', tone: 'quiet' }];
    const at = Date.parse(heard.at);
    // what this person could do there goes with a restart; what is kept is how its parts were
    const { parts } = heard.facts;
    if (heard.may === undefined) return [{ words: [parts.chats, parts.terminals, parts.claude, parts.sminos].every((says) => says?.is === 'ok') ? `Not known now. At ${atTime(at, now)} all its parts worked.` : 'Not known now.', tone: 'quiet' }];
    const then = conditionOf({ ...entry, state: 'up', incompatible: false, said: { heard: { ...heard, live: true } } }, at).does;
    const did = ACTIVITIES.filter((each) => then[each].is === 'yes');
    const what = did.length === ACTIVITIES.length ? 'everything did' : did.length === 0 ? null : `${list(did.map((each) => NAMES[each]))} did`;
    return [{ words: what === null ? 'Not known now.' : `Not known now. At ${atTime(at, now)} ${what}.`, tone: 'quiet' }];
  }
  const named = (which: (activity: Activity) => boolean, of = NAMES): string | null => {
    const names = ACTIVITIES.filter(which).map((each) => of[each]);
    return names.length === 0 ? null : list(names);
  };
  const is = (each: Activity) => isNow(entry, condition, each);
  const [yes, right, older, now_, unknown] = [
    named((each) => is(each) === 'yes'),
    named((each) => is(each) === 'no' && does[each].why?.name === 'no-right'),
    named((each) => is(each) === 'no' && does[each].why?.name === 'older', LACKS),
    named((each) => is(each) === 'no' && does[each].why?.name !== 'no-right' && does[each].why?.name !== 'older', LACKS),
    named((each) => is(each) === 'unknown'),
  ];
  return [
    ...(yes === null ? [] : [{ words: `${capital(yes)}.`, tone: 'plain' as const }]),
    ...(now_ === null ? [] : [{ words: `Not now: ${now_}`, tone: 'warning' as const }]),
    // the head has the first of what is in the way; what else is stands with what it takes
    ...faults.filter((fault) => fault !== first && fault.asOf === null && fault.blocks.some((each) => is(each) === 'no')).map((fault) => ({ words: sentence(fault.words), tone: 'quiet' as const })),
    ...(older === null ? [] : [{ words: `Not yet: ${older}`, tone: 'warning' as const }]),
    ...(right === null ? [] : [{ words: `Not yours to use: ${right}`, tone: 'quiet' as const }]),
    ...(unknown === null ? [] : [{ words: `Not known: ${unknown}`, tone: 'quiet' as const }]),
  ];
}

/** The version a build's text (`<version>+<commit>`) names; an older MAWS names only an id of its files. */
const versionOf = (build: string | undefined): string | undefined => /^(\d+\.\d+\.\d+[^+]*)\+/.exec(build ?? '')?.[1];

/** The versions there, MAWS's beside this Mac's (`here`, a build's text), and the rest in one line of `parts`. */
export function versionsOf(entry: MachineState, { asOf, older, parts: told }: Condition, here: string | undefined, now: number): { maws: string; rest: readonly Line[] } {
  const parts = entry.said?.heard?.facts?.parts;
  const version = parts?.maws?.version ?? versionOf(entry.build);
  const built = parts?.maws?.built;
  const mine = versionOf(here);
  const when = asOf === null ? '' : `, at ${atTime(Date.parse(asOf), now)}`;
  const beside =
    asOf !== null || mine === undefined || version === undefined ? ''
    : entry.build === here ? ', the same as on this Mac'
    : version === mine ? (versionOf(entry.build) === undefined ? ', as on this Mac' : '. This Mac has another build of it')
    : `. This Mac has ${mine}`;
  const maws = version === undefined ? (older ? 'An older MAWS than this Mac’s' : 'MAWS: not known') : `MAWS ${version}${asOf === null && entry.build !== here && built !== undefined ? `, built ${formatDate(Date.parse(built))}` : ''}${beside}${when}`;
  if (parts === undefined) return { maws, rest: older ? [{ words: 'The rest needs a newer MAWS there', tone: 'quiet' }] : [{ words: 'Claude Code and sminos: not known', tone: 'quiet' }] };
  const live = asOf === null;
  const dates = entry.said?.check === 'failed'; // else the page's own line has the age of what is well
  return { maws, rest: [part('Claude Code', told.claude, live, now, CLAUDE, dates), part('sminos', told.sminos, live, now, SMINOS, dates)] };
}

const CLAUDE = ({ is, why }: PartSays): [string, Tone] | null =>
  is === 'ok' ? [why === 'gateway' ? 'through the gateway' : 'signed in', 'quiet'] : is === 'signed-out' ? ['not signed in', 'warning'] : is === 'missing' ? ['not installed', 'warning'] : ['its sign-in not known', 'quiet'];
const SMINOS = ({ is, why }: PartSays): [string, Tone] | null =>
  is === 'missing' ? ['not installed', 'warning'] : is === 'down' ? [why === 'not-running' ? 'not running' : 'not connected', 'warning'] : is === 'unknown' ? ['not known whether it runs', 'quiet'] : null;
function part(name: string, says: PartSays | undefined, live: boolean, now: number, of: (says: PartSays) => [string, Tone] | null, dates: boolean): Line {
  if (says === undefined || (says.is === 'unknown' && says.version === undefined)) return { words: `${name}: not known`, tone: 'quiet' };
  const said = live ? of(says) : null;
  const then = lookedThen(says, now);
  // what was wrong at an older look may have been mended by hand since
  const more: [string, Tone] | null = said !== null && (said[1] === 'warning' || dates) && then !== null ? [`${said[0]}, as of ${formatAgo(Math.max(0, now - Date.parse(then)))}`, 'quiet'] : said;
  const named = says.version === undefined ? name : `${name} ${says.version}`;
  return { words: more === null ? named : says.version === undefined ? `${name} is ${more[0]}` : `${named}, ${more[0]}`, tone: more?.[1] ?? 'quiet' };
}

/**
 * What kind of machine it is and how old what the page says is. `at`: when the last look was; null, none was. `told`: that
 * the last check wasn't answered is said beside it.
 */
export function checkedWords({ said }: MachineState, now: number, at: number | null, told = false): string {
  const platform = said?.heard?.facts?.platform;
  const kind = platform === 'darwin' ? 'A Mac. ' : platform === 'linux' ? 'A Linux machine. ' : '';
  const old = at !== null && now - at >= 60_000;
  if (said?.check === 'asking') return `${kind}${old ? `Checked ${formatAgo(now - at)}. ` : ''}Checking…`;
  const checked = at === null ? kind.trim() : `${kind}Checked ${old ? formatAgo(now - at) : 'just now'}`;
  return said?.check === 'failed' && !told ? `${checked}${at === null ? '' : '. '}The last check wasn’t answered` : checked;
}
/** When what is told of the machine now was looked at last, null where nobody looked yet; for a reader for whom nobody looks, when it was said. */
export function checkedAt({ said }: MachineState): number | null {
  const heard = said?.heard;
  if (heard?.live !== true) return null;
  const looks = Object.values(heard.facts?.parts ?? {}).flatMap((says) => (says?.looked === undefined ? [] : [Date.parse(says.looked)]));
  return looks.length > 0 ? Math.max(...looks) : heard.may?.chat === true ? null : Date.parse(heard.at);
}
