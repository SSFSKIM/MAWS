// A list of changes to another machine's setup as this app's own window has it (RW10 G11, P2; made in main, src/main/
// machines/setup-list.ts): what is looked over before it goes, and how far it is. What crosses to the machine is ./act.ts's.
import * as z from 'zod';
import { MachineRefSchema } from '../machine/ref';
import { EndSchema, ITEMS_MAX, ItemSchema } from './act';
import { CONNECTOR_DOS } from './act-connectors';
import { FILE_DOS } from './act-files';
import { SETTING_DOS } from './act-settings';
import { ListedFileSchema } from './list-files';

export type Do = z.infer<typeof ItemSchema>['do'];
const DoSchema = z.enum(['plugin-add', 'plugin-update', 'plugin-on', 'plugin-off', 'plugin-set', 'plugin-remove', 'marketplace-add', 'marketplace-update', 'marketplace-remove', ...CONNECTOR_DOS, ...FILE_DOS, ...SETTING_DOS] as const satisfies readonly Do[]);
const ThingSchema = z.strictObject({ do: DoSchema, id: z.string().min(1).max(1024) });
export type Thing = z.infer<typeof ThingSchema>;

/**
 * An option of a plugin beside its line. `copied`: this Mac's, and it goes with the line. `chosen`: this Mac's too, but it may
 * be a key or lead to one, so it goes only if it is ticked by itself. `typed`: a secret, which is read nowhere: it can be
 * typed for the machine. `there`: it can't be sent from here. `either`: a connector's, chosen as this Mac's or typed.
 */
export const OptionSchema = z.strictObject({ name: z.string(), title: z.string(), is: z.enum(['copied', 'chosen', 'typed', 'there', 'either']), value: z.string().nullable() /* a copied one's */, required: z.boolean(), kept: z.literal(true).optional() /* else the one that is there stays */,
  /** P6: an address that a catalog leaves to the person: one `among` these, or of the form `like`. It is no key, and is typed in clear. */
  address: z.strictObject({ among: z.array(z.strictObject({ url: z.string(), label: z.string() })), like: z.string().nullable() }).optional() });
export type Option = z.infer<typeof OptionSchema>;

/**
 * One line of the list. `group`: it isn't there; it is behind this Mac's there, and nothing of it is lost; or it is
 * otherwise there, by somebody's hand, and is only what this Mac's would take the place of.
 */
export const ListedSchema = ThingSchema.extend({
  at: z.number().int().nonnegative(), // by which it is ticked
  group: z.enum(['added', 'raised', 'otherwise', 'asked' /* the one thing that was pressed */]),
  ticked: z.boolean(),
  from: z.string().nullable(), // where it comes from, where that is new to the machine
  runs: z.array(z.string()).nullable(), // what of it runs by itself there; null: that isn't known
  needs: z.array(z.string()), // the plugins that aren't there and come with it, as far as this Mac's own names them
  options: z.array(OptionSchema),
  starts: z.string().nullable(), // the command a connector starts there
  lacks: z.string().nullable(), // the program that isn't there for it
  versions: z.strictObject({ here: z.string().nullable(), there: z.string().nullable() }).nullable(), // of an update
  on: z.boolean(), // it is turned on with it
  command: z.string().nullable(), // what its marketplace asks to run there, which was read and is agreed to with the list
  /** Why it can't go. */
  no: z.enum(['linked' /* the script is behind a link */, 'folder' /* its marketplace is a folder of this Mac */, 'sign-in' /* the address holds one */, 'source' /* it can't be told */, 'other-marketplace', 'form' /* a connector with something in it that can't be given to another */, 'large' /* a skill of more than goes */]).nullable(),
  setting: z.strictObject({
    here: z.union([z.string(), z.number(), z.boolean()]).nullable(), there: z.union([z.string(), z.number(), z.boolean()]).nullable(),
    wider: z.boolean(), private: z.boolean(), script: z.string().nullable(), replaces: z.boolean(), replacesHook: z.literal(true).optional(), event: z.string().nullable(),
  }).optional(),
  file: ListedFileSchema.optional(), // of a skill or an instruction
});
export type Listed = z.infer<typeof ListedSchema>;

