// The sheet service's remote side (the question sheet's C6.1, docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md
// §P3; M1): a page of the view and a lookup read through the real service over records built in a scratch home, a
// remote put stamped from its claim's class and refused for any class but a native device's before the stand-in door,
// the model and an upload refused to a remote context, and the endpoint's read of a binding. The question sheet's C6.3
// (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q2, M1): the phone's cut of a page, a body only of an
// open question's reference, and a phone's put admitted line by line against a model its own read verified.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HandlerContext, HandlerOp } from '@shared/ipc/client';
import { validateCommandInput, validateCommandOutput } from '@shared/ipc/validate';
import { BOUND_REFUSED, questionDigest, type SheetBound } from '@shared/sheet/bind';
import { SHEET_BINDING_UNREAD, type SheetBodyRequest, type SheetLine, type SheetModel } from '@shared/sheet/model';
import { takePage, type HeldPages, type SheetViewItem, type SheetViewWhole } from '@shared/sheet/view';
import { fakeBus } from '../../../test/support/fake-bus';
import { FAKE_SMINOS, rewriteState, seedRecord, withdrawn } from '../../../test/support/sheet-records';
import { recordIo, type RecordIo } from './reader';
import { cardsBody, cardsPage, lookup, registerSheetRemote, viewPage, type SheetBindings } from './remote';
import { createSheetService, registerSheet, type SheetService } from './service';
import { knownShell } from '../../../test/support/known-shell';

const scratch: string[] = [];
const services: SheetService[] = [];
afterEach(() => {
  for (const service of services.splice(0)) service.stop();
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-sheet-remote-'));
  scratch.push(dir);
  return dir;
};

const TWO = '5eed0000-0000-4000-8000-000000000004'; // two-surfaces: q1 open, nothing queued once seeded
const NONE = '5eed0000-0000-4000-8000-0000000000fe'; // no record
const AT = '2026-11-23T10:00:00.000Z';

// A service over a scratch home with the stand-in door, as the spine composes it; `io` is the reader's seam.
function start(io?: RecordIo, timing?: { pollMs: number; debounceMs: number }) {
  const home = tempDir();
  const ran = join(tempDir(), 'ran');
  const service = createSheetService({
    home: Promise.resolve(home),
    shell: knownShell({ PATH: process.env.PATH ?? '', FAKE_SMINOS_RAN: ran }),
    env: { MAWS_SMINOS_CLI: FAKE_SMINOS },
    configHome: Promise.resolve(join(home, 'no-config')),
    sessionOf: () => null,
    onSessionsChanged: () => () => {},
    emit: () => {},
    timing: { pollMs: 40, debounceMs: 10, putMs: 10_000, ...timing },
    ...(io === undefined ? {} : { io }),
  });
  services.push(service);
  return {
    home,
    service,
    ran: (): string[] => (existsSync(ran) ? readFileSync(ran, 'utf8').split('\n').filter(Boolean) : []),
    inbox: (session: string): { key: string; by: string }[] => {
      const file = join(home, 'sheet', session, 'inbox.jsonl');
      return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as { key: string; by: string }) : [];
    },
  };
}

// The wire's handlers over a service, local and remote, as the spine registers them; a remote context carries a claim
// where `op` is given, as `machine.op` hands one to the act it runs.
function wire(service: SheetService, bindings?: SheetBindings) {
  const handlers = new Map<string, (input: unknown, context: HandlerContext) => unknown>();
  const register = ((name: string, handler: (input: unknown, context: HandlerContext) => unknown) => void handlers.set(name, handler)) as never;
  registerSheet(service, register);
  registerSheetRemote(service, register, { bindings: bindings ?? { ready: () => true, of: () => null } });
  const client = { id: 'endpoint/device', onGone: () => () => {} } as unknown as HandlerContext['client'];
  // C8 (M4): a claimed put carries the pair the endpoint judged it on, the session's own record's unless the input names one
  const judged = (name: string, input: unknown, op?: Partial<HandlerOp>) =>
    name === 'sheet.put' && op !== undefined && typeof input === 'object' && input !== null ? { judged: { keeper: (input as { session: string }).session, keeperGen: 0 }, ...input } : input;
  return {
    local: async (name: string, input: unknown) => handlers.get(name)!(input, { client }),
    remote: async (name: string, input: unknown, op?: Partial<HandlerOp>) =>
      handlers.get(name)!(judged(name, input, op), { client, remote: true, ...(op === undefined ? {} : { op: { opId: 'op-1', opCreated: AT, member: 'member-a', device: 'device-1', fingerprint: 'fp', ...op } }) }),
  };
}

