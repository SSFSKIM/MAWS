// The app's sheet host reads a question's files (the question sheet's C9, Track V; docs/doperpowers/plans/
// 2026-12-06-question-sheet-c9.md E3, E6, §I4 and M6's Proves): a picture through `sheet.body`, a video through
// `sheet.file` page after page until its length is read, each page's kind and length the first's; an object URL is made
// only of bytes whose first bytes are the kind asked, within its bound. A read whose signal ends, or whose pages disagree,
// asks for nothing more and makes no URL. Another machine's session's host reads no file (M7's).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addressOf } from '@shared/machine/address';
import type { AppSessionId } from '@shared/graph/ids';
import { fakeClient } from '../../../../../test/support/fake-client';
import { OTHER_MACHINE } from '../../../../../test/support/machine';
import { A as SHOWN } from '../../test-support/panel';
import { appSheetHost } from './host';

const SESSION = '5eed0000-0000-4000-8000-0000000000c9';
const VIDEO = 'b'.repeat(64);
const PICTURE = 'a'.repeat(64);
const PAGE = 1024 * 1024; // ATTACHED_PAGE_BYTES
const MP4_HEAD = [0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]; // `....ftypisom`
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const b64 = (bytes: Uint8Array) => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};
// `size` bytes beginning with `head`, the rest a pattern
const bytesOf = (size: number, head: readonly number[]) => {
  const whole = new Uint8Array(size);
  whole.set(head);
  for (let i = head.length; i < size; i += 1) whole[i] = i % 251;
  return whole;
};
// a video served a page at a time as the service serves one, each page at most `page` bytes (a last page is shorter
// than asked, and the host reads on from where each ended); `change` alters a page's answer
const served = (whole: Uint8Array, kind = 'video/mp4', change: (input: { offset: number }) => Record<string, unknown> = () => ({}), page = PAGE) => (input: { offset: number; length: number }) => ({
  ok: true,
  kind,
  bytes: whole.length,
  content: b64(whole.subarray(input.offset, input.offset + Math.min(input.length, page))),
  ...change(input),
});

let made: Blob[];
let revoked: string[];
beforeEach(() => {
  made = [];
  revoked = [];
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => (made.push(blob as Blob), `blob:test/${made.length}`));
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void revoked.push(url));
});
afterEach(() => vi.restoreAllMocks());

const read = (host: ReturnType<typeof appSheetHost>, sha256: string, kind: 'video/mp4' | 'image/png' | 'video/webm', signal = new AbortController().signal) => host.file!(SESSION, { sha256, kind }, signal);

