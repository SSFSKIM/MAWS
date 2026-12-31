// What of this Mac's connectors is offered to another machine, and what is sent for a line: only what was ticked by itself
// or typed, and only what was shown.
import { expect, test } from 'vitest';
import { connectorWord, entryOf } from '@shared/customized/act-connectors';
import { ItemSchema } from '@shared/customized/act';
import { beside } from '@shared/customized/beside';
import { connectorRow } from '@shared/customized/connector';
import type { Look } from '@shared/customized/contract';
import type { Thing } from '@shared/customized/list';
import { marksUnder } from '@shared/customized/marks';
import { connectorLines, type OwnConnector } from './setup-connectors';

const KEY = 'ab'.repeat(32);
const mark = marksUnder(KEY);
const SECRET = ['sk-p', 'lanted-1234567890'].join(''); // in two, or the push scan takes it for a real one
type Servers = Record<string, Record<string, unknown>>;
const NONE = { read: true, rows: [] };
const look = (servers: Servers, has: Look['has'] = {}): Look => ({ folder: '/Users/ann/.claude', plugins: NONE, marketplaces: NONE, skills: NONE, instructions: NONE, settings: { read: true, values: [], entries: [], runs: [], variables: [] }, has,
  connectors: { read: true, rows: Object.entries(servers).map(([id, entry]) => connectorRow('connector', id, entry, mark)) } });
const maws = { read: true, rows: [], connectors: [] };
function lines(mine: Servers, theirs: Servers, of?: Thing, { has = {}, own }: { has?: Look['has']; own?: OwnConnector[] } = {}) {
  const [here, there] = [look(mine), look(theirs, has)];
  return connectorLines({ key: KEY, here, there, beside: beside({ look: here, maws }, { look: there, maws }), home: '/Users/ann', own: own ?? here.connectors.rows.map((row) => ({ id: row.id, word: connectorWord(mark, row), entry: entryOf(mine[row.id]!) })) }, of);
}
const http = (url: string, headers: Record<string, string> = {}) => ({ type: 'http', url, headers });

test('one that isn’t there goes with its address, and each header only if it is ticked or typed', () => {
  const [line] = lines({ linear: http('https://mcp.linear.app/mcp', { Authorization: SECRET, 'X-Team': 'a' }) }, {})!;
  expect(line).toMatchObject({ thing: { do: 'connector-add', id: 'linear' }, given: { group: 'added', ticked: true, from: 'mcp.linear.app/mcp', options: [{ name: 'header Authorization', is: 'either', value: null }, { name: 'header X-Team' }] } });
  expect(JSON.stringify([line!.thing, line!.given])).not.toContain(SECRET);
  const none = line!.make({});
  expect(none).toEqual({ do: 'connector-add', id: 'linear', was: 'absent', entry: { type: 'http', url: 'https://mcp.linear.app/mcp', headers: [] } });
  expect(line!.make({ 'header Authorization': 'typed' })).toMatchObject({ entry: { headers: [{ name: 'Authorization', value: 'typed' }] } });
  expect(ItemSchema.safeParse(none).success).toBe(true);
});

test('an address or a command that may hold a key is no part of a line by itself', () => {
  const [address, command] = lines({ a: http('https://mcp.example/mcp?key=1'), b: { command: 'npx', args: ['-y', 'x', '--token', SECRET] } }, {}, undefined, { has: { npx: true } })!;
  expect(address!.given).toMatchObject({ ticked: false, from: 'mcp.example', options: [{ name: 'address', is: 'either', required: true }] });
  expect(address!.make({})).toBeNull();
  expect(address!.make({ address: address!.own.address! })).toMatchObject({ entry: { url: 'https://mcp.example/mcp?key=1' } });
  expect(command!.given).toMatchObject({ ticked: false, starts: 'npx', options: [{ name: 'command', is: 'chosen', required: true }] });
  expect(command!.make({ command: '' })).toMatchObject({ home: '/Users/ann', entry: { args: ['-y', 'x', '--token', SECRET] } });
});

