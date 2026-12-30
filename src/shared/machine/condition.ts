// What a machine's condition is and what is said of it, from what this Mac has of it: the one place of these words
// (docs/doperpowers/specs/2026-12-30-rw11-h1-machine-page-design.md, "One place for the words"). Every surface that says
// something of a machine asks here, so one condition is told the same wherever it is met. Pure: main and the window both
// read it, and what a press does is the window's.
//
// Three rules hold for all of it. A sentence rests on what its own part said, and what nobody said is not known, never
// well and never broken. What isn't live is told with its time and closes nothing. Of what is in the way, the first by
// what it blocks is the one a surface leads with.
//
// A restart that was asked for from here (RW11 H5) is told as what is under way, for as long as nothing else is known of it
// and no longer than UNDER_WAY_MS; what its question and the page say of it is ./restart-words'. So is an update, a start or
// a restart over SSH (./update), which is the machine's own and not a part's: the silence it makes is no fault, and no
// surface says of it that the machine doesn't answer. Its question, its run and its end are ./update-words'.
import { formatAgo } from '../app/date-format';
import type { LinkPhase } from '../ipc/remote-unavailable';
import type { MachineState } from '../ipc/schema/machines';
import type { OrgStatus } from '../ipc/schema/org';
import { phaseOf, silentWords } from './link-phase';
import { partOf, type Pressed, type RestartPress } from './press';
import { MACHINE_RESTART_CAPABILITY, type RestartPart } from './restart';
import type { UpkeepAct } from './update';
import { ACTIVITIES, MACHINE_SAYS_CAPABILITY, NEEDS, PARTS, type Activity, type MachineFacts, type Part, type PartSays } from './says';

export type HubAccess = Extract<OrgStatus, { hubAccess: unknown }>['hubAccess'];
/** What this side knows to keep a machine's link down. */
export interface LinkWhy {
  here: boolean; // this Mac has no network
  incompatible: boolean; // the machine last answered in a protocol this build doesn't speak (MachineState's `incompatible`)
  hub: HubAccess | null; // the hub's word to this Mac, whose relay is the machine's other route; null for a machine it doesn't carry
  doing?: UnderWay | null; // what is being done to it from here (`doingOf`)
}
/** What is being done to a machine's MAWS from here, over SSH. `short`: for a row that names the machine. */
export interface UnderWay { act: UpkeepAct; words: string; short: string }
export const NOTHING_KNOWN: LinkWhy = { here: false, incompatible: false, hub: null };

/** Where the way ends, where the app isn't allowed, what doesn't work there, what sminos lacks, and what only the picture of it lacks. */
export type FaultKind = 'route' | 'permission' | 'service' | 'bridge' | 'view';
/** What a press may be, by name; the window says what each does, and a name with nothing behind it draws no button. */
export type Press = 'try' | 'check' | 'hub-sign-in' | 'org-settings' | 'org-renew' | 'update-maws' | 'look-over-ssh' | RestartPress | 'install-claude' | 'sign-in-claude' | 'install-sminos' | 'start-sminos';
export type FaultName =
  | 'under-way' | 'silent' | 'here' | 'unreadable' | 'removed' | 'no-right' | 'read-only' | 'org-old'
  | 'chats' | 'terminals' | 'claude-missing' | 'claude-signed-out' | 'sminos-missing' | 'sminos-stopped' | 'sminos-apart'
  | 'older' | 'unchecked';
