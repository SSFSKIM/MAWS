// Another machine's setup beside this Mac's: two statements of one look (./contract.ts) turned into what a person reads. It
// is made in main and is all that a window gets: names, values that may be said, and whether two things are the same. No
// mark is in it.
//
// - `same`: also what is no difference for another reason: a plugin that is off here and isn't there, a file only the other
//   machine has in a skill, a file that by its name holds a machine's own keys.
// - `different` and `absent` (here and not there) are what the page counts: one for each line a person reads.
// - `extra`: there and not here. It is no fault.
// - `unknown`: it couldn't be looked into, on the side `why` names, and what is known of it is no difference. Of a kind that
//   wasn't read whole on one side, what that side lacks isn't told at all.
import * as z from 'zod';
import { INSTRUCTIONS, UNTOLD, type Customized, type Look, type LookFile } from './contract';
import { isKeyFile } from './plain';

export const STATES = ['same', 'different', 'absent', 'extra', 'unknown'] as const;
export type State = (typeof STATES)[number];
const Is = z.enum(STATES);
const Side = z.enum(['here', 'there']);
export type Side = z.infer<typeof Side>;
const Plain = z.union([z.string(), z.number(), z.boolean()]);
const Why = z.strictObject({ side: Side, of: z.enum(UNTOLD) });
/** The one changed last, and when; null: they are the same, or only one of them is there. */
const Newer = z.strictObject({ side: Side, at: z.number() }).nullable();
const part = <T extends z.ZodType>(row: T) => z.strictObject({ read: z.strictObject({ here: z.boolean(), there: z.boolean() }), rows: z.array(row) });

const Installed = z.strictObject({ version: z.string().nullable(), on: z.boolean(), runs: z.array(z.string()).nullable() /* what of it runs by itself; null: that isn't known */, options: z.literal(true).optional() /* it has options to set */ });
const PluginSchema = z.strictObject({
  id: z.string(), is: Is,
  here: Installed.nullable(), there: Installed.nullable(),
  faulty: z.boolean(), // Claude Code there reports a fault in it, and none here
  values: z.array(z.string()), // the names of its values that are set on one side alone, or otherwise
  why: z.strictObject({ side: Side, of: z.enum(['values', 'version']) }).nullable(), // what of it that side couldn't say
});
const MarketplaceSchema = z.strictObject({ id: z.string(), is: Is, from: z.string().nullable(), local: z.boolean(), withPlugin: z.boolean() /* it is on one side alone together with a plugin of it, and is one thing with that */ });
const SkillFileSchema = z.strictObject({ path: z.string(), is: z.enum(['different', 'absent', 'extra']), key: z.boolean() /* it is told and not counted */, newer: Newer });
const SkillSchema = z.strictObject({ id: z.string(), is: Is, about: z.string().nullable(), files: z.array(SkillFileSchema), alike: z.number(), programs: z.number(), there: z.boolean() /* it can be opened there */, why: Why.nullable() });
const InstructionSchema = z.strictObject({ id: z.string(), kind: z.enum(INSTRUCTIONS), is: Is, newer: Newer, there: z.strictObject({ size: z.number(), at: z.number() }).nullable(), why: Why.nullable() });
const Reaches = z.strictObject({ transport: z.string(), host: z.string().nullable(), program: z.string().nullable() }).nullable();
const ConnectorSchema = z.strictObject({
  id: z.string(), is: Is, of: z.enum(['claude', 'maws']), // `maws`: of the chats MAWS runs alone
  here: Reaches, there: Reaches,
  lacks: z.boolean(), // the program it has there, or would have, isn't there
  private: z.literal(true).optional(),
  address: z.boolean(), // the address, or the program with its arguments, is another
  names: z.array(z.string()), // the headers and variables that are set on one side alone, or otherwise
  sets: z.array(z.string()), // all that are set there, or here where only this Mac has it
});
const SettingSchema = z.strictObject({ id: z.string(), is: Is, inSettings: z.literal(true).optional(), here: Plain.nullable(), there: Plain.nullable() });
/** A list setting's entries of one state. An entry that isn't said is null. */
const EntriesSchema = z.strictObject({ id: z.string(), is: Is, entries: z.array(z.string().nullable()) });
const Starts = z.strictObject({ program: z.string().nullable(), script: z.string().nullable() }).nullable();
const RunSchema = z.strictObject({ id: z.string(), on: z.string().nullable(), is: Is, here: Starts, there: Starts, lacks: z.boolean(), file: z.enum(['absent', 'different', 'unknown']).nullable() });
const MawsSchema = z.strictObject({ id: z.string(), is: z.enum(['same', 'different', 'beside']) /* `beside`: it fits the machine */, here: Plain.nullable(), there: Plain.nullable() });

