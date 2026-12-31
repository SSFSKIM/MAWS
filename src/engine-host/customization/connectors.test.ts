// An item about a connector against a home of its own, with a runner in Claude Code's place that keeps its file as `claude
// mcp` does: what isn't there is added, what is there is replaced by being taken away and given anew, and nothing is lost.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { End } from '@shared/customized/act';
import { connectorWord, entryOf, type ConnectorItem } from '@shared/customized/act-connectors';
import { marksUnder } from '@shared/customized/marks';
import type { McpEntry } from '@shared/plugins/cli';
import { doConnector, movedHome, type AtWork, type ConnectorDeps } from './connectors';
import type { Login } from './login';
import { lookAtConnectors } from './look';

const KEY = 'ab'.repeat(32);
const SECRET = ['sk-p', 'lanted-1234567890'].join(''); // in two, or the push scan takes it for a real one
let home: string;
let runs: string[];
/** What happens in the queue right before a run, and whether Claude Code takes what it is given. */
let before: (() => void) | null;
let takes: (json: string) => boolean;
/** A run that does what it was asked and is ended before it says so. */
let cut: (json: string | null) => boolean;
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'maws-connectors-')));
  mkdirSync(join(home, '.claude'));
  [runs, before, takes, cut] = [[], null, () => true, () => false];
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const file = () => join(home, '.claude.json');
const servers = (): Record<string, unknown> => (JSON.parse(readFileSync(file(), 'utf8')) as { mcpServers: Record<string, unknown> }).mcpServers;
const set = (mcpServers: Record<string, unknown>) => writeFileSync(file(), JSON.stringify({ numStartups: 3, mcpServers }));
const HALTED = { ok: false, error: { code: 'spawn_failed', message: '', failureCode: 'halted', shownCommand: null } } as const;
const deps: ConnectorDeps = {
  captureEnv: () => Promise.resolve({ HOME: home }),
  async mcp(name, json, _cwd, _binary, check, ref) {
    ref('op');
    before?.();
    const no = await check();
    if (no !== null) return no;
    runs.push(json === null ? `remove ${name}` : `add ${name}`);
    const all = servers();
    if (json === null) delete all[name];
    else if (Object.hasOwn(all, name) || !takes(json)) return { ok: false, error: { code: 'cli_failed', message: `it quotes ${json}`, failureCode: null, shownCommand: null } };
    else all[name] = JSON.parse(json);
    set(all);
    return cut(json) ? { ok: false, error: { code: 'cancelled', message: '', failureCode: null, shownCommand: null } } : { ok: true, result: {} };
  },
};
const work = (stopped = () => false): AtWork => ({ stopped, ref: () => {}, signIn: () => {}, halted: HALTED, endOf: () => ({ is: 'refused', why: 'claude' }) });
const wordOf = async (id: string): Promise<string> => connectorWord(marksUnder(KEY), (await lookAtConnectors(KEY, [id], deps)).get(id)!.row);
const one = (item: ConnectorItem, version: string | null = '2.1.358', at = work()): Promise<End> => doConnector({ key: KEY, folder: join(home, '.claude') }, item, { ok: true, path: '/claude', version } as never, at, deps);
const HTTP: McpEntry = { type: 'http', url: 'https://mcp.linear.app/mcp', headers: [{ name: 'Authorization', value: SECRET }] };

test('what isn’t there is added, a path of the asker’s home as this one’s, and the second time it is there', async () => {
  set({});
  const item: ConnectorItem = { do: 'connector-add', id: 'db', was: 'absent', home: '/Users/ann', entry: { type: 'stdio', command: '/Users/ann/bin/db', args: ['--at', '/Users/ann', 'https://x.example/Users/ann', '/Users/anna/x'], env: [{ name: 'P', value: SECRET }] } };
  expect(await one(item)).toEqual({ is: 'done' });
  expect(servers().db).toEqual({ type: 'stdio', command: `${home}/bin/db`, args: ['--at', home, 'https://x.example/Users/ann', '/Users/anna/x'], env: { P: SECRET } });
  expect(await one(item)).toEqual({ is: 'already' });
  expect(await one({ ...item, entry: { ...item.entry, command: 'other' } as McpEntry })).toEqual({ is: 'changed' }); // another one of that name
  expect(runs).toEqual(['add db']);
});

