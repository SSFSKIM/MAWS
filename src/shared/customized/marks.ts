// A value's mark (./contract.ts): what two machines compare in its place. Keyed by the look, so that nothing learned from
// one answer can be tried against another, and bound to where the value stands, so that two equal values in different places
// can't be told to be equal.
import { createHmac } from 'node:crypto';

const stable = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(stable)
    : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([key, each]) => [key, stable(each)]))
      : value;

export type Marks = (place: readonly string[], value: unknown) => string;
export const marksUnder = (key: string): Marks => (place, value) =>
  createHmac('sha256', Buffer.from(key, 'hex')).update(JSON.stringify([place, stable(value)])).digest('base64url').slice(0, 22);
