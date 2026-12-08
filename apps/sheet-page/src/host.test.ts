// The page's SheetHost (§P; T17): what C3's components ask of a surface, answered through the page's own requests.
import { describe, expect, it, vi } from 'vitest';
import type { SheetLine } from '@shared/sheet/model';
import { createApi, type Api } from './api';
import { pageSheetHost } from './host';

const S = '5eed0000-0000-4000-8000-000000000019';

function fakeApi(overrides: Partial<Api> = {}): Api {
  return {
    pair: vi.fn(),
    unpair: vi.fn(),
    read: vi.fn(),
    put: vi.fn(async (_session: string, lines: SheetLine[]) => ({ ok: true as const, results: lines.map((line) => ({ key: line.key, state: 'queued' as const })) })),
    body: vi.fn(async () => ({ kind: 'text' as const, text: 'captured' })),
    upload: vi.fn(async () => ({ ok: true as const, path: 'uploads/maws-0123.png' })),
    frame: vi.fn(async () => ({ ok: false as const, why: 'failed' as const })),
    bodyBytes: vi.fn(async () => ({ ok: false as const, why: 'gone' as const })),
    ...overrides,
  };
}

describe('the page’s host', () => {
  it('writes as the page, with keys of its own form, each new', () => {
    const host = pageSheetHost({ api: fakeApi() });
    expect(host.by).toBe('page');
    const keys = new Set(Array.from({ length: 50 }, () => host.newKey()));
    expect(keys.size).toBe(50);
    for (const key of keys) expect(key).toMatch(/^page-[a-z2-7]{26}$/);
  });

  it('sends a Send’s lines once, through the page’s put', async () => {
    const api = fakeApi();
    const host = pageSheetHost({ api });
    const lines = [{ v: 1 as const, key: host.newKey(), kind: 'dismiss' as const, id: 'q1', by: 'page' as const }];
    expect(await host.send(S, lines)).toEqual({ ok: true, results: [{ key: lines[0]!.key, state: 'queued' }] });
    expect(api.put).toHaveBeenCalledTimes(1);
    expect(api.put).toHaveBeenCalledWith(S, lines);
  });

  it('refuses every write while the session’s model is not fresh, and asks nothing of the page’s put (B3)', async () => {
    const api = fakeApi();
    let fresh = false;
    const host = pageSheetHost({ api, writable: (session) => session === S && fresh });
    const dismiss = [{ v: 1 as const, key: host.newKey(), kind: 'dismiss' as const, id: 'q1', by: 'page' as const }];
    const takeBack = [{ v: 1 as const, key: host.newKey(), kind: 'retract' as const, target: 'page-x', by: 'page' as const }];
    expect(await host.send(S, dismiss)).toMatchObject({ ok: false, why: 'failed' });
    expect(await host.send(S, takeBack)).toMatchObject({ ok: false, why: 'failed' });
    expect(api.put).not.toHaveBeenCalled();
    fresh = true;
    expect(await host.send('5eed0000-0000-4000-8000-0000000000a2', dismiss)).toMatchObject({ ok: false, why: 'failed' }); // not the session on screen
    expect(api.put).not.toHaveBeenCalled();
    expect(await host.send(S, dismiss)).toMatchObject({ ok: true });
    expect(api.put).toHaveBeenCalledTimes(1);
  });

  it('keeps a draft editable while the model is not fresh: a pasted image is still saved (B3)', async () => {
    const api = fakeApi();
    const host = pageSheetHost({ api, writable: () => false, downscale: async () => ({ mediaType: 'image/png', data: 'AQID' }) });
    expect(await host.saveImage!(S, { mediaType: 'image/png', bytes: new Uint8Array([1]) })).toEqual({ ok: true, path: 'uploads/maws-0123.png' });
  });

  it('opens a link in a new tab with no opener and no referrer, and offers no file of the machine', () => {
    const open = vi.fn();
    const host = pageSheetHost({ api: fakeApi(), open });
    host.openLink('https://example.com/a');
    expect(open).toHaveBeenCalledWith('https://example.com/a', '_blank', 'noopener,noreferrer');
    expect(host.openFile).toBeUndefined();
  });

  it('asks a body of the page', async () => {
    const api = fakeApi();
    const host = pageSheetHost({ api });
    expect(await host.body(S, { ref: 'a'.repeat(64) })).toEqual({ kind: 'text', text: 'captured' });
    expect(api.body).toHaveBeenCalledWith(S, { ref: 'a'.repeat(64) });
  });

  it('scales a pasted image as the app does, then uploads the scaled bytes under their type', async () => {
    const api = fakeApi();
    const downscale = vi.fn(async () => ({ mediaType: 'image/jpeg', data: 'AQID', bytes: 3 }));
    const host = pageSheetHost({ api, downscale });
    expect(await host.saveImage!(S, { mediaType: 'image/webp', bytes: new Uint8Array([9, 9]) })).toEqual({ ok: true, path: 'uploads/maws-0123.png' });
    expect(downscale).toHaveBeenCalledWith(expect.any(Blob), 'image/webp');
    expect(api.upload).toHaveBeenCalledWith(S, { mediaType: 'image/jpeg', bytes: new Uint8Array([1, 2, 3]) });
  });

  it('answers an image it could not scale as not saved, and uploads nothing', async () => {
    const api = fakeApi();
    const host = pageSheetHost({ api, downscale: async () => Promise.reject(new Error('not an image')) });
    expect(await host.saveImage!(S, { mediaType: 'image/png', bytes: new Uint8Array([1]) })).toEqual({ ok: false, why: expect.any(String) });
    expect(api.upload).not.toHaveBeenCalled();
  });

  // The question sheet's C9 (E6, §I4; M2's Proves): an HTML preview's frame is a ticket the page mints with its credential
  // through the one call the board's host makes, asked again at every mount; no address is kept, and its release does nothing
  it('mints a frame’s ticket through the page’s frame call at every ask, keeps none, and answers no address where none was minted', async () => {
    const URL_OF_FRAME = `http://sealed-frame.localhost:4123/${'A'.repeat(43)}`;
    const frame = vi.fn<Api['frame']>(async () => ({ ok: true, url: URL_OF_FRAME }));
    const host = pageSheetHost({ api: fakeApi({ frame }) });
    const first = await host.frame!('<p>a mockup</p>');
    const second = await host.frame!('<p>a mockup</p>');
    expect(frame.mock.calls).toEqual([['<p>a mockup</p>'], ['<p>a mockup</p>']]);
    expect(first).toMatchObject({ ok: true, url: URL_OF_FRAME });
    expect(second).toMatchObject({ ok: true, url: URL_OF_FRAME });
    if (!first.ok) throw new Error('not framed');
    first.release();
    expect(frame).toHaveBeenCalledTimes(2); // a release asks nothing
    frame.mockResolvedValueOnce({ ok: false, why: 'failed' });
    expect(await host.frame!('<p>a mockup</p>')).toEqual({ ok: false });
  });
});

