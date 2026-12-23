// The browser sessions' flush at quit (flush-sessions.ts).
import { describe, expect, it, vi } from 'vitest';
import { flushSessions, type FlushableSession } from './flush-sessions';

const fake = (cookies: () => Promise<void> = () => Promise.resolve()) => {
  const ses = { flushStorageData: vi.fn(() => {}), cookies: { flushStore: vi.fn(cookies) } };
  return ses as typeof ses & FlushableSession;
};

describe('flushing the browser sessions at quit', () => {
  it('flushes each session’s storage and cookies once, a session named twice once, and settles when every cookie flush has', async () => {
    let done!: () => void;
    const slow = fake(() => new Promise<void>((resolve) => (done = resolve)));
    const quick = fake();
    let settled = false;
    const flushing = flushSessions([slow, quick, slow]).then(() => (settled = true));
    expect(slow.flushStorageData).toHaveBeenCalledOnce();
    expect(quick.flushStorageData).toHaveBeenCalledOnce();
    await Promise.resolve();
    expect(slow.cookies.flushStore).toHaveBeenCalledOnce();
    expect(quick.cookies.flushStore).toHaveBeenCalledOnce();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toBe(false);
    done();
    await flushing;
    expect(settled).toBe(true);
  });
});
