// The words of an update of another machine's MAWS, of the look at a silent one over SSH and of the start or restart that look
// offers (docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md): what each question says, a run as it goes, how
// it ended, and what became of it. What they are about is ./update's; that one is under way is ./condition's, for every
// surface.
//
// - What wasn't told is said as not known, never as nothing. That chats and terminals go on, and that other people's work
//   may be interrupted, always hold, and are said always.
// - How a run ended is what this Mac saw, and is told for one that did nothing there. Whether an update, a start or a restart
//   happened is the machine's to say, and `standsWords` alone tells it.
// - A person gets no name of a part of MAWS, and no word of the system's that they would have to look up. Those are in the
//   technical details.
import type { MachineState } from '../ipc/schema/machines';
import { atTime } from './at-time';
import { sameCommit } from './build';
import { orgOldWords, readOnlyWords, type Fault } from './condition';
import { setupRunning } from './restart-words';
import { BARRED, type ASK_REFUSALS, type Barred, type Begun, type Build, type Finding, type Found, type RunEnd, type UpdateFacts, type UpkeepAct, type UpkeepRefusal, type UpkeepRun, type UpkeepStep, type Way } from './update';

type There = Fault['there'];
type Act = UpkeepRun['act'];

const short = (commit: string): string => `build ${commit.slice(0, 7)}`;
/** Two builds by their numbers; where those are the same, by what tells them apart. Null: it says neither. */
export function buildNames(from: Build | null, to: Build | null): { from: string | null; to: string | null } {
  const alike = from?.version != null && from.version === to?.version;
  const name = (build: Build | null): string | null =>
    build === null || (build.version === null && build.commit === null) ? null
    : build.version === null ? short(build.commit!)
    : alike && build.commit !== null ? `${build.version} (${short(build.commit)})`
    : build.version;
  return { from: name(from), to: name(to) };
}

// ---- The questions ------------------------------------------------------------------------------------------------------

export interface UpkeepQuestion {
  title: string;
  lead: string | null;
  /** The sentences beside what is listed, each on its own. */
  stops: readonly string[];
  goesOn: readonly string[];
  /** When it was read, once that is over a minute ago. */
  asOf: string | null;
  /** The press; null: it is done at the machine. */
  act: string | null;
}
const drops = (machine: string): string => `Connections to ${machine} and its forwarded ports drop for a moment.`;
const SETUP = 'Any list of setup changes still running there stops.';
const OTHERS = 'Other people’s work there may be interrupted.';
const GO_ON = 'Chats and terminals.';

/** For this long nobody needs to be told when it was read. */
export const FRESH_MS = 60_000;

/** `found`: what a look found there, where the question comes from one. `types`: its line can be typed in a terminal there from here. */
export function updateQuestion(machine: string, { from, to, way, ends, asOf }: UpdateFacts, now: number, found?: Found['is'], types = false): UpkeepQuestion {
  const names = buildNames(from, to);
  const [stops, goesOn] = [ends?.stops.length ?? 0, ends?.goesOn.length ?? 0];
  return {
    title: `Update MAWS on ${machine}${way.by === 'ssh' || types ? '?' : ''}`,
    lead: [
      names.from === null ? `To ${names.to ?? 'this Mac’s version'}, the same as on this Mac. Which version runs there now isn’t known.` : `From ${names.from} to ${names.to ?? 'this Mac’s version'}, the same as on this Mac.`,
      ...(way.by === 'ssh' ? [`It goes over SSH, to ${way.host}.`] : types ? [`It is done in a terminal on ${machine}: MAWS types the line, and you press Return to run it.`] : []),
    ].join(' '),
    stops: [...(ends?.known.stops === true ? [] : [stops > 0 ? 'What else stops isn’t known.' : 'What this stops isn’t known.']), ...(found === 'stopped' ? [] : [drops(machine), ...(ends === null ? [SETUP] : [])]), OTHERS],
    goesOn: [...(goesOn === 0 ? [GO_ON] : ends!.known.goesOn ? [] : ['There may be more that isn’t known here.']), 'Chats take the new version by themselves at a quiet moment. Terminals stay in the older one until they end.'],
    asOf: now - Date.parse(asOf) < FRESH_MS ? null : `As of ${atTime(Date.parse(asOf), now)}.`,
    act: way.by === 'ssh' ? 'Update MAWS' : types ? 'Open a terminal there' : null,
  };
}
export const restartQuestion = (machine: string): UpkeepQuestion => ({
  title: `Restart MAWS on ${machine}?`, lead: null, stops: [drops(machine), 'Pages agents have open there close.', SETUP, OTHERS], goesOn: [GO_ON], asOf: null, act: 'Restart MAWS',
});

