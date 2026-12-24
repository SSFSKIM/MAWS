import { describe, expect, it } from 'vitest';
import { loadJournal } from '../../test/support/fixtures';
import { EMPTY_GRANTS, recordFromResponse } from './grants';

describe('the grant snapshot', () => {
  it('records only session-destination allow addRules, once each, from the updatedPermissions we sent', () => {
    const sent = loadJournal('pass2', 'grant-reapply-start').find((r) => r.seq === 32)!.frame as { response: { response: { updatedPermissions: unknown[] } } };
    const snapshot = recordFromResponse(EMPTY_GRANTS, sent.response.response.updatedPermissions);
    expect(snapshot).toEqual({ allow: ['Bash(touch granted.txt)'] });
    expect(recordFromResponse(snapshot, sent.response.response.updatedPermissions)).toEqual({ allow: ['Bash(touch granted.txt)'] });
    const others = [
      { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'ls' }], behavior: 'allow', destination: 'localSettings' },
      { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'rm' }], behavior: 'deny', destination: 'session' },
      { type: 'setMode', mode: 'acceptEdits', destination: 'session' },
      { type: 'addDirectories', directories: ['/x'], destination: 'session' },
    ];
    expect(recordFromResponse(snapshot, others)).toEqual({ allow: ['Bash(touch granted.txt)'] });
  });
});
