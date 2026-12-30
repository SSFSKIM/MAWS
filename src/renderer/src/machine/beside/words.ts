// Every word of "studio, beside this Mac" (RW10 G11), and which line of it says what: a comparison (@shared/customized/beside)
// turned into the sections of the page. The heading's number is the number of lines that aren't the same.
import { formatAgo, formatClock, formatShortDate } from '@shared/app/date-format';
import type { Beside, State } from '@shared/customized/beside';
import type { INSTRUCTIONS } from '@shared/customized/contract';
import { PERMISSION_MODE_LABELS } from '@shared/sessions/permission-mode-labels';
import { MAWS_TOOLS, SESSIONS } from '../../settings-tab/copy';
import { formatSize } from '../../tools/code/copy';

export const ICONS = ['plugin', 'marketplace', 'skill', 'instruction', 'connector', 'setting', 'maws'] as const;
export type Icon = (typeof ICONS)[number];
/** A line under a thing that is opened. */
export interface Detail { key?: string; name: string; says: string; mono: boolean }
export interface Row {
  key: string;
  icon: Icon;
  name: string;
  mono: boolean;
  what: string;
  end: string;
  /** Counted; `more`: only the other machine has it; `same`: folded away; `unknown`: neither. */
  is: 'counted' | 'more' | 'same' | 'unknown';
  details: Detail[];
  /** The folder there that shows it. */
  open: string | null;
}
export type SectionName = 'plugins' | 'skills' | 'instructions' | 'connectors' | 'settings' | 'maws';
export interface Section { name: SectionName; label: string; rows: Row[]; same: Row[]; notes: string[] }

export const BESIDE = {
  row: 'Skills, plugins, connectors and settings, beside this Mac’s',
  part: 'Customize',
  looking: 'Looking at both…',
  again: 'Look again',
  open: (machine: string) => `Open on ${machine}`,
  openOf: (name: string, machine: string) => `Open ${name} on ${machine}`,
  openFolder: (machine: string) => `Open Claude’s folder on ${machine}`,
  sections: { plugins: 'Plugins', skills: 'Skills', instructions: 'Instructions', connectors: 'Connectors', settings: 'Settings', maws: 'Chats in MAWS' } satisfies Record<SectionName, string>,
  same: (count: number) => `${count} the same`,
  older: 'Seeing it needs a newer MAWS there.',
  account: 'Those of your claude.ai account come with the sign-in there.',
} as const;

const things = (count: number): string => `${count} ${count === 1 ? 'thing' : 'things'}`;
export interface Told { words: string; more: string[] }
export function headOf(machine: string, beside: Beside): Told {
  const { differs, extra } = beside;
  const parts = [beside.plugins, beside.marketplaces, beside.skills, beside.instructions, beside.connectors, beside.settings, beside.maws];
  const rows: { is: string }[] = [...beside.plugins.rows, ...beside.skills.rows, ...beside.instructions.rows, ...beside.settings.runs];
  const whole = parts.every(({ read }) => read.here && read.there) && rows.every(({ is }) => is !== 'unknown');
  const also = extra === 0 ? [] : [`It has ${things(extra)} ${differs > 0 ? 'that aren’t here' : 'more'}.`.replace('1 thing that aren’t', '1 thing that isn’t')];
  if (differs > 0) return { words: `${machine} differs from this Mac in ${things(differs)}`, more: ['What your chats have there, beside what they have here.', ...also] };
  return { words: whole ? `${machine} is set up like this Mac` : `${machine} is set up like this Mac, as far as it could be read`, more: also };
}
export type Why = 'offline' | 'not-offered' | 'gone' | 'here' | 'there';
/** `at`: when what is still below was read. */
export function unreadHead(machine: string, why: Why, at: string | null): Told {
  const below = at === null ? [] : [`What is below is from ${at}.`];
  switch (why) {
    case 'offline': return { words: `${machine} doesn’t answer`, more: [...below, `It is looked at again once ${machine} is back.`] };
    case 'not-offered': return { words: `How ${machine} is set up isn’t known here`, more: [`${BESIDE.older} Chats there work as always.`] };
    case 'gone': return { words: `How ${machine} is set up is for its owners alone`, more: [] };
    case 'here': return { words: 'This Mac’s own setup couldn’t be read', more: [...below] };
    case 'there': return { words: `How ${machine} is set up couldn’t be read`, more: [...below] };
  }
}
/** "Looked just now", and later when. */
export const lookedWords = (at: number, now: number): string => (now - at < 60_000 ? 'Looked just now' : now - at < 86_400_000 ? `Looked at ${formatClock(at)}` : `Looked ${formatShortDate(at, now)}`);
export const atWords = (at: number, now: number): string => (now - at < 86_400_000 ? formatClock(at) : formatShortDate(at, now));

