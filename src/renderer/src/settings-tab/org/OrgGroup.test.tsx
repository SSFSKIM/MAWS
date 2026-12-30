// P5 O8 M4a: the Org page's Org group (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M4a's "At its end" and
// *The split*): the org state's version and age, the roots as `rootLines` reads them, the recovery key's id, the problem
// held, and M3's signer lines (weekly, the pending slot, the superseded offer, deliveries owing), whose cases moved here
// with their names. M3's old-device line becomes Remove device (M4a's `device.remove`), through the change sheet.
import { fireEvent, screen, within } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { useLayout } from '../../stores/layout';
import { accessibleText } from '../../test-support/accessible-text';
import { DEVICE, FINGERPRINT, ROOT, emit, found, renderSection, resetHarness, row, sent, signing, type Signer } from './test-support';

// The file's own clock (see YouGroup.test.tsx). Only Date is faked; timers stay real for the waits.
vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-28T12:00:00Z'));
});
afterAll(() => {
  vi.useRealTimers();
});
afterEach(resetHarness);

// pending proposals' stateHashes, as the status names them
const HASH_A = 'aaaaPendingStateHashA0000000000000000000000';
const HASH_B = 'bbbbPendingStateHashB0000000000000000000000';
const HASH_C = 'ccccPendingStateHashC0000000000000000000000';
// the superseded offer as main shows it: each revocation and consequence, the checks' warnings, and the digest naming them
const OFFER_LINES = ['revoke the step-up key k1 of device b1 of b@example.com: it was revoked before the recovery', 'its channel key k2 is revoked with it'];
const OFFER_WARNING = 'device 7Hq2xVb9 of owner@example.com (stepUpKid0001) was revoked on the branch the recovery discarded, and this state doesn’t revoke it';
const DIGEST_A = 'offerDigestA000000000000000000000000000000';
const DIGEST_B = 'offerDigestB000000000000000000000000000000';
const offerOf = (offer: Partial<NonNullable<Signer['offer']>>): Signer['offer'] => ({ superseded: 2, lines: OFFER_LINES, warnings: [OFFER_WARNING], withheld: [], digest: DIGEST_A, ...offer });

