// The project's durable cron file as Background work reads it (E7 execution document, Design §7): `files.read` with
// `hash: true` (a missing file is no jobs, and so is any refusal once the root itself no longer resolves; a refusal of
// a root that resolves, or a bad parse, says why), kept current by `files.watch` on `<root>/.claude` when it exists,
// else on the root until it appears, re-resolved on each change event, an `invalidated` watch re-resolved, the file
// read once each watch is settled (so no write falls between a read and its watch), and released on dispose. Over the fake agent-work client's small disk; events carry
// main's realpaths (`/private/tmp/...` for a `/tmp/...` root).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OTHER_MACHINE } from '../../../../../../test/support/machine';
import { IpcCommandError } from '../../../ipc/query';
import { useMachines } from '../../../stores/machines';
import { STUDIO } from '../../../test-support/code-disk';
import { fakeAgentWorkClient, flush, type FakeAgentWorkClient } from '../fake-work-client';
import { watchScheduledFile, type ScheduledFileState } from './scheduled-file';

const A = 'A' as AppSessionId;
const ROOT = '/tmp/repo';
const DIR = `${ROOT}/.claude`;
const FILE = `${DIR}/scheduled_tasks.json`;
const REAL = (path: string) => `/private${path}`;
const DURABLE = readFileSync(join(__dirname, '../../../../../../spikes/protocol-probe/fixtures/pass3/e7-cron-durable/scheduled_tasks.json'), 'utf8');

let fake: FakeAgentWorkClient;
let states: ScheduledFileState[];
let stop: (() => void) | null;

const start = async () => {
  stop = watchScheduledFile(fake.client, A, ROOT, (state) => states.push(state));
  await flush();
};
const change = async (path: string, kind: 'created' | 'changed' | 'removed' | 'invalidated' = 'changed') => {
  fake.filesChanged({ appSessionId: A, path, kind });
  await flush();
};
const ids = (state: ScheduledFileState | undefined) => (state?.status === 'ok' ? state.jobs.map((job) => job.id) : state);

beforeEach(() => {
  fake = fakeAgentWorkClient();
  states = [];
  stop = null;
});

afterEach(() => stop?.());

