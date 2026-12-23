// The page's requests (§P): the exchange carries no credential; every request that does is made only while the tab's
// own connection is proven at that moment (T28), and otherwise is not made and its caller is told so.
import { describe, expect, it, vi } from 'vitest';
import { commentLine, doneLine, seenLine } from '@shared/task-board/lines';
import { PIN_LIST } from '../../../src/renderer/src/task-board/test-support/pin';
import { ACT_WAIT_MS, createApi, UNPAIR_WAIT_MS } from './api';

const CREDENTIAL = Buffer.alloc(32, 7).toString('base64url');

const PAIRING = { id: '0a1b2c3d', credential: CREDENTIAL };

function harness(answer: () => Promise<Response> = async () => new Response(null, { status: 204 })) {
  let proven: typeof PAIRING | null = null;
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return answer();
  });
  const api = createApi({ proven: () => proven, fetch, port: '4123' });
  return { api, calls, prove: (value: typeof PAIRING | null) => void (proven = value) };
}

const json = (status: number, value: unknown) => async () => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const headersOf = (init: RequestInit) => new Headers(init.headers);

describe('pair', () => {
  it('posts the code as JSON to /api/pair with no credential, proven or not, and answers the id and credential', async () => {
    const { api, calls } = harness(json(200, { id: '0a1b2c3d', credential: CREDENTIAL }));
    expect(await api.pair('K7QF-2M9D')).toEqual({ ok: true, id: '0a1b2c3d', credential: CREDENTIAL });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/api/pair');
    expect(calls[0]!.init.method).toBe('POST');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ code: 'K7QF-2M9D' });
    expect(headersOf(calls[0]!.init).get('authorization')).toBeNull();
    expect(headersOf(calls[0]!.init).get('content-type')).toBe('application/json');
  });
});

