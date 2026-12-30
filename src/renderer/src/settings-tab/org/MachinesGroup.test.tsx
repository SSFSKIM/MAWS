// P5 O8 M4a and M4b: the Org page's Machines group (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, *Machines in
// M4a*, M4b's "At its end" and the renderer's "Proves"): each machine with its owners by name and whether it is up (the
// renderer's `useMachines` store, which `machines.changed` feeds through `connectShell`, not the view: a link drops with
// no new head). M4b: while this Mac may sign, Owners…, Re-enroll… and Drop… on each attended machine (no Drop for this
// Mac's own) and Enroll a machine…; Grant… where `mayGrant` says, whatever `maySign` says (Fork B); a certified
// machine's owners are its delegation's; each machine's rights from `org.grants.view`, read when its row opens and at
// `org.grants.changed`, never at each `org.changed`; a dropped machine's hub row left behind, with Retry. The word cut
// (G171, G173 to G176, G178): Up is a dot named Up, the key waits behind a chevron, the actions are one "…" menu, rights
// read in the page's words, no line for a machine nobody holds rights on, and Enroll a machine… ends the group alone.
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { DropRetryResult, GrantsView, OrgView } from '@shared/ipc/schema/org';
import { useLayout } from '../../stores/layout';
import { useMachines } from '../../stores/machines';
import { useUpkeep } from '../../stores/upkeep';
import { accessibleText } from '../../test-support/accessible-text';
import { TEST_MACHINE } from '../../../../../test/support/machine';
import { ANA, BEN, CAT, ME, MINI, ROOT, VIEW, VM, emit, emitGrants, found, grantsOf, group, renderSection, resetHarness, row, sent, signing, viewWith, foot, findFoot, menuItems } from './test-support';

vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-28T12:00:00Z'));
});
afterAll(() => {
  vi.useRealTimers();
});
afterEach(resetHarness);

const linked = (ref: MachineState['ref'], state: MachineState['state']): MachineState => ({ ref, name: 'ignored', local: false, state, since: '2026-10-28T11:00:00.000Z', generation: 1 });
// What `connectShell` does with each `machines.changed`: the whole list into the store.
const machinesChanged = (machines: MachineState[]) => act(() => useMachines.getState().applyRoster(machines));

type Machine = OrgView['machines'][number];
const machine = (patch: Partial<Machine> & Pick<Machine, 'name' | 'ref'>): Machine => ({ owners: [ME], keyId: `${patch.name}Kid`, certified: false, delegation: null, mayGrant: false, ...patch });
const THIS_MAC = machine({ name: 'this-mbp', ref: TEST_MACHINE });
const CI_VM = machine({ name: 'ci-vm-7', ref: 'CiVmRef0000000000007', owners: [ANA], certified: true, delegation: 'dlg-ci' });
// A machine's actions, in its row's "…" menu (none drawn when none is offered).
const actions = async (label: string) => (within(row(label)).queryByRole('button', { name: `Actions for ${label}` }) === null ? [] : menuItems(row(label), `Actions for ${label}`));
const footButtons = () => within(foot('enroll')).queryAllByRole('button').map((b) => b.textContent);
const notSigning = { root: false, maySign: false } as const;

describe('Settings › Org: Machines (M4a)', () => {
  it('what is wrong with a machine follows machines.changed while the org version stays the same, and nothing is said where nothing is', async () => {
    renderSection(signing(ROOT));
    await found('mini');
    expect(within(row('mini')).getByText('Not connected')).toBeTruthy(); // the roster names it not yet
    const reads = sent('org.view').length;
    machinesChanged([linked(MINI, 'connecting'), linked(VM, 'up')]);
    expect(within(row('mini')).getByText('Connecting…')).toBeTruthy();
    expect(row('build-vm').querySelector('[data-machine-state]')).toBeNull();
    machinesChanged([linked(MINI, 'up'), linked(VM, 'down')]);
    expect(row('mini').querySelector('[data-machine-state]')).toBeNull();
    expect(row('build-vm').querySelector('[data-machine-state]')?.textContent).toMatch(/^(Doesn’t answer|Reconnecting…)$/);
    fireEvent.click(within(row('mini')).getByRole('button', { name: 'mini' })); // its name leads to its page
    expect(useLayout.getState().destination).toEqual({ kind: 'machine', ref: MINI });
    expect(sent('org.view')).toHaveLength(reads); // no new view: the version is the same
    expect(within(row('Org state')).getByText(/^Version 12 /)).toBeTruthy();

    // and a new head leaves the up state where the store has it
    emit(signing(ROOT, { head: { version: 13, issued: new Date().toISOString() } }));
    await vi.waitFor(() => expect(sent('org.view')).toHaveLength(reads + 1));
    expect(row('mini').querySelector('[data-machine-state]')).toBeNull();
  });
});