export const BesideSchema = z.strictObject({
  differs: z.number(), extra: z.number(),
  folder: z.string(), // Claude's, there
  plugins: part(PluginSchema), marketplaces: part(MarketplaceSchema), skills: part(SkillSchema), instructions: part(InstructionSchema), connectors: part(ConnectorSchema),
  settings: z.strictObject({ read: z.strictObject({ here: z.boolean(), there: z.boolean() }), values: z.array(SettingSchema), entries: z.array(EntriesSchema), runs: z.array(RunSchema), variables: z.array(SettingSchema) }),
  maws: part(MawsSchema),
});
export type Beside = z.infer<typeof BesideSchema>;

type Read = { here: boolean; there: boolean };
/** Each of either side once, with its two; one whose other side can't be told is left out. */
function pairs<T>(here: readonly T[], there: readonly T[], read: Read, id: (row: T) => string): { id: string; here: T | null; there: T | null }[] {
  const others = new Map(there.map((row) => [id(row), row]));
  const mine = new Map(here.map((row) => [id(row), row]));
  return [...new Set([...mine.keys(), ...others.keys()])].sort((a, b) => a.localeCompare(b)).flatMap((each) => {
    const pair = { id: each, here: mine.get(each) ?? null, there: others.get(each) ?? null };
    return (pair.there === null && !read.there) || (pair.here === null && !read.here) ? [] : [pair];
  });
}
const alone = (here: unknown): State => (here === null ? 'extra' : 'absent');
const newer = (here: LookFile, there: LookFile): z.infer<typeof Newer> => (here.at === there.at ? null : here.at > there.at ? { side: 'here', at: here.at } : { side: 'there', at: there.at });
/** The names that aren't the same on both. */
const apart = (here: readonly { name: string; mark: string }[], there: readonly { name: string; mark: string }[]): string[] => {
  const [mine, others] = [here, there].map((side) => new Map(side.map(({ name, mark }) => [name, mark])));
  return [...new Set([...mine!.keys(), ...others!.keys()])].filter((name) => mine!.get(name) !== others!.get(name)).sort();
};
const both = <K extends { read: boolean }>(here: K, there: K): Read => ({ here: here.read, there: there.read });

function plugins(here: Look, there: Look): Beside['plugins'] {
  const read = both(here.plugins, there.plugins);
  return { read, rows: pairs(here.plugins.rows, there.plugins.rows, read, (row) => row.id).map(({ id, here: h, there: t }) => {
    const values = h?.set == null || t?.set == null ? [] : apart(h.set, t.set);
    const faulty = t?.faulty === true && h?.faulty !== true;
    const without = (side: Side, row: typeof h) => row !== null && (row.set === null ? { side, of: 'values' as const } : row.version === null && (h?.version ?? t?.version ?? null) !== null ? { side, of: 'version' as const } : null);
    const why = h === null || t === null ? null : without('there', t) || without('here', h) || null;
    const is: State = h === null || t === null ? (h?.on === false ? 'same' : alone(h)) // to install it would turn it on
      : faulty || values.length > 0 || h.on !== t.on || (h.version !== null && t.version !== null && h.version !== t.version) ? 'different' : why !== null ? 'unknown' : 'same';
    const said = (row: typeof h) => row && { version: row.version, on: row.on, runs: row.runs, ...(row.options === true && { options: true as const }) };
    return { id, is, here: said(h), there: said(t), faulty, values, why };
  }) };
}

function skills(here: Look, there: Look): Beside['skills'] {
  const read = both(here.skills, there.skills);
  return { read, rows: pairs(here.skills.rows, there.skills.rows, read, (row) => row.id).map(({ id, here: h, there: t }) => {
    const programs = ((h ?? t)!.files ?? []).filter((file) => file.program).length;
    const none = { id, about: (t ?? h)!.about ?? null, files: [], alike: 0, programs, there: t?.files != null };
    const why = h !== null && h.files === null ? { side: 'here' as const, of: h.why ?? 'unread' } : t !== null && t.files === null ? { side: 'there' as const, of: t.why ?? 'unread' } : null;
    if (why !== null) return { ...none, is: 'unknown' as const, why }; // also where the other side has none: what this one is wasn't seen
    if (h === null || t === null) return { ...none, is: alone(h), files: (h ?? t)!.files!.map(({ path }) => ({ path, is: alone(h) as 'absent' | 'extra', key: isKeyFile(path), newer: null })), why };
    let alike = 0;
    const files = pairs(h.files!, t.files!, { here: true, there: true }, (file) => file.path).flatMap(({ id: path, here: a, there: b }) => {
      if (a?.mark === b?.mark) { alike += 1; return []; }
      return [{ path, is: a === null ? ('extra' as const) : b === null ? ('absent' as const) : ('different' as const), key: isKeyFile(path), newer: a !== null && b !== null ? newer(a, b) : null }];
    });
    return { ...none, is: files.some((file) => !file.key && file.is !== 'extra') ? ('different' as const) : ('same' as const), files, alike, why };
  }) };
}

