// The cards registration's beat and its list (the question sheet's C6.4, docs/doperpowers/plans/2026-12-01-question-sheet-c6-4-reach.md
// R6, R8, §S4; src/endpoint/sheet-reach.ts), with the endpoint's condition a function the case sets: judged at start and
// every SHEET_REACH_BEAT_MS, at once when asked, never after its stop, which
// withdraws the registration; the list filtered to ids a project can have, sorted by code unit and cut at the schema's
// bound, the cut logged once per change of what it leaves out. Which of the endpoint's moments ask, against the hub in
// Miniflare, is sheet-reach.local.test.ts'.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cardsUrl, reachProjects, SHEET_REACH_BEAT_MS, SHEET_REACH_PROJECTS_MAX, SheetReachBeat, type SheetReach } from '../../src/endpoint/sheet-reach';

afterEach(() => void vi.useRealTimers());

const ORIGIN = 'https://desk.example';
const REF = 'mref-0000000000000001';

function beat(reach: { relayed: string[] } | null = { relayed: [] }) {
  const calls: Array<SheetReach | null> = [];
  const lines: string[] = [];
  const state = { reach, origin: ORIGIN };
  const owner = new SheetReachBeat({ sink: { set: (value) => void calls.push(value) }, reach: () => (state.reach === null ? null : { origin: state.origin, ref: REF, relayed: state.reach.relayed }), log: (line) => void lines.push(line) });
  return { owner, calls, lines, state };
}

describe('the list (R8)', () => {
  it('names the ids a project can have, sorted by code unit, at most the schema’s bound', () => {
    expect(reachProjects(['b', 'a/b', 'B', 'a', '', 'x'.repeat(65), 'a.b_c-d'])).toEqual({ projects: ['B', 'a', 'a.b_c-d', 'b'], left: 3 });
    const many = Array.from({ length: 300 }, (_, i) => `p${String(i).padStart(3, '0')}`).reverse();
    const cut = reachProjects(many);
    expect(cut.projects).toHaveLength(SHEET_REACH_PROJECTS_MAX);
    expect(cut.projects[0]).toBe('p000');
    expect(cut.projects.at(-1)).toBe('p255');
    expect(cut.left).toBe(44);
    expect(reachProjects([])).toEqual({ projects: [], left: 0 });
  });

  it('is the address a reader appends `/s/<session>` to', () => {
    expect(cardsUrl(ORIGIN, REF)).toBe('https://desk.example/cards/mref-0000000000000001');
  });
});

describe('the beat (R6)', () => {
  it('judges at its start and at every beat', () => {
    vi.useFakeTimers();
    const { owner, calls, state } = beat({ relayed: ['p2', 'p1'] });
    owner.start();
    expect(calls).toEqual([{ url: `${ORIGIN}/cards/${REF}`, projects: ['p1', 'p2'] }]);
    state.reach = null;
    vi.advanceTimersByTime(SHEET_REACH_BEAT_MS - 1);
    expect(calls).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(calls.at(-1)).toBeNull();
    state.reach = { relayed: [] };
    vi.advanceTimersByTime(SHEET_REACH_BEAT_MS);
    expect(calls.at(-1)).toEqual({ url: `${ORIGIN}/cards/${REF}`, projects: [] });
    owner.start(); // once only
    vi.advanceTimersByTime(SHEET_REACH_BEAT_MS);
    expect(calls).toHaveLength(4);
  });

  it('judges at once when asked, and after its stop, which withdraws the registration, judges nothing more', () => {
    vi.useFakeTimers();
    const { owner, calls, state } = beat({ relayed: [] });
    owner.judge(); // before its start, as an endpoint's moment can come
    state.reach = { relayed: ['p1'] };
    owner.judge();
    expect(calls).toEqual([{ url: `${ORIGIN}/cards/${REF}`, projects: [] }, { url: `${ORIGIN}/cards/${REF}`, projects: ['p1'] }]);
    owner.start();
    owner.stop();
    expect(calls.at(-1)).toBeNull();
    const after = calls.length;
    owner.judge();
    owner.stop();
    owner.start();
    vi.advanceTimersByTime(3 * SHEET_REACH_BEAT_MS);
    expect(calls).toHaveLength(after);
  });

  it('writes no address the schema refuses', () => {
    const { owner, calls, state } = beat({ relayed: [] });
    for (const origin of ['null', 'https://desk.example?x', `https://${'x'.repeat(2000)}.example`]) {
      state.origin = origin;
      owner.judge();
      expect(calls.at(-1), origin).toBeNull();
    }
  });

  it('logs the cut once per change of what it leaves out', () => {
    const { owner, lines, state } = beat({ relayed: ['p1'] });
    owner.judge();
    expect(lines).toEqual([]);
    state.reach = { relayed: ['p1', 'a/b'] };
    owner.judge();
    owner.judge();
    state.reach = { relayed: ['p1', 'a/b', 'c d'] };
    owner.judge();
    state.reach = { relayed: ['p1'] };
    owner.judge();
    expect(lines).toEqual([
      `endpoint: the cards registration leaves out 1 of 2 relayed project(s): ids the schema refuses, or past ${SHEET_REACH_PROJECTS_MAX}`,
      `endpoint: the cards registration leaves out 2 of 3 relayed project(s): ids the schema refuses, or past ${SHEET_REACH_PROJECTS_MAX}`,
      'endpoint: the cards registration names every relayed project again',
    ]);
  });
});
