// What of a comparison can go to the other machine, as a list to look over (RW10 G11, P2; docs/doperpowers/specs/2026-12-30-
// rw10-g11-machine-setup-design.md, "Make it like this Mac"). Each line has the item that would be sent for it, made from the
// two statements that were shown and nothing read since: what goes is what was looked over.
import { marketplaceMark, marketplaceWord, marksOfSource, pluginWord, SourceSchema, ValuesSchema, type Item, type Values } from '@shared/customized/act';
import type { Beside } from '@shared/customized/beside';
import type { Look, LookFile } from '@shared/customized/contract';
import type { Listed, Option, Thing } from '@shared/customized/list';
import { marksUnder } from '@shared/customized/marks';
import { namesAKey, plainAddress, plainText } from '@shared/customized/plain';
import type { CatalogItem } from '@shared/ipc/schema/catalog';
import type { ConnectorLine } from './setup-connectors';
import type { PluginOption } from '@shared/ipc/schema/customization';
import type { Marketplace } from '@shared/ipc/schema/marketplaces';
import { planFiles, type Sends } from './setup-list-files';

/** What was shown, and this Mac's own marketplaces with their sources, which the window never has. */
export interface Shown { key: string; beside: Beside; here: Look; there: Look; markets: readonly Marketplace[]; /** This Mac's home folder: Claude's can be elsewhere. */ home: string; settings?: readonly Planned[]; /** Those of this Mac's plugins, by id. */ options?: Readonly<Record<string, readonly PluginOption[]>>; /** What of the connectors can go (./setup-connectors.ts). */ connectors?: readonly ConnectorLine[]; /** That machine takes skills and instructions (P4); with what this Mac's too large ones come to. */ files?: Readonly<Record<string, { files: number; bytes: number }>> | null; /** P6: the one thing asked for, as Discover here lists it. */ catalog?: CatalogItem }
/** `own`: this Mac's values that go only if each is ticked. `make`: the item of a connector, by what was ticked and typed; `item` is what it is with nothing of that. */
export interface Planned { listed: Listed; item: Item | null; own: Values; make?: ConnectorLine['make']; /** Of a skill or an instruction. */ files?: Sends; script?: LookFile }

const marketOf = (id: string): string => id.slice(id.lastIndexOf('@') + 1);

/** The later of two versions, by their numbers; null: they have none, or none that differ. */
export function laterOf(here: string | null, there: string | null): 'here' | 'there' | null {
  const [a, b] = [here, there].map((version) => /^v?(\d+(?:\.\d+)*)$/.exec(version ?? '')?.[1]?.split('.').map(Number));
  if (a === undefined || b === undefined) return null;
  for (let at = 0; at < Math.max(a.length, b.length); at += 1) if ((a[at] ?? 0) !== (b[at] ?? 0)) return (a[at] ?? 0) > (b[at] ?? 0) ? 'here' : 'there';
  return null;
}

/** Whether a value is plainly no secret, and means the same on another machine. */
const plain = (value: string, home: string): boolean => plainText(value) !== null && !value.includes(home) && (!/^[a-z][a-z0-9+.-]*:/i.test(value.trim()) || plainAddress(value.trim()));

/** Where another machine can have a marketplace that Discover lists, or why it can't. */
function listedAt(from: string): { from: string } | { no: NonNullable<Listed['no']> } {
  if (/^[/~.]/.test(from)) return { no: 'folder' };
  if (/^https?:/.test(from) && !plainAddress(from)) return { no: 'sign-in' };
  return SourceSchema.safeParse(from).success ? { from } : { no: 'source' };
}
/** What of a plugin that isn't here runs by itself, by who lists it; null: nobody says. */
function runsOf({ components, runsOnYourComputer }: CatalogItem): string[] | null {
  if (components === null || runsOnYourComputer === 'unknown' || components.mcpServers.some(({ transport }) => transport === 'unknown')) return null;
  return [...(components.hooks ? ['hooks'] : []), ...(components.mcpServers.some(({ transport }) => transport === 'stdio') ? ['servers'] : []), ...(components.cli ? ['a command-line tool'] : [])];
}

