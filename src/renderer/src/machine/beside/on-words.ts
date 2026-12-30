// What is said of one thing on the person's other machines, from anywhere but their own pages (RW10 G11, P6): the page of a
// plugin, a skill or a connector here, and the sheet that adds one. It is read off the lines of that machine's page, so the
// two say the same; a machine that wasn't looked at is said nothing of.
import { MACHINE_CUSTOMIZE_CAPABILITY } from '@shared/customized/act';
import { MACHINE_CONNECTORS_CAPABILITY } from '@shared/customized/act-connectors';
import { MACHINE_CUSTOMIZE_FILES_CAPABILITY } from '@shared/customized/act-files';
import type { Beside } from '@shared/customized/beside';
import { MACHINE_CUSTOMIZED_CAPABILITY } from '@shared/customized/contract';
import type { Thing } from '@shared/customized/list';
import type { MachineState } from '@shared/ipc/schema/machines';
import { actsOf, CHANGE, type Act, type Takes } from './change-words';
import { BESIDE, listed, sectionsOf } from './words';

export type What = { kind: 'plugin' | 'skill' | 'connector'; id: string };
const KEY = { plugin: 'plugin', skill: 'skill', connector: 'connector claude' } as const;
const SECTION = { plugin: 'plugins', skill: 'skills', connector: 'connectors' } as const;
const ADD = { plugin: 'plugin-add', skill: 'skill-put', connector: 'connector-add' } as const;
export const addOf = ({ kind, id }: What): Thing => ({ do: ADD[kind], id });
export const isOf = ({ kind, id }: What, thing: Thing): boolean => thing.id === id && thing.do.startsWith(`${kind}-`);

export const ON = {
  title: 'On your other machines',
  look: 'Look at them now',
  unseen: 'not looked at yet',
  looking: 'Looking…',
  absent: 'doesn’t have it',
  has: 'has it',
  same: 'the same',
  unread: 'couldn’t be read',
  away: 'doesn’t answer',
  as: (words: string, at: string) => `${words}, as of ${at}`,
  going: 'Under way…',
  unknown: 'What became of it isn’t known.',
  see: (machine: string) => `See ${machine}`,
  others: 'Other machines',
  // in the sheet that adds one
  on: 'On',
  here: 'This Mac',
  awayLater: 'Doesn’t answer. Add it from its page later',
  already: 'Has it already',
  named: 'Has one of this name already',
  ownersOnly: (machines: readonly string[]) => `${listed(machines)}: only ${machines.length === 1 ? 'its' : 'their'} owners change how ${machines.length === 1 ? 'it is' : 'they are'} set up.`,
  forAll: (machines: readonly string[]) => `On ${listed(machines)} it is added for all projects.`,
  chats: (machines: readonly string[]) => CHANGE.chats(listed(machines)),
  addTo: (machines: readonly string[]) => (machines.length === 1 ? `Add to ${machines[0]!}` : `Add to ${machines.length} machines`),
  // once it was pressed
  adding: (name: string) => `Adding ${name}`,
  added: 'added',
  waits: 'Waits for the one before',
  asks: (machine: string) => `Waits for you to confirm it for ${machine}`,
  signIn: 'After adding, sign in to it from that machine’s page.',
  // Discover for another machine
  add: 'Add…',
  addTitle: 'Add',
  back: (machine: string) => `What ${machine} has`,
  goesTo: (machine: string) => `Adding to ${machine}.`,
  notHere: 'Nothing here is added to this Mac.',
  goesOn: 'It goes on with this closed too. Each machine’s page says what came of it.',
} as const;

/** What of it is there. `has` null: that couldn't be told. */
export function whereOf(beside: Beside, { kind, id }: What, machine: string, now: number): { has: boolean | null; words: string } {
  const { read, rows } = beside[SECTION[kind]];
  const one = (rows as readonly { id: string; is: string; of?: string }[]).find((row) => row.id === id && row.of !== 'maws');
  if (one === undefined) return read.here && read.there ? { has: false, words: ON.absent } : { has: null, words: ON.unread }; // where one side wasn't read, what is only on the other is left out
  if (one.is === 'absent' || (kind === 'plugin' && beside.plugins.rows.find((row) => row.id === id)!.there === null && one.is === 'same')) return { has: false, words: ON.absent };
  if (one.is === 'extra') return { has: true, words: ON.has };
  const end = sectionsOf(beside, machine, now).flatMap(({ rows, same }) => [...rows, ...same]).find((row) => row.key === `${KEY[kind]} ${id}`)?.end ?? '';
  return { has: one.is === 'unknown' ? null : true, words: one.is === 'same' ? (end === '' ? ON.same : `${ON.same}, ${end}`) : end };
}

/** What a machine takes, where it takes changes at all. */
export const takesOf = ({ capabilities, name }: MachineState): Takes | null => (capabilities?.includes(MACHINE_CUSTOMIZE_CAPABILITY) !== true ? null
  : { connectors: capabilities.includes(MACHINE_CONNECTORS_CAPABILITY), files: capabilities.includes(MACHINE_CUSTOMIZE_FILES_CAPABILITY) ? name : null });
const takes = (all: Takes | null, { kind }: What): boolean => all !== null && (kind === 'plugin' || (kind === 'skill' ? all.files !== null : all.connectors));
/** Why nothing of this kind can be seen or added there; null: it can. */
export const olderFor = (entry: MachineState, what: What): string | null => (entry.capabilities?.includes(MACHINE_CUSTOMIZED_CAPABILITY) !== true ? BESIDE.older : takes(takesOf(entry), what) ? null : CHANGE.older(entry.name));

/** What can be done for it there, the likeliest first, as on that machine's page. */
export function actsFor(beside: Beside, what: What, entry: MachineState, has: boolean | null): Act[] {
  const all = takesOf(entry);
  if (!takes(all, what)) return [];
  const acts = actsOf(beside, all!).get(`${KEY[what.kind]} ${what.id}`);
  return acts?.map((act) => ({ ...act, label: act.label.replace(` to ${entry.name}`, '') })) ?? (has === false ? [{ thing: addOf(what), label: 'Add…' }] : []); // it came here after the look, which is made anew with the press
}
