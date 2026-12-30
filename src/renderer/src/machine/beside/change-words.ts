// Every word of a change to another machine's setup (RW10 G11, P2): what a row offers, the list that is looked over, how it
// goes and what came of it. The things themselves are named as the page names them.
import { ITEMS_MAX, type End, type WhyRefused } from '@shared/customized/act';
import { isFileDo, type FileDo } from '@shared/customized/act-files';
import { isSettingDo, type SettingDo } from '@shared/customized/act-settings';
import { SETTINGS_DONE, anySettings, settingActs, settingLine, settingName } from './setting-words';
import type { Beside } from '@shared/customized/beside';
import type { Changing, Do, Listed, Option, Thing } from '@shared/customized/list';
import { refusalWords } from '@shared/machine/restart-words';
import { CONNECTOR_ACTS, CONNECTOR_DONE, connectorActs, connectorAsked, connectorLine, connectorOption, connectorToList, isConnector, mayWantSignIn } from './connector-words';
import { anyFiles, fileActs, fileAsked, fileLine, fileName, fileOptionWords, FILES_DONE, FILES_REFUSED, filesWhyNot, keptWords, withoutWords } from './file-words';
import { atWords, listed as named, runsWords } from './words';

export interface Act { thing: Thing; label: string }
const ACTS: Record<Exclude<Do, FileDo | SettingDo>, string> = {
  'plugin-add': 'Add…', 'plugin-update': 'Update…', 'plugin-on': 'Turn on…', 'plugin-off': 'Turn off…', 'plugin-set': 'Its options…', 'plugin-remove': 'Remove…',
  'marketplace-add': 'Add…', 'marketplace-update': 'Update…', 'marketplace-remove': 'Remove…',
  ...CONNECTOR_ACTS,
};
export const nameOf = ({ do: act, id }: Thing): string => (isSettingDo(act) ? settingName({ do: act, id }) : isFileDo(act) ? fileName({ do: act, id }) : act.startsWith('plugin') && id.lastIndexOf('@') > 0 ? id.slice(0, id.lastIndexOf('@')) : id);
const marketOf = (id: string): string => id.slice(id.lastIndexOf('@') + 1);

/** What a machine takes beside plugins: connectors; skills and instructions, with its name for their words. */
export interface Takes { settings?: boolean; connectors: boolean; files: string | null }
/** What each thing offers, by its row's key; the one it is most likely opened for first. */
export function actsOf(beside: Beside, takes: Takes): ReadonlyMap<string, Act[]> {
  const { plugins, marketplaces, connectors } = beside;
  const acts = (id: string, ...all: Exclude<Do, FileDo | SettingDo>[]): Act[] => all.map((each) => ({ thing: { do: each, id }, label: ACTS[each] }));
  const options = (here: { options?: true | undefined } | null): Exclude<Do, FileDo | SettingDo>[] => (here?.options === true ? ['plugin-set'] : []); // what they are is read on this Mac
  const used = new Set(plugins.rows.filter(({ there }) => there !== null).map(({ id }) => marketOf(id)));
  return new Map([
    ...plugins.rows.map(({ id, here, there, values }): [string, Act[]] => [`plugin ${id}`,
      there === null ? acts(id, 'plugin-add')
      : !there.on ? acts(id, 'plugin-on', 'plugin-update', 'plugin-remove')
      : here !== null && here.version !== there.version ? acts(id, 'plugin-update', ...options(here), 'plugin-off', 'plugin-remove')
      : values.length > 0 && here?.options === true ? acts(id, 'plugin-set', 'plugin-update', 'plugin-off', 'plugin-remove')
      : acts(id, 'plugin-off', 'plugin-update', ...options(here), 'plugin-remove')]),
    // Claude Code takes a marketplace's plugins with it, so one that has some there isn't removed from here
    ...marketplaces.rows.filter(({ withPlugin }) => !withPlugin).map(({ id, is }): [string, Act[]] => [`marketplace ${id}`, is === 'absent' ? acts(id, 'marketplace-add') : used.has(id) ? acts(id, 'marketplace-update') : acts(id, 'marketplace-update', 'marketplace-remove')]),
    ...(takes.connectors ? connectors.rows : []).map((row): [string, Act[]] => [`connector ${row.of} ${row.id}`, acts(row.id, ...connectorActs(row))]),
    ...(takes.settings ? settingActs(beside) : []),
    ...(takes.files === null ? [] : fileActs(beside, takes.files)),
  ]);
}
/** Whether the whole list would have a line (main makes it: src/main/machines/setup-list.ts). */
export const anyToList = (beside: Beside, takes: Takes): boolean => (takes.settings === true && anySettings(beside)) || (takes.files !== null && anyFiles(beside)) || (takes.connectors && beside.connectors.rows.some(connectorToList)) || anyPlugins(beside);
const anyPlugins = ({ plugins, marketplaces }: Beside): boolean => plugins.rows.some(({ is, here, there, values }) => here !== null && (is === 'absent' || (is === 'different' && there !== null && (here.version !== there.version || here.on !== there.on || (values.length > 0 && here.options === true))))) || marketplaces.rows.some(({ is, withPlugin }) => is === 'absent' && !withPlugin);

