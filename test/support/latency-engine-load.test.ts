// The latency stub's load mode (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Interfaces §B, the stub's
// contract: wrapper, wire and disk), proved on the stub alone before the scene drives it under the app. The stub is
// spawned through the wrapper writeLatencyEngine writes, as the engine host spawns it; a fast profile (the real one's
// mixes, more rows a second, an image every second tool result, a short fence) keeps each case to seconds, and the real
// profile's own numbers are load-profile.test.ts's. The last case runs it under the engine host's own Session, so every
// control an attached launch sends is answered and every frame is read by the host's schemas.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LaunchSpecSchema } from '@shared/engine/launch-spec';
import type { SessionEvent } from '@shared/graph/events';
import { currentChain, TranscriptRecordSchema } from '@shared/wire/transcript';
import { MemoryJournal } from '../../src/engine-host/conformance/scripted-transport';
import { uiRender } from '../../src/engine-host/controls';
import { slugOf } from '../../src/engine-host/fs/paths';
import { summarize } from '../../src/engine-host/fs/summarize';
import { buildLaunch, RELAY_URL } from '../../src/engine-host/launch';
import { EngineSession, SESSION_START_HOOK_MS } from '../../src/engine-host/session';
import { MAX_LINE_CHARS, spawnEngine } from '../../src/engine-host/transport';
import { FIXTURE_ENGINE_VERSION } from './engine-pin';
import { TEST_FIXTURE_DIR } from './fixtures';
import { writeLatencyEngine } from './latency-engine';
import { writeLoadTranscript } from './load-transcript';
import { BURST_FENCE_LAST_LINE, PROFILE_FIXTURE, carriesImage, expectedFrames, framesOfDirectives, kindOf, readProfiles, toolFileOf, type LoadCounts, type Profiles } from './load-profile.mjs';

type Frame = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- wire frames, read field by field
const PROMPT_MS = 300;

const roots: string[] = [];
const children: ChildProcess[] = [];
afterEach(() => {
  for (const child of children.splice(0)) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

// A fast variant of the real profile: the same round (66 pings, 19 of 25 deltas input_json) at 300 rows over 2 s, an
// image every second tool result, and a 12-line fence closed in under a second
function fastProfiles(): Profiles {
  const real = readProfiles(join(TEST_FIXTURE_DIR, PROFILE_FIXTURE));
  return {
    ...real,
    realistic: { ...real.realistic, rowsPerSecond: [200, 100], imageEvery: 2 },
    burst: { ...real.burst, leadChars: 40, fenceLines: 12, fenceLineChars: 40 },
  };
}

interface Scratch { root: string; bin: string; cwd: string; config: string; counts: string; samples: string; profiles: Profiles }
function scratch(profiles: Profiles = fastProfiles()): Scratch {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-load-stub-')));
  roots.push(root);
  const cwd = join(root, 'work');
  const config = join(root, 'config');
  mkdirSync(cwd);
  mkdirSync(config);
  const profile = join(root, 'profile.json');
  writeFileSync(profile, JSON.stringify(profiles));
  const counts = join(root, 'counts');
  const samples = join(root, 'samples.jsonl');
  const bin = writeLatencyEngine(join(root, 'latency-engine'), samples, { load: { profile, counts, noSamples: true, promptMs: PROMPT_MS } });
  return { root, bin, cwd, config, counts, samples, profiles };
}
const envOf = (s: Scratch) => ({ PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: s.root, CLAUDE_CONFIG_DIR: s.config });

// The frames a child writes, in order, with a wait for the first one that matches
function reader(child: ChildProcess) {
  const frames: Frame[] = [];
  const waits: { match: (f: Frame) => boolean; from: number; resolve: (f: Frame) => void }[] = [];
  let buffer = '';
  child.stdout!.setEncoding('utf8');
  child.stdout!.on('data', (chunk: string) => {
    buffer += chunk;
    for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 1);
      if (line.trim() === '') continue;
      const frame = JSON.parse(line) as Frame;
      frames.push(frame);
      for (const wait of [...waits]) {
        if (frames.length - 1 >= wait.from && wait.match(frame)) {
          waits.splice(waits.indexOf(wait), 1);
          wait.resolve(frame);
        }
      }
    }
  });
  let stderr = '';
  child.stderr!.on('data', (chunk) => (stderr += String(chunk)));
  return {
    frames,
    stderr: () => stderr,
    next(match: (f: Frame) => boolean, from = 0): Promise<Frame> {
      const seen = frames.slice(from).find(match);
      if (seen) return Promise.resolve(seen);
      return new Promise((resolve) => waits.push({ match, from, resolve }));
    },
  };
}
const send = (child: ChildProcess, frame: unknown) => child.stdin!.write(`${JSON.stringify(frame)}\n`);
const control = (subtype: string, extra: Record<string, unknown> = {}) => ({ type: 'control_request', request_id: `r-${subtype}-${randomUUID()}`, request: { subtype, ...extra } });
const prompt = (text: string) => ({ type: 'user', uuid: randomUUID(), message: { role: 'user', content: text }, parent_tool_use_id: null, origin: { kind: 'human' } });
const answerOf = (requestId: string) => (f: Frame) => f.type === 'control_response' && f.response.request_id === requestId;
const exited = (child: ChildProcess) => new Promise<number | null>((resolve) => (child.exitCode !== null ? resolve(child.exitCode) : child.once('exit', resolve)));
const isEnd = (f: Frame) => f.type === 'command_lifecycle' && f.state === 'completed';

