// P5 O8 M4b: the enrollment sheet (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M4b's "Enroll a machine" and
// *The enrollment*): a name, or "Re-enroll <machine>" from its row; the code shown once, here only, with Copy and the line
// the machine runs; the wait, with the code's end; then the machine's name, ref and key id to compare; then the approval
// naming `{generation, digest}`. Every start refusal and every end has its own line; Cancel is always there.
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { formatClock } from '@shared/app/date-format';
import type { EnrollStartResult, OrgEnrollingStatus, SignResult } from '@shared/ipc/schema/org';
import { linuxInstall } from '@shared/machine/install-line';
import { observed, started as startedRun, type EnrollRun } from './EnrollSheet';
import { MINI, ROOT, emit, found, group, openNewEnrollment, renderSection, resetHarness, sent, signing, foot, choose, menuItems } from './test-support';

vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-28T12:00:00Z'));
});
afterAll(() => {
  vi.useRealTimers();
});
afterEach(() => {
  resetHarness();
  vi.restoreAllMocks();
});

const CODE = 'mawsenroll2.eyJodWIiOiJodHRwczovL2h1YiJ9-the-secret-k-within';
const EXPIRES = '2026-10-28T13:00:00.000Z';
const CANDIDATE = { name: 'gpu-box', ref: 'GpuBoxRef00000000011', keyId: 'gpuBoxKeyId0011', digest: 'candidateDigest0011' };
const enrolling = (patch: Partial<NonNullable<OrgEnrollingStatus>> = {}): OrgEnrollingStatus => ({ generation: 1, name: 'gpu-box', replace: null, expires: EXPIRES, candidate: null, problem: null, owner: 'sheet', beside: true, ended: null, ender: null, holder: null, ...patch });
const started: EnrollStartResult = { ok: true, code: CODE, expires: EXPIRES, generation: 1 };

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}
// board 934: Enroll a machine… opens the picker, whose Enroll with a code… is this sheet
async function openEnroll() {
  await group('machines');
  return openNewEnrollment();
}
const makeCode = (sheet: HTMLElement, name: string) => {
  fireEvent.change(within(sheet).getByRole('textbox', { name: 'Name' }), { target: { value: `  ${name} ` } });
  fireEvent.click(within(sheet).getByRole('button', { name: 'Make a code' }));
};

