// The words of a restart asked of another machine (docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md):
// what its question says, why nothing was done, and what the machine's page tells of one that was asked for. That it is
// under way is ./condition's, for every surface. What the question says of what happens is by the machine's answer to it, and
// never by what the page said of the part before.
//
// What the machine couldn't tell is said as not known, never as nothing; and where terminals end, that other people's may
// be among them is said always, since the machine tells no manager of work they can't see.
import type { MachineState } from '../ipc/schema/machines';
import { atTime } from './at-time';
import { orgOldWords, readOnlyWords, removedWords, restartThere, silentWords, UNDER_WAY_MS, waits, type Condition, type Fault } from './condition';
import { partOf, type Pressed, type RestartPress, type StopsAsked } from './press';

const TOO_LONG = (asked: Pressed, now: number): boolean => now - Date.parse(asked.at) >= UNDER_WAY_MS;

const GO_ON = 'Chats that run there go on.';
const NOT_YET_WORDS: Record<NonNullable<Pressed['why']>, (machine: string) => string> = {
  'no-room': (machine) => `the disk of ${machine} is too full for it`,
  'no-write': (machine) => `MAWS can’t write on ${machine} now, and its disk may be full`,
  older: () => 'the MAWS that runs chats there is too old for it',
};

/** What the page says of the restarts that were asked for: beside a part that doesn't work, or a silence; and of one that nobody can tell of, whatever the part says. */
export function askedWords(entry: MachineState, { parts, first }: Condition, now: number): string[] {
  const { name: machine } = entry;
  const silent = first?.kind === 'route';
  return (entry.pressed ?? []).flatMap((asked) => {
    const { press, stands } = asked;
    if (press === 'end-older-terminals') return [];
    const part = partOf(press);
    const { is, why: fault } = parts[part] ?? {};
    const at = atTime(Date.parse(asked.at), now);
    if (stands === 'lost') return `${machine} can’t say whether the restart of ${part} you asked for at ${at} happened.`;
    if (is !== 'down' && is !== 'restarting') return [];
    const it = `The restart of ${part} you asked for at ${at}`;
    const did = `You asked to restart ${part} at ${at}`;
    switch (stands) {
      case 'forgotten':
        return `${it} didn’t happen: MAWS on ${machine} itself was restarted first.`;
      case 'undone': {
        const why = fault === 'record' ? asked.why : undefined; // why that one couldn't be mended
        return `${it} didn’t happen${why === undefined ? '' : `: ${NOT_YET_WORDS[why](machine)}`}.${fault === 'record' && !silent ? ` ${GO_ON}` : ''}${why === undefined || why === 'older' ? '' : ` Free some space on ${machine}, then it can be asked for again.`}`;
      }
      case 'again':
        return `${part === 'chats' ? 'Chats' : 'Terminals'} were restarted at ${at}, as you asked, and that didn’t last.`;
    }
    if (silent) return `${did}.`; // which a restart of a part is no reason for
    if (waits(entry, part)) return `${did}. It happens at the next moment when none of MAWS’s tools is at work there. ${GO_ON}`;
    if (is === 'restarting' || !TOO_LONG(asked, now)) return `${did}.`;
    return stands === 'sent' ? `${machine} can’t say yet whether the restart of ${part} you asked for at ${at} happened.` : `${did}, and that hasn’t helped.`;
  });
}

/** What the page says of terminals that run on in an older service, and whether their end can be asked for now. */
export function olderWords({ name: machine, pressed }: MachineState, now: number): { words: string; offered: boolean } {
  const asked = pressed?.find(({ press }) => press === 'end-older-terminals');
  const run = `Some terminals on ${machine} still run in the older version of MAWS they were opened with. They go on there until they end.`;
  if (asked === undefined) return { words: run, offered: true };
  const at = atTime(Date.parse(asked.at), now);
  if ((asked.stands === 'sent' || asked.stands === 'taken') && !TOO_LONG(asked, now)) return { words: `The older terminals on ${machine} are being ended. You asked for it at ${at}.`, offered: false };
  const then =
    asked.stands === 'lost' ? `${machine} can’t say whether it ended them, as you asked at ${at}.`
    : asked.stands === 'undone' ? `They weren’t ended when you asked at ${at}.`
    : asked.stands === 'sent' ? `${machine} can’t say yet whether it ended them, as you asked at ${at}.`
    : `You asked to end them at ${at}, and some still run.`;
  return { words: `${run} ${then}`, offered: true };
}