function start(s: Scratch, args: string[]) {
  const child = spawn(s.bin, ['--input-format', 'stream-json', ...args], { cwd: s.cwd, env: envOf(s), stdio: ['pipe', 'pipe', 'pipe'] });
  children.push(child);
  return { child, out: reader(child) };
}
const countsFile = (s: Scratch, sessionId: string, pid: number) => join(s.counts, `${sessionId}-${pid}.json`);
const readCounts = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as LoadCounts;
const transcriptOf = (s: Scratch, sessionId: string) => join(s.config, 'projects', slugOf(s.cwd), `${sessionId}.jsonl`);
const recordsOf = (path: string) => readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => TranscriptRecordSchema.parse(JSON.parse(line)));
const tally = (frames: readonly Frame[]) => {
  const out: Record<string, number> = {};
  for (const f of frames) out[kindOf(f)] = (out[kindOf(f)] ?? 0) + 1;
  return out;
};
// The frames one directive wrote: from its prompt's queued lifecycle to its completed one
const directiveFrames = (frames: readonly Frame[], userUuid: string) => {
  const from = frames.findIndex((f) => f.type === 'command_lifecycle' && f.command_uuid === userUuid && f.state === 'queued');
  const to = frames.findIndex((f) => f.type === 'command_lifecycle' && f.command_uuid === userUuid && f.state === 'completed');
  return frames.slice(from, to + 1);
};