const answer = (key: string, by: SheetLine['by'], id = 'q1', picks = ['Yes']): SheetLine => ({ v: 1, key, kind: 'answer', id, revision: 1, picks, by });
const outcome = (n: number, extra: Record<string, unknown>) => ({
  key: `page-pend${String(n).padStart(4, '0')}`, id: `q${100 + n}`, revision: 1, by: 'page', at: AT, acceptedAt: AT, recipient: 'main', taken: false, acrossStop: false, kind: 'answer', images: [], picks: [], text: 'later',
  question: { askedAt: AT, asker: 'main', header: 'Old', multiSelect: false, options: ['Yes', 'No'], question: 'An earlier question?' },
  ...extra,
});

// Every page of a session's view, read through the handler and held as a surface holds them.
async function wholeView(read: (input: unknown) => Promise<unknown>, session: string): Promise<{ whole: SheetViewWhole; pages: SheetViewItem[][] }> {
  let held: HeldPages = null;
  const pages: SheetViewItem[][] = [];
  for (let page = 0; ; page += 1) {
    const answer = (await read({ session, page })) as Parameters<typeof takePage>[1];
    expect(validateCommandOutput('sheet.view', answer).ok, `page ${page}`).toBe(true);
    pages.push(answer.items);
    const taken = takePage(held, answer);
    held = taken.held;
    if (taken.whole !== null) return { whole: taken.whole, pages };
    expect(page + 1).toBeLessThan(answer.pages);
  }
}
const encoded = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
const parts = (items: readonly SheetViewItem[]) => items.map((item) => (item.part === 'stub' ? `stub:${item.of}:${item.id}` : item.part === 'open' ? `open:${item.question.id}` : item.part === 'pending' ? `pending:${item.outcome.id}` : item.part));

describe('a pasted picture from a native device', () => {
  const claim = { clientClass: 'native-mac' as const };
  const session = TWO;
  const judged = { keeper: session, keeperGen: 0 };
  const split = 2 * 1024 * 1024;
  const image = Buffer.concat([Buffer.from('iVBORw0KGgo=', 'base64'), Buffer.alloc(split)]);
  const sha256 = createHash('sha256').update(image).digest('hex');
  const path = `uploads/store-${sha256}.png`;
  const input = (offset: number) => ({ session, mediaType: 'image/png', judged, part: { id: 'abcdefgh12345678', sha256, bytes: image.length, offset, data: image.subarray(offset, offset + split).toString('base64') } });
  const lines = [{ ...answer('maws-photo-00001', 'maws'), images: [path] }];

  it('reads a captured picture by hash and offset while its question remains open, never a video or a named path', async () => {
    const t = start();
    seedRecord(t.home, 'two-surfaces', 'before', session, state => {
      state.questions[0]!.references = [{ path: 'proof.png', abs: '/proof.png', sha256, kind: 'image', mediaType: 'image/png', bytes: image.length, size: image.length, mtimeMs: 1 }];
      return state;
    }, { [`refs/${sha256}`]: image });
    const w = wire(t.service);
    const page = { session, ref: sha256, offset: split };
    expect(await w.remote('sheet.picture', page)).toMatchObject({ ok: true, offset: split, bytes: image.length, data: image.subarray(split).toString('base64'), ...judged });
    rewriteState(t.home, session, state => ({ ...state, questions: [] }));
    expect(await w.remote('sheet.picture', page)).toMatchObject({ ok: false });
  });

  it('cannot post a missing picture, even with the right to answer', async () => {
    const t = start();
    seedRecord(t.home, 'two-surfaces');
    const w = wire(t.service);
    expect(await w.remote('sheet.put', { session, lines }, claim)).toMatchObject({ ok: false });
    expect(t.inbox(session)).toEqual([]);
  });

  it('publishes only whole bytes on the same record, for the same device and keeper', async () => {
    const t = start();
    seedRecord(t.home, 'two-surfaces');
    const w = wire(t.service);
    const file = join(t.home, 'sheet', session, path);
    const upload = (at: number, patch = {}, op: Partial<HandlerOp> = claim) => w.remote('sheet.uploadPart', { ...input(at), ...patch }, op);
    expect(validateCommandInput('sheet.uploadPart', input(0))).toMatchObject({ ok: true });
    expect(await upload(0, {}, { clientClass: 'web-cards' })).toMatchObject({ ok: false });
    expect(await upload(0)).toEqual({ status: 'more', offset: split });
    expect(await upload(split, {}, { ...claim, device: 'device-2' })).toMatchObject({ ok: false });
    expect(await upload(split, { judged: { ...judged, keeperGen: 1 } })).toMatchObject({ ok: false });
    expect(existsSync(file)).toBe(false);
    expect(await upload(split)).toEqual({ ok: true, path });
    expect(readFileSync(file).equals(image)).toBe(true);
    expect(await w.remote('sheet.put', { session, lines }, claim)).toMatchObject({ ok: true });
    expect(t.inbox(session)).toMatchObject([{ images: [path] }]);
  });
});

