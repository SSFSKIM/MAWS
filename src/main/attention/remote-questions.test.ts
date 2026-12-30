// The sheet questions of other machines accounted for (the question sheet's C6.2, Z8): kept per machine across the app's
// restarts in one small file, keyed by the engine session and question. notifier.test.ts covers the rest.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sheetItemsOf } from '@shared/attention/sheet-item';
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineRef } from '@shared/machine/ref';
import type { SheetModel, SheetQuestion } from '@shared/sheet/model';
import { openRemoteQuestions, questionOf } from './remote-questions';

const MINI = 'MiniMachineRef00000000' as MachineRef;
const SESSION = '5eed0000-0000-4000-8000-0000000000c1';
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});
const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-remote-questions-'));
  dirs.push(dir);
  return join(dir, 'attention', 'remote-questions.json');
};

describe('the questions of other machines accounted for', () => {
  it('is written at a commit with a change and read back by the next app; a file it cannot read starts it empty', () => {
    const file = scratch();
    const store = openRemoteQuestions(file);
    store.add(MINI, `${SESSION}:q1`);
    store.commit();
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, machines: { [MINI]: [`${SESSION}:q1`] } });
    expect(openRemoteQuestions(file).has(MINI, `${SESSION}:q1`)).toBe(true);
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    writeFileSync(file, '{ not json');
    expect(openRemoteQuestions(file).known(MINI)).toBe(false);
    expect(warned).toHaveBeenCalledOnce();
  });
});

// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, M4, N21): a moved
// conversation's question keeps the key it was accounted under, whichever session keeps its record.
describe('a question of a record another session keeps (the question sheet’s C8, M4)', () => {
  it('is keyed by the record’s storage session, as before the move', () => {
    const KEEPER = '5eed0000-0000-4000-8000-0000000000c8';
    const question = { id: 'q1', revision: 1, asker: 'main', question: 'Which one?', options: [{ label: 'This' }, { label: 'That' }], multiSelect: false, askedAt: '2026-12-02T10:00:00.000Z', callId: 'toolu_call_1', references: [], handle: 'q1' } as unknown as SheetQuestion;
    const kept = { v: 1, session: SESSION, keeper: KEEPER, keeperGen: 1, seq: 2, open: [question], hidden: [], sent: [], pending: [], closed: {} } as unknown as SheetModel;
    const [item] = sheetItemsOf('app-keeper' as AppSessionId, kept);
    expect(item!.sessionId).toBe(KEEPER);
    expect(questionOf(item!.id)).toBe(`${SESSION}:q1`);
    expect(questionOf(`${MINI}/${item!.id}`)).toBe(`${SESSION}:q1`);
  });
});

// RW11 H3: ../machines/departures.ts tells it.
it('a machine removed or enrolled again has nothing remembered, in one write with the mark, which is no machine', async () => {
  const [other, third] = ['OtherMachineRef0000000', 'ThirdMachineRef0000000'] as MachineRef[];
  const file = scratch();
  const store = openRemoteQuestions(file);
  expect(store.departures.mark()).toBeNull();
  for (const machine of [MINI, other, third]) store.add(machine, `${SESSION}:q1`);
  const mark = { version: 4, hash: 'h', certified: {} };
  await store.departures.tell(new Map([[MINI, { is: 'removed', name: 'mini' }], [other, { is: 'enrolled', name: 'other' }]]), mark);
  const again = openRemoteQuestions(file);
  expect([again.departures.mark(), again.known(MINI), again.known(other), again.has(third, `${SESSION}:q1`), again.known('@mark' as MachineRef)]).toEqual([mark, false, false, true, false]);
  expect(Object.values((JSON.parse(readFileSync(file, 'utf8')) as { machines: Record<string, string[]> }).machines).every((held) => held.every((one) => typeof one === 'string'))).toBe(true); // as a build from before reads it
});
