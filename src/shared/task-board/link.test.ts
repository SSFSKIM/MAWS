// A web link's host as the board draws it (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md P14).
import { describe, expect, it } from 'vitest';
import { linkedPath, linkHost } from './link';

describe('linkHost', () => {
  it('never takes a user@ prefix for the host', () => {
    expect(linkHost('https://bank.example.com@evil.example/')).toBe('evil.example');
    expect(linkHost('https://user:secret@example.net/')).toBe('example.net');
  });
});

// B9's §52, N21: a link's path as the window's click reads it
describe('linkedPath', () => {
  it('uses an href decodeURI cannot read as written, its suffix still taken off', () => {
    expect(linkedPath('maws-path:docs/100%.md')).toBe('docs/100%.md');
    expect(linkedPath('maws-path:docs/100%.md#L3')).toBe('docs/100%.md');
  });
});