/** What to do at the machine, where nothing here does it. `own`: this app's own line for Linux; null: it has none. */
export function wayWords(way: Way, machine: string, own: string | null): There {
  const at = `MAWS on ${machine} is updated at ${machine}`;
  switch (way.by) {
    case 'ssh':
      return null;
    case 'line':
      return own === null ? { words: `${at}. This build of MAWS has no line for it to run.`, line: null } : { words: `To update it, run this in a terminal on ${machine}:`, line: own };
    case 'there':
      return { words: `${at}: install the newer MAWS there and open it.`, line: null };
    case 'unsaid':
      return { words: `${at}. If it is a Mac, install the newer MAWS there and open it.${own === null ? '' : ' If it runs Linux, run this there:'}`, line: own };
  }
}

/** While the line runs there and the machine is away for it. */
export const terminalAway = (machine: string): string => `${machine} isn’t connected just now, as happens while MAWS restarts there. What you started goes on meanwhile.`;
/** What came of the line that was run there, by the build the machine names; `not`: once what ran has ended. */
export function ranWords(machine: string, { from, to }: Pick<UpdateFacts, 'from' | 'to'>, now: Build | null): { is: 'done' | 'not'; words: string } {
  if (sameCommit(now?.commit, to.commit)) return { is: 'done', words: `${machine} runs ${to.version === null ? 'the new MAWS' : `MAWS ${to.version}`} now.` };
  const name = buildNames(now, to).from;
  if (now === null || name === null) return { is: 'not', words: `It ended, and ${machine} doesn’t say which MAWS it runs.` };
  const still = now.commit !== null && from?.commit != null ? sameCommit(now.commit, from.commit) : now.version === from?.version;
  return { is: 'not', words: `It ended, and ${machine} ${still ? 'still runs' : 'runs'} MAWS ${name}.` };
}

// ---- A run as it goes ---------------------------------------------------------------------------------------------------

export interface Step { id: UpkeepStep; state: 'done' | 'running' | 'waiting'; words: string }
/** MB are 10^6 bytes; whole numbers. */
const megabytes = (bytes: number): string => String(Math.round(bytes / 1_000_000));
const DO: Record<UpkeepAct, [todo: string, doing: string]> = {
  update: ['Restart MAWS there', 'Installing it and restarting MAWS there'],
  start: ['Start MAWS there', 'Starting MAWS there'],
  restart: ['Restart MAWS there', 'Restarting MAWS there'],
};

