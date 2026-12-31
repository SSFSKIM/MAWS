// RW10 G2: what starts a session here for a press made on another machine, and what doesn't.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { advancePoint, beginPoint, pointFileName, pointOf } from '@shared/sessions/point';
import { sessionIdFor, summary } from '../../../test/support/index-fixture';
import { SessionHarness } from '../../../test/support/session-harness';

let h: SessionHarness;
let released: boolean;
beforeEach(async () => {
  released = false;
  h = await new SessionHarness({ released: () => released }).start();
  h.trustDirectory(h.work);
});
afterEach(() => h.dispose());

async function resting() {
  const sessionId = sessionIdFor(0xac900);
  const { appId } = h.index.sessions.upsertFromSummary(summary({ sessionId, directory: h.work })).record;
  const transcript = h.writeTranscript(h.work, sessionId, '{"type":"assistant","uuid":"last"}\n');
  const { read } = (await advancePoint(transcript, beginPoint(sessionId)))!;
  const file = join(h.userData, 'engine-host', 'state', pointFileName(appId));
  mkdirSync(dirname(file), { recursive: true });
  const left = (how: 'rest' | 'stopped' | 'fault', open = false) => writeFileSync(file, JSON.stringify({ version: 1, launch: 'L', began: true, open, read, left: how }));
  left('rest');
  h.host.disk.stores.add(appId);
  const unreadable = () => writeFileSync(file, '');
  return { appId, sessionId, transcript, left, unreadable, point: pointOf(read, true) };
}
const launches = () => h.host.launches.length;

it('stale held mail cannot reopen a session a person stopped, including an unreadable stop', async () => {
  const { appId, sessionId, left, unreadable } = await resting();
  const mail = () => h.service.acquire(appId, 'resume', { requireEmptyMessage: true },
    { engineSessionId: sessionId, heldMail: true, onLaunched: () => {} });
  left('stopped');
  expect(await mail()).toMatchObject({ status: 'refused' });
  unreadable();
  expect(await mail()).toMatchObject({ status: 'refused' });
  expect(launches()).toBe(0);
  left('rest');
  expect(await mail()).toMatchObject({ status: 'ready' });
  expect(launches()).toBe(1);
});

it('a request that says nothing of its press starts a session only after MAWS’s own release', async () => {
  const { appId } = await resting();
  await expect(h.service.acquireFromAnotherMachine(appId, 'send')).rejects.toMatchObject({ why: 'older' });
  expect(launches()).toBe(0);
  released = true;
  expect(await h.service.acquireFromAnotherMachine(appId, 'send')).toMatchObject({ status: 'ready', launched: true });
  released = false;
  expect(await h.service.acquireFromAnotherMachine(appId, 'send'), 'one that runs is only joined').toMatchObject({ status: 'ready', launched: false });
  expect(launches()).toBe(1);
});

it('a Send wakes a session that ended by a fault or in a turn, and one a person stopped only when they say so', async () => {
  const { appId, sessionId, left } = await resting();
  left('stopped');
  expect(await h.service.wakePressed(appId, sessionId, false)).toEqual({ step: 'undelivered', why: 'stopped' });
  expect(launches()).toBe(0);
  expect(await h.service.wakePressed(appId, sessionId, true)).toBeNull();
  expect(launches()).toBe(1);
  await h.host.dispatch('engine-host', 'session.stop', { appSessionId: appId, reason: 'stop' });
  left('fault', true);
  expect(await h.service.wakePressed(appId, sessionId, false)).toBeNull();
  expect(launches()).toBe(2);
  expect(h.host.calledWith('session.send'), 'the words are not the wake’s').toEqual([]);
});

it('a session whose last end can’t be read asks as one a person stopped does', async () => {
  const { appId, sessionId, unreadable } = await resting();
  unreadable();
  expect(await h.service.wakePressed(appId, sessionId, false)).toEqual({ step: 'undelivered', why: 'stopped' });
  expect(launches()).toBe(0);
  expect(await h.service.wakePressed(appId, sessionId, true)).toBeNull();
});

it('nothing starts for another conversation, an archived session, or one whose folder is gone; each says which', async () => {
  const { appId, sessionId } = await resting();
  expect(await h.service.wakePressed(appId, sessionIdFor(0xac901), true)).toEqual({ step: 'undelivered', why: 'moved' });
  h.index.sessions.update(appId, { archived: true });
  expect(await h.service.wakePressed(appId, sessionId, false)).toEqual({ step: 'undelivered', why: 'archived' });
  const gone = h.index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(0xac902), directory: join(h.root, 'gone') })).record;
  expect(await h.service.wakePressed(gone.appId, gone.engineSessionId!, false)).toEqual({ step: 'undelivered', why: 'cwd' });
  expect(launches()).toBe(0);
});

it('a start that fails says so and leaves no words behind for a later one', async () => {
  const { appId, sessionId } = await resting();
  h.host.script = () => ({ exit: { error: 'no such model', code: 'init_failed' } });
  expect(await h.service.wakePressed(appId, sessionId, false)).toMatchObject({ step: 'undelivered', why: 'start-failed', said: expect.stringContaining('no such model') });
  h.host.script = () => ({});
  expect(await h.service.wakePressed(appId, sessionId, false)).toBeNull();
  expect(h.host.calledWith('session.send')).toEqual([]);
});

it.each(['engine.composerActs', 'engine.addDirectory'])('an older engine host leaves a chat at rest without %s', async (host) => {
  const { appId, sessionId } = await resting();
  h.host.capabilities = [];
  await expect(h.service.acquireFromAnotherMachine(appId, 'send', {}, { conversation: sessionId, host })).rejects.toMatchObject({
    ipcError: { issues: { refusal: 'host-older' } },
  });
  expect(launches()).toBe(0);
});

it('a setting wakes the conversation it was pressed on, where it stood, and never one a person stopped', async () => {
  const { appId, sessionId, transcript, left, point } = await resting();
  const press = (pressed: Parameters<typeof h.service.acquireFromAnotherMachine>[3]) => h.service.acquireFromAnotherMachine(appId, 'chip', {}, pressed);
  await expect(press({ conversation: sessionIdFor(0xac903) })).rejects.toMatchObject({ why: 'moved' });
  left('stopped');
  await expect(press({ conversation: sessionId })).rejects.toMatchObject({ why: 'stopped' });
  left('rest');
  appendFileSync(transcript, '{"type":"user","uuid":"new"}\n');
  await expect(press({ conversation: sessionId, point })).rejects.toMatchObject({ why: 'moved' });
  expect(launches()).toBe(0);
  expect(await press({ conversation: sessionId })).toMatchObject({ status: 'ready', launched: true });
  await expect(press({ conversation: sessionIdFor(0xac904) }), 'one that runs, with another conversation').rejects.toMatchObject({ why: 'moved' });
});