export const CHANGE = {
  all: 'Make it like this Mac…',
  first: (machine: string) => `Shows the list first. Nothing on ${machine} is removed.`,
  older: (machine: string) => `To change it from here, ${machine} needs a newer MAWS.`,
  more: (name: string) => `More for ${name}`,
  chats: (machine: string) => `Chats that run on ${machine} may take this on while they run, other people’s too.`,
  groups: (machine: string) => ({ added: 'Added', raised: 'Brought up to this Mac’s', otherwise: `Different on ${machine}. Tick what to replace with this Mac’s`, asked: '' }),
  runs: 'Runs code there:',
  cancel: 'Cancel', close: 'Close', stop: 'Stop', stopping: 'Stopping…',
  going: (machine: string) => `Asking ${machine}…`,
  making: 'Making the list…',
  read: 'Read it…',
  fill: 'Fill in…',
  fillOf: (name: string) => `Fill in what ${name} is given`,
  readOf: (name: string) => `Read the command of ${name}`,
  mine: 'This Mac’s',
  mineOf: (title: string) => `This Mac’s ${title}`,
  typed: (title: string, machine: string) => `${title}, for ${machine}`,
  command: (machine: string) => `Its marketplace asks to run this on ${machine}:`,
  done: (names: string[], also: string[], kept: string | null = null) => [named(names), also.length === 0 ? '' : `${named(also)} came along`, kept ?? ''].filter(Boolean).join('. '),
  parts: { undone: 'Not done', yours: 'Left to you', done: 'Done', unknown: 'Not known' },
} as const;

const things = (count: number): string => `${count} ${count === 1 ? 'thing' : 'things'}`;
export interface Asked { title: string; lead: string | null; act: string; danger: boolean }
/** Over the list. `of`: the one thing it is about. */
export function askedOf(machine: string, of: Thing | null, ticked: number, thing?: Listed): Asked {
  if (of === null) return { title: `Make ${machine} like this Mac`, lead: `${ticked === 0 ? 'Nothing goes' : `${things(ticked)} ${ticked === 1 ? 'goes' : 'go'}`} to ${machine}. What only ${machine} has stays as it is.${ticked >= ITEMS_MAX ? ` At most ${ITEMS_MAX} go at once.` : ''}`, act: `Change ${machine}`, danger: false };
  if (isFileDo(of.do)) return fileAsked(machine, of, thing);
  const name = nameOf(of);
  if (isSettingDo(of.do)) {
    const remove = of.do.endsWith('-remove');
    return { title: remove ? `Remove ${name} from ${machine}` : `Change ${name} on ${machine}`, lead: null, act: remove ? `Remove from ${machine}` : `Change ${machine}`, danger: remove };
  }
  if (isConnector(of.do)) return connectorAsked(of.do, name, machine);
  const say = (title: string, act: string, lead: string | null = null, danger = false): Asked => ({ title, act, lead, danger });
  switch (of.do) {
    case 'plugin-add': case 'marketplace-add': return say(`Add ${name} to ${machine}`, `Add to ${machine}`);
    case 'plugin-update': case 'marketplace-update': return say(`Update ${name} on ${machine}`, `Update on ${machine}`);
    case 'plugin-on': return say(`Turn on ${name} on ${machine}`, 'Turn on');
    case 'plugin-off': return say(`Turn off ${name} on ${machine}`, 'Turn off', 'It stays there, and is no part of new chats.');
    case 'plugin-set': return say(`The options of ${name} on ${machine}`, `Set on ${machine}`);
    case 'plugin-remove': return say(`Remove ${name} from ${machine}`, `Remove from ${machine}`, `What it kept on ${machine} goes with it. This Mac’s stays.`, true);
    case 'marketplace-remove': return say(`Remove ${name} from ${machine}`, `Remove from ${machine}`, null, true);
  }
}

