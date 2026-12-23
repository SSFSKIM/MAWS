// A question of another Mac answered in the app, on the hub's local runtime (docs/doperpowers/plans/2026-12-22-hosted-
// store-h8-app.md, section 6; Acceptance 12 and 15): the app's one client (src/main/store/store.ts), main's judge of what
// waits (src/main/store/waits.ts) and the window's sheet host (@shared/store-client/hosts/sheet), for a member's native
// device, over a real hub's member routes and feed (desk-hub's Worker in Miniflare, no site listed) and a built `mawsd`
// with its questions on (question-machine.ts, H4's scene). Offline is the daemon stopped.
//
// Stand-ins, said here once: the link to that Mac (what main is handed of it is written by each case; a Send over it is
// the door run at the Mac, as the daemon's own link does); the door (test/support/fake-sminos-cli.mjs), whose set-aside of
// a key met twice is the reader's, with sminos's own in its pinned set; and the minute after a Mac's return, which is
// waited by moving the judge's clock. Skipped without a build, as H4's is.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFailed, vi } from 'vitest';
import { questionOfItem } from '@shared/attention/sheet-item';
import type { AttentionItem } from '@shared/graph/attention';
import type { MachineRef } from '@shared/machine/ref';
import { waitingQuestions, type SheetLine } from '@shared/sheet/model';
import { sheetOfRecord } from '@shared/sheet/store';
import { sheetPresses, storeSheetHost } from '@shared/store-client/hosts/sheet';
import type { LocalHub } from '../../apps/desk-hub/test/support/local';
import { ORG } from '../../apps/desk-hub/test/support/local';
import { TestOrg } from '../../apps/desk-hub/test/support/rl1';
import { StoreMember } from '../../apps/desk-hub/test/support/store-member';
import { orgFiles } from '../../src/main/org/files';
import { wsSocket } from '../../src/main/org/registry-feed';
import { heldOrgSession, type SignedIn } from '../../src/main/org/session';
import { createStore, type Store } from '../../src/main/store/store';
import { createStoreWaits, RETURN_HOLD_MS, type LinkSaid } from '../../src/main/store/waits';
import { fixtureSession } from '../support/sheet-records';
import { MAWSD, until, writeFakeTailnet } from './fleet-machine';
import { startMiniflareHub } from './miniflare-hub';
import { acceptedLine, askedAll, QuestionMachine, storedQuestion } from './question-machine';

vi.setConfig({ testTimeout: 5 * 60_000, hookTimeout: 180_000 });

const R = fixtureSession('answer-applied');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('a pasted picture')]);
let scratch: string;
let preload: string;
let hub: LocalHub;
let stopHub: () => Promise<void>;
let org: TestOrg;
let owner: StoreMember;
let made = 0;
const machines: QuestionMachine[] = [];
const closing: Array<() => Promise<void> | void> = [];

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'maws-question-app-'));
  preload = join(scratch, 'fake-tailnet.cjs');
  writeFakeTailnet(preload);
  if (!existsSync(MAWSD)) return;
  ({ hub, stop: stopHub } = await startMiniflareHub({ store: { sites: [] } }));
  org = await TestOrg.root(hub);
  owner = await StoreMember.owner(org);
});
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
  for (const q of machines.splice(0)) await q.fleet.dispose();
});
afterAll(async () => {
  await stopHub?.();
  rmSync(scratch, { recursive: true, force: true });
});

/** Another Mac of the owner's with one sheet, three questions open on it, its copy at the hub. */
async function mac(): Promise<QuestionMachine> {
  const q = await QuestionMachine.create(scratch, preload, hub, `question-app-${++made}`);
  machines.push(q);
  onTestFailed(() => void process.stdout.write(`--- ${q.fleet.name}'s mawsd log\n${q.log()}\n`));
  q.put({ session: R, alias: 'seat', owners: ['@machine'] });
  q.seed('answer-applied', undefined, askedAll(storedQuestion(3, 'Third', 'A third?')));
  await q.fleet.start();
  await q.fleet.enroll(org, [owner.id]);
  return q;
}

