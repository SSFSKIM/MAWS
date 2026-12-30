// A list of changes to another machine's setup, from here (RW10 G11, P2; docs/doperpowers/specs/2026-12-30-rw10-g11-machine-
// setup-design.md, "One act"; the contract with the machine, @shared/customized/act; with the window, @shared/customized/
// list). It is one act on the link's own table: looked over, confirmed once, and then the machine's.
//
// - A list is main's: it holds what each line would send, made from the look the window shows, under the person, the machine
//   and its keys. The window names the list and the lines that are ticked. By another binding, or once the machine isn't the
//   person's own, nothing is sent, asked again in the step in which a copy would go.
// - The act goes at once or not at all, and never by itself again. It is written down before a copy leaves, in
//   `machine-setups.json` (0600): when, its operation, its binding, and what the lines are called. No source, no mark, no
//   key. One that can't be written isn't sent.
// - One at a time of a machine: the next is refused here while one is confirmed or its end isn't known.
// - One whose answer was lost is asked about at the machine's next channel, also after a quit. How far it is, is asked while
//   the window asks, and only then.
import * as fs from 'node:fs';
import type * as z from 'zod';
import { atomicWriteFileSync } from '@shared/fs/atomic-write';
import { CUSTOMIZE_REFUSALS, CustomizedEndsSchema, CustomizingSchema, ItemSchema, MACHINE_CUSTOMIZE_ACT, MACHINE_CUSTOMIZE_CAPABILITY, MACHINE_CUSTOMIZING_CALL, ValuesSchema, type CustomizeArgs, type Customizing, type End, type Item, type Values } from '@shared/customized/act';
import { MACHINE_CONNECTORS_CAPABILITY } from '@shared/customized/act-connectors';
import { isFileItem, MACHINE_CUSTOMIZE_FILES_CAPABILITY, MACHINE_CUSTOMIZED_TEXT_CALL, TextAnswerSchema, type FileItem } from '@shared/customized/act-files';
import { isSettingItem, MACHINE_SETTINGS_CAPABILITY } from '@shared/customized/act-settings';
import type { LookFile } from '@shared/customized/contract';
import { packScript, planSettings } from './setup-settings';
import type { BothAnswer } from '@shared/customized/list-files';
import { ChangingSchema, type ChangeAnswer, type ChangeInputSchema, type Changing, type ChangingInput, type ListAnswer, type OnTarget, type Option, type Thing } from '@shared/customized/list';
import type { CatalogItem } from '@shared/ipc/schema/catalog';
import type { PluginOption } from '@shared/ipc/schema/customization';
import type { Marketplace } from '@shared/ipc/schema/marketplaces';
import { readTolerant } from '@shared/ipc/tolerant';
import type { DepartureMark } from '@shared/machine/departures';
import { MachineRefSchema, type MachineRef } from '@shared/machine/ref';
import type { Bound } from '../keep/binding';
import type { HeldLook } from './customized';
import { readMark, type DepartureStore } from './departures';
import type { ActOutcome, LeavingOp } from './remote/acts';
import type { RemoteLink } from './remote/link';
import { connectorLines, connectorsToRead, listedConnector, type ConnectorLine, type OwnConnector } from './setup-connectors';
import { sendBundles, type SetupFiles } from './setup-files';
import { filesGo, type Sends } from './setup-list-files';
import { planOf, type Planned } from './setup-list';
import { accompany, type Visiting } from './sign-in';

export const MACHINE_SETUPS_FILE = 'machine-setups.json';
const HOW_FAR_MS = 10_000;
/** What came of a list is told for a day. */
const TOLD_MS = 24 * 3600_000;
const NOTHING_DONE: readonly string[] = [...CUSTOMIZE_REFUSALS, 'grade'];