/** The steps of a run, in order. One that wasn't needed counts as done, so what is said of a step that is over holds either way. */
export function stepsOf({ act, step, progress, host }: UpkeepRun, machine: string, to: Build | null): Step[] {
  const maws = `MAWS ${buildNames(null, to).to ?? ''}`.trim();
  const it = maws === 'MAWS' ? 'the new MAWS' : maws;
  const bytes = progress === null ? '' : progress.total === null ? `, ${megabytes(progress.done)} MB` : `, ${megabytes(progress.done)} of ${megabytes(progress.total)} MB`;
  const rows: Array<{ of: readonly UpkeepStep[]; waiting: string; running: string; done: string }> = [
    { of: ['connecting'], waiting: '', running: `Connecting to ${host}`, done: `Connected to ${host}` },
    ...(act === 'update' || act === 'look' ? [{ of: ['checking'] as const, waiting: 'Check what runs there', running: act === 'look' ? 'Looking whether MAWS runs there' : 'Checking what runs there', done: 'Checked what runs there' }] : []),
    ...(act === 'update' ? [{ of: ['fetching', 'copying'] as const, waiting: `Get ${it} there`, running: (step === 'copying' ? `Copying ${it} to ${machine}` : `Downloading ${it} to this Mac`) + bytes, done: `${it.charAt(0).toUpperCase()}${it.slice(1)} copied to ${machine}` }] : []),
    ...(act === 'look' ? [] : [{ of: ['acting'] as const, waiting: DO[act][0], running: DO[act][1], done: '' }]),
  ];
  const at = Math.max(0, rows.findIndex(({ of }) => of.includes(step)));
  return rows.map(({ of, ...words }, index) => {
    const state = index < at ? 'done' : index === at ? 'running' : 'waiting';
    return { id: of[0]!, state, words: words[state] };
  });
}
export const RUNNING = {
  asked: (at: string) => `You asked for it at ${at}.`,
  /** While the machine still serves as before. */
  before: 'Until MAWS restarts there, it goes on as before.',
  /** Once it could begin there. */
  silence: (machine: string) => `${machine} stops answering for a moment while MAWS restarts there, and this page says when it is back.`,
  /** Of one that was silent before. */
  back: (machine: string) => `This page says when ${machine} answers.`,
  noWayBack: 'It can’t be taken back now.',
  title: (act: Act, machine: string) => (act === 'look' ? `Look at ${machine} over SSH` : `${act === 'update' ? 'Update' : act === 'start' ? 'Start' : 'Restart'} MAWS on ${machine}`),
} as const;

// ---- How a run ended ----------------------------------------------------------------------------------------------------

// a user's name in a line somebody runs: one word for any shell, as useradd's own rule has it. It is the machine's word.
const USER = /^[A-Za-z_][A-Za-z0-9._-]{0,31}$/;
const shellWord = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;
type Values = Readonly<Record<string, string>>;
interface Said { words: string; there?: NonNullable<There> }

const barredWords = (why: Barred, machine: string): string =>
  why === 'no-right' ? `You may not manage ${machine} from here.` : why === 'read-only' ? `${readOnlyWords(machine)}.` : `${orgOldWords(machine)}, so it takes nothing from here.`;

/** What SSH itself refuses, the same for whatever was asked for. `again`: what to do once it is mended. */
function sshRefusal(why: UpkeepRefusal, host: string, values: Values, again: string): Said | null {
  switch (why) {
    case 'no-such-host':
      return { words: `This Mac can’t find ${host}. If that is a name of your own network, connect to it, then ${again}.` };
    case 'unreachable':
      return { words: `${host} doesn’t answer over SSH. See that it is on and that this Mac’s network reaches it, then ${again}.` };
    case 'refused-port':
      return { words: `${host} takes no SSH connections. Turn on SSH there, then ${again}.` };
    case 'connection-lost':
      return { words: `The connection to ${host} ended. ${again.charAt(0).toUpperCase()}${again.slice(1)}.` };
    case 'auth':
      return { words: `${host} didn’t accept your sign-in. Check the user name, and that your key is allowed there, then ${again}.` };
    case 'host-key-refused':
      return { words: `You didn’t trust ${values.origin ?? host}, so nothing was connected.` };
    case 'host-key-strict':
      return { words: `This Mac’s SSH settings refuse ${host}, which they don’t know. Connect to it once in a terminal, then ${again}.` };
    case 'host-key-changed': {
      const words = `SSH finds another key at ${host} than this Mac knows.`;
      if (!values.file || !values.hostname) return { words: `${words} Only if you expected that, remove the old one from this Mac, then ${again}.` };
      return { words, there: { words: `${words} Only if you expected that, remove the old one with this line on this Mac, then ${again}:`, line: `ssh-keygen -f ${shellWord(values.file)} -R ${shellWord(values.hostname)}` } };
    }
    default:
      return null;
  }
}

