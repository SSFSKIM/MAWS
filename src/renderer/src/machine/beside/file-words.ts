// The words of skills and instructions in a change of another machine's setup (RW10 G11, P4), beside those of the plugins
// (./change-words.ts), which joins them.
import { REPLACED_DAYS, REPLACED_FOLDER, isFileDo, type FileDo, type WHY_FILES } from '@shared/customized/act-files';
import type { Beside } from '@shared/customized/beside';
import type { Changing, Listed, Thing } from '@shared/customized/list';
import type { BothAnswer } from '@shared/customized/list-files';
import { formatSize } from '../../tools/code/copy';
import { atWords, listed as named } from './words';

type Offered = { thing: Thing; label: string };
const theirs = 'Use this Mac’s…';
/** What each skill and instruction offers, by its row's key. */
export function fileActs({ skills, instructions }: Beside, machine: string): [string, Offered[]][] {
  const act = (does: FileDo, id: string, label: string): Offered => ({ thing: { do: does, id }, label });
  const acts = (put: FileDo, remove: FileDo, id: string, is: string, there: boolean, large = false): Offered[] => [
    ...(is === 'absent' || large ? [act(put, id, `Add to ${machine}…`)] : is === 'different' ? [act(put, id, theirs)] : []),
    ...(there && is !== 'unknown' ? [act(remove, id, 'Remove…')] : []),
  ];
  return [
    ...skills.rows.map(({ id, is, there, why, files }): [string, Offered[]] => [`skill ${id}`, [
      ...(is === 'same' && files.some((file) => file.key && file.is === 'absent') ? [act('skill-put', id, 'Add key files…')] : []),
      ...acts('skill-put', 'skill-remove', id, is, there, is === 'unknown' && !there && why?.side === 'here' && why.of === 'too-large'),
    ]]),
    ...instructions.rows.map(({ id, is, there }): [string, Offered[]] => [`instruction ${id}`, acts('text-put', 'text-remove', id, is, there !== null)]),
  ];
}
export const anyFiles = ({ skills, instructions }: Beside): boolean => [...skills.rows, ...instructions.rows].some(({ is }) => is === 'absent' || is === 'different');

