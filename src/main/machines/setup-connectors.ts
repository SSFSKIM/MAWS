// The connectors among what can go to another machine (RW10 G11, P3; ./setup-list.ts makes the list and has the plugins').
// A line is made from the two statements that were shown and from this Mac's own entries, read under the same key: one that
// isn't as it was shown any more is none to send, and the page is looked at anew.
//
// Any header or variable, and an address or a command that isn't plain, can be a key. Such a one is named beside its line,
// and goes only if it is ticked by itself, or as it was typed for the machine.
import type { Item } from '@shared/customized/act';
import { connectorWord, sameName, sameServer } from '@shared/customized/act-connectors';
import type { Beside } from '@shared/customized/beside';
import type { Look } from '@shared/customized/contract';
import type { Listed, OnTarget, Option, Thing } from '@shared/customized/list';
import { marksUnder } from '@shared/customized/marks';
import { plainAddress, plainCommand } from '@shared/customized/plain';
import type { CatalogItem } from '@shared/ipc/schema/catalog';
import { isMcpName, type McpEntry, type McpPair } from '@shared/plugins/cli';
import { takesAddress } from '@shared/plugins/connector-url';

/** This Mac's own: `word` as the statement has it; `entry` null: it has something in it that can't be given to another. */
export interface OwnConnector { id: string; word: string; entry: McpEntry | null }
export interface ShownConnectors { key: string; beside: Beside; here: Look; there: Look; own: readonly OwnConnector[]; home: string }
/** `make`: what is sent with what was ticked or typed, by the options' names; null: something is missing that it can't do without. */
export interface ConnectorLine { thing: Thing; given: Partial<Listed>; own: Record<string, string>; make(values: Readonly<Record<string, string>>, typed?: ReadonlySet<string> /* those of them that were typed for the machine */): Item | null }

const ADDRESS = 'address';
const COMMAND = 'command';
const nameOf = (field: 'header' | 'variable', name: string): string => `${field} ${name}`;
/** The ids of which this Mac's own entries are asked, for the whole list or one press. */
export const connectorsToRead = ({ connectors }: Beside, of?: Thing): string[] => connectors.rows.filter(({ of: whose, here, is, id }) => whose === 'claude' && here !== null && (of === undefined ? is === 'absent' || is === 'different' : of.id === id && ['connector-add', 'connector-put', 'connector-set'].includes(of.do))).map(({ id }) => id);

