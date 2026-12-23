// P5 O8 M4a: the Org page's People group (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M4a's "At its end",
// "The rule the page states" and "Read-only, and refusals"): each member with email, role and devices, the roots marked;
// while this Mac may sign, the changes it offers, never one that refuses for yourself; read-only otherwise, with the
// roots' emails; and the later-device rule in place of Pair a device. A sheet open when this Mac loses the right to sign
// withdraws what would sign, and an operation already in flight keeps its answer in view. The word cut (G160, G162,
// G163, G165, G166, G170): a device's id is its kind's tooltip; a person's and a device's actions are each one "…" menu;
// the later-device rule is not stated; the read-only rule is the page's one line at its top.
import { fireEvent, screen, within } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { OrgChange, PreviewResult } from '@shared/ipc/schema/org';
import { accessibleText } from '../../test-support/accessible-text';
import { ANA_MAC, BEN, DEVICE, MY_OTHER_MAC, ROOT, choose, emit, found, group, menuItems, renderSection, resetHarness, row, sent, signing } from './test-support';

vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-28T12:00:00Z'));
});
afterAll(() => {
  vi.useRealTimers();
});
afterEach(resetHarness);

const buttons = (label: string) => within(row(label)).queryAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);
// A device's line by its id, which is its kind's accessible description (the word cut, G160): the kind word that takes
// Tab, described by the id's first 8.
const describedBy = (el: Element) => (el.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim();
const device = (label: string, id: string) =>
  [...row(label).querySelectorAll<HTMLElement>('[data-org-device] [tabindex="0"][aria-describedby]')].find((kind) => describedBy(kind) === id.slice(0, 8))!.closest('[data-org-device]') as HTMLElement;
const deviceMenu = (id: string) => `Actions for Mac ${id.slice(0, 8)}`;

describe('Settings › Org: People (M4a)', () => {
  it('read-only without maySign: nothing offered, the rule in words with the roots’ emails at the page’s top', async () => {
    renderSection(signing({ root: true, maySign: false }));
    const people = await group('people');
    expect(await screen.findByText('View only: owner@example.com signs changes')).toBeTruthy(); // the word cut (G170)
    expect(people.contains(screen.getByText('View only: owner@example.com signs changes'))).toBe(false);
    expect(accessibleText(people)).not.toContain('Only a root signs org changes.');
    expect(within(people).queryAllByRole('button')).toEqual([]);

    // signed in and able to sign: the changes come back
    emit(signing(ROOT));
    expect(await within(people).findByRole('button', { name: 'Add person…' })).toBeTruthy();
    expect(screen.queryByText(/^View only/)).toBeNull();
  });

  it('while this Mac signs: each member’s changes, none that would refuse for yourself or this Mac', async () => {
    renderSection(signing(ROOT));
    await group('people');
    await within(row('Owner')).findByRole('button', { name: 'Actions for Owner' });
    // the word cut (G162, G163): each person's actions are one "…" menu, each device's one on its line
    // yourself: no Remove person or role change (another admin changes your role); this Mac's own device isn't removed
    // here, your other Mac is; your other Mac becomes a root (you're an admin, it's a Mac); you pair your own devices
    expect(buttons('Owner')).toEqual(['Actions for Owner', deviceMenu(MY_OTHER_MAC), 'Pair a device…']);
    expect(await menuItems(row('Owner'), 'Actions for Owner')).toEqual(['Change email…']);
    expect(await menuItems(row('Owner'), deviceMenu(MY_OTHER_MAC))).toEqual(['Make a root…', 'Remove device…']);
    expect(within(device('Owner', DEVICE)).queryAllByRole('button')).toEqual([]);
    // an admin: demoted, an admin's Mac made a root
    expect(await menuItems(row('Ana'), 'Actions for Ana')).toEqual(['Make member…', 'Change email…', 'Remove person…']);
    expect(await menuItems(row('Ana'), deviceMenu(ANA_MAC))).toEqual(['Make a root…', 'Remove device…']);
    // a member: promoted; a member's device is never offered as a root
    expect(await menuItems(row('Ben'), 'Actions for Ben')).toEqual(['Make admin…', 'Change email…', 'Remove person…']);
    expect(buttons('Ben')).toEqual(['Actions for Ben', 'Actions for browser BenWebQ9']);
    expect(await menuItems(row('Ben'), 'Actions for browser BenWebQ9')).toEqual(['Remove device…']);
    // a member with no device: their first is paired from here
    expect(buttons('Cat')).toEqual(['Actions for Cat', 'Pair a device…']);
    expect(within(await group('people')).getByRole('button', { name: 'Add person…' })).toBeTruthy();
    expect(within(device('Ana', ANA_MAC)).getByRole('button', { name: deviceMenu(ANA_MAC) })).toBeTruthy();
  });
});

describe('Settings › Org: People when this Mac stops being able to sign (M4a)', () => {
  const ROLE: OrgChange = { kind: 'member.role', member: BEN, role: 'admin' };
  const previewed = (): PreviewResult => ({ ok: true, change: ROLE, lines: ['Make ben@example.com an admin'], warnings: [], digest: 'digest-role' });

  it('an open change sheet withdraws Sign once this Mac is no longer a root, and says why', async () => {
    renderSection(signing(ROOT), { 'org.preview': previewed });
    await group('people');
    await choose(await found('Ben'), 'Actions for Ben', 'Make admin…');
    const sheet = await screen.findByRole('dialog', { name: 'Make ben@example.com an admin?' });
    await within(sheet).findByRole('button', { name: 'Sign' });
    emit(signing({ root: false, maySign: false }));
    await vi.waitFor(() => expect(within(sheet).queryByRole('button', { name: 'Sign' })).toBeNull());
    expect(within(sheet).getByText('Only a root signs org changes.')).toBeTruthy();
    expect(within(sheet).getByText('Make ben@example.com an admin')).toBeTruthy(); // what was shown stays readable
    fireEvent.submit(sheet.querySelector('form')!); // Enter signs nothing either
    expect(sent('org.change')).toEqual([]);
  });
});
