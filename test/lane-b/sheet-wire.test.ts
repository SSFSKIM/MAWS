// The app's hold on what the endpoint sends of a question sheet (the question sheet's C6.2,
// docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md, M2's Decisions; the composite's Y1): what the real
// endpoint answers a native device, over C6.1's world (test/endpoint/sheet-world.ts) and its client
// (test/support/sheet-device.ts), handed to the reader this app reads it with. The endpoint is edited beside this child,
// so a shape that moves there fails here, not in a window. Each case dials its own channel and ends within seconds of
// its last message: the client answers no ping, and the endpoint closes a channel left idle for about 15 s.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChannelMessage } from 'org-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import type { AttentionItem } from '@shared/graph/attention';
import type { SheetLine } from '@shared/sheet/model';
import { modelOfView, SheetLookupSchema, SheetViewPageSchema, takePage, type SheetViewPage } from '@shared/sheet/view';
import { readAttentionChange, readAttentionSnapshot } from '../../src/main/lane-b/remote-attention';
import { bodyResultOf, putResultOf, readSheetChange, readSheetSnapshot } from '../../src/main/lane-b/remote-sheet';
import type { ActOutcome } from '../../src/main/machines/remote/link';
import { sheetWorld, stopSheetWorlds } from '../endpoint/sheet-world';
import { asked, rewriteState, seedRecord } from '../support/sheet-records';

afterEach(() => stopSheetWorlds());

const SHEET = ['rl2.sheet'];
const AT = '2026-11-30T10:00:00.000Z';
const S = '5eed0000-0000-4000-8000-0000000c6201';
const README = '636f2a98b78bdd9c206c1a6c89856a968446fcdc89ceaeb78b1e52379d9c7586'; // the references fixture's README, open on q1
const PNG = '36c907715b80d7cdad0e196256966a3353b771387aefb1116d8769dacc81b675'; // and its image
const answer = (key: string): SheetLine => ({ v: 1, key, kind: 'answer', id: 'q1', revision: 1, picks: ['Yes'], by: 'maws' });
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
async function until<T>(read: () => T | undefined, what: string, ms = 10_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) {
    const value = read();
    if (value !== undefined) return value;
  }
  throw new Error(`never: ${what}`);
}
/** A terminal session's sheet item, as the machine lists it under the app session its index joins the record to. */
const sheetItem = (q: string): AttentionItem =>
  ({ id: `sheet:${S}:${q}`, appSessionId: 'app-t', sessionId: S, kind: 'async_input', request: { requestId: q, toolUseId: `call-${q}`, taskId: null, agentId: null }, summary: 'Which one?', createdAt: AT, state: 'pending', stateChangedAt: AT, expiresAt: null }) as unknown as AttentionItem;