const KIND: Record<(typeof INSTRUCTIONS)[number], string> = { memory: '', rule: 'a rule', agent: 'an agent', command: 'a command', style: 'an output style' };
export const SETTINGS: Readonly<Record<string, string>> = {
  model: 'Model', effortLevel: 'Effort', fallbackModel: 'Fallback model', advisorModel: 'Advisor model', 'permissions.defaultMode': 'Mode of new sessions', theme: 'Theme', language: 'Language', outputStyle: 'Output style', editorMode: 'Editor mode',
  alwaysThinkingEnabled: 'Thinking', autoCompactEnabled: 'Compact by itself', autoMemoryEnabled: 'Memory', fileCheckpointingEnabled: 'Checkpoints', cleanupPeriodDays: 'Days a conversation is kept', autoUpdatesChannel: 'Update channel',
  'sandbox.enabled': 'Sandbox', verbose: 'Verbose', includeCoAuthoredBy: 'Co-author line', disableAllHooks: 'All hooks off', attribution: 'Attribution', statusLine: 'Status line', fileSuggestion: 'File suggestions', apiKeyHelper: 'API key program',
};
export const LISTS: Readonly<Record<string, readonly [string, string]>> = {
  'permissions.allow': ['rule that allows', 'rules that allow'], 'permissions.ask': ['rule that asks', 'rules that ask'], 'permissions.deny': ['rule that denies', 'rules that deny'],
  'permissions.additionalDirectories': ['further folder', 'further folders'], 'sandbox.excludedCommands': ['command outside the sandbox', 'commands outside the sandbox'],
};
export const MAWS: Readonly<Record<string, string>> = {
  agentModel: SESSIONS.subagent, autoFallback: SESSIONS.autoFallback, archiveDays: SESSIONS.archive, idleMinutes: 'Ends an idle session after', toHuman: 'To-human', hooks: 'Your hooks', pluginsOff: 'Plugins left out',
  relayUnreachable: 'Without the gateway', defaultRoute: 'Route', memoryLimit: 'Memory for sessions', ownClaudeCode: 'A Claude Code of its own',
  ...Object.fromEntries(Object.entries(MAWS_TOOLS.groups).map(([group, { word }]) => [`tools.${group}`, `${MAWS_TOOLS.tools}: ${word}`])), 'tools.question': MAWS_TOOLS.question,
};
type Plain = string | number | boolean;
export function valueWords(key: string, value: Plain): string {
  if (key === 'memoryLimit') return value === false ? 'no limit' : value === 0 ? 'by itself' : `${Math.round(Number(value) / 102.4) / 10} GB`;
  if (key === 'archiveDays') return value === 0 ? 'never' : `${value} days`;
  if (key === 'idleMinutes') return value === 0 ? 'never' : `${value} minutes`;
  if (value === '') return key === 'agentModel' ? 'inherit' : 'none';
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (key === 'permissions.defaultMode' || key === 'autoFallback') return Object.hasOwn(PERMISSION_MODE_LABELS, value) ? PERMISSION_MODE_LABELS[value as keyof typeof PERMISSION_MODE_LABELS] : String(value);
  return String(value);
}

