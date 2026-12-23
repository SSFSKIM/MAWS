import { describe, expect, it } from 'vitest';
import { attachCommand } from '@shared/sessions/attach';

const PINNED = '/Users/new/.local/share/claude/versions/2.1.283';

describe('the attach command', () => {
  it("runs the pinned binary's attach for the job, the path single-quoted", () => {
    expect(attachCommand(PINNED, 'e6dcd828')).toBe(`'${PINNED}' attach e6dcd828`);
    expect(attachCommand("/Apps/It's Claude/claude", 'e6dcd828')).toBe(`'/Apps/It'\\''s Claude/claude' attach e6dcd828`);
    expect(attachCommand(PINNED, 'x; rm -rf ~')).toBe(`'${PINNED}' attach 'x; rm -rf ~'`); // a job id is never shell syntax
  });
});