/** The app as one start of it on the owner's Mac makes it, and a window's sheet of `q`'s session. */
function app(q: QuestionMachine) {
  const machine = q.ref as MachineRef;
  const { device, channel } = owner.mac;
  const signedIn = {
    identity: { org: ORG, member: owner.id, device: device.id, clientClass: 'native-mac', channelKey: channel, build: 'suite', capabilities: [] },
    view: {},
    stepUp: {},
    hub: { url: hub.url, headers: async () => ({ 'x-desk-standin-user': owner.email }) },
  } as unknown as SignedIn;
  const lines: string[] = [];
  const log = (line: string) => void lines.push(line);
  onTestFailed(() => void process.stdout.write(`--- the app's log\n${lines.join('\n')}\n`));
  const store: Store = createStore({
    session: heldOrgSession(signedIn),
    standing: () => 'in',
    loaded: Promise.resolve(),
    local: 'this-mac-0000000000',
    files: orgFiles({ userData: mkdtempSync(join(scratch, 'user-data-')), log: () => {} }),
    links: { linked: () => [], kinds: () => null, unread: () => null, onChanged: () => () => {} },
    emit: () => {},
    fetch: ((url: string, init: RequestInit) => fetch(url, init)) as typeof fetch,
    socket: wsSocket,
    reReadMs: 1_000,
    log,
  });
  let ahead = 0;
  const waits = createStoreWaits({ store, words: () => new Map(), onWords: () => () => {}, laneOf: () => null, member: () => owner.id, now: () => Date.now() + ahead, log });
  closing.push(() => waits.close(), () => store.close());
  const copy = {
    records: (ref: string, kind: string) => store.records(ref, kind),
    presses: (ref: string, kind: string) => store.machines().find((m) => m.ref === ref)?.kinds.find((k) => k.kind === kind)?.presses ?? [],
  };
  const host = storeSheetHost({
    machine,
    copy,
    acts: {
      press: (act) => store.press({ ...act, record: act.record! }),
      again: (press) => store.again(press),
      cancelPress: (ref, press) => store.cancel(ref, press),
      upload: async (ref, bytes) => {
        const sent = await store.upload(ref, bytes);
        if (!sent.ok) throw new Error(sent.message);
        return sent.sha256;
      },
    },
    client: { fileBytes: () => Promise.reject(new Error('not read here')) },
    frames: { frame: () => Promise.resolve({ ok: false }) },
    by: 'maws',
    openLink: () => {},
    diagrams: false,
    log,
  });
  const presses = () => sheetPresses(copy, machine, 'maws');
  const sheet = () => {
    const read = store.records(machine, 'question').find((r) => r.envelope.id === R);
    const copied = read === undefined ? null : sheetOfRecord(read, presses());
    return copied?.is === 'sheet' ? copied : null;
  };
  /** The Mac shown offline with nothing ever heard of it over a link, or awake with what its link lists. */
  const offline = () => waits.over(machine, { greyed: true, up: false, sessions: new Map(), unplaced: [] });
  const awake = (...items: AttentionItem[]) => waits.over(machine, { greyed: false, up: true, sessions: new Map([[R, items]]), unplaced: [] } satisfies LinkSaid);
  const answer = (id: string, fields: Partial<SheetLine> = {}): SheetLine => {
    const question = sheet()!.model.open.find((q) => q.id === id)!;
    return { v: 1, key: host.newKey(), kind: 'answer', id, revision: question.revision, picks: [question.options[0]!.label], text: `answered ${id}`, images: [], by: 'maws', ...fields };
  };
  return {
    store, waits, host, sheet, offline, awake, answer,
    // the hub's list of machines says that a new one serves the store at its next reading, after its first records may be here
    ready: () => until(() => store.machines().some((m) => m.ref === machine) && sheet(), 'the sheet in the app', 60_000),
    /** A Send of the sheet as it is drawn; its press's key. */
    async send(...sent: SheetLine[]): Promise<string> {
      const pressed = await host.press(R, sent, sheet()!.shown);
      if (pressed.sent !== 'recorded') throw new Error(`the press: ${JSON.stringify(pressed)}`);
      return pressed.press;
    },
    at: (press: string) => presses().find((p) => p.key === press)?.standing,
    answered: (press: string) => until(() => ((at) => (at?.state === 'answered' ? at : null))(presses().find((p) => p.key === press)?.standing), `press ${press} answered`, 120_000),
    minute: () => void (ahead += RETURN_HOLD_MS + 1_000),
    /** The item of a question as either road makes it. */
    item: (id: string): AttentionItem => offline()!.sessions.get(R)!.find((i) => questionOfItem(i.id)?.questionId === id)!,
  };
}
const listed = (said: { sessions: Map<string, AttentionItem[]> } | null) => (said?.sessions.get(R) ?? []).map((item) => questionOfItem(item.id)!.questionId);
/** A line as a Send over the link hands it to the door. */
const overLink = (line: SheetLine) => ({ ...line }) as unknown as Record<string, unknown>;
const inboxOf = (q: QuestionMachine) => {
  const path = join(q.record(R), 'inbox.jsonl');
  return existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as { key: string }) : [];
};