const NO = (thing: Thing, machine: string): Record<Exclude<NonNullable<Listed['no']>, 'large'>, string> => {
  const form = 'It can’t be given to another machine';
  if (thing.do !== 'plugin-add' && thing.do !== 'marketplace-add') {
    const own = `That it comes from the same marketplace on ${machine} as here isn’t known, so nothing of this Mac’s goes to it`;
    return { linked: form, folder: own, 'sign-in': own, source: own, 'other-marketplace': `On ${machine} it comes from another marketplace named ${marketOf(thing.id)}`, form };
  }
  const market = thing.do === 'plugin-add' ? 'Its marketplace' : 'It';
  const there = `Add ${thing.do === 'plugin-add' ? 'the marketplace' : 'it'} on ${machine} itself`;
  return {
    linked: form,
    folder: `${market} is a folder of this Mac, which ${machine} doesn’t have`,
    'sign-in': `The address of ${thing.do === 'plugin-add' ? 'its marketplace' : 'it'} may hold a sign-in, so it isn’t sent. ${there}`,
    source: `Where ${thing.do === 'plugin-add' ? 'its marketplace' : 'it'} comes from can’t be sent. ${there}`,
    'other-marketplace': `${machine} has another marketplace named ${marketOf(thing.id)}`,
    form,
  };
};
/** What a line of the list says beside its name. `runs`: said louder, since it is code there. */
export function lineOf(thing: Listed, machine: string, linux = false, now = Date.now()): { words: string; runs: string | null; label?: string } {
  if (isSettingDo(thing.do)) return settingLine(thing, machine);
  if (isFileDo(thing.do)) return fileLine(thing, machine, linux, now);
  if (isConnector(thing.do)) return connectorLine({ ...thing, do: thing.do }, machine);
  if (thing.no !== null && thing.no !== 'large') return { words: NO(thing, machine)[thing.no], runs: null };
  const sentences: string[] = [];
  const { versions } = thing;
  switch (thing.do) {
    case 'plugin-add': sentences.push(`Plugin from ${thing.from ?? marketOf(thing.id)}`); break;
    case 'marketplace-add': sentences.push(`Marketplace at ${thing.from}. Nothing of it runs until a plugin is added`); break;
    case 'plugin-update':
      if (thing.group === 'otherwise') sentences.push(`${versions?.there} there, ${versions?.here} here. It becomes the newest in its marketplace`);
      else sentences.push(`${versions?.there ?? 'What is there'} to the newest in its marketplace${thing.group === 'raised' && versions?.here != null ? `, ${versions.here} or later` : ''}`);
      if (thing.on) sentences.push('Turned on');
      break;
    case 'plugin-on': sentences.push('Turned on'); break;
    case 'plugin-off': sentences.push(thing.group === 'otherwise' ? 'On there, off here' : 'Turned off'); break;
    case 'plugin-set': sentences.push(thing.group === 'otherwise' ? 'Its options are otherwise there' : 'Its options'); break;
    case 'plugin-remove': sentences.push(`Plugin from ${marketOf(thing.id)}`); break;
    case 'marketplace-update': sentences.push('What it offers is read anew. Its plugins stay at their versions'); break;
    case 'marketplace-remove': sentences.push(`No plugin on ${machine} is from it`); break;
  }
  const copied = thing.options.filter(({ is }) => is === 'copied');
  if (copied.length > 0) sentences.push(`With ${named(copied.map(({ title, value }) => `${title} ${value}`))}`);
  const there = thing.options.filter(({ is }) => is === 'there');
  if (there.length > 0) sentences.push(`${named(there.map(({ title }) => title))} ${there.length === 1 ? 'is' : 'are'} set on ${machine} itself`);
  if (thing.needs.length > 0) sentences.push(`Brings ${named(thing.needs.map((id) => nameOf({ do: 'plugin-add', id })))}, which it needs`);
  const code = thing.do === 'plugin-add' || thing.do === 'plugin-update' || thing.do === 'plugin-on';
  if (code && thing.runs === null) sentences.push('What of it runs by itself isn’t known');
  const runs = code && thing.runs !== null && thing.runs.length > 0 ? runsWords(thing.runs) : null;
  return { words: `${sentences.join('. ')}${runs === null ? '' : '.'}`, runs };
}