// The question sheet's C9, Track V (its MAWS plan's E6, §I4; M6's Proves): a question's file, fetched whole through the
// body route with the credential, drawn from an object URL made only once its first bytes are read as the kind asked
describe('the page’s host reads a question’s file', () => {
  const HASH = 'ab'.repeat(32);
  const MP4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 1, 2, 3, 4]);
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const PAIRING = { id: '0a1b2c3d', credential: Buffer.alloc(32, 7).toString('base64url') };
  // the page's own requests over a fetch that answers `response`
  const overFetch = (response: () => Response) => {
    const asked: string[] = [];
    const api = createApi({ proven: () => PAIRING, fetch: async (url) => (asked.push(String(url)), response()), port: '4123' });
    return { host: pageSheetHost({ api }), asked };
  };
  let made: Blob[];
  let revoked: string[];
  const spies = () => {
    made = [];
    revoked = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => (made.push(blob as Blob), `blob:page/${made.length}`));
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void revoked.push(url));
  };
  const restore = () => vi.restoreAllMocks();

  it('asks a video by its own name and a picture by its reference’s, and makes one blob: address of the bytes, typed as asked, which its release revokes', async () => {
    spies();
    try {
      const video = overFetch(() => new Response(MP4, { status: 200, headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(MP4.length) } }));
      const load = await video.host.file!(S, { sha256: HASH, kind: 'video/mp4' }, new AbortController().signal);
      expect(load).toMatchObject({ ok: true, url: 'blob:page/1' });
      expect(video.asked).toEqual([`/api/sheets/${S}/body?video=${HASH}`]);
      expect(made[0]!.type).toBe('video/mp4');
      expect(new Uint8Array(await made[0]!.arrayBuffer())).toEqual(MP4);
      if (load.ok) load.release();
      expect(revoked).toEqual(['blob:page/1']);
      const picture = overFetch(() => new Response(PNG, { status: 200, headers: { 'Content-Type': 'image/png', 'Content-Length': String(PNG.length) } }));
      expect(await picture.host.file!(S, { sha256: HASH, kind: 'image/png' }, new AbortController().signal)).toMatchObject({ ok: true, url: 'blob:page/2' });
      expect(picture.asked).toEqual([`/api/sheets/${S}/body?ref=${HASH}`]);
    } finally {
      restore();
    }
  });

  it('makes no object URL of an answer of 200 that declares video/mp4 over a body that is no MP4 (gone), nor of one that ends short of its length (failed)', async () => {
    spies();
    try {
      const declared = overFetch(() => new Response(PNG, { status: 200, headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(PNG.length) } }));
      expect(await declared.host.file!(S, { sha256: HASH, kind: 'video/mp4' }, new AbortController().signal)).toEqual({ ok: false, why: 'gone' });
      const short = overFetch(() => new Response(MP4, { status: 200, headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(MP4.length + 100) } }));
      expect(await short.host.file!(S, { sha256: HASH, kind: 'video/mp4' }, new AbortController().signal)).toEqual({ ok: false, why: 'failed' });
      const gone = overFetch(() => new Response('Not found.', { status: 404 }));
      expect(await gone.host.file!(S, { sha256: HASH, kind: 'video/mp4' }, new AbortController().signal)).toEqual({ ok: false, why: 'gone' });
      expect(made).toEqual([]);
    } finally {
      restore();
    }
  });

  it('makes no object URL for a read its signal ended, whatever arrived', async () => {
    spies();
    try {
      const ended = new AbortController();
      const bodyBytes = vi.fn<Api['bodyBytes']>(async () => {
        ended.abort();
        return { ok: true, bytes: new Blob([MP4]) };
      });
      expect(await pageSheetHost({ api: fakeApi({ bodyBytes }) }).file!(S, { sha256: HASH, kind: 'video/mp4' }, ended.signal)).toEqual({ ok: false, why: 'failed' });
      expect(bodyBytes).toHaveBeenCalledWith(S, { video: HASH }, ended.signal);
      expect(made).toEqual([]);
    } finally {
      restore();
    }
  });
});
