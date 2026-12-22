// What a log line on the transcript index's paths may say of an error (docs/doperpowers/specs/2026-12-12-transcript-index-design.md,
// B-17): a category from a fixed list, never its message, and never its `name`, which any code may set to anything (a
// transcript's text among it). A host command's refusal is said by its code when the code is one the wire knows; an
// error is said by the first built-in or index class it is an instance of; anything else by one constant.
import { HostCommandError } from '@shared/host/runtime';
import { IPC_ERROR_CODES } from '@shared/ipc/errors';
import { FormMismatch } from './index-form';
import { RowReadError } from './index-pages';
import { IndexCheckError } from './transcript-index';

const CODES: ReadonlySet<string> = new Set(IPC_ERROR_CODES);

// Most specific first: a subclass before the class it extends
const CLASSES: ReadonlyArray<readonly [new (...args: never[]) => Error, string]> = [
  [FormMismatch, 'FormMismatch'],
  [RowReadError, 'RowReadError'],
  [IndexCheckError, 'IndexCheckError'],
  [TypeError, 'TypeError'],
  [RangeError, 'RangeError'],
  [SyntaxError, 'SyntaxError'],
  [ReferenceError, 'ReferenceError'],
  [Error, 'Error'],
];

export const UNLISTED = 'a value thrown that is not an Error';

export function errorClass(error: unknown): string {
  if (error instanceof HostCommandError) return CODES.has(error.ipcError.code) ? error.ipcError.code : 'a host command error';
  for (const [type, label] of CLASSES) if (error instanceof type) return label;
  return UNLISTED;
}