describe('a page of the view', () => {
  it('names one cut for one model, another for a queued line with the same seq, no items past the end, and no sheet as such', async () => {
    const t = start();
    seedRecord(t.home, 'two-surfaces');
    const first = await viewPage(t.service, TWO, 0);
    expect(first).toMatchObject({ v: 1, session: TWO, exists: true, page: 0, pages: 1, items: [{ part: 'open', question: { id: 'q1' } }] });
    expect(first.cut).toMatch(/^[0-9a-f]{32}$/);
    expect((await viewPage(t.service, TWO, 0)).cut).toBe(first.cut);
    appendFileSync(join(t.home, 'sheet', TWO, 'inbox.jsonl'), `${JSON.stringify({ ...answer('cli-00000001', 'cli'), at: AT })}\n`);
    const queued = await viewPage(t.service, TWO, 0);
    expect(queued.seq).toBe(first.seq);
    expect(queued.cut).not.toBe(first.cut);
    expect(parts(queued.items)).toEqual(['sent', 'open:q1']);
    expect(await viewPage(t.service, TWO, 3)).toMatchObject({ exists: true, cut: queued.cut, page: 3, pages: 1, items: [] });
    expect(await viewPage(t.service, NONE, 0)).toMatchObject({ v: 1, session: NONE, exists: false, seq: 0, page: 0, pages: 1, items: [], door: { known: false } });
  });

  it('says the service’s door only for a sheet that can be answered, and the neutral door for any other and for none (N23)', async () => {
    const t = start();
    seedRecord(t.home, 'two-surfaces');
    seedRecord(t.home, 'two-surfaces', 'before', '5eed0000-0000-4000-8000-0000000000a1');
    rewriteState(t.home, '5eed0000-0000-4000-8000-0000000000a1', (state) => ({ ...state, questions: [], pending: [outcome(1, {})] }));
    const models = new Map<string, SheetModel | null>();
    for (const session of [TWO, '5eed0000-0000-4000-8000-0000000000a1', NONE]) models.set(session, await t.service.read(session));
    expect(models.get('5eed0000-0000-4000-8000-0000000000a1')).toMatchObject({ open: [], hidden: [], pending: [{ id: 'q101' }] });
    let door: ReturnType<SheetService['door']> = { known: false };
    const service = { read: async (session: string) => models.get(session) ?? null, door: () => door, resolve: () => null };
    const before = [await viewPage(service, TWO, 0), await viewPage(service, '5eed0000-0000-4000-8000-0000000000a1', 0), await viewPage(service, NONE, 0)];
    door = { known: true, available: false, reason: 'No sminos is installed.' };
    const after = [await viewPage(service, TWO, 0), await viewPage(service, '5eed0000-0000-4000-8000-0000000000a1', 0), await viewPage(service, NONE, 0)];
    expect(after[0]!.door).toEqual(door);
    expect(after[1]).toEqual(before[1]);
    expect(after[2]).toEqual(before[2]);
    expect(after[1]!.door).toEqual({ known: false });
  });
});

describe('the view of a record past the bound', () => {
  it('lists the open question of a record whose closed history alone passes 4 MiB, in one page, and takes its answer', async () => {
    const t = start();
    seedRecord(t.home, 'two-surfaces');
    const closed = Object.fromEntries(Array.from({ length: 300 }, (_, n) => [`q${1000 + n}`, { how: 'answered', at: AT, revision: 1, asker: 'main', header: 'Old', receipt: 'r'.repeat(15_000), places: [1] }]));
    rewriteState(t.home, TWO, (state) => ({ ...state, closed }));
    const model = await t.service.read(TWO);
    expect(encoded(model!.closed)).toBeGreaterThan(4 * 1024 * 1024);
    const handlers = wire(t.service);
    const { whole, pages } = await wholeView((input) => handlers.remote('sheet.view', input), TWO);
    expect(pages).toHaveLength(1);
    expect(parts(whole.items)).toEqual(['open:q1']);
    expect(await handlers.remote('sheet.put', { session: TWO, lines: [answer('maws-a10-00001', 'maws')] }, { clientClass: 'native-mac' })).toMatchObject({ ok: true, results: [{ key: 'maws-a10-00001', state: 'queued' }] });
    expect(t.inbox(TWO).map((line) => line.key)).toEqual(['maws-a10-00001']);
  });
});

