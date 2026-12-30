// The items of a list (./act.ts) that are files: a skill's folder, and what is said to every chat of the person's, each a
// file below Claude's folder (RW10 G11, P4; docs/doperpowers/specs/2026-12-30-rw10-g11-machine-setup-design.md, "Files").
//
// Their bytes go before the list and apart from it, packed one file after another into bundles; an item says which bundle
// and where in it, and the machine begins nothing before it has each of them whole (src/endpoint/customize-files.ts). A
// skill's item has the files that aren't there or are otherwise: what else is in the folder there stays in it.
import * as z from 'zod';
import { SavePartSchema } from '../ipc/schema/files';
import { LOOK_BOUNDS, type Look, type LookFile, type Marks } from './contract';

/** The endpoint takes the items here in `machine.customize`, `MACHINE_CUSTOMIZE_PART`, and answers `MACHINE_CUSTOMIZED_TEXT_CALL`. */
export const MACHINE_CUSTOMIZE_FILES_CAPABILITY = 'rl2.machine-customize-files';
export const MACHINE_CUSTOMIZE_PART = 'machine.customizePart';
/** One of these files as it is there, for the owner who asks to see both. */
export const MACHINE_CUSTOMIZED_TEXT_CALL = 'machine.customizedText';

export const SKILL_MAX = 20 * 1024 * 1024;
/** What is shown of a file as text. */
export const TEXT_MAX = 512 * 1024;
export const BUNDLE_MAX = SKILL_MAX;
/** What of one sender's waits there for its list. */
export const BUNDLES_MAX = 128 * 1024 * 1024;

const Seen = z.string().regex(/^[\w-]{22}$/);
const Word = z.union([z.literal('absent'), Seen]);
const Digest = z.string().regex(/^[0-9a-f]{64}$/);
const parts = (path: string): string[] => path.split('/');
const encoder = new TextEncoder();
/** A path below a folder that names every step of it plainly. */
const below = (path: string): boolean => parts(path).every((part) => part !== '' && part !== '.' && part !== '..' && encoder.encode(part).length <= 255) && !/\p{Cc}/u.test(path);
const Skill = z.string().min(1).max(LOOK_BOUNDS.name).refine((id) => below(id) && !id.includes('/') && id !== 'synced' /* the account's */);
/** The files that are instructions: `CLAUDE.md`, and each `.md` below one of these. */
export const TEXT_FOLDERS = ['rules', 'agents', 'commands', 'output-styles'] as const;
export const TextIdSchema = z.string().min(1).max(1024).refine((id) => below(id) && (id === 'CLAUDE.md' || (id.endsWith('.md') && parts(id).length > 1 && (TEXT_FOLDERS as readonly string[]).includes(parts(id)[0]!))));
const Size = z.number().int().nonnegative().max(SKILL_MAX);
const FileSchema = z.strictObject({ path: z.string().min(1).max(1024).refine(below), size: Size, program: z.literal(true).optional(), private: z.literal(true).optional() });
export type SentFile = z.infer<typeof FileSchema>;
/** Where its bytes are: the bundle by its digest, and the first of them in it. Absent where there are none. */
export const BundleSchema = z.strictObject({ sha256: Digest, from: Size });
export type InBundle = z.infer<typeof BundleSchema>;
export const sizeOf = (files: readonly SentFile[]): number => files.reduce((sum, { size }) => sum + size, 0);

export const FILE_ITEMS = [
  // no file twice, and none that is a folder of another
  z.strictObject({ do: z.literal('skill-put'), id: Skill, was: Word, files: z.array(FileSchema).min(1).max(LOOK_BOUNDS.files), bundle: BundleSchema.optional() }).refine(({ files, bundle }) => {
    const paths = new Set(files.map(({ path }) => path));
    const size = sizeOf(files);
    return paths.size === files.length && files.every(({ path }) => parts(path).slice(0, -1).every((_, at, all) => !paths.has(all.slice(0, at + 1).join('/')))) && size <= SKILL_MAX && (bundle === undefined) === (size === 0);
  }),
  z.strictObject({ do: z.literal('skill-remove'), id: Skill, was: Seen }),
  z.strictObject({ do: z.literal('text-put'), id: TextIdSchema, was: Word, size: Size, program: z.literal(true).optional(), private: z.literal(true).optional(), bundle: BundleSchema.optional() }).refine(({ size, bundle }) => (bundle === undefined) === (size === 0)),
  z.strictObject({ do: z.literal('text-remove'), id: TextIdSchema, was: Seen }),
] as const;