/** “On”: the machine as it answered at the press and, for a connector, the route the person reviewed. */
const OnTargetSchema = z.strictObject({ bound: z.string(), channel: z.number().int().positive(), connector: z.strictObject({ url: z.string().min(1).max(8192), transport: z.enum(['http', 'sse']) }).optional() });
export type OnTarget = z.infer<typeof OnTargetSchema>;

/** `look`: when what the window shows was read; `of`: one thing alone; `agreed`: the digest of its command, which the person read. */
export const ListInputSchema = z.strictObject({ machine: MachineRefSchema, look: z.string(), of: ThingSchema.optional(), agreed: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  on: OnTargetSchema.optional(),
  catalog: z.string().min(1).max(4096).optional() /* P6: `of` is this item of Discover's, which this Mac may not have: where it comes from is main's own catalog's to say */ });
/** `question` names what the press sends, held by main. `look`: what is shown isn't what is there or here any more. */
export const ListAnswerSchema = z.discriminatedUnion('is', [
  z.strictObject({ is: z.literal('list'), question: z.string(), things: z.array(ListedSchema) }),
  z.strictObject({ is: z.literal('none'), why: z.enum(['look', 'nothing', 'offline', 'not-offered', 'gone', 'here', 'route']) }),
]);
export type ListAnswer = z.infer<typeof ListAnswerSchema>;

export const ChangeInputSchema = z.strictObject({ machine: MachineRefSchema, question: z.string(), ticked: z.array(z.number().int().nonnegative()).min(1).max(ITEMS_MAX),
  options: z.array(z.strictObject({ at: z.number().int().nonnegative(), name: z.string().max(1024), value: z.string().max(8192).optional() /* typed; else this Mac's, which was ticked */ })).max(256).optional(),
});
/** `refused`: nothing was done there. `sent`: it left, and `customization.changing` says what comes of it. */
export const ChangeAnswerSchema = z.discriminatedUnion('is', [z.strictObject({ is: z.enum(['over', 'sent']), op: z.string() }), z.strictObject({ is: z.literal('refused'), why: z.string() })]);
export type ChangeAnswer = z.infer<typeof ChangeAnswerSchema>;

/** The list that went to the machine. `op`: which one. `sent`: when. `lost`: nobody can say any more what became of what has no end here. */
export const ChangingSchema = z.strictObject({
  op: z.string(), sent: z.string(),
  stands: z.enum(['going', 'over', 'lost']),
  over: z.string().nullable(), // when it was known
  things: z.array(ThingSchema.extend({ end: EndSchema.nullable(), asks: z.literal(true).optional() /* an option of it was left to be filled in */, without: z.array(z.string()).optional() /* its files that stayed here, since they may hold a key */, here: z.literal(true).optional() /* it changed on this Mac since, so it wasn't sent */ })),
  now: z.number().int().nonnegative().nullable(), // the one at work
  stopping: z.boolean(),
  visit: z.enum(['open', 'ready', 'port', 'back']).optional(), // the sign-in at work: its page is open here; waits to be opened; can't come back to this Mac, whose port another program has; or came back
  also: z.array(z.string()), // the plugins that came with them, by the look after it
  refused: z.string().optional(), // why the machine did nothing of it, once it had left
});
export type Changing = z.infer<typeof ChangingSchema>;
/** `stop`: ends the one that was `sent` then, as the window shows it, and no later one. `question`: that list isn't to go after all, if it hasn't left. */
export const ChangingInputSchema = z.strictObject({ machine: MachineRefSchema, bound: z.string().optional(), op: z.string().optional() /* absent: the latest for this machine */, stop: z.string().max(64).optional(), open: z.string().max(64).optional() /* the sign-in's page once more, of the list sent then */, question: z.string().optional() });
export type ChangingInput = z.infer<typeof ChangingInputSchema>;
