import { describe, expect, it } from 'vitest';
import { launchMode } from './select-source';

describe('launch mode', () => {
  it('is scenario only for a stub source in dev or under the e2e switch', () => {
    expect(launchMode({ MAWS_SESSION_SOURCE: 'stub:test/fixtures/shell/nine-sessions.json' }, false)).toBe('scenario');
    expect(launchMode({ MAWS_SESSION_SOURCE: 'stub:x.json' }, true)).toBe('index');
    expect(launchMode({ MAWS_SESSION_SOURCE: 'stub:x.json', MAWS_E2E: '1' }, true)).toBe('scenario');
    expect(launchMode({}, false)).toBe('index');
    expect(launchMode({ MAWS_SESSION_SOURCE: 'index' }, false)).toBe('index');
  });
});
