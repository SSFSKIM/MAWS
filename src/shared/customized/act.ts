// The one act that changes another machine's setup (RW10 G11, P2; docs/doperpowers/specs/2026-12-30-rw10-g11-machine-setup-
// design.md, "One act"): a list, made under what a look showed, done item after item and answered for each.
//
// An item says what it is about as the look had it (`was`, a word made of the row that was shown under the look's own key),
// so the machine can tell whether it still is so at the moment it would change it. A thing that wasn't there is `absent`.
// What comes back is a word of a closed list for each item, and nothing that a program there printed; the one text is the
// command a marketplace asks to run, which has to be read before it is agreed to.
import * as z from 'zod';
import { CameSchema, CONNECTOR_ITEMS, VisitSchema, WHY_CONNECTORS } from './act-connectors';
import { FILE_ITEMS, KEPT, WHY_FILES } from './act-files';
import { CLAUDE_ITEMS, MAWS_ITEMS, WHY_SETTINGS } from './act-settings';
import { LOOK_BOUNDS, type Look, type Marks } from './contract';

/** The endpoint takes `MACHINE_CUSTOMIZE_ACT` and answers `MACHINE_CUSTOMIZING_CALL`; asked of nobody who didn't list it. */
export const MACHINE_CUSTOMIZE_CAPABILITY = 'rl2.machine-customize';
export const MACHINE_CUSTOMIZE_ACT = 'machine.customize';
/** How far one's own list is, and its stop. */
export const MACHINE_CUSTOMIZING_CALL = 'machine.customizing';

