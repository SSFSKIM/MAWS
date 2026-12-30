import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { SaveParts } from './save-parts';

afterEach(() => vi.useRealTimers());

const size = 2 * 1024 * 1024;
const first = Buffer.alloc(size, 0x61);
const target = { path: 'a', expectedHash: 'a'.repeat(64), appSessionId: 'P' };
const one = { member: 'm', device: 'd' };
const part = {
  id: 'transfer-000000001',
  bytes: size + 1,
  sha256: createHash('sha256').update(first).update('b').digest('hex'),
  offset: 0,
  data: first.toString('base64'),
};
const last = { ...part, offset: size, data: 'Yg==' };

it('neither a device, session or version change nor an offset gap can finish another save', () => {
  const saves = new SaveParts();
  expect(saves.take(one, target, part)).toEqual({ status: 'more', offset: size });
  expect(() => saves.take({ ...one, device: 'd2' }, target, last)).toThrow();
  expect(() => saves.take(one, { ...target, appSessionId: 'Q' }, last)).toThrow();
  expect(() => saves.take(one, { ...target, expectedHash: 'b'.repeat(64) }, last)).toThrow();
  expect(() => saves.take(one, target, { ...last, offset: size + 1 })).toThrow();
  expect(() => saves.take(one, target, { ...last, sha256: 'b'.repeat(64) })).toThrow();
  expect(saves.take(one, target, last) === 'a'.repeat(size) + 'b').toBe(true);
  expect(() => saves.take(one, target, last)).toThrow();
});

it('reserves bounded space by device and in all, and releases abandoned prefixes', () => {
  vi.useFakeTimers();
  const saves = new SaveParts();
  expect(() => saves.take(one, target, { ...part, bytes: 8 * 1024 ** 2 + 1 })).toThrow(/large/);
  const begin = (device: string, id: string) => saves.take({ ...one, device }, target, { ...part, bytes: 8 * 1024 ** 2, id: part.id + id });
  begin('a', '1');
  begin('a', '2');
  expect(() => begin('a', '3')).toThrow(/busy/);
  for (let i = 0; i < 6; i++) begin(String(i), '1');
  expect(() => begin('b', '1')).toThrow(/busy/);
  vi.advanceTimersByTime(60_001);
  expect(() => saves.take({ ...one, device: 'a' }, target, { ...last, bytes: 8 * 1024 ** 2, id: part.id + '1' })).toThrow(/gone/);
  expect(begin('b', '1')).toMatchObject({ status: 'more' });
  saves.dispose();
});
