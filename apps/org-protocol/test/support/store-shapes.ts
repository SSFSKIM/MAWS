// What the store's suites ask of every guard held to exact keys: a value with one key more is refused, and so is the
// value with any one of its own keys taken away unless the caller names that key optional.
import { expect } from 'vitest';

type Guard = (value: unknown) => boolean;

/** `value` is taken; with one unknown key, without any one required key, and as a non-plain object it is refused. */
export function expectExact(guard: Guard, value: Record<string, unknown>, optional: readonly string[] = []): void {
  expect(guard(value), `taken: ${JSON.stringify(value)}`).toBe(true);
  expect(guard({ ...value, extra: 1 }), 'one key more').toBe(false);
  for (const key of Object.keys(value)) {
    const less: Record<string, unknown> = { ...value };
    delete less[key];
    expect(guard(less), `without ${key}`).toBe(optional.includes(key));
  }
  expect(guard(Object.assign(Object.create({ inherited: 1 }) as object, value)), 'another prototype').toBe(false);
  for (const not of [null, undefined, 'text', 7, [value]]) expect(guard(not), `not an object: ${JSON.stringify(not)}`).toBe(false);
}

/** Each of `changes`, laid over `value`, is refused; the reason is the key of the change. */
export function expectRefused(guard: Guard, value: Record<string, unknown>, changes: Record<string, Record<string, unknown>>): void {
  for (const [why, change] of Object.entries(changes)) expect(guard({ ...value, ...change }), why).toBe(false);
}
