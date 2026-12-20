import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { isOwnWriter } from '../../../src/engine-host/fs/holders';
import { Normalizer } from '../../../src/engine-host/normalizer';
import { SessionEventSchema, type SessionEvent } from '../../../src/shared/graph/events';
import type { AppSessionId, SessionId } from '../../../src/shared/graph/ids';
import { appReplay, appTrace, delivery, diagnoseStale, record, streamText } from './app';

test('the engine receives exactly the original command, not a rewritten or truncated payload', () => {
  expect(record(7, 23)).toBe('0000000700000023' + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.repeat(9) + 'ABCDE\n');
  expect(streamText(1, 1360)).toBe('0000000100001360');
});

test('stale refusals still expose a new acquisition, and a separately started successor is not charged to the action', () => {
  const old = { launch: 'old', kind: 'launch', at: 1 };
  const next = { launch: 'next', kind: 'launch', at: 2 };
  expect(diagnoseStale([old], [old, next])).toEqual({ acquisitions: 1, deliveries: 0, successorHit: false });
  expect(diagnoseStale([old, next], [old, next])).toEqual({ acquisitions: 0, deliveries: 0, successorHit: false });
  for (const kind of ['stop', 'answer', 'misdirected']) {
    expect(diagnoseStale([old, next], [old, next, { launch: 'next', kind, at: 3 }]))
      .toEqual({ acquisitions: 0, deliveries: 1, successorHit: true });
  }
});

// Exercise the executable installed at the real engine boundary, not a second JS implementation of its protocol.
test('the replay holds the exact request, interrupts active work, and logs launches separately from effects', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rw-b-'));
  const engine: string = randomUUID();
  writeFileSync(join(dir, 'rw-starting'), 'fixture');
  const child = spawn(appReplay(dir), ['--session-id', engine], { cwd: dir, env: { CLAUDE_CONFIG_DIR: dir } });
  const presence = join(dir, 'sessions', child.pid + '.json');
  const exited = new Promise(resolve => child.on('close', resolve));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const normalizer = new Normalizer({ appSessionId:'fixture' as AppSessionId, launchId:'one', sessionId: engine as SessionId });
  let seq = 0;
  const events: SessionEvent[] = [];
  function witness(direction:'in'|'out',frame:unknown) {
    for (const event of normalizer.push({ seq: ++seq, at:new Date().toISOString(), direction, frame })) events.push(SessionEventSchema.parse(event));
  }
  const until = async (type: string) => {
    for (;;) {
      const { value, done } = await lines.next();
      if (done) throw new Error('replay closed early');
      const frame = JSON.parse(value);
      witness('in', frame);
      if (frame.type === type) return frame;
    }
  };
  const send = (data: unknown) => {
    witness('out', data);
    child.stdin.write(JSON.stringify(data) + '\n');
  };
  const user = (content: string) => {
    const uuid = randomUUID();
    send({ type:'user', uuid, message:{ role:'user', content }, parent_tool_use_id:null, origin:{kind:'human'} });
    return uuid;
  };
  try {
    send({ type: 'control_request', request_id: 'init', request: { subtype: 'initialize' } });
    expect((await until('control_response')).response.request_id).toBe('init');
    const first = user('rw seed 7 32');
    await until('result');
    const history = events.filter(e => e.kind === 'assistant.block.complete');
    const registration = JSON.parse(readFileSync(presence, 'utf8'));
    expect(registration).toMatchObject({ pid: child.pid, kind:'interactive', sessionId:engine, name:'fixture', nameSource:'user' });
    expect(isOwnWriter(registration, new Set([child.pid!]))).toBe(true);
    expect(history).toHaveLength(32);
    expect(new Set(history.map(e=>e.messageUuid)).size).toBe(32);
    expect(history.map(e=>e.block.text)).toEqual(Array.from({length:32},(_,i)=>record(7,i)));
    expect(events.find(e=>e.kind==='turn.ended')).toMatchObject({ userMessageUuids:[first] });
    user('rw ask 7');
    const ask = await until('control_request');
    expect(ask.request.input.command).toBe(record(7, 0));
    const answer = (request_id: string) => send({ type: 'control_response', response: { subtype: 'success', request_id, response: { behavior: 'allow' } } });
    answer('rw-permission-99');
    answer(ask.request_id);
    expect((await until('result')).result).toBe('RW settled');
    expect(events.filter(e=>e.kind==='permission.requested')).toHaveLength(1);
    expect(events.filter(e=>e.kind==='permission.resolved')).toHaveLength(1);
    const final = user('rw work');
    await until('stream_event');
    send({ type: 'control_request', request_id: 'stop', request: { subtype: 'interrupt' } });
    expect((await until('control_response')).response.request_id).toBe('stop');
    expect((await until('result')).is_error).toBe(true);
    expect(events.filter(e=>e.kind==='turn.ended').at(-1)).toMatchObject({ userMessageUuids:[final], terminalReason:'aborted_streaming' });
    const { appHost } = await import('./app-host');
    const host = appHost(dir,dir);
    const barrier = 'a'.repeat(32) + ':B/send:local#7';
    await host.arm('fixture',engine,barrier,7,false);
    user(record(7,0));
    expect((await until('result')).result).toBe('RW entered');
    const tape = appTrace(dir, engine);
    expect(delivery(tape,barrier,'entered',tape[0]!.launch).result).toBe('entered');
    const malformed = 'b'.repeat(32) + ':B/send:local#7';
    await host.arm('fixture',engine,malformed,7,false);
    user(record(7,0).trimEnd());
    await until('result');
    expect(delivery(await host.trace(engine),malformed,'entered',tape[0]!.launch).violation).toBe('text-loss');
    expect(tape.filter(e => e.kind === 'launch')).toHaveLength(1);
    expect(tape.filter(e => e.kind === 'answer')).toHaveLength(1);
    expect(tape.filter(e => e.kind === 'misdirected')).toHaveLength(1);
    expect(tape.filter(e => e.kind === 'stop')).toHaveLength(1);
    expect(JSON.stringify(tape)).not.toContain('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
    const stream = 'c'.repeat(32) + ':B/stream:local#';
    const triggers = Object.fromEntries(Array.from({length:10}, (_, index) => [1000 + 360*index, stream + index]));
    await host.arm('fixture',engine,stream+'0',0,false,triggers);
    user('rw stream 0');
    await until('stream_event');
    await until('stream_event');
    await expect.poll(async () => (await host.trace(engine)).some(t => t.kind === 'stream-ready')).toBe(true);
    await host.emit(engine);
    await expect(host.emit(engine)).rejects.toThrow();
    expect((await until('stream_event')).event.delta.text).toBe('0000000000000000');
    expect((await until('stream_event')).event.delta.text).toBe('0000000000000001');
  } finally {
    child.stdin.end();
    await exited;
    const gone = !existsSync(presence);
    rmSync(dir, { recursive: true, force: true });
    expect(gone).toBe(true);
  }
});

