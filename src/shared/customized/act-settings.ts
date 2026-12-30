// RW10 G11 P5. One setting, entry, variable, hook (one handler, with its matcher), or
// MAWS chat default. Values are JSON text in the sealed act alone: the contents of an
// unknown setting aren't an extension of any protocol, and never go into a result.
import * as z from 'zod';
import { BundleSchema, SKILL_MAX } from './act-files';
import { LIST_SETTINGS, NESTED_SETTINGS, OTHER_SETTINGS, RUN_SETTINGS, plainAddress, scriptPath } from './plain';

export const MACHINE_SETTINGS_CAPABILITY = 'rl2.machine-customize-settings';
const Name = z.string().min(1).max(256).refine((v) => !/\p{Cc}/u.test(v) && v !== '__proto__');
const Seen = z.string().regex(/^[\w-]{22}$/);
const Word = z.union([z.literal('absent'), Seen]);
const Json = z.string().min(1).max(512 * 1024);
const Setting = Name.refine((key) => !OTHER_SETTINGS.has(key) && !LIST_SETTINGS.has(key) && !RUN_SETTINGS.has(key) && !NESTED_SETTINGS.has(key));
const List = Name.refine((key) => LIST_SETTINGS.has(key));
const Run = Name.refine((key) => key === 'hooks' || RUN_SETTINGS.has(key));
const Event = Name.nullable();
const Home = z.string().min(2).max(4096).startsWith('/').optional();
const Script = z.strictObject({ path: z.string().max(1024).refine(scriptPath), was: Word, size: z.number().int().nonnegative().max(SKILL_MAX), program: z.boolean() });

export const CLAUDE_ITEMS = [
  z.strictObject({ do: z.literal('setting-put'), id: Setting, was: Word, json: Json, home: Home, inSettings: z.boolean().optional() }),
  z.strictObject({ do: z.literal('setting-remove'), id: Setting, was: Seen }),
  z.strictObject({ do: z.literal('variable-put'), id: Name, was: Word, json: Json, home: Home }),
  z.strictObject({ do: z.literal('variable-remove'), id: Name, was: Seen }),
  z.strictObject({ do: z.literal('entry-add'), id: List, was: z.literal('absent'), json: Json, home: Home }),
  z.strictObject({ do: z.literal('entry-remove'), id: List, was: Seen }),
  z.strictObject({ do: z.literal('run-put'), id: Run, on: Event, was: Word, json: Json, home: Home, source: Home, script: Script.optional(), uses: z.strictObject({ path: Script.shape.path, was: Word }).optional(), bundle: BundleSchema.optional() })
    .refine(({ id, on, script, bundle }) => (id === 'hooks') === (on !== null) && (bundle !== undefined) === ((script?.size ?? 0) > 0)),
  z.strictObject({ do: z.literal('run-remove'), id: Run, on: Event, was: Seen }).refine(({ id, on }) => (id === 'hooks') === (on !== null)),
] as const;
export const MAWS_ITEMS = [
  z.strictObject({ do: z.literal('maws-set'), id: Name, was: Seen, value: z.union([z.string().max(65536), z.number(), z.boolean()]) }),
  z.strictObject({ do: z.literal('chat-put'), id: Name, was: Word, url: z.string().max(2048).refine(plainAddress) }),
  z.strictObject({ do: z.literal('chat-remove'), id: Name, was: Seen }),
] as const;
export const SettingsItemSchema = z.discriminatedUnion('do', CLAUDE_ITEMS);
export const MawsItemSchema = z.discriminatedUnion('do', MAWS_ITEMS);
export type SettingsItem = z.infer<typeof SettingsItemSchema>;
export type MawsItem = z.infer<typeof MawsItemSchema>;
export type SettingDo = (SettingsItem | MawsItem)['do'];
export const SETTING_DOS = ['setting-put', 'setting-remove', 'entry-add', 'entry-remove', 'run-put', 'run-remove', 'variable-put', 'variable-remove', 'maws-set', 'chat-put', 'chat-remove'] as const satisfies readonly SettingDo[];
export const isSettingDo = (act: string): act is SettingDo => (SETTING_DOS as readonly string[]).includes(act);
export const isSettingItem = (item: { do: string }): item is SettingsItem | MawsItem => isSettingDo(item.do);
export const isMawsItem = (item: { do: string }): item is MawsItem => item.do === 'maws-set' || item.do === 'chat-put' || item.do === 'chat-remove';
export const WHY_SETTINGS = ['unread', 'invalid', 'unknown-setting', 'restless', 'needs-tools'] as const;
