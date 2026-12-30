// The connectors among what can go to another machine (RW10 G11, P3; ./setup-list.ts makes the list and has the plugins').
// A line is made from the two statements that were shown and from this Mac's own entries, read under the same key: one that
// isn't as it was shown any more is none to send, and the page is looked at anew.
//
// Any header or variable, and an address or a command that isn't plain, can be a key. Such a one is named beside its line,
// and goes only if it is ticked by itself, or as it was typed for the machine.
import type { Item } from '@shared/customized/act';
import { connectorWord } from '@shared/customized/act-connectors';
import type { Beside } from '@shared/customized/beside';
import type { Look } from '@shared/customized/contract';
import type { Listed, Option, Thing } from '@shared/customized/list';
import { marksUnder } from '@shared/customized/marks';
import { plainAddress, plainText } from '@shared/customized/plain';
import { isMcpName, type McpEntry, type McpPair } from '@shared/plugins/cli';

/** This Mac's own: `word` as the statement has it; `entry` null: it has something in it that can't be given to another. */
export interface OwnConnector { id: string; word: string; entry: McpEntry | null }
export interface ShownConnectors { key: string; beside: Beside; here: Look; there: Look; own: readonly OwnConnector[]; home: string }
/** `make`: what is sent with what was ticked or typed, by the options' names; null: something is missing that it can't do without. */
export interface ConnectorLine { thing: Thing; given: Partial<Listed>; own: Record<string, string>; make(values: Readonly<Record<string, string>>): Item | null }

const ADDRESS = 'address';
const COMMAND = 'command';
const nameOf = (field: 'header' | 'variable', name: string): string => `${field} ${name}`;
/** The ids of which this Mac's own entries are asked, for the whole list or one press. */
export const connectorsToRead = ({ connectors }: Beside, of?: Thing): string[] => connectors.rows.filter(({ of: whose, here, is, id }) => whose === 'claude' && here !== null && (of === undefined ? is === 'absent' || is === 'different' : of.id === id && ['connector-add', 'connector-put', 'connector-set'].includes(of.do))).map(({ id }) => id);

/** Null: this Mac's own changed since it was shown. */
export function connectorLines({ key, beside, here, there, own, home }: ShownConnectors, of?: Thing): ConnectorLine[] | null {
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
    const act = theirs === undefined ? 'connector-add' as const : row.address ? 'connector-put' as const : 'connector-set' as const;
    if (act === 'connector-set' && row.names.length === 0) continue; // it is only that its program isn't there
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
    /** Where it leads is the same as before, so what is set there for it may stay. */
    const same = theirs !== undefined && theirs.transport === mine.transport && theirs.host === mine.host && theirs.program === mine.program;
    const values: Record<string, string> = {};
    const options: Option[] = [];
    const keep: string[] = [];
    for (const { name, value } of pairs) {
      const other = others.find((each) => each.name === name);
      const alike = other !== undefined && other.mark === marks.find((each) => each.name === name)?.mark;
      if (alike && act === 'connector-set') continue;
      const stays = other !== undefined && (alike || (same && act === 'connector-put'));
      if (stays) keep.push(name);
      if (alike) continue;
      values[nameOf(field, name)] = value;
      options.push({ name: nameOf(field, name), title: name, is: 'either', value: null, required: false, ...(stays && { kept: true as const }) });
    }
    if (act === 'connector-set') {
      if (options.length === 0) continue; // what differs is set there alone
      lines.push({ thing, given: { group, ticked: false, options }, own: values, make: (chosen) => {
        const given = pairs.flatMap(({ name }) => (chosen[nameOf(field, name)] === undefined ? [] : [{ name, value: chosen[nameOf(field, name)]! }]));
        return given.length === 0 ? null : { do: 'connector-set', id, was, values: given };
      } });
      continue;
    }
    const line = entry.type === 'stdio' ? [entry.command, ...entry.args] : null;
    const plain = entry.type === 'stdio' ? line!.every((word) => plainText(word) !== null && (!/^[a-z][a-z\d+.-]*:/i.test(word) || plainAddress(word))) : plainAddress(entry.url);
    if (!plain) {
      const [name, title, is] = entry.type === 'stdio' ? [COMMAND, 'Its command', 'chosen' as const] : [ADDRESS, 'Its address', 'either' as const];
      values[name] = entry.type === 'stdio' ? line!.join(' ') : entry.url;
      options.unshift({ name, title, is, value: null, required: true });
    }
    const lacks = entry.type === 'stdio' && mine.program !== null && mine.byPath !== true && there.has[mine.program] === false ? mine.program : null;
    lines.push({
      thing, own: values,
      given: { group, ticked: act === 'connector-add' && plain && lacks === null, options, lacks, from: entry.type === 'stdio' ? null : plain ? entry.url.replace(/^https:\/\//, '') : mine.host, starts: line === null ? null : plain ? line.map((word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word}'`)).join(' ') : (mine.program ?? 'a program') },
      make: (chosen) => {
        if (!plain && chosen[entry.type === 'stdio' ? COMMAND : ADDRESS] === undefined) return null;
        const given = pairs.flatMap(({ name }) => (chosen[nameOf(field, name)] === undefined ? [] : [{ name, value: chosen[nameOf(field, name)]! }]));
        const goes: McpEntry = entry.type === 'stdio' ? { ...entry, env: given } : { ...entry, url: chosen[ADDRESS] ?? entry.url, headers: given };
        const sent = { id, entry: goes, ...(entry.type === 'stdio' && { home }) };
        const stay = keep.filter((name) => !given.some((each) => each.name === name));
        return act === 'connector-add' ? { do: act, was: 'absent', ...sent } : { do: act, was, ...sent, ...(stay.length > 0 && { keep: stay }) };
      },
    });
  }
  return lines;
}
