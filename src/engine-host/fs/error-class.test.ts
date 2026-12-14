// What a transcript index log line may say of an error (B-17; the confirming review's R8): a label from a fixed list.
import { describe, expect, it } from 'vitest';
import { HostCommandError } from '@shared/host/runtime';
import { errorClass, UNLISTED } from './error-class';
import { RowReadError } from './index-pages';

describe('an error said by a fixed label', () => {
  it('names a listed class by the class it is, whatever its name says, and anything else by one constant', () => {
    const MARK = 'PRIVATE-MARK-e1';
    expect(errorClass(Object.assign(new TypeError(MARK), { name: MARK }))).toBe('TypeError');
    expect(errorClass(Object.assign(new Error(MARK), { name: MARK }))).toBe('Error');
    expect(errorClass(new RowReadError(new Error(MARK)))).toBe('RowReadError');
    expect(errorClass(new HostCommandError({ code: 'invalid_input', message: MARK }))).toBe('invalid_input');
    expect(errorClass(new HostCommandError({ code: MARK, message: MARK } as never))).toBe('a host command error');
    expect(errorClass(MARK)).toBe(UNLISTED);
    expect(errorClass({ name: MARK, message: MARK })).toBe(UNLISTED);
  });
});
