import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MawsBridge } from '@shared/ipc/schema';
import { fakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { addressOf } from '@shared/machine/address';
import { connectTakeHidden } from './take-hidden';

const REMOTE = addressOf(OTHER_MACHINE, 'far');
const hidden = { version: 1, hidden: { [at('here')]: { at: '2026-12-20T09:00:00.000Z', armedAt: null }, [REMOTE]: { at: '2026-12-20T09:00:00.000Z', armedAt: null } } };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
let stop: (() => void) | undefined;
const start = (given: Parameters<typeof fakeClient>[0]) => {
  const fake = fakeClient(given);
  stop = connectTakeHidden(fake.client as unknown as MawsBridge);
  return fake;
};
afterEach(() => {
  stop?.();
  vi.restoreAllMocks();
});

describe('what an earlier build hid', () => {
  it('is handed over once, this machine’s sessions by their bare id, and the key is left as it was', async () => {
    const fake = start({ 'layout.get': { value: hidden }, 'triage.takeHidden': { taken: true } });
    await settle();
    expect(fake.invoked('triage.takeHidden')).toEqual([{ sessions: ['here', REMOTE] }]);
    fake.event('host.status', {}, TEST_MACHINE);
    await settle();
    expect(fake.invoked('triage.takeHidden')).toHaveLength(1);
    expect(fake.invoked('layout.set')).toEqual([]);
  });

  it('is asked again until the service, which refuses before it knows its sessions, answers', async () => {
    const fake = start({ 'layout.get': { value: hidden } });
    await settle();
    await fake.fail('triage.takeHidden', 'not ready');
    fake.event('host.status', {}, TEST_MACHINE);
    await settle();
    await fake.reply('triage.takeHidden', { taken: true });
    fake.event('host.status', {}, TEST_MACHINE);
    await settle();
    expect(fake.invoked('triage.takeHidden')).toHaveLength(2);
  });

  it('is read again when the read is refused', async () => {
    const fake = start({ 'triage.takeHidden': { taken: true } });
    await fake.fail('layout.get');
    fake.event('host.status', {}, TEST_MACHINE);
    await settle();
    await fake.reply('layout.get', { value: hidden });
    expect(fake.invoked('triage.takeHidden')).toHaveLength(1);
  });

  it.each([['nothing stored', null], ['no session hidden', { version: 1, hidden: {} }], ['an unreadable value', { version: 9 }]])('asks nothing for %s', async (_, value) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fake = start({ 'layout.get': { value } });
    await settle();
    expect(fake.invoked('triage.takeHidden')).toEqual([]);
  });
});
