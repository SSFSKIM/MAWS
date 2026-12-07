// P4-AGG M5 (docs/doperpowers/specs/2026-10-24-plugin-aggregator-design.md, acceptance 12): a loopback stand-in for the
// relay MAWS routes a gateway session through (MAWS_RELAY_URL, src/engine-host/launch.ts), so a real engine's turn
// records what it sends the model without reaching Anthropic or spending anything. It answers the relay's health check
// (GET /api/hello), count_tokens with a fixed count, and every POST /v1/messages with one short text turn, streamed when
// asked; each Messages request's body is kept. Any other path answers 404. The shape follows
// spikes/protocol-probe/stub-api.mjs (P4-B4), reduced to the one fixed answer. Ticket 851, M5: `sideText` answers the
// engine's side requests (a title, anything that sends no tool list) instead, so a reply the page looks for is the turn's.
//
// The question sheet's C5, M6 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, M6 "Decisions"): a
// script of replies in stub-api.mjs's manner. `script` is asked for each request (`main` tells a side request) and answers one turn (text
// blocks and tool calls), a promise of one (a reply the stand-in holds until the test lets it go; the Task Board's B3 M5: or of `{ forward }`, the
// request held, then sent on), `{ forward }` (the
// request goes on to a real Messages API, the gateway's, and its answer comes back as it streams), or nothing (the fixed
// text). A forwarded request is sent under `forward.model` whatever the engine asked for, its usage numbers are read as
// they stream and priced (`forward.price`). M6's fix wave 1: none can spend past `forward.capUsd`. Before a request goes
// on, the most it can cost (`boundOf`) is reserved, and it goes on only if what was spent, what the requests in flight
// reserved and its own bound stay within the cap; otherwise the stand-in answers an error. Its answer books its cost by
// its usage numbers. An error answer books nothing (the API bills none). A success whose usage cannot be accounted (no
// usage, a stream without its final count, an answer broken off) books its whole bound, and no request goes on after it.
//
// The question sheet's C9, M4 (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, E16): the live run's guard under a
// cap of a few cents. With `forward.count` a request is bounded by the upstream's own count of its prompt (count_tokens,
// which bills nothing) with a margin, and by its bytes where the count cannot be had: an engine's prompt is a hundred
// thousand bytes or more and a third of that in tokens, so its bytes alone pass the long-context line and bound it five
// times over (a field the count does not take adds its bytes). With `forward.served` a price is held to the model it is
// for: a preflight (`preflight`, one token's answer under the forward's model, done once, by the first forward if no one
// asked first) refuses to start a run the gateway serves another model for, and an answer whose model is not that books
// its whole bound and no request goes on after it. `forward.inFlightCapUsd` caps what the requests in flight together
// are reserved at. `finish` (and `settle`, for a run that goes on) waits for what is in flight and books what is still
// out at its bound. e2e/support/sheet-live.ts's GUARD_BOUND says what the live runs' guard bounds with all of this.
import { createServer, request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';

export type StubBlock = { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> };
export interface StubTurn {
  blocks: StubBlock[];
  stop: 'end_turn' | 'tool_use';
}
export const textTurn = (text: string): StubTurn => ({ blocks: [{ type: 'text', text }], stop: 'end_turn' });
export const toolTurn = (id: string, name: string, input: Record<string, unknown>, text?: string): StubTurn => ({
  blocks: [...(text === undefined ? [] : [{ type: 'text' as const, text }]), { type: 'tool_use', id, name, input }],
  stop: 'tool_use',
});

/** Per million tokens, in US dollars: what a forwarded request's usage costs. */
export interface StubPrice {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}
export interface StubUsage {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens: number;
  cache_read_input_tokens: number;
  cache_creation?: { ephemeral_1h_input_tokens?: number }; // the part of the cache write kept an hour, at twice the input rate
}

export interface ModelRequest {
  n: number; // its place among every Messages request, from 1
  at: string; // when it arrived (ISO)
  body: Record<string, unknown>;
  raw: string;
  main: boolean; // the engine's main loop (it sends the tool list), not a side request such as a title
  answered: 'fixed' | 'script' | 'forwarded' | 'refused' | 'closed'; // closed: it came after the run's finish
  forwarded?: { model: string; servedBy: string | null; status: number; usage: StubUsage | null; boundUsd: number; boundBy: 'count' | 'bytes'; costUsd: number };
  error?: string;
}

// A promise holds the request until it settles: to a turn, answered as one, or (the Task Board's B3 M5) to { forward }, sent on then
export type StubAnswer = StubTurn | Promise<StubTurn | { forward: true }> | { forward: true } | undefined;

export interface ModelStubOptions {
  sideText?: string;
  script?: (request: ModelRequest) => StubAnswer;
  // count: bound a request by the upstream's count of its prompt; served: the models the price is for, confirmed by a
  // preflight before the first forward; inFlightCapUsd: the most the requests in flight together may be reserved at;
  // requireTool: a tool every main-loop request must offer (offersTool) to go on, else it is refused and the run halts
  forward?: { url: string; model: string; price: StubPrice; capUsd: number; count?: boolean; served?: RegExp; inFlightCapUsd?: number; requireTool?: string };
}

export interface ModelStub {
  url: string; // http://127.0.0.1:<port>, the form MAWS_RELAY_URL admits
  requests: ModelRequest[];
  main(): ModelRequest[];
  spentUsd(): number; // what the forwarded requests cost so far, by their own usage numbers (or their bound, unaccounted)
  reservedUsd(): number; // the bounds of the forwarded requests still in flight
  // before the first paid request: one token's answer under the forward's model, its cost booked; resolves the model the
  // gateway served, and rejects (and forwards nothing after) where that is not one `forward.served` admits, or its answer
  // carries no usage. Done once: with `forward.served` the first forward does it by itself, with that request's headers
  preflight(headers: Record<string, string>): Promise<string>;
  // the run's end, before its verdict and its spend are written: no request is taken after it (each is answered 503,
  // `closed`), the ones in flight are waited for up to `timeoutMs`, and any still out is booked at its bound and halts
  finish(timeoutMs: number): Promise<void>;
  // the preflight's outcome once it has an answer (or failed), for the run's record: the model served, the status
  preflighted(): { servedBy: string | null; status: number; costUsd: number; error?: string } | null;
  // the same wait and booking without closing, for a scene's end in a run that goes on
  settle(timeoutMs: number): Promise<void>;
  // why no request goes on any more (a preflight or an answer served by another model, an answer that could not be
  // accounted), or null: a run that reads it non-null has failed, whatever it showed
  halted(): string | null;
  close(): Promise<void>;
}

const event = (type: string, data: Record<string, unknown>) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
const STUB_USAGE = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };

