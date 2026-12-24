// The question sheet's C5, M6 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, M6 "Decisions"): the
// model stand-in's forward to a real Messages API cannot spend past the run's cap. Each forward reserves a bound on
// what it can cost before it goes on, the reservations in flight count against the cap, and a response whose usage
// cannot be accounted books its whole reservation and stops every forward after it.
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { startModelStub, type ModelStub, type StubPrice } from '../../e2e/support/model-stub';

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

// One Messages request to the stand-in, answered as { status, text }; `bytes` pads the prompt to that size, and `main`
// sends the engine's main loop's tool list
function post(s: ModelStub, maxTokens: number | undefined, bytes = 1_000, main = false): Promise<{ status: number; text: string }> {
  const body = JSON.stringify({ model: 'x', stream: true, ...(maxTokens === undefined ? {} : { max_tokens: maxTokens }), ...(main && { tools: [{ name: 'Bash' }] }), messages: [{ role: 'user', content: 'p'.repeat(bytes) }] });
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

  // round 8: a usage object short of its cache counters booked NaN, and every cap check after it read false
  it('counts a usage’s missing cache counters as none, booking a finite cost, and goes on forwarding', async () => {
    const up = await upstream();
    const s = await stub(up, 0.4);
    const first = post(s, 1_000);
    await until(() => up.arrived === 1);
    up.release((res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'message', model: 'claude-test', content: [], usage: { input_tokens: 10, output_tokens: 20 } }));
    });
    expect((await first).status).toBe(200);
    await until(() => s.reservedUsd() === 0);
    expect(Number.isFinite(s.spentUsd())).toBe(true);
    expect(s.spentUsd()).toBeCloseTo((10 * 1 + 20 * 5) / 1_000_000, 12);
    const second = post(s, 10);
    await until(() => up.arrived === 2);
    up.release(sse(USAGE, true));
    expect((await second).status).toBe(200);
  });
});

// The question sheet's C9, M4 (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, E16): the live run's guard under a
// cap of a few cents bounds a request by the upstream's own count of its prompt (count_tokens, which bills nothing), and
// by its bytes where the count cannot be had. And a price is for one model: a preflight served by another refuses the run.
describe('the live run’s guard: a bound from the upstream’s count, and the model its price is for', () => {
  // a Messages API that answers count_tokens (with `tokens`, or with an error where it is null) and a preflight (one
  // token's answer, not streamed) as served by `served`, and counts and refuses every other message
  async function counting(tokens: number | null, served = 'claude-test'): Promise<{ url: string; messages: number }> {
    let messages = 0;
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const answer = (status: number, body: unknown) => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(body));
        };
        const refusal = { type: 'error', error: { type: 'invalid_request_error', message: 'no' } };
        if ((req.url ?? '').startsWith('/v1/messages/count_tokens')) return tokens === null ? answer(400, refusal) : answer(200, { input_tokens: tokens });
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { max_tokens?: number; stream?: boolean };
        if (body.max_tokens === 1 && !body.stream) return answer(200, { type: 'message', model: served, content: [], usage: { input_tokens: 8, output_tokens: 1 } });
        messages += 1;
        answer(400, refusal);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    closers.push(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, get messages() { return messages; } };
  }
  const guard = async (up: { url: string }, capUsd: number, served?: RegExp) => {
    const s = await startModelStub('ok', { script: () => ({ forward: true }), forward: { url: up.url, model: 'claude-test', price: PRICE, capUsd, count: true, ...(served && { served }) } });
    closers.push(() => s.close());
    return s;
  };

  it('bounds a request by its bytes where the upstream will not count it: one its bytes put past the cap is refused, and nothing goes on', async () => {
    const up = await counting(null);
    const s = await guard(up, 0.1);
    const answer = await post(s, 100, 150_000, true);
    expect(answer.status).toBe(400);
    expect(answer.text).toContain('cap');
    expect(up.messages).toBe(0);
    expect(s.requests[0]!.answered).toBe('refused');
  });

  it('refuses every forward where its own preflight finds another model', async () => {
    const up = await counting(1_000, 'claude-haiku-4-5-20251001');
    const s = await guard(up, 0.1, /^claude-test$/);
    const answer = await post(s, 100, 1_000, true);
    expect(answer.status).toBe(400);
    expect(answer.text).toContain('claude-haiku-4-5-20251001');
    expect(up.messages).toBe(0);
    expect(s.halted()).toContain('claude-haiku-4-5-20251001');
  });
});
