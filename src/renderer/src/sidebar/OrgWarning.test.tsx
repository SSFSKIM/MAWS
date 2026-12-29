// Board ticket 1331: the sidebar says the org state is near its backstop, by when, with the press that helps.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OrgStatus } from '@shared/ipc/schema/org';
import { fakeClient } from '../../../../test/support/fake-client';
import { ROOT, signing } from '../settings-tab/org/test-support';
import { connectHubAccess, useHubAccess } from '../stores/hub-access';
import { useLayout } from '../stores/layout';
import { OrgWarning } from './OrgWarning';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('../ipc/client', async (original) => {
  const real = await original<typeof import('../ipc/client')>();
  return { ...real, ipc: { invoke, on: () => () => {} } };
});

const NONE = { access: null, member: null, standing: null, warning: null };
beforeEach(() => {
  invoke.mockReset().mockResolvedValue({ ok: true, value: { ok: true } });
  useHubAccess.setState(NONE);
  useLayout.setState({ settings: null });
});
afterEach(cleanup);

const stops = new Date(new Date().getFullYear(), 0, 27, 12).toISOString();
const lapsed = signing({ ...ROOT, warning: { why: 'sign-in', stops } }, { hubAccess: 'expired' });

function show(status: OrgStatus) {
  const fake = fakeClient();
  const off = connectHubAccess(fake.client);
  render(<OrgWarning />);
  act(() => fake.event('org.changed', status));
  return { change: (next: OrgStatus) => act(() => fake.event('org.changed', next)), off };
}

it('a lapsed sign-in: the line and its day, Sign in again, and nothing once the status carries no warning', () => {
  const { change, off } = show(lapsed);
  expect(screen.getByRole('status').textContent).toMatch(/^Your org sign-in expired\. Remote requests stop(ped)? on Jan 27\.$/);
  fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
  expect(invoke.mock.calls).toEqual([['org.signIn', undefined]]);

  change({ ...lapsed, hubAccess: 'signing-in' } as OrgStatus);
  fireEvent.click(screen.getByRole('button', { name: 'Signing in…' }));
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(useLayout.getState().settings).toEqual({ section: 'org' }); // where the attempt's Cancel is

  change(signing(ROOT));
  expect(screen.queryByTestId('org-warning')).toBeNull();
  off();
});

it('any other cause opens the Org settings', () => {
  const { off } = show(signing({ ...ROOT, warning: { why: 'unsent', stops } }));
  fireEvent.click(screen.getByRole('button', { name: 'Open Org settings' }));
  expect(useLayout.getState().settings).toEqual({ section: 'org' });
  expect(invoke).not.toHaveBeenCalled();
  off();
});