export function planOf({ key, beside, here, there, markets, home, options, connectors = [], settings = [], files: amounts, catalog }: Shown, of?: Thing, agreed?: { sha256: string; text: string }): Planned[] {
  const mark = marksUnder(key);
  const planned: Planned[] = [];
  const line = (thing: Thing, item: Item | null, given: Partial<Listed>, own: Values = {}): void => {
    planned.push({ item, own, listed: { ...thing, at: planned.length, group: 'asked', ticked: item !== null, from: null, runs: null, needs: [], options: [], starts: null, lacks: null, versions: null, on: false, command: agreed?.text ?? null, no: null, ...given } });
  };
  const accept = agreed === undefined ? {} : { accept: agreed.sha256 };
  /** Where a marketplace of this Mac can be had from there, or why it can't. */
  const source = (name: string): { from: string } | { no: NonNullable<Listed['no']> } => {
    const own = markets.find((each) => each.name === name);
    const shown = here.marketplaces.rows.find((each) => each.name === name);
    if (own === undefined || shown === undefined || own.locator === null) return { no: 'source' };
    if (shown.local) return { no: 'folder' };
    const from = own.ref == null ? own.locator : `${own.locator}#${own.ref}`;
    if (!marksOfSource(mark, name, from).includes(shown.mark)) return { no: 'source' }; // it was changed here since, or is of a kind that isn't named by one word
    if (!SourceSchema.safeParse(from).success || (/^https?:/.test(own.locator) && !plainAddress(own.locator)) || (own.ref != null && plainText(own.ref) === null)) return { no: 'sign-in' };
    return { from };
  };
  const said = (from: string): string => from.replace(/^https:\/\//, '').replace(/^([\w.-]+\/[\w.-]+)(?=#|$)/, (whole) => (/^[\w-]+\.[\w.-]+\//.test(whole) ? whole : `github.com/${whole}`)).replace(/\.git(?=#|$)/, '');

  const needsOf = (id: string): string[] => (here.plugins.rows.find((each) => each.id === id)?.needs ?? []).filter((need) => !there.plugins.rows.some((each) => each.id === need));

  /** The options that go beside a line, what goes with it, and what only if it is ticked. `of` null: all of them. */
  const optionsOf = (id: string, of: ReadonlySet<string> | null, toType: boolean): { options: Option[]; values?: Values; own: Values } => {
    const [copied, own]: [Values, Values] = [{}, {}];
    const said = (options?.[id] ?? []).flatMap(({ name, title, secret, several, required, set, value }): Option[] => {
      const as = (is: Option['is'], shown: string | null = null): Option[] => [{ name, title, is, value: shown, required }];
      if (secret) return toType && (set || required) ? as('typed') : [];
      if (!set) return toType && required ? as(several ? 'there' : 'typed') : [];
      if (of !== null && !of.has(name)) return [];
      if (several || value === null || !ValuesSchema.safeParse({ [name]: value }).success) return as('there');
      const goes = plain(value, home) && !namesAKey(`${name} ${title}`);
      (goes ? copied : own)[name] = value;
      return goes ? as('copied', value) : as('chosen');
    });
    return { options: said, own, ...(Object.keys(copied).length > 0 && { values: copied }) };
  };
  /** This Mac's marketplace of a plugin is still the one that was shown: its options, read now, are of the plugin that is meant. */
  const still = (id: string): boolean => {
    const own = markets.find((each) => each.name === marketOf(id));
    const shown = here.marketplaces.rows.find((each) => each.name === marketOf(id))?.mark;
    return own !== undefined && [own.locator, own.locator?.replace(new RegExp(`^${home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=/|$)`), '~') ?? null].some((locator) => marketplaceMark(mark, own.name, own.source, locator, own.ref ?? null) === shown);
  };
  const moved = (id: string): boolean => (options?.[id]?.length ?? 0) > 0 && !still(id);
  /** Those that are set here and aren't there. */
  const lacking = (id: string): Set<string> => {
    const theirs = there.plugins.rows.find((each) => each.id === id)?.set;
    return new Set(theirs == null ? [] : here.plugins.rows.find((each) => each.id === id)?.set?.map(({ name }) => name).filter((name) => !theirs.some((each) => each.name === name)));
  };

  // A Discover press is for the item that is still listed, even if this Mac also has it installed.
  if (of?.do === 'plugin-add' && catalog !== undefined) {
    const route = catalog.install;
    if (catalog.kind !== 'plugin' || catalog.scanBlocked !== null || route.kind !== 'plugin' || of.id !== `${route.pluginName}@${route.marketplaceName}`) return [];
    if (!there.plugins.read || there.plugins.rows.some(({ id }) => id === of.id)) return [];
    const { marketplaceName: name, marketplaceSource } = route;
    const theirs = there.marketplaces.rows.find((each) => each.name === name);
    // Discover lists a locator without its branch. Only where there is no marketplace here is that the whole source.
    const own = markets.find((each) => each.name === name);
    const mine = here.marketplaces.rows.find((each) => each.name === name);
    const installed = here.plugins.rows.find(({ id }) => id === of.id);
    const absent = installed === undefined && !route.present && here.marketplaces.read && mine === undefined && own === undefined;
    const from = absent ? listedAt(marketplaceSource) : own?.locator === marketplaceSource && still(of.id) ? source(name) : { no: 'source' as const };
    const same = theirs !== undefined && (mine !== undefined ? mine.mark === theirs.mark : 'from' in from && marksOfSource(mark, name, from.from).includes(theirs.mark));
    const at = 'no' in from || theirs === undefined ? from : same ? { market: marketplaceWord(mark, theirs) } : { no: 'other-marketplace' as const };
    const { options: beside, own: values, ...set } = installed === undefined || 'no' in at ? { options: [], own: {} } : optionsOf(of.id, null, true);
    line(of, 'no' in at ? null : { do: 'plugin-add', id: of.id, was: 'absent', ...at, ...accept, ...set }, { options: beside, runs: installed === undefined ? runsOf(catalog) : (installed.runs ?? null), needs: needsOf(of.id), on: true, ...('no' in at ? { no: at.no } : 'from' in at && { from: said(at.from) }) }, values);
    return planned;
  }

  for (const row of beside.plugins.rows) {
    const { id } = row;
    if (of !== undefined && of.id !== id) continue;
    const theirs = there.marketplaces.rows.find((each) => each.name === marketOf(id));
    const mine = here.marketplaces.rows.find((each) => each.name === marketOf(id));
    const was = pluginWord(mark, there.plugins.rows.find((each) => each.id === id), theirs);
    // what this Mac has says nothing of a plugin of that name from another marketplace
    const other = mine === undefined || theirs === undefined || moved(id) ? 'source' as const : mine.mark !== theirs.mark ? 'other-marketplace' as const : null;
    const later = laterOf(row.here?.version ?? null, row.there?.version ?? null);
    if (of !== undefined ? of.do === 'plugin-add' && was === 'absent' : row.is === 'absent') {
      const at = moved(id) ? { no: 'source' as const } : theirs === undefined ? source(marketOf(id)) : other !== null ? { no: 'other-marketplace' as const } : { market: marketplaceWord(mark, theirs) };
      const { options: beside, own, ...set } = 'no' in at ? { options: [], own: {} } : optionsOf(id, null, true);
      line({ do: 'plugin-add', id }, 'no' in at ? null : { do: 'plugin-add', id, was: 'absent', ...at, ...accept, ...set }, { options: beside, group: of === undefined ? 'added' : 'asked', runs: row.here?.runs ?? null, needs: needsOf(id), on: true, ...('no' in at ? { no: at.no } : 'from' in at && { from: said(at.from) }) }, own);
      continue;
    }
    if (was === 'absent') continue;
    const { version } = row.there!;
    const runs = row.there!.runs ?? (row.here?.version === version ? row.here.runs : null);
    if (of !== undefined) {
      if (of.do === 'plugin-update') line(of, { do: 'plugin-update', id, was, ...accept }, { runs, needs: needsOf(id), versions: { here: row.here?.version ?? null, there: version } });
      else if (of.do === 'plugin-set') {
        if (other !== null) { line(of, null, { no: other }); continue; }
        const { options: beside, own, values = {} } = optionsOf(id, new Set(row.values), true);
        if (beside.length > 0) line(of, { do: 'plugin-set', id, was, values }, { options: beside }, own);
      } else if (of.do === 'plugin-on' || of.do === 'plugin-off' || of.do === 'plugin-remove') line(of, { do: of.do, id, was }, { runs: of.do === 'plugin-on' ? runs : null, on: of.do === 'plugin-on' });
      continue;
    }
    if (row.is !== 'different' || row.here === null) continue;
    const on = row.here.on && !row.there!.on;
    const differs = row.here.version !== null && version !== null && row.here.version !== version;
    const values = new Set(row.values);
    const less = lacking(id);
    if (other !== null) {
      const act = differs && later !== 'there' ? 'plugin-update' : on ? 'plugin-on' : !row.here.on && row.there!.on ? 'plugin-off' : !differs && values.size > 0 && row.here.options === true ? 'plugin-set' : null;
      if (act !== null) line({ do: act, id }, null, { group: 'otherwise', no: other, versions: act === 'plugin-update' ? { here: row.here.version, there: version } : null });
      continue;
    }
    const { options: beside, own, ...set } = optionsOf(id, less, false);
    if (differs && later !== 'there') {
      line({ do: 'plugin-update', id }, { do: 'plugin-update', id, was, ...(on && { on: true as const }), ...set }, { options: beside, group: later === 'here' ? 'raised' : 'otherwise', ticked: later === 'here', runs: row.here.runs, needs: needsOf(id), versions: { here: row.here.version, there: version }, on }, own);
    } else if (on) line({ do: 'plugin-on', id }, { do: 'plugin-on', id, was, ...set }, { options: beside, group: 'raised', runs, on }, own);
    else if (!row.here.on && row.there!.on) line({ do: 'plugin-off', id }, { do: 'plugin-off', id, was }, { group: 'otherwise', ticked: false });
    else if (values.size > 0 && row.here.options === true) {
      const { options: beside, own, values: set = {} } = optionsOf(id, values, false);
      const raised = [...values].every((name) => less.has(name));
      if (beside.length > 0) line({ do: 'plugin-set', id }, { do: 'plugin-set', id, was, values: set }, { group: raised ? 'raised' : 'otherwise', ticked: raised && Object.keys(set).length > 0, options: beside }, own);
    }
  }
  for (const { id, is, withPlugin } of beside.marketplaces.rows) {
    if (of !== undefined ? of.id !== id : is !== 'absent' || withPlugin) continue;
    const market = there.marketplaces.rows.find((each) => each.name === id);
    if (of === undefined || of.do === 'marketplace-add') {
      if (market !== undefined) continue;
      const at = source(id);
      line({ do: 'marketplace-add', id }, 'no' in at ? null : { do: 'marketplace-add', id, was: 'absent', from: at.from }, { group: of === undefined ? 'added' : 'asked', ...('no' in at ? { no: at.no } : { from: said(at.from) }) });
    } else if (market !== undefined && (of.do === 'marketplace-update' || of.do === 'marketplace-remove')) line(of, { do: of.do, id, was: marketplaceWord(mark, market) }, {});
  }
  if (amounts != null) for (const { thing, item, given, files } of planFiles({ mark, beside, here, there, amounts }, of)) {
    line(thing, item, given);
    planned.at(-1)!.files = files;
  }
  for (const { thing, given, own, make } of connectors) planned.push({ item: make({}), own, make, listed: { ...thing, at: planned.length, group: 'asked', from: null, runs: null, needs: [], options: [], starts: null, lacks: null, versions: null, on: false, command: null, no: null, ...given, ticked: given.no == null && given.ticked !== false } });
  planned.push(...settings);
  // what is new there first, and what can't go last in its group
  const order = { added: 0, raised: 1, otherwise: 2, asked: 0 } as const;
  return planned.sort((a, b) => order[a.listed.group] - order[b.listed.group] || Number(a.listed.no !== null) - Number(b.listed.no !== null)).map((each, at) => ({ ...each, listed: { ...each.listed, at } }));
}
