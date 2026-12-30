// The lines of a list that are skills and instructions (RW10 G11, P4; ./setup-list.ts makes the others and the order). Each
// has the item it would send but for where its bytes are, and the files whose bytes go, by the marks of the look they were
// shown under: they are read again as the list is pressed, and one that isn't that any more isn't sent (./setup-files.ts).
import { createHash } from 'node:crypto';
import { FileItemSchema, FILE_DOS, skillFileMark, skillWord, textWord, type FileDo, type FileItem } from '@shared/customized/act-files';
import type { Beside } from '@shared/customized/beside';
import type { Look, LookFile, Marks } from '@shared/customized/contract';
import type { Listed, Option, Thing } from '@shared/customized/list';
import type { ListedFile } from '@shared/customized/list-files';
import { isKeyFile } from '@shared/customized/plain';

/** `sends`: goes with the line; `keys`: only if it is ticked by itself. */
export interface Sends { is: 'skill' | 'text'; id: string; sends: LookFile[]; keys: LookFile[] }
export interface PlannedFile { thing: Thing; item: FileItem | null; given: Partial<Listed>; files: Sends }

const EMPTY = createHash('sha256').update('').digest('hex');
const total = (files: readonly LookFile[]): number => files.reduce((sum, { size }) => sum + size, 0);
const sent = ({ path, size, program, key }: LookFile) => ({ path, size, ...(key === true && { private: true }), ...(program === true && { program }) });
const checked = (item: unknown): FileItem | null => { const read = FileItemSchema.safeParse(item); return read.success ? read.data : null; };
/** With all of `files` in it; its bundle is told once it is made, so it stands with a word in its place until then. */
const put = (thing: { do: 'skill-put' | 'text-put'; id: string; was: string }, files: readonly LookFile[]): FileItem | null => {
  const bundle = total(files) === 0 ? {} : { bundle: { sha256: EMPTY, from: 0 } };
  return checked(thing.do === 'skill-put' ? { ...thing, files: files.map(sent), ...bundle } : { ...thing, size: files[0]!.size, ...(files[0]!.key === true && { private: true }), ...(files[0]!.program === true && { program: true }), ...bundle });
};

