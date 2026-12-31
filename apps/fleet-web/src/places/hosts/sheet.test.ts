// One machine's sheet host over the store (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7; the hosted
// store's H7, Z7): what it makes, uploads and reads, against a copy and acts a test holds. A press to the hub is
// test/hosts.test.ts's.
import { describe, expect, it } from 'vitest';
import type { Hex64, StoreBytes, StoreRead } from 'org-protocol';
import { pressUploadName, questionBody, type QuestionPressLine } from '@shared/sheet/store';
import type { SheetShown } from '@shared/sheet/store-host';
import { pinModel } from '../../../../../src/renderer/src/sheet/test-support/pin';
import { StoreRefused } from '@shared/store-client/client';
import type { CopiedPress } from '@shared/store-client/copy';
import { questionPress, referenceAt } from '@shared/store-client/hosts/sheet';
import { sheetPresses, storeSheetHost } from './surface';

const M = 'm-0123456789abcdef';
const SHA = 'c'.repeat(64);
const SHOWN: SheetShown = { keeper: 'keeper-session', keeperGen: 3, questions: { q1: { revision: 1, digest: 'd'.repeat(64) } } };

/** The pin's `references` sheet as a record of the store, its envelope naming each reference's bytes, or those given. */
function sheetRecord(bytes?: StoreBytes[]): { read: StoreRead; ref: string } {
  const model = pinModel('references', 'before')!;
  const body = questionBody(model, model.session, Object.fromEntries(model.open.map((q) => [q.id, 'a'.repeat(64)])));
  const refs = model.open.flatMap((q) => q.references);
  const named = bytes ?? refs.map((r) => ({ sha256: r.sha256, size: r.bytes, type: 'application/octet-stream' }));
  return { read: { envelope: { v: 1, kind: 'question', id: model.session, whose: { of: 'machine' }, lapses: null, bytes: named }, body, digest: 'e'.repeat(64) }, ref: refs[0]!.sha256 };
}

function rig(records: StoreRead[] = []) {
  const state = { fetched: [] as unknown[], fetch: async (): Promise<Uint8Array> => new Uint8Array([1]), uploaded: [] as Uint8Array[], upload: async (bytes: Uint8Array) => (state.uploaded.push(bytes), SHA as Hex64) };
  const host = storeSheetHost({
    machine: M,
    copy: { records: (machine, kind) => (machine === M && kind === 'question' ? records : []), presses: () => [], machines: () => [], ask: () => {}, subscribe: () => () => {}, bytesUrl: (...at) => at.join('/') },
    scale: async (blob, mediaType) => ({ mediaType, data: btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer()))), bytes: blob.size }),
    acts: {
      press: async () => ({ sent: 'recorded', press: 'press-0001' }),
      again: () => {},
      cancelPress: async (_m, key) => ({ key, state: 'handed' }),
      upload: (_m, bytes) => state.upload(bytes),
    },
    client: { fileBytes: (...args) => (state.fetched.push(args), state.fetch()) },
    frames: { frame: async () => ({ ok: false }) },
    log: () => {},
  });
  return { state, host };
}

