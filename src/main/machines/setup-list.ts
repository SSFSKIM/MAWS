// What of a comparison can go to the other machine, as a list to look over (RW10 G11, P2; docs/doperpowers/specs/2026-12-30-
// rw10-g11-machine-setup-design.md, "Make it like this Mac"). Each line has the item that would be sent for it, made from the
// two statements that were shown and nothing read since: what goes is what was looked over.
import { marketplaceWord, marksOfSource, pluginWord, SourceSchema, type Item } from '@shared/customized/act';
import type { Beside } from '@shared/customized/beside';
import type { Look } from '@shared/customized/contract';
import type { Listed, Thing } from '@shared/customized/list';
import { marksUnder } from '@shared/customized/marks';
import { plainAddress, plainText } from '@shared/customized/plain';
import type { Marketplace } from '@shared/ipc/schema/marketplaces';

/** What was shown, and this Mac's own marketplaces with their sources, which the window never has. */
export interface Shown { key: string; beside: Beside; here: Look; there: Look; markets: readonly Marketplace[] }
export interface Planned { listed: Listed; item: Item | null }

const marketOf = (id: string): string => id.slice(id.lastIndexOf('@') + 1);

/** The later of two versions, by their numbers; null: they have none, or none that differ. */
export function laterOf(here: string | null, there: string | null): 'here' | 'there' | null {
  const [a, b] = [here, there].map((version) => /^v?(\d+(?:\.\d+)*)$/.exec(version ?? '')?.[1]?.split('.').map(Number));
  if (a === undefined || b === undefined) return null;
  for (let at = 0; at < Math.max(a.length, b.length); at += 1) if ((a[at] ?? 0) !== (b[at] ?? 0)) return (a[at] ?? 0) > (b[at] ?? 0) ? 'here' : 'there';
  return null;
}

export function planOf({ key, beside, here, there, markets }: Shown, of?: Thing, agreed?: { sha256: string; text: string }): Planned[] {
  const mark = marksUnder(key);
  const planned: Planned[] = [];
  const line = (thing: Thing, item: Item | null, given: Partial<Listed>): void => {
    planned.push({ item, listed: { ...thing, at: planned.length, group: 'asked', ticked: item !== null, from: null, runs: null, needs: [], versions: null, on: false, command: agreed?.text ?? null, no: null, ...given } });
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

  for (const row of beside.plugins.rows) {
    const { id } = row;
    if (of !== undefined && of.id !== id) continue;
    const was = pluginWord(mark, there.plugins.rows.find((each) => each.id === id));
    const later = laterOf(row.here?.version ?? null, row.there?.version ?? null);
    if (of !== undefined ? of.do === 'plugin-add' && was === 'absent' : row.is === 'absent') {
      const market = there.marketplaces.rows.find((each) => each.name === marketOf(id));
      const mine = here.marketplaces.rows.find((each) => each.name === marketOf(id));
      const at = market === undefined ? source(marketOf(id)) : market.mark !== mine?.mark ? { no: 'other-marketplace' as const } : { market: marketplaceWord(mark, market) };
      line({ do: 'plugin-add', id }, 'no' in at ? null : { do: 'plugin-add', id, was: 'absent', ...at, ...accept }, { group: of === undefined ? 'added' : 'asked', runs: row.here?.runs ?? null, needs: needsOf(id), on: true, ...('no' in at ? { no: at.no } : 'from' in at && { from: said(at.from) }) });
      continue;
    }
    if (was === 'absent') continue;
    const { runs, version } = row.there!;
    if (of !== undefined) {
      if (of.do === 'plugin-update') line(of, { do: 'plugin-update', id, was, ...accept }, { runs, needs: needsOf(id), versions: { here: row.here?.version ?? null, there: version } });
      else if (of.do === 'plugin-on' || of.do === 'plugin-off' || of.do === 'plugin-remove') line(of, { do: of.do, id, was }, { runs: of.do === 'plugin-on' ? runs : null, on: of.do === 'plugin-on' });
      continue;
    }
    if (row.is !== 'different' || row.here === null) continue;
    const on = row.here.on && !row.there!.on;
    const other = row.here.version !== null && version !== null && row.here.version !== version;
    if (other && later !== 'there') line({ do: 'plugin-update', id }, { do: 'plugin-update', id, was, ...(on && { on: true as const }) }, { group: later === 'here' ? 'raised' : 'otherwise', ticked: later === 'here', runs: row.here.runs, needs: needsOf(id), versions: { here: row.here.version, there: version }, on });
    else if (on) line({ do: 'plugin-on', id }, { do: 'plugin-on', id, was }, { group: 'raised', runs, on });
    else if (!row.here.on && row.there!.on) line({ do: 'plugin-off', id }, { do: 'plugin-off', id, was }, { group: 'otherwise', ticked: false });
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
  // what is new there first, and what can't go last in its group
  const order = { added: 0, raised: 1, otherwise: 2, asked: 0 } as const;
  return planned.sort((a, b) => order[a.listed.group] - order[b.listed.group] || Number(a.item === null) - Number(b.item === null)).map((each, at) => ({ ...each, listed: { ...each.listed, at } }));
}
