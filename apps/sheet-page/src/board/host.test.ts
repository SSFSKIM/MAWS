// The page's TaskBoardHost (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §12, §13; P11, P12, P21):
// a new line goes out only for a task read on the present connection, a line sent before goes again as it was, the
// wake word is the board's last read's, and a key is a lower-case UUID made without a secure context's API (T21).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { commentLine, doneLine } from '@shared/task-board/lines';
import type { BoardActLine, BoardActResult } from '@shared/task-board/model';
import { pageBoardHost } from './host';

const KEY = '5eed0000-0000-4000-8000-00000000c001';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const APPLIED: BoardActResult = { ok: true, verdicts: [{ v: 1, key: KEY, act: 'done', verdict: 'applied', task: 't1', revision: 2, state: 'done', outcome: 't1.1', told: 'next-start' }] };

function harness(current: (task: string) => boolean = () => true, wakesMaws = () => false) {
  const sent: BoardActLine[][] = [];
  const api = { act: vi.fn(async (lines: readonly BoardActLine[]) => (sent.push([...lines]), APPLIED)) };
  return { host: pageBoardHost({ api, current, wakesMaws }), api, sent };
}

afterEach(() => vi.restoreAllMocks());

describe('the page’s board host', () => {
  it('hands the door one line a press and answers what the door answered', async () => {
    const { host, sent } = harness();
    const line = doneLine({ key: KEY, task: 't1', revision: 2, text: 'logged in', wake: null });
    expect(await host.act(line)).toEqual(APPLIED);
    expect(sent).toEqual([[line]]);
  });

  it('sends no new line for a task not read on the present connection, and answers it failed (P21)', async () => {
    const { host, api } = harness(() => false);
    expect(await host.act(doneLine({ key: KEY, task: 't1', revision: 2, text: '', wake: true }))).toEqual({ ok: false, why: 'failed', message: expect.any(String) });
    expect(api.act).not.toHaveBeenCalled();
  });

  it('sends a line it sent before again as it was, current or not, whatever line it is handed under that key (P11)', async () => {
    let current = true;
    const { host, sent } = harness(() => current);
    const first = commentLine({ key: KEY, task: 't1', text: 'which account?', wake: true });
    await host.act(first);
    current = false;
    await host.act({ ...first, text: 'something else' });
    expect(sent).toEqual([[first], [first]]);
  });

  it('asks whether a task is current of the surface, at the moment it is asked', () => {
    const asked: string[] = [];
    const { host } = harness((task) => (asked.push(task), task === 't1'));
    expect(host.current('t1')).toBe(true);
    expect(host.current('t2')).toBe(false);
    expect(asked).toEqual(['t1', 't2']);
  });

  it('reads whether MAWS wakes a MAWS-run session from the board’s last read, each time it is asked (P12)', () => {
    let wakes = false;
    const { host } = harness(undefined, () => wakes);
    expect(host.wakesMawsSessions).toBe(false);
    wakes = true;
    expect(host.wakesMawsSessions).toBe(true);
  });

  it('makes a key a lower-case UUID from getRandomValues, never randomUUID (T21)', () => {
    const randomUUID = vi.spyOn(crypto, 'randomUUID');
    const { host } = harness();
    const keys = new Set(Array.from({ length: 50 }, () => host.newKey()));
    expect(keys.size).toBe(50);
    for (const key of keys) expect(key).toMatch(UUID);
    expect(randomUUID).not.toHaveBeenCalled();
  });

  it('opens a link in a new tab with no opener and no referrer', () => {
    const open = vi.fn();
    const host = pageBoardHost({ api: { act: vi.fn() }, current: () => true, wakesMaws: () => false, open });
    host.openLink('https://console.example.com/login');
    expect(open).toHaveBeenCalledWith('https://console.example.com/login', '_blank', 'noopener,noreferrer');
  });
});
