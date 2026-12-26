// X2 `taskBoard.stage`'s input (the Task Board's B7, M2; docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §32):
// a piece of a staging is base64 of 1 byte to 1 MiB in whole quads. That check is a refinement, which no JSON schema
// renders, so the committed wire manifest (../wire.test.ts), which holds the rest of the namespace, cannot hold it.
import { describe, expect, it } from 'vitest';
import { validateCommandInput } from '../validate';

describe('a piece of a staging', () => {
  const MiB = 2 ** 20;
  const base64Of = (bytes: number) => Buffer.alloc(bytes, 7).toString('base64');
  const taken = (content: string) => validateCommandInput('taskBoard.stage', { step: 'append', upload: 'u1', content }).ok;

  it('is base64 of 1 byte to 1 MiB in whole quads', () => {
    for (const content of [base64Of(MiB), 'AA==']) expect(taken(content), content.slice(0, 8)).toBe(true);
    for (const content of [base64Of(MiB + 1), '', 'AAA', 'AA=A', 'AA-_']) expect(taken(content), content.slice(0, 8)).toBe(false);
  });
});