describe('the app’s host reads a video through sheet.file', () => {
  it('asks page after page from where the last ended, each of ATTACHED_PAGE_BYTES, until the length is read, and answers an object URL of the bytes in order, typed as asked', async () => {
    const whole = bytesOf(40, MP4_HEAD);
    const fake = fakeClient({ 'sheet.file': served(whole, 'video/mp4', () => ({}), 16) });
    const load = await read(appSheetHost(SHOWN, fake.client), VIDEO, 'video/mp4');
    expect(load).toMatchObject({ ok: true, url: 'blob:test/1' });
    expect(fake.invoked('sheet.file')).toEqual([0, 16, 32].map((offset) => ({ session: SESSION, video: VIDEO, offset, length: PAGE })));
    expect(made[0]!.type).toBe('video/mp4');
    expect(new Uint8Array(await made[0]!.arrayBuffer())).toEqual(whole);
    if (load.ok) load.release();
    expect(revoked).toEqual(['blob:test/1']);
  });

  it('answers failed, and makes no URL, for a read over three pages whose third names another length or another kind', async () => {
    const whole = bytesOf(40, MP4_HEAD);
    for (const change of [{ bytes: 41 }, { kind: 'video/webm' }]) {
      const fake = fakeClient({ 'sheet.file': served(whole, 'video/mp4', ({ offset }) => (offset === 32 ? change : {}), 16) });
      expect(await read(appSheetHost(SHOWN, fake.client), VIDEO, 'video/mp4')).toEqual({ ok: false, why: 'failed' });
      expect(fake.invoked('sheet.file')).toHaveLength(3);
    }
    expect(made).toEqual([]);
  });

  it('answers gone for bytes whose first bytes are not the kind asked, whatever kind the answer declared, and for a first page of another kind or past the bound', async () => {
    const png = fakeClient({ 'sheet.file': served(bytesOf(100, PNG_HEAD), 'video/mp4') });
    expect(await read(appSheetHost(SHOWN, png.client), VIDEO, 'video/mp4')).toEqual({ ok: false, why: 'gone' });
    const webm = fakeClient({ 'sheet.file': served(bytesOf(100, MP4_HEAD), 'video/webm') });
    expect(await read(appSheetHost(SHOWN, webm.client), VIDEO, 'video/mp4')).toEqual({ ok: false, why: 'gone' });
    const large = fakeClient({ 'sheet.file': served(bytesOf(100, MP4_HEAD), 'video/mp4', () => ({ bytes: 64 * 1024 * 1024 + 1 })) });
    expect(await read(appSheetHost(SHOWN, large.client), VIDEO, 'video/mp4')).toEqual({ ok: false, why: 'gone' });
    expect(large.invoked('sheet.file')).toHaveLength(1);
    expect(made).toEqual([]);
  });

  it('answers what the service answered for a video it has not, failed for a call the wire did not carry, and failed for a page that moves nothing', async () => {
    expect(await read(appSheetHost(SHOWN, fakeClient({ 'sheet.file': { ok: false, why: 'gone' } }).client), VIDEO, 'video/mp4')).toEqual({ ok: false, why: 'gone' });
    expect(await read(appSheetHost(SHOWN, fakeClient({ 'sheet.file': { ok: false, why: 'failed' } }).client), VIDEO, 'video/mp4')).toEqual({ ok: false, why: 'failed' });
    expect(await read(appSheetHost(SHOWN, fakeClient({ 'sheet.file': { ok: true, kind: 'video/mp4', bytes: 100, content: '' } }).client), VIDEO, 'video/mp4')).toEqual({ ok: false, why: 'failed' });
    const fake = fakeClient();
    const load = read(appSheetHost(SHOWN, fake.client), VIDEO, 'video/mp4');
    await fake.fail('sheet.file', 'no daemon', 'host_unavailable');
    expect(await load).toEqual({ ok: false, why: 'failed' });
    expect(made).toEqual([]);
  });

  it('answers failed, and makes no URL, for a later page the service refuses: gone is the first page’s word alone (§I4)', async () => {
    const whole = bytesOf(40, MP4_HEAD);
    for (const why of ['gone', 'failed']) {
      const fake = fakeClient({ 'sheet.file': served(whole, 'video/mp4', ({ offset }) => (offset === 16 ? { ok: false, why } : {}), 16) });
      expect(await read(appSheetHost(SHOWN, fake.client), VIDEO, 'video/mp4'), why).toEqual({ ok: false, why: 'failed' });
      expect(fake.invoked('sheet.file')).toHaveLength(2);
    }
    expect(made).toEqual([]);
  });

  it('asks for no further page once its signal ends, a page still out on the wire, and lets that page’s answer go: failed, no URL', async () => {
    const whole = bytesOf(40, MP4_HEAD);
    const fake = fakeClient();
    const ended = new AbortController();
    const load = read(appSheetHost(SHOWN, fake.client), VIDEO, 'video/mp4', ended.signal);
    await fake.reply('sheet.file', served(whole, 'video/mp4', () => ({}), 16)({ offset: 0, length: PAGE }));
    expect(fake.pending('sheet.file'), 'the second page, held').toBe(1);
    ended.abort();
    expect(await load).toEqual({ ok: false, why: 'failed' });
    await fake.reply('sheet.file', served(whole, 'video/mp4', () => ({}), 16)({ offset: 16, length: PAGE }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fake.invoked('sheet.file')).toHaveLength(2);
    expect(made).toEqual([]);
  });

  it('asks nothing for a read whose signal ended before it began', async () => {
    const fake = fakeClient({ 'sheet.file': served(bytesOf(20, MP4_HEAD)) });
    const ended = new AbortController();
    ended.abort();
    expect(await read(appSheetHost(SHOWN, fake.client), VIDEO, 'video/mp4', ended.signal)).toEqual({ ok: false, why: 'failed' });
    expect(fake.invoked('sheet.file')).toEqual([]);
  });
});

describe('the app’s host reads a picture through sheet.body', () => {
  it('asks the body by its hash, and answers an object URL of its bytes typed as asked', async () => {
    const png = bytesOf(68, PNG_HEAD);
    const fake = fakeClient({ 'sheet.body': { kind: 'image', mediaType: 'image/png', data: b64(png) } });
    const load = await read(appSheetHost(SHOWN, fake.client), PICTURE, 'image/png');
    expect(load).toMatchObject({ ok: true, url: 'blob:test/1' });
    expect(fake.invoked('sheet.body')).toEqual([{ session: SESSION, of: { ref: PICTURE } }]);
    expect(made[0]!.type).toBe('image/png');
    expect(new Uint8Array(await made[0]!.arrayBuffer())).toEqual(png);
    expect(fake.invoked('sheet.file')).toEqual([]);
  });

  it('answers gone for bytes that are not the kind asked, whatever type the body declared, for a text and for a body the record no longer holds; failed for a call the wire did not carry', async () => {
    const asGif = fakeClient({ 'sheet.body': { kind: 'image', mediaType: 'image/png', data: b64(bytesOf(68, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])) } });
    expect(await read(appSheetHost(SHOWN, asGif.client), PICTURE, 'image/png')).toEqual({ ok: false, why: 'gone' });
    expect(await read(appSheetHost(SHOWN, fakeClient({ 'sheet.body': { kind: 'text', text: 'not a picture' } }).client), PICTURE, 'image/png')).toEqual({ ok: false, why: 'gone' });
    expect(await read(appSheetHost(SHOWN, fakeClient({ 'sheet.body': { kind: 'gone' } }).client), PICTURE, 'image/png')).toEqual({ ok: false, why: 'gone' });
    const fake = fakeClient();
    const load = read(appSheetHost(SHOWN, fake.client), PICTURE, 'image/png');
    await fake.fail('sheet.body', 'no daemon', 'host_unavailable');
    expect(await load).toEqual({ ok: false, why: 'failed' });
    expect(made).toEqual([]);
  });

  it('lets a picture’s answer go once its signal ends: failed, no URL', async () => {
    const fake = fakeClient();
    const ended = new AbortController();
    const load = read(appSheetHost(SHOWN, fake.client), PICTURE, 'image/png', ended.signal);
    ended.abort();
    expect(await load).toEqual({ ok: false, why: 'failed' });
    await fake.reply('sheet.body', { kind: 'image', mediaType: 'image/png', data: b64(bytesOf(68, PNG_HEAD)) });
    expect(made).toEqual([]);
  });

  it('asks nothing for a read whose signal ended before it began', async () => {
    const fake = fakeClient({ 'sheet.body': { kind: 'image', mediaType: 'image/png', data: b64(bytesOf(68, PNG_HEAD)) } });
    const ended = new AbortController();
    ended.abort();
    expect(await read(appSheetHost(SHOWN, fake.client), PICTURE, 'image/png', ended.signal)).toEqual({ ok: false, why: 'failed' });
    expect(fake.invoked('sheet.body')).toEqual([]);
    expect(made).toEqual([]);
  });
});

describe('another machine’s session’s host', () => {
  it('reads no file: the card draws a picture as its chip and a video as its name (E8)', () => {
    expect(appSheetHost(addressOf(OTHER_MACHINE, 'app-elsewhere') as AppSessionId, fakeClient().client).file).toBeUndefined();
  });

  it('says that a Send may have been taken where its machine’s answer did not come, and only there (H8)', async () => {
    const sent = async (code: 'timeout' | 'host_unavailable') => {
      const fake = fakeClient();
      const answer = appSheetHost(addressOf(OTHER_MACHINE, 'app-elsewhere') as AppSessionId, fake.client).send(SESSION, []);
      await fake.fail('sheet.put', 'why', code);
      return answer;
    };
    expect(await sent('timeout')).toEqual({ ok: false, why: 'failed', message: 'why', unsure: true });
    expect(await sent('host_unavailable')).toEqual({ ok: false, why: 'failed', message: 'why' });
  });
});