describe('a lookup', () => {
  it('answers the named keys and ids alone, a queued key too; an entry past 4 KiB as too large, the same when asked again', async () => {
    const t = start();
    seedRecord(t.home, 'two-surfaces');
    rewriteState(t.home, TWO, (state) => ({
      ...state,
      closed: {
        q7: { how: 'answered', at: AT, revision: 1, asker: 'main', receipt: 'r'.repeat(20 * 1024), places: [1] },
        q8: { how: 'dismissed', at: AT, revision: 2, asker: 'main', header: 'Kept' },
        q9: { how: 'withdrawn', at: AT, revision: 1, asker: 'main' },
      },
      verdicts: { 'page-0000000a': { verdict: 'applied', kind: 'dismiss', at: AT, id: 'q8' }, 'page-0000000b': { verdict: 'applied', kind: 'answer', at: AT, id: 'q7' } },
    }));
    appendFileSync(join(t.home, 'sheet', TWO, 'inbox.jsonl'), `${JSON.stringify({ ...answer('cli-0000000c', 'cli'), at: AT })}\n`);
    const handlers = wire(t.service);
    const asked = { session: TWO, keys: ['page-0000000a', 'cli-0000000c', 'unknown-00000'], ids: ['q7', 'q8', 'q404'] };
    const first = await handlers.remote('sheet.lookup', asked);
    expect(validateCommandOutput('sheet.lookup', first).ok).toBe(true);
    expect(first).toEqual({
      seq: 3,
      sent: [
        { key: 'page-0000000a', state: 'delivered', verdict: 'applied', kind: 'dismiss', at: AT, id: 'q8' },
        { key: 'cli-0000000c', kind: 'answer', state: 'queued', id: 'q1' },
      ],
      closed: { q8: { how: 'dismissed', at: AT, revision: 2, asker: 'main', header: 'Kept' } },
      tooLarge: { keys: [], ids: ['q7'] },
      keeper: TWO, // C8 (N21): the record it was read from, kept by its own session
      keeperGen: 0,
    });
    expect(await handlers.remote('sheet.lookup', asked)).toEqual(first);
    expect(await lookup(t.service, NONE, ['page-0000000a'], ['q8'])).toEqual({ seq: 0, sent: [], closed: {}, tooLarge: { keys: [], ids: [] }, keeper: NONE, keeperGen: 0 });
  });
});

// A9 at the handler: a line arrives stamped by the requester's class whatever it claimed
describe('a remote put', () => {
  it('stamps `maws` for a local caller and for a native device’s claim, over whatever the line said', async () => {
    const t = start();
    seedRecord(t.home, 'two-surfaces');
    const handlers = wire(t.service);
    expect(await handlers.local('sheet.put', { session: TWO, lines: [answer('page-00000001', 'page')] })).toMatchObject({ ok: true });
    expect(await handlers.remote('sheet.put', { session: TWO, lines: [answer('desk-00000002', 'desk'), { v: 1, key: 'page-00000003', kind: 'retract', target: 'page-00000001', by: 'page' }] }, { clientClass: 'native-mac' })).toMatchObject({ ok: true });
    expect(t.inbox(TWO).map((line) => [line.key, line.by])).toEqual([['page-00000001', 'maws'], ['desk-00000002', 'maws'], ['page-00000003', 'maws']]);
  });

  it('refuses a claim of the phone’s class without a bound and a remote put with no claim before the door, which never runs', async () => {
    const t = start();
    seedRecord(t.home, 'two-surfaces');
    const handlers = wire(t.service);
    expect(await handlers.remote('sheet.put', { session: TWO, lines: [answer('desk-00000001', 'desk')] }, { clientClass: 'web-cards' })).toEqual({ ok: false, why: 'refused', message: BOUND_REFUSED });
    expect(await handlers.remote('sheet.put', { session: TWO, lines: [answer('maws-00000001', 'maws')] })).toEqual({ ok: false, why: 'refused', message: 'A remote put is a claimed act.' });
    expect(await handlers.remote('sheet.put', { session: TWO, lines: [answer('maws-00000002', 'maws')] }, {})).toEqual({ ok: false, why: 'refused', message: 'This device cannot write to a sheet.' });
    // C8 (M4): a claimed put that names no keeper it was judged on was judged on nobody, and goes nowhere
    expect(await handlers.remote('sheet.put', { session: TWO, lines: [answer('maws-00000003', 'maws')], judged: undefined }, { clientClass: 'native-mac' })).toEqual({ ok: false, why: 'refused', message: 'A remote put names the keeper it was judged on.' });
    expect(t.inbox(TWO)).toEqual([]);
    expect(t.ran()).toEqual([]);
  });
});

// N13: the model and an upload answer a remote context nothing of the record
describe('the model and an upload, asked remotely', () => {
  it('answers no model and refuses the image, reading and writing nothing of the record', async () => {
    const t = start();
    seedRecord(t.home, 'two-surfaces');
    const handlers = wire(t.service);
    expect(await handlers.remote('sheet.read', { session: TWO })).toEqual({ model: null, door: { known: false } });
    expect(await handlers.remote('sheet.upload', { session: TWO, mediaType: 'image/png', data: 'iVBORw0KGgo=' })).toEqual({ ok: false, why: 'This device cannot add an image to a sheet.' });
    expect(existsSync(join(t.home, 'sheet', TWO, 'uploads'))).toBe(false);
    expect(await handlers.local('sheet.read', { session: TWO })).toMatchObject({ model: { session: TWO } });
  });
});

