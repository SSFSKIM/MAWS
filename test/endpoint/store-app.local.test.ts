// The app's one client of the hosted store on the hub's local runtime (docs/doperpowers/plans/2026-12-22-hosted-store-h8-
// app.md, Acceptance 1 to 4): src/main/store/store.ts as the app's main process makes it, for a member's native device,
// over a real hub's member routes and feed (desk-hub's Worker in Miniflare, the store on with no site listed), reading and
// pressing the tasks of built `mawsd` daemons with the board's kind on (task-machine.ts, H3's scene; what its board and
// its door do is that file's head). One machine is this device's own.
//
// Its re-read is made every second, so a case that drops the feed's hints waits a second and not two minutes; its other
// waits are the app's. "Closed" is the client closed as the app quits; "killed" a request that never left, the client
// closed under it. Acceptance 6's standings are read as a window reads them, from what the client tells it. Acceptance 5 (a link that lists no kind) and every other turn of the client's life are
// src/main/store/store.test.ts's. Skipped without a build, as H3's is.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
import { wsSocket, type WebSocketLike } from '../../src/main/org/registry-feed';
import { heldOrgSession, type SignedIn } from '../../src/main/org/session';
import { STORE_ACTS_FILE } from '../../src/main/store/acts-file';
import { createStore, MISS_COUNTS_MS, NOT_CONNECTED, type Store, type StoreActInput } from '../../src/main/store/store';
import { boardStep } from '../support/task-board-records';
import { MAWSD, sleep, until, writeFakeTailnet } from './fleet-machine';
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

type App = { store: Store; session: ReturnType<typeof heldOrgSession>; standing: { is: 'in' | 'out' }; changes: StoreChange[]; asked: string[]; knobs: { deaf: boolean; hang: boolean; down: boolean; records: Promise<void> | null }; feeds: { open: number }; userData: string; heard: Set<(change: StoreChange) => void> };

/** The client as one start of the app on `member`'s Mac makes it, this machine `local`, over `userData`. */
function start(member: StoreMember, local: string, userData: string): App {
  const { device, channel } = member.mac;
  const signedIn = {
    identity: { org: ORG, member: member.id, device: device.id, clientClass: 'native-mac', channelKey: channel, build: 'suite', capabilities: [] },
    view: {},
    stepUp: {},
    hub: { url: hub.url, headers: async () => ({ 'x-desk-standin-user': member.email }) },
  } as unknown as SignedIn;
  const app = { session: heldOrgSession(signedIn), standing: { is: 'in' }, changes: [], asked: [], knobs: { deaf: false, hang: false, down: false, records: null }, feeds: { open: 0 }, userData, heard: new Set() } as unknown as App;
  const lines: string[] = [];
  onTestFailed(() => void process.stdout.write(`--- the app's log\n${lines.join('\n')}\n`));
  app.store = createStore({
    session: app.session,
    standing: () => app.standing.is,
    loaded: Promise.resolve(),
    local,
    files: orgFiles({ userData, log: () => {} }),
    links: { linked: () => [], kinds: () => null, unread: () => null, onChanged: () => () => {} },
    emit: (change) => {
      app.changes.push(change);
      for (const listener of app.heard) listener(change);
    },
    fetch: (async (url: string, init: RequestInit) => {
      const { pathname } = new URL(url);
      app.asked.push(`${init.method ?? 'GET'} ${pathname}`);
      if (app.knobs.down) throw new Error('no route to the hub');
      if (app.knobs.records !== null && pathname.endsWith('/records')) await app.knobs.records;
      if (app.knobs.hang && pathname.endsWith('/presses')) return new Promise<Response>(() => {});
      return fetch(url, init);
    }) as typeof fetch,
    socket: (url, headers): WebSocketLike => {
      const socket = wsSocket(url, headers);
      const on = socket.on.bind(socket) as (event: string, listener: (...args: unknown[]) => void) => void;
      on('open', () => void app.feeds.open++);
      // The hints lost on the way, the socket itself in health.
      const heard = (event: string, listener: (...args: unknown[]) => void) => on(event, event === 'message' ? (...args) => (app.knobs.deaf ? undefined : listener(...args)) : listener);
      return { on: heard as WebSocketLike['on'], ping: () => socket.ping(), terminate: () => socket.terminate() } as WebSocketLike;
    },
    reReadMs: 1_000,
    log: (line) => void lines.push(line),
  });
  apps.push(app);
  return app;
}