/** P6: one of Discover's, at the address it is listed with or at one the person gives by its rule, with nothing else set. Null: it isn't that one, or the machine has one of that name. */
export function listedConnector({ install: route, scanBlocked }: CatalogItem, of: Thing, there: Look, reviewed?: OnTarget['connector']): ConnectorLine | null {
  if (route.kind !== 'connector' || scanBlocked !== null || of.do !== 'connector-add' || !isMcpName(of.id) || !there.connectors.read || there.connectors.rows.some(({ id }) => id === of.id)) return null;
  const { urlOptions, urlPattern, transport } = route;
  const address = { among: urlOptions.map(({ url: at, label }) => ({ url: at, label })), like: urlOptions.length > 0 ? null : urlPattern };
  if (reviewed !== undefined && (transport !== reviewed.transport || (route.url === null ? !takesAddress(reviewed.url, address) : route.url !== reviewed.url))) return null;
  const url = reviewed?.url ?? route.url;
  return {
    thing: of, own: {},
    given: { group: 'asked', from: url?.replace(/^https:\/\//, '') ?? null, options: url !== null ? [] : [{ name: ADDRESS, title: 'Its address', is: 'typed', value: null, required: true, address }] },
    make: (given) => {
      const at = url ?? given[ADDRESS];
      return at === undefined || (url === null && !takesAddress(at, address)) ? null : { do: 'connector-add', id: of.id, was: 'absent', entry: { type: transport, url: at, headers: [] } };
    },
  };
}

/** Null: this Mac's own changed since it was shown, or the one thing asked for is another one now. */
export function connectorLines({ key, beside, here, there, own, home }: ShownConnectors, of?: Thing): ConnectorLine[] | null {
  if (of !== undefined && !of.do.startsWith('connector-')) return []; // a marketplace can be called the same
  const mark = marksUnder(key);
  const lines: ConnectorLine[] = [];
  for (const row of beside.connectors.rows) {
    const { id } = row;
    if (row.of !== 'claude' || (of !== undefined && of.id !== id)) continue;
    const [mine, theirs] = [here, there].map(({ connectors }) => connectors.rows.find((each) => each.id === id));
    const was = connectorWord(mark, theirs);
    if (of?.do === 'connector-remove' || of?.do === 'connector-signin') {
      const { do: act } = of;
      if (theirs !== undefined) lines.push({ thing: of, given: { from: theirs.host, no: isMcpName(id) ? null : 'form' }, own: {}, make: () => ({ do: act, id, was }) });
      continue;
    }
    if (mine === undefined || (of === undefined && row.is !== 'absent' && row.is !== 'different')) continue;
    const act = theirs === undefined ? 'connector-add' as const : row.address && of?.do !== 'connector-set' ? 'connector-put' as const : 'connector-set' as const;
    if (act === 'connector-set' && row.names.length === 0) continue; // it is only that its program isn't there
    if (of !== undefined && of.do !== act) return null;
    const group = of !== undefined ? 'asked' : act === 'connector-add' ? 'added' : 'otherwise';
    const said = own.find((each) => each.id === id);
    if (said === undefined || said.word !== connectorWord(mark, mine)) return null;
    const { entry } = said;
    const thing: Thing = { do: act, id };
    if (entry === null || !isMcpName(id)) { lines.push({ thing, given: { group, no: 'form' }, own: {}, make: () => null }); continue; }

    const pairs: readonly McpPair[] = entry.type === 'stdio' ? entry.env : entry.headers;
    const field = entry.type === 'stdio' ? 'variable' : 'header';
    const others = (entry.type === 'stdio' ? theirs?.variables : theirs?.headers) ?? [];
    const marks = entry.type === 'stdio' ? mine.variables : mine.headers;
    /** What is set there may stay where the entry that goes leads to the same server. A program's line that is another one is another program. */
    const stays = (address: string): boolean => act === 'connector-put' && entry.type !== 'stdio' && theirs !== undefined && (theirs.transport === 'http' || theirs.transport === 'sse') && sameServer(address, { host: theirs.host });
    const same = entry.type !== 'stdio' && stays(entry.url);
    /** Its values alone are asked for, and it leads somewhere else there: nothing of this Mac's is meant for that. */
    const elsewhere = act === 'connector-set' && row.address && !(entry.type !== 'stdio' && theirs?.host != null && theirs.host === mine.host);
    const line = entry.type === 'stdio' ? [entry.command, ...entry.args] : null;
    const plain = entry.type === 'stdio' ? plainCommand(line!) : plainAddress(entry.url);
    const values: Record<string, string> = {};
    const options: Option[] = [];
    for (const { name, value } of pairs) {
      const other = others.find((each) => sameName(field, each.name, name));
      const alike = other !== undefined && other.mark === marks.find((each) => each.name === name)?.mark;
      if (alike && (act === 'connector-set' || (same && plain))) continue; // where another address can be typed, it may not stay
      if (!elsewhere) values[nameOf(field, name)] = value;
      options.push({ name: nameOf(field, name), title: name, is: elsewhere ? 'typed' : 'either', value: null, required: false, ...(same && other !== undefined && { kept: true as const }) });
    }
    /** What goes of them, and which of the variables were typed for the machine and not this Mac's. */
    const givenOf = (chosen: Readonly<Record<string, string>>, typed: ReadonlySet<string> = new Set()) => {
      const given = pairs.flatMap(({ name }) => (chosen[nameOf(field, name)] === undefined ? [] : [{ name, value: chosen[nameOf(field, name)]! }]));
      const literal = given.filter(({ name }) => entry.type === 'stdio' && typed.has(nameOf(field, name))).map(({ name }) => name);
      return { given, paths: entry.type === 'stdio' ? { home, ...(literal.length > 0 && { literal }) } : {} };
    };
    if (act === 'connector-set') {
      if (options.length === 0) continue; // what differs is set there alone
      lines.push({ thing, given: { group, ticked: group === 'asked', options, from: theirs!.host }, own: values, make: (chosen, typed) => {
        const { given, paths } = givenOf(chosen, typed);
        return given.length === 0 ? null : { do: 'connector-set', id, was, values: given, ...paths };
      } });
      continue;
    }
    if (!plain) {
      const [name, title, is] = entry.type === 'stdio' ? [COMMAND, 'Its command', 'chosen' as const] : [ADDRESS, 'Its address', 'either' as const];
      values[name] = entry.type === 'stdio' ? line!.join(' ') : entry.url;
      options.unshift({ name, title, is, value: null, required: true });
    }
    const lacks = entry.type === 'stdio' && mine.program !== null && mine.byPath !== true && there.has[mine.program] === false ? mine.program : null;
    lines.push({
      thing, own: values,
      given: { group, ticked: group === 'asked' || (act === 'connector-add' && plain && lacks === null), options, lacks, from: entry.type === 'stdio' ? null : plain ? entry.url.replace(/^https:\/\//, '') : mine.host, starts: line === null ? null : plain ? line.map((word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word}'`)).join(' ') : (mine.program ?? 'a program') },
      make: (chosen, typed) => {
        if (!plain && chosen[entry.type === 'stdio' ? COMMAND : ADDRESS] === undefined) return null;
        const { given, paths } = givenOf(chosen, typed);
        const goes: McpEntry = entry.type === 'stdio' ? { ...entry, env: given } : { ...entry, url: chosen[ADDRESS] ?? entry.url, headers: given };
        const sent = { id, entry: goes, ...paths };
        // by where it leads now that its address is known: also what is set there alone
        const stay = goes.type !== 'stdio' && stays(goes.url) ? others.filter(({ name }) => !given.some((each) => sameName(field, each.name, name))).map(({ name }) => name) : [];
        return act === 'connector-add' ? { do: act, was: 'absent', ...sent } : { do: act, was, ...sent, ...(stay.length > 0 && { keep: stay }) };
      },
    });
  }
  return lines;
}
