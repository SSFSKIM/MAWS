// MAWS #1047 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §9, "Attention for a session no follow
// delivers"; DL-52): a session MAWS lists in a tab that is not shown, carried on in a terminal. Nothing reads its
// transcript, so the engine host follows none of it and sends no `session.eventBatch` for it: what reaches the spine of
// the terminal's turns is the engine host's summary of the transcript (`fs.sessionChanged`) alone. A turn that ended with
// an error, and an owner-channel mark the agent wrote, must still reach Needs-you. A session in no tab is the ticket's
// out of scope and stays as at master: nothing raised, no mark stored.
//
// Composed end to end in one process: the engine host's real filesystem service over a scratch config home, the
// transcript written as a terminal's engine writes it, and the spine's root (index, attention, owner channel) reading
// what that service emits, through the fake engine host's production codec. Only the socket between them is left out.
import { EventEmitter } from 'node:events';
import { mkdirSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { NO_CLIENT, type ClientPort } from '@shared/client/port';
import type { EventName } from '@shared/ipc/schema';
import type { MachineRef } from '@shared/machine/ref';
import { FsService, type InterestSource } from '../engine-host/fs/service';
import type { WatchFn } from '../engine-host/fs/watcher';
import { fakeBus, type FakeBus } from '../../test/support/fake-bus';
import { FakeSpineHost } from '../../test/support/fake-spine-host';
import { summary as summaryOf, tempDir } from '../../test/support/index-fixture';
import { StoreFixture } from '../../test/support/store-fixture';
import { Index } from './index/index';
import { openSpineData, startSpine, type SpineData, type SpineRoot } from './spine-root';

const MACHINE = 'TestMachineRef00000000' as MachineRef;
const BUILD = '0.0.0+no-follow-attention-test';
const SESSION = '1047a000-0000-4000-8000-000000000001' as SessionId;
const CWD = '/nowhere/at/all'; // the index fixture's folder: no project, no git
const WATERMARK = '2026-12-11T09:00:00.000Z'; // the session's lane-on launch in MAWS, before the terminal took it on
const API_ERROR = 'API Error: 529 Overloaded. This is a server-side issue, usually temporary — try again in a moment.';

const noClientPort = { pick: async () => NO_CLIENT, save: async () => NO_CLIENT, confirm: async () => NO_CLIENT, reveal: async () => NO_CLIENT, openExternal: async () => NO_CLIENT, notify: () => NO_CLIENT, badge: () => NO_CLIENT, focus: () => NO_CLIENT } as unknown as ClientPort;

// A row as a terminal's engine writes it (`entrypoint: 'cli'`), chained to the one before it
let parent: string | null = null;
const row = (uuid: string, at: string, fields: Record<string, unknown>): string => {
  const line = JSON.stringify({ parentUuid: parent, isSidechain: false, cwd: CWD, sessionId: SESSION, version: '2.1.322', entrypoint: 'cli', timestamp: at, uuid, ...fields });
  parent = uuid;
  return line;
};
const prompt = (uuid: string, at: string, text: string) => row(uuid, at, { type: 'user', message: { role: 'user', content: text } });
const said = (uuid: string, at: string, text: string, extra: Record<string, unknown> = {}) =>
  row(uuid, at, { type: 'assistant', message: { id: `msg-${uuid}`, type: 'message', role: 'assistant', model: extra.isApiErrorMessage ? '<synthetic>' : 'claude-test', content: [{ type: 'text', text }], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }, ...extra });
const turnEnd = (uuid: string, at: string) => row(uuid, at, { type: 'system', subtype: 'turn_duration', durationMs: 1000, isMeta: false });

describe('attention for a session no follow delivers (#1047)', () => {
  let dir: ReturnType<typeof tempDir>;
  let profile: string;
  let store: StoreFixture;
  let held: { data: SpineData; spine: SpineRoot }[];
  let fs: FsService | null;
  let readers: DatabaseSync[];

  beforeEach(async () => {
    parent = null;
    dir = tempDir('maws-1047-');
    profile = join(dir.path, 'ud');
    mkdirSync(profile);
    mkdirSync(join(dir.path, 'home'));
    store = await StoreFixture.create();
    held = [];
    fs = null;
    readers = [];
  });
  afterEach(async () => {
    for (const reader of readers) reader.close();
    fs?.stop();
    for (const { data, spine } of held.reverse()) {
      spine.stop();
      data.lock.release();
    }
    vi.restoreAllMocks();
    await store.dispose();
    dir.dispose();
  });

  // The session as MAWS knew it (a turn of the terminal's, ended well, and MAWS's lane-on launch as its watermark), the
  // spine on the fake engine host's codec, and the engine host's filesystem service with the session bound and nothing
  // read of it. `inTab`: the session is in interest (a tab holds it, not shown), else in none; `interest` can change.
  const scene = async (inTab: boolean) => {
    const path = await store.addTranscript(CWD, SESSION, [
      prompt('t-0', '2026-12-11T10:00:00.000Z', 'Start the sample.'),
      said('t-1', '2026-12-11T10:00:01.000Z', 'Started.'),
      turnEnd('t-2', '2026-12-11T10:00:02.000Z'),
    ]);
    const seeded = new Index(join(profile, 'index.sqlite'));
    const appSessionId = seeded.sessions.upsertFromSummary(summaryOf({ sessionId: SESSION, transcriptPath: path, slug: relative(store.paths.projects, path).split('/')[0]!, directory: CWD, lastRecordAt: '2026-12-11T10:00:02.000Z' })).record.appId;
    seeded.sessions.setHolder(SESSION, { kind: 'terminal', pid: 4242 });
    seeded.ownerChannel.recordLaunch(appSessionId, { launchId: 'l1', at: WATERMARK, laneOn: true, desired: 'maws-contract', recorded: 'unrecorded', appended: true, snapshotOff: false, offUnavailable: false, applied: 'maws-contract', style: 'default' });
    seeded.close();

    const interest = new Set<AppSessionId>(inTab ? [appSessionId] : []); // the machine's interest union (host.interest's sessions)
    const host = new FakeSpineHost();
    const bus: FakeBus = fakeBus();
    const data = await openSpineData(profile, { build: BUILD });
    const spine = startSpine({
      profile, machine: MACHINE, data, hosts: host, bus, clientPort: noClientPort, interest: () => interest, browserSocket: () => null, trash: async () => {},
      engineEnv: Promise.resolve<Record<string, string>>({ HOME: join(dir.path, 'home'), CLAUDE_CONFIG_DIR: store.configHome }),
      env: { SMINOS_HOME: join(dir.path, 'sminos') }, packaged: false, appPath: dir.path, devRoot: dir.path, home: join(dir.path, 'home'),
    });
    held.push({ data, spine });
    await host.ready();

    const emitted: EventName[] = [];
    let projects: ((event: string, filename: string | null) => void) | null = null;
    const watch: WatchFn = (watched, _options, listener) => {
      if (watched === store.paths.projects) projects = listener;
      return Object.assign(new EventEmitter(), { close: vi.fn() });
    };
    fs = new FsService({ paths: store.paths, watch, emit: (name, payload) => (emitted.push(name), host.emit(name, payload)) });
    await fs.start();
    await fs.bind([{ sessionId: SESSION, appSessionId }]);
    const hostInterest: InterestSource = { set: () => interest, shown: () => new Set(), onChange: () => () => {} };
    fs.watchInterest(hostInterest);

    // The terminal writes, and the watcher hears it; resolves once the summary of the file as written is in the index (read
    // through a reader's own connection) and the session reads unread, its transcript having advanced
    const reader = new DatabaseSync(join(profile, 'index.sqlite'), { readOnly: true });
    readers.push(reader);
    const write = async (lines: string[]) => {
      await store.appendLines(path, lines);
      const size = (await stat(path)).size;
      projects!('change', relative(store.paths.projects, path));
      await expect.poll(() => (reader.prepare('SELECT transcript_size AS size FROM sessions WHERE app_id = ?').get(appSessionId) as { size: number } | undefined)?.size, { timeout: 8_000 }).toBe(size);
      expect(spine.view.record(appSessionId)?.unread).toBe(true);
    };
    const items = async (): Promise<{ kind: string; summary: string }[]> => {
      const listed = await bus.invoke('attention.list', undefined);
      if (!listed.ok) throw new Error(listed.error.message);
      return listed.value.filter((item) => item.appSessionId === appSessionId).map(({ kind, summary }) => ({ kind, summary })).sort((a, b) => a.kind.localeCompare(b.kind));
    };
    const marks = async () => {
      const state = await bus.invoke('ownerChannel.state', { appSessionId });
      if (!state.ok) throw new Error(state.error.message);
      return state.value.marks;
    };
    return { appSessionId, interest, emitted, write, items, marks };
  };
  // A turn whose reply carries an essential, then a turn that ends on an API error
  const twoTurns = () => [
    prompt('t-3', '2026-12-11T10:01:00.000Z', 'Rotate the key.'),
    said('t-4', '2026-12-11T10:01:01.000Z', 'Rotated.\n\n<essential>The old key stops working tonight.</essential>'),
    turnEnd('t-5', '2026-12-11T10:01:02.000Z'),
    prompt('t-6', '2026-12-11T10:02:00.000Z', 'Now deploy it.'),
    said('t-7', '2026-12-11T10:02:01.000Z', API_ERROR, { isApiErrorMessage: true, error: 'server_error' }),
    turnEnd('t-8', '2026-12-11T10:02:02.000Z'),
  ];
  const ESSENTIAL = { kind: 'essential_unread', summary: 'Must read — The old key stops working tonight.' };

  it('in a tab not shown: raises the terminal turn\'s error and its owner-channel mark from what the engine host sends, with no follow', async () => {
    const t = await scene(true);
    await t.write(twoTurns());
    await expect.poll(t.items, { timeout: 8_000 }).toEqual([{ kind: 'error', summary: API_ERROR }, ESSENTIAL]);

    // The person tries again in the terminal: the failed turn's item goes, as the follow's next human turn would take it;
    // the essential stays until it is read
    await t.write([prompt('t-9', '2026-12-11T10:03:00.000Z', 'Try the deploy again.')]);
    await expect.poll(t.items, { timeout: 8_000 }).toEqual([ESSENTIAL]);

    // the premise: nothing followed the session, so no event of it was sent
    expect(t.emitted).not.toContain('session.eventBatch');
    expect(t.emitted).toContain('fs.sessionChanged');
  }, 30_000);

  // The ticket's scope: a session in no tab is as at master (a terminal's seats, which nobody opens in MAWS, raise nothing
  // when their turns fail). One a tab then opens on is told nothing of what came before, only from its next summary on.
  it('in no tab: raises nothing and stores no mark; once a tab holds it, nothing until its next summary, which raises', async () => {
    const t = await scene(false);
    await t.write(twoTurns());
    await new Promise((resolve) => setTimeout(resolve, 300)); // past the told hook's microtask, with room to spare
    expect(await t.items()).toEqual([]);
    expect(await t.marks()).toEqual([]);

    t.interest.add(t.appSessionId); // a tab opens on it, not shown
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await t.items()).toEqual([]);

    await t.write([
      prompt('t-9', '2026-12-11T10:03:00.000Z', 'Try the deploy again.'),
      said('t-10', '2026-12-11T10:03:01.000Z', API_ERROR, { isApiErrorMessage: true, error: 'server_error' }),
      turnEnd('t-11', '2026-12-11T10:03:02.000Z'),
    ]);
    // the new failure, and the essential the window still holds; the earlier failure, a prompt past it, is not raised
    await expect.poll(t.items, { timeout: 8_000 }).toEqual([{ kind: 'error', summary: API_ERROR }, ESSENTIAL]);
    expect(t.emitted).not.toContain('session.eventBatch');
  }, 30_000);
});
