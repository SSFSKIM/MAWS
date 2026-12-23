// E3 M3 (docs/doperpowers/plans/2026-10-16-p3-e3-live-datasets.md R4): which pause a live view says.
import { describe, expect, it } from 'vitest';
import { livePauseOf, type LiveQueryStatus } from './live';

const status = (patch: Partial<LiveQueryStatus> = {}): LiveQueryStatus => ({ identity: 'x', server: 'fixture', tool: 'rows', snapshot: null, error: null /* E3 panel */, permission: 'read', pause: null, busy: null, ...patch });

describe('the live pause (E3 M3)', () => {
  it('is the permission first (no read grant reads "not allowed"), else what the bridge last answered', () => {
    expect(livePauseOf(status({ permission: 'none', pause: 'noRoute' }))).toBe('notAllowed');
    expect(livePauseOf(status({ permission: 'unknown', pause: 'noRoute' }))).toBe('noRoute');
    expect(livePauseOf(status({ permission: 'read', pause: 'allowChanged' }))).toBe('allowChanged');
    expect(livePauseOf(status())).toBeNull();
    expect(livePauseOf(undefined)).toBeNull();
  });

  it('says a concrete refusal over a missing grant (E3 M3 fix): the tool may write, a failed refresh, the watch limit', () => {
    expect(livePauseOf(status({ permission: 'none', pause: 'mayWrite' }))).toBe('mayWrite');
    expect(livePauseOf(status({ permission: 'none', pause: 'failed' }))).toBe('failed');
    expect(livePauseOf(status({ permission: 'none', pause: 'watchLimit' }))).toBe('watchLimit');
  });
});
