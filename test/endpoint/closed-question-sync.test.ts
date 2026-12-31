// The hosted store's `closed-question` kind syncing (docs/doperpowers/specs/2026-12-31-hosted-page-whole-design.md,
// acceptance 3): the store's engine over the double of the hub, the kind over mawsd's own source and a scratch sminos home
// seeded from the pinned set. "The hub holds" is read from the double.
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { StoreRead } from 'org-protocol';
import { CLOSED_KEPT_MS, CLOSED_KIND, closedId, closedOf } from '@shared/sheet/closed-store';
import { ClosedQuestionKind } from '../../src/endpoint/question/closed-kind';
import { closedQuestionSource } from '../../src/mawsd/closed-question-seam';
import { closeWhole, fixtureSession, rewriteState, seedRecord } from '../support/sheet-records';
import { OWNER } from './fleet-support';
import { QuestionRecordsFake } from './question-support';
import { StoreHub } from './store-hub';
import { daemon, ENROLLED, enrolledState, scratch, until } from './store-rig';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const S = fixtureSession('references'); // two open questions, the first with three references
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('a pasted picture')]);
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

async function machine() {
  const dirs = scratch(cleanups as Array<() => void>, 'maws-closed-');
  const stateDir = join(dirs, 'endpoint');
  await enrolledState(stateDir, ENROLLED);
  const home = join(dirs, 'sminos');
  fs.mkdirSync(home, { recursive: true });
  const hub = new StoreHub();
  const records = new QuestionRecordsFake();
  const source = closedQuestionSource(async () => home);
  const clock = { ahead: 0 };
  seedRecord(home, 'references');
  records.put({ session: S, alias: 'seat', project: 'work', lane: 'A', state: 'idle', owners: ['@machine'] });
  const start = async () => {
    const kind = new ClosedQuestionKind({ source, on: true, records, machineOwners: () => ({ owners: Promise.resolve([OWNER]), stands: () => true }), now: () => Date.now() + clock.ahead });
    const d = daemon(stateDir, hub, [kind.kind]);
    cleanups.push(() => d.over());
    records.link();
    d.connect();
    await until(() => hub.list(CLOSED_KIND) !== null, 'the first list');
    await d.idle();
    return { d, kind };
  };
  const held = (question: string) => hub.records(CLOSED_KIND).find(({ record }) => record.envelope.id === closedId(S, question));
  return { home, record: join(home, 'sheet', S), hub, records, clock, start, held };
}
const paste = (m: Awaited<ReturnType<typeof machine>>) => {
  fs.mkdirSync(join(m.record, 'uploads'), { recursive: true });
  fs.writeFileSync(join(m.record, 'uploads', 'maws-a.png'), PNG);
};

describe('a question that closed', () => {
  it('reaches the hub whole with the pictures of both, says nothing to anyone, and lapses 14 days after it closed', async () => {
    const m = await machine();
    paste(m);
    const at = ago(24 * HOUR);
    closeWhole(m.home, S, 'q1', at, { text: 'As drawn, but in blue.', images: ['uploads/maws-a.png'] });
    await m.start();
    const { record, whole } = m.held('q1')!;
    expect(whole).toBe(true);
    expect(record.envelope).toMatchObject({ whose: { of: 'session', session: S, owners: [OWNER] }, lapses: new Date(Date.parse(at) + CLOSED_KEPT_MS).toISOString() });
    expect(record.envelope.notice).toBeUndefined();
    const body = closedOf(record as unknown as StoreRead)!;
    expect(body.closed).toMatchObject({ kept: 'whole', how: 'answered', answer: { text: 'As drawn, but in blue.' } });
    const hash = createHash('sha256').update(PNG).digest('hex');
    expect(body.pictures).toEqual([{ path: 'uploads/maws-a.png', sha256: hash, type: 'image/png' }]);
    const asked = body.closed.kept === 'whole' ? body.closed.question.references.map(({ sha256 }) => sha256) : [];
    expect(new Set(m.hub.files.keys())).toEqual(new Set([hash, ...asked]));
    expect(m.held('q2')).toBeUndefined(); // still open
  });

  it('shows without a picture that is gone, before a read and after one', async () => {
    const m = await machine();
    paste(m);
    closeWhole(m.home, S, 'q1', ago(HOUR), { images: ['uploads/maws-a.png'], text: 'This one' });
    const refs = fs.readdirSync(join(m.record, 'refs'));
    fs.rmSync(join(m.record, 'refs', refs[0]!));
    // gone between the read that named it and its upload
    m.hub.rewrite('records', (answer) => {
      fs.rmSync(join(m.record, 'uploads', 'maws-a.png'));
      return answer;
    });
    await m.start();
    await until(() => m.held('q1')?.whole === true && m.held('q1')!.record.envelope.bytes.length === refs.length - 1, 'the question without them');
  });

  it('is not sent once 14 days are over, nor for a session the machine holds no record of', async () => {
    const m = await machine();
    closeWhole(m.home, S, 'q1', ago(CLOSED_KEPT_MS + HOUR), 'dismissed');
    closeWhole(m.home, S, 'q2', ago(HOUR), 'dismissed');
    const { d } = await m.start();
    expect(m.held('q1')).toBeUndefined();
    expect(m.held('q2')).toBeDefined();
    rewriteState(m.home, S, (state) => ({ ...state, keeper: '5eed0000-0000-4000-8000-0000000000d1', keeperGen: 1 }));
    await until(() => m.held('q2') === undefined, 'the sheet of a session not known here gone');
    await d.idle();
  });

  it('goes as its start and its whole answer where it is too large for a record', async () => {
    const m = await machine();
    const path = join(m.record, 'state.json');
    const state = JSON.parse(fs.readFileSync(path, 'utf8')) as { questions: Array<Record<string, unknown>> };
    state.questions[0]!.context = 'a long mockup '.repeat(60_000);
    fs.writeFileSync(path, JSON.stringify(state));
    closeWhole(m.home, S, 'q1', ago(HOUR), { text: 'Yes. '.repeat(1_000) });
    await m.start();
    expect(closedOf(m.held('q1')!.record as unknown as StoreRead)!).toMatchObject({ cut: true, closed: { kept: 'start', answer: { text: 'Yes. '.repeat(1_000) } } });
  });
});
