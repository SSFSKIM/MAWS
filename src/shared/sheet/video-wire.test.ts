// A question's videos on the wire and through the adapter (the question sheet's C9, Track V:
// docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, E1, §I1, §I6's rows 22, 23 and 25). Two stages, kept apart: the
// wire's question schema, which `sheet.read`, a view's items and the phone's cards carry, takes `videos` as loose objects
// and transforms nothing, so what a peer of before Track V sent is what this build holds; `filesOf`, the one reader, leaves
// out an entry it does not know and reads a missing `changed` as not known.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalize } from 'org-protocol';
import { describe, expect, it } from 'vitest';
import { validateCommandOutput } from '@shared/ipc/validate';
import type { CommandName, CommandOutput } from '@shared/ipc/schema';
import { cardsPage, lookup, viewPage } from '../../services/sheet/remote';
import type { SheetService } from '../../services/sheet/service';
import { SheetCardsBodySchema } from './cards';
import { filesOf, type SheetModel, type SheetQuestion, type SheetReference } from './model';
import { NEUTRAL_DOOR, modelOfView, takePage } from './view';

const FIXTURES = join(__dirname, '../../../test/fixtures/sheet/set/fixtures');
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
const SESSION = '5eed0000-0000-4000-8000-000000000045'; // mixed-video's

const MP4 = 'e897f04dafca4f8208b128734f8ee6d895286132e5f8a6fbc0ff66292722fd45';
const video = (over: Record<string, unknown> = {}) => ({ abs: '/Users/me/work/proj/recordings/login.mp4', bytes: 83, kind: 'video', mediaType: 'video/mp4', mtimeMs: 1763888200000, path: 'recordings/login.mp4', place: 2, sha256: MP4, size: 83, ...over });
const reference = (kind: 'text' | 'image', sha256: string, path: string): SheetReference =>
  (kind === 'text'
    ? { abs: `/Users/me/work/proj/${path}`, bytes: 10, changed: true, kind, mtimeMs: 1, numLines: 1, path, sha256, size: 10, startLine: 1, totalLines: 1 }
    : { abs: `/Users/me/work/proj/${path}`, bytes: 10, changed: false, kind, mediaType: 'image/png', mtimeMs: 1, path, sha256, size: 10 }) as SheetReference;
const TEXT = reference('text', 'a'.repeat(64), 'src/a.ts');
const IMAGE = reference('image', 'b'.repeat(64), 'docs/b.png');
const question = (references: SheetReference[], videos?: unknown[]) => ({ references, ...(videos === undefined ? {} : { videos: videos as Record<string, unknown>[] }) });
const hashes = (files: readonly { sha256: string }[]) => files.map((file) => file.sha256);

describe('filesOf', () => {
  it('lays references and videos out in the entry’s order, each video at its place', () => {
    const v2 = video({ place: 2, sha256: '2'.repeat(64), changed: false });
    const v3 = video({ place: 3, sha256: '3'.repeat(64), changed: true });
    const v5 = video({ place: 5, sha256: '5'.repeat(64), changed: false });
    expect(hashes(filesOf(question([TEXT, IMAGE], [v5, v2, v3])))).toEqual([TEXT.sha256, v2.sha256, v3.sha256, IMAGE.sha256, v5.sha256]);
    expect(hashes(filesOf(question([TEXT, IMAGE], [video({ place: 1, sha256: '1'.repeat(64) })])))).toEqual(['1'.repeat(64), TEXT.sha256, IMAGE.sha256]);
    expect(hashes(filesOf(question([], [video({ place: 1 })])))).toEqual([MP4]);
    expect(filesOf(question([TEXT]))).toEqual([TEXT]);
    // a place past the references there are: after them, in place order
    expect(hashes(filesOf(question([TEXT], [video({ place: 9, sha256: '9'.repeat(64) }), video({ place: 4, sha256: '4'.repeat(64) })])))).toEqual([TEXT.sha256, '4'.repeat(64), '9'.repeat(64)]);
  });

  it('reads a missing changed as null, and keeps a video’s own changed and the members it does not name', () => {
    const [none, kept] = filesOf(question([], [video({ place: 1 }), video({ place: 2, sha256: '2'.repeat(64), changed: true, later: { a: 1 } })]));
    expect(none).toEqual({ ...video({ place: 1 }), changed: null });
    expect(kept).toEqual({ ...video({ place: 2, sha256: '2'.repeat(64) }), changed: true, later: { a: 1 } });
  });

  it('leaves out an entry that is no video this build knows, and never refuses the question for it', () => {
    const entries = [
      video({ place: 1, mediaType: 'video/x-matroska' }), // a type outside the three
      Object.fromEntries(Object.entries(video({ place: 2 })).filter(([key]) => key !== 'sha256')), // no hash
      video({ place: 3, sha256: 'NOT-A-HASH' }),
      video({ place: 4, kind: 'image' }),
      video({ place: 0 }),
      video({ place: 6, bytes: 0 }),
      video({ place: 7, changed: 'yes' }),
      video({ place: 5, sha256: '5'.repeat(64) }), // the one it knows
    ];
    // the entries left out still hold places 1 to 4, 6 and 7 (0 is no place): the reference stands after all of them
    expect(hashes(filesOf(question([TEXT], entries)))).toEqual(['5'.repeat(64), TEXT.sha256]);
  });

  it('lays every entry out by its place before it leaves one out, so the files that remain keep their order', () => {
    // an unknown video at 1, a known one at 2, the text reference at 3: the text reference stays after the known video
    const unknown = video({ place: 1, mediaType: 'video/x-matroska', sha256: 'c'.repeat(64) });
    const known = video({ place: 2, sha256: '2'.repeat(64) });
    expect(hashes(filesOf(question([TEXT], [unknown, known])))).toEqual(['2'.repeat(64), TEXT.sha256]);
    expect(hashes(filesOf(question([TEXT, IMAGE], [known, unknown])))).toEqual(['2'.repeat(64), TEXT.sha256, IMAGE.sha256]);
    // an entry with no place stands nowhere: the rest are laid out as if it were not there
    const placeless = Object.fromEntries(Object.entries(video({ sha256: 'd'.repeat(64) })).filter(([key]) => key !== 'place'));
    expect(hashes(filesOf(question([TEXT, IMAGE], [placeless, video({ place: 2, sha256: '2'.repeat(64) })])))).toEqual([TEXT.sha256, '2'.repeat(64), IMAGE.sha256]);
  });
});