describe('a store’s sheet host', () => {
  it('makes a Send’s press: kind question, its storage session, bound to the keeper the sheet drew, the lines as signed, the hashes of their pictures once each', () => {
    const image = pressUploadName(SHA, 'image/png');
    const lines: QuestionPressLine[] = [
      { v: 1, key: 'line-0001', kind: 'answer', id: 'q1', revision: 1, picks: ['a'], images: [image], bound: { id: 'q1', revision: 1, digest: 'd'.repeat(64) } },
      { v: 1, key: 'line-0002', kind: 'retract', target: 'line-0000', images: [image] },
    ];
    expect(questionPress(M, 'storage-session', lines, SHOWN)).toEqual({ machine: M, kind: 'question', record: 'storage-session', bound: { keeper: 'keeper-session', keeperGen: 3 }, lines, bytes: [SHA] });
  });

  it('saves a pasted image by uploading it, under the store’s upload name; and says why where the upload was refused', async () => {
    const { state, host } = rig();
    const bytes = new Uint8Array([1, 2, 3]);
    expect(await host.saveImage!('s', { mediaType: 'image/webp', bytes })).toEqual({ ok: true, path: pressUploadName(SHA, 'image/webp') });
    expect(state.uploaded).toEqual([bytes]);
    state.upload = async () => {
      throw new StoreRefused(409, 'not-wanted', undefined, undefined, 'the machine has been silent thirty days');
    };
    expect(await host.saveImage!('s', { mediaType: 'image/webp', bytes })).toEqual({ ok: false, why: 'the machine has been silent thirty days' });
  });

  it('finds a reference among the record’s open questions where the envelope names its bytes; none for another session, bytes not named, or a body that does not read', () => {
    const { read, ref } = sheetRecord();
    expect(referenceAt([read], read.envelope.id, ref)).toMatchObject({ sha256: ref });
    expect(referenceAt([read], 'another-session', ref)).toBeNull();
    expect(referenceAt([sheetRecord([]).read], read.envelope.id, ref)).toBeNull();
    expect(referenceAt([{ ...read, body: { ...read.body, v: 2 } }], read.envelope.id, ref)).toBeNull();
  });

  it('reads a reference’s bytes from the store’s route for its record, gone where the hub holds none', async () => {
    const { read, ref } = sheetRecord();
    const { state, host } = rig([read]);
    state.fetch = async () => {
      throw new StoreRefused(404, 'not-found');
    };
    expect(await host.body(read.envelope.id, { ref })).toEqual({ kind: 'gone' });
    expect(state.fetched).toEqual([[M, ref, { kind: 'question', record: read.envelope.id }]]);
  });

  it('gives a recording the store’s own address where the sheet’s record names it as one, and none otherwise', async () => {
    const recording = { sha256: SHA, size: 9, type: 'video/mp4' };
    const { read } = sheetRecord([recording]);
    const { host } = rig([read]);
    const ask = (session: string, kind: 'video/mp4' | 'image/png') => host.file!(session, { sha256: SHA, kind }, new AbortController().signal);
    expect(await ask(read.envelope.id, 'video/mp4')).toMatchObject({ ok: true, url: [M, 'question', read.envelope.id, SHA].join('/') });
    expect(await ask(read.envelope.id, 'image/png')).toEqual({ ok: false, why: 'gone' });
    expect(await ask('another-session', 'video/mp4')).toEqual({ ok: false, why: 'gone' });
  });

  it('decodes a reference’s bytes by its own kind and media type through `bodyOfBytes`, never by the type the route answers', async () => {
    const { read, ref } = sheetRecord();
    const reference = referenceAt([read], read.envelope.id, ref)!;
    const { state, host } = rig([read]);
    const bytes = new TextEncoder().encode('the referenced text');
    state.fetch = async () => bytes;
    // The route answers these bytes as `application/octet-stream` (the envelope's type); the reference says text.
    expect(reference.kind).toBe('text');
    expect(await host.body(read.envelope.id, { ref })).toEqual({ kind: 'text', text: 'the referenced text' });
  });
});

describe('the sheet’s presses', () => {
  it('read a press’s signed lines back as the sheet’s own, stamped as this host stamps and less their bound; null where one is not a sheet’s line', () => {
    const signed = { v: 1, key: 'line-0001', kind: 'answer', id: 'q1', revision: 1, picks: ['a'], bound: { id: 'q1', revision: 1, digest: 'd'.repeat(64) } };
    const presses: CopiedPress[] = [
      { key: 'press-0001', record: 's1', recorded: null, lines: [signed], standing: { state: 'unknown' } },
      { key: 'press-0002', record: 's1', recorded: null, lines: [{ key: 'line-0002', kind: 'shout' }], standing: { state: 'unknown' } },
    ];
    const copy = { presses: (machine: string, kind: string) => (machine === M && kind === 'question' ? presses : []) };
    expect(sheetPresses(copy, M).map((p) => p.lines)).toEqual([[{ v: 1, key: 'line-0001', kind: 'answer', id: 'q1', revision: 1, picks: ['a'], by: 'desk' }], null]);
  });
});
