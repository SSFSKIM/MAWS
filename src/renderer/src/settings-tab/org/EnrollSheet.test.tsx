// P5 O8 M4b: the enrollment sheet (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M4b's "Enroll a machine" and
// *The enrollment*): a name, or "Re-enroll <machine>" from its row; the code shown once, here only, with Copy and the line
// the machine runs; the wait, with the code's end; then the machine's name, ref and key id to compare; then the approval
// naming `{generation, digest}`. Every start refusal and every end has its own line; Cancel is always there.
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { formatClock } from '@shared/app/date-format';
import type { EnrollStartResult, OrgEnrollingStatus, SignResult } from '@shared/ipc/schema/org';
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
const enrolling = (patch: Partial<NonNullable<OrgEnrollingStatus>> = {}): OrgEnrollingStatus => ({ generation: 1, name: 'gpu-box', replace: null, expires: EXPIRES, candidate: null, problem: null, owner: 'sheet', ...patch });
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
    expect(within(sheet).getByText('mawsd enroll').className).toContain('font-mono');
    expect(within(sheet).getByText(/paste the code at its prompt, which hides it\. Never pass the code as an argument\. Add --replace while the machine is still enrolled\./)).toBeTruthy();
    expect(within(sheet).getByText('Shown once, here only.')).toBeTruthy();
    expect(within(sheet).getByText(`The code works until ${formatClock(Date.parse(EXPIRES))}.`)).toBeTruthy();
    expect(within(sheet).getByText('Waiting for gpu-box to post its key…')).toBeTruthy();
    expect((within(sheet).getByRole('button', { name: 'Approve…' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Copy' }));
    await vi.waitFor(() => expect(copied).toHaveBeenCalledWith(CODE));
    expect(await within(sheet).findByRole('button', { name: 'Copied' })).toBeTruthy();

    // the machine posted its key: what to compare, and the code gone for good
    emit(signing(ROOT, { enrolling: enrolling({ candidate: CANDIDATE }) }));
    for (const value of [CANDIDATE.name, CANDIDATE.ref, CANDIDATE.keyId]) expect(within(sheet).getByText(value).className).toContain('font-mono');
    expect(within(sheet).getByText('Compare these with mawsd keys --json on the machine. Approve only if all three match.')).toBeTruthy();
    expect(document.body.innerHTML).not.toContain(CODE);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Approve…' }));
    await vi.waitFor(() => expect(sent('org.enroll.approve')).toEqual([{ generation: 1, digest: CANDIDATE.digest }]));
    emit(signing(ROOT, { enrolling: null })); // listed: main's enrollment is done
    expect(await within(sheet).findByText('Enrolled gpu-box. Signed version 13.')).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Done' }));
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
    expect(within(sheet).getByText('mini keeps its ref and its owners. The key it posts replaces its old one, which is retired.')).toBeTruthy();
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