/** What an option that doesn't go by itself says beside its box or its field. */
export const optionWords = (option: Option, machine: string, { do: of, from }: Pick<Listed, 'do' | 'from'>, typed?: string): string => (isSettingDo(of) ? option.is === 'typed' ? 'Leave empty for this Mac’s value.' : 'The script may hold a key. Tick it to send it with the command.' : isFileDo(of) ? fileOptionWords : isConnector(of) ? connectorOption(option, machine, typed, from) : option.is === 'typed' ? `Kept on ${machine} alone. Left empty, it stays to be filled in` : `This Mac’s ${option.title}, which may be a key. Tick it to send it too`);

/** Why there is no list, or why nothing of it was done. */
export function whyNot(why: string, machine: string): string {
  const ofFiles = filesWhyNot(why, machine);
  if (ofFiles !== null) return ofFiles;
  switch (why) {
    case 'route': return 'This connector is no longer listed at that address. Open it again to check.';
    case 'nothing': return `There is nothing to change on ${machine} by this.`;
    case 'here': return 'What this Mac has couldn’t be read, so there is no list.';
    case 'look': case 'changed': return `What is on ${machine} was looked at again since. Try it once more.`;
    case 'busy': return `Another change of ${machine} is under way. Nothing was done.`;
    case 'gone': case 'owners-only': return `Only its owners change how ${machine} is set up, so nothing was done.`;
    default: return refusalWords(why, machine, 'restart-chats');
  }
}

const DONE: Record<Do, string> = {
  'plugin-add': 'added', 'plugin-update': 'updated', 'plugin-on': 'turned on', 'plugin-off': 'turned off', 'plugin-set': 'set up', 'plugin-remove': 'removed',
  'marketplace-add': 'added', 'marketplace-update': 'updated', 'marketplace-remove': 'removed',
  ...CONNECTOR_DONE,
  ...FILES_DONE, ...SETTINGS_DONE,
};
const REFUSED = (machine: string): Record<WhyRefused, string> => ({
  'no-claude': `Claude Code on ${machine} couldn’t be asked`,
  'no-plugin': 'Its marketplace doesn’t have it any more',
  'no-access': `${machine} can’t read its repository. It needs access of its own`,
  'other-marketplace': `${machine} has another marketplace of that name`,
  needed: `Others on ${machine} need it`,
  org: 'The organization doesn’t allow it',
  right: `You may not change ${machine} any more`,
  'read-only': `${machine} takes no changes now`,
  unwritten: `${machine} couldn’t write down that it began, so it was left. Its disk may be full`,
  values: 'It doesn’t take these options',
  'no-newer': `Its marketplace on ${machine} has nothing newer`,
  'no-page': 'It gave no page to sign in at. It may need no sign-in',
  'no-state': `Its page doesn’t say whose answer comes back, so it wasn’t opened. Sign in to it on ${machine} itself`,
  denied: 'The page said no',
  'old-claude': `Claude Code on ${machine} is too old for this`,
  gone: `It was taken away on ${machine} to be replaced, and Claude Code took neither the new one nor the old one back. Add it again`,
  time: 'It took too long and was ended',
  claude: `Claude Code on ${machine} refused it`,
  unread: `The file on ${machine} can’t be read right now. Try again`,
  invalid: `The settings on ${machine} or the new value aren’t valid. Check them there`,
  'unknown-setting': `Claude Code on ${machine} doesn’t take this setting`,
  restless: `The file on ${machine} kept changing. Try it again`,
  'needs-tools': 'Documents and Dashboards need Artifacts. Change those tools together',
  ...FILES_REFUSED(machine),
});
export type EndPart = 'undone' | 'yours' | 'done' | 'unknown';
export function endOf(thing: Changing['things'][number], machine: string, stands: Changing['stands']): { part: EndPart; words: string } {
  const { end } = thing;
  const said: Record<Exclude<End['is'], 'refused'>, [EndPart, string]> = {
    done: ['done', DONE[thing.do]], already: ['done', 'was so already'],
    changed: ['undone', `Somebody changed it on ${machine} meanwhile, so it was left`],
    asks: ['yours', 'its marketplace asks to run a command there first'],
    stopped: ['undone', 'Stopped in the middle'], 'not-begun': ['undone', 'Not begun'], unknown: ['unknown', 'begun, and what became of it isn’t known'],
  };
  if (end === null) return { part: 'unknown', words: stands === 'going' ? '' : 'what became of it isn’t known' };
  if (isSettingDo(thing.do) && end.is === 'changed' && end.part && end.kept) return { part: 'undone', words: `It changed on ${machine} while MAWS was saving it. Check the file and the copy that was kept` };
  const partly = end.part === true ? '. Part of it was done before that' : '';
  if (end.is === 'refused') return { part: 'undone', words: `${REFUSED(machine)[end.why ?? 'claude']}${partly}` };
  if (end.is === 'already' && end.unset === true) return { part: 'yours', words: 'was there already, and its options were left as they are' };
  if (end.is === 'done' && (thing.asks === true || end.unset === true)) return { part: 'yours', words: `${DONE[thing.do]}, ${end.unset === true ? 'and it didn’t take its options' : isConnector(thing.do) ? 'and has values to fill in' : 'and has options to fill in'}` };
  const without = withoutWords(thing);
  if (without !== null && (end.is === 'done' || end.is === 'already')) return { part: 'yours', words: without };
  const [part, words] = said[end.is];
  return { part, words: part === 'undone' ? `${words}${partly}` : words };
}

