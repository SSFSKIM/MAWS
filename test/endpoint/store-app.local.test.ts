// The app's one client of the hosted store on the hub's local runtime (docs/doperpowers/plans/2026-12-22-hosted-store-h8-
// app.md, Acceptance 1, 3 and 6): src/main/store/store.ts as the app's main process makes it, for a member's native
// device, over a real hub's member routes and feed (desk-hub's Worker in Miniflare, the store on with no site listed), reading and
// pressing the tasks of built `mawsd` daemons with the board's kind on (task-machine.ts, H3's scene; what its board and
// its door do is that file's head).
//
// Its re-read is made every second; its other waits are the app's. Acceptance 6's standings are read as a window reads
// them, from what the client tells it. Acceptance 2 (a lost hint), 4 (what is told after a restart), 5 (a link that lists
// no kind) and every other turn of the client's life are src/main/store/store.test.ts's. Skipped without a build, as H3's is.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFailed, vi } from 'vitest';
import { boardPresses, copiedBoard } from '@shared/store-client/hosts/board';
import { partCopyOf } from '@shared/store-client/parts';
import { WindowCopy, type StoreChange } from '@shared/store-client/window';
import { boardCounts } from '@shared/task-board/counts';
import { awaited, awaiting } from '@shared/task-board/presses';
import type { LocalHub } from '../../apps/desk-hub/test/support/local';
import { ORG } from '../../apps/desk-hub/test/support/local';
import { revokedDevice } from '../../apps/desk-hub/test/support/org';
import { TestOrg } from '../../apps/desk-hub/test/support/rl1';
import { StoreMember } from '../../apps/desk-hub/test/support/store-member';
import { orgFiles } from '../../src/main/org/files';
import { wsSocket } from '../../src/main/org/registry-feed';
import { heldOrgSession, type SignedIn } from '../../src/main/org/session';
import { STORE_ACTS_FILE } from '../../src/main/store/acts-file';
import { createStore, type Store, type StoreActInput } from '../../src/main/store/store';
import { boardStep } from '../support/task-board-records';
import { MAWSD, until, writeFakeTailnet } from './fleet-machine';
import { startMiniflareHub } from './miniflare-hub';
import { PIN_ASKER, pinStore, TaskMachine, type BoardStore } from './task-machine';

vi.setConfig({ testTimeout: 5 * 60_000, hookTimeout: 180_000 });

let scratch: string;
let preload: string;
let hub: LocalHub;
let stopHub: () => Promise<void>;
let org: TestOrg;
let owner: StoreMember;
let made = 0;
const machines: TaskMachine[] = [];
const apps: App[] = [];

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'maws-store-app-'));
  preload = join(scratch, 'fake-tailnet.cjs');
  writeFakeTailnet(preload);
  if (!existsSync(MAWSD)) return;
  ({ hub, stop: stopHub } = await startMiniflareHub({ store: { sites: [] } }));
  org = await TestOrg.root(hub);
  owner = await StoreMember.owner(org);
});
afterEach(async () => {
  for (const app of apps.splice(0)) await app.store.close();
  for (const t of machines.splice(0)) await t.machine.dispose();
});
afterAll(async () => {
  await stopHub?.();
  rmSync(scratch, { recursive: true, force: true });
});

/** A machine `member` owns, its board `store`, started and enrolled. */
async function machine(base: string, member: StoreMember, store: BoardStore): Promise<TaskMachine> {
  const t = await TaskMachine.create(scratch, preload, hub, `${base}-${++made}`);
  machines.push(t);
  onTestFailed(() => void process.stdout.write(`--- ${t.name}'s mawsd log\n${t.machine.log()}\n`));
  t.machine.put({ session: PIN_ASKER, alias: 'asker', owners: ['@machine'] });
  t.write(store);
  await t.machine.start();
  await t.machine.enroll(org, [member.id]);
  return t;
}

type App = { store: Store; knobs: { records: Promise<void> | null }; feeds: { open: number }; userData: string; heard: Set<(change: StoreChange) => void> };