export interface MachineSetupsDeps {
  file: string;
  target(machine: MachineRef): { bound?: string | undefined; setupChannel?: number | undefined } | undefined;
  remote(machine: MachineRef): RemoteLink | null;
  onRemote(listener: (machines: readonly MachineRef[]) => void): () => void;
  bound(machine: MachineRef): Bound;
  boundAt(machine: MachineRef): string | null | Promise<string | null>;
  onBound(listener: () => void): () => void;
  /** The person owns the machine themselves: as the org's state has it now, and as the roster had it last. */
  mine(machine: MachineRef): Promise<boolean>;
  mineNow(machine: MachineRef): boolean;
  held(machine: MachineRef): HeldLook | null;
  /** This Mac's home folder. */
  home: string;
  /** This Mac's own marketplaces, as Claude Code lists them for `folder`; null: it didn't. */
  marketplaces(folder: string): Promise<readonly Marketplace[] | null>;
  /** The options of plugins of this Mac, as Claude Code tells them. */
  options(plugins: readonly string[]): Promise<Record<string, PluginOption[]>>;
  /** Connectors of this Mac as they are configured, and its home folder; null: they couldn't be read. */
  connectors(key: string, ids: readonly string[]): Promise<{ home: string; connectors: readonly OwnConnector[] } | null>;
  /** P6: an item of this Mac's Discover, for all projects; null: it lists none of that name any more. */
  catalog(id: string): Promise<CatalogItem | null>;
  /** Opens a page a machine's sign-in gave in the person's browser. */
  openUrl(url: string, machine: MachineRef): boolean;
  port?(at: number): number; // where a sign-in's browser is waited for (./sign-in.ts)
  /** P4: this Mac's skills and instructions. */
  files: SetupFiles;
  now(): number;
  log(line: string): void;
}
export interface MachineSetups {
  /** `catalog`: `of` is that item of Discover's, by which main knows where it comes from. */
  list(machine: MachineRef, look: string, of?: Thing, agreed?: string, catalog?: string, on?: OnTarget): Promise<ListAnswer>;
  change(machine: MachineRef, question: string, ticked: readonly number[], options?: readonly Given[]): Promise<ChangeAnswer>;
  /** `stop`: ends the list that was sent then, and no later one. `open`: opens the page of the sign-in at work in that list once more. `question`: that list isn't to go after all, if it hasn't left. */
  changing(machine: MachineRef, how?: Omit<ChangingInput, 'machine' | 'bound'>): Promise<Changing | null>;
  /** P4: both texts of a line of the list. */
  both(machine: MachineRef, question: string, at: number): Promise<BothAnswer>;
  readonly departures: DepartureStore;
  stop(): void;
}

/** An option that was ticked by itself, or typed. */
export type Given = NonNullable<z.infer<typeof ChangeInputSchema>['options']>[number];
type Question = { id: string; on: OnTarget | undefined; under: string; key: string; folder: string; lines: Planned[]; plugins: string[]; held: HeldLook; /** The item of Discover's it is about. */ catalog: string | null; /** The lines whose two texts were asked for. */ seen: Set<number> };
type Rec = {
  machine: MachineRef; under: string; at: number; op: Omit<LeavingOp, 'executor'>; things: Named[];
  /** What came of each; null: that isn't known, or not yet. */
  ends: End[] | null; over: number | null; lost: boolean;
  /** The ends the machine told while it was at work: what is known where it can't say the rest any more. */
  told: (End | null)[];
  /** Why it did nothing of it, once it had taken it. */
  refused: string | null;
  /** Its act, or the question what became of it, is out. */
  asking: boolean; now: number | null; stopping: boolean;
  /** The plugins that were there before it, of this run alone. */
  before: readonly string[] | null;
  /** P6: the item of Discover's it was, of this run alone: its name is made of an address, which is written nowhere. */
  catalog: string | null;
};

const HERE: End = { is: 'refused', why: 'here' };
/** What is known of each, one source for what is told, written and asked further: how it ended, else what the machine told on the way. */
const known = ({ things, ends, told }: Pick<Rec, 'things' | 'ends' | 'told'>): (End | null)[] => things.map(({ here }, at) => {
  if (here === true) return HERE;
  const [last, was] = [ends?.[at] ?? null, told[at] ?? null];
  if (last === null || (last.is === 'unknown' && was !== null)) return was;
  return last.is === 'asks' && last.command === undefined && was?.command !== undefined ? { ...last, command: was.command } : last; // X's own record holds no command
});

/** `asks`: an option of it was left to be filled in. */
type Named = Thing & { asks?: true; without?: string[]; here?: true };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isOp = (op: unknown): op is Rec['op'] => isRecord(op) && typeof op.opId === 'string' && typeof op.opCreated === 'string' && Number.isFinite(Date.parse(op.opCreated)) && (op.ledger === null || typeof op.ledger === 'string');
const isTime = (at: unknown): at is string => typeof at === 'string' && Number.isFinite(Date.parse(at));
const KeptSchema = ChangingSchema.pick({ things: true });