export const FileItemSchema = z.discriminatedUnion('do', FILE_ITEMS);
export type FileItem = z.infer<typeof FileItemSchema>;
export const FILE_DOS = ['skill-put', 'skill-remove', 'text-put', 'text-remove'] as const;
export type FileDo = (typeof FILE_DOS)[number];
export const isFileDo = (act: string): act is FileDo => (FILE_DOS as readonly string[]).includes(act);
export const isFileItem = <T extends { do: string }>(item: T): item is Extract<T, { do: FileDo }> => isFileDo(item.do);

/** Why one of these wasn't done, beside `WHY_REFUSED`'s. */
export const WHY_FILES = [
  'elsewhere', // it lies, or a link leads, where MAWS doesn't write there
  'linked', // a part of the skill that would be changed is a link there
  'alias', // this volume takes two different names for one entry
  'too-large', // the combined skill would exceed the look's limits
  'taken', // something else has its name there
  'disk', // it couldn't be written there, or what is there couldn't be kept
  'here', // it changed on the asking Mac since, so it wasn't sent
] as const;
/** Where what was replaced or removed is: the Trash of a Mac, or `REPLACED_FOLDER` of a Linux machine for `REPLACED_DAYS`. */
export const KEPT = ['trash', 'folder'] as const;
export type Kept = (typeof KEPT)[number];
export const REPLACED_FOLDER = '~/.local/share/maws/replaced';
export const REPLACED_DAYS = 30;

export const CustomizePartArgsSchema = z.strictObject({ part: SavePartSchema.extend({ bytes: z.number().int().positive().max(BUNDLE_MAX), offset: Size }) });
export type CustomizePartArgs = z.infer<typeof CustomizePartArgsSchema>;
export const StagedSchema = z.strictObject({ status: z.literal('staged') });

/** `key`: the look's, under which the answer's mark is made too. */
export const TextInputSchema = z.strictObject({ key: Digest, id: TextIdSchema });
export type TextInput = z.infer<typeof TextInputSchema>;
/** `key`: it holds one, so it isn't sent. */
export const TextAnswerSchema = z.discriminatedUnion('is', [z.strictObject({ is: z.literal('text'), text: z.string(), mark: Seen }), z.strictObject({ is: z.enum(['absent', 'key', 'too-large', 'unread']) })]);
export type TextAnswer = z.infer<typeof TextAnswerSchema>;

type SkillRow = Pick<Look['skills']['rows'][number], 'id' | 'files'>;
type TextRow = Pick<Look['instructions']['rows'][number], 'id' | 'file'>;
/** What was shown of one, as a word (./act.ts); null: it couldn't be looked into, so nothing is changed by it. */
export function skillWord(mark: Marks, row: SkillRow | undefined): string | null {
  if (row === undefined) return 'absent';
  return row.files === null ? null : mark(['word', 'skill', row.id], [...row.files].sort((a, b) => (a.path < b.path ? -1 : 1)).map((file) => [file.path, file.mark]));
}
export const textWord = (mark: Marks, row: TextRow | undefined): string | null => (row === undefined ? 'absent' : row.file === null ? null : mark(['word', 'instruction', row.id], row.file.mark));
/** The marks of the look (src/engine-host/customization/look.ts) for one file, by its bytes' digest and whether it can be run. */
export const skillFileMark = (mark: Marks, id: string, path: string, sha256: string, program: boolean): LookFile['mark'] => mark(['skill', id, path], [sha256, program]);
export const textMark = (mark: Marks, id: string, sha256: string, program: boolean): LookFile['mark'] => mark(['instruction', id], [sha256, program]);