describe('watchScheduledFile', () => {
  it('watches .claude when it exists and reads the file with its hash; a change in .claude reads it again', async () => {
    fake.dirs.add(DIR);
    fake.files.set(FILE, DURABLE);
    await start();
    expect(fake.fileCalls).toEqual(['on filesChanged', `watch ${DIR}`, `read ${FILE}`]); // the read once the watch holds
    expect(states).toEqual([{ status: 'loading' }, expect.objectContaining({ status: 'ok' })]);
    expect(ids(states.at(-1))).toEqual(['598b1690']);
    fake.files.set(FILE, JSON.stringify({ tasks: [{ id: 'n1', cron: '0 * * * *', prompt: 'new', createdAt: 1 }] }));
    await change(REAL(FILE));
    expect(fake.fileCalls.at(-1)).toBe(`read ${FILE}`);
    expect(ids(states.at(-1))).toEqual(['n1']);
  });

  it('with no .claude yet: no jobs, the root watched, and only .claude appearing there moves the watch and reads', async () => {
    fake.dirs.add(ROOT);
    await start();
    expect(fake.fileCalls).toEqual(['on filesChanged', `watch ${DIR}`, `watch ${ROOT}`, `read ${FILE}`]);
    expect(states.at(-1)).toEqual({ status: 'ok', jobs: [] });
    await change(REAL(`${ROOT}/README.md`));
    expect(fake.fileCalls).toHaveLength(4); // nothing new
    fake.dirs.add(DIR);
    fake.files.set(FILE, DURABLE);
    await change(REAL(DIR), 'created');
    expect(fake.fileCalls.slice(4)).toEqual([`watch ${DIR}`, `unwatch ${ROOT}`, `read ${FILE}`]);
    expect(ids(states.at(-1))).toEqual(['598b1690']);
  });

  it('an invalidated watch is resolved again: .claude gone, the root watched and the file no jobs', async () => {
    fake.dirs.add(DIR).add(ROOT);
    fake.files.set(FILE, DURABLE);
    await start();
    fake.dirs.delete(DIR);
    fake.files.delete(FILE);
    await change(REAL(DIR), 'invalidated');
    expect(fake.fileCalls.slice(3)).toEqual([`watch ${DIR}`, `watch ${ROOT}`, `read ${FILE}`]);
    expect(states.at(-1)).toEqual({ status: 'ok', jobs: [] });
  });

  it('says why when the file of a root that resolves cannot be read or parsed, and reads no jobs from it', async () => {
    fake.dirs.add(DIR).add(ROOT);
    fake.refuse.set(FILE, "path outside the session's directories");
    await start();
    expect(fake.fileCalls.slice(-1)).toEqual(['roots']); // the refusal checked against the roots that resolve
    expect(states.at(-1)).toEqual({ status: 'error', message: "path outside the session's directories" });
    fake.refuse.delete(FILE);
    fake.files.set(FILE, '{"tasks": [');
    await change(REAL(FILE));
    expect(states.at(-1)).toMatchObject({ status: 'error' });
    expect((states.at(-1) as { message: string }).message.length).toBeGreaterThan(0);
  });

  // P5 O7 M8 (m8-4b; "Scheduled jobs and `internal`"): a remote session's machine with no scheduled_tasks.json. The
  // machine's files service fails the read `internal` with `not found: <path>` (test/endpoint/checkout-rows.test.ts pins
  // the endpoint forwarding that message, m8-2a), the link passes the failure on as it came (link.ts `answered`), and
  // main's refusalError keeps an IPC code's message as the IPC error's (dispatch.ts): the panel hears that message and
  // reads no jobs. Before m8-2a the device heard the code alone, which main words `files.read: internal on machine <name>`:
  // an error, the sitting's.
  it('reads no jobs from a remote machine’s missing file, its message as main delivers it; the code alone was an error', async () => {
    fake.dirs.add(DIR).add(ROOT);
    fake.refuse.set(FILE, `not found: ${FILE}`);
    await start();
    expect(states.at(-1)).toEqual({ status: 'ok', jobs: [] });
    stop?.();
    states = [];
    fake.refuse.set(FILE, 'files.read: internal on machine vm');
    await start();
    expect(states.at(-1)).toEqual({ status: 'error', message: 'files.read: internal on machine vm' });
  });

  // main drops a root that no longer resolves from the allowlist and refuses every path under it (allowlist.ts rootsOf)
  it('reads no jobs, and says nothing, when the project root is gone', async () => {
    const refusal = "path outside the session's directories";
    fake.refuse.set(DIR, refusal).set(ROOT, refusal).set(FILE, refusal);
    await start();
    expect(fake.fileCalls).toEqual(['on filesChanged', `watch ${DIR}`, `watch ${ROOT}`, `read ${FILE}`, 'roots']);
    expect(states).toEqual([{ status: 'loading' }, { status: 'ok', jobs: [] }]);
  });

  it('reads the file only once its watch holds, so a write while the watch installs is read', async () => {
    fake.dirs.add(DIR);
    fake.files.set(FILE, '{"tasks": []}');
    const watchDir = fake.client.watchDir;
    let install: () => void = () => {};
    fake.client.watchDir = async (appSessionId, path) => {
      await new Promise<void>((resolve) => (install = resolve)); // main still installing the watch
      return watchDir(appSessionId, path);
    };
    await start();
    expect(fake.fileCalls.filter((c) => c.startsWith('read'))).toEqual([]);
    fake.files.set(FILE, DURABLE); // written before the watch holds: no event will name it
    install();
    await flush();
    expect(fake.fileCalls.filter((c) => c.startsWith('read'))).toEqual([`read ${FILE}`]);
    expect(ids(states.at(-1))).toEqual(['598b1690']);
  });

  it('dispose releases the watch it holds and its listener; a late answer lands nowhere', async () => {
    fake.dirs.add(DIR);
    fake.files.set(FILE, DURABLE);
    await start();
    fake.files.set(FILE, '{"tasks": []}');
    fake.filesChanged({ appSessionId: A, path: REAL(FILE), kind: 'changed' }); // its read in flight
    const count = states.length;
    stop!();
    stop = null;
    await flush();
    expect(fake.fileCalls.slice(-2)).toEqual(['off filesChanged', `unwatch ${DIR}`]);
    expect(states).toHaveLength(count);
  });

  it('another machine’s: the jobs stay when the link is cut as its watch is made again, and are read afresh once it is back', async () => {
    const there = addressOf(OTHER_MACHINE, 'A') as AppSessionId;
    const roster = (state: 'up' | 'down', generation: number) => useMachines.getState().applyRoster([STUDIO(OTHER_MACHINE, { state, generation })]);
    roster('up', 1);
    fake.dirs.add(DIR).add(ROOT);
    fake.files.set(FILE, DURABLE);
    let cut = false;
    const over = <F extends (...args: never[]) => Promise<unknown>>(call: F) => ((...args: never[]) => (cut ? Promise.reject(new IpcCommandError({ code: 'host_unavailable', message: 'studio is not reachable' })) : call(...args))) as unknown as F;
    const { client } = fake;
    stop = watchScheduledFile({ ...client, readFile: over(client.readFile), watchDir: over(client.watchDir), listRoots: over(client.listRoots) }, there, ROOT, (state) => states.push(state));
    await flush();
    expect(ids(states.at(-1))).toEqual(['598b1690']);
    cut = true;
    roster('down', 1);
    fake.filesChanged({ appSessionId: there, path: REAL(DIR), kind: 'invalidated' });
    await flush();
    expect(ids(states.at(-1))).toEqual(['598b1690']);
    cut = false;
    fake.files.set(FILE, JSON.stringify({ tasks: [{ id: 'n1', cron: '0 * * * *', prompt: 'new', createdAt: 1 }] }));
    roster('up', 2);
    await flush();
    expect(ids(states.at(-1))).toEqual(['n1']);
    fake.files.delete(FILE);
    fake.filesChanged({ appSessionId: there, path: REAL(FILE), kind: 'removed' }); // watched again
    await flush();
    expect(ids(states.at(-1))).toEqual([]);
    useMachines.getState().applyRoster([]);
  });
});
