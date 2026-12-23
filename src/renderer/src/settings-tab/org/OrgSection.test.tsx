// P5 O8 M1: Settings › Org (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, "The Org section"; M1's Proves),
// the shell's cases: the status read and followed, the states before a registration (the code field, the sign-in's
// steps, development), and no code shown back. M4a (the split): the page is in Q1's four groups, the view read again at
// each `org.changed`, and a refusal that names no attempt kept in a place of its own. The groups' cases are in their own
// suites (YouGroup, PeopleGroup, MachinesGroup, OrgGroup, ChangeSheet, PairSheet).
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { CODE, REGISTERED, emit, found, renderSection, resetHarness, row, sent, signing, ROOT } from './test-support';

// The file's own clock: Date is frozen before any module loads, so `app/use-now`'s module-level `now` equals every
// `Date.now()` here (see YouGroup.test.tsx). Only Date is faked; timers stay real for the waits.
vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-28T12:00:00Z'));
});
afterAll(() => {
  vi.useRealTimers();
});
afterEach(resetHarness);

describe('Settings › Org', () => {
  it('none: the code field signs in with the trimmed code, clears the field and never shows the code back', async () => {
    renderSection({ state: 'none' });
    expect(await screen.findByText('Not signed in')).toBeTruthy();
    fireEvent.click(within(row('Org')).getByRole('button', { name: 'Sign in…' })); // the word cut (G148): it opens the field
    // its note (G149), the row's description
    expect(screen.getByRole('group', { name: 'Pairing code', description: /deployment admin pair --class native-mac/ })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Pairing code', description: /an admin pairs it from their Org page \(Pair a device\)/ })).toBeTruthy();
    const field = within(row('Pairing code')).getByRole('textbox', { name: 'Pairing code' }) as HTMLInputElement;
    const button = within(row('Pairing code')).getByRole('button', { name: 'Sign in' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(field, { target: { value: `  ${CODE}\n ` } });
    fireEvent.click(button);
    await vi.waitFor(() => expect(sent('org.register')).toEqual([{ code: CODE }]));
    expect(field.value).toBe('');
    // the sign-in runs: the status moves on, and nothing on the page carries the code
    emit({ state: 'registering', step: 'browser', org: 'org-1f2e', hub: 'https://hub.example.com', fingerprint: null, expires: null });
    expect(screen.getByText('Finish signing in in the browser.')).toBeTruthy();
    expect(document.body.innerHTML).not.toContain(CODE);
  });

  it('one Sign in under StrictMode sends one org.register and no org.cancel, through the browser, checking and approval', async () => {
    renderSection({ state: 'none' }, {}, true);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in…' }));
    const field = (await screen.findByRole('textbox', { name: 'Pairing code' })) as HTMLInputElement;
    fireEvent.change(field, { target: { value: CODE } });
    fireEvent.click(within(row('Pairing code')).getByRole('button', { name: 'Sign in' }));
    await vi.waitFor(() => expect(sent('org.register')).toHaveLength(1));
    const at = (step: 'browser' | 'checking' | 'approval') =>
      emit({ state: 'registering', step, org: 'org-1f2e', hub: 'https://hub.example.com', fingerprint: step === 'approval' ? '65u7k-rscy7' : null, expires: step === 'approval' ? new Date(Date.now() + 600_000).toISOString() : null });
    at('browser');
    at('checking');
    at('approval');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(sent('org.register')).toHaveLength(1);
    expect(sent('org.signIn')).toEqual([]);
    expect(sent('org.cancel')).toEqual([]);
  });

  it('registering: the step in words with Cancel; at approval, the fingerprint and where to compare it', async () => {
    renderSection({ state: 'registering', step: 'checking', org: 'org-1f2e', hub: 'https://hub.example.com', fingerprint: null, expires: null });
    expect(within(await found('Signing in')).getByText('Checking the org…')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Fingerprint' })).toBeNull();
    fireEvent.click(within(row('Signing in')).getByRole('button', { name: 'Cancel' }));
    await vi.waitFor(() => expect(sent('org.cancel')).toEqual([undefined]));

    emit({ state: 'registering', step: 'approval', org: 'org-1f2e', hub: 'https://hub.example.com', fingerprint: 'B7-4K-9Q-2M', expires: '2026-10-28T10:30:00.000Z' });
    expect(within(row('Signing in')).getByText(/^Waiting for approval until /)).toBeTruthy();
    const fingerprint = within(row('Fingerprint')).getByText('B7-4K-9Q-2M');
    expect(fingerprint.className).toContain('font-mono');
    expect(within(row('Fingerprint')).getByText('Compare it with the approving device, then approve there.')).toBeTruthy();
  });

  it('an org.changed before the read answers is kept over the read', async () => {
    renderSection({ state: 'none' });
    emit({ ...REGISTERED, session: 'removed' });
    await vi.waitFor(() => expect(sent('org.status')).toHaveLength(1));
    await act(async () => {});
    expect(screen.getByText('This Mac is no longer in the org.')).toBeTruthy();
    expect(screen.queryByText('Not signed in')).toBeNull();
  });
});

describe('Settings › Org: the page (M4a)', () => {
  it('the view is read again at each org.changed, and not before a registration', async () => {
    renderSection({ state: 'none' });
    await screen.findByRole('button', { name: 'Sign in…' });
    expect(sent('org.view')).toEqual([]);
    emit(signing(ROOT));
    await vi.waitFor(() => expect(sent('org.view')).toHaveLength(1));
    emit(signing(ROOT, { head: { version: 13, issued: new Date().toISOString() } }));
    await vi.waitFor(() => expect(sent('org.view')).toHaveLength(2));
  });
});
