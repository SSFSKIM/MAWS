// A second source of named text (the Task Board's B7c, MAWS issue 1055, the seam agreed with ux-wave): where the session's
// transcript does not name the path by a counted form, `names` asks each provider in turn for the texts it holds of the
// session, and a link of one, read by the link pass an assistant text is read by and resolved against the text's base,
// names the path as an assistant text does. A provider that throws, never answers within the patience, or answers null
// admits nothing and leaves the transcript's verdict as it was.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

  it('reads a `~/` link under the machine’s home, as the agent’s own text’s is read', async () => {
    const named = createNamedPaths({ transcript: async () => null, home: () => '/home/someone', providers: [holding({ text: 'Saved [the shot](~/.cache/proj/shot.png).', base: '/work/s' })] });
    expect(await named.names(S, P)).toBe('counted');
    expect(await named.names(S, '/work/s/~/.cache/proj/shot.png')).toBe(false);
  });

  it('admits the source of an image a provider’s text shows, as a link’s', async () => {
    const named = createNamedPaths({ transcript: async () => null, providers: [holding({ text: `As it looked: ![shot](${P})`, base: null })] });
    expect(await named.names(S, P)).toBe('counted');
  });

  it('asks the next provider after one that holds nothing', async () => {
    const empty = provider(async () => null);
    const second = holding({ text: `[x](${P})`, base: null });
    const named = createNamedPaths({ transcript: async () => null, providers: [empty, second] });
    expect(await named.names(S, P)).toBe('counted');
    expect([empty.asked, second.asked]).toEqual([[S], [S]]);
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

    it('admits nothing from an answer that came after the patience ran out, its timer not yet run', async () => {
      const late = provider(async () => {
        vi.setSystemTime(Date.now() + 1_500); // a stretch past the deadline that let no timer run
        return [{ text: `[x](${P})`, base: null }];
      });
      const named = createNamedPaths({ transcript: async () => null, providers: [late], bounds: { waitMs: 1_000 } });
      const answer = named.names(S, P);
      await vi.advanceTimersByTimeAsync(1);
      await expect(answer).resolves.toBe(false);
      expect(late.asked).toEqual([S]);
    });
  });

  describe('beside a transcript', () => {
    let dir: string;
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), 'named-providers-'));
    });
    afterEach(() => rm(dir, { recursive: true, force: true }));
    const transcriptOf = async (...rows: object[]) => {
      const file = join(dir, '5eed0000-0000-4000-8000-0000000000c1.jsonl');
      await writeFile(file, rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
      return file;
    };

    it('asks no provider where the transcript names the path by a counted form', async () => {
      const file = await transcriptOf({ type: 'assistant', uuid: 'a-1', message: { role: 'assistant', content: [{ type: 'text', text: `Wrote [it](${P}).` }] } });
      const own = holding({ text: `[x](${P})`, base: null });
      const named = createNamedPaths({ transcript: async () => file, providers: [own] });
      expect(await named.names(S, P)).toBe('counted');
      expect(own.asked).toEqual([]);
    });

    it('keeps the transcript’s verdict where no provider admits the path', async () => {
      const file = await transcriptOf({ type: 'assistant', uuid: 'a-2', message: { role: 'assistant', content: [{ type: 'text', text: 'Nothing linked here.' }] } });
      const rejecting = provider(() => Promise.reject(new Error('no board')));
      const named = createNamedPaths({ transcript: async () => file, providers: [rejecting] });
      expect(await named.names(S, P)).toBe(false);
      expect(rejecting.asked).toEqual([S]);
    });
  });
});
