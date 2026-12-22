// The page's requests (§P): the exchange carries no credential; every request that does is made only while the tab's
// own connection is proven at that moment (T28), and otherwise is not made and its caller is told so.
import { describe, expect, it, vi } from 'vitest';
import { commentLine, doneLine, lineText, seenLine } from '@shared/task-board/lines';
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

  it('answers each refusal by its reason', async () => {
    expect(await harness(json(403, { why: 'wrong', left: 3 })).api.pair('X')).toEqual({ ok: false, why: 'wrong', left: 3 });
    expect(await harness(json(403, { why: 'wrong', left: 0 })).api.pair('X')).toEqual({ ok: false, why: 'wrong', left: 0 });
    expect(await harness(json(403, { why: 'expired' })).api.pair('X')).toEqual({ ok: false, why: 'expired' });
    expect(await harness(json(403, { why: 'none' })).api.pair('X')).toEqual({ ok: false, why: 'none' });
    expect(await harness(json(429, { why: 'busy' })).api.pair('X')).toEqual({ ok: false, why: 'busy' });
    expect(await harness(json(503, { why: 'not-saved' })).api.pair('X')).toEqual({ ok: false, why: 'not-saved' });
  });

  it('answers failed for anything else: a network failure, a refusal in text, an answer not of its shape', async () => {
    expect(await harness(async () => Promise.reject(new TypeError('Failed to fetch'))).api.pair('X')).toEqual({ ok: false, why: 'failed' });
    expect(await harness(async () => new Response('This request did not come from the sheet page.', { status: 403 })).api.pair('X')).toEqual({ ok: false, why: 'failed' });
    expect(await harness(json(200, { id: 'nothex!!', credential: CREDENTIAL })).api.pair('X')).toEqual({ ok: false, why: 'failed' });
    expect(await harness(json(503, { why: 'other' })).api.pair('X')).toEqual({ ok: false, why: 'failed' });
  });
});