describe('the latency stub in load mode', () => {
  it('advertises the surface, answers its attach and roster, asks the prompt every period and counts the answers, and stops at the detach', { timeout: 20_000 }, async () => {
    const s = scratch();
    const sessionId = randomUUID();
    const { child, out } = start(s, ['--session-id', sessionId]);
    const init = control('initialize', { hooks: {} });
    send(child, init);
    expect((await out.next(answerOf(init.request_id))).response.response.capabilities).toContain('ui_surface_v1');
    const attach = control('ui_attach', { surface: 'desktop', client_id: 'maws-main', viewport: { columns: 100, rows: 30, isFullscreen: true }, answers: ['ui_copy', 'ui_prompt_read', 'ui_prompt_fill', 'ui_prompt_suggest'] });
    send(child, attach);
    expect((await out.next(answerOf(attach.request_id))).response).toMatchObject({ subtype: 'success', response: { surfaces: ['desktop'] } });
    const panes = control('ui_panes', { client_id: 'maws-main' });
    send(child, panes);
    expect((await out.next(answerOf(panes.request_id))).response.response).toEqual({ panes: [], shown_id: null, focused_id: null, focus_requested_id: null });
    // a transcript site the renderer asks: no plugin hooks it, the props it was asked with handed back
    const props = { text: 'a synthetic reply', isFirstOfReply: true };
    const render = control('ui_render', { surface: 'desktop', client_id: 'maws-main', component: 'AssistantMessage', instance_id: 'row-1', props });
    send(child, render);
    expect((await out.next(answerOf(render.request_id))).response.response).toEqual({ tree: { type: 'engine', ref: 0 }, props, rewritten: false, hooked: false });

    const asks: { frame: Frame; at: number }[] = [];
    for (let n = 0; n < 3; n += 1) {
      const ask = await out.next((f) => f.type === 'control_request' && f.request.subtype === 'ui_prompt_read' && !asks.some((a) => a.frame.request_id === f.request_id));
      asks.push({ frame: ask, at: performance.now() });
      expect(ask.request).toEqual({ subtype: 'ui_prompt_read', surface: 'desktop', client_id: 'maws-main' });
      const answer = { type: 'control_response', response: { subtype: 'success', request_id: ask.request_id, response: { text: '', cursor: 0 } } };
      send(child, answer);
      expect(await out.next((f) => f.type === 'control_response' && f.response.request_id === ask.request_id)).toEqual(answer); // the engine's echo of an answer
    }
    for (let n = 1; n < asks.length; n += 1) expect(asks[n]!.at - asks[n - 1]!.at).toBeGreaterThanOrEqual(PROMPT_MS * 0.8);

    const detach = control('ui_detach', { client_id: 'maws-main' });
    send(child, detach);
    expect((await out.next(answerOf(detach.request_id))).response.response).toEqual({ detached: true, surfaces: [] });
    const file = countsFile(s, sessionId, child.pid!);
    writeFileSync(join(s.counts, 'request'), 'r-detached');
    await expect.poll(() => readCounts(file).ack, { timeout: 5_000 }).toBe('r-detached');
    const counts = readCounts(file);
    expect(counts.prompts.answered).toBe(3);
    expect(counts.prompts.asked - counts.prompts.answered).toBeLessThanOrEqual(1); // one may have gone out meanwhile
    const asked = counts.prompts.asked;
    await new Promise((resolve) => setTimeout(resolve, PROMPT_MS * 3));
    expect(out.frames.filter((f) => f.type === 'control_request' && f.request.subtype === 'ui_prompt_read')).toHaveLength(asked); // none after the detach
    expect(child.exitCode).toBeNull(); // the request did nothing else
    child.stdin!.end();
    expect(await exited(child)).toBe(0);
    expect(existsSync(s.samples)).toBe(false); // noSamples
    expect(out.stderr()).toBe('');
  });

  it('plays load:realistic as the engine’s frames, exactly the plan’s, and writes its records, its tool file and its counts', { timeout: 20_000 }, async () => {
    const s = scratch();
    const sessionId = randomUUID();
    const { child, out } = start(s, ['--session-id', sessionId]);
    const user = prompt('load:realistic:2');
    send(child, user);
    await out.next(isEnd);
    const frames = directiveFrames(out.frames, user.uuid);
    expect(tally(frames)).toEqual(expectedFrames(s.profiles, 'realistic', 2));
    expect(frames.at(-2)).toMatchObject({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId });

    // well-formed: every row the session's, every uuid fresh, every block closed by its assistant message, every tool
    // input answered by its result, every streamed text the completed block's
    const uuids = frames.map((f) => f.uuid).filter(Boolean);
    expect(new Set(uuids).size).toBe(uuids.length);
    for (const f of frames) if (f.type !== 'command_lifecycle') expect(f.session_id).toBe(sessionId);
    let messageId: string | null = null;
    const streamed = new Map<number, string>();
    const toolIds: string[] = [];
    frames.forEach((f, i) => {
      if (f.type === 'stream_event') {
        expect(f.parent_tool_use_id).toBeNull();
        if (f.event.type === 'message_start') messageId = f.event.message.id;
        if (f.event.type !== 'ping') expect(f.api_message_id).toBe(messageId);
        if (f.event.type === 'content_block_start') streamed.set(f.event.index, '');
        if (f.event.type === 'content_block_start' && f.event.content_block.type === 'tool_use') toolIds.push(f.event.content_block.id);
        if (f.event.type === 'content_block_delta') {
          const d = f.event.delta;
          streamed.set(f.event.index, streamed.get(f.event.index)! + (d.text ?? d.thinking ?? d.partial_json));
          if (d.type === 'thinking_delta') expect(frames[i - 1]).toMatchObject({ type: 'system', subtype: 'thinking_tokens', user_message_uuid: user.uuid });
        }
        if (f.event.type === 'content_block_stop') {
          const closing = frames[i - 1]!;
          expect(closing.type).toBe('assistant');
          expect(closing.message.id).toBe(messageId);
          const block = closing.message.content[0];
          const text = streamed.get(f.event.index)!;
          if (block.type === 'tool_use') expect(JSON.stringify(block.input)).toBe(text);
          else expect(block.text ?? block.thinking).toBe(text);
        }
      }
    });
    const results = frames.filter((f) => f.type === 'user' && Array.isArray(f.message.content));
    expect(results.map((f) => f.message.content[0].tool_use_id)).toEqual(toolIds);
    expect(results).toHaveLength(3); // 300 rows: three rounds
    const images = results.filter((f) => Array.isArray(f.message.content[0].content));
    expect(results.map((f) => Array.isArray(f.message.content[0].content))).toEqual([1, 2, 3].map((k) => carriesImage(k, 2))); // the planner's positions
    expect(images).toHaveLength(2); // the first and third of three, at one in two from half a period in
    const image = images[0]!.message.content[0].content.find((b: Frame) => b.type === 'image');
    expect(image.source.data.length).toBeGreaterThanOrEqual(1_048_576);
    expect(Buffer.from(image.source.data, 'base64').subarray(1, 4).toString()).toBe('PNG');
    for (const f of results) {
      const text = typeof f.message.content[0].content === 'string' ? f.message.content[0].content : f.message.content[0].content.find((b: Frame) => b.type === 'text').text;
      expect(Buffer.byteLength(text)).toBe(4096);
    }

    // disk: the prompt, each block's message and each result, in the record shape the store reads, one chain
    const path = transcriptOf(s, sessionId);
    const records = recordsOf(path);
    const assistants = frames.filter((f) => f.type === 'assistant');
    expect(records.map((r) => r.type)).toEqual(['user', ...frames.filter((f) => f.type === 'assistant' || (f.type === 'user' && Array.isArray(f.message.content))).map((f) => f.type)]);
    expect(records[0]).toMatchObject({ parentUuid: null, uuid: user.uuid, sessionId, cwd: s.cwd, message: { role: 'user', content: 'load:realistic:2' } });
    expect(records.filter((r) => r.type === 'assistant').map((r) => r.uuid)).toEqual(assistants.map((f) => f.uuid));
    const { chain, gap } = currentChain(records);
    expect(gap).toBeNull();
    expect(chain).toHaveLength(records.length);
    const size = statSync(path).size;
    const head = readFileSync(path);
    const summary = summarize(head, head, { size, mtimeMs: 0, birthtimeMs: 0 }, path, slugOf(s.cwd));
    expect(summary).toMatchObject({ sessionId, directory: s.cwd, firstPrompt: 'load:realistic:2', leafUuid: records.at(-1)!.uuid, rootUuid: user.uuid, hasMessages: true, engineVersion: FIXTURE_ENGINE_VERSION });
    expect(readFileSync(join(s.cwd, toolFileOf(sessionId)), 'utf8')).toMatch(/^# Load scratch\n\nRound 3\./);

    const counts = readCounts(countsFile(s, sessionId, child.pid!)); // written at the result
    expect(counts).toMatchObject({ sessionId, pid: child.pid, transcript: path, transcriptBytes: size, transcriptAppended: size, toolWrites: 3, images: 2, plainTurns: 0 });
    expect(counts.frames).toEqual(tally(frames));
    expect(counts.directives).toEqual([{ profile: 'realistic', seconds: 2, startedAt: expect.any(Number), endedAt: expect.any(Number), playedSeconds: 2, append: true }]);
    child.stdin!.end();
    expect(await exited(child)).toBe(0);
    expect(out.stderr()).toBe('');
  });

  it('plays load:burst as text deltas that write the whole fence and close it, exactly the plan’s', { timeout: 20_000 }, async () => {
    const s = scratch();
    const sessionId = randomUUID();
    const { child, out } = start(s, ['--session-id', sessionId]);
    const user = prompt('load:burst:2');
    send(child, user);
    await out.next(isEnd);
    const frames = directiveFrames(out.frames, user.uuid);
    expect(tally(frames)).toEqual(expectedFrames(s.profiles, 'burst', 2));
    const text = frames.filter((f) => f.type === 'stream_event' && f.event.type === 'content_block_delta').map((f) => f.event.delta.text as string).join('');
    const fence = /```ts\n([\s\S]*?)\n```\n/.exec(text);
    expect(fence).not.toBeNull();
    expect(fence![1]!.split('\n')).toHaveLength(12);
    expect(fence![1]!.split('\n').at(-1)).toContain(BURST_FENCE_LAST_LINE);
    expect(frames.find((f) => f.type === 'assistant')!.message.content).toEqual([{ type: 'text', text }]);
    expect(frames.find((f) => f.type === 'result')!.result).toBe(text);
    child.stdin!.end();
    expect(await exited(child)).toBe(0);
  });

  it('rewrites its counts when the driver writes a request token, mid-directive, acknowledging it under its launch id, to what the plan says it has written by the time played; no signal is needed', { timeout: 20_000 }, async () => {
    const s = scratch();
    const sessionId = randomUUID();
    const { child, out } = start(s, ['--session-id', sessionId]);
    const user = prompt('load:realistic:3');
    send(child, user);
    await out.next((f) => f.type === 'user' && Array.isArray(f.message.content)); // a tool round in
    const file = countsFile(s, sessionId, child.pid!);
    expect(readCounts(file)).toMatchObject({ ack: null, exited: false, launch: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    const { launch } = readCounts(file);
    writeFileSync(join(s.counts, 'request'), 'r-1');
    await expect.poll(() => readCounts(file).ack, { timeout: 5_000 }).toBe('r-1'); // the request it answered, with no signal
    const mid = readCounts(file);
    expect(mid.launch).toBe(launch);
    const [directive] = mid.directives;
    expect(directive).toMatchObject({ profile: 'realistic', seconds: 3, endedAt: null });
    expect(directive!.playedSeconds).toBeGreaterThan(0);
    expect(directive!.playedSeconds).toBeLessThan(3);
    const expected = framesOfDirectives(s.profiles, mid.directives);
    for (const [kind, n] of Object.entries(mid.frames)) expect(Math.abs(n - (expected[kind] ?? 0))).toBeLessThanOrEqual(0.05 * n);
    expect(mid.frames).toEqual(expected); // exactly, in fact
    expect(mid.transcriptBytes).toBeLessThanOrEqual(statSync(transcriptOf(s, sessionId)).size); // the stub appends on

    await out.next(isEnd);
    expect(tally(directiveFrames(out.frames, user.uuid))).toEqual(expectedFrames(s.profiles, 'realistic', 3));
    child.stdin!.end();
    expect(await exited(child)).toBe(0);
    expect(readCounts(file).frames).toEqual(expectedFrames(s.profiles, 'realistic', 3)); // and at exit
    expect(readCounts(file)).toMatchObject({ ack: 'r-1', exited: true, launch, transcriptBytes: statSync(transcriptOf(s, sessionId)).size });
  });

  it('appends a resumed launch’s records to the same transcript, continuing its chain, with a counts file per process', { timeout: 20_000 }, async () => {
    const s = scratch();
    const sessionId = randomUUID();
    const first = start(s, ['--session-id', sessionId]);
    send(first.child, prompt('load:burst:1'));
    await first.out.next(isEnd);
    first.child.stdin!.end();
    await exited(first.child);
    const path = transcriptOf(s, sessionId);
    const written = recordsOf(path);
    const firstSize = statSync(path).size;

    const second = start(s, ['--resume', sessionId]);
    const user = prompt('load:realistic:1');
    send(second.child, user);
    await second.out.next(isEnd);
    second.child.stdin!.end();
    await exited(second.child);
    const records = recordsOf(path);
    expect(records.slice(0, written.length)).toEqual(written);
    expect(records[written.length]).toMatchObject({ uuid: user.uuid, parentUuid: written.at(-1)!.uuid });
    expect(currentChain(records).chain).toHaveLength(records.length);
    expect(readdirSync(s.counts).sort()).toEqual([`${sessionId}-${first.child.pid}.json`, `${sessionId}-${second.child.pid}.json`].sort());
    const counts = readCounts(countsFile(s, sessionId, second.child.pid!));
    expect(counts.transcriptBytes).toBe(statSync(path).size);
    expect(counts.transcriptAppended).toBe(statSync(path).size - firstSize);
  });

  it('plays a :noappend directive as the same replay as an appended one (frames, image positions, tool writes), writing no record', { timeout: 20_000 }, async () => {
    const s = scratch();
    const sessionId = randomUUID();
    const { child, out } = start(s, ['--session-id', sessionId]);
    const replay = (frames: Frame[], uuid: string) => {
      const own = directiveFrames(frames, uuid);
      return { tally: tally(own), images: own.filter((f) => f.type === 'user' && Array.isArray(f.message.content) && Array.isArray(f.message.content[0].content)).length };
    };
    const quiet = prompt('load:realistic:2:noappend');
    send(child, quiet);
    await out.next(isEnd);
    const file = countsFile(s, sessionId, child.pid!);
    await expect.poll(() => readCounts(file).directives.at(-1)?.endedAt ?? null, { timeout: 5_000 }).not.toBeNull(); // written just after the result
    const first = readCounts(file);
    expect(first.directives).toMatchObject([{ profile: 'realistic', seconds: 2, playedSeconds: 2, append: false }]);
    expect(first).toMatchObject({ transcriptBytes: 0, transcriptAppended: 0, toolWrites: 3, images: 2 });
    expect(existsSync(transcriptOf(s, sessionId))).toBe(false);
    expect(existsSync(join(s.cwd, toolFileOf(sessionId)))).toBe(true); // the tool file is the workload's, written either way

    const loud = prompt('load:realistic:2');
    send(child, loud);
    await out.next((f) => isEnd(f) && f.command_uuid === loud.uuid);
    // the second directive's own close: the first's would pass a poll of the last directive before the second is written
    await expect.poll(() => readCounts(file).directives.filter((d) => d.endedAt !== null).length, { timeout: 5_000 }).toBe(2);
    const second = readCounts(file);
    expect(second).toMatchObject({ toolWrites: 6, images: 4 }); // the same again: the image ordinal is the directive's own
    expect(second.transcriptAppended).toBeGreaterThan(0);
    const a = replay(out.frames, quiet.uuid);
    const b = replay(out.frames, loud.uuid);
    expect(a).toEqual(b);
    expect(a.tally).toEqual(expectedFrames(s.profiles, 'realistic', 2));
    child.stdin!.end();
    expect(await exited(child)).toBe(0);
  });

  it('refuses to start in load mode with no CLAUDE_CONFIG_DIR, rather than write into a real one', async () => {
    const s = scratch();
    const child = spawn(s.bin, ['--input-format', 'stream-json'], { cwd: s.cwd, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: s.root }, stdio: ['pipe', 'pipe', 'pipe'] });
    children.push(child);
    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr += String(chunk)));
    expect(await exited(child)).toBe(64);
    expect(stderr).toMatch(/CLAUDE_CONFIG_DIR/);
  });

  it("reaches ready under the host's Session with the surface attached, answers its asks and renders, plays a directive the host reads cleanly, and ends on end_session", { timeout: 40_000 }, async () => {
    const s = scratch();
    const spec = LaunchSpecSchema.parse({
      appSessionId: 'load-stub', cwd: s.cwd, additionalDirectories: [], model: null, effort: null, permissionMode: 'default', gateway: 'direct', subagentModel: null,
      resume: null, sessionId: randomUUID(), trust: null, mcpConfig: null, extraSettings: null, maxBudgetUsd: null, inheritGrantsFrom: null, replay: null,
    });
    const plan = buildLaunch(spec, envOf(s), { relayUrl: RELAY_URL, bin: s.bin, engineVersion: FIXTURE_ENGINE_VERSION, spawnerPid: process.pid });
    const journal = new MemoryJournal();
    const logs: string[] = [];
    const session = new EngineSession({ spec, plan, spawn: (p) => spawnEngine(p, { maxLineChars: MAX_LINE_CHARS }), journal, log: (m) => logs.push(m), sessionStartHookMs: () => Promise.resolve(SESSION_START_HOOK_MS) });
    const events: SessionEvent[] = [];
    session.on('events', (batch: SessionEvent[]) => events.push(...batch));
    const outbound = () => journal.rows.filter((r) => r.direction === 'out' && (r.frame as Frame).type === 'control_request').map((r) => (r.frame as Frame).request.subtype as string);
    const asks = () => journal.rows.filter((r) => r.direction === 'in' && (r.frame as Frame).type === 'control_request' && (r.frame as Frame).request.subtype === 'ui_prompt_read').map((r) => (r.frame as Frame).request_id as string);
    try {
      await session.start();
      expect(session.lifecycle).toBe('ready');
      expect(session.surface.attached).toBe(true);
      // the renderer's answers to two asks, as `session.ui.answer` gives them
      const answered = new Set<string>();
      await expect.poll(() => asks().length, { timeout: 5_000 }).toBeGreaterThanOrEqual(2);
      for (const id of asks().slice(0, 2)) {
        expect(await session.answerSurface(id as never, { ask: 'prompt_read', text: '', cursor: 0 })).toBe('delivered');
        answered.add(id);
      }
      const render = await uiRender(session.control!, { ...session.surface.address, component: 'UserMessage', instance_id: 'row-1', props: { text: 'load:realistic:2', isExpanded: true } });
      expect(render).toMatchObject({ hooked: false, rewritten: false });

      await session.send('load:realistic:2');
      await expect.poll(() => events.filter((e) => e.kind === 'turn.ended').length, { timeout: 15_000 }).toBe(1);
      expect(events.filter((e) => e.kind === 'frame.unknown' || e.kind === 'error.raised' || e.kind === 'notice.posted')).toEqual([]);
      expect(journal.rows.filter((r) => r.direction === 'meta').map((r) => (r.frame as { event: string }).event)).not.toContain('parse_error');
      const completed = events.filter((e): e is Extract<SessionEvent, { kind: 'assistant.block.complete' }> => e.kind === 'assistant.block.complete');
      expect(new Set(completed.map((e) => e.block.type))).toEqual(new Set(['thinking', 'text', 'tool_use']));
      expect(events.find((e) => e.kind === 'turn.ended')).toMatchObject({ result: 'success', isError: false });

      // the turn's end starts reads the session does not wait for (its context sample); a stop before their answers logs
      // them as failed, which the check on `logs` below would take for the stub's fault
      const unanswered = () => {
        const answers = new Set(journal.rows.filter((r) => r.direction === 'in' && (r.frame as Frame).type === 'control_response').map((r) => (r.frame as Frame).response.request_id as string));
        return journal.rows.filter((r) => r.direction === 'out' && (r.frame as Frame).type === 'control_request' && !answers.has((r.frame as Frame).request_id as string)).map((r) => (r.frame as Frame).request.subtype as string);
      };
      await expect.poll(() => (outbound().includes('get_context_usage') ? unanswered() : ['get_context_usage']), { timeout: 5_000 }).toEqual([]);

      const stopped = await session.stop('stop');
      expect(stopped).toMatchObject({ exited: true });
      expect(session.status().exit).toMatchObject({ code: 0 });
      expect(new Set(outbound())).toEqual(new Set(['initialize', 'ui_attach', 'ui_panes', 'ui_render', 'set_max_thinking_tokens', 'get_status', 'get_context_usage', 'mcp_status', 'ui_detach', 'end_session']));
      expect(logs.filter((line) => /failed|not handled|did not attach|unknown request/.test(line))).toEqual([]);
      const files = readdirSync(s.counts);
      expect(files).toHaveLength(1);
      const counts = readCounts(join(s.counts, files[0]!));
      expect(counts.prompts.answered).toBeGreaterThanOrEqual(answered.size);
      expect(counts.frames).toEqual(expectedFrames(s.profiles, 'realistic', 2));
    } finally {
      if (session.lifecycle !== 'exited') await session.stop('stop');
    }
  });

  // the scene's two resumed sessions: a long transcript the index found, started with no message, then streamed into
  it("resumes a discovered transcript under the host's Session with no message, in the index's `auto` with the product's fallback, stays ready, and plays a directive on it", { timeout: 40_000 }, async () => {
    const s = scratch();
    const sessionId = randomUUID();
    mkdirSync(join(transcriptOf(s, sessionId), '..'), { recursive: true });
    writeLoadTranscript(transcriptOf(s, sessionId), { bytes: 2 * 1_048_576, sessionId, cwd: s.cwd });
    const spec = LaunchSpecSchema.parse({
      // a discovered record's mode is the index's default, `auto`, with the product's fallback (src/shared/settings/defaults.ts)
      appSessionId: 'load-stub-resumed', cwd: s.cwd, additionalDirectories: [], model: null, effort: null, permissionMode: 'auto', permissionFallback: 'acceptEdits', gateway: 'direct', subagentModel: null,
      resume: { sessionId, fork: false }, sessionId: null, trust: null, mcpConfig: null, extraSettings: null, maxBudgetUsd: null, inheritGrantsFrom: null, replay: null,
    });
    const plan = buildLaunch(spec, envOf(s), { relayUrl: RELAY_URL, bin: s.bin, engineVersion: FIXTURE_ENGINE_VERSION, spawnerPid: process.pid });
    const journal = new MemoryJournal();
    const logs: string[] = [];
    const session = new EngineSession({ spec, plan, spawn: (p) => spawnEngine(p, { maxLineChars: MAX_LINE_CHARS }), journal, log: (m) => logs.push(m), sessionStartHookMs: () => Promise.resolve(SESSION_START_HOOK_MS) });
    const events: SessionEvent[] = [];
    session.on('events', (batch: SessionEvent[]) => events.push(...batch));
    try {
      await session.start();
      expect(session.lifecycle).toBe('ready');
      await new Promise((resolve) => setTimeout(resolve, 1_500)); // past the prompt period: still live
      expect(session.status()).toMatchObject({ process: 'ready', turn: null, permissionMode: { requested: 'auto', effective: 'acceptEdits' } });
      expect(journal.rows.some((r) => r.direction === 'out' && (r.frame as Frame).type === 'control_request' && (r.frame as Frame).request.subtype === 'set_permission_mode')).toBe(true);
      await session.send('load:realistic:1');
      await expect.poll(() => events.filter((e) => e.kind === 'turn.ended').length, { timeout: 15_000 }).toBe(1);
      expect(events.find((e) => e.kind === 'turn.ended')).toMatchObject({ result: 'success', isError: false });
      expect(session.status()).toMatchObject({ process: 'ready', turn: null });
      expect(logs.filter((line) => /failed|not handled|did not attach|unknown request/.test(line))).toEqual([]);
    } finally {
      if (session.lifecycle !== 'exited') await session.stop('stop');
    }
  });
});
