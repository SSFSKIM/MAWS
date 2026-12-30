import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { REGISTERED, renderSection, resetHarness, sent } from './test-support';

afterEach(resetHarness);
const machine = { name: 'studio', ref: 'other-computer', keyId: 'public-key-id', org: 'northwind' };
const waiting = { state: 'waiting', ...machine, canEnd: true };
const button = (name: string) => screen.findByRole('button', { name });

describe('the machine being added', () => {
  it.each([{ state: 'none' as const }, REGISTERED])('can enter a code without signing, close and follow it, and give up only the displayed key ($state)', async (status) => {
    let standing: unknown = { state: 'empty' };
    renderSection(status, { 'org.localEnrollment': (input: { action: string }) => {
      if (input.action === 'start') standing = waiting;
      if (input.action === 'end') standing = { state: 'empty' };
      return standing;
    } });
    fireEvent.click(await button('Enroll this Mac…'));
    expect(await screen.findByText(/start chats and terminals on this Mac/i)).toBeTruthy();
    const field = await screen.findByLabelText('Enrollment code');
    expect(field.getAttribute('type')).toBe('password');
    fireEvent.change(field, { target: { value: ' private-code ' } });
    fireEvent.click(await button('Continue'));
    const sheet = await screen.findByRole('dialog');
    for (const value of Object.values(machine)) expect(await within(sheet).findByText(value)).toBeTruthy();
    expect(within(sheet).getByText(/Org.*unverified/)).toBeTruthy();
    expect(document.body.innerHTML).not.toContain('private-code');
    fireEvent.click(await button('Close'));
    expect(sent('org.localEnrollment').filter((a) => ['start', 'end'].includes((a as { action: string }).action))).toEqual([{ action: 'start', code: 'private-code' }]);
    fireEvent.click(await button('Show enrollment…'));
    expect(await screen.findByText(machine.keyId)).toBeTruthy();
    fireEvent.click(await button('End enrollment'));
    expect(await screen.findByText(/enrollment ended/i)).toBeTruthy();
    expect(sent('org.localEnrollment')).toContainEqual({ action: 'end', keyId: machine.keyId });
  });

  it('follows approval and withdraws the entry when enrolled', async () => {
    let standing: unknown = waiting;
    renderSection({ state: 'none' }, { 'org.localEnrollment': () => standing });
    fireEvent.click(await button('Show enrollment…'));
    expect(await screen.findByText(machine.keyId)).toBeTruthy();
    standing = { ...machine, state: 'approved' };
    await vi.waitFor(() => expect(screen.getByText(/studio.*approved/i)).toBeTruthy(), { timeout: 5000 });
    fireEvent.click(await button('Close'));
    expect(screen.queryByRole('button', { name: /Enroll this Mac|Show enrollment/ })).toBeNull();
  });

  it('offers the entry again once the Mac was removed, with Settings left open', async () => {
    vi.useFakeTimers();
    try {
      let standing: unknown = { ...machine, state: 'approved' };
      renderSection({ state: 'none' }, { 'org.localEnrollment': () => standing });
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      expect(sent('org.localEnrollment')).toHaveLength(1);
      expect(screen.queryByRole('button', { name: 'Enroll this Mac…' })).toBeNull();
      standing = { state: 'empty' };
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(screen.getByRole('button', { name: 'Enroll this Mac…' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows a refused state beside the key and a later end outside the sheet does not hide a fresh input', async () => {
    let standing: unknown = { ...waiting, problem: 'verification' };
    renderSection({ state: 'none' }, { 'org.localEnrollment': () => standing });
    fireEvent.click(await button('Show enrollment…'));
    expect(await screen.findByText(/couldn’t verify/i)).toBeTruthy();
    expect(await button('End enrollment')).toBeTruthy();
    fireEvent.click(await button('Close'));
    standing = { state: 'empty' };
    fireEvent.click(await screen.findByRole('button', { name: 'Enroll this Mac…' }, { timeout: 5000 }));
    expect(await screen.findByLabelText('Enrollment code')).toBeTruthy();
  });

  it('clears even an invalid code and never echoes it on refusal', async () => {
    renderSection({ state: 'none' }, { 'org.localEnrollment': (input: { action: string }) => input.action === 'start' ? { state: 'refused', reason: 'invalid' } : { state: 'empty' } });
    fireEvent.click(await button('Enroll this Mac…'));
    fireEvent.change(await screen.findByLabelText('Enrollment code'), { target: { value: 'bad-secret' } });
    fireEvent.click(await button('Continue'));
    expect(await screen.findByText(/not an enrollment code/i)).toBeTruthy();
    expect((screen.getByLabelText('Enrollment code') as HTMLInputElement).value).toBe('');
    expect(document.body.innerHTML).not.toContain('bad-secret');
  });
});