/** Why a run did nothing, and what to do about it. */
function refusal(why: UpkeepRefusal, act: Act, machine: string, host: string, values: Values): Said {
  const again = act === 'look' ? 'look again' : 'try again';
  const ssh = sshRefusal(why, host, values, again);
  if (ssh !== null) return ssh;
  switch (why) {
    case 'no-right':
    case 'read-only':
    case 'org-old':
      return { words: barredWords(why, machine) };
    case 'setup-running':
      return { words: setupRunning(machine) };
    case 'rebound':
      return { words: `The person signed in here, or the key of ${machine}, isn’t the one it was asked under.` };
    case 'stopped':
      return { words: 'You stopped it.' };
    case 'unwritten':
      return { words: 'This Mac couldn’t write down how far it was, so it didn’t go on. This Mac’s disk may be full.' };
    case 'unreadable':
      return { words: `What runs there couldn’t be read. ${act === 'look' ? 'Look' : 'Try'} again.` };
    case 'another-ref':
      return { words: `The machine at ${host} isn’t ${machine}.` };
    case 'another-key':
      return { words: `The machine at ${host} says it is ${machine}, but its key isn’t the one your org has.` };
    case 'changed': {
      if (act !== 'update') return { words: 'MAWS there isn’t as it was found. Look again to see what is there now.' };
      const now = buildNames({ version: values.version ?? null, commit: values.commit ?? null }, null).from;
      return { words: `${now === null ? 'What runs there has changed since you were asked.' : `It runs MAWS ${now} now, which isn’t what you were asked about.`} Ask again to see what is there now.` };
    }
    case 'newer':
      return { words: 'It runs a newer MAWS than this Mac. Update MAWS on this Mac.' };
    case 'incomparable':
      return { words: 'Which is newer, the MAWS there or this Mac’s, can’t be told. Update it from the Mac that installed it.' };
    case 'unknown-release':
      return { words: 'The MAWS there was built there by hand. Update it there in the same way.' };
    case 'unsupported':
      if (values.os === 'Darwin') return { words: `${machine} is a Mac, and a Mac isn’t updated over SSH. Install the newer MAWS there and open it.` };
      return { words: values.os ? `There is no MAWS for ${values.os}${values.arch ? ` (${values.arch})` : ''}, which it runs.` : 'There is no MAWS for the system it runs.' };
    case 'old-glibc':
      return { words: 'The Linux there is too old for this MAWS, or of a kind it doesn’t run on.' };
    case 'no-user-manager':
      return { words: `The system there starts no programs for your account, so MAWS can’t be kept running. Sign in at ${machine} once, then ${again}.` };
    case 'other-profile':
      return { words: `MAWS isn’t set up there the way it sets itself up, so it isn’t changed from here. Update it at ${machine}.` };
    case 'unusual-home':
      return { words: `The name of your home folder there can’t be passed on over SSH. Update MAWS at ${machine}.` };
    case 'linger': {
      const words = 'MAWS would stop there as soon as you sign out.';
      if (!USER.test(values.user ?? '')) return { words: `${words} Whoever runs ${machine} can allow it to go on.` };
      return { words, there: { words: `${words} Allow it to go on with this line on ${machine}, then ${again}:`, line: `sudo loginctl enable-linger ${values.user!}` } };
    }
    case 'no-pack':
      return { words: 'This build of MAWS has none for Linux to give. Update MAWS on this Mac, then try again.' };
    case 'download':
      return { words: 'This Mac couldn’t download it. Check its internet connection, then try again.' };
    case 'damaged':
      return { words: 'What this Mac downloaded was damaged. Try again.' };
    case 'no-room':
      return { words: values.n ? `${machine} is too full for it: it needs ${values.n} MB free in your home folder there. Free some, then try again.` : `${machine} is too full for it. Free some space in your home folder there, then try again.` };
    case 'copy':
      return { words: `Copying it to ${machine} didn’t come to its end. Try again.` };
    case 'busy':
      return { words: 'Something else is installing or starting MAWS there now. Try again in a moment.' };
    case 'late':
      return { words: `${machine} took too long and gave up. Try again.` };
    case 'install':
      return { words: 'It failed there, and the MAWS from before runs on. Try again.' };
    case 'not-running':
      return { words: `It failed there, and MAWS doesn’t run on ${machine} now. Look over SSH to get it running.` };
    case 'broken-off':
      return { words: act === 'update' ? 'Either version may run there now. Update it again, and it is completed.' : 'MAWS may run there now or not. Look again to see.' };
    case 'service':
      return { words: `The system there refused to ${act === 'restart' ? 'restart' : 'start'} MAWS. See at ${machine} why.` };
    default: // SSH's own, above
      return { words: `The connection to ${host} ended. Try again.` };
  }
}

