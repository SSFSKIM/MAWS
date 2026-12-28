import { appendFileSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { advancePoint, beginPoint, pointFileName } from '@shared/sessions/point';
import type { WaitedWhy } from '@shared/sessions/waited';
import { sessionIdFor, summary } from '../../../test/support/index-fixture';
import { SessionHarness } from '../../../test/support/session-harness';

let h: SessionHarness;
beforeEach(async () => {
  h = await new SessionHarness().start();
  h.trustDirectory(h.work);
});
afterEach(() => h.dispose());

async function resting(dir = h.work) {
  const sessionId = sessionIdFor(0xac001);
  const { appId } = h.index.sessions.upsertFromSummary(summary({ sessionId, directory: dir })).record;
  const transcript = h.writeTranscript(dir, sessionId, '{"type":"assistant","uuid":"last"}\n');
  const { read } = (await advancePoint(transcript, beginPoint(sessionId)))!;
  const file = join(h.userData, 'engine-host', 'state', pointFileName(appId));
  mkdirSync(dirname(file), { recursive: true });
  const save = (left?: string) => writeFileSync(file, JSON.stringify({ version: 1, launch: 'L', began: true, open: false, read, left }));
  save('rest');
  h.host.disk.stores.add(appId);
  const wait = { point: { name: read.name, mark: 'last' }, until: Date.now() + 900000 };
  const wake = (look: () => WaitedWhy | null = () => null) => h.service.wakeWaited(appId, sessionId, wait, async () => look);
  return { appId, sessionId, transcript, save, wait, wake };
}

it('wakes only a known rest and launches with no input', async () => {
  const { save, wake } = await resting();
  save();
  expect(await wake()).toBe('moved');
  save('stopped');
  expect(await wake()).toBe('stopped');
  save('rest');
  expect(h.host.launches).toHaveLength(0);
  expect(await wake()).toBeNull();
  expect(h.host.launches).toHaveLength(1);
  expect(h.host.calledWith('session.send')).toEqual([]);
});

it('nothing starts for a changed transcript, late wait, lost standing or archive', async () => {
  const { appId, transcript, wait, wake } = await resting();
  expect(await wake(() => 'standing')).toBe('standing');
  const until = wait.until;
  wait.until = Date.now();
  expect(await wake()).toBe('late');
  wait.until = until;
  appendFileSync(transcript, '{"type":"user","uuid":"new"}\n');
  expect(await wake()).toBe('moved');
  h.index.sessions.update(appId, { archived: true });
  expect(await wake()).toBe('moved');
  expect(h.host.launches).toHaveLength(0);
});

it('a queued message or an outstanding rewind would enter before this one: neither is run', async () => {
  const { appId, wake } = await resting();
  h.host.send = 'queue';
  await h.host.dispatch('engine-host', 'session.send', { appSessionId: appId, content: 'already here' });
  expect(await wake()).toBe('moved');
  h.host.disk.queues.delete(appId);
  await h.service.rewind({ appSessionId: appId, targetMessageUuid: 'before', lastSeenMessageUuid: 'last', files: false });
  expect(await wake()).toBe('moved');
  expect(h.host.calledWith('session.rewind')).toHaveLength(1);
  expect(h.host.launches).toHaveLength(0);
});

it.each(['inventory', 'session file'])('an unreadable rewind %s prevents launch until the next check proves the note absent', async (which) => {
  const { appId, wake } = await resting();
  const dir = join(h.userData, 'sessions', 'rewinds');
  const path = which === 'inventory' ? dir : join(dir, `${appId}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, '{');
  expect(await wake()).toBe('moved');
  expect(h.host.launches).toHaveLength(0);
  unlinkSync(path);
  expect(await wake()).toBeNull();
  expect(h.host.launches).toHaveLength(1);
});

it('a trust question and then its retained first message both block a wake', async () => {
  const dir = h.dir('untrusted');
  const { appId, wake } = await resting(dir);
  expect(await wake()).toBe('start');
  expect(await h.service.startSession(appId, { message: { content: 'other', display: 'other' }, options: {} })).toMatchObject({ status: 'needs_trust' });
  h.trustDirectory(dir);
  expect(await wake()).toBe('moved');
  expect(h.host.launches).toHaveLength(0);
});

it('a ready check neither joins a start in flight nor opens its own acquisition', async () => {
  const { appId, sessionId, wake } = await resting();
  const check = () => h.service.wakeWaited(appId, sessionId, 'ready', async () => () => null);
  const first = wake();
  expect(await check()).toBe('again');
  expect(await first).toBeNull();
  const checked = check();
  expect(h.memory.get(appId)?.inFlight).toBe(false);
  expect(await checked).toBeNull();
  expect(h.host.launches).toHaveLength(1);
});

it('another start never joins this wake, and the retry checks rights all over again', async () => {
  const { wake } = await resting();
  h.host.script = () => ({ exit: { error: 'nothing', code: 'no_output' } });
  const first = wake(() => h.host.launches.length ? 'standing' : null);
  expect(await wake()).toBe('again');
  expect(await first).toBe('standing');
  expect(h.host.launches).toHaveLength(1);
});

it('a terminal taking the session during preparation leaves no second writer', async () => {
  const { sessionId, wake } = await resting();
  h.host.onCall = (name) => {
    if (name === 'fs.unfollow') h.host.hold(sessionId, { kind: 'terminal', pid: 42 }, h.work);
  };
  expect(await wake()).toBe('moved');
  expect(h.host.launches).toHaveLength(0);
});

it('an unreadable holder register proves nothing about an empty session and cannot start a writer', async () => {
  const { wake } = await resting();
  h.host.registryError = 'the register could not be read';
  expect(await wake()).toBe('moved');
  expect(h.host.launches).toHaveLength(0);
});
