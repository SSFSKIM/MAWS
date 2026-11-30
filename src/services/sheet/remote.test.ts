// The sheet service's remote side (the question sheet's C6.1, docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md
// §P3; M1): a page of the view and a lookup read through the real service over records built in a scratch home, a
// remote put stamped from its claim's class and refused for any class but a native device's before the stand-in door,
// the model and an upload refused to a remote context, and the endpoint's read of a binding.
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HandlerContext, HandlerOp } from '@shared/ipc/client';
import { validateCommandInput, validateCommandOutput } from '@shared/ipc/validate';
import type { SheetLine, SheetModel } from '@shared/sheet/model';
import { SHEET_VIEW_PAGE_BYTES, modelOfView, takePage, type HeldPages, type SheetViewItem, type SheetViewWhole } from '@shared/sheet/view';
import { fakeBus } from '../../../test/support/fake-bus';
import { FAKE_SMINOS, rewriteState, seedRecord } from '../../../test/support/sheet-records';
import { admitPut, byOf, lookup, registerSheetRemote, viewPage, type SheetBindings } from './remote';
import { createSheetService, registerSheet, type SheetService } from './service';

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

// A service over a scratch home with the stand-in door, as the spine composes it.
function start() {
  const home = tempDir();
  const ran = join(tempDir(), 'ran');
  const service = createSheetService({
    home: Promise.resolve(home),
    shell: Promise.resolve({ PATH: process.env.PATH ?? '', FAKE_SMINOS_RAN: ran }),
    env: { MAWS_SMINOS_CLI: FAKE_SMINOS },
    configHome: Promise.resolve(join(home, 'no-config')),
    sessionOf: () => null,
    onSessionsChanged: () => () => {},
    emit: () => {},
    timing: { pollMs: 40, debounceMs: 10, putMs: 10_000 },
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
  return {
    local: async (name: string, input: unknown) => handlers.get(name)!(input, { client }),
    remote: async (name: string, input: unknown, op?: Partial<HandlerOp>) =>
      handlers.get(name)!(input, { client, remote: true, ...(op === undefined ? {} : { op: { opId: 'op-1', opCreated: AT, member: 'member-a', device: 'device-1', fingerprint: 'fp', ...op } }) }),
  };
}

const answer = (key: string, by: SheetLine['by'], id = 'q1', picks = ['Yes']): SheetLine => ({ v: 1, key, kind: 'answer', id, revision: 1, picks, by });
type State = Parameters<Parameters<typeof rewriteState>[2]>[0];
const q1Of = (state: State) => state.questions.find((q) => q.id === 'q1')!;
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
    const service = { read: async (session: string) => models.get(session) ?? null, door: () => door };
    const before = [await viewPage(service, TWO, 0), await viewPage(service, '5eed0000-0000-4000-8000-0000000000a1', 0), await viewPage(service, NONE, 0)];
    door = { known: true, available: false, reason: 'No sminos is installed.' };
    const after = [await viewPage(service, TWO, 0), await viewPage(service, '5eed0000-0000-4000-8000-0000000000a1', 0), await viewPage(service, NONE, 0)];
    expect(after[0]!.door).toEqual(door);
    expect(after[1]).toEqual(before[1]);
    expect(after[2]).toEqual(before[2]);
    expect(after[1]!.door).toEqual({ known: false });
  });
});

