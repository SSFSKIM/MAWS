// The org as Add machine… needs it (the owner's ruling of 2026-12-01): the status read at connect and followed by
// `org.changed`, a change heard before the read's answer newer than it; the view read at connect and again at each change,
// the latest read kept.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OrgStatus } from '@shared/ipc/schema/org';
import { fakeClient } from '../../../../test/support/fake-client';
import { REGISTERED, VIEW } from '../settings-tab/org/test-support';
import { connectOrgEnroll, useOrgEnroll } from './org-enroll';

afterEach(() => useOrgEnroll.setState({ status: null, view: null }));

describe('connectOrgEnroll', () => {
  it('reads the status and the view at connect, follows each org.changed and reads the view again, keeping the latest read', async () => {
    const fake = fakeClient();
    const off = connectOrgEnroll(fake.client);
    await fake.reply('org.status', REGISTERED);
    await fake.reply('org.view', VIEW);
    expect(useOrgEnroll.getState()).toEqual({ status: REGISTERED, view: VIEW });

    // two changes: the second's read answers first, and the first's, answering after it, is older and applies nothing
    const signedOut: OrgStatus = { ...REGISTERED, session: 'signed-out' };
    fake.event('org.changed', REGISTERED);
    fake.event('org.changed', signedOut);
    expect(useOrgEnroll.getState().status).toEqual(signedOut);
    await fake.reply('org.view', { ...VIEW, maySign: false }, 1);
    await fake.reply('org.view', VIEW);
    expect(useOrgEnroll.getState().view).toEqual({ ...VIEW, maySign: false });
    off();
  });

  it('keeps a change heard before the status read answers, holds no view when the read fails, and applies nothing once disconnected', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fake = fakeClient();
    useOrgEnroll.setState({ view: VIEW });
    const off = connectOrgEnroll(fake.client);
    await fake.fail('org.view');
    expect(useOrgEnroll.getState().view).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
    fake.event('org.changed', { state: 'none' });
    await fake.reply('org.status', REGISTERED);
    expect(useOrgEnroll.getState().status).toEqual({ state: 'none' });
    off();
    await fake.reply('org.view', VIEW);
    expect(useOrgEnroll.getState().view).toBeNull();
  });
});