// what no other try changes: another machine is there, or one that isn't updated from here
const FOR_GOOD: ReadonlySet<UpkeepRefusal> = new Set<UpkeepRefusal>([...BARRED, 'another-ref', 'another-key', 'newer', 'incomparable', 'unknown-release', 'unsupported', 'old-glibc', 'other-profile', 'unusual-home', 'no-pack']);
/** Whether asking again can help with how a run ended. */
export const helpsAgain = (end: RunEnd | null): boolean => end?.is === 'refused' && !FOR_GOOD.has(end.why);

/** `title`: what wasn't done. `there`, where it is given, is said in place of `words`: it is the same with a line to run. */
export interface Told { title: string | null; words: string; there: There }
/** How a run ended that did nothing there; null: it goes on, a look found something, or the machine has the word. */
export function endWords({ act, host, end }: UpkeepRun, machine: string, to: Build | null): Told | null {
  if (end?.is === 'current') {
    const name = buildNames(null, to).to;
    return { title: null, words: act === 'update' ? `${machine} runs ${name === null ? 'this Mac’s MAWS' : `MAWS ${name}`} already, so nothing was done there.` : `MAWS ran on ${machine} by then, so nothing was done there.`, there: null };
  }
  if (end?.is !== 'refused') return null;
  const { words, there = null } = refusal(end.why, act, machine, host, end.values);
  return { title: titleOf(end, act, machine), words, there };
}
function titleOf({ why }: Extract<RunEnd, { is: 'refused' }>, act: Act, machine: string): string {
  if (act === 'look') return `${machine} wasn’t looked at.`;
  if (why === 'broken-off') return act === 'update' ? `The update of ${machine} was broken off.` : `The ${act} of MAWS on ${machine} was broken off.`;
  const not = `MAWS on ${machine} wasn’t ${act === 'update' ? 'updated' : act === 'start' ? 'started' : 'restarted'}`;
  return why === 'install' || why === 'not-running' ? `${not}.` : `${not}, and nothing was changed there.`;
}

// ---- What a look found --------------------------------------------------------------------------------------------------

export const LOOK = { label: 'Look over SSH…', note: 'Looking changes nothing there.' } as const;
export const PRESS_LABELS: Record<UpkeepAct, string> = { start: 'Start MAWS', restart: 'Restart MAWS…', update: 'Update MAWS…' };
const NOTHING_FROM_HERE = 'Nothing can be done from here.';

