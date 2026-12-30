// Whose localhost a link or a tab's page is on (forward.ts). Which links open where is local-link.test.ts's.
import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { browserTab, T1 } from '../../test-support/browser';
import { whoseLocalhost } from './forward';

const R = addressOf(OTHER_MACHINE, 'session-r' as AppSessionId);

// RW9 F5: said wherever another machine's is possible
describe('whoseLocalhost', () => {
  const on = (url: string, more: object = {}) => browserTab(T1, R, { url, ...more });
  it('says the other machine and its port, and this Mac beside another machine; nothing else', () => {
    expect(whoseLocalhost(on('http://localhost:5173/', { machine: OTHER_MACHINE }), TEST_MACHINE)).toEqual({ machine: OTHER_MACHINE, port: 5173 });
    expect(whoseLocalhost(on('https://127.0.0.1/', { machine: OTHER_MACHINE }), OTHER_MACHINE)).toEqual({ machine: OTHER_MACHINE, port: 443 });
    expect(whoseLocalhost(on('http://app.localhost:3000/', { machine: OTHER_MACHINE }), OTHER_MACHINE)).toEqual({ machine: OTHER_MACHINE, port: null });
    expect(whoseLocalhost(on('http://localhost:3000/', { machine: TEST_MACHINE }), OTHER_MACHINE)).toEqual({ machine: TEST_MACHINE, port: null });
    expect(whoseLocalhost(on('http://localhost:3000/'), TEST_MACHINE)).toBeNull();
    expect(whoseLocalhost(on('https://example.com/', { machine: OTHER_MACHINE }), OTHER_MACHINE)).toBeNull();
  });
});