/** An instruction by the name its row has: its file's, but for the one everybody knows by it. */
export const fileName = ({ do: act, id }: Thing): string => (act.startsWith('text') && id.includes('/') ? id.replace(/^[^/]+\//, '').replace(/\.md$/, '') : id);

export function fileAsked(machine: string, of: Thing, thing: Listed | undefined): { title: string; act: string; lead: string | null; danger: boolean } {
  const name = fileName(of);
  if (of.do === 'skill-remove' || of.do === 'text-remove') return { title: `Remove ${name} from ${machine}`, act: `Remove from ${machine}`, lead: 'This Mac’s stays.', danger: true };
  if (thing?.file?.kind === 'skill' && thing.file.goes === 0 && thing.file.differ === 0 && thing.options.length > 0 && thing.file.files > thing.options.length) return { title: `Add key files to ${name} on ${machine}`, act: `Add to ${machine}`, lead: null, danger: false };
  if (thing?.file?.both === true || (thing?.file?.differ ?? 0) > 0) return { title: `Use this Mac’s ${name} on ${machine}`, act: `Use on ${machine}`, lead: null, danger: false };
  return { title: `Add ${name} to ${machine}`, act: `Add to ${machine}`, lead: null, danger: false };
}

const KIND = { skill: 'Skill', memory: 'Said to every chat', rule: 'Rule', agent: 'Agent', command: 'Command', style: 'Output style' } as const;
const count = (files: number): string => `${files} ${files === 1 ? 'file' : 'files'}`;
export const HAS_PROGRAM = 'Has a program:';
/** What a line says of its files, with its programs said louder. `linux`: the machine has no Trash of a Mac's. */
export function fileLine(thing: Listed, machine: string, linux: boolean, now: number): { words: string; runs: string | null; label: string } {
  const label = thing.file !== undefined && thing.file.programs.length > 1 ? 'Has programs:' : HAS_PROGRAM;
  const { file } = thing;
  if (file === undefined) return { words: '', runs: null, label };
  if (thing.no === 'large') {
    const amount = file.files === 0 ? 'It is too large to be sent' : `${formatSize(file.bytes)} in ${count(file.files)}, which is too much to send`;
    return { words: `${amount}. A skill goes up to 20 MB and 500 files`, runs: null, label };
  }
  const sentences: string[] = [];
  if (thing.do === 'skill-remove' || thing.do === 'text-remove') sentences.push(file.kind === 'skill' ? `Skill, ${count(file.files)}` : KIND[file.kind], linux ? `It is kept in ${REPLACED_FOLDER} there for ${REPLACED_DAYS} days` : `It goes to the Trash there`);
  else if (file.kind !== 'skill') sentences.push(!file.both ? KIND[file.kind] : file.newer === null ? 'Another text there' : `Newer on ${machine}, ${atWords(file.newer.at, now)}`);
  else if (thing.group === 'added' || (thing.group === 'asked' && file.differ === 0 && file.goes + thing.options.length === file.files)) sentences.push(`Skill, ${count(file.goes)}`);
  else {
    const newer = file.newer === null ? '' : `, ${file.newer.files === file.differ ? (file.differ === 1 ? 'and it is' : 'all') : file.newer.files === 1 ? 'one is' : `${file.newer.files} are`} newer on ${machine}`;
    if (file.differ > 0) sentences.push(`${count(file.differ)} ${file.differ === 1 ? 'differs' : 'differ'}${newer}`);
    const lacks = file.goes - file.differ;
    if (lacks > 0) sentences.push(`${count(lacks)} it doesn’t have`);
  }
  if (file.stay.length > 0) sentences.push(`${named(file.stay.length > 3 ? [...file.stay.slice(0, 2), `${file.stay.length - 2} more`] : file.stay)} ${file.stay.length === 1 ? 'is' : 'are'} only there and ${file.stay.length === 1 ? 'stays' : 'stay'}`);
  const runs = file.programs.length === 0 ? null : named(file.programs.length > 3 ? [...file.programs.slice(0, 2), `${file.programs.length - 2} more`] : file.programs);
  return { words: `${sentences.join('. ')}${runs === null ? '' : '.'}`, runs, label };
}
export const fileOptionWords = 'Stays here, since it looks like it holds a key. Tick it to send it too';

export const BOTH = {
  see: 'See both',
  reading: 'Reading both…',
  title: (name: string) => `${name} on both`,
  legend: (machine: string) => ({ there: `only on ${machine}`, here: 'only here' }),
  first: 'See both before you tick it',
  same: 'They say the same. Only whether it can be run differs.',
} as const;
export function bothWhy(why: Extract<BothAnswer, { is: 'none' }>['why'], machine: string): string {
  switch (why) {
    case 'key-here': return 'The text on this Mac looks like it holds a key, so it isn’t shown.';
    case 'key': return `What ${machine} has holds a key, so it isn’t shown here. It is kept there if you replace it.`;
    case 'too-large': return `One of the two is too long to be shown here. What ${machine} has is kept there if you replace it.`;
    case 'unread': return `One of the two couldn’t be read as text. What ${machine} has is kept there if you replace it.`;
    case 'look': return `It was changed on ${machine} since this was looked at. Close this and look again.`;
    case 'here': return 'It was changed on this Mac since this was looked at. Close this and look again.';
    case 'offline': return `${machine} doesn’t answer now.`;
    case 'gone': return `Only its owners see what ${machine} has.`;
  }
}
/** Whether the person has seen what there is to see. */
export const wasSeen = (answer: BothAnswer): boolean => answer.is === 'both' || ['key', 'key-here', 'too-large', 'unread'].includes(answer.why);

export const FILES_REFUSED = (machine: string): Record<(typeof WHY_FILES)[number], string> => ({
  elsewhere: `A link on ${machine} leads to where MAWS doesn’t write, so it was left`,
  linked: `A part of it is a link on ${machine}, so it was left`,
  alias: `${machine} takes two names for the same file, so it was left`,
  'too-large': 'Together, the files would make the skill too large to read',
  taken: `${machine} has something else of that name there`,
  disk: `It couldn’t be written on ${machine}, or what it had couldn’t be kept. Its disk may be full`,
  here: 'It changed on this Mac since you looked it over, so it wasn’t sent',
});
export const FILES_DONE: Record<FileDo, string> = { 'skill-put': 'copied', 'text-put': 'copied', 'skill-remove': 'removed', 'text-remove': 'removed' };
type Ended = Changing['things'][number];
/** Of a skill that went without what looks like a key. */
export const withoutWords = ({ without }: Ended): string | null => (without === undefined || without.length === 0 ? null : `went without its ${named(without)}`);
/** Where what was there before is. */
export function keptWords(things: readonly Ended[], machine: string): string | null {
  const kept = things.filter(({ do: act, end }) => isFileDo(act) && end?.kept !== undefined);
  if (kept.length === 0) return null;
  const what = kept.every(({ do: act }) => act.endsWith('remove')) ? 'What was removed' : kept.every(({ do: act }) => act.endsWith('put')) ? 'What was replaced' : 'What was replaced or removed';
  return kept[0]!.end!.kept === 'trash' ? `${what} is in the Trash on ${machine}` : `${what} is in ${REPLACED_FOLDER} on ${machine} for ${REPLACED_DAYS} days`;
}
export function filesWhyNot(why: string, machine: string): string | null {
  if (why === 'here-changed') return 'It changed on this Mac since you looked it over, so nothing was sent. Try it once more.';
  if (why === 'files' || why === 'interrupted') return `Not all of the files got to ${machine}, so nothing was done there. Try it once more.`;
  return null;
}
/** While they are on their way. */
export const sendingWords = (things: readonly Listed[], machine: string): string | null => {
  const bytes = things.reduce((sum, { file }) => sum + (file?.bytes ?? 0), 0);
  return bytes < 1024 * 1024 ? null : `Sending ${formatSize(bytes)} to ${machine}…`;
};