export type Renewal = 'here' | 'admin' | 'pending' | 'sign-in' | 'blocked';
export interface Fault {
  /** For org-old: what the Mac knows about renewing, if anything. */
  renewal?: Renewal;
  name: FaultName;
  kind: FaultKind;
  blocks: readonly Activity[];
  /** The part's own word for why it doesn't work, where it gave one. */
  why?: PartSays['why'];
  words: string;
  /** For a row that holds the machine's name already; null: a row says nothing of it. */
  short: string | null;
  /** What mends it, in the order to offer it. */
  presses: readonly Press[];
  /** What to do on the machine itself, and the line to run there. */
  there: { words: string; line: string | null } | null;
  /** When it was so, where that isn't now; null: it is so now. Only one that is so now closes anything. */
  asOf: string | null;
}
/** `why`: what is in the way, also where that is as it should be (a right this person doesn't have). */
export interface Doing { is: 'yes' | 'no' | 'unknown'; why: Fault | null; /** What a `yes` rests on was looked at then and not since; null: it is so now. */ asOf: string | null }
export interface Condition {
  phase: LinkPhase;
  /** The words of a link on its way, which is no fault. */
  linking: string | null;
  does: { readonly [K in Activity]: Doing };
  faults: readonly Fault[];
  /** The first thing in the way; null: nothing is, as far as anyone said. */
  first: Fault | null;
  /** When what is known of its parts was heard, where that isn't now. */
  asOf: string | null;
  /** What is being done to it from here now; where that keeps it from answering it is `first` too. */
  underWay: UnderWay | null;
  /** The machine says nothing of its parts: its MAWS is older than that. */
  older: boolean;
  /** What it said of its parts, with what a chat met there since. */
  parts: MachineFacts['parts'];
}

/** A look's finding is said as of then once it is this old: what it found may have been mended by hand since. */
export const LOOK_STANDS_MS = 60_000;
/** When what a look found was so, once that is a while ago; null: it stands, or isn't a look's. */
export const lookedThen = (says: PartSays | undefined, now: number): string | null => (says?.looked !== undefined && now - Date.parse(says.looked) > LOOK_STANDS_MS ? says.looked : null);

/** How long a restart is told as under way for want of another word; then the machine is told as it is. */
export const UNDER_WAY_MS = 5 * 60_000;
type Asked = Pick<MachineState, 'pressed' | 'said'>;
/** The restart asked of the part whose end nobody said yet, however long ago it was asked. */
export const askedOf = ({ pressed }: Pick<Asked, 'pressed'>, part: RestartPart): Pressed | null => pressed?.find(({ press, stands }) => press !== 'end-older-terminals' && partOf(press) === part && (stands === 'sent' || stands === 'taken')) ?? null;
/** Chats' part can't write what is asked, by its own word. */
const cantWrite = ({ said }: Asked): boolean => said?.heard?.facts?.parts.chats?.why === 'record';
/** Whether the restart of the part waits for a quiet moment, which the machine took it for: one that can't write what is asked serves on until then. */
export const waits = (entry: Asked, part: RestartPart): boolean => part === 'chats' && askedOf(entry, part)?.stands === 'taken' && cantWrite(entry);
const isUnderWay = (entry: Asked, part: RestartPart, now: number): boolean => {
  const asked = askedOf(entry, part);
  return asked !== null && now - Date.parse(asked.at) < UNDER_WAY_MS && !waits(entry, part);
};
/** A restart of chats that was given up for a reason that still stands. */
const notYet = (entry: Asked, part: RestartPart): boolean => part === 'chats' && cantWrite(entry) && entry.pressed?.some(({ press, stands, why }) => press === 'restart-chats' && stands === 'undone' && why !== undefined) === true;
/** Whether main is to look, while the machine's page is open, what has become of a restart that waits there or was given up. */
export const looksAfter = (entry: Asked): boolean => waits(entry, 'chats') || notYet(entry, 'chats');

const DOES: Record<UpkeepAct, [words: (machine: string) => string, short: string]> = {
  update: [(machine) => `${machine} is being updated`, 'being updated'],
  start: [(machine) => `MAWS on ${machine} is starting`, 'starting'],
  restart: [(machine) => `MAWS on ${machine} is restarting`, 'restarting'],
};
/**
 * The update, start or restart over SSH that is under way: while its run goes on, and from when it could begin there for as
 * long as the machine hasn't answered since. Never longer than UNDER_WAY_MS from then: a silence that lasts is told as one.
 * Where nobody knows whether anything still goes on there, a machine that answers is told as it is, and only its silence as this.
 */
