// What the hosted store's guards are made of (store.ts, store-sync.ts, store-press.ts, store-answer.ts): a shape held
// to its exact keys, and the few value rules they share. Not part of the package's surface, but for `isHex64` and
// `isJsonObject`, which store.ts exports.
import { canonicalize } from './canonical.ts';
import { utf8 } from './keys.ts';

type Fields = Record<string, unknown>;
/** 64 lowercase hexadecimal digits: a SHA-256, as a file's id and every digest of the store are written. */
export type Hex64 = string;

/** A plain JSON object whose keys are all of `required` and any of `optional`, and nothing else. */
export function exactly(value: unknown, required: readonly string[], optional: readonly string[] = []): value is Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  const keys = Object.keys(value);
  return required.every((key) => keys.includes(key)) && keys.every((key) => required.includes(key) || optional.includes(key));
}

/** True when RFC 8785 can write `value`: no lone surrogate, no number that is not finite, nothing that is not JSON. */
export function writable(value: unknown): boolean {
  try {
    canonicalize(value);
    return true;
  } catch {
    return false;
  }
}

/** A plain object RFC 8785 can write: what a body, a bound, a line, a receipt and a verdict are to this package. */
export function isJsonObject(value: unknown): value is Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return (proto === Object.prototype || proto === null) && writable(value);
}

/** The UTF-8 length of `value`'s canonical text. */
export const canonicalBytes = (value: unknown): number => utf8(canonicalize(value)).length;

export const isStoreText = (value: unknown, max: number): value is string => typeof value === 'string' && value !== '' && value.length <= max;
export const isStoreCount = (value: unknown, min: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= min;
export const isHex64 = (value: unknown): value is Hex64 => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
/** A list of at most `max` items, each passing `item`, none twice by `name`. */
export function isListOf<T>(value: unknown, max: number, item: (v: unknown) => v is T, name?: (v: T) => string): value is T[] {
  if (!Array.isArray(value) || value.length > max || !value.every((v) => item(v))) return false;
  return name === undefined || new Set((value as T[]).map(name)).size === value.length;
}
