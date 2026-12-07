// The Task Board's rigs' stand-in for a session's engine (test/support/board-live-run.ts, startStandIn): B8's steps
// keep one running while sminos must read its session as running (docs/doperpowers/plans/2026-12-04-task-board-b8-
// defer.md, M3's Concrete Steps 1 and 4), and the teardown stops it whatever the run did, so its stop must end the
// process and remove the record an engine's exit would, and be safe to call again.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { connect } from 'node:net';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { startInbox, startStandIn } from './board-live-run';

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('the stand-in for a session’s engine', () => {
  const root = mkdtempSync(join(tmpdir(), 'stand-in-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('runs with the record a running engine writes, and its stop ends it and removes the record, called once or twice', async () => {
    const standIn = startStandIn({ config: join(root, 'config'), sid: 'S', cwd: root, env: { PATH: '/usr/bin:/bin' }, seconds: 60 });
    expect(JSON.parse(readFileSync(standIn.record, 'utf8'))).toMatchObject({ pid: standIn.pid, sessionId: 'S', cwd: root, kind: 'interactive' });
    expect(standIn.record).toBe(join(root, 'config', 'sessions', `${standIn.pid}.json`));
    expect(standIn.running()).toBe(true);
    expect(alive(standIn.pid)).toBe(true);
    await standIn.stop();
    expect(standIn.running()).toBe(false);
    expect(alive(standIn.pid)).toBe(false);
    expect(existsSync(standIn.record)).toBe(false);
    await expect(standIn.stop(), 'a second stop, as a teardown after a step’s own').resolves.toBeUndefined();
  });

  it('removes the record of one that ended by itself', async () => {
    const standIn = startStandIn({ config: join(root, 'config'), sid: 'S2', cwd: root, env: { PATH: '/usr/bin:/bin' }, seconds: 0 });
    await expect.poll(() => standIn.running(), { timeout: 10_000 }).toBe(false);
    expect(existsSync(standIn.record), 'an exit the rig did not make leaves the record').toBe(true);
    await standIn.stop();
    expect(existsSync(standIn.record)).toBe(false);
  });

  it('names the inbox it is given in its record, as an engine names its own (B10)', async () => {
    const standIn = startStandIn({ config: join(root, 'config'), sid: 'S3', cwd: root, env: { PATH: '/usr/bin:/bin' }, seconds: 60, inbox: join(root, 'in.sock') });
    expect(JSON.parse(readFileSync(standIn.record, 'utf8'))).toMatchObject({ sessionId: 'S3', messagingSocketPath: `uds:${join(root, 'in.sock')}` });
    await standIn.stop();
  });
});

// B10's step (docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md, M2): sminos pushes the stood-in asker its
// notice through the inbox its record names, and the step counts the frames that arrive there
describe('the stood-in session’s inbox', () => {
  const root = mkdtempSync(join(tmpdir(), 'inbox-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  // as sminos's send_frame writes one: the frame and a newline, its end, then the wait for the inbox to close
  const send = (path: string, text: string) =>
    new Promise<void>((done, failed) => {
      const socket = connect(path, () => socket.end(text));
      socket.on('error', failed);
      socket.on('data', () => undefined);
      socket.on('close', () => done());
    });

  it('keeps each frame written to it, in order, closing each connection after its writer’s end; a probe that brings nothing is no frame', async () => {
    const inbox = await startInbox(join(root, 'a.sock'));
    await send(inbox.path, '');
    await send(inbox.path, `${JSON.stringify({ type: 'message', text: 'sminos task show t9' })}\n`);
    await send(inbox.path, '{"n":2}\n');
    expect(inbox.frames()).toEqual(['{"type":"message","text":"sminos task show t9"}\n', '{"n":2}\n']);
    await inbox.close();
    await expect(inbox.close(), 'a second close, as a teardown after a step’s own').resolves.toBeUndefined();
    await expect(send(inbox.path, 'late\n')).rejects.toThrow();
  });
});
