import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SessionId } from '@shared/graph/ids';
import { PointFileSchema } from '@shared/sessions/point';
import { scriptedSession } from './conformance/session-harness';
import { slugOf } from './fs/paths';

const sessionId = '33333333-3333-4333-8333-333333333333' as SessionId;
let home: string;
let file: string;
let transcript: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'maws-waited-'));
  file = join(home, 'app-s.point.json');
  transcript = join(home, 'projects', slugOf('/tmp/maws-session'), `${sessionId}.jsonl`);
  mkdirSync(dirname(transcript), { recursive: true });
  appendFileSync(transcript, '{"type":"assistant","uuid":"first"}\n');
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(home, { recursive: true, force: true });
});
const kept = () => PointFileSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
async function launch(mark: string | null = 'first') {
  const run = scriptedSession({
    spec: { resume: { sessionId, fork: false }, sessionId: null },
    session: { pointFile: file }, plan: { env: { HOME: home, CLAUDE_CONFIG_DIR: home } },
    transport: { holder: { pid: 4100, holderId: 'h', fence: 1 } },
  });
  await run.session.start();
  await vi.waitFor(() => {
    expect(run.session.status().conversation?.name).toBeTruthy();
    expect(run.session.status().conversation?.mark).toBe(mark);
  }, { timeout: 10000 });
  return run;
}

it('an ordinary shutdown detaches without an exit: a crash in an empty wake still leaves the closed proof', async () => {
  const first = await launch();
  await first.session.detach('exit');
  expect(kept()).toMatchObject({ open: false, left: 'rest' });
  const wake = await launch();
  expect(kept()).toMatchObject({ open: false, left: 'rest' });
  await wake.session.detach('exit');
});

it.each([
  [143, null, false, 'rest'], [null, 'SIGTERM', false, 'rest'], [null, 'SIGKILL', true, 'rest'],
  [null, 'SIGKILL', false, 'fault'], [1, null, false, 'fault'],
] as const)('exit %s %s (lost host: %s): only an observed fault takes back a settled point', async (code, signal, lost, expected) => {
  const { session, transport } = await launch();
  if (lost) transport.pushProblem({ kind: 'host_lost', length: 0, message: 'gone', typeGuess: null });
  transport.exit(code, signal);
  await session.exited;
  expect(kept().left).toBe(expected);
});

it('Stop, even followed by an empty Resume, invalidates the mark but keeps the name until another row', async () => {
  const { session, transport } = await launch();
  const name = session.status().conversation!.name;
  const stopped = session.stop();
  transport.exit(0);
  await stopped;
  expect(kept()).toMatchObject({ left: 'stopped', read: { name, cut: true } });
  const next = await launch(null);
  expect(next.session.status().conversation).toEqual({ name, mark: null });
  appendFileSync(transcript, '{"type":"user","uuid":"new"}\n');
  await vi.waitFor(() => expect(next.session.status().conversation).toEqual({ name, mark: 'new' }), { timeout: 10000 });
  await next.session.detach('exit');
});