export function doingOf({ name, state, upkeep }: Pick<MachineState, 'name' | 'state' | 'upkeep'>, now: number): UnderWay | null {
  if (upkeep === undefined || (upkeep.stands !== 'going' && upkeep.quiet === null)) return null;
  if (upkeep.quiet !== null && now - Date.parse(upkeep.quiet) >= UNDER_WAY_MS) return null;
  if (upkeep.stands === 'unknown' && state === 'up') return null;
  const [words, short] = DOES[upkeep.act];
  return { act: upkeep.act, words: words(name), short };
}

const START: readonly Activity[] = ['chat', 'session', 'terminal'];
const DOING: Record<Activity, { one: string; many: boolean }> = {
  chat: { one: 'Starting chats', many: false },
  session: { one: 'Controlling sessions in a terminal', many: false },
  terminal: { one: 'Opening terminals', many: false },
  folder: { one: 'Opening folders', many: false },
  page: { one: 'Showing its pages', many: false },
};
/** What each needs of the machine's endpoint, which an older one doesn't list. Chats and sessions every one has. */
const OFFERED: Partial<Record<Activity, readonly string[]>> = { terminal: ['rl2.executor.pty-host', 'rl2.streams'], folder: ['rl2.folders'], page: ['rl2.read-open'] };

const LINES = {
  chats: 'mawsd restart --engine-host', // hands over from one that runs, and does nothing for one that doesn't
  maws: 'mawsd restart', // a new mawsd tries again what the last gave up on; its hosts that run stay
  claude: 'curl -fsSL https://claude.ai/install.sh | bash',
  // the installer puts it in ~/.local/bin, which a Mac's shell hasn't on its PATH
  signIn: 'PATH="$HOME/.local/bin:$PATH" claude auth login',
  // each starts one that isn't loaded, and restarts one that runs without a connection. launchd waits a minute with one
  // that is ended right after its start, so the Mac's does one or the other. One whose service was never made, or is broken,
  // fails both, and sminos's own setup makes it, which one from before 1.163.0 hasn't got until its marketplace is updated
  sminos: {
    darwin: 'launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.doperpowers.sminos-daemon.plist 2>/dev/null || launchctl kickstart -k gui/$(id -u)/com.doperpowers.sminos-daemon',
    linux: 'systemctl --user enable sminos-daemon.service && systemctl --user restart sminos-daemon.service',
  },
} as const;
/** sminos's own setup, by where Claude Code keeps its plugins there. */
const sminosSets = (settings: PartSays['settings']): string => `${settings === 'other' ? '"${CLAUDE_CONFIG_DIR:-$HOME/.claude}' : '~/.claude'}/plugins/marketplaces/doperpowers/sminos/bin/sminos${settings === 'other' ? '"' : ''} setup`;
// `add` leaves a marketplace that is there as it was, so it is updated: its `setup` does the rest (sminos/README.md, "Install")
const sminosSetup = (settings: PartSays['settings']): string =>
  `export PATH="$HOME/.local/bin:$PATH"; claude plugin marketplace add SSFSKIM/doperpowers && claude plugin marketplace update doperpowers && claude plugin install sminos@doperpowers && ${sminosSets(settings)}`;

const fault = (name: FaultName, kind: FaultKind, blocks: readonly Activity[], words: string, short: string | null, more: Partial<Pick<Fault, 'why' | 'presses' | 'there' | 'asOf' | 'renewal'>> = {}): Fault => ({ name, kind, blocks, words, short, presses: [], there: null, asOf: null, ...more });

