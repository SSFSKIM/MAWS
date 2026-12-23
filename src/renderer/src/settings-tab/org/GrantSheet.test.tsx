// P5 O8 M4b: the grant sheets (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M4b's "Rights" and
// "Re-granting"). Grant… offers a person, then the rights, each with its line, preselected as the machine holds them; Save
// sends `org.grants.set` (withdraw: no rights) and main signs one grant behind one Touch ID. While main brings the machine
// up to date and asks, the sheet says so. Re-grant… shows each missing grant, then sends `org.grants.regrant` naming the
// list shown. Every refusal reads in its own words; an answer that comes after the sheet closed, or after the sign-in it
// opened under ended, lands nowhere.
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { GrantRegrantResult, GrantSetResult, GrantsView, OrgView } from '@shared/ipc/schema/org';
import { ANA, BEN, CAT, ME, MINI, ROOT, emit, found, grantsOf, renderSection, resetHarness, row, sent, signing, viewWith, choose } from './test-support';

vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-28T12:00:00Z'));
});
afterAll(() => {
  vi.useRealTimers();
});
afterEach(resetHarness);

type Machine = OrgView['machines'][number];
// mini as its owner (you, on a Mac that isn't a root) sees it: Ana an admin, Ben and Cat members
const MINE: Machine = { name: 'mini', ref: MINI, owners: [ME], keyId: 'miniKeyId0001', certified: false, delegation: null, mayGrant: true };
const notSigning = { root: false, maySign: false } as const;
const VIEWED = viewWith({ maySign: false, machines: [MINE] });
const MINIS = grantsOf(MINI, { grants: [{ member: BEN, rights: ['spawn'], version: 3, state: 'on-machine' }] });
const SAVING = 'Bringing mini up to date, then Touch ID shows the grant…';

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}
async function openGrant() {
  await choose(await found('mini'), 'Actions for mini', 'Grant…'); // its row's "…" menu (the word cut, G173)
  return screen.findByRole('dialog', { name: 'Rights on mini' });
}
const GRANT_BOXES = ['spawn', 'shell', 'machine-admin'] as const;
const box = (sheet: HTMLElement, right: string) => within(sheet).getByRole('checkbox', { name: new RegExp(`^${right} `) }) as HTMLInputElement;
const person = (sheet: HTMLElement) => within(sheet).getByRole('combobox', { name: 'Person' }) as HTMLSelectElement;