describe('sheet.session', () => {
  it('answers no session with none, a named one with its binding, and fails while the index is not ready, the readiness asked first', async () => {
    let ready = true;
    const reads: string[] = [];
    const bindings: SheetBindings = {
      ready: vi.fn(() => ready),
      of: (session) => {
        reads.push(session);
        return session === TWO ? { appSessionId: 'app-1', launchedBy: 'member-b' } : session === NONE ? { appSessionId: 'app-2', launchedBy: null } : null;
      },
    };
    const handlers = wire(start().service, bindings);
    expect(await handlers.remote('sheet.session', {})).toEqual({ placement: null });
    expect(reads).toEqual([]);
    expect(await handlers.remote('sheet.session', { session: TWO })).toEqual({ placement: { appSessionId: 'app-1', launchedBy: { member: 'member-b' } } });
    expect(await handlers.remote('sheet.session', { session: NONE })).toEqual({ placement: { appSessionId: 'app-2' } });
    expect(await handlers.remote('sheet.session', { session: '5eed0000-0000-4000-8000-0000000000c1' })).toEqual({ placement: null });
    for (const answer of [{ placement: null }, { placement: { appSessionId: 'app-1', launchedBy: { member: 'member-b' } } }]) expect(validateCommandOutput('sheet.session', answer).ok).toBe(true);
    ready = false;
    reads.length = 0;
    await expect(handlers.remote('sheet.session', { session: TWO })).rejects.toThrow(/unavailable/);
    await expect(handlers.remote('sheet.session', {})).rejects.toThrow(/unavailable/);
    expect(reads).toEqual([]);
  });

  // C6.3 (V1): the endpoint tells a named session's own binding unread from the index's outage by this one answer
  it('fails a named session whose binding read throws once the index is ready marked as that, intact through the bus; no session is still answered', async () => {
    const bus = fakeBus();
    registerSheetRemote(start().service, bus.register, {
      bindings: {
        ready: () => true,
        of: () => {
          throw new Error('SQLITE_IOERR: disk I/O error');
        },
      },
    });
    expect(await bus.main('sheet.session', { session: TWO })).toEqual({ ok: false, error: { code: 'internal', message: "The session's binding could not be read: SQLITE_IOERR: disk I/O error", issues: SHEET_BINDING_UNREAD } });
    expect(await bus.main('sheet.session', {})).toEqual({ ok: true, value: { placement: null } });
  });
});

// The question sheet's C6.3 (§Q2, V8, B9 at the machine side): a phone's put admitted line by line against the record,
// its lines stamped `desk` and passed to the door without the bound, or refused whole before the door
describe('a phone’s put', () => {
  const REFS = '5eed0000-0000-4000-8000-000000000019'; // references: q1 with three captured files, q2 with none
  const boundOf = async (service: SheetService, session: string, key: string, id: string): Promise<SheetBound> => {
    const question = (await service.read(session))!.open.find((open) => open.id === id)!;
    return { key, id, revision: question.revision, digest: await questionDigest(question) };
  };

  it('reaches the door with every line stamped `desk`, whatever it said, and without the bound', async () => {
    const t = start();
    seedRecord(t.home, 'references');
    const handlers = wire(t.service);
    const lines: SheetLine[] = [answer('desk-00000001', 'page', 'q1'), { v: 1, key: 'desk-00000002', kind: 'dismiss', id: 'q2', by: 'maws' }];
    const bound = [await boundOf(t.service, REFS, 'desk-00000001', 'q1'), await boundOf(t.service, REFS, 'desk-00000002', 'q2')];
    expect(validateCommandInput('sheet.put', { session: REFS, lines, bound }).ok).toBe(true);
    expect(await handlers.remote('sheet.put', { session: REFS, lines, bound }, { clientClass: 'web-cards' })).toMatchObject({ ok: true, results: [{ key: 'desk-00000001', state: 'queued' }, { key: 'desk-00000002', state: 'queued' }] });
    const inbox = t.inbox(REFS) as unknown as Record<string, unknown>[];
    expect(inbox.map((line) => [line.key, line.by])).toEqual([['desk-00000001', 'desk'], ['desk-00000002', 'desk']]);
    expect(inbox.every((line) => !('bound' in line))).toBe(true);
    expect(new Set(inbox.map((line) => line.batch)).size, 'one act, one call of the door').toBe(1);
  });

  it('is refused whole, before the door, for one line that does not match; the inbox is unchanged', async () => {
    const t = start();
    seedRecord(t.home, 'references');
    const handlers = wire(t.service);
    const good = await boundOf(t.service, REFS, 'desk-00000001', 'q1');
    const batches: [string, SheetLine[], SheetBound[]][] = [
      ['a dismissal of a question no record holds open', [answer('desk-00000001', 'desk', 'q1'), { v: 1, key: 'desk-00000002', kind: 'dismiss', id: 'q9', by: 'desk' }], [good, { key: 'desk-00000002', id: 'q9', revision: 1, digest: good.digest }]],
      ['an answer at a revision the record does not hold', [{ ...answer('desk-00000001', 'desk', 'q1'), revision: 2 }], [{ ...good, revision: 2 }]],
      ['a retraction of a key the record does not hold', [{ v: 1, key: 'desk-00000003', kind: 'retract', target: 'desk-00000009', by: 'desk' }], []],
      ['an answer with no bound', [answer('desk-00000001', 'desk', 'q1')], []],
    ];
    for (const [name, lines, bound] of batches) expect(await handlers.remote('sheet.put', { session: REFS, lines, bound }, { clientClass: 'web-cards' }), name).toEqual({ ok: false, why: 'refused', message: BOUND_REFUSED });
    expect(t.inbox(REFS), 'the stand-in door appends every put it runs').toEqual([]);
  });
});