function untoldWords(why: Extract<Found, { is: 'untold' }>['why'], machine: string, host: string, values: Values, platform: 'darwin' | 'linux' | undefined): Said {
  const ssh = why === 'auth' || why === 'host-key-refused' || why === 'host-key-changed' || why === 'host-key-strict' ? sshRefusal(why, host, values, 'look again') : null;
  if (ssh !== null) return ssh;
  const unknown = 'Whether MAWS runs couldn’t be told';
  switch (why) {
    case 'no-service':
      return { words: `MAWS is on ${machine}, but nothing starts it there. ${platform === 'darwin' ? `Open MAWS at ${machine}.` : platform === 'linux' ? 'Install it there again.' : `If it is a Mac, open MAWS at ${machine}; if it runs Linux, install MAWS there again.`}` };
    case 'not-loaded':
      return { words: `${unknown}: nobody is signed in at ${machine}, or MAWS wasn’t opened there since. Sign in at ${machine} and open MAWS.` };
    case 'no-key':
      return { words: `MAWS is on ${machine}, but its key there can’t be read, so it isn’t certain that this is ${machine}. See to it at ${machine}.` };
    case 'unsupported':
      return { words: values.os ? `The machine at ${host} runs ${values.os}${values.arch ? ` (${values.arch})` : ''}, for which there is no MAWS. ${NOTHING_FROM_HERE}` : `There is no MAWS for the system that the machine at ${host} runs. ${NOTHING_FROM_HERE}` };
    case 'unusual-home':
      return { words: `${unknown}: the name of your home folder there can’t be passed on over SSH. See to it at ${machine}.` };
    case 'no-user-manager':
      return { words: `${unknown}: the system there starts no programs for your account. Sign in at ${machine} once, then look again.` };
    case 'other-profile':
      return { words: `MAWS isn’t set up on ${machine} the way it sets itself up, so nothing is done to it from here. See to it at ${machine}.` };
    default:
      return { words: `${unknown}: the look didn’t come to its end. Look again.` };
  }
}

/** Whether the look got to the machine, or to its door: then it is on, and on a network. */
export const reachedIt = ({ found }: Finding): boolean => (found.is === 'ssh-silent' ? found.why === 'refused-port' : found.is !== 'another');

/** What a look found, whose press stands beside it. `platform`: what the machine said it is. */
export function foundWords({ found, at, build, press, barred }: Finding, machine: string, host: string, now: number, platform?: 'darwin' | 'linux'): { words: string; there: There; asOf: string } {
  const asOf = `Looked at ${atTime(Date.parse(at), now)}.`;
  const say = ({ words, there }: Said) => ({ words, there: there ?? null, asOf });
  switch (found.is) {
    case 'ssh-silent':
      return say({
        words:
          found.why === 'no-such-host' ? `This Mac can’t find ${host}, which is ${machine} over SSH. If that is a name of your own network, connect to it, then look again.`
          : found.why === 'refused-port' ? `${machine} is on, but takes no SSH connections. ${NOTHING_FROM_HERE}`
          : `${machine} doesn’t answer over SSH either. ${NOTHING_FROM_HERE}`,
      });
    case 'another':
      return say({ words: `The machine at ${host} ${found.what === 'ref' ? `isn’t ${machine}` : `says it is ${machine}, but its key isn’t the one your org has`}. ${NOTHING_FROM_HERE}` });
    case 'untold':
      return say(untoldWords(found.why, machine, host, found.values, platform));
  }
  const update = press?.act === 'update' ? press.facts : null;
  const version = update === null ? null : buildNames(build, update.to).from;
  return say({
    words: [
      found.is === 'stopped' ? `MAWS isn’t running on ${machine}.${found.failing ? ' It ended again each time it was started.' : ''}`
      : found.is === 'no-answer' ? `MAWS runs on ${machine}, but doesn’t answer.`
      : `MAWS runs on ${machine}. What is in the way is between this Mac and ${machine}${update === null ? '' : ', and an update doesn’t change that'}.`,
      ...(update === null ? [] : [`The version there${version === null ? ' is' : `, ${version}, is`} older than this Mac’s.`]),
      ...(barred === null ? [] : [barred === 'no-right' ? `You may not manage ${machine}, so it can’t be ${found.is === 'stopped' ? 'started' : found.is === 'no-answer' ? 'restarted' : 'updated'} from here.` : barredWords(barred, machine)]),
    ].join(' '),
  });
}