// A build before Track V copies a stored question whole: its videos as the record holds them, no `changed`; a later build
// may send an entry of a type this one does not know, or one it cannot read at all, or one with an own `__proto__` member
// (made by JSON.parse, as a peer's line is read: an object literal would set the prototype instead)
const PROTO_ENTRY = JSON.parse('{"__proto__":{"later":true},"place":6,"kind":"video","mediaType":"video/x-later"}') as Record<string, unknown>;
const PAYLOAD_VIDEOS = [video(), video({ place: 3, mediaType: 'video/x-matroska', sha256: 'c'.repeat(64) }), Object.fromEntries(Object.entries(video({ place: 5 })).filter(([key]) => key !== 'sha256')), PROTO_ENTRY];
const payload = (): SheetModel => {
  const model = readJson(join(FIXTURES, 'mixed-video/earlier.before.json')) as SheetModel;
  return { ...model, open: model.open.map((q) => (q.id === 'q3' ? ({ ...q, videos: PAYLOAD_VIDEOS } as SheetQuestion) : q)) };
};
// The service of a peer of before: it answers its model as it computed it (`modelOf` copied the stored question through)
const peer = (model: SheetModel) => ({ read: async () => model, readVerified: async () => ({ fresh: true as const, model }), door: () => NEUTRAL_DOOR, summary: () => null, resolve: () => null }) as unknown as SheetService;

function wired<N extends CommandName>(name: N, reply: unknown): CommandOutput<N> {
  const parsed = validateCommandOutput(name, JSON.parse(JSON.stringify(reply)));
  if (!parsed.ok) throw new Error(`invalid output of ${name}: ${JSON.stringify(parsed.error.issues)}`);
  return parsed.value as CommandOutput<N>;
}

// The wire took the question as sent: every member, every value (written out in one order of keys), and its `videos`
// byte for byte; and the adapter then reads the one video, its `changed` not known
function bothStages(sent: SheetQuestion, held: SheetQuestion) {
  expect(canonicalize(held)).toBe(canonicalize(sent));
  expect(JSON.stringify(held.videos)).toBe(JSON.stringify(PAYLOAD_VIDEOS));
  const proto = held.videos![3]!;
  expect([Object.hasOwn(proto, '__proto__'), Object.getPrototypeOf(proto) === Object.prototype]).toEqual([true, true]);
  expect(filesOf(held).map((file) => [file.kind, file.sha256, file.changed])).toEqual([
    ['text', '0d4d6c95334d7c788ba001a08253f64e92cef08eaceeece0635e371ea9855066', true],
    ['video', MP4, null],
    ['image', '36c907715b80d7cdad0e196256966a3353b771387aefb1116d8769dacc81b675', true],
  ]);
}

describe('a question’s videos as a build before Track V sends them (E1; §I6, rows 22, 23 and 25)', () => {
  const sent = payload().open.find((q) => q.id === 'q3')!;

  it('this machine’s window: sheet.read’s model, from a mawsd of before (row 22)', () => {
    const model = wired('sheet.read', { model: payload(), door: NEUTRAL_DOOR }).model!;
    expect(canonicalize(model)).toBe(canonicalize(payload()));
    bothStages(sent, model.open.find((q) => q.id === 'q3')!);
  });

  it('another Mac’s view, made back into a model by modelOfView (row 23)', async () => {
    const service = peer(payload());
    const { whole } = takePage(null, wired('sheet.view', await viewPage(service, SESSION, 0)));
    const remade = modelOfView(whole!, wired('sheet.lookup', await lookup(service, SESSION, [], [])))!;
    bothStages(sent, remade.model.open.find((q) => q.id === 'q3')!);
  });

  it('the phone’s cards, parsed again in desk-web’s envelope (row 25)', async () => {
    const cards = wired('sheet.cards', await cardsPage(peer(payload()), SESSION, 0));
    const body = SheetCardsBodySchema.parse(JSON.parse(JSON.stringify({ sheet: { state: 'page', page: cards.page, unreadable: cards.unreadable, fresh: cards.fresh } })));
    const shown = body.sheet.state === 'page' ? body.sheet.page.items.flatMap((item) => (item.part === 'open' ? [item.question] : [])) : [];
    bothStages(sent, shown.find((q) => q.id === 'q3')!);
  });
});
