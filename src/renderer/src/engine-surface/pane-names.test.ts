import { describe, expect, it } from 'vitest';
import { shortNames } from './pane-names';

describe('a pane’s two characters in a tight row', () => {
  it('are its title’s initials, or its first two characters', () => {
    expect(shortNames(['Thread board', 'Status', '레인 현황', 'x'])).toEqual(['TB', 'ST', '레현', 'X']);
  });

  it('never repeat among a session’s panes', () => {
    expect(shortNames(['Status', 'Stats', 'State', '…', '!'])).toEqual(['ST', 'S2', 'S3', '?', '?2']);
  });
});
