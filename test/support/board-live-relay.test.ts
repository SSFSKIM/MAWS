// The Task Board's live run's look at the relay (test/support/board-live-relay.ts): in this process, bounded, loopback
// only, against a server of the test's own; ClaudeUsage's real relay is never contacted.
import { createServer, type Server } from 'node:http';
import { afterEach, expect, it } from 'vitest';
import { relayDown } from './board-live-relay';

let server: Server | null = null;
afterEach(async () => {
  server?.closeAllConnections();
  await new Promise<void>((done) => (server ? server.close(() => done()) : done()));
  server = null;
});

async function serve(): Promise<string> {
  server = createServer((req, res) => {
    if (req.url !== '/api/hello') return void res.writeHead(404).end();
    res.writeHead(200).end();
  });
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', () => done()));
  const address = server.address();
  return `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
}

it('answers null for a relay that says hello, and why for one that does not, within its bound', async () => {
  const url = await serve();
  expect(await relayDown(url)).toBeNull();
  server!.removeAllListeners('request');
  server!.on('request', () => undefined); // a relay that never answers
  const started = Date.now();
  expect(await relayDown(url, 200)).toMatch(/unavailable \(timed out\)/);
  expect(Date.now() - started).toBeLessThan(2_000);
  server!.removeAllListeners('request');
  server!.on('request', (_req, res) => void res.writeHead(503).end());
  expect(await relayDown(url)).toMatch(/answered 503/);
});

it('refuses an address that is not http on 127.0.0.1, and names a port nobody listens on as unavailable', async () => {
  expect(await relayDown('https://127.0.0.1:8641')).toMatch(/not http on 127\.0\.0\.1/);
  expect(await relayDown('http://relay.example:8641')).toMatch(/not http on 127\.0\.0\.1/);
  expect(await relayDown('not a url')).toMatch(/is no URL/);
  const url = await serve();
  await new Promise<void>((done) => server!.close(() => done()));
  server = null;
  expect(await relayDown(url, 1_000)).toMatch(/unavailable/);
});