// ---- What became of it --------------------------------------------------------------------------------------------------

/** What the machine's page tells of what was asked for, by the machine's own word; null: nothing was, or a run is at it. */
export function standsWords({ name: machine, state, upkeep }: MachineState, now: number): string | null {
  if (upkeep === undefined || upkeep.stands === 'going') return null;
  const { act, stands, to, build, until } = upkeep;
  const at = atTime(Date.parse(upkeep.at), now);
  const it = `the ${act} you asked for at ${at}`;
  const It = `The ${act} you asked for at ${at}`;
  const names = buildNames(build, to);
  switch (stands) {
    case 'in':
      return `${act === 'update' ? `${It} is installed` : `MAWS on ${machine} was ${act === 'start' ? 'started' : 'restarted'}, as you asked at ${at}`}, and ${machine} hasn’t ${state !== 'up' ? 'answered since' : act === 'update' ? 'said yet that it runs it' : 'said yet that it runs anew'}.`;
    case 'unknown':
      return `Whether ${it} happened isn’t known yet: ${machine} hasn’t said. ${until !== null && Date.parse(until) > now ? `It may still be going on there until ${atTime(Date.parse(until), now)}.` : `This page says it once ${machine} answers.`}`;
    case 'closed':
      return `MAWS closed on this Mac before ${it} began, so nothing was changed on ${machine}.`;
    case 'done':
      return act === 'update' ? `${machine} runs ${to?.version != null ? `MAWS ${to.version}` : 'the new MAWS'} now, as you asked at ${at}.` : `MAWS on ${machine} was ${act === 'start' ? 'started' : 'restarted'}, as you asked at ${at}.`;
    case 'undone':
      return `${It} didn’t happen: ${act === 'update' ? `${machine} still runs ${names.from === null ? 'the MAWS from before' : `MAWS ${names.from}`}` : `MAWS on ${machine} runs on as before`}.`;
    case 'other':
      return `${machine} runs ${names.from === null ? 'another MAWS' : `MAWS ${names.from}`} now. That is neither the one from before nor ${names.to ?? 'the one'}, which you asked for at ${at}.`;
    case 'lost':
      return `${machine} answers, and can’t say whether ${it} happened.`;
  }
}

// ---- Why nothing was begun ----------------------------------------------------------------------------------------------

export function askRefusal(why: (typeof ASK_REFUSALS)[number], machine: string): string {
  switch (why) {
    case 'setup-running':
      return setupRunning(machine);
    case 'not-older':
      return `The MAWS on ${machine} isn’t older than this Mac’s now.`;
    case 'busy':
      return `Something you asked for is under way on ${machine} already.`;
    case 'unread':
      return `What this needs to know of ${machine} isn’t read yet. Try again in a moment.`;
    default:
      return barredWords(why, machine);
  }
}
export function beginRefusal(why: Extract<Begun, { is: 'refused' }>['why'], machine: string, act: Act): string {
  switch (why) {
    case 'setup-running':
    case 'busy':
      return askRefusal(why, machine);
    case 'rebound':
      return `Nothing was done: the person signed in here, or the key of ${machine}, isn’t the one you were asked under.`;
    case 'changed':
      return act === 'update' ? 'What is there has changed since you were asked, so nothing was done.' : 'What was found there may have changed since, so nothing was done. Look again.';
    case 'no-link':
      return `This Mac has no way to ${machine} over SSH any more.`;
    case 'not-confirmed':
      return 'It wasn’t confirmed, so nothing was done.';
    case 'unwritten':
      return 'Nothing was done: this Mac couldn’t write down that you asked. Its disk may be full.';
    default:
      return barredWords(why, machine);
  }
}