/** What is sent for a ticked line with the options that were given; null: it can't be, or isn't what was shown. */
function goes(line: Planned | undefined, given: readonly Given[]): { item: Item; asks: boolean; files?: Sends; script?: LookFile; without?: string[] } | null {
  if (line === undefined || line.listed.no !== null) return null;
  if (line.item !== null && isFileItem(line.item)) {
    const all = filesGo(line.item, line.files!, line.listed.file?.must ?? null, given);
    return all && { ...all, asks: false };
  }
  const { item, own, listed, make } = line;
  if (item && isSettingItem(item)) {
    if (line.script?.key && !given.some(({ name, value }) => name === line.script?.path && value === undefined)) return null;
    const typed = given.find(({ name }) => name === 'variable')?.value;
    if (item.do === 'variable-put' && typed !== undefined) return { item: { do: item.do, id: item.id, was: item.was, json: JSON.stringify(typed) }, asks: false };
    return { item, asks: false, ...(line.script && { script: line.script }) };
  }
  const values: Values = {};
  const typed = new Set<string>();
  for (const { name, value } of given) {
    const is = listed.options.find((each) => each.name === name)?.is;
    const says = is === 'typed' ? value : is === 'either' ? (value ?? own[name]) : is === 'chosen' && value === undefined ? own[name] : undefined;
    if (says === undefined) return null;
    values[name] = says;
    if (value !== undefined) typed.add(name);
  }
  const asksOf = (stays: (option: Option) => boolean) => listed.options.some((option) => option.is !== 'copied' && !Object.hasOwn(values, option.name) && !stays(option));
  const asks = asksOf(() => false);
  if (make !== undefined) {
    const made = make(values, typed);
    // a value there was to stay, and doesn't where another address was typed
    return made !== null && ItemSchema.safeParse(made).success ? { item: made, asks: asksOf(({ kept }) => kept === true && made.do === 'connector-put' && (made.keep?.length ?? 0) > 0) } : null;
  }
  if (item === null) return null;
  if (item.do !== 'plugin-add' && item.do !== 'plugin-update' && item.do !== 'plugin-on' && item.do !== 'plugin-set') return { item, asks };
  const all = { ...item.values, ...values };
  if (Object.keys(all).length === 0) return item.do === 'plugin-set' ? null : { item, asks };
  return ValuesSchema.safeParse(all).success ? { item: { ...item, values: all }, asks } : null;
}

/** What the machine says of the items it was sent, by the places of all that was pressed: what changed here meanwhile didn't go. */
function placed<T>(things: readonly Named[], ends: readonly End[], none: T): (End | T)[] {
  let at = 0;
  return things.map(({ here }) => (here === true ? HERE : (ends[at++] ?? none)));
}

function readKept(file: string, log: (line: string) => void): { recs: Rec[]; mark: DepartureMark | null } {
  const recs: Rec[] = [];
  let mark: DepartureMark | null = null;
  try {
    const data: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!isRecord(data) || data.version !== 1 || !Array.isArray(data.lists)) throw new Error('not a version 1 list');
    mark = readMark(data.departures);
    for (const one of data.lists as unknown[]) {
      if (!isRecord(one) || !MachineRefSchema.safeParse(one.ref).success || typeof one.under !== 'string' || !isTime(one.at) || !isOp(one.op)) continue;
      const kept = KeptSchema.safeParse({ things: one.things });
      if (!kept.success) continue;
      const { things } = kept.data;
      const over = isTime(one.over) ? Date.parse(one.over) : null;
      const ends = things.map(({ end }) => end);
      recs.push({ machine: one.ref as MachineRef, under: one.under, at: Date.parse(one.at), op: one.op, things: things.map(({ do: act, id, asks, without, here }) => ({ do: act, id, ...(asks && { asks }), ...(without && { without }), ...(here && { here }) })), ends: !ends.includes(null) && over !== null ? (ends as End[]) : null, told: ends, over, lost: one.lost === true, refused: typeof one.refused === 'string' ? one.refused.slice(0, 64) : null, asking: false, now: null, stopping: false, before: null, catalog: null });
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`${file} could not be read (${(error as Error).message}); what was asked of the machines before is not known`);
  }
  return { recs, mark };
}