describe('unpair', () => {
  it('makes no request while the connection is not proven, and says so', async () => {
    const { api, calls } = harness();
    expect(await api.unpair()).toEqual({ ok: false, why: 'unproven' });
    expect(calls).toEqual([]);
  });

  it('gives up waiting after UNPAIR_WAIT_MS, as an answer that did not come (B4)', async () => {
    vi.useFakeTimers();
    try {
      // a server that never answers: only the request's own signal ends it, as a browser's fetch ends at an abort
      const fetch = vi.fn((_url: string | URL | Request, init?: RequestInit) => new Promise<Response>((_, failed) => init?.signal?.addEventListener('abort', () => failed(new DOMException('aborted', 'AbortError')))));
      const api = createApi({ proven: () => PAIRING, fetch });
      let answered: unknown = null;
      void api.unpair().then((done) => void (answered = done));
      await vi.advanceTimersByTimeAsync(UNPAIR_WAIT_MS - 1);
      expect(answered).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      expect(answered).toEqual({ ok: false, why: 'failed' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('makes no request when the proven pairing is not the one asked to unpair (B4)', async () => {
    const { api, calls, prove } = harness();
    prove(PAIRING);
    expect(await api.unpair({ id: 'ffffffff', credential: PAIRING.credential })).toEqual({ ok: false, why: 'unproven' });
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

  it('posts to /api/unpair with the credential as a Bearer header once proven', async () => {
    const { api, calls, prove } = harness();
    prove(PAIRING);
    expect(await api.unpair()).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/api/unpair');
    expect(calls[0]!.init.method).toBe('POST');
    expect(headersOf(calls[0]!.init).get('authorization')).toBe(`Bearer ${CREDENTIAL}`);
    expect(calls[0]!.init.credentials).toBe('omit'); // never a cookie
  });

  it('sends the credential of the pairing the connection proved, and no other', async () => {
    const { api, calls, prove } = harness();
    const other = { id: 'ffffffff', credential: Buffer.alloc(32, 3).toString('base64url') };
    prove(other);
    await api.unpair();
    expect(headersOf(calls[0]!.init).get('authorization')).toBe(`Bearer ${other.credential}`);
  });

  it('asks at the moment of the request, not before', async () => {
    const { api, calls, prove } = harness();
    prove(PAIRING);
    await api.unpair();
    prove(null);
    expect(await api.unpair()).toEqual({ ok: false, why: 'unproven' });
    expect(calls).toHaveLength(1);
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
  const MODEL = { v: 1, session: S, seq: 3, open: [], hidden: [], sent: [], pending: [], closed: {} };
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

  it('reads a session’s model and the door’s state, with the credential, the session in the path', async () => {
    const { api, calls } = proven(json(200, { model: MODEL, door: { known: false } }));
    expect(await api.read(S)).toEqual({ ok: true, model: MODEL, door: { known: false } });
    expect(calls[0]!.url).toBe(`/api/sheets/${S}`);
    expect(calls[0]!.init.method ?? 'GET').toBe('GET');
    expect(headersOf(calls[0]!.init).get('authorization')).toBe(`Bearer ${CREDENTIAL}`);
    expect(await proven(json(200, { model: null, door: { known: true, available: true } })).api.read(S)).toEqual({ ok: true, model: null, door: { known: true, available: true } });
  });

  it('answers a read the spine could not serve, or anything not of its shape, as not read', async () => {
    expect(await proven(json(503, { why: 'refused' })).api.read(S)).toEqual({ ok: false, why: 'unavailable' });
    expect(await proven(json(200, { model: { v: 2 }, door: { known: false } })).api.read(S)).toEqual({ ok: false, why: 'failed' });
    expect(await proven(async () => Promise.reject(new TypeError('Failed to fetch'))).api.read(S)).toEqual({ ok: false, why: 'failed' });
  });

  it('puts the lines as JSON and answers the door’s result as it stands', async () => {
    const lines = [{ v: 1 as const, key: 'page-0000000000000000000000000a', kind: 'dismiss' as const, id: 'q1', by: 'page' as const }];
    const result = { ok: true, results: [{ key: lines[0]!.key, state: 'queued' }] };
    const { api, calls } = proven(json(200, result));
    expect(await api.put(S, lines)).toEqual(result);
    expect(calls[0]!.url).toBe(`/api/sheets/${S}/put`);
    expect(calls[0]!.init.method).toBe('POST');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ lines });
    expect(headersOf(calls[0]!.init).get('content-type')).toBe('application/json');
    const refused = { ok: false, why: 'refused', message: 'no such question' };
    expect(await proven(json(200, refused)).api.put(S, lines)).toEqual(refused);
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

  it('posts an image’s bytes with its type, and answers the path the service wrote', async () => {
    const { api, calls } = proven(json(200, { ok: true, path: 'uploads/maws-0123.png' }));
    expect(await api.upload(S, { mediaType: 'image/png', bytes: new Uint8Array([1, 2, 3]) })).toEqual({ ok: true, path: 'uploads/maws-0123.png' });
    expect(calls[0]!.url).toBe(`/api/sheets/${S}/uploads`);
    expect(headersOf(calls[0]!.init).get('content-type')).toBe('image/png');
    expect(new Uint8Array(calls[0]!.init.body as ArrayBuffer)).toEqual(new Uint8Array([1, 2, 3]));
    expect(await proven(json(200, { ok: false, why: 'not an image' })).api.upload(S, { mediaType: 'image/png', bytes: new Uint8Array([1]) })).toEqual({ ok: false, why: 'not an image' });
    expect(await proven(json(413, {})).api.upload(S, { mediaType: 'image/png', bytes: new Uint8Array([1]) })).toEqual({ ok: false, why: expect.any(String) });
  });
});

// The question sheet's C9, Track V (its MAWS plan's E5, §I3, §I4): a question's file, a picture by the body route's `ref=`
// and a video by its `video=`, fetched whole with the credential and its signal; its bytes are had only where the answer
// ran to the length it declared
describe('a question’s file', () => {
  const S = '5eed0000-0000-4000-8000-0000000000c9';
  const HASH = 'ab'.repeat(32);
  const MP4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 1, 2, 3, 4]);
  const answered = (status: number, body: BodyInit, headers: Record<string, string>) => async () => new Response(body, { status, headers });
  const whole = answered(200, MP4, { 'Content-Type': 'video/mp4', 'Content-Length': String(MP4.length) });

  it('GETs a video by `video=` and a picture by `ref=` with the credential and its signal, and answers the bytes whole', async () => {
    const { api, calls, prove } = harness(whole);
    prove(PAIRING);
    const signal = new AbortController().signal;
    const video = await api.bodyBytes(S, { video: HASH }, signal);
    expect(video.ok).toBe(true);
    expect(new Uint8Array(await (video as { bytes: Blob }).bytes.arrayBuffer())).toEqual(MP4);
    await api.bodyBytes(S, { ref: HASH }, signal);
    expect(calls.map((call) => [call.url, call.init.method, headersOf(call.init).get('authorization'), call.init.signal, call.init.credentials])).toEqual([
      [`/api/sheets/${S}/body?video=${HASH}`, 'GET', `Bearer ${CREDENTIAL}`, signal, 'omit'],
      [`/api/sheets/${S}/body?ref=${HASH}`, 'GET', `Bearer ${CREDENTIAL}`, signal, 'omit'],
    ]);
  });

  it('answers gone for a 404, and for a hash that is no hash, which it asks nothing for', async () => {
    const gone = harness(answered(404, 'Not found.', {}));
    gone.prove(PAIRING);
    expect(await gone.api.bodyBytes(S, { video: HASH }, new AbortController().signal)).toEqual({ ok: false, why: 'gone' });
    const { api, calls, prove } = harness(whole);
    prove(PAIRING);
    expect(await api.bodyBytes(S, { video: '../state.json' }, new AbortController().signal)).toEqual({ ok: false, why: 'gone' });
    expect(await api.bodyBytes(S, { ref: 'AB'.repeat(32) }, new AbortController().signal)).toEqual({ ok: false, why: 'gone' });
    expect(calls).toEqual([]);
  });

  it('answers failed unproven (asking nothing), for a 503, a body that ends short of its length or declares none, and a request that failed or was ended', async () => {
    const unproven = harness(whole);
    expect(await unproven.api.bodyBytes(S, { video: HASH }, new AbortController().signal)).toEqual({ ok: false, why: 'failed' });
    expect(unproven.calls).toEqual([]);
    const short = answered(200, MP4, { 'Content-Type': 'video/mp4', 'Content-Length': String(MP4.length + 1) });
    const unsaid = answered(200, MP4, { 'Content-Type': 'video/mp4' });
    for (const answer of [json(503, { why: 'failed' }), short, unsaid, async () => Promise.reject(new DOMException('aborted', 'AbortError'))]) {
      const { api, prove } = harness(answer);
      prove(PAIRING);
      expect(await api.bodyBytes(S, { video: HASH }, new AbortController().signal)).toEqual({ ok: false, why: 'failed' });
    }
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

  it('reads the snapshot, the closed tasks and one task with the credential, and passes on what the service answered', async () => {
    const board = proven(json(200, READ));
    expect(await board.api.board()).toEqual({ ok: true, read: READ });
    expect(board.calls[0]!.url).toBe('/api/tasks');
    expect(board.calls[0]!.init.method ?? 'GET').toBe('GET');
    expect(board.calls[0]!.init.credentials).toBe('omit');
    expect(board.calls[0]!.init.cache).toBe('no-store');
    expect(headersOf(board.calls[0]!.init).get('authorization')).toBe(`Bearer ${CREDENTIAL}`);
    const closed = proven(json(200, { ok: true, board: { v: 1, seq: 3, tasks: [] }, wakesMaws: true }));
    expect(await closed.api.closed()).toEqual({ ok: true, read: { ok: true, board: { v: 1, seq: 3, tasks: [] }, wakesMaws: true } });
    expect(closed.calls[0]!.url).toBe('/api/tasks/closed');
    const one = proven(json(200, { ok: true, seq: 3, task: PIN_LIST.tasks[0] }));
    expect(await one.api.task('t1')).toEqual({ ok: true, read: { ok: true, seq: 3, task: PIN_LIST.tasks[0] } });
    expect(one.calls[0]!.url).toBe('/api/tasks/t1');
    expect(await proven(json(200, { ok: true, task: null })).api.task('t9')).toEqual({ ok: true, read: { ok: true, task: null } });
    const unreadable = { ok: false, why: 'old-sminos', detail: 'The sminos on this Mac is older than the task board.' };
    expect(await proven(json(200, unreadable)).api.board()).toEqual({ ok: true, read: unreadable });
  });

  it('asks nothing for a task the address names that is no task’s id: no such task', async () => {
    const { api, calls } = proven(json(200, READ));
    for (const id of ['', 't0', 't07', 'T1', 't1 ', '../closed', 'closed']) expect(await api.task(id), id).toEqual({ ok: true, read: { ok: true, task: null } });
    expect(calls).toEqual([]);
  });

  it('answers a spine that cannot be had as unavailable, and anything else not of its shape as failed', async () => {
    expect(await proven(json(503, { why: 'refused' })).api.board()).toEqual({ ok: false, why: 'unavailable' });
    expect(await proven(json(503, { why: 'refused' })).api.task('t1')).toEqual({ ok: false, why: 'unavailable' });
    expect(await proven(async () => new Response('Not found.', { status: 404 })).api.board()).toEqual({ ok: false, why: 'failed' });
    expect(await proven(json(200, { ok: true, board: { v: 2 } })).api.closed()).toEqual({ ok: false, why: 'failed' });
    expect(await proven(json(200, { ok: true, seq: 1, task: { id: 't1' } })).api.task('t1')).toEqual({ ok: false, why: 'failed' });
    expect(await proven(async () => Promise.reject(new TypeError('Failed to fetch'))).api.board()).toEqual({ ok: false, why: 'failed' });
  });

  it('posts each line as lineText writes it, one a line, as text, and answers the door’s result as it stands', async () => {
    const result = { ok: true, verdicts: [{ v: 1, key: KEY, act: 'done', verdict: 'applied', task: 't1', revision: 2, state: 'done', outcome: 't1.1', told: 'next-start' }] };
    const { api, calls } = proven(json(200, result));
    expect(await api.act(LINES)).toEqual(result);
    expect(calls[0]!.url).toBe('/api/tasks/act');
    expect(calls[0]!.init.method).toBe('POST');
    expect(calls[0]!.init.body).toBe(LINES.map(lineText).join('\n'));
    expect(headersOf(calls[0]!.init).get('content-type')).toBe('text/plain; charset=utf-8');
    expect(headersOf(calls[0]!.init).get('authorization')).toBe(`Bearer ${CREDENTIAL}`);
    const refused = { ok: false, why: 'refused', message: 'The door took none of these.' };
    expect(await proven(json(200, refused)).api.act(LINES)).toEqual(refused);
  });

  it('sends the same line again as the same bytes', async () => {
    const { api, calls } = proven(json(200, { ok: true, verdicts: [] }));
    await api.act([LINES[1]!]);
    await api.act([{ ...LINES[1]! }]);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.init.body).toBe(calls[0]!.init.body);
    expect(calls[0]!.init.body).toBe(lineText(LINES[1]!));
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

  it('GETs /api/tasks/files/<id> with the credential and its signal, and answers the bytes under the kind the service gave', async () => {
    const { api, calls, prove } = harness(bytes(200, 'image/png'));
    prove(PAIRING);
    const signal = new AbortController().signal;
    const answer = await api.file(ID, signal);
    expect(answer).toMatchObject({ ok: true, kind: 'image/png' });
    expect(new Uint8Array(await (answer as { bytes: Blob }).bytes.arrayBuffer())).toEqual(PNG);
    expect(calls.map((call) => [call.url, call.init.method, headersOf(call.init).get('authorization'), call.init.signal, call.init.credentials])).toEqual([[`/api/tasks/files/${ID}`, 'GET', `Bearer ${CREDENTIAL}`, signal, 'omit']]);
  });

  it('answers gone for a 404 and for an id that is no file’s id, which it asks nothing for', async () => {
    const gone = harness(async () => new Response('{}', { status: 404 }));
    gone.prove(PAIRING);
    expect(await gone.api.file(ID, new AbortController().signal)).toEqual({ ok: false, why: 'gone' });
    const { api, calls, prove } = harness(bytes(200, 'image/png'));
    prove(PAIRING);
    expect(await api.file('../state.json', new AbortController().signal)).toEqual({ ok: false, why: 'gone' });
    expect(calls).toEqual([]);
  });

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

// The Task Board's B9 (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §51; J9): a linked copy, fetched
// with the credential as plain bytes, whose kind the page judges from them; the route's type is fixed, never the kind
describe('a linked copy', () => {
  const ID = 'cd'.repeat(32);
  const HTML = new TextEncoder().encode('<script>alert(1)</script>');
  const bytes = (status: number, type: string) => async () => new Response(HTML, { status, headers: { 'Content-Type': type } });

  it('GETs /api/tasks/links/<id> with the credential and its signal, and answers the bytes alone', async () => {
    const { api, calls, prove } = harness(bytes(200, 'application/octet-stream'));
    prove(PAIRING);
    const signal = new AbortController().signal;
    expect(await api.linked(ID, signal)).toEqual({ ok: true, bytes: HTML });
    expect(calls.map((call) => [call.url, call.init.method, headersOf(call.init).get('authorization'), call.init.signal, call.init.credentials])).toEqual([[`/api/tasks/links/${ID}`, 'GET', `Bearer ${CREDENTIAL}`, signal, 'omit']]);
  });

  it('answers gone for a 404 and for an id that is no copy’s id, which it asks nothing for', async () => {
    const gone = harness(async () => new Response('{}', { status: 404 }));
    gone.prove(PAIRING);
    expect(await gone.api.linked(ID, new AbortController().signal)).toEqual({ ok: false, why: 'gone' });
    const { api, calls, prove } = harness(bytes(200, 'application/octet-stream'));
    prove(PAIRING);
    for (const id of ['../state.json', ID.toUpperCase(), `${ID}.linked`]) expect(await api.linked(id, new AbortController().signal), id).toEqual({ ok: false, why: 'gone' });
    expect(calls).toEqual([]);
  });

  it('answers failed unproven (asking nothing), for a 503, an answer of another type, and a request that failed or was ended', async () => {
    const unproven = harness(bytes(200, 'application/octet-stream'));
    expect(await unproven.api.linked(ID, new AbortController().signal)).toEqual({ ok: false, why: 'failed' });
    expect(unproven.calls).toEqual([]);
    for (const answer of [json(503, { why: 'failed' }), bytes(200, 'text/html'), bytes(200, 'text/plain'), async () => Promise.reject(new DOMException('aborted', 'AbortError'))]) {
      const { api, prove } = harness(answer);
      prove(PAIRING);
      expect(await api.linked(ID, new AbortController().signal)).toEqual({ ok: false, why: 'failed' });
    }
  });
});

// The Task Board's B7 (§33, §36, Y25): a sealed frame's ticket, minted with the credential for the document the page hands
describe('a sealed frame’s ticket', () => {
  const URL_OF_FRAME = `http://sealed-frame.localhost:4123/${'A'.repeat(43)}`;
  const DOCUMENT = '<!doctype html>\n<p>a frame’s document</p>';

  it('POSTs the document to /api/frames with the credential, and answers the frame host’s address', async () => {
    const { api, calls, prove } = harness(json(200, { url: URL_OF_FRAME }));
    prove(PAIRING);
    expect(await api.frame(DOCUMENT)).toEqual({ ok: true, url: URL_OF_FRAME });
    expect(calls.map((call) => [call.url, call.init.method, headersOf(call.init).get('authorization'), call.init.body, call.init.credentials])).toEqual([['/api/frames', 'POST', `Bearer ${CREDENTIAL}`, DOCUMENT, 'omit']]);
  });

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

  it('POSTs the bytes as they were chosen to /api/tasks/files with the credential, and answers what the service staged', async () => {
    const { api, calls, prove } = harness(json(200, { ok: true, file: STAGED }));
    prove(PAIRING);
    expect(await api.stage(FILE)).toEqual({ ok: true, file: STAGED });
    expect(calls.map((call) => [call.url, call.init.method, headersOf(call.init).get('authorization'), call.init.body, call.init.credentials])).toEqual([['/api/tasks/files', 'POST', `Bearer ${CREDENTIAL}`, FILE, 'omit']]);
  });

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

  it('asks nothing unproven, nor for a file past the most a video may hold', async () => {
    const unproven = harness(json(200, { ok: true, file: STAGED }));
    expect(await unproven.api.stage(FILE)).toMatchObject({ ok: false, why: 'failed' });
    expect(unproven.calls).toEqual([]);
    const { api, calls, prove } = harness(json(200, { ok: true, file: STAGED }));
    prove(PAIRING);
    const large = { size: 64 * 1024 * 1024 + 1 } as unknown as Blob;
    expect(await api.stage(large)).toMatchObject({ ok: false, why: 'too-large' });
    expect(calls).toEqual([]);
  });
});
