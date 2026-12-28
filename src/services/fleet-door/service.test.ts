// The proof before a channel's line, and what sminos's answer is told as (docs/doperpowers/specs/2026-12-27-fleet-page-design.md,
// acceptance 3). The door is a stand-in that keeps its verdicts by key, as sminos's does.
import { describe, expect, it } from 'vitest';
import type { FleetActRun, FleetDoorSet } from '@shared/fleet/source';
import type { RawRow } from '../peers/service';
import { createFleetDoor } from './service';

const id = (head: string) => (n: number) => `${head}-8000-${String(n).padStart(12, '0')}`;
const [sid, tid, cid] = [id('5e550000-0000-4000'), id('7d000000-0000-4000'), id('c0ffee00-0000-8000')];
const row = (n: number, over: Record<string, unknown> = {}): Record<string, unknown> => ({ session: sid(n), thread: tid(n), local: true, state: 'idle', former: [], ...over });
const KEY = '11111111-0000-4000-8000-000000000001';
const REQUEST = 'a'.repeat(32);
const press = (over: { op?: 'join' | 'leave'; session?: string } = {}) => ({ session: over.session ?? sid(1), line: { op: over.op ?? ('join' as const), channel: cid(7), key: KEY } });

function scene(rows: Record<string, unknown>[] = [row(1)]) {
  const lines: string[] = [];
  const kept = new Map<string, string>();
  const at = {
    rows,
    sminos: '1.98.1',
    set: { is: 'set', set: 3, acts: ['add', 'remove'], token: 'sminos 1.98.1' } as FleetDoorSet,
    verdict: 'applied' as 'applied' | 'pending' | 'refused',
    lose: 0, // answers to lose, the line applied each time
    runs: new Set<string>(),
    shown: null as unknown,
    dirtied: 0,
  };
  const door = createFleetDoor({
    channels: {
      doorSet: async () => at.set,
      show: async () => (at.shown === null ? { ok: false } : { ok: true, shown: at.shown }),
      async act(line, _token, stands): Promise<FleetActRun> {
        if (!stands()) return { started: false };
        lines.push(line);
        const { key, act, channel } = JSON.parse(line) as Record<string, string>;
        if (!kept.has(key!)) kept.set(key!, JSON.stringify({ v: 1, key, act, verdict: at.verdict, ...(at.verdict !== 'refused' && { channel, request: REQUEST }), words: `said ${at.verdict}` }));
        if (at.lose > 0) {
          at.lose -= 1;
          return { started: true, timedOut: true, code: null, stdout: '' };
        }
        return { started: true, timedOut: false, code: 0, stdout: `${kept.get(key!)}\n` };
      },
    },
    peers: { fresh: async () => ({ ok: true, readAt: 'now', sminos: at.sminos, rows: at.rows as RawRow[] }), dirty: () => void (at.dirtied += 1) },
    runs: (session) => at.runs.has(session),
  });
  return { door, at, lines };
}

describe('a line at the channel door', () => {
  it('names the thread the listing has for the session shown, and goes again under its own key where the answer was lost', async () => {
    const { door, at, lines } = scene();
    at.lose = 1;
    expect(await door.press(press())).toEqual({ is: 'done', words: 'said applied' });
    expect(lines.map((line) => JSON.parse(line))).toEqual(Array(2).fill({ v: 1, key: KEY, act: 'add', channel: cid(7), thread: tid(1), session: sid(1) }));
    expect(at.dirtied).toBe(1);
    at.lose = 2;
    expect((await door.press(press({ op: 'leave' }))).is).toBe('unknown');
    at.rows = []; // it cannot be sent again: whether it was applied is still not known
    expect((await door.press(press({ op: 'leave' }))).is).toBe('unknown');
  });

  it('sends none for what the listing has already, but one after its own act, which the listing may show or not yet, it does', async () => {
    const { door, at, lines } = scene([row(1, { channels: [cid(7)] })]);
    expect(await door.press(press())).toEqual({ is: 'done', words: '', already: true });
    expect(lines).toEqual([]);
    at.rows = [row(1, { channels: [] })];
    at.lose = 2;
    expect((await door.press(press())).is).toBe('unknown');
    at.rows = [row(1, { channels: [cid(7)] })];
    expect(await door.press(press())).toEqual({ is: 'done', words: 'said applied' });
    expect(lines).toHaveLength(3);
    at.rows = [row(1, { channels: [] })]; // read before that act was in it
    expect((await door.press({ ...press({ op: 'leave' }), line: { ...press({ op: 'leave' }).line, key: KEY.replace(/1$/, '2') } })).is).toBe('done');
    expect(lines).toHaveLength(4);
  });

  it('sends none for a session that ended, moved on, is another Mac’s, is a second one’s of its thread, or that MAWS runs', async () => {
    const successor = row(2, { thread: tid(1), former: [sid(1)] });
    for (const rows of [[row(1, { state: 'retired' }), successor], [successor], [row(1, { local: false })], [row(1, { thread: null })], [row(1), successor], []]) {
      const { door, lines } = scene(rows);
      expect((await door.press(press())).is).toBe('refused');
      expect(lines).toEqual([]);
    }
    const { door, at, lines } = scene();
    at.runs.add(sid(1));
    expect((await door.press(press())).is).toBe('refused');
    expect(lines).toEqual([]);
  });

  it('sends none through a door that does not bind a line to its session, or another sminos than the listing’s', async () => {
    for (const change of [{ set: { is: 'set', set: 2, acts: ['add', 'remove'], token: 'sminos 1.98.1' } as const }, { set: { is: 'none', token: 'x' } as const }, { sminos: '1.97.0' }]) {
      const { door, at, lines } = scene();
      Object.assign(at, change);
      expect((await door.press(press())).is).toBe('refused');
      expect(lines).toEqual([]);
    }
  });

  it('tells a request passed on, and then what became of it from the channel, though no member changed', async () => {
    const { door, at } = scene();
    at.verdict = 'pending';
    const line = press();
    expect((await door.press(line)).is).toBe('passed');
    const shown = (state: string, reason?: string) => ({ id: cid(7), name: 'atlas', members: [], requests: [{ id: REQUEST, op: 'add', mine: true, state, ...(reason && { reason }) }] });
    at.shown = shown('pending');
    expect((await door.pressed(line)).is).toBe('passed');
    at.shown = shown('refused', 'bound');
    expect(await door.pressed(line)).toEqual({ is: 'refused', words: 'The session went on in another one, so nothing was changed.' });
    at.shown = { ...shown('refused'), requests: [] }; // past its lifetime: its absence says nothing
    expect((await door.pressed(line)).is).toBe('unknown');
  });
});
