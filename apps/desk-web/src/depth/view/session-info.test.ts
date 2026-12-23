import type { StatusRead } from 'desk-hub/protocol';
import { describe, expect, it } from 'vitest';
import { refreshError, statusLines } from './session-info';

describe("the engine's status lines, from `read status`", () => {
  const STATUS: StatusRead = { version: { version: '2.1.307', base: '2.1.300' }, model: 'claude-opus-5-5', cwd: '/w/maws', root: '/w/maws', repo: { remote: 'https://github.com/SSFSKIM/maws.git', branch: 'master' }, surfaces: ['cli', 'desk'], override: null };
  const can = { can: true, reason: null };

  it('keeps the last answer through a failed Refresh, and says beside it that it is the last one', () => {
    const failed = { pending: false, answer: STATUS, error: 'no answer within 15 s' };
    expect(statusLines(failed, can, true).engine).toBe('2.1.307 (base 2.1.300)');
    expect(refreshError(failed)).toBe('Refresh failed (no answer within 15 s): showing the last answer');
    expect(refreshError({ pending: false, answer: STATUS, error: null })).toBeNull();
    expect(refreshError(null)).toBeNull();
  });
});