/** The client as one start of the app on `member`'s Mac makes it. */
function start(member: StoreMember): App {
  const userData = mkdtempSync(join(scratch, 'user-data-'));
  const { device, channel } = member.mac;
  const signedIn = {
    identity: { org: ORG, member: member.id, device: device.id, clientClass: 'native-mac', channelKey: channel, build: 'suite', capabilities: [] },
    view: {},
    stepUp: {},
    hub: { url: hub.url, headers: async () => ({ 'x-desk-standin-user': member.email }) },
  } as unknown as SignedIn;
  const app = { knobs: { records: null }, feeds: { open: 0 }, userData, heard: new Set() } as unknown as App;
  const lines: string[] = [];
  onTestFailed(() => void process.stdout.write(`--- the app's log\n${lines.join('\n')}\n`));
  app.store = createStore({
    session: heldOrgSession(signedIn),
    standing: () => 'in',
    loaded: Promise.resolve(),
    local: 'm-00000000000self',
    files: orgFiles({ userData, log: () => {} }),
    links: { linked: () => [], kinds: () => null, unread: () => null, onChanged: () => () => {} },
    emit: (change) => {
      for (const listener of app.heard) listener(change);
    },
    fetch: (async (url: string, init: RequestInit) => {
      if (app.knobs.records !== null && new URL(url).pathname.endsWith('/records')) await app.knobs.records;
      return fetch(url, init);
    }) as typeof fetch,
    socket: (url, headers) => {
      const socket = wsSocket(url, headers);
      socket.on('open', () => void app.feeds.open++);
      return socket;
    },
    reReadMs: 1_000,
    log: (line) => void lines.push(line),
  });
  apps.push(app);
  return app;
}

const task = (app: App, t: TaskMachine, id = 't1') => {
  const read = app.store.held().records.find((r) => r.machine === t.ref && r.kind === 'task')?.records.find((r) => r.envelope.id === id);
  return (read?.body as { task: Record<string, unknown> & { state: string; revision: number; outcomes: unknown[] } } | undefined)?.task;
};
const presses = (app: App, t: TaskMachine) => app.store.held().machines.find((m) => m.ref === t.ref)?.kinds.find((k) => k.kind === 'task')?.presses ?? [];
/** What a window of the app holds of `t`'s tasks: how its row says each press stands (`awaiting`), and what it counts. */
function windowOf(app: App, t: TaskMachine) {
  const copy = new WindowCopy({ read: async () => app.store.held(), onChange: (listener) => (app.heard.add(listener), () => void app.heard.delete(listener)), log: () => {} });
  copy.start();
  const read = () => {
    const mac = copy.machines().find((m) => m.ref === t.ref);
    if (mac === undefined || mac.kinds.every((k) => k.kind !== 'task' || k.loading)) return null;
    const { board } = copiedBoard(copy.records(t.ref, 'task'), partCopyOf(mac, 'task'));
    const tasks = board.ok ? board.board.tasks : [];
    const pressed = boardPresses(copy, t.ref);
    return { says: awaiting(pressed, tasks).get('t1') ?? null, counts: boardCounts(tasks, awaited(pressed, tasks)), open: tasks.length };
  };
  return { copy, read, until: (says: string | null, open: number) => until(() => ((now) => (now?.says === says && now.open === open ? now : null))(read()), `the window at ${says ?? 'nothing'} with ${open} open`, 60_000) };
}
const kept = (app: App) => {
  const path = join(app.userData, 'org', STORE_ACTS_FILE);
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as { acts: Array<{ press: string; at: string }> }) : null;
};
/** Everything the client wrote under its user data. */
const written = (app: App) => {
  const dir = join(app.userData, 'org');
  return existsSync(dir) ? readdirSync(dir).map((name) => readFileSync(join(dir, name), 'utf8')).join('\n') : '';
};
/** A pinned step's line under a new key, and the act that carries it. */
const pinLine = (step: string) => ({ ...(JSON.parse(boardStep(step).stdin!) as Record<string, unknown>), key: crypto.randomUUID() }) as { key: string; task: string; text: string };
const actOf = (t: TaskMachine, line: { task: string }): StoreActInput => ({ machine: t.ref, kind: 'task', record: line.task, bound: null, lines: [line as never], bytes: [] });

