import { describe, expect, it } from 'vitest';
import { showBadge } from './badge';

describe('showBadge', () => {
  it('sets the count, and clears the badge at 0, so an answered request clears it', async () => {
    const calls: Array<['set', number] | ['clear']> = [];
    const nav = { setAppBadge: async (n: number) => void calls.push(['set', n]), clearAppBadge: async () => void calls.push(['clear']) };
    await showBadge(nav, 4);
    await showBadge(nav, 0);
    expect(calls).toEqual([['set', 4], ['clear']]);
  });

  it('does nothing where the platform has no badge, and lets a refusal go', async () => {
    await expect(showBadge({}, 3)).resolves.toBeUndefined();
    await expect(showBadge({ setAppBadge: () => Promise.reject(new Error('not allowed')) }, 3)).resolves.toBeUndefined();
  });
});
