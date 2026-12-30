import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { createHostRuntime, type HostPort } from '@shared/host/runtime';
import { FIXTURE_DIR, TRANSCRIPT_FIXTURE_DIR } from '../../../test/support/fixtures';
import { StoreFixture } from '../../../test/support/store-fixture';
import { registerFs } from './register';
import type { FsService } from './service';

const S1 = '11111111-1111-4111-8111-111111111111' as SessionId;

function fakePort() {
  const listeners: ((event: { data: unknown }) => void)[] = [];
  const posted: { t: string; [k: string]: unknown }[] = [];
  const port: HostPort = {
    on: (_event, listener) => void listeners.push(listener),
    postMessage: (message) => void posted.push(message as { t: string }),
    start: vi.fn(),
  };
  return { port, posted, deliver: (data: unknown) => listeners.forEach((l) => l({ data })) };
}

describe('the engine host serves fs.* through the host protocol', () => {
  let fixture: StoreFixture;
  let service: FsService | null;
  beforeEach(async () => {
    fixture = await StoreFixture.create();
    service = null;
  });
  afterEach(async () => {
    service?.stop();
    await fixture.dispose();
  });

  it('reads a conversation and its own agent by id without binding or announcing a follow; a legacy id never crosses a clear', async () => {
    const other = '22222222-2222-4222-8222-222222222222' as SessionId;
    const prompt = (uuid: string) => JSON.stringify({ type: 'user', uuid, parentUuid: null, cwd: '/work/a', message: { role: 'user', content: uuid } });
    await fixture.addTranscript('/work/a', S1, [prompt('one')]);
    await fixture.addTranscript('/work/a', other, [prompt('two')]);
    await fixture.addSidecar(S1, 'subagents/agent-side.jsonl', prompt('child') + '\n');
    const fake = fakePort();
    createHostRuntime((on, emit) => {
      service = registerFs(on, emit, { CLAUDE_CONFIG_DIR: fixture.configHome });
    }).serve(fake.port);
    let request = 0;
    const read = async (of: object, message: string, agent?: string): Promise<unknown> => {
      for (;;) {
        const id = String(++request);
        fake.deliver({ t: 'req', id, name: 'history.window', input: { of, from: { around: { message } }, maxBytes: 8192, agent } });
        await expect.poll(() => fake.posted.find(m => m.t === 'res' && m.id === id), { interval: 5 }).toBeDefined();
        const response = fake.posted.find(m => m.t === 'res' && m.id === id)!;
        expect(response).toMatchObject({ ok: true });
        if ((response.value as { is: string }).is !== 'reading') return response.value;
      }
    };
    expect(await read({ conversation: S1 }, 'one')).toMatchObject({ is: 'window', conversation: S1, session: { is: 'there', appSessionId: null } });
    expect(await read({ conversation: S1 }, 'child', 'side')).toMatchObject({ is: 'window', events: expect.arrayContaining([expect.objectContaining({ content: 'child', agentId: 'side' })]) });
    expect(await read({ conversation: other }, 'child', 'side')).toEqual({ is: 'gone', why: 'absent' });
    fake.deliver({ t: 'req', id: 'search', name: 'history.find', input: { of: { conversation: S1 }, from: { end: true }, words: 'child', direction: 'earlier', agent: 'side' } });
    await expect.poll(() => fake.posted.find(m => m.t === 'res' && m.id === 'search'), { interval: 5 }).toMatchObject({
      ok: true, value: { is: 'searched', match: { message: 'child' } },
    });
    expect(service!.state()).toMatchObject({ bound: 0, followed: [] });
    expect(service!.pinnedBytes()).toBe(0);
    const appSessionId = 'app' as AppSessionId;
    await service!.bind([{ appSessionId, sessionId: S1 }]);
    expect(await read({ appSessionId }, 'one')).toMatchObject({ is: 'window', conversation: S1 });
    await service!.bind([{ appSessionId, sessionId: other }]);
    expect(await read({ appSessionId }, 'one')).toEqual({ is: 'gone', why: 'not-here' });
    expect(await read({ conversation: S1 }, 'one')).toMatchObject({ is: 'window', conversation: S1 });
    await service!.bind([{ appSessionId, sessionId: other, earlier: [S1] }]);
    expect(await read({ conversation: S1 }, 'two')).toMatchObject({ is: 'window', conversation: other });
    expect(await read({ conversation: S1, exact: true }, 'two')).toEqual({ is: 'gone', why: 'absent' });
    expect(await read({ conversation: S1, exact: true }, 'one')).toMatchObject({ is: 'window', conversation: S1 });
    expect(fake.posted.filter(m => m.name === 'session.eventBatch' || m.name === 'fs.followState')).toEqual([]);
  });

  it('tells missing history the index had located from an id in an unread folder, even on a new host', async () => {
    const appSessionId = 'missing' as AppSessionId;
    const other = '22222222-2222-4222-8222-222222222222' as SessionId;
    createHostRuntime((on, emit) => {
      service = registerFs(on, emit, { CLAUDE_CONFIG_DIR: fixture.configHome });
    }).serve(fakePort().port);
    await service!.scan([{ sessionId: S1, appSessionId, size: 128, mtimeMs: 1 }]);
    const read = (conversation: SessionId) => service!.historyWindow({ of: { conversation }, from: { end: true }, maxBytes: 8192 });
    expect(await read(S1)).toEqual({ is: 'gone', why: 'cleaned' });
    expect(await read(other)).toEqual({ is: 'unread' });
  });

  it('answers fs.state, fs.scan and fs.bind, and posts validated fs.* events, reading the config home from the environment', async () => {
    await fixture.addTranscript('/work/a', S1, [{ type: 'user', uuid: 'u1', parentUuid: null, cwd: '/work/a', message: { role: 'user', content: 'hi' } }]);
    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive' });
    const fake = fakePort();
    createHostRuntime((on, emit) => {
      service = registerFs(on, emit, { CLAUDE_CONFIG_DIR: fixture.configHome });
    }).serve(fake.port);
    fake.deliver({ t: 'ready' }); // main has pulled what it needs (E10): events flow from here

    const response = async (id: string) => {
      await expect.poll(() => fake.posted.some((m) => m.t === 'res' && m.id === id)).toBe(true);
      return fake.posted.find((m) => m.t === 'res' && m.id === id)!;
    };

    fake.deliver({ t: 'req', id: '1', name: 'fs.bind', input: { bindings: [{ sessionId: S1, appSessionId: 'app-1' }] } });
    expect(await response('1')).toEqual({ t: 'res', id: '1', ok: true, value: undefined });

    fake.deliver({ t: 'req', id: '2', name: 'fs.scan', input: {} });
    expect(await response('2')).toMatchObject({ ok: true, value: { projects: 1, sessions: 1, changed: 1 } });
    expect(fake.posted).toContainEqual({ t: 'evt', name: 'fs.sessionChanged', payload: expect.objectContaining({ appSessionId: 'app-1', summary: expect.objectContaining({ sessionId: S1, directory: '/work/a' }) }) });

    await expect.poll(() => fake.posted.some((m) => m.t === 'evt' && m.name === 'fs.holderChanged')).toBe(true);
    fake.deliver({ t: 'req', id: '3', name: 'fs.state', input: undefined });
    expect(await response('3')).toMatchObject({
      ok: true,
      value: { configHome: fixture.configHome, watching: true, sessions: 1, bound: 1, holders: [{ sessionId: S1, appSessionId: 'app-1', holder: { kind: 'terminal', pid: process.pid } }] },
    });

    fake.deliver({ t: 'req', id: '4', name: 'fs.holders', input: { sessionIds: [S1], directories: null } });
    expect(await response('4')).toMatchObject({
      ok: true,
      value: { refreshedAt: expect.any(String), holders: [{ sessionId: S1, appSessionId: 'app-1', holder: { kind: 'terminal', pid: process.pid }, cwd: null }] },
    });

    // Following: the snapshot seam C3's session.events delegates to (src/engine-host/ipc.ts, C4's block), and the events
    // go out validated.
    expect(await service!.eventsSnapshot('app-1' as AppSessionId, null)).toMatchObject({ complete: true, events: [expect.objectContaining({ kind: 'session.started' }), expect.objectContaining({ kind: 'turn.started' }), expect.objectContaining({ kind: 'user.message' })] });
    // The filesystem service registers no session.events of its own any more: C3's handler is the one.
    fake.deliver({ t: 'req', id: '5', name: 'session.events', input: { appSessionId: 'app-1', afterSeq: null, limit: null } });
    expect(await response('5')).toMatchObject({ ok: false });
    expect(fake.posted).toContainEqual({ t: 'evt', name: 'session.eventBatch', payload: expect.objectContaining({ appSessionId: 'app-1' }) });
    expect(fake.posted).toContainEqual({ t: 'evt', name: 'fs.followState', payload: expect.objectContaining({ appSessionId: 'app-1', agentId: null, state: 'following', chainLength: 1 }) });

    const requests: [string, string, unknown][] = [
      ['6', 'fs.subagents', { appSessionId: 'app-1' }],
      ['7', 'fs.workflows', { appSessionId: 'app-1' }],
      ['8', 'fs.tasks', { listId: S1 }],
      ['9', 'fs.readSpill', { path: '/etc/hosts' }],
      ['10', 'fs.agentEvents', { appSessionId: 'app-1', agentId: 'nobody' }],
      ['11', 'fs.unfollow', { appSessionId: 'app-unknown', agentId: null }],
      ['12', 'fs.unfollow', { appSessionId: 'app-1', agentId: null }],
      ['13', 'fs.unbind', { appSessionId: 'app-1' }],
      ['14', 'fs.unbind', { appSessionId: 'app-unknown' }],
    ];
    for (const [id, name, input] of requests) fake.deliver({ t: 'req', id, name, input });
    expect(await response('6')).toEqual({ t: 'res', id: '6', ok: true, value: { agents: [] } });
    expect(await response('7')).toEqual({ t: 'res', id: '7', ok: true, value: { runs: [] } });
    expect(await response('8')).toEqual({ t: 'res', id: '8', ok: true, value: { tasks: [] } });
    expect(await response('9')).toMatchObject({ ok: false, error: { code: 'internal', message: 'path outside the engine store' } });
    expect(await response('10')).toMatchObject({ ok: false, error: { code: 'internal', message: 'unknown agent: nobody' } });
    expect(await response('11')).toMatchObject({ ok: false, error: { code: 'internal', message: 'unknown app session: app-unknown' } });
    expect(await response('12')).toEqual({ t: 'res', id: '12', ok: true, value: undefined });
    expect(await response('13')).toEqual({ t: 'res', id: '13', ok: true, value: undefined });
    expect(await response('14')).toEqual({ t: 'res', id: '14', ok: true, value: undefined });
    fake.deliver({ t: 'req', id: '15', name: 'fs.subagents', input: { appSessionId: 'app-1' } });
    expect(await response('15')).toMatchObject({ ok: false, error: { code: 'internal', message: 'unknown app session: app-1' } });
  });

  // C4 (M5): replay runs in the same host, bound in the same table, served by the same snapshot seam.
  it('launches, serves and stops a replay through the host protocol; a failed launch posts only its error', async () => {
    const fake = fakePort();
    createHostRuntime((on, emit) => {
      service = registerFs(on, emit, { CLAUDE_CONFIG_DIR: fixture.configHome });
    }).serve(fake.port);
    fake.deliver({ t: 'ready' }); // main has pulled what it needs (E10): events flow from here
    const response = async (id: string) => {
      await expect.poll(() => fake.posted.some((m) => m.t === 'res' && m.id === id)).toBe(true);
      return fake.posted.find((m) => m.t === 'res' && m.id === id)!;
    };
    const about = (appSessionId: string) => fake.posted.filter((m) => m.t === 'evt' && (m.payload as { appSessionId?: string }).appSessionId === appSessionId);
    const APP = 'app-replay';
    const RP = 'rp_11111111-1111-4111-8111-111111111111';
    const source = { kind: 'transcript', path: join(TRANSCRIPT_FIXTURE_DIR, 'subagent-parent.jsonl') };

    fake.deliver({ t: 'req', id: 'r1', name: 'session.replay.launch', input: { appSessionId: APP, sessionId: RP, source, speed: 'instant' } });
    expect(await response('r1')).toMatchObject({ ok: true, value: { totalRows: expect.any(Number), spanMs: expect.any(Number) } });
    const answeredAt = fake.posted.findIndex((m) => m.t === 'res' && m.id === 'r1');
    await expect.poll(() => about(APP).some((m) => m.name === 'session.replay.progress' && (m.payload as { state: string }).state === 'done')).toBe(true);
    expect(fake.posted.findIndex((m) => m.t === 'evt' && m.name === 'session.replay.progress')).toBeGreaterThan(answeredAt);

    const snapshot = await service!.eventsSnapshot(APP as AppSessionId, null);
    const batched = about(APP).filter((m) => m.name === 'session.eventBatch').flatMap((m) => (m.payload as { events: unknown[] }).events);
    expect(snapshot.complete).toBe(true);
    expect(snapshot.events).toEqual(batched);
    expect(new Set(snapshot.events.map((e) => e.sessionId))).toEqual(new Set([RP]));

    fake.deliver({ t: 'req', id: 'r3', name: 'session.replay.control', input: { appSessionId: APP, action: 'stop' } });
    expect(await response('r3')).toEqual({ t: 'res', id: 'r3', ok: true, value: undefined });
    expect(about(APP).at(-1)).toMatchObject({ name: 'session.replay.progress', payload: { state: 'stopped' } });
    let attempt = 0;
    await expect.poll(async () => {
      const id = `r4-${++attempt}`;
      fake.deliver({ t: 'req', id, name: 'fs.unfollow', input: { appSessionId: APP, agentId: null } });
      return (await response(id)).ok;
    }).toBe(false); // unbound once stopped

    // A journal plays through C3's Normalizer, as registered: the run's own normalised events, not a frame per row.
    const JOURNAL_APP = 'app-replay-journal';
    fake.deliver({ t: 'req', id: 'r6', name: 'session.replay.launch', input: { appSessionId: JOURNAL_APP, sessionId: RP, source: { kind: 'journal', path: join(FIXTURE_DIR, 'subagent.jsonl') }, speed: 'instant' } });
    expect(await response('r6')).toMatchObject({ ok: true });
    await expect.poll(() => about(JOURNAL_APP).some((m) => m.name === 'session.replay.progress' && (m.payload as { state: string }).state === 'done')).toBe(true);
    const played = about(JOURNAL_APP).filter((m) => m.name === 'session.eventBatch').flatMap((m) => (m.payload as { events: { kind: string; id: string }[] }).events);
    expect(played.filter((e) => e.kind === 'assistant.block.complete').length).toBeGreaterThan(0);
    expect(played.filter((e) => e.kind === 'frame.unknown' && e.id.startsWith('row:'))).toEqual([]);

    const missing = join(TRANSCRIPT_FIXTURE_DIR, 'missing.jsonl');
    fake.deliver({ t: 'req', id: 'r5', name: 'session.replay.launch', input: { appSessionId: 'app-failed', sessionId: RP, source: { kind: 'journal', path: missing }, speed: 1 } });
    expect(await response('r5')).toMatchObject({ ok: false, error: { code: 'internal', message: `replay source not found: ${missing}` } });
    expect(about('app-failed')).toEqual([]);
  });
});
