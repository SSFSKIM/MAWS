// The question sheet's C5, M6 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, M6 "Decisions"): the
// model stand-in's forward to a real Messages API cannot spend past the run's cap. Each forward reserves a bound on
// what it can cost before it goes on, the reservations in flight count against the cap, and a response whose usage
// cannot be accounted books its whole reservation and stops every forward after it.
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { startModelStub, type ModelStub, type StubPrice, type StubTurn } from '../../e2e/support/model-stub';

const PRICE: StubPrice = { input: 1, output: 5, cacheWrite: 1.25, cacheRead: 0.1 }; // per million tokens
const USAGE = { input_tokens: 10, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };

type Upstream = { url: string; arrived: number; release: (answer: (res: ServerResponse) => void) => void; close: () => Promise<void> };
let closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.reverse()) await close();
  closers = [];
});

// A Messages API whose every answer waits until the test releases it with what to send
async function upstream(): Promise<Upstream> {
  const waiting: ServerResponse[] = [];
  let arrived = 0;
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    req.resume();
    req.on('end', () => {
      arrived += 1;
      waiting.push(res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const close = () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });
  closers.push(close);
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    get arrived() { return arrived; },
    release: (answer) => answer(waiting.shift()!),
    close,
  };
}

async function stub(up: Upstream, capUsd: number): Promise<ModelStub> {
  const s = await startModelStub('ok', { script: () => ({ forward: true }), forward: { url: up.url, model: 'claude-test', price: PRICE, capUsd } });
  closers.push(() => s.close());
  return s;
}

