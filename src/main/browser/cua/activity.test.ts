import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { BROWSER_ACTIVITIES_KEPT, type BrowserAgentActivity } from '@shared/browser/activity';
import { browserDataFile, browserDataIn } from '../../../../test/support/browser-data';
import { tempDir } from '../../../../test/support/index-fixture';
import type { BrowserData } from '../data';
import { ACTIVITY_MAX_PER_SECOND, ActivityFeed, clickLabel, commandActivity, TYPED_COALESCE_MS } from './activity';

const A = 'A' as AppSessionId;
const T = 'b_000000000001';

afterEach(() => vi.useRealTimers());

describe('what one command the agent sent did', () => {
  it('a press (not a double click\'s second), typed characters as a count, a named key, a screenshot; nothing else', () => {
    expect(commandActivity('Input.dispatchMouseEvent', { type: 'mousePressed', x: 10, y: 20, button: 'left', clickCount: 1 })).toEqual({ kind: 'press', x: 10, y: 20 });
    expect(commandActivity('Input.dispatchMouseEvent', { type: 'mousePressed', x: 10, y: 20, clickCount: 2 })).toBeNull();
    expect(commandActivity('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 10, y: 20 })).toBeNull();
    expect(commandActivity('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 10, y: 20 })).toBeNull();
    expect(commandActivity('Input.insertText', { text: 'héllo 🙂' })).toEqual({ kind: 'typed', chars: 7 });
    expect(commandActivity('Input.insertText', { text: '' })).toBeNull();
    expect(commandActivity('Input.dispatchKeyEvent', { type: 'keyDown', key: 'x', text: 'x' })).toEqual({ kind: 'typed', chars: 1 });
    expect(commandActivity('Input.dispatchKeyEvent', { type: 'char', text: 'y' })).toEqual({ kind: 'typed', chars: 1 });
    expect(commandActivity('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', text: '\r' })).toEqual({ kind: 'key', key: 'Enter' });
    expect(commandActivity('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab' })).toEqual({ kind: 'key', key: 'Tab' });
    expect(commandActivity('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'a' })).toBeNull(); // its char follows
    expect(commandActivity('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter' })).toBeNull();
    expect(commandActivity('Page.captureScreenshot', { format: 'jpeg' })).toEqual({ kind: 'screenshot' });
    expect(commandActivity('Runtime.evaluate', { expression: 'document.title' })).toBeNull();
  });
});

describe('a click\'s label', () => {
  const sender = (replies: Record<string, unknown | Error>) => async (method: string) => {
    const reply = replies[method];
    if (reply instanceof Error) throw reply;
    return reply;
  };

  it('the node\'s tag and accessible name, cut to 40 characters', async () => {
    const send = sender({ 'DOM.describeNode': { node: { localName: 'button', nodeName: 'BUTTON' } }, 'Accessibility.getPartialAXTree': { nodes: [{ name: { value: '  Submit\n order ' } }] } });
    expect(await clickLabel(send, Promise.resolve({ backendNodeId: 7 }))).toBe('button Submit order');
    const long = sender({ 'DOM.describeNode': { node: { localName: 'a' } }, 'Accessibility.getPartialAXTree': { nodes: [{ name: { value: 'x'.repeat(80) } }] } });
    expect(await clickLabel(long, Promise.resolve({ backendNodeId: 7 }))).toHaveLength(40);
  });
});

describe('the windows\' feed', () => {
  const feed = () => {
    const emitted: { name: string; payload: { appSessionId: string; tabId: string; at: string; activity: unknown } }[] = [];
    let now = 1_000_000;
    const activity = new ActivityFeed({ emit: (name, payload) => emitted.push({ name, payload: payload as never }), now: () => now });
    return { activity, emitted, tick: (ms: number) => (now += ms), kinds: () => emitted.map((e) => e.payload.activity) };
  };
  const drain = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('coalesces typed characters per second into one count, stamped at the first, told before the next activity', async () => {
    vi.useFakeTimers();
    const { activity, kinds, emitted, tick } = feed();
    activity.typed(A, T, 3);
    tick(200);
    activity.typed(A, T, 2);
    await vi.advanceTimersByTimeAsync(0);
    expect(emitted).toEqual([]);
    activity.tell(A, T, { kind: 'key', key: 'Enter' });
    activity.typed(A, T, 1);
    await vi.advanceTimersByTimeAsync(TYPED_COALESCE_MS);
    expect(kinds()).toEqual([{ kind: 'typed', chars: 5 }, { kind: 'key', key: 'Enter' }, { kind: 'typed', chars: 1 }]);
    expect(emitted[0]).toMatchObject({ name: 'browser.agent.activity', payload: { appSessionId: A, tabId: T, at: new Date(1_000_000).toISOString() } });
    activity.dispose();
  });

  it('keeps the order things happened in: a click waits for its label, and what follows waits for the click', async () => {
    const { activity, kinds } = feed();
    let name!: (activity: { kind: 'clicked'; x: number; y: number; label: string | null }) => void;
    activity.tell(A, T, new Promise((resolve) => (name = resolve)));
    activity.typed(A, T, 4);
    activity.tell(A, T, { kind: 'key', key: 'Enter' });
    await drain();
    expect(kinds()).toEqual([]);
    name({ kind: 'clicked', x: 1, y: 2, label: 'input' });
    await drain();
    expect(kinds()).toEqual([{ kind: 'clicked', x: 1, y: 2, label: 'input' }, { kind: 'typed', chars: 4 }, { kind: 'key', key: 'Enter' }]);
  });

  it(`tells at most ${ACTIVITY_MAX_PER_SECOND} activities per tab per second`, async () => {
    const { activity, emitted, tick } = feed();
    for (let i = 0; i < 30; i++) activity.tell(A, T, { kind: 'screenshot' });
    activity.tell(A, 'b_000000000002', { kind: 'screenshot' });
    await drain();
    expect(emitted).toHaveLength(ACTIVITY_MAX_PER_SECOND + 1);
    tick(1_000);
    activity.tell(A, T, { kind: 'screenshot' });
    await drain();
    expect(emitted).toHaveLength(ACTIVITY_MAX_PER_SECOND + 2);
  });

  // cua board #93: the kept activity survives an app restart through the store (the browser's own database since P5
  // O3-A), written on the turn after it was told
  const written = async () => {
    await drain();
    await new Promise((resolve) => setImmediate(resolve));
  };
  const B = 'bbbbbbbb-0000-4000-8000-00000000000b' as AppSessionId; // a session the spine has a record of
  const withData = async (body: (data: BrowserData, path: string, reopen: () => BrowserData) => Promise<void>) => {
    const dir = tempDir();
    let data = browserDataIn(dir.path, [B]);
    try {
      await body(data, browserDataFile(dir.path), () => {
        data.close();
        return (data = browserDataIn(dir.path, [B]));
      });
    } finally {
      data.close();
      dir.dispose();
    }
  };

  it('loads a session\'s activity from the store on first use, then appends after it and writes each new one through', async () => {
    await withData(async (data, _path, reopen) => {
      let now = 1_000_000;
      const first = new ActivityFeed({ emit: () => {}, now: () => now, store: data.activity });
      for (let i = 0; i < BROWSER_ACTIVITIES_KEPT + 2; i++) {
        first.tell(B, `b_${String(i % 7).padStart(12, '0')}`, { kind: 'key', key: `F${i}` });
        now += 100; // under the rate bound
        await drain();
      }
      const before = first.list(B);

      // the app restarts, in a quit's order: the browser stops, then its data closes; a new feed over the reopened store
      // answers the same list, and what is told next joins it
      first.dispose();
      data = reopen();
      const emitted: BrowserAgentActivity[] = [];
      const second = new ActivityFeed({ emit: (_name, payload) => void emitted.push(payload as BrowserAgentActivity), now: () => now, store: data.activity });
      expect(second.list(B)).toEqual(before);
      expect(before[0]!.activity).toEqual({ kind: 'key', key: 'F2' });
      second.tell(B, T, { kind: 'screenshot' });
      await written();
      expect(emitted.map((a) => a.activity)).toEqual([{ kind: 'screenshot' }]); // only the new one is told live
      const after = second.list(B);
      expect(after).toHaveLength(BROWSER_ACTIVITIES_KEPT);
      expect(after.slice(0, -1)).toEqual(before.slice(1));
      expect(after.at(-1)).toEqual(emitted[0]);
      expect(data.activity.list(B)).toEqual(after); // written, capped alike
      second.dispose();
    });
  });

  it('writes a row still queued when the feed is disposed, then the store closes (a quit\'s order)', async () => {
    await withData(async (data, _path, reopen) => {
      const emitted: unknown[] = [];
      const activity = new ActivityFeed({ emit: (_name, payload) => void emitted.push(payload), store: data.activity });
      activity.tell(B, T, { kind: 'screenshot' });
      for (let i = 0; i < 10; i++) await Promise.resolve(); // told live; its write still waits for the next turn
      expect(emitted).toHaveLength(1);
      activity.dispose();
      data = reopen();
      await written();
      expect(data.activity.list(B).map((a) => a.activity)).toEqual([{ kind: 'screenshot' }]);
    });
  });

  it('never waits for a write lock another connection holds: the live row goes out, the write fails at once and is logged', async () => {
    await withData(async (data, path) => {
      const log = vi.fn();
      const emitted: unknown[] = [];
      const activity = new ActivityFeed({ emit: (_name, payload) => void emitted.push(payload), store: data.activity, log });
      activity.list(B); // loaded before the lock, as a session's first list is
      const other = new DatabaseSync(path);
      other.exec('BEGIN IMMEDIATE');
      try {
        const started = performance.now();
        activity.tell(B, T, { kind: 'screenshot' });
        await written();
        await new Promise((resolve) => setTimeout(resolve, 0)); // a zero-delay timer: what the event loop waited for
        expect(performance.now() - started).toBeLessThan(500); // a connection with a busy timeout would wait it out
        expect(emitted).toHaveLength(1);
        expect(log).toHaveBeenCalledTimes(1);
        expect(log.mock.calls[0]![0]).toMatch(/locked|busy/i);
      } finally {
        other.exec('ROLLBACK');
        other.close();
      }
      activity.tell(B, T, { kind: 'key', key: 'Enter' });
      await written();
      expect(data.activity.list(B).map((a) => a.activity)).toEqual([{ kind: 'key', key: 'Enter' }]); // the busy row was dropped, the next one written
      activity.dispose();
    });
  });
});