// The question sheet's C6.3 (§Q2, B6 at the cut): the phone's cut of a page
describe('a page of the phone’s cut', () => {
  it('says a record the service holds unreadable is so, on the no-sheet page; no record is not', async () => {
    const t = start();
    const BAD = '5eed0000-0000-4000-8000-0000000c63ba';
    seedRecord(t.home, 'two-surfaces', 'before', BAD);
    writeFileSync(join(t.home, 'sheet', BAD, 'state.json'), '{ not json');
    // Only that session's own summary is read: never the machine's list, whose cost grows with every sheet on it
    const listed = vi.fn(async () => t.service.list());
    const service = { read: (session: string) => t.service.read(session), readVerified: (session: string) => t.service.readVerified(session), door: () => t.service.door(), summary: (session: string) => t.service.summary(session), resolve: (session: string) => t.service.resolve(session), list: listed };
    const unreadable = await cardsPage(service, BAD, 0);
    expect(listed).not.toHaveBeenCalled();
    expect(unreadable).toMatchObject({ unreadable: true, page: { exists: false, items: [], pages: 1, door: { known: false } } });
    expect(validateCommandOutput('sheet.cards', unreadable).ok).toBe(true);
    expect(await cardsPage(t.service, NONE, 0)).toMatchObject({ unreadable: false, page: { exists: false } });
  });

  // The C6 recomposition (A-F1): a record a newer sminos wrote still names its keeper in its state. Both its addresses
  // resolve to it, on that keeper; its answers name that keeper and hold nothing of it but that it cannot be read
  it('names the keeper a record it cannot read still names, under either address, and its answers hold nothing else of it', async () => {
    const t = start();
    const [X, Y] = ['5eed0000-0000-4000-8000-0000000c63bc', '5eed0000-0000-4000-8000-0000000c63bd'];
    seedRecord(t.home, 'two-surfaces', 'before', X);
    // moved to Y, then rewritten with a closing of a kind this build does not read
    rewriteState(t.home, X, (state) => ({ ...state, keeper: Y, keeperGen: 1, closed: { ...state.closed, q9: { how: 'expired', at: AT, revision: 1, asker: 'main' } } }));
    await t.service.read(X);
    expect(t.service.summary(X)).toMatchObject({ session: X, unreadable: true, open: 0, keeper: Y });
    for (const address of [X, Y]) {
      expect(t.service.resolve(address), address).toEqual({ storage: X, keeper: Y, keeperGen: 1, role: address === Y ? 'keeper' : 'predecessor' });
      expect(await t.service.current(address), address).toEqual({ keeper: Y, keeperGen: 1 });
      const picture = { session: address, judged: { keeper: Y, keeperGen: 1 }, mediaType: 'image/png',
        part: { id: 'example-picture-10', offset: 0, bytes: 8, data: 'iVBORw0KGgo=', sha256: '4c4b6a3be1314ab86138bef4314dde022e600960d8689a2c8f8631802d20dab6' } };
      expect(await wire(t.service).remote('sheet.uploadPart', picture, { clientClass: 'native-mac' })).toMatchObject({ ok: false });
      expect(await cardsPage(t.service, address, 0), address).toMatchObject({ unreadable: true, keeper: Y, keeperGen: 1, page: { session: address, exists: false, items: [], pages: 1 } });
      expect(await viewPage(t.service, address, 0), address).toMatchObject({ exists: false, items: [], keeper: Y, keeperGen: 1 });
    }
  });

  // The branch review's re-check: the refusal reads the record as the disk holds it, not as the watch last saw it
  it('refuses a remote put to a record rewritten unreadable a moment before, the watch not caught up', async () => {
    const t = start(undefined, { pollMs: 60_000, debounceMs: 60_000 }); // the watch does not read it again in this test
    seedRecord(t.home, 'two-surfaces', 'before', TWO);
    await t.service.read(TWO);
    expect(t.service.summary(TWO)).toMatchObject({ unreadable: false });
    rewriteState(t.home, TWO, (state) => ({ ...state, closed: { ...state.closed, q9: { how: 'expired', at: AT, revision: 1, asker: 'main' } } }));
    const handlers = wire(t.service);
    const line: SheetLine = { v: 1, key: 'maws-0000c63d', kind: 'answer', id: 'q1', revision: 1, picks: ['Yes'], by: 'maws' };
    expect(await handlers.remote('sheet.put', { session: TWO, lines: [line] }, { clientClass: 'native-mac' })).toMatchObject({ ok: false, why: 'refused' });
    expect(t.inbox(TWO)).toEqual([]);
  });

  // C6.3's walk (M4): the door the phone's page states does not depend on whether another record was read first
  it('states the door located before the page on a machine where it was never located, as on one where it was', async () => {
    const t = start();
    seedRecord(t.home, 'two-surfaces');
    await vi.waitFor(() => expect(t.service.summary(TWO)).not.toBeNull());
    expect(t.service.door()).toEqual({ known: false });
    const cold = (await wire(t.service).remote('sheet.cards', { session: TWO })) as { page: { door: unknown } };
    expect(cold.page.door).toEqual({ known: true, available: true });
    const warm = (await wire(t.service).remote('sheet.cards', { session: TWO })) as { page: { door: unknown } };
    expect(warm.page.door).toEqual(cold.page.door);
  });
});