// A10 at the cut, on records built here (the pin is never edited): what alone exceeds the bound still lets a small open
// question be listed, and answered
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

  it('cuts forty pending outcomes of 20,000 characters into more than one page, the open question in the last, no page past the bound', async () => {
    const t = start();
    seedRecord(t.home, 'two-surfaces');
    rewriteState(t.home, TWO, (state) => ({ ...state, pending: Array.from({ length: 40 }, (_, n) => outcome(n, { text: 't'.repeat(20_000) })) }));
    const { whole, pages } = await wholeView((input) => wire(t.service).remote('sheet.view', input), TWO);
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) expect(encoded(page)).toBeLessThanOrEqual(SHEET_VIEW_PAGE_BYTES);
    expect(parts(pages.at(-1)!).at(-1)).toBe('open:q1');
    expect(parts(whole.items)).toEqual([...Array.from({ length: 40 }, (_, n) => `pending:q${100 + n}`), 'open:q1']);
  });

  it('sends a question of 600 KiB ahead of a small one as a stub in its place, and the small one after it', async () => {
    const t = start();
    seedRecord(t.home, 'two-surfaces');
    rewriteState(t.home, TWO, (state) => ({
      ...state,
      nextId: 3,
      questions: [{ ...q1Of(state), id: 'q2', question: 'i'.repeat(600 * 1024), callId: 'toolu_01Imported', importedFrom: { callId: 'toolu_01Imported', index: 0 } }, q1Of(state)],
    }));
    const { whole, pages } = await wholeView((input) => wire(t.service).remote('sheet.view', input), TWO);
    expect(pages).toHaveLength(1);
    expect(parts(whole.items)).toEqual(['stub:open:q2', 'open:q1']);
    const stub = whole.items[0]!;
    expect(stub).toEqual({ part: 'stub', of: 'open', id: 'q2', revision: 1, handle: 'q2', header: 'Migration', asker: 'main', askedAt: '2026-11-23T09:02:00.000Z', callId: 'toolu_01Imported', multiSelect: false });
    expect(encoded(stub)).toBeLessThan(4096);
    const made = modelOfView(whole)!;
    expect(made.model.open.map((q) => q.id)).toEqual(['q2', 'q1']);
    expect([...made.tooLarge.questions]).toEqual(['q2']);
  });

  it('sends a pending outcome whose question has 4,000 options as a stub, and the items after it', async () => {
    const t = start();
    seedRecord(t.home, 'two-surfaces');
    const options = Array.from({ length: 4000 }, (_, n) => `option ${n} ${'o'.repeat(190)}`);
    const wide = outcome(1, { question: { askedAt: AT, asker: { agentId: 'agent-1', name: 'Reviewer' }, header: 'Wide', multiSelect: true, options, question: 'Pick?' }, picks: [options[0]!] });
    rewriteState(t.home, TWO, (state) => ({ ...state, pending: [wide, outcome(2, {})] }));
    const { whole } = await wholeView((input) => wire(t.service).remote('sheet.view', input), TWO);
    expect(parts(whole.items)).toEqual(['stub:pending:q101', 'pending:q102', 'open:q1']);
    expect(whole.items[0]).toEqual({
      part: 'stub', of: 'pending', key: 'page-pend0001', id: 'q101', revision: 1, kind: 'answer', by: 'page', at: AT, acceptedAt: AT, recipient: 'main', taken: false, acrossStop: false,
      header: 'Wide', asker: { agentId: 'agent-1', name: 'Reviewer' }, askedAt: AT, multiSelect: true,
    });
    expect(encoded(whole.items[0])).toBeLessThan(4096);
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
    });
    expect(await handlers.remote('sheet.lookup', asked)).toEqual(first);
    expect(await lookup(t.service, NONE, ['page-0000000a'], ['q8'])).toEqual({ seq: 0, sent: [], closed: {}, tooLarge: { keys: [], ids: [] } });
  });

  it('takes at most 200 keys and 200 ids, by the schema', () => {
    const keys = (n: number) => Array.from({ length: n }, (_, i) => `maws-${String(i).padStart(8, '0')}`);
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `q${i + 1}`);
    expect(validateCommandInput('sheet.lookup', { session: TWO, keys: keys(200), ids: ids(200) }).ok).toBe(true);
    expect(validateCommandInput('sheet.lookup', { session: TWO, keys: keys(201) }).ok).toBe(false);
    expect(validateCommandInput('sheet.lookup', { session: TWO, ids: ids(201) }).ok).toBe(false);
    expect(validateCommandInput('sheet.view', { session: TWO, page: -1 }).ok).toBe(false);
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

  it('refuses a claim of the phone’s class and a remote put with no claim before the door, which never runs', async () => {
    const t = start();
    seedRecord(t.home, 'two-surfaces');
    const handlers = wire(t.service);
    expect(await handlers.remote('sheet.put', { session: TWO, lines: [answer('desk-00000001', 'desk')] }, { clientClass: 'web-cards' })).toEqual({ ok: false, why: 'refused', message: 'This device cannot write to a sheet.' });
    expect(await handlers.remote('sheet.put', { session: TWO, lines: [answer('maws-00000001', 'maws')] })).toEqual({ ok: false, why: 'refused', message: 'A remote put is a claimed act.' });
    expect(await handlers.remote('sheet.put', { session: TWO, lines: [answer('maws-00000002', 'maws')] }, {})).toEqual({ ok: false, why: 'refused', message: 'This device cannot write to a sheet.' });
    expect(t.inbox(TWO)).toEqual([]);
    expect(t.ran()).toEqual([]);
  });

  it('says `desk` for the phone’s class and `maws` for a native device’s, and admits only the latter', () => {
    expect(byOf('web-cards')).toBe('desk');
    expect(byOf('native-mac')).toBe('maws');
    expect(admitPut('native-mac', TWO, [])).toBeNull();
    expect(admitPut('web-cards', TWO, [])).toMatchObject({ ok: false, why: 'refused' });
    expect(admitPut(undefined, TWO, [])).toMatchObject({ ok: false, why: 'refused' });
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

  // The reply a caller of the command meets (C6.1 M2's askSheetSession reads it as the sheet unavailable), through the
  // router's codec as main and mawsd's front answer a main-only command
  it('answers an internal error through the bus while the index is not ready, for no session and for a named one alike', async () => {
    const bus = fakeBus();
    registerSheetRemote(start().service, bus.register, { bindings: { ready: () => false, of: () => ({ appSessionId: 'app-1', launchedBy: null }) } });
    const refused = { ok: false, error: { code: 'internal', message: 'The index is unavailable: no session is placed.' } };
    expect(await bus.main('sheet.session', {})).toEqual(refused);
    expect(await bus.main('sheet.session', { session: TWO })).toEqual(refused);
    expect(await bus.invoke('sheet.session', {})).toMatchObject({ ok: false, error: { code: 'forbidden_sender' } }); // main-only
  });
});