describe('Settings › Org: this Mac as the org’s signer (M3)', () => {
  it('a marked device not yet a root: its fingerprint and id beside the root add command; a root signs; no signer lines signed out', async () => {
    renderSection(signing({}));
    const signer = await found('Signer');
    expect(within(signer).getByText('Make this Mac a root: run')).toBeTruthy();
    // The id after `--`: a base64url id may start with '-', which the admin's option parser would take for an option.
    expect(within(signer).getByText(`deployment admin root add -- ${DEVICE}`).className).toContain('font-mono');
    expect(within(signer).getByText(new RegExp(FINGERPRINT))).toBeTruthy();
    expect(accessibleText(signer)).toContain(FINGERPRINT); // at rest: what to verify before a trust change (the word cut)
    expect(within(signer).queryByRole('button')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull(); // a marked, listed device is offered no new keys

    emit(signing(ROOT));
    // the word cut (G183): a root that signs has no Signer row; This Mac's chip says it
    expect(screen.queryByRole('group', { name: 'Signer' })).toBeNull();
    expect(within(row('This Mac')).getByText('signs')).toBeTruthy();
    expect(screen.queryByText(/root add/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Re-sign now' })).toBeNull(); // not due

    emit(signing(ROOT, { session: 'signed-out' }));
    expect(screen.queryByRole('group', { name: 'Signer' })).toBeNull();
  });

  it('a request to renew lands on Re-sign now once the rest of the Org settings have loaded, without signing', async () => {
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {});
    try {
      useLayout.getState().openSettings('org', 'resign');
      renderSection(signing({ ...ROOT, due: true, ageDays: 31 }));
      const button = await screen.findByRole('button', { name: 'Re-sign now' });
      await vi.waitFor(() => expect(scroll.mock.contexts).toContain(button));
      expect(sent('org.resign')).toEqual([]);
    } finally {
      scroll.mockRestore();
      useLayout.getState().closeSettings();
    }
  });

  it('the quiet weekly line: the org state’s age with Re-sign now, and the sign’s outcome in one line', async () => {
    renderSection(signing({ ...ROOT, due: true, ageDays: 8 }), { 'org.resign': () => ({ ok: false, reason: 'hub', detail: '503' }) });
    const signer = await found('Signer'); // the weekly line brings the row back (the word cut, G183)
    expect(within(signer).queryByText('This Mac signs the org state.')).toBeNull();
    expect(within(row('This Mac')).getByText('signs')).toBeTruthy();
    const line = within(signer).getByText('Org state is 8 days old');
    expect(line.className).not.toContain('text-warning'); // a quiet line, not a banner
    fireEvent.click(within(signer).getByRole('button', { name: 'Re-sign now' }));
    await vi.waitFor(() => expect(sent('org.resign')).toEqual([undefined]));
    expect((await within(await found('Signer')).findByRole('alert')).textContent).toBe('Not signed · The hub didn’t take it. · 503');
  });

  it('Revoke again shows the whole closure, the warnings and the withheld before it signs; Cancel sends nothing; a changed offer closes the sheet', async () => {
    const withheld = 'device 7Hq2xVb9 of owner@example.com (stepUpKid0001)';
    renderSection(signing({ ...ROOT, offer: offerOf({ withheld: [withheld] }) }), { 'org.revokeSuperseded': () => ({ ok: false, reason: 'stale', detail: 'the revocations changed since they were shown: nothing was signed' }) });
    fireEvent.click(within(await found('Revocations')).getByRole('button', { name: 'Revoke again…' }));
    let sheet = await screen.findByRole('dialog', { name: 'Sign these revocations?' });
    for (const line of OFFER_LINES) expect(within(sheet).getByText(line)).toBeTruthy();
    expect(within(sheet).getByText(`Warning: ${OFFER_WARNING}`)).toBeTruthy();
    expect(within(sheet).getByText((text) => text.startsWith(`Not offered: ${withheld}.`))).toBeTruthy();
    expect(sent('org.revokeSuperseded')).toEqual([]);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent('org.revokeSuperseded')).toEqual([]);

    // The offer changes while the sheet is open: it closes, so no confirmation reaches other words.
    fireEvent.click(within(row('Revocations')).getByRole('button', { name: 'Revoke again…' }));
    await screen.findByRole('dialog', { name: 'Sign these revocations?' });
    emit(signing({ ...ROOT, offer: offerOf({ lines: OFFER_LINES.slice(0, 1), digest: DIGEST_B }) }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Main refuses a confirmation of words it no longer holds: the line says so.
    fireEvent.click(within(row('Revocations')).getByRole('button', { name: 'Revoke again…' }));
    sheet = await screen.findByRole('dialog', { name: 'Sign these revocations?' });
    expect(within(sheet).queryByText(OFFER_LINES[1])).toBeNull();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Sign' }));
    await vi.waitFor(() => expect(sent('org.revokeSuperseded')).toEqual([{ offer: DIGEST_B }]));
    expect((await within(await found('Signer')).findByRole('alert')).textContent).toContain('What would be signed changed since it was shown.');
  });

  it('pending-fork: Discard behind a confirmation with the fork warning; Cancel sends nothing; Discard sends it confirmed', async () => {
    renderSection(signing({ ...ROOT, pending: { version: 13, hash: HASH_A, fork: true, exposed: true, refused: null, delegation: null, held: false } }), {
      'org.discardPending': () => ({ ok: true, unsent: false, hubVersion: 13, forkAt: 13 }),
    });
    const pending = await found('Pending');
    expect(within(pending).getByText('Version 13 conflicts with another version 13 at the hub: a fork.').className).toContain('text-warning');
    fireEvent.click(within(pending).getByRole('button', { name: 'Discard…' }));
    let sheet = await screen.findByRole('dialog', { name: 'Discard version 13?' });
    expect(within(sheet).getByText('The hub holds another version 13: a fork.')).toBeTruthy();
    expect(within(sheet).getByText(/A later sign may make another successor of version 12, which a hub or machine that kept these bytes could show as a fork/)).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent('org.discardPending')).toEqual([]);

    fireEvent.click(within(row('Pending')).getByRole('button', { name: 'Discard…' }));
    sheet = await screen.findByRole('dialog', { name: 'Discard version 13?' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Discard' }));
    await vi.waitFor(() => expect(sent('org.discardPending')).toEqual([{ confirmed: true, hash: HASH_A }]));
    expect(await within(await found('Signer')).findByText('Discarded version 13. The hub holds another version 13 (a fork); its head is version 13.')).toBeTruthy();
  });

  it('a refused slot that isn’t a fork offers Discard too; a never-sent one is worded so; a slot merely waiting offers none', async () => {
    renderSection(signing({ ...ROOT, pending: { version: 13, hash: HASH_A, fork: false, exposed: true, refused: 'key-purged', delegation: null, held: false } }), {
      'org.discardPending': () => ({ ok: true, unsent: true, hubVersion: 12 }),
    });
    expect(within(await found('Pending')).getByText('The hub refused version 13 · key-purged')).toBeTruthy();
    fireEvent.click(within(row('Pending')).getByRole('button', { name: 'Discard…' }));
    let sheet = await screen.findByRole('dialog', { name: 'Discard version 13?' });
    expect(within(sheet).getByText('Version 13 isn’t at the hub.')).toBeTruthy();
    expect(within(sheet).getByText(/could show as a fork: discard it only once you know why the hub refused it/)).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    emit(signing({ ...ROOT, pending: { version: 13, hash: HASH_B, fork: false, exposed: false, refused: 'key-purged', delegation: null, held: false } }));
    fireEvent.click(within(row('Pending')).getByRole('button', { name: 'Discard…' }));
    sheet = await screen.findByRole('dialog', { name: 'Discard version 13?' });
    expect(within(sheet).getByText('Version 13 was never sent: nothing was posted, so nothing can show it as a fork.')).toBeTruthy();
    expect(within(sheet).queryByText(/A later sign/)).toBeNull();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Discard' }));
    expect(await within(await found('Signer')).findByText('Discarded version 13. It was never sent.')).toBeTruthy();

    emit(signing({ ...ROOT, pending: { version: 14, hash: HASH_C, fork: false, exposed: true, refused: null, delegation: null, held: false } }));
    expect(within(row('Pending')).getByText('Version 14 is signed and waits for the hub.')).toBeTruthy();
    expect(within(row('Pending')).queryByRole('button')).toBeNull();
  });

  it('signing: the problem in words, a successor sent before the damage named; Reset behind its confirmation', async () => {
    renderSection(signing(ROOT, { problem: 'signing' }));
    const problem = await found('Problem');
    expect(within(problem).getByText(/signs nothing until you reset it/)).toBeTruthy();
    expect(within(problem).getByText(/sent before the damage could still surface as a fork/)).toBeTruthy();
    fireEvent.click(within(problem).getByRole('button', { name: 'Reset…' }));
    let sheet = await screen.findByRole('dialog', { name: 'Reset the signing record?' });
    expect(within(sheet).getByText(/could still surface as a fork/)).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent('org.resetSigning')).toEqual([]);
    fireEvent.click(within(row('Problem')).getByRole('button', { name: 'Reset…' }));
    sheet = await screen.findByRole('dialog', { name: 'Reset the signing record?' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Reset' }));
    await vi.waitFor(() => expect(sent('org.resetSigning')).toEqual([{ confirmed: true }]));
    // another problem carries no Reset
    emit(signing(ROOT, { problem: 'rollback' }));
    expect(within(row('Problem')).queryByRole('button')).toBeNull();
  });

  it('an open Discard confirmation closes when its proposal settles, and when another replaces it: the old hash is never sent', async () => {
    const fork = { version: 13, hash: HASH_A, fork: true, exposed: true, refused: null, delegation: null, held: false };
    renderSection(signing({ ...ROOT, pending: fork }));
    fireEvent.click(within(await found('Pending')).getByRole('button', { name: 'Discard…' }));
    await screen.findByRole('dialog', { name: 'Discard version 13?' });
    emit(signing({ ...ROOT, pending: null })); // settled while the owner read the sheet
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    emit(signing({ ...ROOT, pending: fork }));
    fireEvent.click(within(row('Pending')).getByRole('button', { name: 'Discard…' }));
    await screen.findByRole('dialog', { name: 'Discard version 13?' });
    // Another proposal at the same version replaces it (discarded elsewhere, signed again): the sheet was for A.
    emit(signing({ ...ROOT, pending: { ...fork, hash: HASH_B, refused: 'key-purged', fork: false } }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // An unrelated status change leaves an open sheet for the slot it names.
    fireEvent.click(within(row('Pending')).getByRole('button', { name: 'Discard…' }));
    const sheet = await screen.findByRole('dialog', { name: 'Discard version 13?' });
    emit(signing({ ...ROOT, ageDays: 4, pending: { ...fork, hash: HASH_B, refused: 'key-purged', fork: false } }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Discard' }));
    await vi.waitFor(() => expect(sent('org.discardPending')).toEqual([{ confirmed: true, hash: HASH_B }]));
  });
});