// RW11 H5: main's offers, and the question the machine's page asks too.
describe('Settings › Org: a machine’s MAWS updated from its row', () => {
  const FROM = { version: '1.21.3', commit: '0f1e2d3c4b5a' };
  const TO = { version: '1.24.0', commit: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678' };
  const way = { by: 'ssh', host: 'mini' } as const;
  afterEach(() => useUpkeep.setState({ offers: [], runs: [] }));

  it('Update MAWS… is there while main offers it over SSH, asks before anything is begun, and says beside the row why it can’t ask', async () => {
    let answer: unknown = { answered: false, why: 'unread' };
    renderSection(signing(ROOT), { 'ssh.upkeep.ask': () => answer });
    await found('mini');
    machinesChanged([linked(MINI, 'up'), linked(VM, 'up')]);
    expect(within(row('mini')).queryByRole('button', { name: 'Update MAWS…' })).toBeNull();
    act(() => useUpkeep.setState({ offers: [{ machine: MINI, update: { from: FROM, to: TO, way }, look: null }, { machine: VM, update: { from: FROM, to: TO, way: { by: 'there' } }, look: null }] }));
    expect(within(row('build-vm')).queryByRole('button', { name: 'Update MAWS…' })).toBeNull(); // a press there helps nothing
    fireEvent.click(within(row('mini')).getByRole('button', { name: 'Update MAWS…' }));
    expect(await within(row('mini')).findByText('What this needs to know of mini isn’t read yet. Try again in a moment.')).toBeTruthy();
    answer = { answered: true, question: 'q1', facts: { from: FROM, to: TO, way, ends: null, asOf: '2026-10-28T11:59:00.000Z' } };
    fireEvent.click(within(row('mini')).getByRole('button', { name: 'Update MAWS…' }));
    expect(await screen.findByRole('dialog', { name: 'Update MAWS on mini?' })).toBeTruthy();
    expect([sent('ssh.add.start'), sent('ssh.upkeep.begin')]).toEqual([[], []]);
  });

  it('a machine being updated says so beside its name', async () => {
    renderSection(signing(ROOT));
    await found('mini');
    for (const state of ['down', 'connecting', 'reconnecting'] as const) {
      machinesChanged([{ ...linked(MINI, state), since: '2026-10-28T11:59:58.000Z', upkeep: { act: 'update', at: '2026-10-28T11:58:00.000Z', to: TO, stands: 'going', build: null, quiet: null, until: null } }]);
      expect(row('mini').querySelector('[data-machine-state]')?.textContent, state).toBe('Being updated');
    }
  });
});

describe('Settings › Org: Machines’ actions and rights (M4b)', () => {
  it('while this Mac may sign: Owners…, Re-enroll… and Drop… on each attended machine, no Drop for this Mac’s own, none on a certified one, and Enroll a machine…', async () => {
    renderSection(signing(ROOT), { 'org.view': () => viewWith({ machines: [...VIEW.machines, THIS_MAC, CI_VM] }) });
    await found('ci-vm-7');
    expect(await actions('mini')).toEqual(['Owners…', 'Re-enroll…', 'Drop…']);
    expect(await actions('build-vm')).toEqual(['Owners…', 'Re-enroll…', 'Drop…']);
    expect(await actions('this-mbp')).toEqual(['Owners…', 'Re-enroll…']); // it leaves through `mawsd endpoint unenroll` on it
    expect(within(row('this-mbp')).getByText('this Mac')).toBeTruthy();
    expect(await actions('ci-vm-7')).toEqual([]);
    expect(within(row('ci-vm-7')).getByText('Owned by Ana')).toBeTruthy();
    expect(within(row('ci-vm-7')).getByText('Via delegation dlg-ci')).toBeTruthy(); // the word cut (G176)
    expect(footButtons()).toEqual(['Enroll a machine…']);
    expect(screen.queryByRole('group', { name: 'Enroll a machine' })).toBeNull(); // the button alone, with no label (G178)
  });

  it('without maySign the org-state actions are read-only, the page’s top line saying why; Grant… follows mayGrant whatever maySign says', async () => {
    renderSection(signing(notSigning), { 'org.view': () => viewWith({ maySign: false, machines: [machine({ name: 'mini', ref: MINI, mayGrant: true }), machine({ name: 'build-vm', ref: VM, owners: 'org' })] }) });
    await found('build-vm');
    expect(await actions('mini')).toEqual(['Grant…']); // an owner who isn't a root grants on their own machine (Fork B)
    expect(await actions('build-vm')).toEqual([]);
    // the word cut (G170): no Enroll line of its own; the page's one line says who signs
    expect(document.querySelector('[data-org-enroll]')).toBeNull();
    expect(screen.getByText('View only: owner@example.com signs changes')).toBeTruthy();
    expect(accessibleText(await group('machines'))).not.toContain('This Mac can’t sign');

    // a member who isn't an admin reads the same line, and no Enroll words of their own
    resetHarness();
    renderSection(signing(notSigning), { 'org.view': () => viewWith({ maySign: false, members: VIEW.members.map((m) => (m.you ? { ...m, role: 'member' as const } : m)) }) });
    await found('mini');
    expect(document.querySelector('[data-org-enroll]')).toBeNull();
    expect(screen.getByText('View only: owner@example.com signs changes')).toBeTruthy();

    // one able to sign who isn't an admin is told who enrolls
    resetHarness();
    renderSection(signing(ROOT), { 'org.view': () => viewWith({ members: VIEW.members.map((m) => (m.you ? { ...m, role: 'member' as const } : m)) }) });
    expect(within(await findFoot('enroll')).getByText('An admin enrolls machines from their Org page.')).toBeTruthy();
  });

  it('each row lists who holds a grant and their rights, from org.grants.view read once when the row opens, again at its org.grants.changed, never at org.changed', async () => {
    let answer: GrantsView = grantsOf(MINI, {
      grants: [
        { member: BEN, rights: ['spawn', 'shell'], version: 3, state: 'on-machine' },
        { member: CAT, rights: ['machine-admin'], version: 2, state: 'pending' },
        { member: ANA, rights: ['spawn'], version: 5, state: 'refused', reason: 'not-newer' },
        { member: 'ffffffffffffffffffffffffffffffff', rights: [], version: 4, state: 'refused', reason: 'not-held' },
      ],
    });
    renderSection(signing(ROOT), {
      'org.view': () => viewWith({ machines: [machine({ name: 'mini', ref: MINI, mayGrant: true }), machine({ name: 'build-vm', ref: VM, owners: 'org' })] }),
      'org.grants.view': (input: { ref: string }) => (input.ref === MINI ? answer : grantsOf(input.ref)),
    });
    const mini = await found('mini');
    // the word cut (G174): the rights in the page's words
    expect(await within(mini).findByText('sessions and terminal')).toBeTruthy();
    const line = (name: string) => within(row('mini')).getByText(name).closest('[data-org-grant]') as HTMLElement;
    expect(within(line('Ben')).getByText('sessions and terminal')).toBeTruthy();
    expect(within(line('Cat')).getByText('connectors')).toBeTruthy();
    expect(within(line('Cat')).getByText('Not yet on mini')).toBeTruthy();
    expect(within(line('Ana')).getByText('Another device changed this grant: sign again')).toBeTruthy();
    expect(within(line('Ana')).getByRole('button', { name: 'Sign again…' })).toBeTruthy();
    expect(within(line('a former member')).getByText('every right withdrawn')).toBeTruthy();
    expect(within(line('a former member')).getByText('mini refused it: it no longer holds the key this grant names. Sign again')).toBeTruthy();
    expect(within(line('a former member')).getByText('not-held')).toBeTruthy(); // the code, beside its line
    expect(accessibleText(row('build-vm'))).not.toContain('Only its owners have rights on it'); // nobody granted: no line (G175)
    expect(sent('org.grants.view')).toEqual([{ ref: MINI }, { ref: VM }]);

    // a new head reads the view again, never a machine's ledger
    emit(signing(ROOT, { head: { version: 13, issued: new Date().toISOString() } }));
    await vi.waitFor(() => expect(sent('org.view')).toHaveLength(2));
    expect(sent('org.grants.view')).toHaveLength(2);

    // mini's grants moved (a delivery's outcome): its row alone reads them again
    answer = grantsOf(MINI, { grants: [{ member: CAT, rights: ['machine-admin'], version: 2, state: 'on-machine' }] });
    emitGrants(MINI);
    await vi.waitFor(() => expect(within(row('mini')).queryByText('Not yet on mini')).toBeNull());
    expect(sent('org.grants.view')).toEqual([{ ref: MINI }, { ref: VM }, { ref: MINI }]);
    expect(within(row('mini')).queryByText('Ben')).toBeNull();
  });

  it('a row’s read answered once its sign-in has ended draws nothing, and the next sign-in reads again', async () => {
    let release: (view: GrantsView) => void = () => {};
    let held = true;
    renderSection(signing(ROOT), {
      'org.view': () => viewWith({ machines: [machine({ name: 'mini', ref: MINI })] }),
      'org.grants.view': (input: { ref: string }) => (held ? new Promise<GrantsView>((resolve) => (release = resolve)) : grantsOf(input.ref, { grants: [{ member: CAT, rights: ['shell'], version: 1, state: 'on-machine' }] })),
    });
    await found('mini');
    await vi.waitFor(() => expect(sent('org.grants.view')).toHaveLength(1));
    emit(signing(ROOT, { session: 'signed-out' })); // the read is still out
    await act(async () => release(grantsOf(MINI, { grants: [{ member: BEN, rights: ['spawn'], version: 1, state: 'on-machine' }] })));
    expect(within(row('mini')).queryByText('Ben')).toBeNull();
    expect(sent('org.grants.view')).toHaveLength(1); // nothing is read while signed out

    held = false;
    emit(signing(ROOT));
    expect(await within(row('mini')).findByText('Cat')).toBeTruthy();
    expect(sent('org.grants.view')).toHaveLength(2);

    // signed out and in again as the same member and device: what the last sign-in read is gone until the new read lands
    held = true;
    emit(signing(ROOT, { session: 'signed-out' }));
    emit(signing(ROOT));
    await vi.waitFor(() => expect(sent('org.grants.view')).toHaveLength(3));
    expect(within(row('mini')).queryByText('Cat')).toBeNull();
    await act(async () => release(grantsOf(MINI, { grants: [{ member: BEN, rights: ['spawn'], version: 2, state: 'on-machine' }] })));
    expect(within(row('mini')).getByText('Ben')).toBeTruthy();
  });

  it('a dropped machine whose hub row is still listed reads “Signed. The hub still lists <name>: Retry”, and Retry sends the route alone', async () => {
    let answer: DropRetryResult = { ok: false, reason: 'hub', detail: 'the hub was not reached: offline' };
    renderSection(signing(ROOT, { hubRowsLeft: [{ name: 'old-render', ref: 'OldRenderRef00000009' }] }), { 'org.drop.retry': () => answer });
    const left = await found('old-render');
    expect(within(left).getByText('Signed. The hub still lists old-render:')).toBeTruthy();
    fireEvent.click(within(left).getByRole('button', { name: 'Retry' }));
    await vi.waitFor(() => expect(sent('org.drop.retry')).toEqual([{ name: 'old-render' }]));
    expect((await within(left).findByRole('alert')).textContent).toBe('Not deleted · Couldn’t reach the hub. · the hub was not reached: offline');
    expect(sent('org.change')).toEqual([]); // Retry signs nothing

    answer = { ok: true };
    fireEvent.click(within(left).getByRole('button', { name: 'Retry' }));
    await vi.waitFor(() => expect(sent('org.drop.retry')).toHaveLength(2));
    await vi.waitFor(() => expect(within(left).queryByRole('alert')).toBeNull());
    emit(signing(ROOT, { hubRowsLeft: [] })); // main's status drops the row
    expect(screen.queryByRole('group', { name: 'old-render' })).toBeNull();
  });
});