// One Messages request to the stand-in, answered as { status, text }; `bytes` pads the prompt to that size
function post(s: ModelStub, maxTokens: number | undefined, bytes = 1_000): Promise<{ status: number; text: string }> {
  const body = JSON.stringify({ model: 'x', stream: true, ...(maxTokens === undefined ? {} : { max_tokens: maxTokens }), messages: [{ role: 'user', content: 'p'.repeat(bytes) }] });
  return new Promise((resolve, reject) => {
    const req = request(`${s.url}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      const done = () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') });
      res.on('end', done);
      res.on('error', done); // an answer broken off
      res.on('close', done);
    });
    req.on('error', reject);
    req.end(body);
  });
}

const sse = (usage: object, delta: boolean) => (res: ServerResponse) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.write(`event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { model: 'claude-test', usage } })}\n\n`);
  if (delta) res.write(`event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 20 } })}\n\n`);
  res.end('event: message_stop\ndata: {"type":"message_stop"}\n\n');
};
const until = async (fn: () => boolean) => {
  for (let n = 0; n < 200 && !fn(); n++) await new Promise((r) => setTimeout(r, 10));
  expect(fn()).toBe(true);
};

describe('the model stand-in’s forward under a cap', () => {
  // The Task Board's B3 M5: a paid run holds one request while it pictures the turn it belongs to, then lets it go on
  it('holds a request its script answers with a promise until the promise settles, then forwards it when it settles to { forward }', async () => {
    const up = await upstream();
    let release: (answer: { forward: true }) => void = () => undefined;
    const s = await startModelStub('ok', { script: () => new Promise<{ forward: true }>((resolve) => (release = resolve)), forward: { url: up.url, model: 'claude-test', price: PRICE, capUsd: 0.4 } });
    closers.push(() => s.close());
    const answer = post(s, 10);
    await until(() => s.requests.length === 1);
    await new Promise((r) => setTimeout(r, 100));
    expect(up.arrived, 'held: nothing went on').toBe(0);
    expect(s.reservedUsd(), 'and nothing reserved while held').toBe(0);
    release({ forward: true });
    await until(() => up.arrived === 1);
    expect(s.requests[0]!.answered).toBe('forwarded');
    up.release(sse(USAGE, true));
    expect((await answer).status).toBe(200);
    await until(() => s.spentUsd() > 0);
  });

  it('answers a held request with the turn its promise settles to, as before', async () => {
    let release: (turn: StubTurn) => void = () => undefined;
    const s = await startModelStub('ok', { script: () => new Promise<StubTurn>((resolve) => (release = resolve)) });
    closers.push(() => s.close());
    const answer = post(s, 10);
    await until(() => s.requests.length === 1);
    release({ blocks: [{ type: 'text', text: 'held reply' }], stop: 'end_turn' });
    const { status, text } = await answer;
    expect(status).toBe(200);
    expect(text).toContain('held reply');
    expect(s.requests[0]!.answered).toBe('script');
  });

  it('reserves a bound on each request before it goes on, the reservations in flight counted against the cap', async () => {
    const up = await upstream();
    // a prompt of 1,000 bytes and an answer of 1,000 tokens at most: about US$0.015, so one in flight fits a cap of
    // US$0.02 and two do not
    const s = await stub(up, 0.02);
    const first = post(s, 1_000);
    await until(() => up.arrived === 1);
    expect(s.reservedUsd()).toBeGreaterThan(0.01);
    const second = await post(s, 1_000);
    expect(second.status).toBe(400);
    expect(second.text).toContain('cap');
    expect(up.arrived).toBe(1);
    up.release(sse(USAGE, true));
    expect((await first).status).toBe(200);
    await until(() => s.reservedUsd() === 0);
    // booked from its usage numbers: 10 input tokens and 20 output
    expect(s.spentUsd()).toBeCloseTo((10 * 1 + 20 * 5) / 1_000_000, 12);
  });

  it('refuses a request that names no answer size, so nothing bounds what it costs', async () => {
    const up = await upstream();
    const s = await stub(up, 0.4);
    const answer = await post(s, undefined);
    expect(answer.status).toBe(400);
    expect(up.arrived).toBe(0);
  });

  it('counts a prompt past 100K tokens at the long-context rates in the bound', async () => {
    const up = await upstream();
    const s = await stub(up, 2);
    const small = post(s, 100);
    await until(() => up.arrived === 1);
    const smallBound = s.reservedUsd();
    up.release(sse(USAGE, true));
    await small;
    const large = post(s, 100, 120_000);
    await until(() => up.arrived === 2);
    // the prompt's bound alone at the long-context rate: 120,000 bytes as tokens × US$2 (an hour's cache write) × 5 per million
    expect(s.reservedUsd()).toBeGreaterThan((120_000 * 2 * 5) / 1_000_000);
    expect(s.reservedUsd()).toBeGreaterThan(smallBound * 5);
    up.release(sse(USAGE, true));
    await large;
  });

  it('books the whole reservation and stops forwarding when a stream ends without its final usage', async () => {
    const up = await upstream();
    const s = await stub(up, 0.4);
    const first = post(s, 1_000);
    await until(() => up.arrived === 1);
    const bound = s.reservedUsd();
    up.release(sse(USAGE, false));
    await first;
    await until(() => s.reservedUsd() === 0);
    expect(s.spentUsd()).toBeCloseTo(bound, 12);
    const next = await post(s, 10);
    expect(next.status).toBe(400);
    expect(up.arrived).toBe(1);
  });

  it('books the whole reservation and stops forwarding when a success names no usage at all', async () => {
    const up = await upstream();
    const s = await stub(up, 0.4);
    const first = post(s, 1_000);
    await until(() => up.arrived === 1);
    const bound = s.reservedUsd();
    up.release((res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'message', content: [] }));
    });
    await first;
    expect(s.spentUsd()).toBeCloseTo(bound, 12);
    expect((await post(s, 10)).status).toBe(400);
    expect(up.arrived).toBe(1);
  });

  it('books nothing for an error answer, which the API does not bill, and goes on forwarding', async () => {
    const up = await upstream();
    const s = await stub(up, 0.4);
    const first = post(s, 1_000);
    await until(() => up.arrived === 1);
    up.release((res) => {
      res.writeHead(529, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'overloaded' } }));
    });
    expect((await first).status).toBe(529);
    await until(() => s.reservedUsd() === 0);
    expect(s.spentUsd()).toBe(0);
    const again = post(s, 10);
    await until(() => up.arrived === 2);
    up.release(sse(USAGE, true));
    expect((await again).status).toBe(200);
  });

  it('books the whole reservation and stops forwarding when the answer breaks off', async () => {
    const up = await upstream();
    const s = await stub(up, 0.4);
    const first = post(s, 1_000);
    await until(() => up.arrived === 1);
    const bound = s.reservedUsd();
    up.release((res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { model: 'claude-test', usage: USAGE } })}\n\n`);
      setTimeout(() => res.socket?.destroy(), 20);
    });
    await first;
    await until(() => s.reservedUsd() === 0);
    expect(s.spentUsd()).toBeCloseTo(bound, 12);
    expect((await post(s, 10)).status).toBe(400);
  });
});