test('one that is there is replaced as it was shown, with the values that were to stay', async () => {
  set({ linear: { type: 'http', url: 'https://mcp.linear.app/sse', headers: { Authorization: 'theirs', 'X-Team': 't' }, note: 1 }, other: { command: 'x' } });
  const was = await wordOf('linear');
  expect(await one({ do: 'connector-put', id: 'linear', was, entry: { type: 'http', url: 'https://mcp.linear.app/mcp', headers: [] }, keep: ['Authorization'] })).toEqual({ is: 'done' });
  expect(servers()).toEqual({ other: { command: 'x' }, linear: { type: 'http', url: 'https://mcp.linear.app/mcp', headers: { Authorization: 'theirs' } } });
  expect(await one({ do: 'connector-put', id: 'linear', was, entry: HTTP })).toEqual({ is: 'changed' });
  expect(await one({ do: 'connector-set', id: 'linear', was: await wordOf('linear'), values: [{ name: 'Authorization', value: SECRET }] })).toEqual({ is: 'done' });
  expect(servers().linear).toEqual({ type: 'http', url: 'https://mcp.linear.app/mcp', headers: { Authorization: SECRET } });
  expect(await one({ do: 'connector-remove', id: 'linear', was: await wordOf('linear') })).toEqual({ is: 'done' });
  expect(Object.keys(servers())).toEqual(['other']);
});

test('one that Claude Code doesn’t take leaves the old one as it was; and where not even that is taken, it says so', async () => {
  const old = { type: 'http', url: 'https://old.example/mcp', headers: { Authorization: SECRET }, oauth: { clientId: 'c' } };
  set({ linear: old });
  const item: ConnectorItem = { do: 'connector-put', id: 'linear', was: await wordOf('linear'), entry: HTTP };
  takes = (json) => json.includes('old.example');
  expect(await one(item)).toEqual({ is: 'refused', why: 'claude' });
  expect(servers()).toEqual({ linear: old });
  takes = () => false;
  expect(await one(item)).toEqual({ is: 'refused', why: 'gone' });
});

test('it is stopped between the two with the old one back, and an older Claude Code is asked nothing', async () => {
  const old = { type: 'http', url: 'https://old.example/mcp' };
  set({ linear: old });
  const item: ConnectorItem = { do: 'connector-put', id: 'linear', was: await wordOf('linear'), entry: HTTP };
  expect(await one(item, '2.1.300')).toEqual({ is: 'refused', why: 'old-claude' });
  expect(runs).toEqual([]);
  expect(await one(item, null, work(() => runs.length > 0))).toEqual({ is: 'stopped' });
  expect(servers()).toEqual({ linear: old });
});

test('what somebody did meanwhile stays: before the first run, and between the two', async () => {
  set({ linear: { type: 'http', url: 'https://old.example/mcp' } });
  const item: ConnectorItem = { do: 'connector-put', id: 'linear', was: await wordOf('linear'), entry: HTTP };
  const theirs = { type: 'http', url: 'https://theirs.example/mcp' };
  before = () => { if (runs.length === 1) set({ linear: theirs }); };
  expect(await one(item)).toEqual({ is: 'changed' });
  expect(servers()).toEqual({ linear: theirs });
  runs = [];
  before = () => set({ linear: { ...theirs, url: 'https://again.example/mcp' } });
  expect(await one({ do: 'connector-remove', id: 'linear', was: await wordOf('linear') })).toEqual({ is: 'changed' });
  expect(runs).toEqual([]);
});

test('a run that was ended after it did its work: the old one is given back, and what was done counts as done', async () => {
  const old = { type: 'http', url: 'https://old.example/mcp', headers: { Authorization: SECRET } };
  set({ linear: old });
  const was = await wordOf('linear');
  const item: ConnectorItem = { do: 'connector-put', id: 'linear', was, entry: HTTP };
  cut = (json) => json === null;
  expect(await one(item)).toEqual({ is: 'refused', why: 'claude' });
  expect(servers()).toEqual({ linear: old });
  takes = () => false;
  expect(await one(item)).toEqual({ is: 'refused', why: 'gone' });
  [takes, cut] = [() => true, (json) => json !== null];
  set({ linear: old });
  expect(await one(item)).toEqual({ is: 'done' });
  cut = () => true;
  expect(await one({ do: 'connector-remove', id: 'linear', was: await wordOf('linear') })).toEqual({ is: 'done' });
  expect(servers()).toEqual({});
});