// The question sheet's C6.3 (V4, B5 at the machine side): a body for the phone only of an open question's reference
describe('a body for the phone', () => {
  const REFS = '5eed0000-0000-4000-8000-000000000019';
  // The service with every body it is asked for recorded: a body's file is opened only through `body`
  const recording = (service: SheetService) => {
    const asked: SheetBodyRequest[] = [];
    // M4's fix round: the hash admitted and the bytes read in one verified read; what is asked is what was admitted
    const verifiedBody: SheetService['verifiedBody'] = (session, of, admits) => service.verifiedBody(session, of, (model) => (admits === undefined || admits(model)) && (asked.push(of), true));
    return { asked, service: { verifiedBody, resolve: (session: string) => service.resolve(session) } };
  };

  it('serves a reference of an open question, and refuses a closed question’s, an answer’s text file, an unknown hash and no sheet, opening nothing', async () => {
    const t = start();
    seedRecord(t.home, 'references');
    const readme = (await t.service.read(REFS))!.open.find((q) => q.id === 'q1')!.references.find((r) => r.path === 'README.md')!;
    const r = recording(t.service);
    expect(await cardsBody(r.service, REFS, readme.sha256)).toMatchObject({ allowed: true, body: { kind: 'text' } });
    expect(r.asked).toEqual([{ ref: readme.sha256 }]);
    expect(validateCommandOutput('sheet.cardsBody', await wire(t.service).remote('sheet.cardsBody', { session: REFS, ref: readme.sha256 })).ok).toBe(true);
    r.asked.length = 0;
    // an answer's long text, kept as a file of the record, named by its hash
    const textHash = 'e'.repeat(64);
    mkdirSync(join(t.home, 'sheet', REFS, 'texts'), { recursive: true });
    writeFileSync(join(t.home, 'sheet', REFS, 'texts', `${textHash}.txt`), 'a long answer');
    rewriteState(t.home, REFS, (state) => ({ ...state, pending: [outcome(1, { textFile: `texts/${textHash}.txt` })] }));
    // C8 (N21): each answer names the record it read, the session's own here, and no sheet as the session itself
    const refused = { allowed: false, keeper: REFS, keeperGen: 0 };
    expect(await cardsBody(r.service, REFS, textHash)).toEqual(refused);
    expect(await cardsBody(r.service, REFS, '0'.repeat(64))).toEqual(refused);
    expect(await cardsBody(r.service, NONE, readme.sha256)).toEqual({ allowed: false, keeper: NONE, keeperGen: 0 });
    rewriteState(t.home, REFS, withdrawn('q1', AT)); // its references now a closed question's alone
    expect(await cardsBody(r.service, REFS, readme.sha256)).toEqual(refused);
    expect(r.asked).toEqual([]);
  });
});

