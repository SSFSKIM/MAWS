// The question sheet's C5, M6 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, M6 "Decisions"): the
// model stand-in's forward to a real Messages API cannot spend past the run's cap. Each forward reserves a bound on
// what it can cost before it goes on, the reservations in flight count against the cap, and a response whose usage
// cannot be accounted books its whole reservation and stops every forward after it.
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { CLAUDE_CODE_IDENTITY, holdOne, offersTool, startModelStub, textTurn, type ModelStub, type StubAnswer, type StubPrice, type StubTurn } from '../../e2e/support/model-stub';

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
// the preflight's answer of the counting upstream below: 8 tokens in, 1 out
const PREFLIGHT_COST = (8 * 1 + 1 * 5) / 1_000_000;
// One Messages request of a given body, answered as { status, text }
function postBody(s: ModelStub, body: Record<string, unknown>, headers: Record<string, string> = {}): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = request(`${s.url}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}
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

  it('sends nothing on for a held request whose engine gave up on it before it settled to { forward }', async () => {
    const up = await upstream();
    let release: (answer: { forward: true }) => void = () => undefined;
    const s = await startModelStub('ok', { script: () => new Promise<{ forward: true }>((resolve) => (release = resolve)), forward: { url: up.url, model: 'claude-test', price: PRICE, capUsd: 0.4 } });
    closers.push(() => s.close());
    const req = request(`${s.url}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json' } });
    req.on('error', () => undefined);
    req.end(JSON.stringify({ model: 'x', stream: true, max_tokens: 10, messages: [{ role: 'user', content: 'p' }] }));
    await until(() => s.requests.length === 1);
    req.destroy(); // the engine's Stop, or its kill
    await new Promise((r) => setTimeout(r, 200));
    release({ forward: true });
    await until(() => s.requests[0]!.error !== undefined);
    await new Promise((r) => setTimeout(r, 100));
    expect(up.arrived, 'nothing went on').toBe(0);
    expect(s.reservedUsd(), 'nothing reserved').toBe(0);
    expect(s.requests[0]!.answered).toBe('script');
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

  it.each([
    ['a counter past any number (Infinity once read)', '{"type":"message","content":[],"usage":{"input_tokens":1e400,"output_tokens":1}}'],
    ['a negative counter', '{"type":"message","content":[],"usage":{"input_tokens":10,"output_tokens":1,"cache_read_input_tokens":-5}}'],
    ['a counter that is no number', '{"type":"message","content":[],"usage":{"input_tokens":10,"output_tokens":1,"cache_creation_input_tokens":null}}'],
  ])('books the whole reservation and stops forwarding when a usage holds %s', async (_what, body) => {
    const up = await upstream();
    const s = await stub(up, 0.4);
    const first = post(s, 1_000);
    await until(() => up.arrived === 1);
    const bound = s.reservedUsd();
    up.release((res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(body);
    });
    await first;
    await until(() => s.reservedUsd() === 0);
    expect(s.spentUsd()).toBeCloseTo(bound, 12);
    expect((await post(s, 10)).status).toBe(400);
    expect(up.arrived).toBe(1);
  });

  it('books the whole reservation when a stream’s usage holds a counter that is no number', async () => {
    const up = await upstream();
    const s = await stub(up, 0.4);
    const first = post(s, 1_000);
    await until(() => up.arrived === 1);
    const bound = s.reservedUsd();
    up.release(sse({ ...USAGE, cache_read_input_tokens: -1 }, true));
    await first;
    await until(() => s.reservedUsd() === 0);
    expect(s.spentUsd()).toBeCloseTo(bound, 12);
    expect((await post(s, 10)).status).toBe(400);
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

// The question sheet's C9, M4 (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, E16): the live run's guard under a
// cap of a few cents. An engine's prompt is a hundred thousand bytes or more of JSON and a third of that in tokens, so a
// bound that takes its bytes for tokens passes the long-context line and refuses every request under such a cap. Asked
// to, the guard bounds a request by the upstream's own count of its prompt (count_tokens, which bills nothing), and by
// its bytes where the count cannot be had. And a price is for one model: an answer served by another books its whole
// bound and stops the forward.
describe('the live run’s guard: a bound from the upstream’s count, and the model its price is for', () => {
  type Counting = { url: string; counted: Record<string, unknown>[]; messages: number; preflights: number; release: (answer: (res: ServerResponse) => void) => void };
  // a Messages API that answers count_tokens at once (with `tokens`, or with an error where it is null), a preflight (one
  // token's answer, not streamed) at once as served by `served`, and holds every other message until the test releases it
  async function counting(tokens: number | null, served = 'claude-test'): Promise<Counting> {
    const waiting: ServerResponse[] = [];
    const counted: Record<string, unknown>[] = [];
    let messages = 0;
    let preflights = 0;
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        if ((req.url ?? '').startsWith('/v1/messages/count_tokens')) {
          counted.push(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>);
          res.writeHead(tokens === null ? 400 : 200, { 'content-type': 'application/json' });
          return res.end(JSON.stringify(tokens === null ? { type: 'error', error: { type: 'invalid_request_error', message: 'no' } } : { input_tokens: tokens }));
        }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { max_tokens?: number; stream?: boolean };
        if (body.max_tokens === 1 && !body.stream) {
          preflights += 1;
          res.writeHead(200, { 'content-type': 'application/json' });
          return res.end(JSON.stringify({ type: 'message', model: served, content: [], usage: { input_tokens: 8, output_tokens: 1 } }));
        }
        messages += 1;
        waiting.push(res);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    closers.push(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, counted, get messages() { return messages; }, get preflights() { return preflights; }, release: (answer) => answer(waiting.shift()!) };
  }
  const guard = async (up: { url: string }, capUsd: number, served?: RegExp, more: { inFlightCapUsd?: number; script?: () => StubAnswer } = {}) => {
    const s = await startModelStub('ok', { script: more.script ?? (() => ({ forward: true })), forward: { url: up.url, model: 'claude-test', price: PRICE, capUsd, count: true, ...(served && { served }), ...(more.inFlightCapUsd !== undefined && { inFlightCapUsd: more.inFlightCapUsd }) } });
    closers.push(() => s.close());
    return s;
  };

  it('bounds a request by the upstream’s count of its prompt: 150,000 bytes of 10,000 tokens go on under a cap their bytes would pass', async () => {
    const up = await counting(10_000);
    // by its bytes the prompt passes 100K and the bound is past US$1.5; by its count (10,000 tokens, a margin on it, at
    // US$2 an hour's cache write) and 100 tokens of answer at US$5, under US$0.03
    const s = await guard(up, 0.1);
    const answer = post(s, 100, 150_000, true);
    await until(() => up.messages === 1);
    expect(s.reservedUsd()).toBeGreaterThan((10_000 * 2 + 100 * 5) / 1_000_000);
    expect(s.reservedUsd()).toBeLessThan(0.03);
    expect(s.requests[0]!.forwarded?.boundBy).toBe('count');
    // what was counted: the forward's model and the request's messages, without its answer size or its stream
    expect(up.counted).toHaveLength(1);
    expect(up.counted[0]).toMatchObject({ model: 'claude-test', messages: [{ role: 'user', content: 'p'.repeat(150_000) }], tools: [{ name: 'Bash' }] });
    expect(up.counted[0]).not.toHaveProperty('max_tokens');
    expect(up.counted[0]).not.toHaveProperty('stream');
    up.release(sse(USAGE, true));
    expect((await answer).status).toBe(200);
    await until(() => s.reservedUsd() === 0);
    expect(s.spentUsd()).toBeCloseTo((10 * 1 + 20 * 5) / 1_000_000, 12);
  });

  it('bounds a request by its bytes where the upstream will not count it: the same prompt is refused under the same cap, and nothing goes on', async () => {
    const up = await counting(null);
    const s = await guard(up, 0.1);
    const answer = await post(s, 100, 150_000, true);
    expect(answer.status).toBe(400);
    expect(answer.text).toContain('cap');
    expect(up.messages).toBe(0);
    expect(s.requests[0]!.answered).toBe('refused');
  });

  it('books the whole bound and forwards nothing more when an answer was served by a model its price is not for', async () => {
    const up = await counting(1_000, 'claude-other'); // the preflight served as the price's model, the answer not
    const s = await guard(up, 0.1, /^claude-other$/);
    const first = post(s, 100, 1_000, true);
    await until(() => up.messages === 1);
    const bound = s.reservedUsd();
    up.release(sse(USAGE, true)); // its message_start names claude-test
    await first;
    await until(() => s.reservedUsd() === 0);
    expect(s.spentUsd()).toBeCloseTo(bound + PREFLIGHT_COST, 12);
    expect(s.requests[0]!.error).toContain('claude-test');
    expect(s.halted(), 'the run reads the mismatch as its failure').toContain('claude-test');
    const second = await post(s, 100, 1_000, true);
    expect(second.status).toBe(400);
    expect(up.messages).toBe(1);
  });

  it('keeps a refused request’s bound and how it was bounded, so a dry run under a tiny cap shows both', async () => {
    const up = await counting(10_000);
    const s = await guard(up, 0.000_1);
    const answer = await post(s, 100, 150_000, true);
    expect(answer.status).toBe(400);
    expect(up.messages).toBe(0);
    expect(s.requests[0]!.answered).toBe('refused');
    expect(s.requests[0]!.forwarded).toMatchObject({ boundBy: 'count', costUsd: 0 });
    expect(s.requests[0]!.forwarded!.boundUsd).toBeGreaterThan(0.000_1);
  });

  // A preflight before the first paid request: one request of one token's answer, under the forward's model, whose
  // answer names the model the gateway serves for it; the run starts only if that is the model the price is for
  async function serving(model: string): Promise<{ url: string; asked: Record<string, unknown>[]; headers: IncomingMessage['headers'][] }> {
    const asked: Record<string, unknown>[] = [];
    const headers: IncomingMessage['headers'][] = [];
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        asked.push(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>);
        headers.push(req.headers);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ type: 'message', model, content: [{ type: 'text', text: '.' }], usage: { input_tokens: 8, output_tokens: 1 } }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    closers.push(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked, headers };
  }

  it('starts a run only once a preflight shows the gateway serves the forward’s model the price is for, and books its cost', async () => {
    const up = await serving('claude-test-20261201');
    const s = await guard(up, 0.1, /^claude-test(?![0-9])/);
    expect(await s.preflight({ authorization: 'Bearer marker' })).toBe('claude-test-20261201');
    expect(up.asked[0]).toMatchObject({ model: 'claude-test', max_tokens: 1 });
    expect(up.asked[0]).not.toHaveProperty('stream');
    expect(up.headers[0]!.authorization).toBe('Bearer marker');
    expect(s.spentUsd()).toBeCloseTo((8 * 1 + 1 * 5) / 1_000_000, 12);
  });

  it('preflights by itself before its first forward, once, and not at all for a run that forwards nothing', async () => {
    const up = await counting(1_000);
    const scripted = await guard(up, 0.1, /^claude-test$/, { script: () => textTurn('scripted') });
    expect((await post(scripted, 100, 1_000, true)).status).toBe(200);
    expect(up.preflights, 'a scripted answer pays nothing').toBe(0);
    const s = await guard(up, 0.1, /^claude-test$/);
    const first = post(s, 100, 1_000, true);
    const second = post(s, 100, 1_000, true);
    await until(() => up.messages === 2);
    expect(up.preflights, 'one preflight, before the first forward').toBe(1);
    expect(s.spentUsd()).toBeCloseTo(PREFLIGHT_COST, 12);
    up.release(sse(USAGE, true));
    up.release(sse(USAGE, true));
    await Promise.all([first, second]);
  });

  it('sends its own preflight as the engine sends: the first request’s headers and Claude Code’s system block, one token of answer', async () => {
    const up = await serving('claude-test');
    const s = await guard(up, 0.1, /^claude-test$/);
    const engine = { authorization: 'Bearer marker', 'anthropic-beta': 'claude-code-20250219,oauth-2025-04-20', 'anthropic-version': '2023-06-01', 'user-agent': 'claude-cli/2.1.312' };
    await postBody(s, { model: 'x', stream: true, max_tokens: 100, tools: [{ name: 'Bash' }], system: [{ type: 'text', text: 'You are Claude Code, Anthropic’s official CLI for Claude.' }, { type: 'text', text: 'a long prompt' }], messages: [{ role: 'user', content: 'hi' }] }, engine);
    await until(() => up.asked.length >= 2);
    expect(up.asked[0]).toMatchObject({ model: 'claude-test', max_tokens: 1, system: [{ type: 'text', text: CLAUDE_CODE_IDENTITY }] });
    expect(up.asked[0]).not.toHaveProperty('stream');
    expect(up.headers[0]).toMatchObject(engine);
    expect(s.preflighted()).toMatchObject({ servedBy: 'claude-test', status: 200 });
  });

  it('names a preflight the gateway answers 429 as a run not run, and sends nothing paid', async () => {
    const limited = createServer((req: IncomingMessage, res: ServerResponse) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(429, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'Error' } }));
      });
    });
    await new Promise<void>((resolve) => limited.listen(0, '127.0.0.1', resolve));
    closers.push(() => new Promise<void>((resolve) => { limited.closeAllConnections(); limited.close(() => resolve()); }));
    const s = await guard({ url: `http://127.0.0.1:${(limited.address() as AddressInfo).port}` }, 0.1, /^claude-test$/);
    const answer = await post(s, 100, 1_000, true);
    expect(answer.status).toBe(400);
    expect(s.halted()).toMatch(/^not run: .*429/);
    expect(s.spentUsd(), 'a 429 bills nothing').toBe(0);
    expect(s.preflighted()).toMatchObject({ servedBy: null, status: 429 });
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

  it('holds the requests in flight together to its in-flight cap: one is admitted up to it, the next refused past it', async () => {
    const up = await counting(1_000);
    // 1,000 tokens counted: (1,100 + 1,024) at US$2 and 100 of answer at US$5, about US$0.0047 a request
    const s = await guard(up, 1, undefined, { inFlightCapUsd: 0.01 });
    const first = post(s, 100, 1_000, true);
    const second = post(s, 100, 1_000, true);
    await until(() => up.messages === 2);
    expect(s.reservedUsd()).toBeLessThanOrEqual(0.01);
    const third = await post(s, 100, 1_000, true);
    expect(third.status, 'a third would pass the in-flight cap').toBe(400);
    expect(third.text).toContain('in flight');
    expect(up.messages).toBe(2);
    up.release(sse(USAGE, true));
    up.release(sse(USAGE, true));
    await Promise.all([first, second]);
  });

  it('bounds what the count does not take by its bytes: a field the request forwards outside the counted set raises its bound', async () => {
    const up = await counting(1_000);
    const s = await guard(up, 1);
    const plain = post(s, 100, 1_000, true);
    await until(() => up.messages === 1);
    const without = s.requests[0]!.forwarded!.boundUsd;
    const big = postBody(s, { model: 'x', stream: true, max_tokens: 100, tools: [{ name: 'Bash' }], messages: [{ role: 'user', content: 'p' }], output_config: { format: { schema: 'q'.repeat(50_000) } } });
    await until(() => up.messages === 2);
    expect(up.counted[1]).not.toHaveProperty('output_config');
    expect(s.requests[1]!.forwarded!.boundUsd - without, 'its 50,000 bytes as tokens at US$2').toBeGreaterThanOrEqual((50_000 * 2) / 1_000_000);
    up.release(sse(USAGE, true));
    up.release(sse(USAGE, true));
    await Promise.all([plain, big]);
  });

  it('at its finish takes nothing more, waits for what is in flight, and books what is still out at its bound, halting', async () => {
    const up = await counting(1_000);
    const s = await guard(up, 1);
    const settled = post(s, 100, 1_000, true);
    const late = post(s, 100, 1_000, true);
    await until(() => up.messages === 2);
    const bound = s.reservedUsd() / 2;
    const finishing = s.finish(300);
    up.release(sse(USAGE, true)); // one settles within the wait
    const after = await post(s, 100, 1_000, true);
    expect(after.status, 'nothing is taken once the run finishes').toBe(503);
    expect(s.requests[2]!.answered).toBe('closed');
    await finishing;
    await settled;
    expect(s.reservedUsd()).toBe(0);
    expect(s.spentUsd()).toBeCloseTo((10 * 1 + 20 * 5) / 1_000_000 + bound, 12);
    expect(s.halted()).toContain('in flight');
    up.release(sse(USAGE, true));
    await late;
  });

  // A Messages API whose preflight answer and count each wait until the test lets them go (or not at all), and whose
  // other messages are answered at once
  async function slow(): Promise<{ url: string; preflight: () => void; count: () => void; preflights: number }> {
    const held: { preflight: (() => void)[]; count: (() => void)[] } = { preflight: [], count: [] };
    let preflights = 0;
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const json = (body: unknown) => {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(body));
        };
        if ((req.url ?? '').startsWith('/v1/messages/count_tokens')) return void held.count.push(() => json({ input_tokens: 1_000 }));
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { max_tokens?: number; stream?: boolean };
        if (body.max_tokens === 1 && !body.stream) {
          preflights += 1;
          return void held.preflight.push(() => json({ type: 'message', model: 'claude-test', content: [], usage: { input_tokens: 8, output_tokens: 1 } }));
        }
        sse(USAGE, true)(res);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    closers.push(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, preflight: () => held.preflight.shift()?.(), count: () => held.count.shift()?.(), get preflights() { return preflights; } };
  }

  it('settles a forward from its admission: a finish during its paid preflight books the preflight at its bound, once', async () => {
    const up = await slow();
    const s = await guard(up, 0.1, /^claude-test$/);
    const answer = post(s, 100, 1_000, true);
    await until(() => up.preflights === 1);
    await s.finish(100);
    expect(s.spentUsd(), 'the preflight still out is booked at its bound').toBeGreaterThan(PREFLIGHT_COST);
    expect(s.halted()).toContain('preflight');
    const booked = s.spentUsd();
    up.preflight(); // its answer comes after the finish: booked already
    await answer;
    await new Promise((r) => setTimeout(r, 50));
    expect(s.spentUsd()).toBe(booked);
  });

  it('settles a forward from its admission: a settle while it is counted waits for it to be sent and booked', async () => {
    const up = await slow();
    const s = await guard(up, 0.1);
    const answer = post(s, 100, 1_000, true);
    await until(() => s.requests.length === 1);
    setTimeout(() => up.count(), 100);
    await s.settle(5_000);
    expect(s.requests[0]!.answered).toBe('forwarded');
    expect(s.spentUsd(), 'its answer booked before the settle returned').toBeCloseTo((10 * 1 + 20 * 5) / 1_000_000, 12);
    expect(s.halted()).toBeNull();
    await answer;
  });

  // the re-review: a settle that gives up on a forward still being counted cuts it, and the verdict fails naming it;
  // its count returning after the run's finish began is refused at its send, never read as closed
  it('settles a forward from its admission: a settle that times out while it is counted cuts it, halting the run by its name; after a finish its send is refused, not closed', async () => {
    const up = await slow();
    const s = await guard(up, 0.1);
    const answer = post(s, 100, 1_000, true);
    await until(() => s.requests.length === 1);
    await s.settle(50);
    expect(s.halted(), 'the verdict fails, naming the request cut').toMatch(/request 1\b.*cut/);
    const finishing = s.finish(50);
    up.count();
    expect((await answer).status).toBe(400);
    await finishing;
    expect(s.requests[0]!.answered).toBe('refused');
    expect(s.requests[0]!.error).toMatch(/settled its spend/);
    expect(s.spentUsd(), 'nothing of it was sent').toBe(0);
  });

  it('reads a preflight answered with a JSON null: a 429 is still not run, a 200 books its bound for want of usage', async () => {
    const answering = (status: number) => createServer((req: IncomingMessage, res: ServerResponse) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end('null');
      });
    });
    const limited = answering(429);
    const ok = answering(200);
    for (const server of [limited, ok]) {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      closers.push(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
    }
    const a = await guard({ url: `http://127.0.0.1:${(limited.address() as AddressInfo).port}` }, 0.1, /^claude-test$/);
    await expect(a.preflight({})).rejects.toThrow(/^not run: .*429/);
    expect(a.spentUsd()).toBe(0);
    const b = await guard({ url: `http://127.0.0.1:${(ok.address() as AddressInfo).port}` }, 0.1, /^claude-test$/);
    await expect(b.preflight({})).rejects.toThrow(/usage/);
    expect(b.spentUsd()).toBeGreaterThan(0);
  });

  it('fails a preflight whose answer carries no usage, and books a preflight sent but broken off, halting both', async () => {
    const noUsage = createServer((req: IncomingMessage, res: ServerResponse) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ type: 'message', model: 'claude-test', content: [] }));
      });
    });
    const broken = createServer((req: IncomingMessage) => {
      req.resume();
      req.on('end', () => req.socket.destroy());
    });
    for (const server of [noUsage, broken]) {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      closers.push(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
    }
    const a = await guard({ url: `http://127.0.0.1:${(noUsage.address() as AddressInfo).port}` }, 0.1, /^claude-test$/);
    await expect(a.preflight({})).rejects.toThrow(/usage/);
    expect(a.halted()).toContain('usage');
    const b = await guard({ url: `http://127.0.0.1:${(broken.address() as AddressInfo).port}` }, 0.1, /^claude-test$/);
    await expect(b.preflight({})).rejects.toThrow();
    expect(b.spentUsd(), 'sent, so it may have been billed: its bound booked').toBeGreaterThan(0);
    expect(b.halted()).not.toBeNull();
  });

  it('refuses to start where the preflight’s answer names another model, and forwards nothing after it', async () => {
    const up = await serving('claude-haiku-4-5-20251001');
    const s = await guard(up, 0.1, /^claude-test(?![0-9])/);
    expect(s.halted()).toBeNull();
    await expect(s.preflight({})).rejects.toThrow(/claude-haiku-4-5-20251001/);
    expect(s.halted()).toContain('claude-haiku-4-5-20251001');
    const answer = await post(s, 100, 1_000, true);
    expect(answer.status).toBe(400);
    expect(answer.text).toContain('claude-haiku-4-5-20251001');
    expect(up.asked).toHaveLength(1);
  });
});