test('an effect needs a matching attempt, admission and launch; a duplicate is visible', () => {
  const events = ['receive', 'admit', 'entered'].map((kind, i) => ({ kind, at: 42.125 + i * 1.75, launch: 'a', barrier: 'one' }));
  expect(delivery(events, 'one', 'entered', 'a')).toMatchObject({ marks: [['receive', 0], ['admit', 2], ['effect', 4]], result: 'entered' });
  expect(delivery(events, 'two', 'entered', 'a').marks).toEqual([]);
  expect(delivery(events.slice(0, 2), 'one', 'entered', 'a').result).toBe('unknown');
  expect(delivery([events[0], events[2]], 'one', 'entered', 'a').result).toBe('unknown');
  expect(delivery(events, 'one', 'entered', 'b').violation).toBe('wrong-target');
  expect(delivery([...events, ...events], 'one', 'entered', 'a').violation).toBe('duplicate');
});

test('the paired host only arms a matching synthetic app/engine and counts repeated ranges in its own barrier', async () => {
  const { appHost, prepareApp } = await import('./app-host');
  const dir = mkdtempSync(join(tmpdir(), 'rw-b-'));
  const id = randomUUID();
  const engine = randomUUID();
  const barrier = 'a'.repeat(32) + ':B/cold-long:linux/direct/quick#0';
  const host = appHost(dir,dir);
  try {
    await host.start(id);
    writeFileSync(join(dir,engine+'.owner'), id);
    await expect(host.trace('../not-an-engine')).rejects.toThrow();
    await expect(host.arm(randomUUID(), engine, barrier, 0, true)).rejects.toThrow();
    await host.arm(id, engine, barrier, 0, true);
    await expect(host.emit(engine)).rejects.toThrow();
    const requests = [id,id,'another',id].map((appSessionId,index) =>
      JSON.stringify({ t:'req', id:String(index), name:'session.events', input:{appSessionId, afterSeq:index===1 ? 100 : null} }) + '\n');
    // Each IPC line must pass through the real preload unchanged. Writes for
    // the second visible session cannot increase the subject's counters.
    const { nodeArgs } = prepareApp(dir);
    const output = execFileSync(process.execPath, [...nodeArgs, '-e',
      'for (const line of JSON.parse(process.argv[1])) process.stdout.write(line)', JSON.stringify(requests)], {encoding:'utf8'});
    expect(output).toEqual(requests.join(''));
    expect(await host.reads(barrier)).toEqual({reads:3,repeated:1});
  } finally {
    rmSync(dir, {recursive:true,force:true});
  }
});