export const ITEMS_MAX = 256;
const Name = z.string().min(1).max(LOOK_BOUNDS.name).refine((name) => !name.startsWith('-') && !/\p{Cc}/u.test(name));
const Word = z.union([z.literal('absent'), z.string().regex(/^[\w-]{22}$/)]);
const Plugin = Name.refine((id) => /^[^@\s]+@[^@\s]+$/.test(id));
/** A marketplace as Claude Code is given it: `owner/repository`, or an address, with a branch or tag after `#`. Never a folder: that is the other machine's own. */
export const SourceSchema = z.string().min(1).max(2048).refine((source) => /^[\w.-]+\/[\w.-]+(?:#\S+)?$/.test(source) || (/^(?:https:\/\/|ssh:\/\/|git@)\S+$/.test(source) && !/^https:\/\/[^/]*@/.test(source)));
/** The digest of a command that a marketplace asked for and the person read. */
const Accept = z.string().regex(/^[0-9a-f]{64}$/).optional();

export const OPTION_BOUNDS = { name: 128, value: 8192, count: 64 } as const;
const OptionName = z.string().regex(/^[A-Za-z_][\w.-]{0,127}$/).refine((name) => name !== '__proto__');
/** Options of a plugin by their names, as Claude Code takes them: each a line of text. One can be a key, so they are in the act and on Claude Code's standard input, and in no record, log or answer. */
export const ValuesSchema = z.record(OptionName, z.string().max(OPTION_BOUNDS.value).refine((value) => !/[\r\n\0]/.test(value))).refine((values) => Object.keys(values).length <= OPTION_BOUNDS.count);
export type Values = z.infer<typeof ValuesSchema>;
const Options = ValuesSchema.optional(); // set once the rest of it is done

const PLUGIN_ITEMS = [
  // `from`: where its marketplace is, which wasn't there; else `market`, that one's own word as it was there
  z.strictObject({ do: z.literal('plugin-add'), id: Plugin, was: z.literal('absent'), from: SourceSchema.optional(), market: Word.optional(), accept: Accept, values: Options }).refine(({ from, market }) => (from === undefined) !== (market === undefined)),
  z.strictObject({ do: z.literal('plugin-update'), id: Plugin, was: Word, on: z.literal(true).optional() /* and turned on */, accept: Accept, values: Options }),
  z.strictObject({ do: z.literal('plugin-set'), id: Plugin, was: Word, values: ValuesSchema }),
  z.strictObject({ do: z.literal('marketplace-add'), id: Name, was: z.literal('absent'), from: SourceSchema }),
  z.strictObject({ do: z.literal('plugin-on'), id: Plugin, was: Word, values: Options }),
  z.strictObject({ do: z.enum(['plugin-off', 'plugin-remove']), id: Plugin, was: Word }),
  z.strictObject({ do: z.enum(['marketplace-update', 'marketplace-remove']), id: Name, was: Word }),
] as const;
/** Those `customization.apply` does on the machine: each further kind has a command of its own there. */
export const PluginItemSchema = z.discriminatedUnion('do', PLUGIN_ITEMS);
export type PluginItem = z.infer<typeof PluginItemSchema>;
export const ItemSchema = z.discriminatedUnion('do', [...PLUGIN_ITEMS, ...CONNECTOR_ITEMS, ...FILE_ITEMS, ...CLAUDE_ITEMS, ...MAWS_ITEMS]);
export type Item = z.infer<typeof ItemSchema>;
/** `key`: the look's, under which each `was` was made. `folder`: Claude's folder there, as that look had it: where it is another now, nothing of the list is done. */
export const CustomizeArgsSchema = z.strictObject({ key: z.string().regex(/^[0-9a-f]{64}$/), folder: z.string().min(1).max(4096), items: z.array(ItemSchema).min(1).max(ITEMS_MAX) });
export type CustomizeArgs = z.infer<typeof CustomizeArgsSchema>;

/**
 * `already`: it was so. `changed`: it isn't as it was shown, and was left. `asks`: a command must be agreed to first.
 * `stopped`: ended in the middle on the person's word. `not-begun`: nothing was done for it. `unknown`: begun, and nobody
 * can say what became of it before the next look.
 */
export const ENDS = ['done', 'already', 'changed', 'refused', 'asks', 'stopped', 'not-begun', 'unknown'] as const;
export type EndIs = (typeof ENDS)[number];
const WHY_PLUGINS = [
  'no-claude', // no Claude Code there that can be asked
  'no-plugin', // its marketplace has no such plugin (any more)
  'no-access', // the machine can't read the repository
  'other-marketplace', // the marketplace's name belongs to another one there
  'needed', // others need it
  'org', // the organization allows it not
  'right', // the right to it went meanwhile
  'read-only', // the machine takes no change now
  'unwritten', // its beginning couldn't be written down
  'values', // the plugin takes no such value
  'no-newer', // its marketplace there has nothing newer
  'time', // it took too long and was ended
  'claude', // Claude Code there refused it
] as const;
export const WHY_REFUSED = [...WHY_PLUGINS, ...WHY_CONNECTORS, ...WHY_FILES, ...WHY_SETTINGS] as const;
export type WhyRefused = (typeof WHY_REFUSED)[number];
/** `unset`: it is there, and its options weren't taken. `part`: it isn't done, and something of it was done before that. */
export const PluginEndSchema = z.strictObject({ is: z.enum(ENDS), why: z.enum(WHY_PLUGINS).optional(), unset: z.literal(true).optional(), part: z.literal(true).optional(), command: z.strictObject({ sha256: z.string().regex(/^[0-9a-f]{64}$/), text: z.string().max(4096) }).optional() });
export const ConnectorEndSchema = PluginEndSchema.extend({ why: z.enum([...WHY_PLUGINS, ...WHY_CONNECTORS]).optional() });
/** `kept`: where what it replaced or removed is. */
export const FileEndSchema = z.strictObject({ is: z.enum(ENDS), why: z.enum(WHY_FILES).optional(), kept: z.enum(KEPT).optional() });
export const SettingsEndSchema = FileEndSchema.extend({ why: z.enum([...WHY_FILES, ...WHY_SETTINGS, 'no-claude', 'claude', 'org', 'time']).optional(), part: z.literal(true).optional() });
export type SettingsEnd = z.infer<typeof SettingsEndSchema>;
export const EndSchema = PluginEndSchema.extend({ why: z.enum(WHY_REFUSED).optional(), kept: FileEndSchema.shape.kept });
export type End = z.infer<typeof EndSchema>;

/** The act's result, an end for each item in its order. */
export const CustomizedEndsSchema = z.strictObject({ ends: z.array(EndSchema).max(ITEMS_MAX) });
/** Refusals of the whole list, before anything of it was begun: another list is at work there, or no change is taken now. */
export const CUSTOMIZE_REFUSALS = ['files' /* theirs aren't there whole */, 'busy', 'not-offered', 'owners-only', 'read-only', 'state-too-old'] as const;

export const CustomizingInputSchema = z.strictObject({ op: z.string().min(1).max(128), stop: z.literal(true).optional(), came: CameSchema.optional() /* the browser of the sign-in at work */ });
export type CustomizingInput = z.infer<typeof CustomizingInputSchema>;
/** `at`: the item at work, null between two; `known` false: no list of that id is at work here. */
export const CustomizingSchema = z.strictObject({ known: z.boolean(), ends: z.array(EndSchema).max(ITEMS_MAX), at: z.number().int().nonnegative().nullable(), visit: VisitSchema.optional() /* the item at work waits for it */ });
export type Customizing = z.infer<typeof CustomizingSchema>;

type PluginRow = Look['plugins']['rows'][number];
type MarketplaceRow = Look['marketplaces']['rows'][number];
/** What was shown of a thing, as a word: of what a change to it rests on, and not of what was only told beside it. `market`: its marketplace there, since a plugin of the same name from another one is another plugin. */
export const pluginWord = (mark: Marks, row: PluginRow | undefined, market: MarketplaceRow | undefined): string => (row === undefined ? 'absent' : mark(['word', 'plugin', row.id], [row.version, row.on, row.set, market?.mark ?? null]));
export const marketplaceWord = (mark: Marks, row: MarketplaceRow | undefined): string => (row === undefined ? 'absent' : mark(['word', 'marketplace', row.name], row.mark));

/** One repository of GitHub, however it was named; anything else as it is. The place both sides mark a marketplace by. */
export function marketplaceSource(source: string, locator: string | null, ref: string | null): (string | null)[] {
  const repository = locator === null ? null : (/^(?:(?:https:\/\/|ssh:\/\/git@)github\.com\/|git@github\.com:)?([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(locator)?.[1] ?? null);
  return repository !== null && ['github', 'git', 'url'].includes(source) ? ['github', repository, ref] : [source, locator, ref];
}
export const marketplaceMark = (mark: Marks, name: string, source: string, locator: string | null, ref: string | null): string => mark(['marketplace', name], marketplaceSource(source, locator, ref));
/** The marks a source would have there once it is added: Claude Code says of an address that it is a repository or one file. */
export function marksOfSource(mark: Marks, name: string, from: string): string[] {
  const [, locator, ref] = /^([^#]+)(?:#(.+))?$/.exec(from)!;
  return ['github', 'git', 'url'].map((source) => marketplaceMark(mark, name, source, locator!, ref ?? null));
}