/** What a person may still do for a thing that is there: `words` where it is left to them though all of it went. */
export interface Left { thing: Thing; label: string; name: string; words: string | null }
export function leftOf({ plugins, connectors }: Beside, thing: Changing['things'][number]): Left | null {
  const { id, end } = thing;
  if (isFileDo(thing.do) || isSettingDo(thing.do)) return null;
  const connector = connectors.rows.find((each) => each.of === 'claude' && each.id === id && each.there !== null);
  const signIn = (words: string | null): Left => ({ thing: { do: 'connector-signin', id }, label: ACTS['connector-signin'], name: `Sign in to ${id}`, words });
  if (thing.do === 'connector-signin') return end !== null && end.is !== 'done' && connector !== undefined ? signIn(null) : null; // once more
  if (end?.is !== 'done' && !(end?.is === 'already' && end.unset === true)) return null;
  const fill = (act: Do): Left => ({ thing: { do: act, id }, label: CHANGE.fill, name: CHANGE.fillOf(nameOf(thing)), words: null });
  if (!isConnector(thing.do)) return plugins.rows.some((row) => row.id === id && row.here?.options === true && row.there !== null) ? fill('plugin-set') : null;
  if (connector === undefined) return null;
  if (thing.asks === true) return connector.names.length > 0 ? fill('connector-set') : null;
  return mayWantSignIn(connector) ? signIn(`${DONE[thing.do]}. Sign in to it if it asks for that`) : null;
}

export function goingHead(machine: string, { things: all, sent }: Changing, up: boolean, now: number): { words: string; more: string[] } {
  const [only] = all;
  const what = all.length === 1 && only !== undefined ? `${nameOf(only)} is being ${DONE[only.do]} on ${machine}`.replace(/(removed) on/, '$1 from').replace(/(added|copied) on/, '$1 to') : null;
  return {
    words: what ?? `${machine} is being changed`,
    more: [`You asked for it at ${atWords(Date.parse(sent), now)}.`, up ? only?.do === 'connector-signin' && all.length === 1 ? `${machine} waits five minutes for the page.` : 'It goes on there also when the link is lost, and this page says what came of it.' : `${machine} doesn’t answer now. What came of it is said once it is back.`],
  };
}
export const keptOf = ({ things: all }: Changing, machine: string): string | null => keptWords(all, machine);
/** "5 of 7 things were done at 10:44 AM." */
export function cameWords(changing: Changing, machine: string, now: number): string {
  if (changing.refused !== undefined) return whyNot(changing.refused, machine);
  const done = changing.things.filter(({ end }) => end?.is === 'done' || end?.is === 'already').length;
  const at = changing.over === null ? '' : ` at ${atWords(Date.parse(changing.over), now)}`;
  const all = changing.things.length;
  if (all === 1) {
    const { end, ...only } = changing.things[0]!;
    if (end === null || end.is === 'unknown') return `Whether ${nameOf(only)} was ${DONE[only.do]} isn’t known.`;
    return done === 1 ? `${nameOf(only)} was ${DONE[only.do]}${at}.` : end.part === true ? `${nameOf(only)} was only partly ${DONE[only.do]}.` : `${nameOf(only)} wasn’t ${DONE[only.do]}.`;
  }
  return `${done === all ? `All ${all}` : `${done} of ${all}`} things were done${at}.`;
}