test('an address in an argument, and what follows an option for a key, are neither shown nor sent by themselves', () => {
  const [flag, after] = lines({ a: { command: 'serve', args: ['--url=https://x.example/mcp?k=PLANTED'] }, b: { command: 'serve', args: ['--key', 'PLANTED=='] } }, {}, undefined, { has: { serve: true } })!;
  for (const line of [flag!, after!]) {
    expect(line.given).toMatchObject({ ticked: false, starts: 'serve', options: [{ name: 'command', required: true }] });
    expect(JSON.stringify([line.thing, line.given])).not.toContain('PLANTED');
    expect(line.make({})).toBeNull();
  }
});

test('one whose program isn’t there isn’t ticked, and one of an unknown form can’t go', () => {
  const [db, odd] = lines({ db: { command: 'npx', args: ['-y', '@x/db'] }, odd: { type: 'http', url: 'https://a.example/mcp', oauth: { clientId: 'c' } } }, {}, undefined, { has: { npx: false } })!;
  expect(db!.given).toMatchObject({ ticked: false, lacks: 'npx', starts: 'npx -y @x/db' });
  expect(odd!.given).toMatchObject({ no: 'form' });
  expect(odd!.make({})).toBeNull();
  expect(lines({ 'my notes': http('https://a.example/mcp') }, {})![0]!.given, 'a name Claude Code’s own command doesn’t take').toMatchObject({ no: 'form' });
});

test('one that is otherwise there is put as this Mac’s, and what is set there for the same place stays', () => {
  const at = { do: 'connector-put', id: 'a' } as const;
  const [same] = lines({ a: http('https://a.example/mcp', { K: '1', S: 's' }) }, { a: http('https://a.example/v2', { K: '2', S: 's' }) }, at)!;
  expect(same!.given).toMatchObject({ group: 'asked', ticked: true, options: [{ name: 'header K', kept: true }] }); // the press was for it alone
  expect(same!.make({})).toMatchObject({ do: 'connector-put', keep: ['K', 'S'], entry: { headers: [] } });
  expect(same!.make({ 'header K': '1' })).toMatchObject({ keep: ['S'], entry: { headers: [{ name: 'K', value: '1' }] } });
  const [other] = lines({ a: http('https://a.example/mcp', { K: '1' }) }, { a: http('https://b.example/mcp', { K: '2' }) })!;
  expect(other!.given).toMatchObject({ group: 'otherwise', ticked: false, options: [{ name: 'header K' }] });
  expect(other!.make({})).not.toHaveProperty('keep'); // what was for another place doesn't go to this one
});

test('what stays there is decided by where the entry finally leads', () => {
  const at = { do: 'connector-put', id: 'a' } as const;
  const keyed = 'https://a.example/mcp?key=1';
  const [line] = lines({ a: http(keyed, { Authorization: '1', Same: 's' }) }, { a: http('https://a.example/v2', { authorization: '2', Same: 's', 'X-Own': 'o' }) }, at)!;
  expect(line!.given.options).toMatchObject([{ name: 'address' }, { name: 'header Authorization', kept: true }, { name: 'header Same', kept: true }]); // an equal one too, since another address can be typed
  expect(line!.make({ address: 'https://b.example/mcp', 'header Same': 's' })).toMatchObject({ entry: { headers: [{ name: 'Same', value: 's' }] } });
  expect(line!.make({ address: keyed })).toMatchObject({ keep: ['Same', 'X-Own', 'authorization'] }); // one that only the machine has too
  expect(line!.make({ address: keyed, 'header Authorization': '1' })).toMatchObject({ keep: ['Same', 'X-Own'] });
  for (const address of ['https://b.example/mcp', 'http://a.example/mcp', 'https://a.example:8443/mcp']) expect(line!.make({ address }), address).not.toHaveProperty('keep');
  // the same value for another host, or for another program that the same one starts, goes by its own tick alone
  const [host] = lines({ a: http('https://b.example/mcp', { K: '1' }) }, { a: http('https://a.example/mcp', { K: '1' }) }, at)!;
  expect(host!.given.options).toEqual([expect.not.objectContaining({ kept: true })]);
  const [npx] = lines({ a: { command: 'npx', args: ['one'], env: { K: '1' } } }, { a: { command: 'npx', args: ['two'], env: { K: '1', O: 'o' } } }, at)!;
  expect(npx!.given.options).toMatchObject([{ name: 'variable K' }]);
  expect(npx!.make({})).not.toHaveProperty('keep');
});