describe('Settings › Org: the grant sheet (M4b)', () => {
  it('a person, then the rights with their lines, preselected as held; Save sends the grant, says what it waits on while main works, and the row tells how it stands', async () => {
    const answer = deferred<GrantSetResult>();
    let reads = 0;
    renderSection(signing(notSigning), { 'org.view': () => VIEWED, 'org.grants.view': () => {
        reads += 1;
        return MINIS;
      }, 'org.grants.set': () => answer.promise });
    const sheet = await openGrant();
    await vi.waitFor(() => expect(reads).toBe(2)); // read as the row opened, and again as the sheet did
    // owners hold every right: you are offered no grant on your own machine
    expect(Array.from(person(sheet).options).map((o) => o.textContent)).toEqual(['Choose a person', 'Ana (ana@example.com)', 'Ben (ben@example.com)', 'Cat (cat@example.com)']);
    expect(within(sheet).getByText('Start sessions on it.')).toBeTruthy();
    expect(within(sheet).getByText('Open a terminal and forward ports on it, outside any session.')).toBeTruthy();
    expect(within(sheet).getByText('Connect, sign in and disconnect its connectors, and choose the connector tools its dashboards may use.')).toBeTruthy();
    expect(box(sheet, 'spawn').disabled).toBe(true); // no person yet

    fireEvent.change(person(sheet), { target: { value: BEN } });
    expect(box(sheet, 'spawn').checked).toBe(true); // as Ben holds it
    expect(box(sheet, 'shell').checked).toBe(false);
    const save = within(sheet).getByRole('button', { name: 'Save…' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true); // nothing changed yet
    fireEvent.click(box(sheet, 'shell'));
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await vi.waitFor(() => expect(sent('org.grants.set')).toEqual([{ ref: MINI, member: BEN, rights: ['spawn', 'shell'] }]));

    // main pushes the head, reads the ledger again and asks for Touch ID: the sheet says so, never a dead button
    expect(within(sheet).getByRole('status').textContent).toBe(SAVING);
    expect((within(sheet).getByRole('button', { name: 'Saving…' }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(sheet).queryByRole('button', { name: /cancel/i })).toBeNull(); // main offers no cancel for a grant: none is shown
    expect(within(sheet).getByRole('button', { name: 'Close' })).toBeTruthy(); // the sheet can still close
    expect(box(sheet, 'spawn').disabled).toBe(true);

    await act(async () => answer.resolve({ ok: true, version: 4, delivered: 'pending' }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(row('mini')).getByText('Signed grant version 4. Not yet on mini: this Mac keeps sending it until mini answers.')).toBeTruthy();
  });

  it('Sign again… on a refused grant opens the sheet on that person and those rights', async () => {
    renderSection(signing(notSigning), {
      'org.view': () => VIEWED,
      'org.grants.view': () => grantsOf(MINI, { grants: [{ member: CAT, rights: ['spawn', 'machine-admin'], version: 5, state: 'refused', reason: 'not-newer' }] }),
      'org.grants.set': () => ({ ok: true, version: 6, delivered: 'done' }) satisfies GrantSetResult,
    });
    fireEvent.click(await within(await found('mini')).findByRole('button', { name: 'Sign again…' }));
    const sheet = await screen.findByRole('dialog', { name: 'Rights on mini' });
    expect(person(sheet).value).toBe(CAT);
    expect(box(sheet, 'spawn').checked).toBe(true);
    expect(box(sheet, 'machine-admin').checked).toBe(true);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save…' })); // what the machine holds is its own word: sign again as shown
    await vi.waitFor(() => expect(sent('org.grants.set')).toEqual([{ ref: MINI, member: CAT, rights: ['spawn', 'machine-admin'] }]));
  });

  it('before the machine’s grants are first read, the sheet waits on them: no right to tick and no Save', async () => {
    const read = deferred<GrantsView>();
    renderSection(signing(notSigning), { 'org.view': () => VIEWED, 'org.grants.view': () => read.promise, 'org.grants.set': () => ({ ok: true, version: 4, delivered: 'done' }) satisfies GrantSetResult });
    const sheet = await openGrant();
    fireEvent.change(person(sheet), { target: { value: BEN } });
    expect(within(sheet).getByText('Reading mini’s grants…')).toBeTruthy();
    expect(GRANT_BOXES.map((right) => box(sheet, right).disabled)).toEqual([true, true, true]);
    const save = within(sheet).getByRole('button', { name: 'Save…' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.submit(save.form!); // Enter: nothing is sent either
    expect(sent('org.grants.set')).toEqual([]);
    await act(async () => read.resolve(MINIS));
    expect(within(sheet).queryByText('Reading mini’s grants…')).toBeNull();
    expect(box(sheet, 'spawn').checked).toBe(true); // as Ben holds it, once known
    expect(save.disabled).toBe(true); // nothing changed yet
  });

  it('a refused read of the grants says why in the row and the sheet, with Retry, and nothing signs until a read answers', async () => {
    let refuse = true;
    let reads = 0;
    renderSection(signing(notSigning), {
      'org.view': () => VIEWED,
      'org.grants.view': (input: { ref: string }) => {
        reads += 1;
        return refuse ? ({ ok: false, ref: input.ref, reason: 'signed-out' } satisfies GrantsView) : MINIS;
      },
      'org.grants.set': () => ({ ok: true, version: 4, delivered: 'done' }) satisfies GrantSetResult,
    });
    const UNREAD = 'mini’s grants can’t be read now. This Mac isn’t signed in to the org. Sign in under Org, then try again.';
    expect(await within(await found('mini')).findByText(UNREAD)).toBeTruthy();
    expect(within(row('mini')).getByRole('button', { name: 'Retry' })).toBeTruthy();
    const sheet = await openGrant();
    await vi.waitFor(() => expect(reads).toBe(2)); // read again as the sheet opened, refused again
    expect(within(sheet).getByText(UNREAD)).toBeTruthy();
    expect(within(sheet).queryByText('Reading mini’s grants…')).toBeNull(); // it says why, never that it is still reading
    fireEvent.change(person(sheet), { target: { value: BEN } });
    expect((within(sheet).getByRole('button', { name: 'Save…' }) as HTMLButtonElement).disabled).toBe(true);
    // Retry reads again, and the sheet recovers once a read answers
    refuse = false;
    fireEvent.click(within(sheet).getByRole('button', { name: 'Retry' }));
    await vi.waitFor(() => expect(box(sheet, 'spawn').checked).toBe(true));
    expect(reads).toBe(3);
    expect(within(sheet).queryByText(UNREAD)).toBeNull();
    fireEvent.click(box(sheet, 'shell'));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save…' }));
    await vi.waitFor(() => expect(sent('org.grants.set')).toEqual([{ ref: MINI, member: BEN, rights: ['spawn', 'shell'] }]));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(row('mini')).queryByText(UNREAD)).toBeNull();
  });

  it('no rights are sent only through Withdraw: a person who holds none can’t be sent none', async () => {
    renderSection(signing(notSigning), { 'org.view': () => VIEWED, 'org.grants.view': () => MINIS, 'org.grants.set': () => ({ ok: true, version: 4, delivered: 'done' }) satisfies GrantSetResult });
    const sheet = await openGrant();
    await vi.waitFor(() => expect(box(sheet, 'spawn').disabled).toBe(true)); // no person yet
    fireEvent.change(person(sheet), { target: { value: CAT } }); // Cat holds nothing on mini
    await vi.waitFor(() => expect(box(sheet, 'spawn').disabled).toBe(false));
    fireEvent.click(box(sheet, 'spawn'));
    fireEvent.click(box(sheet, 'spawn'));
    const save = within(sheet).getByRole('button', { name: 'Save…' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.submit(save.form!);
    expect(sent('org.grants.set')).toEqual([]);
    // Ben holds spawn: none for him is a withdrawal, under its own label
    fireEvent.change(person(sheet), { target: { value: BEN } });
    fireEvent.click(box(sheet, 'spawn'));
    expect(within(sheet).queryByRole('button', { name: 'Save…' })).toBeNull();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Withdraw…' }));
    await vi.waitFor(() => expect(sent('org.grants.set')).toEqual([{ ref: MINI, member: BEN, rights: [] }]));
  });

  it('a person no longer offered while the sheet is open is chosen no longer: the sheet never shows one person and sends another', async () => {
    let view = VIEWED;
    renderSection(signing(notSigning), { 'org.view': () => view, 'org.grants.view': () => MINIS, 'org.grants.set': () => ({ ok: true, version: 4, delivered: 'done' }) satisfies GrantSetResult });
    const sheet = await openGrant();
    fireEvent.change(person(sheet), { target: { value: CAT } });
    await vi.waitFor(() => expect(box(sheet, 'shell').disabled).toBe(false));
    fireEvent.click(box(sheet, 'shell'));
    // Cat is made a co-owner of mini: owners hold every right, so she is no longer offered
    const reads = sent('org.view').length;
    view = viewWith({ maySign: false, machines: [{ ...MINE, owners: [ME, CAT] }] });
    emit(signing(notSigning, { head: { version: 13, issued: new Date().toISOString() } }));
    await vi.waitFor(() => expect(sent('org.view').length).toBeGreaterThan(reads));
    await vi.waitFor(() => expect(within(sheet).getByText('The person chosen is no longer offered here. Choose a person again.')).toBeTruthy());
    expect(person(sheet).value).toBe('');
    expect(Array.from(person(sheet).options).map((o) => o.value)).toEqual(['', ANA, BEN]);
    expect(box(sheet, 'shell').checked).toBe(false);
    expect((within(sheet).getByRole('button', { name: 'Save…' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(person(sheet).form!);
    expect(sent('org.grants.set')).toEqual([]);
    // choosing again clears the line, and sends the person shown
    fireEvent.change(person(sheet), { target: { value: ANA } });
    expect(within(sheet).queryByText(/no longer offered/)).toBeNull();
    fireEvent.click(box(sheet, 'spawn'));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save…' }));
    await vi.waitFor(() => expect(sent('org.grants.set')).toEqual([{ ref: MINI, member: ANA, rights: ['spawn'] }]));
  });

  it('on an org-owned machine its admins are its owners; a former owner still holding a grant is offered, to withdraw it', async () => {
    const ORGS: Machine = { ...MINE, owners: 'org' };
    renderSection(signing(ROOT), { 'org.view': () => viewWith({ machines: [ORGS] }), 'org.grants.view': () => grantsOf(MINI, { grants: [{ member: ANA, rights: ['shell'], version: 2, state: 'on-machine' }] }) });
    const sheet = await openGrant();
    expect(Array.from(person(sheet).options).map((o) => o.value)).toEqual(['', ANA, BEN, CAT]); // you, an admin, are an owner; Ana keeps her grant
  });
});

describe('Settings › Org: the re-grant sheet (M4b)', () => {
  const MISSING = grantsOf(MINI, {
    missing: [
      { member: BEN, rights: ['spawn'], version: 3 },
      { member: CAT, rights: ['spawn', 'shell'], version: 2 },
    ],
    digest: 'missing-digest-1',
  });

  it('shows each missing grant, then re-grants the list shown, saying what it waits on while main works', async () => {
    const answer = deferred<GrantRegrantResult>();
    renderSection(signing(notSigning), { 'org.view': () => VIEWED, 'org.grants.view': () => MISSING, 'org.grants.regrant': () => answer.promise });
    fireEvent.click(await within(await found('mini')).findByRole('button', { name: 'Re-grant…' }));
    const sheet = await screen.findByRole('dialog', { name: 'Re-grant on mini?' });
    expect(within(sheet).getByText('Each is signed again for mini’s current key, under one Touch ID, and delivered:')).toBeTruthy();
    expect(within(sheet).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Ben: spawn', 'Cat: spawn and shell']);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Re-grant' }));
    await vi.waitFor(() => expect(sent('org.grants.regrant')).toEqual([{ ref: MINI, digest: 'missing-digest-1' }]));
    expect(within(sheet).getByRole('status').textContent).toBe(SAVING);
    expect((within(sheet).getByRole('button', { name: 'Saving…' }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(sheet).queryByRole('button', { name: 'Cancel' })).toBeNull();
    await act(async () =>
      answer.resolve({
        ok: true,
        results: [
          { member: BEN, version: 4, delivered: 'done' },
          { member: CAT, version: 3, delivered: 'pending' },
        ],
      }),
    );
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(row('mini')).getByText('Signed 2 grants again for mini.')).toBeTruthy();
  });
});