describe.skipIf(!existsSync(MAWSD))('the app’s store client on the hub’s local runtime', () => {
  it('1: another Mac’s task is read; a Done sent while that Mac sleeps is applied once and leaves no entry', async () => {
    const board = pinStore('done-current', 'before'); // t1 open, at revision 2
    const t = await machine('app-other', owner, board);
    const app = start(owner);
    await until(() => task(app, t) !== undefined, 'the other Mac’s task', 60_000);
    expect(task(app, t)).toEqual(t.printedTask('t1'));
    expect(app.store.held().connection).toEqual({ state: 'up' });
    await until(() => app.feeds.open === 1, 'the feed');

    // a Done with a note while the Mac sleeps, applied once when it wakes
    await t.machine.stop();
    t.stage('done-current');
    const line = pinLine('done-current');
    const sent = await app.store.press(actOf(t, line));
    expect(sent.sent).toBe('recorded');
    expect(presses(app, t)).toMatchObject([{ record: 't1', standing: { state: 'waiting' } }]);
    expect(kept(app)!.acts).toHaveLength(1);
    expect(task(app, t)!.state).toBe('open'); // not shown done before it is
    await t.machine.start();
    await until(() => task(app, t)?.state === 'done', 'the task done', 60_000);
    await until(() => kept(app)!.acts.length === 0, 'the act forgotten', 60_000);
    expect(app.store.held().untold).toEqual([]);
    const [{ press, ...act }] = t.acts().map((text) => JSON.parse(text) as { press: { at: string } }) as [{ press: { at: string } }];
    expect([act, new Date(press.at).toISOString()]).toEqual([line, press.at]); // the line, and the time the hub recorded its press (H8's T7)
    expect(task(app, t)!.outcomes).toMatchObject([{ kind: 'done', text: line.text }]);
    expect(written(app)).not.toContain(String(board.tasks.t1!.body));
  });

  it('6: a Done waits, is handed, and is applied before the copy says so, out of the window’s count throughout', async () => {
    const t = await machine('app-stands', owner, pinStore('done-current', 'before')); // t1 open and blocking at revision 2, t2 open and needed
    const app = start(owner);
    const window = windowOf(app, t);
    const OTHER = { open: 1, blocking: 0 };
    expect(await window.until(null, 2)).toMatchObject({ counts: { open: 2, blocking: 1 } });

    await t.machine.stop();
    t.stage('done-current');
    expect((await app.store.press(actOf(t, pinLine('done-current')))).sent).toBe('recorded');
    expect(await window.until('waiting', 2)).toMatchObject({ counts: OTHER });
    let release = () => {};
    app.knobs.records = new Promise((resolve) => (release = resolve)); // the copy's read is slower than the press's: the door writes before it answers
    t.hold();
    await t.machine.start();
    await t.at(); // the door has it and has not answered
    expect(await window.until('handed', 2)).toMatchObject({ counts: OTHER });
    t.release();
    expect(await window.until('applied', 2)).toMatchObject({ counts: OTHER });
    app.knobs.records = null;
    release();
    expect(await window.until(null, 1)).toMatchObject({ counts: OTHER });
    window.copy.stop();
  });

  it('3: a device removed from the org while the app runs empties the windows and the file', async () => {
    const member = await StoreMember.join(org, 'removed@example.test');
    const t = await machine('app-removed', member, pinStore('done-current', 'before'));
    const app = start(member);
    await until(() => task(app, t) !== undefined, 'the task', 60_000);
    await t.machine.stop();
    expect((await app.store.press(actOf(t, pinLine('done-current')))).sent).toBe('recorded');
    expect(kept(app)!.acts).toHaveLength(1);
    const revoked = await revokedDevice(member.id, member.mac.device);
    await org.accept((s) => {
      s.revoked.push(...revoked);
      const listed = s.members.find((m) => m.id === member.id)!;
      listed.devices = listed.devices.filter((d) => d.id !== member.mac.device.id);
    });
    await until(() => app.store.held().connection.state === 'off', 'the end', 60_000);
    expect(app.store.held()).toMatchObject({ machines: [], records: [], untold: [] });
    await until(() => kept(app) === null, 'the file erased');
    expect(written(app)).toBe('');
  });
});