describe('Settings › Org: the enrollment sheet (M4b)', () => {
  it('pins the script and the pack to this app’s full commit, using the UTC day of the build', () => {
    const sha = 'a'.repeat(40);
    const line = linuxInstall({ sha, committedAt: '2026-12-30T00:01:02.000Z' });
    expect(line).toContain('/' + sha + '/scripts/install-mawsd.sh');
    expect(line).toContain('sh -s -- ' + sha + ' 2026-12-30');
  });

  it('a name, the code once with Copy and what the machine runs, the wait, then the name, ref and key id to compare; Approve names that candidate', async () => {
    const copied = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: copied }, configurable: true });
    const log = vi.spyOn(console, 'log');
    renderSection(signing(ROOT), { 'org.enroll.start': () => started, 'org.enroll.approve': () => ({ ok: true, version: 13 }) satisfies SignResult });
    const sheet = await openEnroll();
    expect((within(sheet).getByRole('button', { name: 'Make a code' }) as HTMLButtonElement).disabled).toBe(true); // a name first
    makeCode(sheet, 'gpu-box');
    await vi.waitFor(() => expect(sent('org.enroll.start')).toEqual([{ name: 'gpu-box' }]));
    emit(signing(ROOT, { enrolling: enrolling() }));

    // the code, once, in the sheet alone, with Copy; the command, its hidden prompt, --replace; the code's end
    const code = await within(sheet).findByText(CODE);
    expect(code.className).toContain('font-mono');
    expect(screen.getAllByText(CODE)).toHaveLength(1);
    expect(within(sheet).getByText(/Settings.*Org.*Enroll this Mac/)).toBeTruthy();
    const line = within(sheet).getByText(/^curl -fsSL .*\| sh/).textContent;
    fireEvent.click(within(sheet).getByRole('button', { name: 'Copy command' }));
    await vi.waitFor(() => expect(copied).toHaveBeenCalledWith(line));
    expect(line).not.toContain(CODE);
    expect(await within(sheet).findByRole('button', { name: 'Linux command copied' })).toBeTruthy();
    expect(within(sheet).getByText('Shown once, here only.')).toBeTruthy();
    expect(within(sheet).getByText(`The code works until ${formatClock(Date.parse(EXPIRES))}.`)).toBeTruthy();
    expect(within(sheet).getByText('Waiting for gpu-box to post its key…')).toBeTruthy();
    expect((within(sheet).getByRole('button', { name: 'Approve…' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Copy code' }));
    await vi.waitFor(() => expect(copied).toHaveBeenCalledWith(CODE));
    expect(await within(sheet).findByRole('button', { name: 'Copied' })).toBeTruthy();
    expect(await within(sheet).findByRole('button', { name: 'Copy command' })).toBeTruthy();

    // the machine posted its key: what to compare, and the code gone for good
    emit(signing(ROOT, { enrolling: enrolling({ candidate: CANDIDATE }) }));
    for (const value of [CANDIDATE.name, CANDIDATE.ref, CANDIDATE.keyId]) expect(within(sheet).getByText(value).className).toContain('font-mono');
    expect(within(sheet).getByText('Compare these with the window or terminal on the other machine. Approve only if all three match.')).toBeTruthy();
    expect(document.body.innerHTML).not.toContain(CODE);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Approve…' }));
    await vi.waitFor(() => expect(sent('org.enroll.approve')).toEqual([{ generation: 1, digest: CANDIDATE.digest }]));
    emit(signing(ROOT, { enrolling: null })); // listed: main's enrollment is done
    expect(await screen.findByText('Added. Waiting for gpu-box to answer…'), 'signed is not its end (RW11 H2)').toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent('org.enroll.cancel')).toEqual([]);
    expect(document.body.innerHTML).not.toContain(CODE);
    expect(log.mock.calls.flat().join(' ')).not.toContain(CODE);
  });

  it('Re-enroll from a row starts as “Re-enroll <machine>”, naming the machine it replaces; a running one shows on its row', async () => {
    renderSection(signing(ROOT), { 'org.enroll.start': () => started });
    await choose(await found('mini'), 'Actions for mini', 'Re-enroll…'); // its row's "…" menu (the word cut, G173)
    const sheet = await screen.findByRole('dialog', { name: 'Re-enroll mini' });
    expect(within(sheet).queryByRole('textbox')).toBeNull();
    expect(within(sheet).getByText('mini gets a new key. It stays the same machine, with the same owners and the same rights for others.')).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Make a code' }));
    await vi.waitFor(() => expect(sent('org.enroll.start')).toEqual([{ name: 'mini', replace: MINI }]));
    emit(signing(ROOT, { enrolling: enrolling({ name: 'mini', replace: MINI }) }));
    expect(await within(sheet).findByText(CODE)).toBeTruthy();
    expect(within(sheet).getByText('Waiting for mini to post its key…')).toBeTruthy();

    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel enrollment' }));
    await vi.waitFor(() => expect(sent('org.enroll.cancel')).toEqual([{ generation: 1 }]));

    // a page drawn while it runs: its line on the machine's row, and Show… takes it up without the code
    resetHarness();
    renderSection(signing(ROOT, { enrolling: enrolling({ name: 'mini', replace: MINI, generation: 4 }) }));
    const mini = await found('mini');
    expect(within(mini).getByText(/^Re-enrolling until /)).toBeTruthy();
    expect(await menuItems(mini, 'Actions for mini')).not.toContain('Re-enroll…');
    expect(within(foot('enroll')).getByRole('button', { name: 'Enroll a machine…' })).toBeTruthy(); // the new-machine row is free
    fireEvent.click(within(mini).getByRole('button', { name: 'Show…' }));
    const taken = await screen.findByRole('dialog', { name: 'Re-enroll mini' });
    expect(within(taken).getByText('The code was shown once, when it was made. For a new one, cancel and enroll again.')).toBeTruthy();
    emit(signing(ROOT, { enrolling: enrolling({ name: 'mini', replace: MINI, generation: 4, candidate: { ...CANDIDATE, name: 'mini', ref: MINI } }) }));
    fireEvent.click(within(taken).getByRole('button', { name: 'Approve…' }));
    await vi.waitFor(() => expect(sent('org.enroll.approve')).toEqual([{ generation: 4, digest: CANDIDATE.digest }]));
  });

  // The branch review's race (P2-1): two windows start the same name; the other's run shows before this start's answer.
  it('a start acts on no generation before its own answer: another window’s run of the same name is never approved nor cancelled by number', async () => {
    const answer = deferred<EnrollStartResult>();
    renderSection(signing(ROOT), { 'org.enroll.start': () => answer.promise });
    const sheet = await openEnroll();
    makeCode(sheet, 'gpu-box');
    await vi.waitFor(() => expect(sent('org.enroll.start')).toHaveLength(1));
    emit(signing(ROOT, { enrolling: enrolling({ generation: 1, candidate: CANDIDATE }) })); // the other window's run, its key posted
    await act(async () => {});
    expect(within(sheet).queryByText(CANDIDATE.ref)).toBeNull();
    expect((within(sheet).getByRole('button', { name: 'Approve…' }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => answer.resolve({ ok: false, reason: 'busy', detail: 'an enrollment is under way: cancel it first' }));
    expect(within(sheet).getByRole('alert').textContent).toContain('Another enrollment, pairing or sign-in is running.');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent('org.enroll.cancel')).toEqual([]);

    // closed before its answer came: only its own start, by the sender's null, never that run's number
    resetHarness();
    renderSection(signing(ROOT), { 'org.enroll.start': () => new Promise<EnrollStartResult>(() => {}) });
    const again = await openEnroll();
    makeCode(again, 'gpu-box');
    await vi.waitFor(() => expect(sent('org.enroll.start')).toHaveLength(1));
    emit(signing(ROOT, { enrolling: enrolling({ generation: 1 }) }));
    await act(async () => {});
    fireEvent.click(within(again).getByRole('button', { name: 'Cancel enrollment' }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent('org.enroll.cancel')).toEqual([{ generation: null }]);
  });
});

describe('the enrollment sheet’s run, at the state boundary (fix wave)', () => {
  const run = (patch: Partial<Extract<EnrollRun, { at: 'running' }>> = {}): EnrollRun => ({ at: 'running', owner: 'org/me/dev', generation: 3, token: 1, code: { value: CODE, expires: EXPIRES }, ...patch });
  const status = (patch: Partial<NonNullable<OrgEnrollingStatus>> = {}) => enrolling({ generation: 3, ...patch });

  it('drops the code once the machine posts its key, or the run ends with a problem', () => {
    expect(observed(run(), status(), 'org/me/dev')).toMatchObject({ at: 'running', code: { value: CODE } });
    expect(observed(run(), status({ candidate: CANDIDATE }), 'org/me/dev')).toMatchObject({ at: 'running', code: null });
    expect(observed(run(), status({ problem: 'expired' }), 'org/me/dev')).toMatchObject({ at: 'running', code: null });
  });

  it('ends for good when the run leaves the status, another takes its place, or the sign-in changes', () => {
    expect(observed(run(), null, 'org/me/dev')).toEqual({ at: 'ended', why: 'gone', generation: 3 });
    expect(observed(run(), status({ generation: 4 }), 'org/me/dev')).toEqual({ at: 'ended', why: 'gone', generation: 3 });
    expect(observed(run(), status(), null)).toEqual({ at: 'ended', why: 'signed-out', generation: 3 });
    expect(observed(run(), status(), 'org/someone-else/dev')).toEqual({ at: 'ended', why: 'signed-out', generation: 3 });
    const ended: EnrollRun = { at: 'ended', why: 'gone', generation: 3 };
    expect(observed(ended, status({ generation: 4 }), 'org/me/dev')).toBe(ended);
  });

  // Every start answers before another can begin (a run is latched only after its own answer), so a late answer can't
  // meet a later start through the sheet; the token fence stands behind that, pinned here.
  it('a start’s answer lands only on the start that sent it, while it still waits on it', () => {
    const second: EnrollRun = { at: 'starting', owner: 'org/me/dev', token: 2 };
    expect(startedRun(second, 1, { ok: true, code: 'mawsenroll2.the-first-start-s-code', expires: EXPIRES, generation: 1 })).toBe(second);
    expect(startedRun(second, 1, { ok: false, reason: 'busy' })).toBe(second);
    expect(startedRun(second, 2, { ok: false, reason: 'busy' })).toEqual({ at: 'choosing', refused: { ok: false, reason: 'busy' } });
    const ended: EnrollRun = { at: 'ended', why: 'gone', generation: 1 };
    expect(startedRun(ended, 2, started)).toBe(ended);
  });

  it('a start owns exactly the generation its answer names, and no run before it', () => {
    const starting: EnrollRun = { at: 'starting', owner: 'org/me/dev', token: 1 };
    // while its answer is out, no run is its own, whatever its name or generation
    for (const shown of [status({ generation: 2 }), status({ generation: 3 }), status({ generation: 3, name: 'other-box' }), status({ generation: 3, replace: MINI }), null]) {
      expect(observed(starting, shown, 'org/me/dev')).toBe(starting);
    }
    expect(observed(starting, null, null)).toEqual({ at: 'ended', why: 'signed-out', generation: null });
    // its answer latches the generation it names, with its code
    const answered = startedRun(starting, 1, { ...started, generation: 3 });
    expect(answered).toEqual({ at: 'running', owner: 'org/me/dev', generation: 3, token: 1, code: { value: CODE, expires: EXPIRES } });
    expect(observed(answered, status({ generation: 3 }), 'org/me/dev')).toBe(answered);
    // and no other: a run of the same name at another generation ends it, before or after
    expect(observed(answered, status({ generation: 4 }), 'org/me/dev')).toEqual({ at: 'ended', why: 'gone', generation: 3 });
    expect(observed(answered, status({ generation: 2 }), 'org/me/dev')).toEqual({ at: 'ended', why: 'gone', generation: 3 });
  });
});

// RW11 H3 (docs/doperpowers/specs/2026-12-30-rw11-h3-enrollment-design.md, "The app")
describe('Settings › Org: an enrollment beside what is in force (RW11 H3)', () => {
  const reenroll = async (answers: Parameters<typeof renderSection>[1]) => {
    renderSection(signing(ROOT), { 'org.enroll.start': () => started, ...answers });
    await choose(await found('mini'), 'Actions for mini', 'Re-enroll…');
    return screen.findByRole('dialog', { name: 'Re-enroll mini' });
  };
  const said = (sheet: HTMLElement, text: string | RegExp) => within(sheet).findByText(text);

  it('says before the code what a new key interrupts, and where a key someone else may have goes', async () => {
    for (const [effect, line] of [
      [{ effect: 'works' }, 'It keeps working under its old key until you approve the new one.'],
      [{ effect: 'stops', older: 'machine' }, /^It stops working when the code is used there, until you approve\. MAWS on it is older/],
      [{ effect: 'stops', older: 'hub' }, /The hub is older than this MAWS\.$/],
      [{ effect: 'unknown', silent: 'machine' }, /^MAWS can’t reach mini now\./],
    ] as const) {
      const sheet = await reenroll({ 'org.enroll.effect': () => effect });
      await said(sheet, line);
      await said(sheet, /drop the machine, and choose “Its key may be compromised”/);
      resetHarness();
    }
  });

  it('makes no code before it is known what that interrupts, and an older MAWS there is said to the end', async () => {
    let answer!: (effect: { effect: 'stops'; older: 'machine' }) => void;
    const sheet = await reenroll({ 'org.enroll.effect': () => new Promise((resolve) => (answer = resolve)) });
    const make = () => within(sheet).getByRole('button', { name: 'Make a code' }) as HTMLButtonElement;
    expect(make().disabled).toBe(true);
    answer({ effect: 'stops', older: 'machine' });
    await vi.waitFor(() => expect(make().disabled).toBe(false));
    fireEvent.click(make());
    await vi.waitFor(() => expect(sent('org.enroll.start')).toHaveLength(1));
    emit(signing(ROOT, { enrolling: enrolling({ name: 'mini', replace: MINI, beside: true }) }));
    await said(sheet, CODE);
    await said(sheet, /MAWS on it is older/);
    emit(signing(ROOT, { enrolling: enrolling({ name: 'mini', replace: MINI, beside: true, candidate: CANDIDATE, expires: '2026-10-29T12:00:00.000Z' }) }));
    await said(sheet, /^You can approve it until Thu.*It works again once you do\.$/);
  });

  it('a hub that turns out older says so with the code', async () => {
    const sheet = await reenroll({});
    fireEvent.click(within(sheet).getByRole('button', { name: 'Make a code' }));
    await vi.waitFor(() => expect(sent('org.enroll.start')).toHaveLength(1));
    emit(signing(ROOT, { enrolling: enrolling({ name: 'mini', replace: MINI, beside: false }) }));
    await said(sheet, CODE);
    await said(sheet, /The hub is older than this MAWS\.$/);
  });

  it('a computer being enrolled as another: says as what and by whom, and starts again once that one is ended', async () => {
    renderSection(signing(ROOT), { 'org.enroll.start': () => started, 'org.enroll.end': () => ({ ok: true, state: 'ended' }) });
    const sheet = await openEnroll();
    makeCode(sheet, 'gpu-box');
    await vi.waitFor(() => expect(sent('org.enroll.start')).toHaveLength(1));
    const underWay = { id: 'f'.repeat(32), by: 'ana@example.com', since: '2026-10-29T12:00:00.000Z', mine: false };
    emit(signing(ROOT, { enrolling: enrolling({ problem: 'held', holder: 'studio', underWay }) }));
    await said(sheet, /^ana@example\.com has been enrolling that computer as studio since Thu/);
    const end = within(sheet).getByRole('button', { name: 'End it and start again' });
    expect(within(sheet).getAllByRole('button').map((b) => b.textContent), 'no second way on').toEqual(['Close', 'End it and start again']);
    expect(document.activeElement).not.toBe(end);
    fireEvent.submit(end.closest('form')!); // Return pressed out of habit
    expect(sent('org.enroll.end')).toEqual([]);
    fireEvent.click(within(sheet).getByRole('button', { name: 'End it and start again' }));
    await vi.waitFor(() => expect(sent('org.enroll.end')).toEqual([{ id: underWay.id }]));
    await vi.waitFor(() => expect(sent('org.enroll.start')).toHaveLength(2));
  });

  it('a name whose machine is gone: the same computer goes on under it, another gets the free name', async () => {
    const bound: EnrollStartResult = { ok: false, reason: 'name-bound', suggest: 'studio-2' };
    const answers = { 'org.enroll.start': (input: { name: string; same?: true }) => (input.name === 'studio' && input.same !== true ? bound : started) };
    renderSection(signing(ROOT), answers);
    let sheet = await openEnroll();
    makeCode(sheet, 'studio');
    fireEvent.click(await within(sheet).findByRole('button', { name: 'It’s the same one' }));
    await vi.waitFor(() => expect(sent('org.enroll.start')).toEqual([{ name: 'studio' }, { name: 'studio', same: true }]));

    resetHarness();
    renderSection(signing(ROOT), answers);
    sheet = await openEnroll();
    makeCode(sheet, 'studio');
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Use studio-2' }));
    await vi.waitFor(() => expect(sent('org.enroll.start')).toEqual([{ name: 'studio' }, { name: 'studio-2' }]));
  });

  it('a name another enrollment holds: whose and since when; ended by a press, the start goes again; approved meanwhile, it says so', async () => {
    const underWay = { id: 'e'.repeat(32), by: 'ana@example.com', since: '2026-10-28T09:00:00.000Z', mine: false };
    const ends: string[] = ['listed', 'ended'];
    let open = true;
    renderSection(signing(ROOT), {
      'org.enroll.start': () => (open ? ({ ok: false, reason: 'attempt-open', underWay } satisfies EnrollStartResult) : started),
      'org.enroll.end': () => {
        const state = ends.shift();
        open = state !== 'ended';
        return { ok: true, state };
      },
    });
    const sheet = await openEnroll();
    makeCode(sheet, 'studio');
    await said(sheet, /^ana@example\.com has been enrolling studio since .+\. It isn’t approved yet\. If you end it, theirs stops\.$/);
    fireEvent.click(within(sheet).getByRole('button', { name: 'End it and start again' }));
    await said(sheet, 'studio was approved in the meantime and is in your org.');
    fireEvent.click(within(sheet).getByRole('button', { name: 'End it and start again' }));
    await vi.waitFor(() => expect(sent('org.enroll.start')).toHaveLength(2));
    expect(sent('org.enroll.end')).toEqual([{ id: underWay.id }, { id: underWay.id }]);
  });

  it('who keeps rights is what the machine’s own ledger says: not who is only being given some, and whose are only asked back still do', async () => {
    renderSection(signing(ROOT), {
      'org.enroll.start': () => started,
      'org.grants.view': () => ({
        ok: true,
        ref: CANDIDATE.ref,
        live: true,
        asOf: null,
        missing: [],
        digest: null,
        grants: [
          { member: 'new-one', rights: ['machine-admin'], version: 1, state: 'pending' },
          { member: 'leaving', rights: [], version: 3, state: 'pending', now: ['shell'] },
        ],
      }),
    });
    const sheet = await openEnroll();
    makeCode(sheet, 'gpu-box');
    await vi.waitFor(() => expect(sent('org.enroll.start')).toHaveLength(1));
    emit(signing(ROOT, { enrolling: enrolling({ candidate: CANDIDATE, expires: '2026-10-29T12:00:00.000Z' }) }));
    await said(sheet, /^These people keep their rights on it: [^()]+ \(terminal\)\.$/);
  });

  it('beside what to compare: who keeps rights and until when; an approval another change overtook leaves Approve; an end says who', async () => {
    renderSection(signing(ROOT), {
      'org.enroll.start': () => started,
      'org.grants.view': () => ({ ok: true, ref: CANDIDATE.ref, live: true, asOf: null, missing: [], digest: null, grants: [{ member: 'nobody', rights: ['spawn', 'shell'], version: 1, state: 'on-machine' }] }),
      'org.enroll.approve': () => ({ ok: false, reason: 'overtaken', kept: false }) satisfies SignResult,
    });
    const sheet = await openEnroll();
    makeCode(sheet, 'gpu-box');
    await vi.waitFor(() => expect(sent('org.enroll.start')).toHaveLength(1));
    emit(signing(ROOT, { enrolling: enrolling({ candidate: CANDIDATE, expires: '2026-10-29T12:00:00.000Z' }) }));
    await said(sheet, /^These people keep their rights on it: .+ \(sessions and terminal\)\.$/);
    await said(sheet, /^You can approve it until Thu/);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Approve…' }));
    await said(sheet, /Another change to the org was signed first\. Nothing was changed: approve again\./);
    expect((within(sheet).getByRole('button', { name: 'Approve…' }) as HTMLButtonElement).disabled).toBe(false);
    emit(signing(ROOT, { enrolling: enrolling({ candidate: CANDIDATE, problem: 'ended', ended: 'time' }) }));
    await said(sheet, 'It wasn’t approved within a day, so it ended. Nothing was changed.');
    emit(signing(ROOT, { enrolling: enrolling({ candidate: CANDIDATE, problem: 'ended', ended: 'member', ender: { name: 'Ana', you: false } }) }));
    await said(sheet, 'Ana ended this enrollment. Nothing was changed.');
    emit(signing(ROOT, { enrolling: enrolling({ candidate: null, problem: 'ref-taken', holder: 'mini' }) }));
    await said(sheet, /^That computer has the same MAWS identity as mini/);
  });
});