export const removedWords = (machine: string): string => `This Mac is no longer allowed on ${machine}`;
/** A row's word for a machine this app keeps no link to: whether it answers, nobody here knows. */
export const NOT_LINKED = 'not connected';
export const HERE_OFFLINE = 'This Mac is offline';
export { silentWords };
export const readOnlyWords = (machine: string): string => `${machine} is set read-only`;
export const orgOldWords = (machine: string): string => `The org’s state on ${machine} is over a month old`;

function oldOrg(machine: string, renewal: Renewal | undefined): Fault {
  const words = renewal === 'here' || renewal === 'admin'
    ? `The org’s state is over a month old, so ${machine} takes nothing from here`
    : `${orgOldWords(machine)}, so it takes nothing from here`;
  const presses: Press[] = renewal === 'here' ? ['org-renew'] : renewal === 'pending' || renewal === 'blocked' ? ['org-settings'] : renewal === 'sign-in' ? ['hub-sign-in'] : [];
  return fault('org-old', 'permission', START, words, 'org state too old', { renewal, presses });
}

export const silentMachinesWords = (names: readonly string[]): string => names.length === 1 ? silentWords(names[0]!) : `${list(names)} don’t answer`;

/** What is in the way of the link; null while there is none, or while it is on its way. */
export function linkFault(phase: LinkPhase, machine: string, why: LinkWhy = NOTHING_KNOWN): Fault | null {
  if (phase === 'up') return null;
  if (phase === 'removed') return fault('removed', 'permission', ACTIVITIES, removedWords(machine), 'not allowed', { presses: ['org-settings'] });
  if (why.here) return fault('here', 'route', ACTIVITIES, HERE_OFFLINE, null);
  if (phase === 'offline' && why.doing != null) return fault('under-way', 'service', ACTIVITIES, why.doing.words, why.doing.short);
  if (why.incompatible && why.doing == null) return fault('unreadable', 'service', ACTIVITIES, `Connecting to ${machine} got an answer this MAWS can’t read. MAWS may need an update on one of the two Macs`, 'can’t be read', { presses: ['try', 'look-over-ssh'] });
  if (phase !== 'offline') return null;
  const [words, press]: [string, Press] =
    why.hub === 'expired' ? [`${machine} doesn’t answer directly, and this Mac’s hub sign-in has expired`, 'hub-sign-in']
    : why.hub === 'denied' ? [`${machine} doesn’t answer directly, and the hub no longer admits this account`, 'try']
    : why.hub === 'unreachable' ? [`Neither ${machine} nor the hub answers`, 'try']
    : [silentWords(machine), 'try'];
  return fault('silent', 'route', ACTIVITIES, words, 'doesn’t answer', { presses: [press, 'look-over-ssh'] });
}
/** Why the machine is away, as another sentence gives it for its reason: "Sending is unavailable while studio doesn’t answer". */
export function awayReason(phase: LinkPhase, machine: string, why: LinkWhy = NOTHING_KNOWN): string {
  const fault = linkFault(phase, machine, why);
  switch (fault?.name) {
    case 'under-way':
      return fault.words;
    case 'removed':
      return `this Mac isn’t allowed on ${machine}`;
    case 'here':
      return 'this Mac is offline';
    case 'unreadable':
      return `this MAWS can’t read what ${machine} answers`;
    default:
      return silentWords(machine);
  }
}
/** What is said while a link is on its way; null for any other phase. */
export const linkingWords = (phase: LinkPhase, machine: string, doing: UnderWay | null = null): string | null => (doing !== null && (phase === 'connecting' || phase === 'reconnecting') ? doing.words : phase === 'connecting' ? `Connecting to ${machine}…` : phase === 'reconnecting' ? `Reconnecting to ${machine}…` : null);