function instructions(here: Look, there: Look): Beside['instructions'] {
  const read = both(here.instructions, there.instructions);
  return { read, rows: pairs(here.instructions.rows, there.instructions.rows, read, (row) => row.id).map(({ id, here: h, there: t }) => {
    const why = h !== null && h.file === null ? { side: 'here' as const, of: h.why ?? 'unread' } : t !== null && t.file === null ? { side: 'there' as const, of: t.why ?? 'unread' } : null;
    const row = { id, kind: (h ?? t)!.is, newer: null, there: t?.file ? { size: t.file.size, at: t.file.at } : null, why };
    if (why !== null) return { ...row, is: 'unknown' as const };
    if (h === null || t === null) return { ...row, is: alone(h) };
    return h.file!.mark === t.file!.mark ? { ...row, is: 'same' as const } : { ...row, is: 'different' as const, newer: newer(h.file!, t.file!) };
  }) };
}

/** `there` runs, or `here` would, a program that isn't there. One that this Mac lacks as well is no difference. */
type Started = { program: string | null; byPath?: true | undefined; found: boolean | null };
const lacking = (here: Started | null, there: Started | null, has: Look['has']): boolean =>
  there === null ? here!.program !== null && here!.byPath !== true && has[here!.program] === false : there.found === false && !(here?.found === false && here.program === there.program);

type ConnectorRow = Look['connectors']['rows'][number];
function connectors(of: 'claude' | 'maws', here: readonly ConnectorRow[], there: readonly ConnectorRow[], read: Read, has: Look['has']): Beside['connectors']['rows'] {
  return pairs(here, there, read, (row) => row.id).map(({ id, here: h, there: t }) => {
    const reaches = (row: typeof h) => row && { transport: row.transport, host: row.host, program: row.program };
    const lacks = lacking(h, t, has);
    const address = h !== null && t !== null && h.mark !== t.mark;
    const names = h === null || t === null ? [] : [...apart(h.headers, t.headers), ...apart(h.variables, t.variables)];
    const sets = [...(t ?? h)!.headers, ...(t ?? h)!.variables].map(({ name }) => name);
    return { id, is: h === null || t === null ? alone(h) : address || lacks || names.length > 0 ? 'different' : 'same', of, here: reaches(h), there: reaches(t), lacks, address, names, sets, ...((h?.private || t?.private) && { private: true as const }) };
  });
}

export function runPairs(here: Look, there: Look, read = both(here.settings, there.settings)) {
  type Run = Look['settings']['runs'][number];
  const once = (rows: readonly Run[]) => [...new Map(rows.map((row) => [`${row.key} ${row.mark}`, row])).values()];
  const others = once(there.settings.runs);
  const take = (which: (row: Run) => boolean): Run | null => { const at = others.findIndex(which); return at < 0 ? null : others.splice(at, 1)[0]!; };
  const mine = once(here.settings.runs);
  const exact = new Map(mine.map((row) => [row, take((each) => each.key === row.key && each.mark === row.mark)]));
  const replacement = (row: Run) => {
    if (row.on === null) return take((each) => each.key === row.key && each.on === null);
    // More than one handler can call the same script. Don't choose between them by order.
    if (!row.hook || mine.filter((each) => !exact.get(each) && each.hook === row.hook).length !== 1 ||
      others.filter((each) => each.hook === row.hook).length !== 1) return null;
    return take((each) => each.hook === row.hook);
  };
  const rows = [
    ...mine.map((row): [Run, Run | null] => [row, exact.get(row) ?? replacement(row)]),
    ...others.map((row): [null, Run] => [null, row]),
  ].filter(([h, t]) => (h === null ? read.here : t !== null || read.there));
  return rows;
}
function runs(here: Look, there: Look, read: Read): Beside['settings']['runs'] {
  return runPairs(here, there, read).map(([h, t], at) => {
    const { key, on } = (h ?? t)!;
    const starts = (row: typeof h) => row && { program: row.program, script: row.script };
    const lacks = lacking(h, t, there.has);
    const unread = h?.why !== undefined || t?.why !== undefined || there.scripts?.some((probe) => probe.path === h?.script && probe.unread);
    const file = unread ? ('unknown' as const)
      : h === null || t === null || h.script === null || t.script !== h.script ? null
        : h.file === null ? null // it isn't here either, or no more than there
          : t.file === null ? ('absent' as const) : t.file.mark !== h.file.mark ? ('different' as const) : null;
    const is: State = file === 'unknown' ? 'unknown' : h === null || t === null ? alone(h) : h.mark !== t.mark || lacks || file !== null ? 'different' : 'same';
    return { id: `${key} ${at}`, on, is, here: starts(h), there: starts(t), lacks, file };
  });
}