export function planFiles({ mark, beside, here, there, amounts }: { mark: Marks; beside: Beside; here: Look; there: Look; /** What this Mac's skills that are too large come to. */ amounts: Readonly<Record<string, { files: number; bytes: number }>> }, of?: Thing): PlannedFile[] {
  if (of !== undefined && !(FILE_DOS as readonly string[]).includes(of.do)) return [];
  const planned: PlannedFile[] = [];
  const asked = (act: FileDo, id: string): boolean => of?.do === act && of.id === id;
  const removed = (act: 'skill-remove' | 'text-remove', id: string, was: string | null, files: LookFile[], kind: ListedFile['kind']): void => {
    const item = was === null || was === 'absent' ? null : checked({ do: act, id, was });
    if (item !== null) planned.push({ thing: { do: act, id }, item, given: { file: { files: files.length, bytes: total(files), goes: 0, must: null, programs: [], differ: 0, newer: null, stay: [], both: false, kind } }, files: { is: kind === 'skill' ? 'skill' : 'text', id, sends: [], keys: [] } });
  };
  const line = (act: 'skill-put' | 'text-put', id: string, was: string, kind: ListedFile['kind'], mine: LookFile[], theirs: LookFile[]): void => {
    const other = new Map(theirs.map((file) => [file.path, file]));
    const differing = mine.filter((file) => other.get(file.path)?.mark !== file.mark && !(kind === 'skill' && file.size === 0 && file.mark !== skillFileMark(mark, id, file.path, EMPTY, file.program === true)) /* a link into the skill itself has no bytes to send */);
    const own = (file: LookFile): boolean => isKeyFile(file.path) && other.has(file.path); // that machine's own keys, which this Mac's take no place of
    const keys = differing.filter((file) => file.key === true && !own(file));
    const sends = differing.filter((file) => file.key !== true);
    if (sends.length + keys.length === 0) return;
    const must = was === 'absent' && keys.some(({ path }) => path === 'SKILL.md') ? ['SKILL.md'] : sends.length === 0 ? keys.map(({ path }) => path) : null;
    const item = put({ do: act, id, was }, [...sends, ...keys]);
    if (item === null) return;
    const differ = [...sends, ...keys].filter(({ path }) => other.has(path));
    const later = differ.filter((file) => other.get(file.path)!.at > file.at).map((file) => other.get(file.path)!.at);
    const paths = new Set(mine.map(({ path }) => path));
    const group = was === 'absent' ? 'added' : differ.length === 0 ? 'raised' : 'otherwise';
    planned.push({
      thing: { do: act, id }, item, files: { is: kind === 'skill' ? 'skill' : 'text', id, sends, keys },
      given: {
        group: of === undefined ? group : 'asked', ticked: of !== undefined || (group !== 'otherwise' && must === null),
        options: keys.map(({ path }): Option => ({ name: path, title: path, is: 'chosen', value: null, required: false })),
        file: {
          files: mine.length, bytes: total([...sends, ...keys]), goes: sends.length, must, programs: sends.filter(({ program }) => program === true).map(({ path }) => path), differ: differ.length,
          newer: later.length === 0 ? null : { files: later.length, at: Math.max(...later) }, stay: theirs.filter(({ path }) => !paths.has(path)).map(({ path }) => path).slice(0, 20), both: kind !== 'skill' && was !== 'absent', kind,
        },
      },
    });
  };

  for (const { id, is, why } of beside.skills.rows) {
    const [mine, theirs] = [here, there].map((side) => side.skills.rows.find((each) => each.id === id));
    const was = skillWord(mark, theirs);
    if (asked('skill-remove', id)) removed('skill-remove', id, was, theirs?.files ?? [], 'skill');
    if (of === undefined ? is !== 'absent' && is !== 'different' && is !== 'unknown' : !asked('skill-put', id)) continue;
    if (mine === undefined || was === null) continue;
    if (mine.files !== null) line('skill-put', id, was, 'skill', mine.files, theirs?.files ?? []);
    else if (why?.side === 'here' && why.of === 'too-large') {
      const { files, bytes } = amounts[id] ?? { files: 0, bytes: 0 };
      planned.push({ thing: { do: 'skill-put', id }, item: null, files: { is: 'skill', id, sends: [], keys: [] }, given: { group: of !== undefined ? 'asked' : was === 'absent' ? 'added' : 'otherwise', no: 'large', file: { files, bytes, goes: 0, must: null, programs: [], differ: 0, newer: null, stay: [], both: false, kind: 'skill' } } });
    }
  }
  for (const { id, is, kind } of beside.instructions.rows) {
    const [mine, theirs] = [here, there].map((side) => side.instructions.rows.find((each) => each.id === id));
    const was = textWord(mark, theirs);
    if (asked('text-remove', id)) removed('text-remove', id, was, theirs?.file ? [theirs.file] : [], kind);
    if (of === undefined ? is !== 'absent' && is !== 'different' : !asked('text-put', id)) continue;
    if (mine?.file && was !== null) line('text-put', id, was, kind, [mine.file], theirs?.file ? [theirs.file] : []);
  }
  return planned;
}

/** What goes for a ticked line with the files that were ticked in it; null: that isn't what was shown. `without`: its files that stay here. */
export function filesGo(item: FileItem, { is, id, sends, keys }: Sends, must: readonly string[] | null, given: readonly { name: string; value?: string | undefined }[]): { item: FileItem; files: Sends; without: string[] } | null {
  if (item.do === 'skill-remove' || item.do === 'text-remove') return given.length > 0 ? null : { item, files: { is, id, sends: [], keys: [] }, without: [] };
  const names = new Set(given.map(({ name }) => name));
  if (given.some(({ value }) => value !== undefined) || [...names].some((name) => !keys.some(({ path }) => path === name)) || (must !== null && !must.some((name) => names.has(name)))) return null;
  const all = [...sends, ...keys.filter(({ path }) => names.has(path))];
  const next = put({ do: item.do, id: item.id, was: item.was }, all);
  return next === null ? null : { item: next, files: { is, id, sends: all, keys: [] }, without: keys.filter(({ path }) => !names.has(path)).map(({ path }) => path) };
}