describe.skipIf(!existsSync(MAWSD))('a question of another Mac in the app, on the hub’s local runtime', () => {
  it('15, 12: of a Mac offline since before the app started, it has a row and can be answered; a Send the link never confirmed goes under its own key, and is in the record once', async () => {
    const q = await mac();
    const before = app(q);
    await before.ready();
    await q.fleet.stop();
    // a Send over the link: the door took it, and its answer was lost with the link
    const first = before.answer('q1');
    expect((await q.putAtMac(R, [overLink(first)])).status).toBe(0);
    await before.store.close();

    const a = app(q); // the app started again, that Mac still away
    await a.ready();
    const said = a.offline()!;
    expect(listed(said)).toEqual(['q1', 'q2', 'q3']); // the copy cannot know of the line
    expect(a.waits.rows()).toMatchObject([{ machine: q.ref, session: R, lane: 'A' }]);
    expect([...said.answerable].map((id) => questionOfItem(id)!.questionId)).toEqual(['q1', 'q2', 'q3']);
    expect(said.stored).toMatchObject([{ session: R, row: R, settled: [], beside: [] }]);

    const press = await a.send(first); // Send again: the same line
    expect(listed(a.offline())).toEqual(['q2', 'q3']); // under way, so in no list
    const picture = await a.host.saveImage!(R, { mediaType: 'image/png', bytes: PNG });
    if (!picture.ok) throw new Error(picture.why);
    const second = await a.send(a.answer('q2', { images: [picture.path] }));
    expect(listed(a.offline())).toEqual(['q3']);

    await q.fleet.start();
    expect(await a.answered(press)).toMatchObject({ receipt: { sheet: 'appended' } });
    expect(await a.answered(second)).toMatchObject({ receipt: { sheet: 'appended' } });
    expect([...inboxOf(q), ...q.pressFile(R)].filter((line) => line.key === first.key).length).toBeGreaterThanOrEqual(1);
    expect(q.staged(R)).toEqual([picture.path.replace('uploads/', '')]);
    const model = await q.model(R);
    expect(model.sent.filter((entry) => entry.key === first.key)).toHaveLength(1);
    expect(model.open.find((question) => question.id === 'q1')!.queued?.key).toBe(first.key);
    // the step takes it once, and the app has nothing left to hold of it
    q.step(R, { [first.key]: { at: '2026-12-22T11:00:00.000Z', id: 'q1', kind: 'answer', verdict: 'applied' } }, { edit: acceptedLine(first as { key: string; id: string }, '2026-12-22T11:00:00.000Z', 'maws') });
    expect((await q.model(R)).pending.map((outcome) => outcome.key)).toEqual([first.key]);
    await until(() => !a.store.acts().some((act) => act.press === press), 'the Send settled', 60_000);
    expect(a.store.held().untold).toEqual([]);
  });

  it('12: Take back of a Send the link never confirmed: the Mac never acts on it, though the first try arrives after', async () => {
    const q = await mac();
    const a = app(q);
    await a.ready();
    await q.fleet.stop();
    const line = a.answer('q1'); // tried over the link, and still on its way
    const press = await a.send(line);
    a.host.cancel(press);
    const back = await a.send({ v: 1, key: a.host.newKey(), kind: 'retract', target: line.key, by: 'maws' });
    await until(() => ((at) => at?.state === 'answered' && 'end' in at)(a.at(press)), 'the press taken back');
    expect(listed(a.offline())).toEqual(['q1', 'q2', 'q3']); // open again, its words the owner's to send or not

    await q.fleet.start();
    expect(await a.answered(back)).toMatchObject({ receipt: { sheet: 'appended' } });
    expect((await q.putAtMac(R, [overLink(line)])).status).toBe(0); // the first try arrives
    const model = await q.model(R);
    expect(model.open.find((question) => question.id === 'q1')!.queued).toBeUndefined();
    expect(model.sent.filter((entry) => entry.key === line.key)).toMatchObject([{ state: 'queued', cancelled: true }]);
    expect(waitingQuestions(model).map((question) => question.id)).toContain('q1');
  });

  it('12: a minute after the Mac is back a press still waiting is taken back, and one its Mac holds is left; the question and the sheet are the link’s, and the same line over the link is in the record once', async () => {
    const q = await mac();
    const a = app(q);
    await a.ready();
    await q.fleet.stop();
    const links = [a.item('q1'), a.item('q2'), a.item('q3')];
    const waiting = await a.send(a.answer('q1'));
    a.offline();
    // the link stands while the Mac's own way to the hub does not
    expect(listed(a.awake(...links))).toEqual(['q2', 'q3']);
    expect(a.awake(...links)!.stored).toMatchObject([{ session: R }]);
    a.minute();
    expect(a.awake(...links)).toBeNull(); // the link's, whole
    await until(() => ((at) => at?.state === 'answered' && 'end' in at)(a.at(waiting)), 'the press taken back');
    expect(q.pressFile(R)).toEqual([]);

    // offline once more; then back, its door not answering
    a.offline();
    q.hold('before');
    await q.fleet.start();
    const line = a.answer('q2');
    const handed = await a.send(line);
    await until(() => a.at(handed)?.state === 'handed', 'the press handed', 60_000);
    expect(listed(a.awake(...links))).toEqual(['q1', 'q3']);
    a.minute();
    expect(a.awake(...links)).toBeNull();
    const again = q.putAtMac(R, [overLink(line)]); // Send again, over the link
    q.release('before');
    expect((await again).status).toBe(0);
    expect(await a.answered(handed)).toMatchObject({ receipt: { sheet: 'appended' } });
    const model = await q.model(R);
    expect(model.sent.filter((entry) => entry.key === line.key)).toHaveLength(1);
    expect(model.open.find((question) => question.id === 'q2')!.queued?.key).toBe(line.key);
  });
});
