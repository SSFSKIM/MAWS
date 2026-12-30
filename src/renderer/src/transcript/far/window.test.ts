// RW10 P3: a far window paged through the store as the view pages it: every message once and in order, whatever the
// conversation, the machine or the link does between two asks.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentId, MessageUuid, SessionId } from '@shared/graph/ids';
import type { HistoryStretch } from '@shared/graph/history-place';
import { useTranscriptStore } from '../../stores/transcript';
import { builder } from '../model/test-events';
import { setHistoryHost } from './ask';
import { idsOf, messagesOf, TestHost } from './test-host';
import { FarWindow } from './window';

const C = 'conversation' as SessionId;
const talk = (from: number, to: number) => {
  const b = builder();
  for (let n = 1; n <= to; n++) {
    b.turn(`u${n}`);
    b.text(`m${n}`, 0, `answer ${n}`);
    b.end([`u${n}`]);
  }
  return b.events.slice((from - 1) * 4);
};
let host: TestHost;
let off: () => void;
const open: FarWindow[] = [];
async function farAt(message: string, agent?: string): Promise<FarWindow> {
  const from = agent === undefined ? { around: { message: message as MessageUuid } } : { end: true as const };
  const first = (await host.ask('here', { of: { conversation: C }, from, ...(agent && { agent: agent as AgentId }) })) as HistoryStretch;
  const window = new FarWindow('here', first, { ...(agent && { agent: agent as AgentId }) });
  open.push(window);
  window.readBy(() => ({ message: message as MessageUuid }));
  void useTranscriptStore.getState().attach(window.key, window, { agentId: window.agentId ?? null });
  await settled();
  return window;
}
const settled = () => vi.advanceTimersByTimeAsync(1);
const drawn = (window: FarWindow) => useTranscriptStore.getState().entries[window.key]!.rows.flatMap((row) => ('messageUuid' in row && row.messageUuid !== null ? [row.messageUuid] : []));
async function toBothEnds(window: FarWindow) {
  for (let guard = 0; guard < 40 && window.older.state.getState().more; guard++) { window.older.loadOlder(); await settled(); }
  for (let guard = 0; guard < 40 && !window.state.getState().end; guard++) { window.loadNewer(); await settled(); }
}
const all = () => messagesOf(host.conversations.get(C)!.events);
const lastAsk = () => host.asked.at(-1)!.ask.from;

beforeEach(() => {
  vi.useFakeTimers();
  host = new TestHost();
  off = setHistoryHost(host);
});
afterEach(() => {
  for (const window of open.splice(0)) { window.close(); useTranscriptStore.getState().drop(window.key); }
  off();
  vi.useRealTimers();
});

