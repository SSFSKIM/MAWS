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
// blocks and tool calls), a promise of one (a reply the stand-in holds until the test lets it go), `{ forward }` (the
// request goes on to a real Messages API, the gateway's, and its answer comes back as it streams), or nothing (the fixed
// text). A forwarded request is sent under `forward.model` whatever the engine asked for, its usage numbers are read as
// they stream and priced (`forward.price`), and once `forward.capUsd` would be passed no request goes on: the stand-in
// answers an error instead, so a run cannot spend past its cap.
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
}

export interface ModelRequest {
  n: number; // its place among every Messages request, from 1
  at: string; // when it arrived (ISO)
  body: Record<string, unknown>;
  raw: string;
  main: boolean; // the engine's main loop (it sends the tool list), not a side request such as a title
  answered: 'fixed' | 'script' | 'forwarded' | 'refused';
  forwarded?: { model: string; servedBy: string | null; status: number; usage: StubUsage | null; costUsd: number };
  error?: string;
}

export type StubAnswer = StubTurn | Promise<StubTurn> | { forward: true } | undefined;

export interface ModelStubOptions {
  sideText?: string;
  script?: (request: ModelRequest) => StubAnswer;
  forward?: { url: string; model: string; price: StubPrice; capUsd: number; marginUsd: number };
}

export interface ModelStub {
  url: string; // http://127.0.0.1:<port>, the form MAWS_RELAY_URL admits
  requests: ModelRequest[];
  main(): ModelRequest[];
  spentUsd(): number; // what the forwarded requests cost so far, by their own usage numbers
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

/** A forwarded request's cost by its usage numbers (a prompt past 100K tokens at the long-context rates, ×5 and ×5). */
export function costOf(usage: StubUsage, price: StubPrice): number {
  const prompt = usage.input_tokens + usage.cache_creation_input_tokens + usage.cache_read_input_tokens;
  const long = prompt > 100_000 ? 5 : 1;
  return (usage.input_tokens * price.input * long + usage.output_tokens * price.output * long + usage.cache_creation_input_tokens * price.cacheWrite * long + usage.cache_read_input_tokens * price.cacheRead * long) / 1_000_000;
}

// The usage a streamed answer reports: message_start's, its output count replaced by message_delta's (cumulative)
function streamedUsage(text: string): { usage: StubUsage | null; model: string | null } {
  let usage: StubUsage | null = null;
  let model: string | null = null;
  for (const line of text.split('\n')) {
    if (!line.startsWith('data: ')) continue;
    try {
      const data = JSON.parse(line.slice(6)) as { type?: string; message?: { model?: string; usage?: Partial<StubUsage> }; usage?: Partial<StubUsage> };
      if (data.type === 'message_start' && data.message?.usage) {
        usage = { ...STUB_USAGE, output_tokens: 0, input_tokens: 0, ...data.message.usage } as StubUsage;
        model = data.message.model ?? null;
      } else if (data.type === 'message_delta' && data.usage && usage) {
        usage = { ...usage, ...Object.fromEntries(Object.entries(data.usage).filter(([, v]) => typeof v === 'number')) } as StubUsage;
      }
    } catch {
      // a line cut across chunks is read whole at the end
    }
  }
  return { usage, model };
}

export async function startModelStub(text = 'ok', opts: ModelStubOptions = {}): Promise<ModelStub> {
  const requests: ModelRequest[] = [];
  let spent = 0;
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
      if (answer !== undefined && 'forward' in answer) return forward(record, req.headers, res, () => (spent));
      if (answer === undefined) return reply(textTurn(main ? text : (opts.sideText ?? text)));
      record.answered = 'script';
      if ('then' in answer) {
        answer.then(reply, (error: unknown) => {
          record.error = String(error);
          reply(textTurn(text));
        });
        return;
      }
      return reply(answer);
    });
  });

  // A request sent on to the real Messages API under the forward's model; its answer streamed back as it arrives
  function forward(record: ModelRequest, headers: IncomingHttpHeaders, res: import('node:http').ServerResponse, spentNow: () => number): void {
    const f = opts.forward;
    const refuse = (message: string) => {
      record.answered = 'refused';
      record.error = message;
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message } }));
    };
    if (!f) return refuse('the model stub has no real model to forward to');
    if (spentNow() + f.marginUsd > f.capUsd) return refuse(`the live run's cap of US$${f.capUsd} would be passed (spent ${spentNow().toFixed(4)})`);
    const body = JSON.stringify({ ...record.body, model: f.model });
    const target = new URL('/v1/messages', f.url);
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers)) if (typeof value === 'string' && !['host', 'content-length', 'connection', 'accept-encoding'].includes(key)) out[key] = value;
    out['content-length'] = String(Buffer.byteLength(body));
    record.answered = 'forwarded';
    record.forwarded = { model: f.model, servedBy: null, status: 0, usage: null, costUsd: 0 };
    const upstream = httpRequest(target, { method: 'POST', headers: out }, (answer) => {
      record.forwarded!.status = answer.statusCode ?? 0;
      const kept: Buffer[] = [];
      res.writeHead(answer.statusCode ?? 502, Object.fromEntries(Object.entries(answer.headers).filter(([key]) => !['content-length', 'transfer-encoding', 'connection'].includes(key))) as Record<string, string>);
      answer.on('data', (chunk: Buffer) => {
        kept.push(chunk);
        res.write(chunk);
      });
      answer.on('end', () => {
        res.end();
        const whole = Buffer.concat(kept).toString('utf8');
        let usage: StubUsage | null = null;
        let servedBy: string | null = null;
        if ((answer.headers['content-type'] ?? '').includes('event-stream')) ({ usage, model: servedBy } = streamedUsage(whole));
        else {
          try {
            const parsed = JSON.parse(whole) as { usage?: StubUsage; model?: string };
            usage = parsed.usage ?? null;
            servedBy = parsed.model ?? null;
          } catch {
            // an error's body
          }
        }
        record.forwarded = { ...record.forwarded!, servedBy, usage, costUsd: usage === null ? 0 : costOf(usage, f.price) };
        spent += record.forwarded.costUsd;
        if ((answer.statusCode ?? 0) >= 400) record.error = whole.slice(0, 2_000);
      });
    });
    upstream.on('error', (error) => {
      record.error = String(error);
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'the real model could not be reached' } }));
    });
    upstream.end(body);
  }

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    main: () => requests.filter((r) => r.main),
    spentUsd: () => spent,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