function settings(here: Look, there: Look): Beside['settings'] {
  const read = both(here.settings, there.settings);
  type Row = Look['settings']['values'][number];
  const beside = (h: readonly Row[], t: readonly Row[]) => pairs(h, t, read, (row) => row.key).map(({ id, here: a, there: b }) => (
    { id, ...(b?.inSettings && { inSettings: true as const }), is: a === null || b === null ? alone(a) : a.mark === b.mark ? ('same' as const) : ('different' as const), here: a?.value ?? null, there: b?.value ?? null }));
  const entries = pairs(here.settings.entries, there.settings.entries, read, (row) => `${row.key} ${row.mark}`);
  const lines = new Map<string, Beside['settings']['entries'][number]>();
  for (const { here: h, there: t } of entries) {
    const is = h === null || t === null ? alone(h) : 'same';
    const { key, entry } = (h ?? t)!;
    const line = lines.get(`${key} ${is}`) ?? { id: key, is, entries: [] };
    line.entries.push(entry);
    lines.set(`${key} ${is}`, line);
  }
  const order = (line: { id: string; is: State; entries: (string | null)[] }) => ({ ...line, entries: line.entries.sort((a, b) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b))) });
  return { read, values: beside(here.settings.values, there.settings.values), entries: [...lines.values()].map(order).sort((a, b) => a.id.localeCompare(b.id) || STATES.indexOf(a.is) - STATES.indexOf(b.is)), runs: runs(here, there, read), variables: beside(here.settings.variables, there.settings.variables) };
}

/** The programs this Mac's setup starts by their names, for the other machine to say which of them it has. */
export function programsOf({ look, maws }: Customized, max: number): string[] {
  const named = [...look.connectors.rows, ...maws.connectors, ...look.settings.runs].flatMap(({ program, byPath }) => (program === null || byPath === true ? [] : [program]));
  return [...new Set(named)].sort().slice(0, max);
}

export function beside(here: Customized, there: Customized): Beside {
  const { look: h } = here;
  const { look: t } = there;
  const plugin = plugins(h, t);
  const of = (is: State) => new Set(plugin.rows.filter((row) => row.is === is).map((row) => row.id.slice(row.id.lastIndexOf('@') + 1)));
  const [absent, extra] = [of('absent'), of('extra')];
  const markets = both(h.marketplaces, t.marketplaces);
  const servers = both(h.connectors, t.connectors);
  const mawsRead = both(here.maws, there.maws);
  const others = new Map(there.maws.rows.map((row) => [row.key, row]));
  const parts = {
    plugins: plugin,
    marketplaces: { read: markets, rows: pairs(h.marketplaces.rows, t.marketplaces.rows, markets, (row) => row.name).map(({ id, here: a, there: b }) => {
      const is = a === null || b === null ? alone(a) : a.mark === b.mark ? ('same' as const) : ('different' as const);
      return { id, is, from: (a ?? b)!.from, local: (a ?? b)!.local, withPlugin: (is === 'absent' && absent.has(id)) || (is === 'extra' && extra.has(id)) };
    }) },
    skills: skills(h, t), instructions: instructions(h, t),
    connectors: { read: servers, rows: [...connectors('claude', h.connectors.rows, t.connectors.rows, servers, t.has), ...connectors('maws', here.maws.connectors, there.maws.connectors, mawsRead, t.has)] },
    settings: settings(h, t),
    // a setting only one of two builds has says nothing of either machine
    maws: { read: mawsRead, rows: here.maws.rows.flatMap((row) => { const other = others.get(row.key); return other === undefined ? [] : [{ id: row.key, is: !row.compared ? ('beside' as const) : row.mark === other.mark ? ('same' as const) : ('different' as const), here: row.value, there: other.value }]; }) },
  };
  const { values, entries, runs: started, variables } = parts.settings;
  const all: { is: string; withPlugin?: boolean }[] = [...parts.plugins.rows, ...parts.marketplaces.rows, ...parts.skills.rows, ...parts.instructions.rows, ...parts.connectors.rows, ...values, ...entries, ...started, ...variables, ...parts.maws.rows];
  return { differs: all.filter(({ is, withPlugin }) => is === 'different' || (is === 'absent' && withPlugin !== true)).length, extra: all.filter(({ is, withPlugin }) => is === 'extra' && withPlugin !== true).length, folder: t.folder, ...parts };
}