test('a press for one that is another thing by now makes no list, and values keep this Mac’s home beside them', () => {
  const [mine, theirs] = [{ a: http('https://a.example/mcp') }, { a: http('https://b.example/mcp') }];
  expect(lines(mine, theirs, { do: 'connector-add', id: 'a' })).toBeNull();
  expect(lines(mine, theirs, { do: 'marketplace-update', id: 'a' }), 'a marketplace of that name is none of these').toEqual([]);
  const [line] = lines({ a: { command: 'x', env: { P: '/Users/ann/data', Q: 'q' } } }, { a: { command: 'x' } })!;
  expect(line!.make({ 'variable P': '/Users/ann/data' }, new Set(['variable P'])), 'typed for it, though it is this Mac’s too').toMatchObject({ literal: ['P'] });
  expect(line!.make({ 'variable P': '/Users/ann/data', 'variable Q': '/Users/ann/typed' }, new Set(['variable Q']))).toMatchObject({ do: 'connector-set', home: '/Users/ann', literal: ['Q'] });
});

test('what was left out is filled in where it leads elsewhere there too: this Mac’s for the same host, else only as it is typed', () => {
  const at = { do: 'connector-set', id: 'a' } as const;
  const [same] = lines({ a: http('https://a.example/mcp?key=1', { K: '1' }) }, { a: http('https://a.example/mcp?key=2') }, at)!;
  expect([same!.thing.do, same!.given.options, same!.own]).toMatchObject(['connector-set', [{ name: 'header K', is: 'either' }], { 'header K': '1' }]);
  const [other] = lines({ a: http('https://a.example/mcp?key=1', { K: '1' }) }, { a: http('https://b.example/mcp?key=2') }, at)!;
  expect([other!.given.options, other!.own, other!.given.from]).toMatchObject([[{ name: 'header K', is: 'typed' }], {}, 'b.example']);
  expect(other!.make({ 'header K': 'theirs' })).toMatchObject({ do: 'connector-set', values: [{ name: 'K', value: 'theirs' }] });
});

test('where only values differ, those alone are set; and what changed here since is none to send', () => {
  const [mine, theirs] = [{ a: http('https://a.example/mcp', { K: '1', S: 's' }) }, { a: http('https://a.example/mcp', { K: '2', S: 's' }) }];
  const [line] = lines(mine, theirs)!;
  expect(line).toMatchObject({ thing: { do: 'connector-set' }, given: { ticked: false, options: [{ name: 'header K' }] } });
  expect(lines(mine, theirs, line!.thing)![0]!.given.ticked, 'asked for alone').toBe(true);
  expect(line!.make({})).toBeNull();
  expect(line!.make({ 'header K': '1' })).toMatchObject({ do: 'connector-set', values: [{ name: 'K', value: '1' }] });
  expect(lines(mine, theirs, undefined, { own: [{ id: 'a', word: 'A'.repeat(22), entry: null }] })).toBeNull();
  expect(lines({}, theirs, { do: 'connector-remove', id: 'a' })![0]!.make({})).toMatchObject({ do: 'connector-remove', id: 'a' });
});