// The question sheet's C9: before a paid prompt, whether the engine's request offers the sheet's tool, read from the
// request alone (no model): as a tool of its own, or by name in the engine's list of deferred tools; a name the person's
// prompt only mentions is not an offer
describe('whether a request offers a tool', () => {
  const deferred = (names: string[]) => ({ role: 'user', content: [{ type: 'text', text: `<system-reminder>\nThe following deferred tools are now available via ToolSearch. Their schemas are NOT loaded.\n${names.join('\n')}\n</system-reminder>` }] });
  it('finds a tool offered whole or by name among the deferred, and not one the prompt only names', () => {
    expect(offersTool({ tools: [{ name: 'mcp__sminos__AskUserQuestion' }], messages: [] }, 'mcp__sminos__AskUserQuestion')).toBe(true);
    expect(offersTool({ tools: [{ name: 'Bash' }], messages: [deferred(['CronCreate', 'mcp__sminos__AskUserQuestion', 'mcp__maws__show_pane'])] }, 'mcp__sminos__AskUserQuestion')).toBe(true);
    const prompt = { role: 'user', content: 'Use the tool mcp__sminos__AskUserQuestion exactly once' };
    expect(offersTool({ tools: [{ name: 'AskUserQuestion' }], messages: [deferred(['CronCreate', 'mcp__maws__show_pane']), prompt] }, 'mcp__sminos__AskUserQuestion')).toBe(false);
    expect(offersTool({ messages: [] }, 'mcp__sminos__AskUserQuestion')).toBe(false);
  });

  it('refuses a main-loop request that does not offer the tool a guard requires, halting, before anything is paid for', async () => {
    const up = await upstream();
    const s = await startModelStub('ok', { script: () => ({ forward: true }), forward: { url: up.url, model: 'claude-test', price: PRICE, capUsd: 0.1, requireTool: 'mcp__sminos__AskUserQuestion' } });
    closers.push(() => s.close());
    const answer = await post(s, 100, 1_000, true); // its tools: Bash alone
    expect(answer.status).toBe(400);
    expect(answer.text).toContain('mcp__sminos__AskUserQuestion');
    expect(s.halted()).toContain('does not offer');
    expect(up.arrived).toBe(0);
    expect(s.spentUsd()).toBe(0);
  });
});