describe('what the endpoint answers, read as the app reads it', () => {
  it('a page of the view, a lookup, a body and a body over the bound', { timeout: 30_000 }, async () => {
    const w = await sheetWorld();
    const { A, a1 } = w.org;
    seedRecord(w.home, 'references', 'before', S);
    w.records.set({ lane: 'A', session: S, owners: [A] });
    const a = await w.open(a1, A, SHEET);

    const view = await a.view(S, 0);
    expect(view.ok).toBe(true);
    const page = SheetViewPageSchema.parse((view as { output: unknown }).output) as unknown as SheetViewPage;
    const { whole } = takePage(null, page);
    expect(whole).not.toBeNull();
    expect(modelOfView(whole!)?.model.open.map((question) => question.id)).toEqual(['q1', 'q2']);

    const lookup = await a.lookup(S, ['maws-00000001'], ['q1']);
    expect(lookup.ok).toBe(true);
    expect(SheetLookupSchema.safeParse((lookup as { output: unknown }).output).success).toBe(true);

    const text = await a.body(S, { ref: README });
    expect(text.ok).toBe(true);
    expect(bodyResultOf(w.ref, (text as { output: unknown }).output)).toMatchObject({ ok: true, value: { kind: 'text', text: expect.any(String) } });
    const png = (bytes: number) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(bytes - 8, 7)]);
    writeFileSync(join(w.home, 'sheet', S, 'refs', PNG), png(3.5 * 1024 * 1024));
    const large = await a.body(S, { ref: PNG });
    expect(large.ok).toBe(true);
    expect(bodyResultOf(w.ref, (large as { output: unknown }).output)).toMatchObject({ ok: false, error: { code: 'internal', issues: { refusal: 'too-large' } } });
  });

  it('a put’s `done`, and a put refused `grade`', { timeout: 30_000 }, async () => {
    const w = await sheetWorld();
    const { A, B, a1, b1 } = w.org;
    seedRecord(w.home, 'two-surfaces', 'before', S);
    w.records.set({ lane: 'A', session: S, owners: [A], shares: [{ member: B, grade: 'view' }] });

    const a = await w.open(a1, A, SHEET);
    const done = await a.put(S, [answer('maws-0000c621')]);
    expect(done.ack).toEqual({ state: 'accepted' });
    expect(putResultOf(w.ref, done.outcome as Exclude<ActOutcome, { state: 'unknown' }>)).toEqual({ ok: true, results: [{ key: 'maws-0000c621', state: 'queued' }] });

    // an `ack refused` on an act no other copy preceded is the link's `refused` with its reason (src/main/machines/remote/acts.ts)
    const b = await w.open(b1, B, SHEET);
    const refused = await b.put(S, [answer('maws-0000c622')]);
    expect(refused.ack).toEqual({ state: 'refused', reason: 'grade' });
    const reason = (refused.ack as { reason: string }).reason;
    expect(putResultOf(w.ref, { state: 'refused', reason })).toEqual({ ok: false, why: 'refused', message: 'you can read this session but not act on it' });
  });

  it('the `sheet` feed’s snapshot and a change', { timeout: 30_000 }, async () => {
    const w = await sheetWorld({ feeds: true });
    const { A, a1 } = w.org;
    seedRecord(w.home, 'two-surfaces', 'before', S);
    w.records.set({ lane: 'A', session: S, owners: [A] });
    // the service finds a record seeded after its start at its next poll; the feed's snapshot is its list then
    for (const end = Date.now() + 10_000; !(await w.service.list()).some((held) => held.session === S); await sleep(20)) if (Date.now() > end) throw new Error('never: the service holds the record');
    const a = await w.open(a1, A, SHEET);
    expect(await a.subscribe()).toMatchObject({ t: 'subbed' });
    const snapshot = await until(() => a.snapshots()[0], 'the feed’s snapshot');
    const summaries = readSheetSnapshot(snapshot);
    expect(summaries).toEqual([expect.objectContaining({ session: S })]);
    const open = summaries![0]!.open;

    rewriteState(w.home, S, asked('And another?', AT, 'call-c62'));
    const body = await until(() => a.changes()[0], 'the feed’s change');
    expect(readSheetChange(body)).toEqual({ session: S, summary: expect.objectContaining({ session: S, open: open + 1 }) });
  });

  it('the attention feed’s snapshot and a change, on a channel where both sides listed `rl2.sheet`', { timeout: 30_000 }, async () => {
    const w = await sheetWorld({ feeds: true });
    const { A, a1 } = w.org;
    seedRecord(w.home, 'two-surfaces', 'before', S);
    w.records.set({ lane: 'A', session: S, owners: [A] }); // a terminal session, which only a listing device is sent
    const items = [sheetItem('q1')];
    w.bus.register('attention.snapshot', () => ({ items, silent: [`sheet:${S}:q1`] }) as never);
    w.bus.register('attention.list', () => items);
    const a = await w.open(a1, A, SHEET);
    const from = a.inbox.length;
    await a.channel.send({ t: 'sub', sub: 'att', feed: 'attention', cursor: null, credit: 4 * 1024 * 1024 } as ChannelMessage);
    const opened = await a.next<{ t: string; reason?: string }>(from, (m) => (m.t === 'subbed' || m.t === 'ended') && (m as { sub?: string }).sub === 'att');
    expect(opened.t).toBe('subbed');
    const snapshot = await until(() => a.snapshots('att')[0], 'the attention snapshot');
    const read = readAttentionSnapshot(snapshot);
    expect(read).not.toBeNull();
    expect([...read!.silent!]).toEqual([`sheet:${S}:q1`]);
    expect(readAttentionChange({ appSessionId: 'app-t', items: read!.items })).toEqual({ app: 'app-t', items, silent: [] });

    w.bus.emit('attention.changed', { appSessionId: 'app-t', items: [sheetItem('q1'), sheetItem('q2')], silent: [`sheet:${S}:q2`] } as never);
    const body = await until(() => a.changes('att')[0], 'the attention change');
    expect(readAttentionChange(body)).toEqual({ app: 'app-t', items: [sheetItem('q1'), sheetItem('q2')], silent: [`sheet:${S}:q2`] });
  });
});