test('one that was stopped as it waited gives nothing back that somebody else took away', async () => {
  set({ linear: { type: 'http', url: 'https://old.example/mcp' } });
  const was = await wordOf('linear');
  const waiting: ConnectorDeps = { ...deps, mcp: (_name, _json, _cwd, _binary, _check, ref) => { ref('op'); set({}); return Promise.resolve({ ok: false, error: { code: 'cancelled', message: '', failureCode: null, shownCommand: null } }); } };
  expect(await doConnector({ key: KEY, folder: join(home, '.claude') }, { do: 'connector-put', id: 'linear', was, entry: HTTP }, { ok: true, path: '/claude', version: '2.1.358' } as never, { ...work(), endOf: () => ({ is: 'stopped' }) }, waiting)).toEqual({ is: 'stopped' });
  expect([servers(), runs]).toEqual([{}, []]);
});

test('it is done only where what stands there is what was asked', async () => {
  set({});
  const theirs = { type: 'http', url: 'https://theirs.example/mcp' };
  cut = () => { set({ linear: theirs }); return false; }; // somebody gave another right after it
  expect(await one({ do: 'connector-add', id: 'linear', was: 'absent', entry: HTTP })).toEqual({ is: 'changed' });
  expect(servers()).toEqual({ linear: theirs });
});

test('what stays there goes to the same server alone, a header by its name in any letters, and a variable’s path is this home’s', async () => {
  set({ linear: { type: 'http', url: 'https://a.example/v1', headers: { authorization: 'theirs', Own: 'o' } }, db: { command: 'db', env: { p: 'x' } } });
  const put = async (url: string): Promise<End> => one({ do: 'connector-put', id: 'linear', was: await wordOf('linear'), entry: { type: 'http', url, headers: [] }, keep: ['authorization', 'Own'] });
  for (const url of ['https://b.example/v2', 'http://a.example/v2']) expect(await put(url), url).toEqual({ is: 'changed' });
  expect(await put('https://a.example/v2')).toEqual({ is: 'done' });
  expect(await one({ do: 'connector-set', id: 'linear', was: await wordOf('linear'), values: [{ name: 'Authorization', value: SECRET }] })).toEqual({ is: 'done' });
  expect(servers().linear).toEqual({ type: 'http', url: 'https://a.example/v2', headers: { Own: 'o', Authorization: SECRET } });
  expect(await one({ do: 'connector-set', id: 'db', was: await wordOf('db'), values: [{ name: 'P', value: '/Users/ann/data' }, { name: 'T', value: '/Users/ann/typed' }], home: '/Users/ann', literal: ['T'] })).toEqual({ is: 'done' });
  expect(servers().db).toEqual({ command: 'db', env: { p: 'x', P: `${home}/data`, T: '/Users/ann/typed' } });
});

test('a sign-in is of the one that was shown', async () => {
  set({ linear: { type: 'http', url: 'https://mcp.linear.app/mcp' } });
  const asked: string[] = [];
  const login = ({ name }: { name: string }): Login => { asked.push(name); return { visit: () => null, came: () => Promise.resolve(false), end: Promise.resolve({ is: 'done' }), stop: () => {} }; };
  const go = (was: string) => doConnector({ key: KEY, folder: join(home, '.claude') }, { do: 'connector-signin', id: 'linear', was }, { ok: true, path: '/claude', version: null } as never, work(), { ...deps, login });
  expect(await go('A'.repeat(22))).toEqual({ is: 'changed' });
  expect(await go(await wordOf('linear'))).toEqual({ is: 'done' });
  expect(asked).toEqual(['linear']);
});

test('an entry goes only in a form that is known whole', () => {
  expect(entryOf({ type: 'http', url: 'https://a.example/mcp', headers: { A: 'b' } })).toEqual({ type: 'http', url: 'https://a.example/mcp', headers: [{ name: 'A', value: 'b' }] });
  expect(entryOf({ command: 'npx' })).toEqual({ type: 'stdio', command: 'npx', args: [], env: [] });
  for (const other of [{ type: 'http', url: 'https://a.example/mcp', oauth: {} }, { url: 'https://a.example/mcp' }, { type: 'ws', url: 'wss://a.example' }, { command: 'x', args: [1] }]) expect(entryOf(other)).toBeNull();
  expect(movedHome({ type: 'http', url: 'https://a.example/Users/ann', headers: [] }, '/Users/ann', '/home/b')).toEqual({ type: 'http', url: 'https://a.example/Users/ann', headers: [] });
});