const RUNS: Readonly<Record<string, string>> = { hooks: 'hooks', servers: 'a server', monitors: 'a monitor', mods: 'mods' };
const detail = (name: string, says: string, mono = false): Detail => ({ name, says, mono });
/** What of a plugin runs by itself. */
export const runsWords = (runs: readonly string[]): string => listed(runs.map((each) => (Object.hasOwn(RUNS, each) ? RUNS[each]! : each)));
const ends = (machine: string, is: State): string => (is === 'absent' ? `not on ${machine}` : is === 'extra' ? `only on ${machine}` : is === 'different' ? 'differs' : '');
const placed = (is: State): Row['is'] => (is === 'same' ? 'same' : is === 'extra' ? 'more' : is === 'unknown' ? 'unknown' : 'counted');
export const listed = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`);
const day = (at: number, now: number): string => (now - at < 60_000 ? 'just now' : now - at < 86_400_000 ? formatAgo(now - at) : formatShortDate(at, now));
const newerWords = (newer: { side: 'here' | 'there'; at: number } | null, machine: string, now: number): string => (newer === null ? 'differs' : `newer ${newer.side === 'here' ? 'here' : `on ${machine}`}, ${day(newer.at, now)}`);
function whyWords(why: { side: 'here' | 'there'; of: string }, machine: string): string {
  const where = why.side === 'here' ? 'here' : `on ${machine}`;
  return why.of === 'elsewhere' ? `not read: outside the home ${where}` : why.of === 'too-large' ? `too large to compare ${where}` : `couldn’t be read ${where}`;
}

export function sectionsOf(beside: Beside, machine: string, now: number): Section[] {
  const { folder } = beside;
  const row = (icon: Icon, id: string, is: State, given: Partial<Row>): Row => ({ key: `${icon} ${id}`, icon, name: id, mono: false, what: '', end: ends(machine, is), is: placed(is), details: [], open: null, ...given });
  const section = (name: SectionName, reads: { here: boolean; there: boolean }[], rows: Row[], notes: string[] = []): Section => {
    const label = BESIDE.sections[name];
    const unread = (['there', 'here'] as const).filter((side) => reads.some((read) => !read[side])).map((side) => `Not all of these could be read ${side === 'here' ? 'here' : `on ${machine}`}, so what is missing isn’t said.`);
    const order = { counted: 0, unknown: 1, more: 2, same: 3 };
    return { name, label, rows: rows.filter(({ is }) => is !== 'same').sort((a, b) => order[a.is] - order[b.is]), same: rows.filter(({ is }) => is === 'same'), notes: [...unread, ...notes] };
  };

  const plugins = beside.plugins.rows.map(({ id, is, here, there, faulty, values, why }) => {
    const cut = id.lastIndexOf('@');
    const said = is !== 'different' ? [] : [
      ...(here!.version !== null && there!.version !== null && here!.version !== there!.version ? [`${there!.version}, here ${here!.version}`] : []),
      ...(here!.on !== there!.on ? [there!.on ? 'on there, off here' : 'off there'] : []),
      ...(faulty ? ['doesn’t load there'] : []),
      ...(values.length > 0 ? [`its ${listed(values)} differs`] : []),
    ];
    const unread = why === null ? '' : `its ${why.of === 'values' ? 'values aren’t' : 'version isn’t'} known ${why.side === 'here' ? 'here' : `on ${machine}`}`;
    const shown = there ?? here!;
    const details = [
      ...(shown.version !== null ? [detail('Version', shown.version)] : []),
      ...(shown.on ? [] : [detail('Off', '')]),
      ...(shown.runs !== null && shown.runs.length > 0 ? [detail('Runs by itself', runsWords(shown.runs))] : []),
      ...(faulty ? [detail(`Doesn’t load on ${machine}`, '')] : []),
    ];
    return row('plugin', id, is, { details, name: cut > 0 ? id.slice(0, cut) : id, what: cut > 0 ? id.slice(cut + 1) : '', end: said.length > 0 ? said.join(', ') : is === 'unknown' ? unread : is === 'same' ? (there === null ? `off here, not on ${machine}` : [there.version, there.on ? null : 'off'].filter(Boolean).join(', ')) : ends(machine, is) });
  });
  const marketplaces = beside.marketplaces.rows.filter(({ withPlugin }) => !withPlugin).map(({ id, is, from, local }) =>
    row('marketplace', id, is, { what: ['a marketplace', local ? 'a folder' : from].filter(Boolean).join(', '), end: is === 'different' ? `another source on ${machine}` : ends(machine, is) }));

  const skills = beside.skills.rows.map(({ id, is, about, files, alike, there, why }) => {
    const told = files.map(({ path, is: what, key, newer }) => ({ name: path, mono: true, says: key ? 'has its own keys, so it isn’t compared' : what === 'different' ? newerWords(newer, machine, now) : is === what ? '' : ends(machine, what) }));
    const differ = files.filter((file) => !file.key && file.is !== 'extra').length;
    return row('skill', id, is, {
      what: about ?? '',
      end: why !== null && is === 'unknown' ? whyWords(why, machine) : is === 'different' ? `differs in ${differ} ${differ === 1 ? 'file' : 'files'}` : ends(machine, is),
      details: told.length === 0 ? [] : [...told, ...(alike > 0 ? [{ name: `${alike} more ${alike === 1 ? 'file is' : 'files are'} the same`, says: '', mono: false }] : [])],
      open: there ? `${folder}/skills/${id}` : null,
    });
  });

  const instructions = beside.instructions.rows.map(({ id, kind, is, newer, there, why }) =>
    row('instruction', id, is, {
      details: there === null ? [] : [detail(formatSize(there.size), `changed ${day(there.at, now)}`)],
      name: kind === 'memory' ? id : id.replace(/^[^/]+\//, '').replace(/\.md$/, ''), what: KIND[kind],
      end: why !== null && is === 'unknown' ? whyWords(why, machine) : is === 'different' ? (newer === null ? 'differs' : newerWords(newer, machine, now)) : ends(machine, is),
      open: there === null ? null : id.includes('/') ? `${folder}/${id.slice(0, id.lastIndexOf('/'))}` : folder,
    }));

  const connectors = beside.connectors.rows.map(({ id, is, of, here, there, lacks, address, names, sets, private: hidden }) => {
    const { host, program } = (there ?? here)!;
    const other = here === null || there === null || (here.host === host && here.program === program) ? null : here.host ?? (here.program === null ? null : `runs ${here.program}`);
    const said = is !== 'different' ? [] : [...(address ? [host === null ? 'started otherwise there' : 'another address there'] : []), ...(names.length > 0 ? [`${listed(names)} ${names.length === 1 ? 'differs' : 'differ'}`] : [])];
    return row('connector', `${of} ${id}`, is, {
      details: [...(other === null ? [] : [detail('Here', other)]), ...[...new Set([...sets, ...names])].map((name) => detail(name, !sets.includes(name) ? `not on ${machine}` : names.includes(name) ? 'differs' : 'set', true))],
      name: id, what: [host ?? (program === null ? null : `runs ${program}${lacks ? `, which ${machine} lacks` : ''}`), of === 'maws' ? hidden ? 'in MAWS’s chats alone. Its address may hold a key, so it stays there' : 'in MAWS’s chats alone' : null].filter(Boolean).join(', '),
      end: said.length > 0 ? said.join(', ') : is === 'different' ? 'can’t start there' : ends(machine, is),
    });
  });

  const { values, entries, runs, variables } = beside.settings;
  const settings = [
    ...values.map(({ id, is, here, there }) => {
      const known = Object.hasOwn(SETTINGS, id);
      const [h, t] = [here, there].map((value) => (value === null ? null : valueWords(id, value)));
      const end = is === 'absent' ? (h === null ? `not set on ${machine}` : `not set on ${machine}, here ${h}`) : is === 'extra' ? (t === null ? `set only on ${machine}` : `${t}, not set here`) : is === 'different' ? (h === null || t === null ? 'differs' : `${t}, here ${h}`) : (t ?? '');
      return row('setting', `value ${id}`, is, { name: known ? SETTINGS[id]! : id, mono: !known, end });
    }),
    ...entries.map(({ id, is, entries: each }) => {
      const [one, many] = LISTS[id] ?? [`entry of ${id}`, `entries of ${id}`];
      return row('setting', `${id} ${is}`, is, { name: `${each.length} ${each.length === 1 ? one : many}`, details: each.map((entry, i) => ({ key: `entry ${id} ${is} ${i}`, name: entry ?? 'One that isn’t shown, since it may hold a key', says: '', mono: entry !== null })) });
    }),
    ...runs.map(({ id, on, is, here, there, lacks, file }) => {
      const key = id.slice(0, id.indexOf(' '));
      const what = (side: typeof here): string => (side === null ? '' : side.script !== null ? `runs ${side.script}` : side.program !== null ? `runs ${side.program}` : '');
      const side = (there ?? here)!;
      const shown = what(side);
      const by = side.script === null || side.script.split('/').at(-1) === side.program ? '' : ` with ${side.program}`; // the program is what isn't there
      return row('setting', `run ${id}`, is, {
        name: key === 'hooks' ? `Hook on ${on ?? 'an event'}` : (SETTINGS[key] ?? key), mono: key !== 'hooks' && !Object.hasOwn(SETTINGS, key), what: shown === '' ? '' : `${shown}${lacks ? `${by}, which ${machine} lacks` : ''}`,
        details: here === null || there === null || what(here) === '' || what(here) === shown ? [] : [detail('Here', what(here))],
        end: is !== 'different' && is !== 'unknown' ? ends(machine, is) : file === 'absent' ? `its file isn’t on ${machine}` : file === 'different' ? 'its file differs' : file === 'unknown' ? 'its file couldn’t be read' : lacks ? 'can’t start there' : 'differs',
      });
    }),
    ...variables.map(({ id, is }) => row('setting', `env ${id}`, is, { name: id, mono: true, what: 'a variable' })),
  ];
  const maws = beside.maws.rows.map(({ id, is, here, there }) => {
    const [h, t] = [here, there].map((value) => (value === null ? null : valueWords(id, value)));
    return row('maws', id, is === 'different' ? 'different' : 'same', { name: MAWS[id] ?? id, end: h === null || t === null || (id === 'pluginsOff' && is === 'different') ? (is === 'different' ? 'differs' : '') : h === t ? t : `${t}, here ${h}` });
  });

  return [
    section('plugins', [beside.plugins.read, beside.marketplaces.read], [...plugins, ...marketplaces]),
    section('skills', [beside.skills.read], skills),
    section('instructions', [beside.instructions.read], instructions),
    section('connectors', [beside.connectors.read], connectors, [BESIDE.account]),
    section('settings', [beside.settings.read], settings),
    section('maws', [beside.maws.read], maws),
  ].filter(({ rows, same, notes, name }) => rows.length + same.length > 0 || notes.length > (name === 'connectors' ? 1 : 0));
}