type There = Fault['there'];
/** A restart by hand looks for no room itself. */
const there = (machine: string): string => `see that the disk of ${machine} has room, and run this there`;
export const restartThere = (machine: string): NonNullable<There> => ({ words: `If that doesn’t help, ${there(machine)}:`, line: LINES.maws });
const HOSTS = {
  chats: { runs: 'runs chats', short: 'chats', press: 'restart-chats', mends: ['stopped', 'record'], record: LINES.chats },
  terminals: { runs: 'runs terminals', short: 'terminals', press: 'restart-terminals', mends: ['stopped', 'other-build'], record: LINES.maws },
} as const satisfies Record<RestartPart, { mends: readonly PartSays['why'][] } & Record<string, unknown>>;

/** `restart`: a restart of it from here is under way, waits there for its moment, can't be yet, or can be asked for; null: it is none of this Mac's. */
function hostFault(part: RestartPart, { is, why }: PartSays, machine: string, blocks: readonly Activity[], restart: 'under-way' | 'waits' | 'not-yet' | 'offered' | null): Fault | null {
  if (is === 'ok' || is === 'unknown') return null;
  const { runs, short, press, mends, record } = HOSTS[part];
  const it = `The part of MAWS that ${runs} on ${machine}`;
  if (restart === 'under-way' && is !== 'restarting') return fault(part, 'service', blocks, `${it} is being restarted`, 'restarting', why === 'record' ? { why } : {});
  const presses: readonly Press[] = restart === 'offered' && (mends as readonly PartSays['why'][]).includes(why) ? [press, 'check'] : ['check'];
  if (is === 'restarting') return fault(part, 'service', blocks, `${it} is restarting`, 'restarting');
  if (why === 'other-build') {
    return fault(part, 'service', blocks, `Another version of MAWS on ${machine} still ${runs}, and this one waits for it`, 'waits for another MAWS', {
      ...(why !== undefined && { why }), presses, there: { words: 'It goes on by itself once the other version has nothing left to run.', line: null },
    });
  }
  const [words, row] =
    why === 'stopped' ? [`${it} has stopped`, `${short} have stopped`]
    : why === 'record' ? [`${short.charAt(0).toUpperCase()}${short.slice(1)} on ${machine} need a restart`, `${short} need a restart`]
    : why === 'no-answer' ? [`${it} doesn’t answer it`, `${short} don’t answer`]
    : [`${it} doesn’t work`, `${short} don’t work`];
  const toDo: There =
    restart === 'waits' || restart === 'not-yet' ? null
    : why === 'record' ? { words: `To restart them, ${there(machine)}:`, line: record }
    // what takes up the chats again without room to write ends them
    : why === 'stopped' ? { words: `To start it again, ${part === 'chats' ? there(machine) : `run this on ${machine}`}. What runs there goes on:`, line: LINES.maws }
    : { words: `${why === 'no-answer' ? 'It is tried again by itself. ' : ''}Restarting ${machine} mends it.`, line: null }; // something holds its place that only the machine can end
  return fault(part, 'service', blocks, words, row, { ...(why !== undefined && { why }), presses, there: toDo });
}

function claudeFault({ is, settings }: PartSays, machine: string, blocks: readonly Activity[]): Fault | null {
  if (is === 'missing') return fault('claude-missing', 'service', blocks, `Claude Code isn’t installed on ${machine}`, 'no Claude Code', { presses: ['install-claude', 'check'], there: { words: `To install it, run this on ${machine}:`, line: LINES.claude } });
  if (is !== 'signed-out') return null;
  return fault('claude-signed-out', 'service', blocks, `Claude Code on ${machine} isn’t signed in`, 'needs a sign-in', { presses: ['sign-in-claude', 'check'], there: { words: `To sign in, run this on ${machine}${settings === 'other' ? ', with the settings folder that MAWS uses there, which isn’t the usual one' : ''}:`, line: LINES.signIn } });
}