// The Task Board's B3 M5: the run's one held request, armed by the step that pictures the turn it belongs to. Once the
// run stops nothing is held or sent on, whichever way the stop and the hold meet.
describe('the run’s one held request', () => {
  const forwarding = async (stopped: () => string | null) => {
    const up = await upstream();
    const hold = holdOne(stopped);
    const s = await startModelStub('ok', { script: hold.around(() => ({ forward: true })), forward: { url: up.url, model: 'claude-test', price: PRICE, capUsd: 0.4 } });
    closers.push(() => s.close());
    return { up, hold, s };
  };

  it('holds the one main request it was armed for, and lets it go as it would have gone', async () => {
    const { up, hold, s } = await forwarding(() => null);
    const unarmed = post(s, 10, 10, true);
    await until(() => up.arrived === 1); // unarmed: not held
    expect(hold.holding).toBe(false);
    up.release(sse(USAGE, true));
    await unarmed;
    hold.arm();
    const side = post(s, 10, 10); // a side request is never held
    await until(() => up.arrived === 2);
    up.release(sse(USAGE, true));
    await side;
    const answer = post(s, 10, 10, true);
    await until(() => hold.holding);
    await new Promise((r) => setTimeout(r, 100));
    expect(up.arrived, 'held: nothing went on').toBe(2);
    hold.release();
    expect(hold.holding).toBe(false);
    await until(() => up.arrived === 3);
    up.release(sse(USAGE, true));
    expect((await answer).status).toBe(200);
  });

  it('answers the request it holds with the stop’s text when the run stops, never sending it on', async () => {
    let stopping: string | null = null;
    const { up, hold, s } = await forwarding(() => stopping);
    hold.arm();
    const answer = post(s, 10, 10, true);
    await until(() => hold.holding);
    stopping = 'the deadline';
    hold.stop();
    const { status, text } = await answer;
    expect(status).toBe(200);
    expect(text).toContain('OK');
    expect(hold.holding).toBe(false);
    hold.release(); // a step's own release after the stop finds nothing
    expect(up.arrived).toBe(0);
    expect(s.reservedUsd()).toBe(0);
  });

  it('answers with the stop’s text, not as it would have gone, a release that comes after the stop', async () => {
    let stopping: string | null = null;
    const { up, hold, s } = await forwarding(() => stopping);
    hold.arm();
    const answer = post(s, 10, 10, true);
    await until(() => hold.holding);
    stopping = 'the deadline'; // the stop seen, its own cancel not yet run: the step's release races it
    hold.release();
    const { status, text } = await answer;
    expect(status).toBe(200);
    expect(text).toContain('OK');
    expect(up.arrived).toBe(0);
  });

  it('holds nothing and sends nothing on once the run stopped, armed before the stop or after it', async () => {
    let stopping: string | null = null;
    const { up, hold, s } = await forwarding(() => stopping);
    hold.arm(); // armed, and no request reached it before the stop
    stopping = 'the run is ending';
    hold.stop();
    hold.arm();
    const late = await post(s, 10, 10, true); // a request that reaches the stand-in in the teardown
    expect(late.status).toBe(200);
    expect(late.text).toContain('OK');
    expect(hold.holding).toBe(false);
    expect(up.arrived).toBe(0);
    expect(s.requests[0]!.answered).toBe('script');
  });

  it('lets a scripted turn go as scripted, unchanged', async () => {
    const hold = holdOne(() => null);
    const s = await startModelStub('ok', { script: hold.around(() => textTurn('scripted reply')) });
    closers.push(() => s.close());
    hold.arm();
    const answer = post(s, 10, 10, true);
    await until(() => hold.holding);
    hold.release();
    expect((await answer).text).toContain('scripted reply');
  });
});

