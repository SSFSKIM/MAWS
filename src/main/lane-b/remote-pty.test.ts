// P5 O7 M3's remote terminal over a link in memory (test/lane-b/fake-link.ts): the stream's reopen rules the end-to-end
// suite (test/lane-b/remote.test.ts) can't time — the backoff of an attach whose stream keeps closing `behind` with
// nothing said, and the geometry sent again on each stream.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeviceMessage } from 'org-protocol';
import { StreamTable } from '../machines/remote/streams';
import type { CommandName } from '@shared/ipc/schema';
import { FakeLink, type FakeStream } from '../../../test/lane-b/fake-link';
import { createRemotePty, REMOTE_PTY_TIMING } from './remote-pty';

const INFO = { ptyId: 'pty-1', appSessionId: 'app-1', label: 'zsh', pid: 7, cwd: '/w', shell: '/bin/zsh', cols: 80, rows: 24, spawnedAt: '2026-11-01T00:00:00.000Z', alive: true, paused: false, exit: null, offset: 0 };
const RETRY: readonly [number, number] = [50, 400];

function lab() {
  const link = new FakeLink();
  link.peers = ['rl2.executor.machine', 'rl2.streams'];
  link.onAct = (act) => act.settle({ state: 'done', result: act.request.action === 'pty.spawn' ? { ptyId: 'pty-1', pid: 7 } : { info: INFO, ringStart: 0, nextOffset: 0 } });
  const emitted: Array<{ name: string; payload: unknown }> = [];
  const logs: string[] = [];
  const pty = createRemotePty({
    remote: () => link,
    emit: (_machine, name, payload) => void emitted.push({ name, payload }),
    bounded: (handle) => handle.outcome,
    pendingMs: 60_000,
    timing: { ...REMOTE_PTY_TIMING, streamRetryMs: RETRY },
    now: Date.now,
    log: (line) => void logs.push(line),
  });
  const cmd = (name: CommandName, fields: Record<string, unknown>) => pty.dispatch(link, name, fields);
  const last = (): FakeStream => link.streams.at(-1)!;
  return { link, pty, emitted, logs, cmd, last };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('remote terminal streams (P5 O7 M3)', () => {
  it('an attach whose stream keeps closing behind with nothing said opens again on the doubling backoff', async () => {
    const l = lab();
    const answer = l.cmd('pty.attach', { ptyId: 'pty-1' });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.streams).toHaveLength(1);
    // Each open answers its ring (empty past the attach's start) and closes behind at once: no progress.
    const gaps: number[] = [];
    for (let round = 0; round < 4; round++) {
      const opened = l.link.streams.length;
      l.last().sink.opened({ pty: { info: INFO, ringStart: 0, nextOffset: 5 }, credit: 1 << 20 });
      l.last().sink.closed('behind');
      expect(l.link.streams, `round ${round}: no reopen before the backoff`).toHaveLength(opened);
      let waited = 0;
      while (l.link.streams.length === opened) {
        await vi.advanceTimersByTimeAsync(10);
        waited += 10;
      }
      gaps.push(waited);
    }
    expect(gaps).toEqual([50, 100, 200, 400]);
    // The ring's bytes, at last: the attach answers with them.
    l.last().sink.opened({ pty: { info: INFO, ringStart: 0, nextOffset: 5 }, credit: 1 << 20 });
    l.last().sink.data(0, new TextEncoder().encode('hello'));
    expect(await answer).toMatchObject({ ok: true, value: { replayFrom: 0, nextOffset: 5 } });
  });

  it('opens a stream refused for now again at once on the next channel, however far its backoff had gone', async () => {
    const l = lab();
    await l.cmd('pty.spawn', { appSessionId: 'app-1', cols: 80, rows: 24 });
    for (const wait of RETRY) {
      l.last().sink.closed('unavailable');
      await vi.advanceTimersByTimeAsync(wait);
    }
    const streams = l.link.streams.length;
    l.last().sink.closed('unavailable');
    l.link.relink();
    expect(l.link.streams).toHaveLength(streams + 1);
  });

  it('sends the latest geometry again on every stream, so a resize lost with its channel is not lost', async () => {
    const l = lab();
    await l.cmd('pty.spawn', { appSessionId: 'app-1', cols: 80, rows: 24 });
    l.last().sink.opened({ pty: { info: INFO, ringStart: 0, nextOffset: 0 }, credit: 1 << 20 });
    expect(await l.cmd('pty.resize', { ptyId: 'pty-1', cols: 100, rows: 30 })).toEqual({ ok: true, value: undefined });
    expect(l.last().controls).toEqual([{ resize: { cols: 100, rows: 30 } }]);
    // The channel drops before the endpoint took the control: the next stream carries the size again.
    l.last().sink.closed('carrier');
    expect(l.link.streams).toHaveLength(2);
    l.last().sink.opened({ pty: { info: INFO, ringStart: 0, nextOffset: 0 }, credit: 1 << 20 });
    expect(l.last().controls).toEqual([{ resize: { cols: 100, rows: 30 } }]);
    // One asked while no stream is open goes on the next, as the latest only.
    l.last().sink.closed('carrier');
    await l.cmd('pty.resize', { ptyId: 'pty-1', cols: 90, rows: 20 });
    await l.cmd('pty.resize', { ptyId: 'pty-1', cols: 120, rows: 40 });
    expect(l.last().controls).toEqual([]);
    l.last().sink.opened({ pty: { info: INFO, ringStart: 0, nextOffset: 0 }, credit: 1 << 20 });
    expect(l.last().controls).toEqual([{ resize: { cols: 120, rows: 40 } }]);
  });

  it.each(['lost', 'slept'])('does not count a paste still waiting its turn on the paced channel (%s)', async (cut) => {
    const l = lab();
    const wire: DeviceMessage[] = [];
    let start: (() => boolean) | undefined;
    const table = new StreamTable({
      current: () => true, peerCapabilities: () => l.link.peers, log: () => {},
      send: (m, as) => {
        if (m.t === 'streamData') start = as?.start;
        wire.push(m);
        return true;
      },
    });
    l.link.openStream = (request, sink) => table.open(request, sink, null);
    await l.cmd('pty.spawn', { appSessionId: 'app-1', cols: 80, rows: 24 });
    const last = () => wire.filter((m) => m.t === 'streamOpen').at(-1)!;
    table.receive({ t: 'streamOpened', id: last().id, credit: 1 << 20, pty: { info: INFO, ringStart: 0, nextOffset: 0 } });
    await l.cmd('pty.write', { ptyId: INFO.ptyId, data: 'x'.repeat(64 * 1024) });
    if (cut === 'lost') table.onLost();
    else vi.setSystemTime(Date.now() + 60_000);
    expect.soft(start?.() ?? true).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(last().pty).toMatchObject({ inputFrom: 0, inputSent: 0 });
    if (cut === 'slept') expect(l.emitted).toContainEqual({ name: 'pty.keys', payload: { ptyId: INFO.ptyId, taken: false, letGo: true } });
  });

  it.each([0, 2])('counts bytes that left on credit, never the queue; a forgotten epoch cannot write Enter alone (%i bytes refunded)', async (refund) => {
    const l = lab();
    const wire: DeviceMessage[] = [];
    const table = new StreamTable({ current: () => true, peerCapabilities: () => l.link.peers, send: (m, as) => as?.start?.() !== false && (wire.push(m), true), log: () => {} });
    l.link.openStream = (request, sink) => table.open(request, sink, null);
    const write = (data: string) => l.cmd('pty.write', { ptyId: INFO.ptyId, data });
    const last = () => wire.filter((m) => m.t === 'streamOpen').at(-1)!;
    const opened = (credit: number) => table.receive({ t: 'streamOpened', id: last().id, credit, pty: { info: INFO, ringStart: 0, nextOffset: 0 } });
    await l.cmd('pty.spawn', { appSessionId: 'app-1', cols: 80, rows: 24 });
    opened(6);
    await write('deploy');
    await write(' --dry-run');
    if (refund) table.receive({ t: 'streamCredit', id: last().id, bytes: refund });
    table.onLost();
    await write('\r');
    expect.soft(last().pty).toMatchObject({ inputFrom: refund, inputSent: 6 + refund });
    const before = wire.length;
    opened(128); // no proof the machine remembers which bytes it wrote
    expect(wire.slice(before).filter((m) => m.t === 'streamData')).toEqual([]);
    expect(l.emitted).toContainEqual({ name: 'pty.keys', payload: { ptyId: INFO.ptyId, taken: false, letGo: true } });
    expect(last().pty).toMatchObject({ inputFrom: 6 + refund, inputSent: 6 + refund });
    opened(128);
    await write('x');
    expect(wire.at(-1)).toMatchObject({ t: 'streamData', offset: 6 + refund, data: Buffer.from('x').toString('base64url') });
  });

  it('names on each stream the end of the input already sent (`inputSent`), beside its first unrefunded offset', async () => {
    const l = lab();
    await l.cmd('pty.spawn', { appSessionId: 'app-1', cols: 80, rows: 24 });
    expect(l.last().request.pty).toMatchObject({ inputFrom: 0, inputSent: 0 });
    l.last().sink.opened({ pty: { info: INFO, ringStart: 0, nextOffset: 0 }, credit: 1 << 20 });
    await l.cmd('pty.write', { ptyId: 'pty-1', data: 'ls\r' });
    l.last().sink.credit(3); // taken
    await l.cmd('pty.write', { ptyId: 'pty-1', data: 'echo hi\r' }); // sent, its refund lost with the channel
    l.last().sink.closed('carrier');
    expect(l.last().request.pty).toMatchObject({ inputFrom: 3, inputSent: 11 });
    // Input while no stream is open is held, never sent: it doesn't count as sent until a stream takes it.
    await l.cmd('pty.write', { ptyId: 'pty-1', data: 'pwd\r' });
    l.last().sink.closed('carrier');
    expect(l.last().request.pty).toMatchObject({ inputFrom: 3, inputSent: 11 });
    l.last().sink.opened({ pty: { info: INFO, ringStart: 0, nextOffset: 0, inputKnown: true }, credit: 1 << 20 });
    expect(Buffer.concat(l.last().sent).toString()).toBe('echo hi\rpwd\r');
    l.last().sink.closed('carrier');
    expect(l.last().request.pty).toMatchObject({ inputFrom: 3, inputSent: 15 });
  });

  it('gives back the offsets of input dropped unsent at a terminal’s end: bound again, its open is well formed and the next keystroke goes once', async () => {
    const l = lab();
    await l.cmd('pty.spawn', { appSessionId: 'app-1', cols: 80, rows: 24 });
    l.last().sink.opened({ pty: { info: INFO, ringStart: 0, nextOffset: 0 }, credit: 1 << 20 });
    await l.cmd('pty.write', { ptyId: 'pty-1', data: 'ab' });
    l.last().sink.credit(2);
    // The channel drops; typed while it is down, the input is held, never sent; the reopen is refused for good.
    l.last().sink.closed('carrier');
    await l.cmd('pty.write', { ptyId: 'pty-1', data: 'c' });
    l.last().sink.closed('removed');
    expect(l.emitted.filter((e) => e.name === 'pty.exit')).toHaveLength(1);
    // The grant comes back and the renderer attaches the shell again: the same epoch, from the end of what was sent.
    const answer = l.cmd('pty.attach', { ptyId: 'pty-1' });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.last().request.pty).toMatchObject({ inputFrom: 2, inputSent: 2 });
    l.last().sink.opened({ pty: { info: INFO, ringStart: 0, nextOffset: 0 }, credit: 1 << 20 });
    expect(await answer).toMatchObject({ ok: true });
    await l.cmd('pty.write', { ptyId: 'pty-1', data: 'd' });
    expect(l.last().sent.map((b) => Buffer.from(b).toString())).toEqual(['d']);
    l.last().sink.closed('carrier');
    expect(l.last().request.pty).toMatchObject({ inputFrom: 2, inputSent: 3 });
    expect(l.logs.filter((line) => line.includes('a bug'))).toEqual([]);
  });

  describe('input for a machine that doesn’t answer', () => {
    const OPEN = { pty: { info: INFO, ringStart: 0, nextOffset: 0, inputKnown: true as const }, credit: 1 << 20 };
    const typed = (l: ReturnType<typeof lab>, data: string) => l.cmd('pty.write', { ptyId: 'pty-1', data });
    const sent = (l: ReturnType<typeof lab>) => Buffer.concat(l.last().sent).toString();
    const refused = { ok: false, error: { code: 'host_unavailable', issues: { keys: 'not-taken' } } };
    const running = async () => {
      const l = lab();
      await l.cmd('pty.spawn', { appSessionId: 'app-1', cols: 80, rows: 24 });
      l.last().sink.opened(OPEN);
      return l;
    };

    it('counts the UTF-8 bytes and both paste markers together; a refusal sends nothing, even after a cut', async () => {
      const l = await running();
      const limit = REMOTE_PTY_TIMING.inputHeldMax;
      const atLimit = '\x1b[200~' + 'é'.repeat((limit - 12) / 2) + '\x1b[201~';
      const tooLarge = atLimit.replace('é', '界');
      expect(await typed(l, tooLarge)).toMatchObject({ ok: false, error: { issues: { keys: 'too-large' } } });
      expect(l.last().sent).toHaveLength(0);
      l.last().sink.closed('carrier');
      expect(l.last().request.pty).toMatchObject({ inputFrom: 0, inputSent: 0 });
      expect(await typed(l, 'k')).toMatchObject({ ok: true });
      expect(await typed(l, atLimit)).toMatchObject({ ok: false, error: { issues: { keys: 'full' } } });
      l.last().sink.opened(OPEN);
      expect(sent(l)).toBe('k');
      l.last().sink.credit(1);
      expect(await typed(l, atLimit)).toMatchObject({ ok: true });
      expect(sent(l) === 'k' + atLimit).toBe(true);
    });

    it('goes once and in order when the machine is back within 5 s', async () => {
      const l = await running();
      l.last().sink.closed('carrier');
      await typed(l, 'l');
      await vi.advanceTimersByTimeAsync(4_900);
      await typed(l, 's\r');
      l.last().sink.opened(OPEN);
      expect(sent(l)).toBe('ls\r');
      l.last().sink.credit(3);
      l.last().sink.closed('carrier');
      expect(l.last().request.pty).toMatchObject({ inputFrom: 3, inputSent: 3 });
    });

    const said = (l: ReturnType<typeof lab>) => l.emitted.filter((e) => e.name === 'pty.keys').map((e) => { const { taken, letGo } = e.payload as { taken: boolean; letGo: boolean }; return taken ? 'taken' : letGo ? 'let go' : 'not taken'; });

    it('is let go after 5 s, all of it, and none is taken until the machine is back', async () => {
      const l = await running();
      await typed(l, 'rm '); // sent; whether it arrived nobody knows
      l.last().sink.closed('carrier');
      await vi.advanceTimersByTimeAsync(4_000);
      expect(await typed(l, 'x\r')).toMatchObject({ ok: true });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(said(l)).toEqual(['let go']);
      expect(l.last().request.pty).toMatchObject({ inputFrom: 3, inputSent: 3 }); // a stream that names nothing of it
      expect(await typed(l, 'ls\r')).toMatchObject(refused);
      await l.cmd('pty.resize', { ptyId: 'pty-1', cols: 90, rows: 20 });
      l.last().sink.opened(OPEN);
      expect(sent(l)).toBe('');
      expect(l.last().controls).toEqual([{ resize: { cols: 90, rows: 20 } }]);
      expect(said(l)).toEqual(['let go', 'taken']);
      expect(await typed(l, 'w')).toMatchObject({ ok: true });
      expect(sent(l)).toBe('w');
    });

    it('is refused though nothing was typed, and waits again once the machine is back, until its stream is open', async () => {
      const l = await running();
      l.link.lose();
      l.last().sink.closed('carrier');
      await vi.advanceTimersByTimeAsync(60_000);
      expect(said(l)).toEqual(['not taken']);
      expect(await typed(l, 'x')).toMatchObject(refused);
      l.link.relink();
      expect(await typed(l, 'w')).toMatchObject({ ok: true });
      l.last().sink.opened(OPEN);
      expect(sent(l)).toBe('w');
      expect(said(l)).toEqual(['not taken', 'taken']);
    });

    it('is counted from the first key left unanswered where the cut is silent, and what the open stream had queued goes with it', async () => {
      const l = await running();
      await typed(l, 'a');
      await vi.advanceTimersByTimeAsync(3_000);
      l.last().sink.credit(1);
      const silent = l.last();
      await typed(l, 'rm x\r');
      await vi.advanceTimersByTimeAsync(5_000); // the link still counts as up
      expect(silent.closed).not.toBeNull();
      expect(l.last().request.pty).toMatchObject({ inputFrom: 6, inputSent: 6 });
      expect(await typed(l, 'y')).toMatchObject(refused);
      l.last().sink.closed('carrier');
      l.last().sink.opened(OPEN);
      expect(sent(l)).toBe('');
      expect(said(l)).toEqual(['let go', 'taken']);
    });

    it('is let go where the timer ran late: the Mac slept through the drop', async () => {
      for (const back of ['opened', 'relink'] as const) {
        const l = await running();
        if (back === 'relink') l.link.lose();
        l.last().sink.closed('carrier');
        await typed(l, 'rm x\r');
        vi.setSystemTime(Date.now() + 3_600_000);
        if (back === 'relink') l.link.relink();
        else l.last().sink.opened(OPEN);
        l.last().sink.opened(OPEN);
        expect(l.link.streams.flatMap((stream) => stream.sent), back).toEqual([]);
        expect(await typed(l, 'w')).toMatchObject({ ok: true });
        expect(sent(l)).toBe('w');
      }
    });

    it('is let go where its refund came late: what waited for it stays here', async () => {
      const l = await running();
      await typed(l, 'long paste\r');
      vi.setSystemTime(Date.now() + 3_600_000);
      const slept = l.last();
      slept.sink.going!();
      expect(slept.closed).not.toBeNull();
      slept.sink.credit(5);
      expect(l.last().request.pty).toMatchObject({ inputFrom: 11, inputSent: 11 });
      l.last().sink.opened(OPEN);
      expect(sent(l)).toBe('');
      expect(said(l)).toEqual(['let go', 'taken']);
    });

    it('a partial credit after sleep cannot give an old paste another five seconds to run', async () => {
      const l = await running();
      await typed(l, 'ab\r');
      vi.setSystemTime(Date.now() + 60_000);
      l.last().sink.credit(1);
      l.last().sink.closed('carrier');
      l.last().sink.opened(OPEN);
      expect(sent(l)).toBe('');
      expect(said(l)).toContain('let go');
    });

    it('goes on while the machine takes a long paste piece by piece', async () => {
      const l = await running();
      await typed(l, 'x'.repeat(100));
      for (let i = 0; i < 5; i++) {
        await vi.advanceTimersByTimeAsync(4_000);
        l.last().sink.credit(10);
      }
      expect(await typed(l, 'y')).toMatchObject({ ok: true });
      l.last().sink.closed('carrier');
      l.last().sink.opened(OPEN);
      expect(sent(l)).toBe(`${'x'.repeat(50)}y`);
    });

    it('waits while this app itself is behind with the output: Ctrl-C reaches a flood', async () => {
      const l = await running();
      l.last().sink.data(0, new Uint8Array(100));
      l.last().sink.closed('behind');
      expect(await typed(l, '\x03')).toMatchObject({ ok: true });
      await vi.advanceTimersByTimeAsync(9_000);
      expect(await typed(l, 'q')).toMatchObject({ ok: true });
      await l.cmd('pty.ack', { ptyId: 'pty-1', offset: 100 });
      l.last().sink.opened(OPEN);
      expect(sent(l)).toBe('\x03q');
      // so it is while each stream closes behind again before it said anything, on a channel that stands
      l.last().sink.credit(2);
      l.last().sink.closed('behind');
      await typed(l, '\x03');
      vi.setSystemTime(Date.now() + 30_000); // the wait before the next stream, as long as it gets
      expect(await typed(l, 'q')).toMatchObject({ ok: true });
      await vi.advanceTimersByTimeAsync(400);
      l.last().sink.opened(OPEN);
      expect(sent(l)).toBe('\x03q');
      expect(said(l)).toEqual([]);
      // but not for a machine that went meanwhile
      l.last().sink.credit(2);
      l.last().sink.data(100, new Uint8Array(100));
      l.last().sink.closed('behind');
      l.link.lose();
      await typed(l, 'rm x\r');
      await vi.advanceTimersByTimeAsync(5_000);
      expect(said(l)).toEqual(['let go']);
      expect(await typed(l, 'y')).toMatchObject(refused);
      l.link.relink();
      await l.cmd('pty.ack', { ptyId: 'pty-1', offset: 200 });
      l.last().sink.opened(OPEN);
      expect(sent(l)).toBe('');
      expect(said(l)).toEqual(['let go', 'taken']);
    });
  });

  it('ends a terminal as lost once its stream closes `exit` and the reopen that reads the status is refused `unknown` (its host crashed)', async () => {
    const l = lab();
    await l.cmd('pty.spawn', { appSessionId: 'app-1', cols: 80, rows: 24 });
    l.last().sink.opened({ pty: { info: INFO, ringStart: 0, nextOffset: 0 }, credit: 1 << 20 });
    l.last().sink.closed('exit');
    expect(l.link.streams).toHaveLength(2); // opened again at once, to read the exit's status
    l.last().sink.closed('unknown');
    expect(l.emitted.filter((e) => e.name === 'pty.exit')).toEqual([{ name: 'pty.exit', payload: { ptyId: 'pty-1', exitCode: null, signal: null } }]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(l.link.streams).toHaveLength(2); // no more opens
  });

  it('comes back after the machine’s service restarted: one fresh attach, and the stream opened under that attach’s act', async () => {
    const l = lab();
    await l.cmd('pty.spawn', { appSessionId: 'app-1', cols: 80, rows: 24 });
    l.last().sink.opened({ pty: { info: INFO, ringStart: 0, nextOffset: 0 }, credit: 1 << 20 });
    l.last().sink.closed('carrier');
    l.last().sink.closed('unknown'); // the restarted service knows no act from before
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.acts.map((act) => act.request.action)).toEqual(['pty.spawn', 'pty.attach']);
    expect(l.last().request.op).toBe(l.link.acts[1].opId);
    l.last().sink.opened({ pty: { info: INFO, ringStart: 0, nextOffset: 0 }, credit: 1 << 20 });
    l.last().sink.data(0, new TextEncoder().encode('back'));
    expect(l.emitted.map((e) => e.name)).toEqual(['pty.data']);
  });
});