const userDataOf = () => mkdtempSync(join(scratch, 'user-data-'));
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
  it('1 and 2: another Mac’s tasks are read, this Mac’s never asked for; a lost hint is caught up by the re-read, which moves nothing where nothing moved; a Done sent while that Mac sleeps is applied once and leaves no entry', async () => {
    const board = pinStore('done-current', 'before'); // t1 open, at revision 2
    const t = await machine('app-other', owner, board);
    const own = await machine('app-own', owner, board);
    await until(async () => ((await owner.appFetch(`/api/store/machines/${own.ref}/index`)).body as { kinds: Array<{ kind: string }> }).kinds.some((k) => k.kind === 'task') || null, 'this Mac’s own tasks at the hub', 60_000);
    const app = start(owner, own.ref, userDataOf());
    await until(() => task(app, t) !== undefined, 'the other Mac’s task', 60_000);
    expect(task(app, t)).toEqual(t.printedTask('t1'));
    expect(app.store.held().connection).toEqual({ state: 'up' });
    expect(app.store.held().machines.map((m) => m.ref)).not.toContain(own.ref);
    await until(() => app.feeds.open === 1, 'the feed');

    // 2: nothing moves for some re-reads: no record is read again and the windows are told nothing
    await sleep(2_000);
    const { n } = app.store.held();
    const records = () => app.asked.filter((a) => a.endsWith('/records')).length;
    const before = records();
    const lists = () => app.asked.filter((a) => a === 'GET /api/store/machines').length;
    const at = lists();
    await until(() => lists() >= at + 3, 'three re-reads');
    expect(records()).toBe(before);
    expect(app.store.held().n).toBe(n);

    // 2: a hint lost, the feed in health
    app.knobs.deaf = true;
    t.write({ ...board, tasks: { ...board.tasks, t1: { ...board.tasks.t1!, title: 'Said again' } } });
    await until(() => task(app, t)?.title === 'Said again', 'the change without its hint', 60_000);
    expect(app.feeds.open).toBe(1);
    app.knobs.deaf = false;

    // 1: a Done with a note while the Mac sleeps, applied once when it wakes
    t.write(board);
    await until(() => task(app, t)?.title === board.tasks.t1!.title, 'the task as the step has it', 60_000);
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

    expect(app.asked.filter((a) => a.includes(own.ref))).toEqual([]);
    expect(written(app)).not.toContain(String(board.tasks.t1!.body));
  });

  it('4: a refusal that came while the app was closed is told once at the next start, with its note; an act the app was killed before sending is told as not applied', async () => {
    const seed = pinStore('revise', 'before'); // t1 at revision 1
    const t = await machine('app-late', owner, seed);
    const userData = userDataOf();
    const first = start(owner, 'm-00000000000self', userData);
    await until(() => task(first, t)?.revision === 1, 'the task at revision 1', 60_000);
    // Its asker revises it while its Mac sleeps, and this Mac presses at the revision its copy shows.
    await t.machine.stop();
    t.write(pinStore('done-stale', 'before'));
    t.stage('done-stale');
    const line = pinLine('done-stale');
    expect((await first.store.press(actOf(t, line))).sent).toBe('recorded');
    await first.store.close();
    await t.machine.start();
    await until(() => t.acts().length === 1, 'the act at the door', 60_000);

    const second = start(owner, 'm-00000000000self', userData);
    const [told] = await until(() => ((untold) => (untold.length > 0 ? untold : null))(second.store.held().untold), 'the refusal told', 60_000);
    expect(told).toMatchObject({ machine: t.ref, name: t.name, record: 't1', lines: [line], fate: { state: 'answered', receipt: { verdict: 'stale' } } });
    second.store.told(told!.press);
    await until(() => kept(second)!.acts.length === 0, 'the act forgotten');

    // Killed with the request never sent.
    await until(() => task(second, t)?.revision === 2, 'the revise read', 60_000);
    second.knobs.hang = true;
    const unsent = pinLine('done-current');
    void second.store.press(actOf(t, unsent));
    await until(() => second.asked.some((a) => a.endsWith('/presses')), 'the act on its way');
    const [act] = kept(second)!.acts;
    await second.store.close();
    // As if the next start came once the hub could no longer take it.
    const path = join(userData, 'org', STORE_ACTS_FILE);
    const file = JSON.parse(readFileSync(path, 'utf8')) as { acts: Array<{ at: string }> };
    file.acts[0]!.at = new Date(Date.now() - MISS_COUNTS_MS).toISOString();
    writeFileSync(path, JSON.stringify(file));
    const third = start(owner, 'm-00000000000self', userData);
    const untold = await until(() => ((now) => (now.length > 0 ? now : null))(third.store.held().untold), 'the act told', 60_000);
    expect(untold).toMatchObject([{ press: act!.press, lines: [unsent], fate: null }]); // the first refusal among them no more
    expect(t.acts()).toHaveLength(1);
  });

  it('6: a Done waits, is handed, and is applied before the copy says so, out of the window’s count throughout; one refused is counted again; with the hub out of reach none is sent', async () => {
    // Each store: t1 open and blocking at revision 2, t2 open and needed.
    const t = await machine('app-stands', owner, pinStore('done-current', 'before'));
    const app = start(owner, 'm-00000000000self', userDataOf());
    const window = windowOf(app, t);
    const BOTH = { open: 2, blocking: 1 };
    const OTHER = { open: 1, blocking: 0 };
    expect(await window.until(null, 2)).toMatchObject({ counts: BOTH });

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

    const u = await machine('app-refuses', owner, pinStore('done-stale', 'before'));
    const refusing = windowOf(app, u);
    expect(await refusing.until(null, 2)).toMatchObject({ counts: BOTH });
    await u.machine.stop();
    u.stage('done-stale');
    const sent = await app.store.press(actOf(u, pinLine('done-stale')));
    expect(await refusing.until('waiting', 2)).toMatchObject({ counts: OTHER });
    await u.machine.start();
    expect(await refusing.until(null, 2)).toMatchObject({ counts: BOTH });
    expect(presses(app, u).find((p) => sent.sent === 'recorded' && p.key === sent.press)?.standing).toMatchObject({ state: 'answered', receipt: { verdict: 'stale' } });

    app.knobs.down = true;
    await until(() => refusing.copy.connection().state === 'down', 'the hub out of reach', 60_000);
    const posts = () => app.asked.filter((a) => a.startsWith('POST') && a.endsWith('/presses')).length;
    const before = posts();
    expect(await app.store.press(actOf(u, pinLine('done-current')))).toEqual({ sent: 'no', message: NOT_CONNECTED });
    expect(posts()).toBe(before);
    expect(refusing.read()).toMatchObject({ counts: BOTH }); // what was last received stays, and counts
    refusing.copy.stop();
  });

  it('3: a device removed from the org empties the windows and the file, while the app runs and at its next start; a sign-out does too', async () => {
    const running = await StoreMember.join(org, 'running@example.test');
    const closed = await StoreMember.join(org, 'closed@example.test');
    const t = await machine('app-removed', running, pinStore('done-current', 'before'));
    const u = await machine('app-removed', closed, pinStore('done-current', 'before'));
    const app = start(running, 'm-00000000000self', userDataOf());
    const away = start(closed, 'm-00000000000self', userDataOf());
    for (const [of, mac] of [[app, t], [away, u]] as const) {
      await until(() => task(of, mac) !== undefined, 'the task', 60_000);
      await mac.machine.stop();
      expect((await of.store.press(actOf(mac, pinLine('done-current')))).sent).toBe('recorded');
      expect(kept(of)!.acts).toHaveLength(1);
    }
    await away.store.close();
    const revoked = (await Promise.all([running, closed].map(({ id, mac }) => revokedDevice(id, mac.device)))).flat();
    await org.accept((s) => {
      s.revoked.push(...revoked);
      for (const { id, mac } of [running, closed]) {
        const member = s.members.find((m) => m.id === id)!;
        member.devices = member.devices.filter((d) => d.id !== mac.device.id);
      }
    });
    await until(() => app.store.held().connection.state === 'off', 'the end', 60_000);
    expect(app.store.held()).toMatchObject({ machines: [], records: [], untold: [] });
    await until(() => kept(app) === null, 'the file erased');
    expect(written(app)).toBe('');
    // At the next start its session is still the one on its disk; the hub's answer is what ends it.
    const again = start(closed, 'm-00000000000self', away.userData);
    await until(() => kept(again) === null, 'the file erased at the start', 60_000);
    expect(again.store.held()).toMatchObject({ connection: { state: 'off' }, machines: [], records: [], untold: [] });

    const v = await machine('app-out', owner, pinStore('done-current', 'before'));
    const last = start(owner, 'm-00000000000self', userDataOf());
    await until(() => task(last, v) !== undefined, 'the task', 60_000);
    await v.machine.stop();
    expect((await last.store.press(actOf(v, pinLine('done-current')))).sent).toBe('recorded');
    last.standing.is = 'out';
    last.session.set(null);
    await until(() => kept(last) === null, 'the file erased');
    expect(last.store.held()).toMatchObject({ connection: { state: 'off' }, machines: [], records: [], untold: [] });
  });
});