// perf-under-load M16 (e2e/release-cost.spec.ts): the prefix of a request is compared byte for byte, so the stand-in
// keeps each body exactly as it arrived and its parse in the engine's key order, and tells the main loop's requests
// (the tool list) from a side request.
describe('the model stand-in’s record of each request', () => {
  it('keeps the body as sent, its parse in the sender’s key order, and whether it is the main loop’s', async () => {
    const s = await startModelStub('ok');
    closers.push(() => s.close());
    const send = (raw: string) => fetch(`${s.url}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw }).then((r) => r.text());
    const main = '{"tools":[{"name":"mcp__beta__annotate","input_schema":{}},{"name":"Bash","input_schema":{}}],  "system":[{"type":"text","text":"é ⟨1⟩","cache_control":{"type":"ephemeral","ttl":"1h"}}],"messages":[{"role":"user","content":"hi"}],"model":"m","stream":false}';
    const side = '{"model":"m","messages":[{"role":"user","content":"a title"}],"max_tokens":10}';
    await send(main);
    await send(side);
    expect(s.requests.map((r) => [r.n, r.main, r.raw])).toEqual([[1, true, main], [2, false, side]]);
    expect(Object.keys(s.requests[0]!.body)).toEqual(['tools', 'system', 'messages', 'model', 'stream']);
    expect(JSON.stringify(s.requests[0]!.body.tools)).toBe('[{"name":"mcp__beta__annotate","input_schema":{}},{"name":"Bash","input_schema":{}}]');
    expect(s.main().map((r) => r.n)).toEqual([1]);
  });
});