describe('unpair', () => {
  it('makes no request while the connection is not proven, and says so', async () => {
    const { api, calls } = harness();
    expect(await api.unpair()).toEqual({ ok: false, why: 'unproven' });
    expect(calls).toEqual([]);
  });

  it('keeps its deadline while a refusal’s body is read (B4)', async () => {
    vi.useFakeTimers();
    try {
      // headers come, the body never does: only the request's own signal ends its read
      const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        const body = new ReadableStream({ start: (controller) => init?.signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError'))) });
        return new Response(body, { status: 500, headers: { 'Content-Type': 'application/json' } });
      });
      const api = createApi({ proven: () => PAIRING, fetch });
      let answered: unknown = null;
      void api.unpair(PAIRING).then((done) => void (answered = done));
      await vi.advanceTimersByTimeAsync(UNPAIR_WAIT_MS);
      expect(answered).toEqual({ ok: false, why: 'failed' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('answers a refusal or a failure as not done', async () => {
    const proven = (answer: () => Promise<Response>) => {
      const made = harness(answer);
      made.prove(PAIRING);
      return made.api;
    };
    expect(await proven(json(500, { why: 'not-saved' })).unpair()).toEqual({ ok: false, why: 'not-saved' });
    expect(await proven(async () => new Response('This browser is not paired.', { status: 401 })).unpair()).toEqual({ ok: false, why: 'failed' });
    expect(await proven(async () => Promise.reject(new TypeError('Failed to fetch'))).unpair()).toEqual({ ok: false, why: 'failed' });
  });
});

describe('the sheet’s requests (§N)', () => {
  const S = '5eed0000-0000-4000-8000-000000000019';
  const proven = (answer: () => Promise<Response>) => {
    const made = harness(answer);
    made.prove(PAIRING);
    return made;
  };

  it('makes none of them while the connection is not proven', async () => {
    const { api, calls } = harness(json(200, {}));
    expect(await api.read(S)).toEqual({ ok: false, why: 'unproven' });
    expect(await api.put(S, [])).toEqual({ ok: false, why: 'failed', message: expect.any(String) });
    await expect(api.body(S, { ref: 'a'.repeat(64) })).rejects.toThrow();
    expect(await api.upload(S, { mediaType: 'image/png', bytes: new Uint8Array([1]) })).toEqual({ ok: false, why: expect.any(String) });
    expect(calls).toEqual([]);
  });

  it('answers a read the spine could not serve, or anything not of its shape, as not read', async () => {
    expect(await proven(json(503, { why: 'refused' })).api.read(S)).toEqual({ ok: false, why: 'unavailable' });
    expect(await proven(json(200, { model: { v: 2 }, door: { known: false } })).api.read(S)).toEqual({ ok: false, why: 'failed' });
    expect(await proven(async () => Promise.reject(new TypeError('Failed to fetch'))).api.read(S)).toEqual({ ok: false, why: 'failed' });
  });

  it('settles nothing of a put cut off because the page is going (a reload): its stored Send stays in flight for the next', async () => {
    let leaving = false;
    const fetch = vi.fn(async () => {
      leaving = true; // the page went while the request was out
      throw new DOMException('The user aborted a request.', 'AbortError');
    });
    const api = createApi({ proven: () => PAIRING, fetch, leaving: () => leaving });
    const answer = await Promise.race([api.put(S, []), new Promise((done) => setTimeout(() => done('unsettled'), 50))]);
    expect(answer).toBe('unsettled');
  });

  it('answers a put that failed, a 5xx or a network failure, as failed, so the sheet offers the same lines again', async () => {
    expect(await proven(json(503, { why: 'refused' })).api.put(S, [])).toEqual({ ok: false, why: 'failed', message: expect.any(String) });
    expect(await proven(async () => Promise.reject(new TypeError('Failed to fetch'))).api.put(S, [])).toEqual({ ok: false, why: 'failed', message: expect.any(String) });
    expect(await proven(json(200, { ok: 'maybe' })).api.put(S, [])).toEqual({ ok: false, why: 'failed', message: expect.any(String) });
  });

  it('asks a body by one parameter, an upload by its name under uploads/, and reads it as text or an image’s bytes', async () => {
    const text = proven(async () => new Response('line one\n', { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }));
    expect(await text.api.body(S, { ref: 'a'.repeat(64) })).toEqual({ kind: 'text', text: 'line one\n' });
    expect(text.calls[0]!.url).toBe(`/api/sheets/${S}/body?ref=${'a'.repeat(64)}`);
    const image = proven(async () => new Response(new Uint8Array([137, 80, 78, 71]), { status: 200, headers: { 'Content-Type': 'image/png' } }));
    expect(await image.api.body(S, { upload: 'uploads/maws-0123.png' })).toEqual({ kind: 'image', mediaType: 'image/png', data: 'iVBORw==' });
    expect(image.calls[0]!.url).toBe(`/api/sheets/${S}/body?upload=maws-0123.png`);
    const gone = proven(async () => new Response('Not found.', { status: 404 }));
    expect(await gone.api.body(S, { text: 'b'.repeat(64) })).toEqual({ kind: 'gone' });
    expect(gone.calls[0]!.url).toBe(`/api/sheets/${S}/body?text=${'b'.repeat(64)}`);
    // a type that is neither text nor one of the four images is no body
    expect(await proven(async () => new Response('<svg/>', { status: 200, headers: { 'Content-Type': 'image/svg+xml' } })).api.body(S, { ref: 'a'.repeat(64) })).toEqual({ kind: 'gone' });
  });
});

describe('the board’s requests (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §9, §12)', () => {
  const KEY = '5eed0000-0000-4000-8000-00000000c001';
  const READ = { ok: true, board: PIN_LIST };
  const proven = (answer: () => Promise<Response>) => {
    const made = harness(answer);
    made.prove(PAIRING);
    return made;
  };
  const LINES = [
    doneLine({ key: KEY, task: 't1', revision: 2, text: 'logged in with account B', wake: null }),
    commentLine({ key: '5eed0000-0000-4000-8000-00000000c004', task: 't1', text: 'which account? 계정 ☃', wake: true }),
    seenLine({ key: '5eed0000-0000-4000-8000-00000000c005', task: 't1', seq: 2 }),
  ];

  it('makes none of them while the connection is not proven', async () => {
    const { api, calls } = harness(json(200, READ));
    expect(await api.board()).toEqual({ ok: false, why: 'unproven' });
    expect(await api.closed()).toEqual({ ok: false, why: 'unproven' });
    expect(await api.task('t1')).toEqual({ ok: false, why: 'unproven' });
    expect(await api.act(LINES)).toEqual({ ok: false, why: 'failed', message: expect.any(String) });
    expect(calls).toEqual([]);
  });

  it('answers an act that failed, a 5xx, a refusal in text or an answer not of its shape as failed', async () => {
    const failed = { ok: false, why: 'failed', message: expect.any(String) };
    expect(await proven(json(503, { why: 'refused' })).api.act(LINES)).toEqual(failed);
    expect(await proven(async () => new Response('Not paired.', { status: 401 })).api.act(LINES)).toEqual(failed);
    expect(await proven(async () => Promise.reject(new TypeError('Failed to fetch'))).api.act(LINES)).toEqual(failed);
    expect(await proven(json(200, { ok: 'maybe' })).api.act(LINES)).toEqual(failed);
  });

  it('gives up waiting for an act after ACT_WAIT_MS, as an answer that did not come', async () => {
    vi.useFakeTimers();
    try {
      const api = createApi({
        proven: () => PAIRING,
        fetch: vi.fn((_url: string | URL | Request, init?: RequestInit) => new Promise<Response>((_done, failed) => init?.signal?.addEventListener('abort', () => failed(new DOMException('aborted', 'AbortError'))))),
      });
      const answer = api.act(LINES);
      await vi.advanceTimersByTimeAsync(ACT_WAIT_MS - 1);
      let settled = false;
      void answer.then(() => void (settled = true));
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await answer).toEqual({ ok: false, why: 'failed', message: expect.any(String) });
    } finally {
      vi.useRealTimers();
    }
  });
});

// The Task Board's B7 (§33, §35, Y18): a task's file, fetched with the credential, its kind the service's
describe('a task’s file', () => {
  const ID = 'ab'.repeat(32);
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  const bytes = (status: number, type: string) => async () => new Response(PNG, { status, headers: { 'Content-Type': type } });

  it('answers failed unproven (asking nothing), for a 503, an answer of no kind, and a request that failed or was ended', async () => {
    const unproven = harness(bytes(200, 'image/png'));
    expect(await unproven.api.file(ID, new AbortController().signal)).toEqual({ ok: false, why: 'failed' });
    expect(unproven.calls).toEqual([]);
    for (const answer of [json(503, { why: 'failed' }), bytes(200, 'text/html'), async () => Promise.reject(new DOMException('aborted', 'AbortError'))]) {
      const { api, prove } = harness(answer);
      prove(PAIRING);
      expect(await api.file(ID, new AbortController().signal)).toEqual({ ok: false, why: 'failed' });
    }
  });
});

// The Task Board's B7 (§33, §36, Y25): a sealed frame's ticket, minted with the credential for the document the page hands
describe('a sealed frame’s ticket', () => {
  const URL_OF_FRAME = `http://sealed-frame.localhost:4123/${'A'.repeat(43)}`;
  const DOCUMENT = '<!doctype html>\n<p>a frame’s document</p>';

  it('answers failed unproven (asking nothing), for a refusal, and for an address not under the frame host’s origin at the page’s own port', async () => {
    const unproven = harness(json(200, { url: URL_OF_FRAME }));
    expect(await unproven.api.frame(DOCUMENT)).toEqual({ ok: false, why: 'failed' });
    expect(unproven.calls).toEqual([]);
    for (const answer of [json(413, { why: 'too-large' }), json(503, {}), json(200, { url: 'http://sheet.localhost:4123/x' }), json(200, { url: 'https://example.com/x' }), json(200, { url: `http://sealed-frame.localhost:4124/${'A'.repeat(43)}` }), json(200, { url: `http://sealed-frame.localhost/${'A'.repeat(43)}` }), json(200, { url: `https://sealed-frame.localhost:4123/${'A'.repeat(43)}` }), json(200, { url: `blob:http://sealed-frame.localhost:4123/${'A'.repeat(43)}` }), json(200, { url: `http://user@sealed-frame.localhost:4123/${'A'.repeat(43)}` }), json(200, { url: 'not an address' }), json(200, {}), async () => Promise.reject(new TypeError('failed'))]) {
      const { api, prove } = harness(answer);
      prove(PAIRING);
      expect(await api.frame(DOCUMENT)).toEqual({ ok: false, why: 'failed' });
    }
  });
});

// The Task Board's B7 (§33, §37, J1 b): a file staged with the credential as the body of POST /api/tasks/files
describe('a file staged', () => {
  const STAGED = { id: '4dace030c5812a646f2bca6b76c57bbf65830c68e79629b9df1024d14c7e6ad7', kind: 'image/png', bytes: 28 };
  const FILE = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: 'image/png' });

  it('answers busy for the route’s 429 and the service’s busy, too-large for a 413, and the service’s kind and full as they are', async () => {
    const cases: [() => Promise<Response>, string][] = [
      [json(429, { why: 'busy' }), 'busy'],
      [json(200, { ok: false, why: 'busy', message: 'The board was busy; try again.' }), 'busy'],
      [json(413, {}), 'too-large'],
      [json(200, { ok: false, why: 'too-large', message: 'too large' }), 'too-large'],
      [json(200, { ok: false, why: 'kind', message: 'not a kind' }), 'kind'],
      [json(200, { ok: false, why: 'full', message: 'full' }), 'full'],
      [json(200, { ok: false, why: 'old-sminos', message: 'old' }), 'failed'],
      [json(200, { ok: false, why: 'gone', message: 'gone' }), 'failed'],
      [json(503, { why: 'unavailable' }), 'failed'],
      [json(200, { ok: true, upload: 'u1' }), 'failed'],
      [json(200, { ok: true, file: { ...STAGED, kind: 'text/plain' } }), 'failed'],
      [async () => Promise.reject(new TypeError('failed')), 'failed'],
    ];
    for (const [answer, why] of cases) {
      const { api, prove } = harness(answer);
      prove(PAIRING);
      expect(await api.stage(FILE)).toMatchObject({ ok: false, why, message: expect.any(String) });
    }
  });
});