export function createMachineSetups(deps: MachineSetupsDeps): MachineSetups {
  const { log } = deps;
  const was = readKept(deps.file, log);
  let mark = was.mark;
  // Newest first. Older ends stay for the open windows for a day, not on disk: a quit closes those sheets.
  let recs = was.recs;
  const questions = new Map<MachineRef, Question>();
  // Another window can replace the preview without replacing the press whose files are being sent.
  const confirming = new Map<MachineRef, { question: string; withdrawn: boolean }>();
  const visits = new Map<Rec, Visiting>(); // the sign-ins this Mac's browser is waited for
  const links = new Map<MachineRef, { link: RemoteLink; off(): void }>();
  let asked = 0;
  let stopped = false;

  // ---- The file ----

  function write(): void {
    const latest = new Set<MachineRef>();
    const lists = recs.filter(({ machine }) => {
      if (latest.has(machine)) return false;
      latest.add(machine);
      return true;
    }).map(({ machine, under, at, op, things, ends, told, over, lost, refused }) => ({
      ref: machine, under, at: new Date(at).toISOString(), op, over: over === null ? null : new Date(over).toISOString(), ...(lost && { lost }), ...(refused !== null && { refused }),
      things: known({ things, ends, told }).map((end, i) => ({ ...things[i]!, end })),
    }));
    atomicWriteFileSync(deps.file, `${JSON.stringify({ version: 1, ...(mark !== null && { departures: mark }), lists })}\n`);
  }
  function keep(): void {
    try {
      write();
    } catch (error) {
      log(`${deps.file} could not be written: ${(error as Error).message}`); // it says less than is so: what has ended is asked about once more
    }
  }
  const of = (machine: MachineRef, op?: string): Rec | undefined => recs.find((rec) => rec.machine === machine && (op === undefined || rec.op.opId === op));
  const holds = (rec: Rec): boolean => !stopped && recs.includes(rec);
  function drop(rec: Rec): void {
    recs = recs.filter((one) => one !== rec);
    keep();
  }
  const boundNow = (machine: MachineRef, under: string): boolean => {
    const bound = deps.bound(machine);
    return bound.is === 'bound' && bound.binding === under;
  };

  // ---- What came of one ----

  /** `told`: the person was told that it left. One that did nothing and wasn't leaves nothing behind. */
  function end(rec: Rec, outcome: ActOutcome, told: boolean): ChangeAnswer {
    rec.asking = false;
    if (!holds(rec)) return { is: 'sent', op: rec.op.opId };
    const code = outcome.state === 'failed' && isRecord(outcome.error) && typeof outcome.error.code === 'string' ? outcome.error.code : null;
    const why = outcome.state === 'refused' ? outcome.reason : outcome.state === 'not-sent' ? 'offline' : code !== null && NOTHING_DONE.includes(code) ? code : null;
    if (why !== null && !told) {
      drop(rec);
      return { is: 'refused', why };
    }
    const said = outcome.state === 'done' ? readTolerant(CustomizedEndsSchema, outcome.result) : null;
    if (why !== null) {
      rec.ends = placed<End>(rec.things, [], { is: 'not-begun' });
      rec.refused = why;
    } else if (said?.ok === true) rec.ends = placed<End>(rec.things, said.value.ends, { is: 'unknown' });
    else if (outcome.state === 'unknown' && outcome.reason === 'closed') return askSoon(rec); // its link ended, and the machine's next one is asked
    else rec.lost = true;
    rec.over = deps.now();
    rec.now = null;
    keep();
    return { is: rec.lost ? 'sent' : 'over', op: rec.op.opId };
  }
  function askSoon(rec: Rec): ChangeAnswer {
    askAbout(rec.machine);
    return { is: 'sent', op: rec.op.opId };
  }
  async function ask(rec: Rec, link: RemoteLink): Promise<void> {
    rec.asking = true;
    const under = await deps.boundAt(rec.machine);
    if (!holds(rec) || under !== rec.under) return void (rec.asking = false); // it is another's, which `look` puts away once that is known
    end(rec, await link.requery({ ...rec.op, executor: 'endpoint' }).outcome, true);
  }
  function askAbout(machine: MachineRef): void {
    const link = links.get(machine)?.link;
    const rec = of(machine);
    if (link === undefined || rec === undefined || link.ended() !== null || link.peerCapabilities() === null || rec.over !== null || rec.asking) return;
    void ask(rec, link);
  }
  function look(): void {
    if (stopped) return;
    const left = recs.filter(({ machine, under }) => {
      const bound = deps.bound(machine);
      return bound.is === 'unread' || (bound.is === 'bound' && bound.binding === under);
    });
    if (left.length < recs.length) {
      recs = left;
      keep();
    }
    for (const machine of links.keys()) askAbout(machine);
  }

  /** Asks how far a list is, once; null: that isn't known now. */
  async function howFar(rec: Rec, more: { stop?: true; came?: string }): Promise<Customizing | null> {
    const link = deps.remote(rec.machine);
    if (rec.over !== null || link?.peerCapabilities()?.includes(MACHINE_CUSTOMIZE_CAPABILITY) !== true) return null;
    const answer = await link.call(MACHINE_CUSTOMIZING_CALL, { op: rec.op.opId, ...more }, { oneChannel: true, timeoutMs: HOW_FAR_MS }).catch(() => null);
    const far = answer?.ok === true ? readTolerant(CustomizingSchema, answer.output) : null;
    if (!holds(rec) || !boundNow(rec.machine, rec.under) || rec.over !== null || far?.ok !== true || !far.value.known) return null;
    const went = rec.things.flatMap(({ here }, i) => (here === true ? [] : [i])); // the machine counts those it was sent
    rec.now = far.value.at === null ? null : (went[far.value.at] ?? null);
    if (far.value.ends.length > went.filter((i) => rec.told[i] != null).length) {
      rec.told = placed(rec.things, far.value.ends, null);
      keep();
    }
    return far.value;
  }
  /** `itself`: the person asked for it just now, so its page opens by itself. */
  function visit(rec: Rec, itself: boolean): void {
    if (rec.over !== null || visits.has(rec) || !rec.things.some((thing) => thing.do === 'connector-signin')) return;
    for (const [old, visiting] of visits) if (old.machine === rec.machine) { visiting.stop(); visits.delete(old); }
    visits.set(rec, accompany({
      ask: (came) => howFar(rec, { ...(came !== undefined && { came }) }).then((far) => far && { visit: far.visit ?? null }),
      openUrl: (url) => boundNow(rec.machine, rec.under) && deps.openUrl(url, rec.machine), over: () => !holds(rec) || rec.over !== null || !boundNow(rec.machine, rec.under), ...(deps.port !== undefined && { port: deps.port }),
    }, itself));
  }

  const departures: DepartureStore = {
    name: 'what was set up on the machines',
    mark: () => mark,
    tell(gone, next) {
      const before = { recs, mark };
      recs = recs.filter(({ machine, under }) => !gone.has(machine) || boundNow(machine, under));
      mark = next;
      try {
        write();
      } catch (error) {
        ({ recs, mark } = before);
        throw error;
      }
      for (const [machine, { under }] of [...questions]) if (gone.has(machine) && !boundNow(machine, under)) questions.delete(machine);
    },
  };

  const offs = [
    deps.onRemote((machines) => {
      if (stopped) return;
      for (const [machine, { link, off }] of [...links]) {
        if (machines.includes(machine) && deps.remote(machine) === link) continue;
        off();
        links.delete(machine);
      }
      for (const machine of machines) {
        const link = deps.remote(machine);
        if (link === null || links.has(machine)) continue;
        links.set(machine, { link, off: link.onChannel((event) => event === 'current' && askAbout(machine)) });
        askAbout(machine);
      }
    }),
    deps.onBound(look),
  ];

  /** What can be asked of the machine now, or why nothing can. */
  async function reach(machine: MachineRef): Promise<{ link: RemoteLink; under: string; files: boolean } | 'offline' | 'not-offered' | 'gone'> {
    const link = deps.remote(machine);
    const peers = link?.peerCapabilities() ?? null;
    if (link === null || peers === null) return 'offline';
    if (!peers.includes(MACHINE_CUSTOMIZE_CAPABILITY)) return 'not-offered';
    const under = await deps.boundAt(machine);
    return under === null || !(await deps.mine(machine)) ? 'gone' : { link, under, files: peers.includes(MACHINE_CUSTOMIZE_FILES_CAPABILITY) };
  }

  const moved = (machine: MachineRef, on: OnTarget | undefined) => {
    if (on === undefined) return null;
    const now = deps.target(machine);
    return now?.bound !== on.bound ? 'gone' : now.setupChannel !== on.channel ? 'offline' : null;
  };

  return {
    async list(machine, look, thing, agreed, picked, on) {
      const none = (why: Extract<ListAnswer, { is: 'none' }>['why']): ListAnswer => ({ is: 'none', why });
      const before = moved(machine, on);
      if (before !== null) return none(before);
      questions.delete(machine);
      const at = await reach(machine);
      if (typeof at === 'string') return none(at);
      if (!boundNow(machine, at.under) || moved(machine, on) !== null) return none('gone');
      const held = deps.held(machine);
      if (held === null || held.at !== look || held.binding !== at.under) return none('look');
      const id = picked ?? (agreed === undefined ? null : (of(machine)?.catalog ?? null)); // its command is read, and it is the same one
      const catalog = id === null || thing === undefined ? null : await deps.catalog(id).catch(() => null);
      if (id !== null && catalog === null) return none('nothing');
      const markets = thing?.do.startsWith('connector-') === true ? [] : await deps.marketplaces(held.here.look.folder).catch(() => null);
      if (markets === null) return none('here');
      if (deps.held(machine) !== held) return none('look');
      const command = agreed === undefined ? undefined : known(of(machine) ?? { things: [], ends: null, told: [] }).find((end) => end?.command?.sha256 === agreed)?.command;
      if (agreed !== undefined && command === undefined) return none('look');
      let connectors: readonly ConnectorLine[] = [];
      if (at.link.peerCapabilities()?.includes(MACHINE_CONNECTORS_CAPABILITY) === true) {
        const listed = catalog === null ? null : listedConnector(catalog, thing!, held.there.look, on?.connector);
        if (on !== undefined && thing?.do === 'connector-add' && (on.connector === undefined || listed === null)) return none('route');
        const ids = catalog === null ? connectorsToRead(held.beside, thing) : [];
        const own = ids.length === 0 ? { home: '/', connectors: [] } : await deps.connectors(held.key, ids).catch(() => null);
        if (own === null) return none('here');
        const lines = catalog !== null ? (listed === null ? [] : [listed]) : connectorLines({ key: held.key, beside: held.beside, here: held.here.look, there: held.there.look, own: own.connectors, home: own.home }, thing);
        if (lines === null || deps.held(machine) !== held) return none('look'); // it is otherwise here than it was shown
        connectors = lines;
      }
      const settings = at.link.peerCapabilities()?.includes(MACHINE_SETTINGS_CAPABILITY) ? await planSettings(held, deps.home, thing).catch(() => thing ? null : []) : [];
      if (settings === null) return none('look');
      const shown = { connectors, settings, key: held.key, beside: held.beside, here: held.here.look, there: held.there.look, markets, home: deps.home, ...(catalog !== null && { catalog }), files: null as Record<string, { files: number; bytes: number }> | null };
      if (at.files) {
        const large = held.beside.skills.rows.filter(({ id, why }) => why?.side === 'here' && why.of === 'too-large' && (thing === undefined || thing.id === id)).map(({ id }) => id);
        shown.files = large.length === 0 ? {} : await deps.files.amounts(held.here.look.folder, held.key, large).catch(() => ({}));
      }
      let planned = planOf(shown, thing, command);
      const withOptions = held.here.look.plugins.rows.filter(({ id, options }) => options === true && (thing?.do === 'plugin-set' ? thing.id === id : planned.some((each) => each.item !== null && each.item.id === id) || (thing === undefined && (held.beside.plugins.rows.find((row) => row.id === id)?.values.length ?? 0) > 0))).map(({ id }) => id);
      if (withOptions.length > 0) planned = planOf({ ...shown, options: await deps.options(withOptions).catch(() => ({})) }, thing, command);
      if (deps.held(machine) !== held) return none('look');
      if (!boundNow(machine, at.under) || !deps.mineNow(machine)) return none('gone');
      const after = moved(machine, on);
      if (after !== null) return none(after);
      if (planned.length === 0) return none('nothing');
      const question = String((asked += 1));
      questions.set(machine, { id: question, on, under: at.under, key: held.key, folder: held.there.look.folder, lines: planned, plugins: held.there.look.plugins.rows.map((row) => row.id), held, catalog: catalog === null ? null : id, seen: new Set() });
      return { is: 'list', question, things: planned.map(({ listed }) => listed) };
    },

    async change(machine, question, ticked, options = []) {
      const held = questions.get(machine);
      if (held?.id !== question) return { is: 'refused', why: 'changed' };
      const chosen = [...new Set(ticked)].sort((a, b) => a - b).map((at) => goes(held.lines[at], options.filter((each) => each.at === at)));
      if (chosen.length === 0 || !chosen.every((each) => each !== null) || ticked.some((at) => held.lines[at]?.listed.file?.both === true && !held.seen.has(at))) return { is: 'refused', why: 'changed' };
      const last = of(machine);
      if (confirming.has(machine) || (last !== undefined && last.over === null)) return { is: 'refused', why: 'busy' };
      const press = { question, withdrawn: false };
      confirming.set(machine, press);
      try {
        const at = await reach(machine);
        if (typeof at === 'string') return { is: 'refused', why: at };
        const { under } = held;
        if (at.under !== under) return { is: 'refused', why: 'rebound' };
        const away = moved(machine, held.on);
        if (away !== null) return { is: 'refused', why: away };
        const stillGoes = () => moved(machine, held.on) === null && boundNow(machine, under) && deps.mineNow(machine) && !press.withdrawn;
        const settings = chosen.some(({ item }) => isSettingItem(item));
        if (settings && !at.link.peerCapabilities()?.includes(MACHINE_SETTINGS_CAPABILITY)) return { is: 'refused', why: 'not-offered' };
        const sends = chosen.flatMap(({ item, files }) => (files === undefined ? [] : [{ item: item as FileItem, files }]));
        if ((sends.length > 0 || chosen.some(({ script }) => script)) && !at.files) return { is: 'refused', why: 'not-offered' };
        const packed: Awaited<ReturnType<SetupFiles['pack']>> = sends.length === 0 ? { items: [], bundles: [] } : await deps.files.pack(held.held.here.look.folder, held.key, sends);
        const own = packed.items.values(); // in their order; null: it changed here since
        const items = chosen.map(({ item, files }) => (files === undefined ? item : (own.next().value ?? null)));
        for (const [i, { script, item }] of chosen.entries()) {
          if (!script || item.do !== 'run-put') continue;
          const read = await packScript(deps.home, held.held.here.look.folder, held.key, script, item.json).catch(() => null);
          if (!read) items[i] = null;
          else if (read.bytes.length > 0) {
            packed.bundles.push(read.bytes);
            items[i] = { ...item, bundle: read.bundle };
          }
        }
        const things = chosen.map(({ item, asks, without }, i): Named => ({ do: item.do, id: item.do.startsWith('entry-') || item.do.startsWith('run-') ? `${item.id} ${i + 1}` : item.id, ...(asks && { asks: true }), ...(without !== undefined && without.length > 0 && { without }), ...(items[i] === null && { here: true }) }));
        const args: CustomizeArgs = { key: held.key, folder: held.folder, items: items.filter((item) => item !== null) };
        if (args.items.length === 0) return { is: 'refused', why: 'here-changed' };
        const kept = await sendBundles(at.link, packed.bundles, deps.now, stillGoes); // they are there before the person confirms: from then on nothing takes long
        if (press.withdrawn) return { is: 'refused', why: 'step-up-cancelled' };
        if (kept !== null) return { is: 'refused', why: kept === 'withdrawn' ? 'rebound' : kept };
        let rec: Rec | null = null;
        let told = false;
        const handle = at.link.act({
          action: MACHINE_CUSTOMIZE_ACT, args, executor: 'endpoint', stepUp: 'required', requires: settings ? MACHINE_SETTINGS_CAPABILITY : things.some((each) => each.do.startsWith('connector-')) ? MACHINE_CONNECTORS_CAPABILITY : MACHINE_CUSTOMIZE_CAPABILITY, atOnce: true,
          open: stillGoes,
          leaving: async ({ opId, opCreated, ledger }) => {
            const next: Rec = { machine, under, at: deps.now(), op: { opId, opCreated, ledger }, things, ends: null, told: [], refused: null, over: null, lost: false, asking: true, now: null, stopping: false, before: held.plugins, catalog: held.catalog };
            const were = recs;
            recs = [next, ...recs.filter((one) => one.over === null || next.at - one.over <= TOLD_MS)];
            try {
              write();
            } catch (error) {
              recs = were;
              throw error;
            }
            rec = next;
          },
          noted: ({ ledger }) => {
            if (rec === null) return;
            rec.op = { ...rec.op, ledger };
            keep(); // where it can't, another name of the ledger proves nothing by it
          },
        });
        // it is told as soon as it has left: what comes of it is asked about (`changing`)
        const left = new Promise<ChangeAnswer>((resolve) => {
          handle.onProgress((progress) => {
            if (rec === null || (progress !== 'accepted' && progress !== 'unknown')) return;
            told = true;
            visit(rec, true);
            resolve({ is: 'sent', op: rec.op.opId });
          });
        });
        const ended = handle.outcome.then((outcome): ChangeAnswer => {
          const refused = outcome.state === 'refused' ? outcome.reason : null;
          if (refused !== 'step-up-cancelled' && questions.get(machine) === held) questions.delete(machine);
          const answer = rec === null ? { is: 'refused' as const, why: refused ?? 'offline' } : end(rec, outcome, told);
          return answer.is === 'refused' && answer.why === 'withdrawn' ? { is: 'refused', why: press.withdrawn ? 'step-up-cancelled' : 'rebound' } : answer;
        });
        return await Promise.race([ended, left]);
      } finally {
        confirming.delete(machine);
      }
    },

    async both(machine, question, line) {
      const asked = questions.get(machine);
      const of = asked?.id === question ? asked.lines[line] : undefined;
      const none = (why: Extract<BothAnswer, { is: 'none' }>['why']): BothAnswer => ({ is: 'none', why });
      if (asked === undefined || of?.listed.file?.both !== true) return none('look');
      const { id } = of.listed;
      const mine = [...of.files!.sends, ...of.files!.keys][0]!;
      const at = await reach(machine);
      if (typeof at === 'string' || !at.files) return none(at === 'offline' ? 'offline' : 'gone');
      if (at.under !== asked.under) return none('gone');
      const [here, answer] = await Promise.all([deps.files.text(asked.held.here.look.folder, asked.key, id, mine.mark), at.link.call(MACHINE_CUSTOMIZED_TEXT_CALL, { key: asked.key, id }, { oneChannel: true, timeoutMs: HOW_FAR_MS })]);
      if (!boundNow(machine, asked.under) || !deps.mineNow(machine)) return none('gone');
      if (!answer.ok) return none(answer.error.code === 'offline' || answer.error.code === 'timeout' ? 'offline' : answer.error.code === 'owners-only' ? 'gone' : 'unread');
      const there = readTolerant(TextAnswerSchema, answer.output);
      if (!there.ok) return none('unread');
      if (there.value.is === 'absent') return none('look');
      if (there.value.is === 'text' && there.value.mark !== asked.held.there.look.instructions.rows.find((row) => row.id === id)?.file?.mark) return none('look');
      if ('why' in here && here.why === 'here') return none('here');
      asked.seen.add(line); // also where the other one isn't shown: the person was told why, and it is kept there
      return there.value.is !== 'text' ? none(there.value.is) : 'why' in here ? none(here.why) : { is: 'both', here: here.text, there: there.value.text };
    },

    async changing(machine, { stop, open, question, op } = {}) {
      const press = confirming.get(machine);
      if (press !== undefined && press.question === question) press.withdrawn = true;
      const rec = of(machine, op);
      if (rec === undefined || !boundNow(machine, rec.under) || !deps.mineNow(machine)) return null;
      if (rec.over !== null && deps.now() - rec.over > TOLD_MS) {
        drop(rec);
        return null;
      }
      const sent = new Date(rec.at).toISOString();
      const stops = stop === sent;
      const far = await howFar(rec, stops ? { stop: true } : {});
      if (!holds(rec) || !boundNow(machine, rec.under)) return null;
      if (stops && far !== null) rec.stopping = true; // not before the machine has it: a Stop that didn't come can be pressed again
      visit(rec, false);
      if (open === sent) await visits.get(rec)?.open();
      if (!holds(rec) || !boundNow(machine, rec.under) || !deps.mineNow(machine)) return null;
      const waits = rec.over === null ? (visits.get(rec)?.is() ?? null) : null;
      const held = deps.held(machine);
      const things = new Set(rec.things.map(({ id }) => id));
      const also = rec.over === null || rec.before === null || held === null || held.binding !== rec.under || of(machine) !== rec || Date.parse(held.at) < rec.over ? [] : held.there.look.plugins.rows.map(({ id }) => id).filter((id) => !rec.before!.includes(id) && !things.has(id));
      return {
        op: rec.op.opId, sent, stands: rec.lost ? 'lost' : rec.over === null ? 'going' : 'over', over: rec.over === null ? null : new Date(rec.over).toISOString(),
        things: known(rec).map((end, at) => ({ ...rec.things[at]!, end })), now: rec.over === null ? rec.now : null, stopping: rec.over === null && rec.stopping, also, ...(rec.refused !== null && { refused: rec.refused }), ...(waits !== null && { visit: waits }),
      };
    },
    departures,
    stop() {
      stopped = true;
      for (const visiting of visits.values()) visiting.stop();
      for (const { off } of links.values()) off();
      offs.forEach((off) => off());
    },
  };
}