function sminosFault({ is, why }: PartSays, machine: string, blocks: readonly Activity[], platform: 'darwin' | 'linux' | undefined, settings: PartSays['settings']): Fault | null {
  if (is === 'missing') {
    return fault('sminos-missing', 'bridge', blocks, `sminos isn’t installed on ${machine}`, 'no sminos', {
      presses: ['install-sminos', 'check'], there: { words: `To install it, run this on ${machine}. It names what it changes and asks first:`, line: sminosSetup(settings) },
    });
  }
  if (is !== 'down') return null;
  const there: There = platform === undefined ? null : { words: `To ${why === 'not-running' ? 'start' : 'restart'} it, run this on ${machine}:`, line: `${LINES.sminos[platform]} || { PATH="$HOME/.local/bin:$PATH" claude plugin marketplace update doperpowers; ${sminosSets(settings)}; }` };
  if (why === 'not-running') return fault('sminos-stopped', 'bridge', blocks, `sminos isn’t running on ${machine}`, 'sminos isn’t running', { presses: ['start-sminos', 'check'], there });
  return fault('sminos-apart', 'bridge', blocks, `sminos on ${machine} isn’t connected to MAWS there`, 'sminos isn’t connected', { presses: ['start-sminos', 'check'], there });
}

const list = (words: readonly string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)!}`);
const lower = (words: string): string => words.charAt(0).toLowerCase() + words.slice(1);

/** What a person without the right is told, each activity by its name. */
function noRight(activity: Activity, machine: string): Fault {
  const words = activity === 'chat' ? `You can’t start chats on ${machine}` : activity === 'terminal' ? `You can’t open terminals on ${machine}` : `Only the owners of ${machine} can open its folders`;
  return fault('no-right', 'permission', [activity], words, null);
}

const RANK: Record<FaultKind, number> = { route: 0, permission: 1, service: 2, bridge: 3, view: 4 };
const weight = ({ blocks, asOf, kind }: Fault): number =>
  (asOf === null ? 0 : 1_000) + (blocks.length === ACTIVITIES.length ? 0 : blocks.length === 0 ? 900 : 100 * (1 + Math.min(...blocks.map((each) => ACTIVITIES.indexOf(each))))) + RANK[kind];

/**
 * The condition of one other machine. `entry`: as main lists it (MachineState), whose `said` holds what the machine said
 * of itself, whether that is live, and what became of the last check.
 */
export function conditionOf(entry: MachineState, now: number, given: Omit<LinkWhy, 'incompatible'> = NOTHING_KNOWN, renewal?: Renewal): Condition {
  const { name: machine, said, capabilities, rights, owner } = entry;
  const phase = phaseOf(entry, now);
  const heard = said?.heard;
  const live = phase === 'up' && heard?.live === true;
  const asOf = heard === undefined || live ? null : heard.at;
  const older = phase === 'up' && capabilities !== undefined && !capabilities.includes(MACHINE_SAYS_CAPABILITY);
  const doing = doingOf(entry, now);
  const base = { phase, linking: linkingWords(phase, machine, doing), asOf, older, underWay: doing };
  const route = linkFault(phase, machine, { ...given, incompatible: entry.incompatible === true, doing });
  if (route !== null) return { ...base, linking: null, does: Object.fromEntries(ACTIVITIES.map((each) => [each, { is: 'no', why: route, asOf: null }])) as Condition['does'], faults: [route], first: route, parts: heard?.facts?.parts ?? {} };

  // ---- What this person may do there: the statement's word while it is live, else the rights the channel gave ----
  const faults: Fault[] = [];
  const barred = new Map<Activity, Fault>();
  const may = live ? heard.may : undefined;
  const allowed = may ?? (phase === 'up' && rights !== undefined ? { chat: rights.includes('spawn'), terminal: rights.includes('shell'), folder: owner === undefined ? null : owner, closed: undefined } : null);
  if (allowed !== null) {
    const { closed } = allowed;
    if (closed !== undefined) {
      const stop =
        closed === 'read-only'
          ? fault('read-only', 'permission', START, `${readOnlyWords(machine)}, so nothing can be started or changed there from here`, 'read-only', { there: { words: `To change that, run this on ${machine}:`, line: 'mawsd endpoint policy --read-only off' } })
          : oldOrg(machine, renewal);
      faults.push(stop);
      for (const each of START) barred.set(each, stop);
      if (allowed.folder === false) barred.set('folder', noRight('folder', machine)); // reading one is no change, and its owners' alone all the same
    } else if (!allowed.chat && !allowed.terminal && allowed.folder !== true) {
      const none = fault('no-right', 'permission', ['chat', 'terminal', 'folder'], `You can’t start work on ${machine}`, null);
      faults.push(none);
      for (const each of none.blocks) barred.set(each, none);
    } else {
      for (const each of ['chat', 'terminal', 'folder'] as const) if (allowed[each] === false) barred.set(each, noRight(each, machine));
    }
  }

  // ---- What its MAWS doesn't give, by its own list ----
  const lacks = capabilities === undefined ? [] : ACTIVITIES.filter((each) => !barred.has(each) && (OFFERED[each] ?? []).some((name) => !capabilities.includes(name)));
  if (lacks.length > 0) {
    const older = fault('older', 'service', lacks, `${list(lacks.map((each, i) => (i === 0 ? DOING[each].one : lower(DOING[each].one))))} ${lacks.length > 1 ? 'need' : 'needs'} a newer MAWS than the one on ${machine}`, 'older MAWS', { presses: ['update-maws'] });
    faults.push(older);
    for (const each of lacks) barred.set(each, older);
  }

  // ---- Its parts ----
  const facts = heard?.facts;
  const parts = facts?.parts ?? {};
  // what it needs is the machine's to say; of one that said nothing, a chat met there tells by what this build's needs
  const needs = (each: Activity): readonly string[] | null => (facts === undefined ? NEEDS[each] : (facts.needs[each] ?? null));
  const blocks = (part: Part): Activity[] => ACTIVITIES.filter((each) => !barred.has(each) && needs(each)?.includes(part) === true);
  // a chat this person sees tells more than an older look: it was refused for the sign-in, or answered in spite of one
  const met = parts.claude?.why === 'gateway' ? undefined : said?.signIn;
  const claude: PartSays | undefined =
    met?.is === 'refused' ? { ...parts.claude, is: 'signed-out', looked: met.at }
    : met?.is === 'answered' && parts.claude !== undefined && parts.claude.is !== 'ok' ? { ...parts.claude, is: 'ok', looked: met.at }
    : parts.claude;
  const found = new Map<string, Fault>();
  const since = (says: PartSays | undefined): string | null => lookedThen(says, now);
  const tell = (part: Part, says: PartSays | undefined, of: (says: PartSays, blocks: readonly Activity[]) => Fault | null): void => {
    const seen = says === undefined ? null : of(says, blocks(part));
    if (seen === null || says === undefined || seen.blocks.length === 0) return;
    const old = since(says);
    const told = { ...seen, asOf: old ?? (met !== undefined && says === claude ? null : asOf) };
    found.set(part, told);
    faults.push(told);
  };
  const restart = (part: RestartPart) => (isUnderWay(entry, part, now) ? 'under-way' : waits(entry, part) ? 'waits' : notYet(entry, part) ? 'not-yet' : mayRestart(entry, live) ? 'offered' : null);
  tell('chats', parts.chats, (says, on) => hostFault('chats', says, machine, on, restart('chats')));
  tell('terminals', parts.terminals, (says, on) => hostFault('terminals', says, machine, on, restart('terminals')));
  tell('claude', claude, (says, on) => claudeFault(says, machine, on));
  tell('sminos', parts.sminos, (says, on) => sminosFault(says, machine, on, facts?.platform, claude?.settings));

  if (phase === 'up' && said?.check === 'failed') {
    faults.push(fault('unchecked', 'view', [], heard === undefined ? `${machine} answers, but not the last check` : `What is below is from ${formatAgo(Math.max(0, now - Date.parse(heard.at)))}; ${machine} answers, but not the last check`, null, { presses: ['check'] }));
  }

  const does = Object.fromEntries(
    ACTIVITIES.map((each): [Activity, Doing] => {
      const bar = barred.get(each);
      if (bar !== undefined) return [each, { is: 'no', why: bar, asOf: null }];
      const on = needs(each) ?? [];
      const inWay = on.map((part) => found.get(part)).filter((it) => it !== undefined).sort((a, b) => weight(a) - weight(b))[0];
      if (inWay !== undefined) return [each, { is: inWay.asOf === null ? 'no' : 'unknown', why: inWay, asOf: null }];
      const saysOf = (part: string) => (part === 'claude' ? claude : (PARTS as readonly string[]).includes(part) ? parts[part as Part] : undefined);
      const well = live && on.length > 0 && on.every((part) => saysOf(part)?.is === 'ok');
      return [each, { is: well ? 'yes' : 'unknown', why: null, asOf: well ? (on.map((part) => since(saysOf(part))).filter((then) => then !== null).sort()[0] ?? null) : null }];
    }),
  ) as Condition['does'];
  faults.sort((a, b) => weight(a) - weight(b));
  return { ...base, does, faults, first: faults[0] ?? null, parts: claude === undefined ? parts : { ...parts, claude } };
}

/** Whether this person may ask a restart of it: by its own word now, and where it takes one. */
const mayRestart = ({ said, capabilities }: MachineState, live: boolean): boolean => live && said?.heard?.may?.manage === true && capabilities?.includes(MACHINE_RESTART_CAPABILITY) === true;
/** Whether terminals of an older service can be ended from here, by who may use the terminals there too, since nobody else is told of one. They work, so they are no fault, and only the machine's page tells of them. */
export const endsOlder = (entry: MachineState, { phase, parts }: Condition): boolean =>
  entry.said?.heard?.older === true && parts.terminals?.is === 'ok' && entry.said.heard.may?.terminal === true && mayRestart(entry, phase === 'up' && entry.said.heard.live);

/**
 * Whether what runs there is told only as it was last heard, of a machine that is reached: the part that knows of it has
 * stopped. sminos tells of the sessions in a terminal.
 */
export function heardLast(entry: Pick<MachineState, 'said'> | undefined, of: 'chats' | 'terminals' | 'sminos'): boolean {
  const heard = entry?.said?.heard;
  const is = heard?.live === true ? heard.facts?.parts[of]?.is : undefined;
  return is === 'down' || is === 'restarting' || is === 'missing';
}

/** Why the activity can't be begun there now, or null: only what is so now closes it, never what was found a while ago. */
export function closedNow({ does }: Condition, activity: Activity): Fault | null {
  const { is, why } = does[activity];
  // what a look found is told and closes nothing: the start itself says the truth
  return is === 'no' && why !== null && why.name !== 'claude-missing' && why.name !== 'claude-signed-out' ? why : null;
}

/**
 * What a row says of it beside its name, or null: this Mac's own faults and what is as it should be are said by no row. A
 * row has no room for a time, so of a machine that isn't reached it says nothing of the parts; what the last look found
 * stands there until another does.
 */
export const rowWords = ({ faults, asOf: heard, phase, underWay }: Condition): string | null => (underWay !== null && phase !== 'offline' && phase !== 'removed' ? underWay.short : null) ?? faults.find(({ short, asOf }) => short !== null && (asOf === null || heard === null))?.short ?? null;

/** A fault's words with their time, where it isn't of now. */
export const faultWords = ({ words, asOf }: Fault, now: number): string => (asOf === null ? words : `${words}, as of ${formatAgo(Math.max(0, now - Date.parse(asOf)))}`);
