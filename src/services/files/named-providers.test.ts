// A second source of named text (the Task Board's B7c, MAWS issue 1055, the seam agreed with ux-wave): where the session's
// transcript does not name the path by a counted form, `names` asks each provider in turn for the texts it holds of the
// session, and a link of one, read by the link pass an assistant text is read by and resolved against the text's base,
// names the path as an assistant text does. A provider that throws, never answers within the patience, or answers null
// admits nothing and leaves the transcript's verdict as it was.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { createNamedPaths, type NamedTextProvider } from './named';

const S = 'app-provided' as AppSessionId;
const P = '/home/someone/.cache/proj/shot.png';

const provider = (texts: NamedTextProvider['texts']): NamedTextProvider & { asked: AppSessionId[] } => {
  const asked: AppSessionId[] = [];
  return { name: 'test', asked, texts: (appSessionId, signal) => (asked.push(appSessionId), texts(appSessionId, signal)) };
};
const holding = (...texts: { text: string; base: string | null }[]) => provider(async () => texts);

describe('names, with providers of named text', () => {
  it('admits, as counted, a path a provider’s text links where the session has no transcript', async () => {
    const own = holding({ text: `The shot: [shot](${P}).`, base: null });
    const named = createNamedPaths({ transcript: async () => null, providers: [own] });
    expect(await named.names(S, P)).toBe('counted');
    expect(own.asked).toEqual([S]);
    expect(await named.names(S, '/home/someone/.cache/proj/other.png')).toBe(false);
  });

  it('resolves a relative link against the text’s base', async () => {
    const named = createNamedPaths({ transcript: async () => null, providers: [holding({ text: 'See [notes](docs/notes.md).', base: '/work/s' })] });
    expect(await named.names(S, '/work/s/docs/notes.md')).toBe('counted');
    expect(await named.names(S, 'docs/notes.md')).toBe(false);
  });

  it('admits nothing from a provider that throws, rejects or answers null, and never throws itself', async () => {
    const throwing: NamedTextProvider = {
      name: 'throws',
      texts: () => {
        throw new Error('no board');
      },
    };
    const rejecting = provider(() => Promise.reject(new Error('no board')));
    const nothing = provider(async () => null);
    const named = createNamedPaths({ transcript: async () => null, providers: [throwing, rejecting, nothing] });
    await expect(named.names(S, P)).resolves.toBe(false);
  });

  describe('a provider that does not answer', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('is given up after the patience, its signal ended, and admits nothing', async () => {
      let ended = false;
      const hanging = provider((_, signal) => {
        signal.addEventListener('abort', () => void (ended = true));
        return new Promise(() => {});
      });
      const named = createNamedPaths({ transcript: async () => null, providers: [hanging], bounds: { waitMs: 1_000 } });
      const answer = named.names(S, P);
      await vi.advanceTimersByTimeAsync(1_001);
      await expect(answer).resolves.toBe(false);
      expect(ended).toBe(true);
    });
  });
});