describe('a far window', () => {
  it('is a transcript of its own, at the place, and pages to both ends', async () => {
    host.keep(C, talk(1, 9));
    const window = await farAt('m5-u0');
    expect(window.key).toMatch(/^history:/);
    expect(drawn(window)).toEqual(['u4', 'm4-u0', 'u5', 'm5-u0']);
    await toBothEnds(window);
    expect(drawn(window)).toEqual(all());
    expect(idsOf(window.held.events)).toEqual(idsOf(host.conversations.get(C)!.events));
  });
  it('asks once at a side, however often it is told to', async () => {
    host.keep(C, talk(1, 9));
    const window = await farAt('m5-u0');
    const asked = host.asked.length;
    window.loadNewer(); window.loadNewer(); window.older.loadOlder(); window.older.loadOlder();
    expect(host.asked.length).toBe(asked + 2);
    await settled();
    expect(drawn(window)).toEqual(['u2', 'm2-u0', 'u3', 'm3-u0', 'u4', 'm4-u0', 'u5', 'm5-u0', 'u6', 'm6-u0', 'u7', 'm7-u0']);
  });
  it('goes on from the last thing written once there is more', async () => {
    host.keep(C, talk(1, 3));
    const window = await farAt('m3-u0');
    await toBothEnds(window);
    window.loadNewer();
    await settled();
    host.append(C, talk(4, 4));
    window.loadNewer();
    await settled();
    expect(drawn(window)).toEqual(all());
  });
  it('asks anew around the message being read once its branch or its edge is no more, and goes on', async () => {
    host.keep(C, talk(1, 9));
    const window = await farAt('m5-u0');
    const loading: boolean[] = [];
    window.older.state.subscribe((state) => loading.push(state.loadingOlder));
    host.rewind(C, 'u8');
    window.loadNewer();
    await settled();
    expect(lastAsk()).toEqual({ around: { message: 'm5-u0' } });
    expect(loading[0]).toBe(true); // the list keeps the reader's place over it, as over an older page
    expect(loading.at(-1)).toBe(false);
    await toBothEnds(window);
    expect(drawn(window)).toEqual(all());
    expect(drawn(window)).not.toContain('u8');
    host.restart();
    await toBothEnds(window);
    expect(drawn(window)).toEqual(all());
  });
  it('takes nothing of another branch, which it asks anew', async () => {
    host.keep(C, talk(1, 9));
    const window = await farAt('m5-u0');
    host.first.push({ ...((await host.ask('here', { of: { conversation: C }, from: { end: true } })) as HistoryStretch), branch: 'another' });
    window.loadNewer();
    await settled();
    expect(lastAsk()).toEqual({ around: { message: 'm5-u0' } });
    expect(drawn(window)).not.toContain('u9');
  });
  it('keeps what is drawn, and says so, where the message being read is gone', async () => {
    host.keep(C, talk(1, 9));
    const window = await farAt('m5-u0');
    const before = drawn(window);
    host.rewind(C, 'u5');
    window.loadNewer();
    await settled();
    expect(window.state.getState().lost).toBe('rewound');
    expect(drawn(window)).toEqual(before);
    const asked = host.asked.length;
    window.loadNewer();
    window.older.loadOlder();
    await settled();
    expect(host.asked.length).toBe(asked);
    expect(window.older.state.getState().more).toBe(false);
  });
  it('waits out a cut link, and goes on where it was', async () => {
    host.keep(C, talk(1, 9));
    const window = await farAt('m5-u0');
    host.cut();
    window.loadNewer();
    await settled();
    expect(window.state.getState()).toMatchObject({ away: true, loadingNewer: false });
    const asked = host.asked.length;
    window.loadNewer();
    window.older.loadOlder();
    await settled();
    expect(host.asked.length).toBe(asked);
    host.mend();
    await settled();
    expect(window.state.getState().away).toBe(false);
    await toBothEnds(window);
    expect(drawn(window)).toEqual(all());
  });
  it('waits while the machine reads the transcript', async () => {
    host.keep(C, talk(1, 9));
    const window = await farAt('m5-u0');
    host.first.push({ is: 'reading', share: 0.25 });
    window.loadNewer();
    await settled();
    expect(window.state.getState().loadingNewer).toBe(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(drawn(window)).toContain('u6');
  });
  it('stops where the right to read ended, and takes no answer after it was let go', async () => {
    host.keep(C, talk(1, 9));
    const window = await farAt('m5-u0');
    host.first.push({ is: 'unavailable' });
    window.loadNewer();
    await settled();
    expect(window.state.getState().lost).toBe('unavailable');
    const other = await farAt('m5-u0');
    host.delayMs = 50;
    other.loadNewer();
    other.close();
    await vi.advanceTimersByTimeAsync(100);
    expect(drawn(other)).not.toContain('u6');
  });
  it('reads a prompt longer than an answer through, a part at a time, and has the list keep its place over each', async () => {
    host.textBound = 10;
    const b = builder();
    b.turn('u1');
    b.text('m1', 0, 'before');
    b.end(['u1']);
    const long = Array.from({ length: 12 }, (_, i) => `line ${i}`).join(' ');
    b.turn('u2', long);
    b.text('m2', 0, 'after');
    b.end(['u2']);
    host.keep(C, b.events);
    const window = await farAt('u2');
    expect(window.held.pieces.size).toBe(1);
    window.loadNewer();
    expect(window.older.state.getState().loadingOlder).toBe(true);
    await settled();
    await toBothEnds(window);
    expect(window.held.pieces.size).toBe(0);
    const row = useTranscriptStore.getState().entries[window.key]!.rows.find((each) => each.id === 'user:u2');
    expect(row).toMatchObject({ text: long });
    expect(drawn(window)).toEqual(all());
  });
  it('says of a call without a result that it had not finished, never that it runs, and takes the result once there is one', async () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'sleep 9' });
    const kept = b.events.length;
    b.result('t1', 'done');
    b.text('m1', 0, 'answer');
    host.keep(C, b.events.slice(0, kept));
    const window = await farAt('u1');
    const call = () => useTranscriptStore.getState().entries[window.key]!.rows.flatMap((row) => (row.kind === 'group' ? row.cells : row.kind === 'cell' ? [row] : []))[0]!;
    expect(call().status).not.toBe('running');
    expect(call().large?.ranThen).toBe(true);
    host.append(C, b.events.slice(kept));
    window.loadNewer();
    await settled();
    expect(call().large).toBeUndefined();
    expect(call().status).toBe('done');
  });
  it('says when the session has ended', async () => {
    host.keep(C, talk(1, 9)).ended = { at: '2026-12-01T00:00:00Z', title: 'Old work' };
    const window = await farAt('m5-u0');
    expect(window.state.getState().session).toEqual({ is: 'ended', at: '2026-12-01T00:00:00Z', title: 'Old work' });
  });
  it('reads an agent’s transcript the same way', async () => {
    host.keep(C, talk(1, 2)).agents.set('a1', talk(1, 6));
    const window = await farAt('', 'a1');
    expect(window.agentId).toBe('a1');
    await toBothEnds(window);
    expect(host.asked.every(({ ask }) => ask.agent === 'a1')).toBe(true);
    expect(window.held.events.length).toBe(24);
  });
});
