import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, vi } from 'vitest';
import type { Visit } from '@shared/customized/act-connectors';
import { accompany } from './sign-in';

const free = (): Promise<number> => new Promise((resolve) => { const server = createServer().listen(0, '127.0.0.1', () => { const { port } = server.address() as AddressInfo; server.close(() => resolve(port)); }); });
const visitAt = (port: number, state = 's'): Visit => ({ url: `https://a.example/authorize?redirect_uri=${encodeURIComponent(`http://localhost:${port}/callback`)}&state=${state}`, back: `http://localhost:${port}/callback` });
const fast = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

test('the page is opened once, and only what comes back to it is handed over, until the machine has it', async () => {
  const port = await free();
  const visit = visitAt(port);
  const opened: string[] = [];
  const handed: (string | undefined)[] = [];
  let silent = false;
  let has = false;
  let over = false;
  const at = accompany({
    ask: (came) => { if (silent) return Promise.resolve(null); handed.push(came); has ||= came !== undefined; return Promise.resolve({ visit: has ? null : visit }); },
    openUrl: (url) => { opened.push(url); return true; }, over: () => over, sleep: fast,
  }, true);
  await vi.waitFor(() => expect(at.is()).toBe('open'));
  const to = (path: string) => fetch(`http://127.0.0.1:${port}${path}`).then(({ status }) => status);
  expect(await to('/favicon.ico')).toBe(404);
  expect(await to('/callback?code=c&state=another')).toBe(404);
  expect([await to('/callback?state=s'), await to('/callback?code=c'), at.is()]).toEqual([404, 404, 'open']); // no answer in it, or nobody's
  silent = true; // the link is gone as it comes back
  expect(await to('/callback?code=c&state=s')).toBe(200);
  expect(at.is()).toBe('back');
  await fast();
  expect(handed.every((came) => came === undefined)).toBe(true);
  silent = false;
  await vi.waitFor(() => expect(handed).toContain(`http://localhost:${port}/callback?code=c&state=s`));
  await vi.waitFor(() => expect(to('/callback?code=c&state=s')).rejects.toThrow()); // nobody listens any more
  over = true;
  await vi.waitFor(() => expect(at.is()).toBeNull());
  expect(opened).toEqual([visit.url]);
});

test('it waits for the person where it isn’t this run’s press, and says when the port is another’s', async () => {
  const port = await free();
  const opened: string[] = [];
  const at = accompany({ ask: () => Promise.resolve({ visit: visitAt(port) }), openUrl: (url) => { opened.push(url); return true; }, over: () => false, sleep: fast }, false);
  await vi.waitFor(() => expect(at.is()).toBe('ready'));
  expect(opened).toEqual([]);
  const other = createServer().listen(port, '127.0.0.1');
  await new Promise((resolve) => other.once('listening', resolve));
  await at.open();
  expect(at.is()).toBe('port');
  await new Promise((resolve) => other.close(resolve));
  await at.open();
  expect([at.is(), opened.length]).toEqual(['open', 1]);
  at.stop();
  await expect(fetch(`http://127.0.0.1:${port}/callback?state=s`)).rejects.toThrow();
});

test('an address that comes back elsewhere is no sign-in, and one the browser doesn’t get stays to be opened', async () => {
  const port = await free();
  const opened: string[] = [];
  const odd = accompany({ ask: () => Promise.resolve({ visit: { url: `https://a.example/?redirect_uri=${encodeURIComponent('https://b.example/')}`, back: `http://localhost:${port}/callback` } }), openUrl: (url) => { opened.push(url); return true; }, over: () => false, sleep: fast }, true);
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect([odd.is(), opened]).toEqual([null, []]);
  odd.stop();
  const no = accompany({ ask: () => Promise.resolve({ visit: visitAt(port) }), openUrl: () => false, over: () => false, sleep: fast }, true);
  await vi.waitFor(() => expect(no.is()).toBe('ready'));
  no.stop();
});