// The question sheet's C8 (M4's fix round): a remote body and the provenance it names come of one verified read, never
// of the model an earlier read left, nor of a model read after the bytes
describe('a remote body’s provenance', () => {
  const REFS = '5eed0000-0000-4000-8000-000000000019'; // references: q1 with three captured files
  it('names the keeper the disk holds now, the record moved since the last read and no watch having seen it', async () => {
    const t = start(undefined, { pollMs: 60_000, debounceMs: 60_000 }); // nothing reads the record but the calls below
    seedRecord(t.home, 'references');
    const readme = (await t.service.read(REFS))!.open.find((q) => q.id === 'q1')!.references.find((r) => r.path === 'README.md')!;
    const KEEPER = '5eed0000-0000-4000-8000-0000000c8b01';
    rewriteState(t.home, REFS, (state) => ({ ...state, keeper: KEEPER, keeperGen: 1 }));
    const handlers = wire(t.service);
    expect(await handlers.remote('sheet.body', { session: REFS, of: { ref: readme.sha256 } })).toMatchObject({ kind: 'text', keeper: KEEPER, keeperGen: 1 });
    expect(await cardsBody(t.service, REFS, readme.sha256)).toMatchObject({ allowed: true, body: { kind: 'text' }, keeper: KEEPER, keeperGen: 1 });
    // and the record that fell back says so, its pair unmoved
    rewriteState(t.home, REFS, (state) => ({ ...state, fallback: { successor: KEEPER, at: AT, why: 'asked' } }));
    expect(await handlers.remote('sheet.body', { session: REFS, of: { ref: readme.sha256 } })).toMatchObject({ keeper: KEEPER, keeperGen: 1, fellBack: true });
    expect(await t.service.current(REFS)).toEqual({ keeper: KEEPER, keeperGen: 1, fellBack: true });
  });
});

// The question sheet's C6.3 (§Q2): what admits a write or a body is a read that verified the record now, never the
// model an earlier read verified
describe('a read that cannot verify the record now', () => {
  it('answers not fresh where `read` answers the earlier model; a phone’s put is then busy and a body fails, the door not run and nothing opened; the phone’s cut draws that model and says it is not fresh', async () => {
    let moving = false;
    let seq = 100;
    const io: RecordIo = {
      ...recordIo,
      async readState(path) {
        const state = (await recordIo.readState(path)) as { seq: number };
        return moving ? { ...state, seq: (seq += 1) } : state;
      },
    };
    const t = start(io);
    const REFS = seedRecord(t.home, 'references');
    const model = await t.service.read(REFS);
    expect(await t.service.readVerified(REFS)).toEqual({ fresh: true, model });
    const bound: SheetBound = { key: 'desk-00000001', id: 'q1', revision: 1, digest: await questionDigest(model!.open[0]!) };
    moving = true;
    expect(await t.service.readVerified(REFS)).toEqual({ fresh: false });
    expect(await t.service.read(REFS)).toEqual(model);
    const handlers = wire(t.service);
    expect(await handlers.remote('sheet.put', { session: REFS, lines: [answer('desk-00000001', 'desk', 'q1')], bound: [bound] }, { clientClass: 'web-cards' })).toEqual({ ok: false, why: 'busy', message: 'The sheet is being written. Try again.' });
    // the phone's cut still draws, from the model last verified, and says it is not fresh (the branch review)
    expect(await cardsPage(t.service, REFS, 0)).toMatchObject({ fresh: false, unreadable: false, page: { exists: true, seq: model!.seq } });
    expect(await handlers.remote('sheet.cards', { session: REFS })).toMatchObject({ fresh: false, page: { exists: true } });
    const r = { asked: 0 };
    await expect(cardsBody({ verifiedBody: (s, of, admits) => t.service.verifiedBody(s, of, (m) => ((r.asked += 1), admits?.(m) ?? true)), resolve: () => null }, REFS, model!.open[0]!.references[0]!.sha256)).rejects.toThrow(/being written/);
    expect(r.asked).toBe(0);
    expect(t.inbox(REFS), 'the door was not run').toEqual([]);
    moving = false;
    expect(await t.service.readVerified(REFS)).toMatchObject({ fresh: true, model: { session: REFS } });
    expect(await cardsPage(t.service, REFS, 0)).toMatchObject({ fresh: true, page: { exists: true } });
  });
});

// The question sheet's C6.3 (§Q2): the phone's two reads are the endpoint's, as `sheet.session` is
describe('sheet.cards and sheet.cardsBody', () => {
  it('are refused to a client on the bus and served on its main path', async () => {
    const t = start();
    seedRecord(t.home, 'two-surfaces');
    const bus = fakeBus();
    registerSheetRemote(t.service, bus.register, { bindings: { ready: () => true, of: () => null } });
    expect(await bus.invoke('sheet.cards', { session: TWO })).toMatchObject({ ok: false, error: { code: 'forbidden_sender' } });
    expect(await bus.invoke('sheet.cardsBody', { session: TWO, ref: '0'.repeat(64) })).toMatchObject({ ok: false, error: { code: 'forbidden_sender' } });
    expect(await bus.main('sheet.cards', { session: TWO })).toMatchObject({ ok: true, value: { unreadable: false, page: { session: TWO, exists: true } } });
    expect(await bus.main('sheet.cardsBody', { session: TWO, ref: '0'.repeat(64) })).toEqual({ ok: true, value: { allowed: false, keeper: TWO, keeperGen: 0 } }); // C8 (M4): the pair it was judged under
  });
});