export interface Question {
  title: string;
  lead: string | null;
  /** The sentences beside what is listed, each on its own. */
  stops: readonly string[];
  goesOn: readonly string[];
  act: string;
}
const TITLE: Record<RestartPress, [title: (machine: string) => string, act: string]> = {
  'restart-chats': [(machine) => `Restart chats on ${machine}?`, 'Restart chats'],
  'restart-terminals': [(machine) => `Restart terminals on ${machine}?`, 'Restart terminals'],
  'end-older-terminals': [(machine) => `End the older terminals on ${machine}?`, 'End terminals'],
};

/** What is asked before a restart, by what the machine said it would do now. */
export function questionOf(press: RestartPress, machine: string, { quiet, stops, goesOn, known }: StopsAsked): Question {
  const [title, act] = TITLE[press];
  const terminals = press !== 'restart-chats' && (stops.length > 0 || !known.stops); // some end, or may
  const ends =
    terminals
      ? [...(stops.length === 0
        ? [press === 'end-older-terminals' ? 'Every older terminal there. Which ones run isn’t known.' : 'Every terminal there. Which ones run isn’t known.']
        : ['What runs in them ends with them.', ...(known.stops ? [] : ['Others may end too. Which ones isn’t known.'])]), 'Terminals other people opened there may be among them.']
      : [
          ...(stops.length > 0 ? (known.stops ? [] : ['What else stops isn’t known.']) : [!known.stops ? 'What stops isn’t known.' : quiet ? 'No chat.' : 'Nothing.']),
          ...(quiet ? ['A side question that waits for its answer and a connector’s sign-in that is under way may end.'] : []),
        ];
  return {
    title: title(machine), act, stops: ends,
    lead:
      quiet ? 'It happens at the next moment when none of MAWS’s tools is at work there. Until then chats go on as they are.'
      : press === 'restart-terminals' && terminals ? 'Another version of MAWS still runs the terminals there. It is asked to end, and this one takes over.'
      : null,
    goesOn:
      known.goesOn ? (goesOn.length > 0 ? [] : ['Nothing else of yours runs there.'])
      : goesOn.length > 0 ? ['There may be more that isn’t known here.']
      : [press === 'end-older-terminals' ? 'Chats, and terminals opened since.' : 'What goes on there isn’t known.'],
  };
}
/** Over a question that is asked anew, since what was shown isn't what is there. */
export const CHANGED = 'What is there has changed since you were asked, so nothing was done. This is what is there now.';

export const setupRunning = (machine: string): string => `A list of setup changes is running on ${machine}. Try again when it ends.`;
const free = (machine: string): string => `Free some space on ${machine}, then try again.`;
/** Why nothing was done, or why nothing can be asked. `why`: the machine's word, its endpoint's, the link's or this Mac's. */
export function refusalWords(why: string, machine: string, press: RestartPress): string {
  switch (why) {
    case 'changed':
      return 'What is there has changed since you were asked, so nothing was done.';
    case 'setup-running':
      return setupRunning(machine);
    case 'busy':
      return press === 'end-older-terminals' ? 'They are being ended already.' : 'It is being restarted already.';
    case 'no-room':
      return `The disk of ${machine} is too full for it. Nothing was done. ${free(machine)}`;
    case 'no-write':
      return `MAWS can’t write on ${machine} now. Its disk may be full. Nothing was done. ${free(machine)}`;
    case 'older':
      return `The MAWS that runs ${partOf(press)} on ${machine} is too old to be restarted from here. Restarting ${machine} itself mends it, and ends what runs there.`;
    case 'nothing':
      return press === 'end-older-terminals' ? `No older terminals run on ${machine} now.` : `There is nothing to restart on ${machine} now.`;
    case 'offline':
      return `Nothing was done: ${silentWords(machine)}.`;
    case 'rebound':
      return `Nothing was sent: the person signed in here, or the key of ${machine}, isn’t the one you were asked under.`;
    case 'unrecorded':
      return 'Nothing was sent: this Mac couldn’t write down that you asked. Its disk may be full.';
    case 'step-up-cancelled':
      return 'You didn’t confirm it, so nothing was sent.';
    case 'not-offered':
      return `This needs a newer MAWS than the one on ${machine}.`;
    case 'grade':
    case 'class':
      return `You may not manage ${machine} from here, so nothing was done.`;
    case 'read-only':
      return `${readOnlyWords(machine)}, so nothing was done.`;
    case 'state-too-old':
      return `${orgOldWords(machine)}, so it takes nothing from here.`;
    case 'removed':
      return `${removedWords(machine)}.`;
    default:
      return `${machine} couldn’t do it now, so nothing was done there. Try again in a moment.`;
  }
}
/** What to do there about a refusal, where a line to run helps: MAWS there couldn't write down what was asked, and a new one opens its record again. */
export const refusalThere = (why: string, machine: string): Fault['there'] => (why === 'unavailable' ? restartThere(machine) : null);
