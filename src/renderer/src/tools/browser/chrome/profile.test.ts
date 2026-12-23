// cua #90: the pill's and the popover's rules (the spec's "The avatar and the profile popover"), pure.
import { describe, expect, it } from 'vitest';
import type { BrowserProfileListItem } from '@shared/browser/profiles';
import { DEFAULT_PARTITION, profilePartition } from '@shared/browser/tab';
import { switchTargets, syncLine } from './profile';

const item = (profileDir: string, name: string): BrowserProfileListItem => ({ profileDir, name, gaiaName: null, userName: null, avatar: { kind: 'initials', letter: name[0]! } });

describe('syncLine', () => {
  const NOW = Date.parse('2026-10-09T12:00:00.000Z');
  const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
  const state = (over: object) => ({ consentedAt: at(600), syncedAt: at(5), count: 46, error: null, errorAt: null, ...over });

  it('says the file could not be read, with the last good sync, or that the index is unavailable', () => {
    expect(syncLine(state({ error: 'missing', errorAt: at(1) }), NOW)).toBe('Couldn’t read Chrome’s bookmarks file · Last synced 5 minutes ago');
    expect(syncLine(state({ error: 'unreadable', errorAt: at(1), syncedAt: null }), NOW)).toBe('Couldn’t read Chrome’s bookmarks file · Never synced');
    expect(syncLine(state({ error: 'indexUnavailable', errorAt: at(1) }), NOW)).toBe('Unavailable in this build');
  });
});

describe('switchTargets', () => {
  const work = item('Profile 1', 'Work');
  const person = item('Default', 'Person 1');

  it('lists every other imported profile, then Default, from an imported profile’s tab', () => {
    expect(switchTargets([person, work], profilePartition('Profile 1'))).toEqual([
      { profileDir: 'Default', partition: profilePartition('Default'), profile: person },
      { profileDir: null, partition: DEFAULT_PARTITION, profile: null },
    ]);
  });
});
