import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OpLedger } from '@shared/host/op-ledger';
import { NotWritten } from './transport';
import { rewind, rewindFiles } from './rewind';
import type { MessageUuid, SessionId } from '@shared/graph/ids';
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
  const wait = message(wake);
  await wake.session.detach('exit');
  const retry = await launch();
  const pending = retry.session.sendWaited({ ...wait, by: Date.now() + 3000 });
  await vi.waitFor(() => expect(retry.transport.writes.some((f) => f.type === 'user')).toBe(true), { timeout: 10000 });
  const lines = [wake, retry].flatMap((run) => run.transport.writes.filter((f) => f.type === 'user'));
  expect(lines).toHaveLength(1);
  const uuid = lines[0]!.uuid;
  retry.transport.push({ type: 'result', subtype: 'success', session_id: sessionId, is_error: false, duration_ms: 1, num_turns: 1, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed', result: 'done', origin: { kind: 'human' }, user_message_uuids: [uuid] });
  expect(await pending).toEqual({ outcome: 'sent', messageUuid: uuid }); // no lifecycle came
  retry.transport.exit(0);
  await retry.session.exited;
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

// RW10 G2: a Send from another Mac asks before it starts what a person stopped, so nothing else may read as that
it('a stop that gives way to another writer is no person’s', async () => {
  const { session, transport } = await launch();
  const stopped = session.stop('stop', { yields: true });
  transport.exit(0);
  await stopped;
  expect(kept().left).toBe('rest');
});

it('Stop, even followed by an empty Resume, invalidates the mark but keeps the name until another row', async () => {
  const { session, transport } = await launch();
  const name = session.status().conversation!.name;
  const stopped = session.stop();
  appendFileSync(transcript, '{"type":"assistant","uuid":"flushed-at-exit"}\n');
  transport.exit(0);
  await stopped;
  expect(kept()).toMatchObject({ left: 'stopped', read: { name, cut: true } });
  const next = await launch(null);
  expect(next.session.status().conversation).toEqual({ name, mark: null });
  appendFileSync(transcript, '{"type":"user","uuid":"new"}\n');
  await vi.waitFor(() => expect(next.session.status().conversation).toEqual({ name, mark: 'new' }), { timeout: 10000 });
  await next.session.detach('exit');
});

// RW10 G2: also what MAWS from before it left on a session it had put away by itself, so such a one asks once
it('words sent after a stop take its mark away: the next Send asks nothing', async () => {
  const first = await launch();
  const stopped = first.session.stop('stop');
  first.transport.exit(0);
  await stopped;
  expect(kept().left).toBe('stopped');
  const { session, transport } = await launch(null);
  await session.send('go on');
  await vi.waitFor(() => expect(transport.writes.some((f) => f.type === 'user')).toBe(true), { timeout: 10000 });
  const { uuid } = transport.writes.find((f) => f.type === 'user')!;
  transport.push({ type: 'command_lifecycle', command_uuid: uuid, state: 'started', uuid: 'lc-1', session_id: sessionId });
  appendFileSync(transcript, `{"type":"user","uuid":"${uuid}"}\n{"type":"assistant","uuid":"answer"}\n`);
  transport.push({ type: 'result', subtype: 'success', session_id: sessionId, is_error: false, duration_ms: 1, num_turns: 1, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed', result: 'done', origin: { kind: 'human' }, user_message_uuids: [uuid] });
  await vi.waitFor(() => expect(session.status().conversation?.mark).toBe('answer'), { timeout: 10000 });
  const released = session.stop('stop', { yields: true });
  transport.exit(0);
  await released;
  expect(kept().left).toBe('rest');
});

const message = (run: Awaited<ReturnType<typeof launch>>) => ({
  point: run.session.status().conversation! as { name: string; mark: string }, text: 'only the engine gets these words',
  standing: 'mine', until: Date.now() + 60000, by: Date.now() + 3000,
});

it('one immediate line, no words before the write or in the queue, busy and no second submission before acknowledgement', async () => {
  const run = await launch();
  const { session, transport, journal } = run;
  const input = message(run);
  const original = transport.write.bind(transport);
  const write = vi.spyOn(transport, 'write');
  write.mockImplementation((frame, signal, opts) => {
    if (frame.type === 'user') expect(JSON.stringify(journal.rows)).not.toContain(input.text);
    return original(frame, signal, opts);
  });
  const pending = session.sendWaited(input);
  await vi.waitFor(() => expect(transport.writes.some((f) => f.type === 'user')).toBe(true), { timeout: 10000 });
  const user = transport.writes.find((f) => f.type === 'user')!;
  expect(user.message.content).toBe(input.text);
  expect(write).toHaveBeenCalledWith(user, expect.anything(), { immediate: true });
  expect(session.status().busy).toBe(true);
  expect(session.status().conversation?.mark).toBeNull();
  expect(JSON.stringify([session.queue.state, run.logs, kept()])).not.toContain(input.text);
  expect(await session.sendWaited(input)).toEqual({ outcome: 'not-sent', why: 'moved' });
  expect((await session.send('later')).disposition).toBe('queued');
  expect(transport.writes.filter((f) => f.type === 'user')).toHaveLength(1);
  transport.push({ type: 'command_lifecycle', command_uuid: user.uuid, state: 'queued', uuid: 'lc-1', session_id: sessionId });
  transport.push({ type: 'command_lifecycle', command_uuid: user.uuid, state: 'started', uuid: 'lc-2', session_id: sessionId });
  expect(await pending).toEqual({ outcome: 'sent', messageUuid: user.uuid });
  transport.exit(0);
  await session.exited;
});

it('a changed or growing transcript, stale endpoint look, expired wait, disconnected pipe or a queued message makes no write', async () => {
  const run = await launch();
  const { session, transport } = run;
  const input = message(run);
  for (const text of [' /clear', '!ls', '#remember']) await expect(session.sendWaited({ ...input, text })).rejects.toMatchObject({ ipcError: { code: 'invalid_input' } });
  await expect(session.sendWaited({ ...input, by: undefined })).rejects.toMatchObject({ ipcError: { code: 'invalid_input' } });
  expect(await session.sendWaited({ ...input, by: Date.now() - 1 })).toMatchObject({ why: 'again' });
  expect(await session.sendWaited({ ...input, until: Date.now() - 1 })).toMatchObject({ why: 'late' });
  transport.writable = () => false;
  expect(await session.sendWaited(input)).toMatchObject({ why: 'again' });
  transport.writable = () => {
    appendFileSync(transcript, '{"type":"user","uuid":"another"}\n');
    return true;
  };
  expect(await session.sendWaited(input)).toMatchObject({ why: 'moved' });
  transport.writable = () => true;
  expect(await session.sendWaited(input)).toMatchObject({ why: 'moved' });
  await session.queue.setPaused(true);
  await session.send('later');
  expect(await session.sendWaited(input)).toMatchObject({ why: 'moved' });
  expect(transport.writes.some((f) => f.type === 'user')).toBe(false);
  transport.exit(0);
  await session.exited;
});

it('an exit after handoff without an engine word never answers not-sent', async () => {
  const run = await launch();
  const pending = run.session.sendWaited(message(run));
  await vi.waitFor(() => expect(run.transport.writes.some((f) => f.type === 'user')).toBe(true), { timeout: 10000 });
  run.transport.exit(1);
  await expect(pending).rejects.toMatchObject({ ipcError: { code: 'internal' } });
  await run.session.exited;
});

it('a claim with no result is unknown on restart, never a reason to hand the same words over again', () => {
  const claim = { member: 'm', device: 'd', fingerprint: 'f', target: 'app-s', name: 'session.send.waited' };
  const id = 'op-waited-000000001';
  const now = new Date().toISOString();
  expect(OpLedger.open(home, 'ops').begin(id, now, claim, () => null)).toEqual({ kind: 'claimed' });
  const next = OpLedger.open(home, 'ops', { orphanAtOpen: true });
  expect(next.query(id, now, true).state).toBe('expired');
  expect(next.begin(id, now, claim, () => null).kind).toBe('answered');
});

it('a host that expressly took no line releases the queue and allows another try', async () => {
  const run = await launch();
  vi.spyOn(run.transport, 'write').mockRejectedValueOnce(new NotWritten('not written: the session host was busy'));
  expect(await run.session.sendWaited(message(run))).toEqual({ outcome: 'not-sent', why: 'again' });
  expect(run.session.status().busy).toBe(false);
  run.transport.exit(0);
  await run.session.exited;
});

it('silence for a minute is unknown and a later message still cannot step past it', async () => {
  const run = await launch();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const pending = run.session.sendWaited(message(run));
  await vi.waitFor(() => expect(run.transport.writes.some((f) => f.type === 'user')).toBe(true), { timeout: 10000 });
  const failed = expect(pending).rejects.toMatchObject({ ipcError: { code: 'internal' } });
  await vi.advanceTimersByTimeAsync(60000);
  await failed;
  expect(run.session.status().busy).toBe(true);
  vi.useRealTimers();
  run.transport.exit(0);
  await run.session.exited;
});

it('queued then cancelled before start is not an acknowledgement of delivery', async () => {
  const run = await launch();
  const pending = run.session.sendWaited(message(run));
  await vi.waitFor(() => expect(run.transport.writes.some((f) => f.type === 'user')).toBe(true), { timeout: 10000 });
  const uuid = run.transport.writes.find((f) => f.type === 'user')!.uuid;
  for (const state of ['queued', 'cancelled']) run.transport.push({ type: 'command_lifecycle', command_uuid: uuid, state, uuid: 'lc-' + state, session_id: sessionId });
  await expect(pending).rejects.toMatchObject({ ipcError: { code: 'internal' } });
  run.transport.exit(0);
  await run.session.exited;
});

it('a person stopping an empty wake before its handshake still cuts the previous proof', async () => {
  const previous = await launch();
  await previous.session.detach('exit');
  const { session, transport } = scriptedSession({
    spec: { resume: { sessionId, fork: false }, sessionId: null },
    session: { pointFile: file }, plan: { env: { HOME: home, CLAUDE_CONFIG_DIR: home } },
    responder: { initialize: () => null },
  });
  const starting = session.start();
  await vi.waitFor(() => expect(transport.requestsOf('initialize')).toHaveLength(1), { timeout: 10000 });
  const stopped = session.stop();
  transport.exit(0);
  await Promise.all([stopped, starting]);
  expect(kept()).toMatchObject({ left: 'stopped', read: { cut: true } });
});

// RW10 G2
it('files go back only while the conversation stands where the press saw it', async () => {
  const run = await launch();
  const point = run.session.status().conversation! as { name: string; mark: string };
  const undo = (dryRun: boolean) => rewindFiles(run.session, { userMessageUuid: 'first' as MessageUuid, dryRun, point });
  const restored = undo(false);
  await vi.waitFor(() => expect(run.transport.requestsOf('rewind_files')).toHaveLength(1));
  run.transport.answer('rewind_files', { canRewind: true });
  expect(await restored).toMatchObject({ ok: true });
  appendFileSync(transcript, '{"type":"user","uuid":"later"}\n');
  expect(await undo(false)).toMatchObject({ ok: false, message: 'The conversation went on since. Look again before restoring files.' });
  expect(run.transport.requestsOf('rewind_files')).toHaveLength(1);
  run.transport.exit(0);
  await run.session.exited;
});

it('a written rewind holds the point open until its answer, even when the writer is idle', async () => {
  const run = await launch();
  const input = message(run);
  const uuid = '36a2aa44-9ae9-455e-b52b-e70b27eecde5' as MessageUuid;
  const pending = rewind(run.session, { targetMessageUuid: uuid, lastSeenMessageUuid: uuid, files: false });
  await vi.waitFor(() => expect(run.transport.requestsOf('rewind_conversation')).toHaveLength(1));
  const during = kept();
  const mark = run.session.status().conversation?.mark;
  run.transport.answer('rewind_conversation', { rewound: false, reason: 'stale_target', error: 'stale target', prefillText: null, precedingAssistantUuid: null });
  await pending;
  expect(during.open).toBe(true);
  expect(mark).toBeNull();
  await vi.waitFor(() => expect(run.session.status().conversation).toEqual(input.point));
  await run.session.detach('exit');
});

it('an async MAWS question survives the call and leaves no proof of rest at exit', async () => {
  const { session, transport } = await launch();
  transport.push({ type: 'control_request', request_id: 'mcp-ask', request: { subtype: 'mcp_message', server_name: 'maws',
    message: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { blocking: false, questions: [{ question: 'Which?', modality: 'text' }] }, _meta: { 'claudecode/toolUseId': 'toolu_async' } } } } });
  await vi.waitFor(() => {
    expect(session.asks()).toHaveLength(1);
    expect(session.status().pendingRequests).toBe(1);
  });
  const mark = session.status().conversation?.mark;
  transport.exit(0);
  await session.exited;
  expect(kept().open).toBe(true);
  expect(mark).toBeNull();
});

it('a completion with no start releases the ordinary message queued behind the waited one', async () => {
  const run = await launch();
  const pending = run.session.sendWaited(message(run));
  const lines = () => run.transport.writes.filter((f) => f.type === 'user');
  await vi.waitFor(() => expect(lines()).toHaveLength(1));
  const uuid = lines()[0]!.uuid;
  expect((await run.session.send('next')).disposition).toBe('queued');
  run.transport.push({ type: 'command_lifecycle', command_uuid: uuid, state: 'completed', uuid: 'lc-end', session_id: sessionId });
  expect(await pending).toEqual({ outcome: 'sent', messageUuid: uuid });
  await vi.waitFor(() => expect(lines()[1]?.message.content).toBe('next'));
  run.transport.exit(0);
  await run.session.exited;
});

it.each([['by', 'again'], ['until', 'late']] as const)('expiry of %s during the open-file sync takes down the hold without handing over the line', async (key, why) => {
  const run = await launch();
  vi.useFakeTimers({ toFake: ['Date'] });
  const input = { ...message(run), [key]: Date.now() + 100 };
  run.session.on('status', (status) => {
    if (status.busy && kept().open) vi.setSystemTime(input[key]);
  });
  const write = vi.spyOn(run.transport, 'write').mockRejectedValue(new Error('the late line reached the pipe'));
  expect(await run.session.sendWaited(input)).toEqual({ outcome: 'not-sent', why });
  expect(write).not.toHaveBeenCalled();
  expect(run.session.status().busy).toBe(false);
  await run.session.detach('exit');
});
