// A connector's sign-in with a program in Claude Code's place under the real `script`: it gives an address, listens on this
// machine's loopback, and ends once somebody brings it what the browser came back with.
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { addressIn, login, LOGIN_MS, type Login } from './login';

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'maws-login-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** `line`: how it gives the address `A`; `then`: what it does with what comes back. */
function program(line: string, then = 'process.exit(new URL(q.url, A).searchParams.has("error") ? 1 : 0)'): string {
  const path = join(dir, 'claude');
  writeFileSync(path, `#!${process.execPath}
const { createServer } = require('node:http');
process.on('SIGHUP', () => {});
if (!process.stdout.isTTY || process.argv.slice(2).join(' ') !== 'mcp login it\\'s --no-browser') process.exit(9);
const server = createServer((q, a) => { a.end('ok'); setTimeout(() => { ${then} }, 20); });
server.listen(0, '127.0.0.1', () => { const A = 'https://x.example/authorize?redirect_uri=' + encodeURIComponent('http://localhost:' + server.address().port + '/callback') + '&state=s1'; globalThis.A = A; process.stdout.write(${line}); });
`);
  chmodSync(path, 0o755);
  return path;
}
const start = (binary: string, ms: Partial<Record<keyof typeof LOGIN_MS, number>> = {}): Login => login({ name: "it's", binary, cwd: dir, env: { PATH: process.env.PATH!, HOME: dir }, ms: { ...LOGIN_MS, grace: 300, ...ms } });
const LINK = "'\\x1b]8;;' + A + '\\x07' + A.slice(0, 40) + '\\n…\\x1b]8;;\\x07\\n'";
async function asks(at: Login): Promise<{ url: string; back: string }> {
  for (let i = 0; i < 200; i += 1) { const visit = at.visit(); if (visit !== null) return visit; await new Promise((resolve) => setTimeout(resolve, 25)); }
  throw new Error('it gave no address');
}

test('what the browser came back with is brought to it, and only that', async () => {
  const at = start(program(LINK));
  const { back, url } = await asks(at);
  expect(url).toContain('state=s1');
  expect(await at.came(`${back}?code=c&state=another`)).toBe(false);
  expect(await at.came(`${back}x?code=c&state=s1`)).toBe(false);
  for (const query of ['state=s1', 'code=c', 'code=c&state=s1&state=s1', 'code=&state=s1']) expect(await at.came(`${back}?${query}`), query).toBe(false);
  expect(at.visit()).not.toBeNull();
  expect(await at.came(`${back}?code=c&state=s1`)).toBe(true);
  expect(at.visit()).toBeNull();
  expect(await at.end).toEqual({ is: 'done' });
});

test('a page that said no, one that gave none, and a person who doesn’t come', async () => {
  const no = start(program(LINK));
  const { back } = await asks(no);
  await no.came(`${back}?error=access_denied&state=s1`);
  expect(await no.end).toEqual({ is: 'refused', why: 'denied' });
  expect(await start(program("'nothing to sign in to\\n', () => process.exit(1)")).end).toEqual({ is: 'refused', why: 'no-page' });
  expect(await start(program("\"error: unknown command 'login'\\n\", () => process.exit(1)")).end).toEqual({ is: 'refused', why: 'old-claude' });
  expect(await start(program(LINK), { person: 100 }).end).toEqual({ is: 'refused', why: 'time' });
});

test('a page whose answer can’t be told from another’s is not waited for', async () => {
  const at = start(program(LINK.replaceAll('A', "A.replace('&state=s1', '')")));
  expect(await at.end).toEqual({ is: 'refused', why: 'no-state' });
  expect(at.visit()).toBeNull();
});

test('it is ended on the person’s word, also where it doesn’t listen to that', async () => {
  const at = start(program(LINK));
  await asks(at);
  at.stop();
  expect(at.visit()).toBeNull();
  expect(await at.end).toEqual({ is: 'stopped' });
  const stubborn = start(program(`(process.stdin.setRawMode(true), process.stdin.resume(), ${LINK})`)); // ^C is a letter to it
  await asks(stubborn);
  stubborn.stop();
  expect(await stubborn.end).toEqual({ is: 'stopped' });
});

test('an address is read from a link or from the text, and only one that comes back to this machine', () => {
  const back = encodeURIComponent('http://localhost:4321/callback');
  expect(addressIn(`Visit https://a.example/?redirect_uri=${back}&state=1\r\n`)?.back).toBe('http://localhost:4321/callback');
  expect(addressIn(`Visit https://a.example/?redirect_uri=${back}&sta`)).toBeNull(); // more of it may follow
  expect(addressIn(`https://a.example/?redirect_uri=${encodeURIComponent('https://b.example/')} `)).toBeNull();
});