// The SSE body of one turn, as the Messages API streams it: a text block as one text delta, a tool call's input as one
// input_json_delta (stub-api.mjs's sseOf).
function sse(id: string, model: unknown, turn: StubTurn): string {
  let out = event('message_start', { message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: STUB_USAGE } });
  turn.blocks.forEach((block, index) => {
    if (block.type === 'text') {
      out += event('content_block_start', { index, content_block: { type: 'text', text: '' } });
      out += event('content_block_delta', { index, delta: { type: 'text_delta', text: block.text } });
    } else {
      out += event('content_block_start', { index, content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} } });
      out += event('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } });
    }
    out += event('content_block_stop', { index });
  });
  out += event('message_delta', { delta: { stop_reason: turn.stop, stop_sequence: null }, usage: { output_tokens: 1 } });
  return out + event('message_stop', {});
}

const COUNTERS = ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'] as const;

/**
 * A usage as the API reported it, made whole before it is booked (the Task Board's B3 M5, round 8): input and output
 * counts given, a cache counter missing counted as none, and any counter given that is not a finite count of zero or
 * more (NaN booked from a short usage turned every cap check after it false) makes the usage unusable: null, which books
 * the request's whole bound and stops forwarding.
 */
export function usageOf(raw: unknown): StubUsage | null {
  if (raw === null || typeof raw !== 'object') return null;
  const given = raw as Record<string, unknown>;
  if (given.input_tokens === undefined || given.output_tokens === undefined) return null;
  const counts: Record<string, number> = {};
  for (const key of COUNTERS) {
    const value = given[key] === undefined ? 0 : given[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
    counts[key] = value;
  }
  const hour = (given.cache_creation as { ephemeral_1h_input_tokens?: unknown } | undefined)?.ephemeral_1h_input_tokens;
  if (hour !== undefined && (typeof hour !== 'number' || !Number.isFinite(hour) || hour < 0)) return null;
  return { ...(counts as unknown as StubUsage), ...(hour !== undefined && { cache_creation: { ephemeral_1h_input_tokens: hour } }) };
}

/** A forwarded request's cost by its usage numbers (a prompt past 100K tokens at the long-context rates, ×5 and ×5). */
export function costOf(usage: StubUsage, price: StubPrice): number {
  const prompt = usage.input_tokens + usage.cache_creation_input_tokens + usage.cache_read_input_tokens;
  const long = prompt > 100_000 ? 5 : 1;
  const hour = Math.min(usage.cache_creation?.ephemeral_1h_input_tokens ?? 0, usage.cache_creation_input_tokens);
  const write = (usage.cache_creation_input_tokens - hour) * price.cacheWrite + hour * price.input * 2;
  return (usage.input_tokens * price.input + usage.output_tokens * price.output + write + usage.cache_read_input_tokens * price.cacheRead) * long / 1_000_000;
}

const FRAMING_TOKENS = 4_096; // what the API adds around a prompt (the tool-use system text, the turns' markers), at most

/**
 * The most a request can cost before it goes on: its prompt no more tokens than its body's bytes (a token is at least a
 * byte) and the framing, each at the dearest prompt rate (an hour's cache write, twice the input rate), and its answer
 * `max_tokens` at the output rate; past 100K the long-context rates, as `costOf` prices them.
 */
export function boundOf(body: string, maxTokens: number, price: StubPrice): number {
  const prompt = Buffer.byteLength(body) + FRAMING_TOKENS;
  const long = prompt > 100_000 ? 5 : 1;
  return (prompt * Math.max(price.input * 2, price.cacheWrite, price.cacheRead) + maxTokens * price.output) * long / 1_000_000;
}

// The count's margin: count_tokens is the API's estimate, and a message may use a little more
const COUNT_MARGIN = 1.1;
const COUNT_SLACK_TOKENS = 1_024;

/** The most a request can cost, its prompt the upstream's count of it (with a margin), as `boundOf` prices a prompt. */
export function countedBoundOf(tokens: number, maxTokens: number, price: StubPrice): number {
  const prompt = Math.ceil(tokens * COUNT_MARGIN) + COUNT_SLACK_TOKENS;
  const long = prompt > 100_000 ? 5 : 1;
  return (prompt * Math.max(price.input * 2, price.cacheWrite, price.cacheRead) + maxTokens * price.output) * long / 1_000_000;
}

// The system block every request of Claude Code's opens with: a gateway may serve its models only to requests that carry
// Claude Code's identity, so the preflight carries it, with the first engine request's own headers
export const CLAUDE_CODE_IDENTITY = "You are Claude Code, Anthropic's official CLI for Claude.";

// What count_tokens takes of a Messages request
const COUNTED = ['messages', 'system', 'tools', 'tool_choice', 'thinking'] as const;
// The fields of a request that carry no prompt; any other the count does not take (an `output_config`'s schema, say) is
// bounded by its JSON's bytes, a token each
const NOT_PROMPT = new Set<string>(['model', 'max_tokens', 'stream', 'metadata', 'temperature', 'top_p', 'top_k', 'stop_sequences', 'service_tier']);

/**
 * Whether an engine's request offers `name` to the model: as a tool of its own, or by name on a line of the engine's
 * list of deferred tools (the block that says they are "available via ToolSearch"). A name the person's prompt only
 * mentions is not an offer. Read from the request alone, so a run can check it before anything is paid for.
 */
export function offersTool(body: Record<string, unknown>, name: string): boolean {
  const tools = Array.isArray(body.tools) ? (body.tools as { name?: unknown }[]) : [];
  if (tools.some((t) => t?.name === name)) return true;
  const messages = Array.isArray(body.messages) ? (body.messages as { content?: unknown }[]) : [];
  for (const m of messages) {
    const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : Array.isArray(m.content) ? (m.content as { type?: string; text?: unknown }[]) : [];
    for (const b of blocks) {
      if (b.type !== 'text' || typeof b.text !== 'string' || !b.text.includes('available via ToolSearch')) continue;
      if (b.text.split('\n').some((line) => line.trim() === name)) return true;
    }
  }
  return false;
}

/** The bytes of a request's fields that neither the count takes nor are free of prompt. */
export function uncountedBytes(body: Record<string, unknown>): number {
  let bytes = 0;
  for (const [key, value] of Object.entries(body)) if (!NOT_PROMPT.has(key) && !(COUNTED as readonly string[]).includes(key) && value !== undefined) bytes += Buffer.byteLength(JSON.stringify(value));
  return bytes;
}

/** The upstream's count of a request's prompt under `model`, or null where it gives none (an error, a timeout, a shape). */
function countOf(url: string, headers: Record<string, string>, body: Record<string, unknown>, model: string): Promise<number | null> {
  const counted = JSON.stringify({ model, ...Object.fromEntries(COUNTED.flatMap((key) => (body[key] === undefined ? [] : [[key, body[key]]]))) });
  return new Promise((resolve) => {
    const req = httpRequest(new URL('/v1/messages/count_tokens', url), { method: 'POST', headers: { ...headers, 'content-length': String(Buffer.byteLength(counted)) }, timeout: 30_000 }, (answer) => {
      const chunks: Buffer[] = [];
      answer.on('data', (chunk: Buffer) => chunks.push(chunk));
      answer.on('end', () => {
        try {
          const tokens = (JSON.parse(Buffer.concat(chunks).toString('utf8')) as { input_tokens?: unknown }).input_tokens;
          resolve(answer.statusCode === 200 && typeof tokens === 'number' && Number.isInteger(tokens) && tokens >= 0 ? tokens : null);
        } catch {
          resolve(null);
        }
      });
      answer.on('error', () => resolve(null));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
    req.end(counted);
  });
}

// The usage a streamed answer reports: message_start's, its output count replaced by message_delta's (cumulative); null
// without a message_delta, whose count is the answer's final one
function streamedUsage(text: string): { usage: StubUsage | null; model: string | null } {
  let usage: StubUsage | null = null;
  let model: string | null = null;
  let final = false;
  for (const line of text.split('\n')) {
    if (!line.startsWith('data: ')) continue;
    try {
      const data = JSON.parse(line.slice(6)) as { type?: string; message?: { model?: string; usage?: Partial<StubUsage> }; usage?: Partial<StubUsage> };
      if (data.type === 'message_start' && data.message?.usage) {
        usage = { input_tokens: 0, output_tokens: 0, ...data.message.usage } as StubUsage;
        model = data.message.model ?? null;
      } else if (data.type === 'message_delta' && data.usage && usage) {
        usage = { ...usage, ...Object.fromEntries(Object.entries(data.usage).filter(([, v]) => typeof v === 'number')) } as StubUsage;
        final = typeof data.usage.output_tokens === 'number';
      }
    } catch {
      // a line cut across chunks is read whole at the end
    }
  }
  return { usage: final ? usageOf(usage) : null, model }; // made whole, or unusable
}

export async function startModelStub(text = 'ok', opts: ModelStubOptions = {}): Promise<ModelStub> {
  const requests: ModelRequest[] = [];
  let spent = 0;
  const inFlight = new Map<number, number>(); // each forwarded request's bound, by its place, until its answer is booked
  let halted: string | null = null; // why no request goes on any more
  let closing = false; // the run's finish has begun: nothing more is taken
  let preflighted: Promise<string> | null = null; // the one preflight, once begun
  let preflightRecord: { servedBy: string | null; status: number; costUsd: number; error?: string } | null = null;
  const bookers = new Map<number, (cost: number, unaccounted: string | null) => void>(); // each in-flight request's booking
  // each forward from its admission until it is sent (then inFlight holds it), refused or given up: what a settle waits for
  const admitted = new Set<number>();
  const cut = new Set<number>(); // admitted forwards a settle gave up waiting for: refused if they reach their send
  const CUT = 'it was still being prepared when the run settled its spend, so it was not sent on';
  let preflightOut: { bound: number; booked: boolean } | null = null; // the preflight while its answer is out
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const path = (req.url ?? '').split('?')[0];
      const json = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (req.method === 'GET' && path === '/api/hello') return json(200, { ok: true });
      if (req.method === 'POST' && path === '/v1/messages/count_tokens') return json(200, { input_tokens: 1 });
      if (req.method !== 'POST' || path !== '/v1/messages') return json(404, { type: 'error', error: { type: 'not_found_error', message: 'model stub' } });
      const raw = Buffer.concat(chunks).toString('utf8');
      let body: Record<string, unknown>;
      try {
        body = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return json(400, { type: 'error', error: { type: 'invalid_request_error', message: 'not JSON' } });
      }
      const tools = Array.isArray(body.tools) ? (body.tools as { name?: unknown }[]) : [];
      const main = tools.some((t) => t?.name === 'Bash' || t?.name === 'Read');
      const record: ModelRequest = { n: requests.length + 1, at: new Date().toISOString(), body, raw, main, answered: 'fixed' };
      requests.push(record);
      const id = `msg_stub_${record.n}`;
      const reply = (turn: StubTurn) => {
        if (res.destroyed) return; // the engine gave up on it (a Stop, a kill)
        if (body.stream === true) {
          res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
          return res.end(sse(id, body.model, turn));
        }
        return json(200, { id, type: 'message', role: 'assistant', model: body.model, content: turn.blocks, stop_reason: turn.stop, stop_sequence: null, usage: STUB_USAGE });
      };
      let answer: StubAnswer;
      try {
        answer = opts.script?.(record);
      } catch (error) {
        record.error = String(error);
        answer = undefined;
      }
      if (answer !== undefined && 'forward' in answer) return forward(record, req.headers, res);
      if (answer === undefined) return reply(textTurn(main ? text : (opts.sideText ?? text)));
      record.answered = 'script';
      if ('then' in answer) {
        answer.then((settled) => {
          if (!('forward' in settled)) return reply(settled);
          if (res.destroyed || req.socket.destroyed) return void (record.error = 'the engine gave up on it while it was held, so it was not sent on');
          return forward(record, req.headers, res);
        }, (error: unknown) => {
          record.error = String(error);
          reply(textTurn(text));
        });
        return;
      }
      return reply(answer);
    });
  });

  // A request the stand-in sends nothing on for: answered an error, which the engine reads as the API's
  function refused(record: ModelRequest, res: import('node:http').ServerResponse, message: string): void {
    record.answered = 'refused';
    record.error = message;
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message } }));
  }

  // A request sent on to the real Messages API under the forward's model, its bound reserved first; its answer streamed
  // back as it arrives and booked once, when it ends or breaks off
  function forward(record: ModelRequest, headers: IncomingHttpHeaders, res: import('node:http').ServerResponse): void {
    const f = opts.forward;
    const refuse = (message: string) => refused(record, res, message);
    if (closing) return closed(record, res);
    if (!f) return refuse('the model stub has no real model to forward to');
    if (halted !== null) return refuse(`no request goes on to the real model: ${halted}`);
    if (f.requireTool !== undefined && record.main && !offersTool(record.body, f.requireTool)) {
      // the session cannot do what the run pays for (a plugin's tool that did not load): nothing is sent, nor after it
      halted = `request ${record.n} does not offer ${f.requireTool} to the model (the tool did not load), so nothing paid was sent`;
      return refuse(halted);
    }
    const maxTokens = record.body.max_tokens;
    if (typeof maxTokens !== 'number' || !Number.isInteger(maxTokens) || maxTokens <= 0) return refuse('the request names no max_tokens, so nothing bounds what it would cost');
    const body = JSON.stringify({ ...record.body, model: f.model });
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers)) if (typeof value === 'string' && !['host', 'content-length', 'connection', 'accept-encoding'].includes(key)) out[key] = value;
    // admitted: a settle waits for it from here, through its preflight and its count, until it is sent (then booked) or
    // ends unsent; send puts it in flight in the same turn, so no settle sees it in neither
    admitted.add(record.n);
    void (async () => {
      try {
        // the price holds for one model: the gateway is shown to serve it before anything is paid for
        if (f.served) {
          try {
            await preflight(out);
          } catch {
            return refuse(`no request goes on to the real model: ${halted ?? 'its preflight failed'}`);
          }
        }
        if (cut.delete(record.n)) return refuse(CUT); // a settle gave up on it during its preflight
        if (closing) return closed(record, res); // the run finished during its preflight: nothing more is asked
        if (!f.count) return send(f, record, res, body, out, boundOf(body, maxTokens, f.price), 'bytes');
        const tokens = await countOf(f.url, out, record.body, f.model);
        if (res.destroyed || res.socket?.destroyed === true) return void (record.error = 'the engine gave up on it while it was counted, so it was not sent on');
        // what the count does not take but the request carries is bounded by its bytes, a token each
        send(f, record, res, body, out, tokens === null ? boundOf(body, maxTokens, f.price) : countedBoundOf(tokens + uncountedBytes(record.body), maxTokens, f.price), tokens === null ? 'bytes' : 'count');
      } finally {
        admitted.delete(record.n);
      }
    })();
  }

  // A request that came after the run's finish: nothing is sent on, and it is not a refusal of the guard's
  function closed(record: ModelRequest, res: import('node:http').ServerResponse): void {
    record.answered = 'closed';
    res.writeHead(503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'the run has finished' } }));
  }

  // The request sent on once its bound is known: reserved first where what was spent, the reservations in flight and the
  // bound stay within the cap, and refused otherwise (checked and reserved in one turn, so two never pass on one margin)
  function send(f: NonNullable<ModelStubOptions['forward']>, record: ModelRequest, res: import('node:http').ServerResponse, body: string, out: Record<string, string>, bound: number, boundBy: 'count' | 'bytes'): void {
    const refuse = (message: string) => refused(record, res, message);
    if (cut.delete(record.n)) return refuse(CUT);
    if (closing) return closed(record, res);
    if (halted !== null) return refuse(`no request goes on to the real model: ${halted}`);
    const reserved = reservedUsd();
    // a refused request keeps its bound and how it was bounded (a dry run under a tiny cap reads both)
    record.forwarded = { model: f.model, servedBy: null, status: 0, usage: null, boundUsd: bound, boundBy, costUsd: 0 };
    if (spent + reserved + bound > f.capUsd) return refuse(`the live run's cap of US$${f.capUsd} would be passed (spent ${spent.toFixed(4)}, in flight ${reserved.toFixed(4)}, this request at most ${bound.toFixed(4)}, by its ${boundBy === 'count' ? 'counted tokens' : 'bytes'})`);
    if (f.inFlightCapUsd !== undefined && reserved + bound > f.inFlightCapUsd) return refuse(`the requests in flight together would pass their cap of US$${f.inFlightCapUsd} (in flight ${reserved.toFixed(4)}, this request at most ${bound.toFixed(4)})`);
    inFlight.set(record.n, bound);
    record.answered = 'forwarded';
    // booked once: its cost, and why nothing goes on after it when its usage could not be accounted
    const book = (cost: number, unaccounted: string | null) => {
      if (!inFlight.delete(record.n)) return;
      bookers.delete(record.n);
      spent += cost;
      record.forwarded!.costUsd = cost;
      if (unaccounted !== null) {
        halted = `request ${record.n}: ${unaccounted}; its bound of US$${bound.toFixed(4)} is booked`;
        record.error = [record.error, halted].filter(Boolean).join('; ');
      }
    };
    bookers.set(record.n, book);
    const target = new URL('/v1/messages', f.url);
    const upstream = httpRequest(target, { method: 'POST', headers: { ...out, 'content-length': String(Buffer.byteLength(body)) } }, (answer) => {
      const status = answer.statusCode ?? 0;
      record.forwarded!.status = status;
      const kept: Buffer[] = [];
      let ended = false;
      res.writeHead(status || 502, Object.fromEntries(Object.entries(answer.headers).filter(([key]) => !['content-length', 'transfer-encoding', 'connection'].includes(key))) as Record<string, string>);
      answer.on('data', (chunk: Buffer) => {
        kept.push(chunk);
        if (!res.destroyed) res.write(chunk);
      });
      answer.on('end', () => {
        ended = true;
        res.end();
        const whole = Buffer.concat(kept).toString('utf8');
        let usage: StubUsage | null = null;
        let servedBy: string | null = null;
        if ((answer.headers['content-type'] ?? '').includes('event-stream')) ({ usage, model: servedBy } = streamedUsage(whole));
        else {
          try {
            const parsed = JSON.parse(whole) as { usage?: StubUsage; model?: string };
            usage = usageOf(parsed.usage);
            servedBy = parsed.model ?? null;
          } catch {
            // an error's body
          }
        }
        record.forwarded = { ...record.forwarded!, servedBy, usage };
        if (status >= 400) {
          record.error = whole.slice(0, 2_000);
          return book(usage === null ? 0 : costOf(usage, f.price), null);
        }
        if (usage === null) return book(bound, `its answer (${status}) carried no usage that can be accounted`);
        if (f.served && (servedBy === null || !f.served.test(servedBy))) return book(bound, `its answer was served by ${servedBy ?? 'a model it does not name'}, which the price is not for`);
        book(costOf(usage, f.price), null);
      });
      answer.on('close', () => {
        if (!ended) book(bound, 'its answer broke off before its end');
        if (!res.writableEnded) res.destroy();
      });
    });
    upstream.on('error', (error: NodeJS.ErrnoException) => {
      record.error = String(error);
      // a connection never made was never billed; anything later may have been
      book(error.code === 'ECONNREFUSED' ? 0 : bound, error.code === 'ECONNREFUSED' ? null : `the real model's connection failed: ${error.message}`);
      if (res.headersSent) return void res.destroy();
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'the real model could not be reached' } }));
    });
    upstream.end(body);
  }

  // Once: the first call's preflight is every later call's answer
  function preflight(headers: Record<string, string>): Promise<string> {
    return (preflighted ??= preflightOnce(headers));
  }

  async function preflightOnce(headers: Record<string, string>): Promise<string> {
    const f = opts.forward;
    if (!f) throw new Error('the model stub has no real model to preflight');
    if (halted !== null) throw new Error(`no request goes on to the real model: ${halted}`);
    const body = JSON.stringify({ model: f.model, max_tokens: 1, system: [{ type: 'text', text: CLAUDE_CODE_IDENTITY }], messages: [{ role: 'user', content: '.' }] });
    const bound = boundOf(body, 1, f.price);
    if (spent + reservedUsd() + bound > f.capUsd) throw new Error(`the live run's cap of US$${f.capUsd} leaves no room for its preflight`);
    const before = spent;
    let answered = 0;
    const out: { bound: number; booked: boolean } = { bound, booked: false };
    preflightOut = out;
    // charged once: by its answer, or by a settle that gave up waiting for it (at its bound)
    const charge = (cost: number) => {
      if (!out.booked) spent += cost;
      out.booked = true;
    };
    const fail = (why: string): never => {
      // a 429 is the gateway's refusal to serve: the run is not run, and nothing paid goes on
      out.booked = true;
      preflightOut = null;
      halted ??= answered === 429 ? `not run: the gateway answered the preflight under ${f.model} 429 ${why}` : `the preflight under ${f.model} ${why}`;
      preflightRecord = { servedBy: null, status: answered, costUsd: spent - before, error: halted };
      throw new Error(halted);
    };
    const { status, text } = await new Promise<{ status: number; text: string }>((resolve, reject) => {
      const req = httpRequest(new URL('/v1/messages', f.url), { method: 'POST', headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', ...headers, 'content-length': String(Buffer.byteLength(body)) }, timeout: 60_000 }, (answer) => {
        const chunks: Buffer[] = [];
        answer.on('data', (chunk: Buffer) => chunks.push(chunk));
        answer.on('end', () => resolve({ status: answer.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
        answer.on('error', reject);
      });
      req.on('timeout', () => req.destroy(new Error('the preflight had no answer in 60 s')));
      req.on('error', reject);
      req.end(body);
    }).catch((error: unknown) => {
      // a connection never made was never billed; anything later may have been
      if ((error as NodeJS.ErrnoException).code !== 'ECONNREFUSED') charge(bound);
      return fail(`failed: ${String(error)}`);
    });
    answered = status;
    // an error answer is not billed, whatever its body
    if (status === 429) return fail(`(${text.slice(0, 300)})`);
    if (status >= 400) return fail(`was answered ${status}: ${text.slice(0, 500)}`);
    let parsed: { model?: unknown; usage?: unknown } = {};
    try {
      const whole: unknown = JSON.parse(text);
      if (whole !== null && typeof whole === 'object' && !Array.isArray(whole)) parsed = whole as typeof parsed;
    } catch {
      // judged below: no usage
    }
    const usage = usageOf(parsed.usage);
    if (usage === null) {
      charge(bound);
      return fail(`was answered ${status} with no usage that can be accounted; its bound is booked`);
    }
    charge(costOf(usage, f.price));
    if (preflightOut === out) preflightOut = null;
    const servedBy = typeof parsed.model === 'string' ? parsed.model : null;
    if (servedBy === null) return fail(`was answered ${status} naming no model`);
    if (f.served && !f.served.test(servedBy)) return fail(`was served by ${servedBy}, which the price is not for`);
    preflightRecord = { servedBy, status, costUsd: spent - before };
    return servedBy;
  }

  async function finish(timeoutMs: number): Promise<void> {
    closing = true;
    await settle(timeoutMs);
  }

  // Waits for every forward admitted (through its preflight and its count) and every request in flight, then books at its
  // bound what is still out: a request in flight, and the preflight; an admitted forward not yet sent is refused when it
  // reaches its send
  async function settle(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while ((admitted.size > 0 || inFlight.size > 0 || preflightOut !== null) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
    const after = `(after ${timeoutMs} ms)`;
    for (const [n, book] of [...bookers]) book(inFlight.get(n) ?? 0, `it was still in flight when the run settled its spend ${after}`);
    const pending = preflightOut;
    if (pending !== null && !pending.booked) {
      spent += pending.bound;
      pending.booked = true;
      preflightOut = null;
      halted ??= `the preflight was still out when the run settled its spend ${after}; its bound of US$${pending.bound.toFixed(4)} is booked`;
    }
    // an admitted forward not yet sent (its preflight or its count still out) is cut: refused when it reaches its send,
    // and the run's verdict fails naming it, since what it would have cost is not known
    for (const n of admitted) {
      if (cut.has(n)) continue;
      cut.add(n);
      halted ??= `request ${n} was cut: still being prepared (its preflight or its count out) when the run settled its spend ${after}`;
    }
  }

  function reservedUsd(): number {
    let sum = 0;
    for (const bound of inFlight.values()) sum += bound;
    return sum;
  }

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    main: () => requests.filter((r) => r.main),
    spentUsd: () => spent,
    reservedUsd,
    preflight,
    preflighted: () => preflightRecord,
    finish,
    settle,
    halted: () => halted,
    // a close without a finish books what is still in flight at once
    close: () =>
      new Promise((resolve) => {
        if (!closing) void finish(0);
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/**
 * The Task Board's B3 M5: one main request held at the stand-in, armed by a step that pictures the turn it belongs to,
 * then let go as `around`'s answer would have answered it (a turn, or `{ forward }`). Once `stopped()` names the run's
 * stop nothing is held or sent on: every request, and the one held when the stop came, is answered `stopText`, whether
 * the stop's own `stop()` or the step's `release()` reaches it first.
 */
export function holdOne(stopped: () => string | null, stopText = 'OK') {
  let armed = false;
  let held: { settle: (answer: StubTurn | { forward: true }) => void; reply: StubTurn | { forward: true } } | null = null;
  const letGo = (instead?: StubTurn) => {
    const h = held;
    held = null;
    h?.settle(instead ?? (stopped() === null ? h.reply : textTurn(stopText)));
  };
  return {
    around: (answer: (request: ModelRequest) => StubAnswer) => (request: ModelRequest): StubAnswer => {
      if (stopped() !== null) return textTurn(stopText);
      const reply = answer(request);
      if (!armed || !request.main || reply === undefined || 'then' in reply) return reply;
      armed = false;
      return new Promise<StubTurn | { forward: true }>((settle) => (held = { settle, reply }));
    },
    arm: () => void (armed = stopped() === null),
    get holding() {
      return held !== null;
    },
    release: () => letGo(),
    stop: () => {
      armed = false;
      letGo(textTurn(stopText));
    },
  };
}
