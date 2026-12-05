// The sheet questions of other machines accounted for (the question sheet's C6.2, Z8): kept per machine across the app's
// restarts in one small file, bounded per machine by its cap alone with the oldest accounted out first, a machine's
// record dropped when it leaves.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sheetItemsOf } from '@shared/attention/sheet-item';
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineRef } from '@shared/machine/ref';
import type { SheetModel, SheetQuestion } from '@shared/sheet/model';
import { createRemoteQuestions, openRemoteQuestions, questionOf } from './remote-questions';

const MINI = 'MiniMachineRef00000000' as MachineRef;
const STUDIO = 'StudioMachineRef000000' as MachineRef;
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
  it('keys a sheet item by its engine session and question, an address or a bare id alike; any other item has none', () => {
    expect(questionOf(`sheet:${SESSION}:q3`)).toBe(`${SESSION}:q3`);
    expect(questionOf(`${MINI}/sheet:${SESSION}:q3`)).toBe(`${SESSION}:q3`);
    expect(questionOf('att-permission-1')).toBeNull();
  });

  it('keeps a machine’s record from its contact, an empty set included, and each machine’s apart', () => {
    const store = createRemoteQuestions();
    expect(store.known(MINI)).toBe(false);
    store.contact(MINI);
    expect(store.known(MINI)).toBe(true);
    store.add(STUDIO, 'a:q1');
    expect([store.has(STUDIO, 'a:q1'), store.has(MINI, 'a:q1')]).toEqual([true, false]);
    store.forget(STUDIO);
    expect(store.known(STUDIO)).toBe(false);
  });

  it('holds at most its cap per machine, the oldest accounted out first; one added again keeps its place', () => {
    const store = createRemoteQuestions({}, 3);
    for (const n of [1, 2, 3, 4]) store.add(MINI, `a:q${n}`);
    expect([1, 2, 3, 4].map((n) => store.has(MINI, `a:q${n}`))).toEqual([false, true, true, true]);
    store.add(MINI, 'a:q2');
    store.add(MINI, 'a:q5');
    expect([2, 3, 4, 5].map((n) => store.has(MINI, `a:q${n}`))).toEqual([false, true, true, true]);
  });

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

  it('tries a write that failed again at the next commit', () => {
    const saved: unknown[] = [];
    let fails = true;
    const store = createRemoteQuestions({ save: (value) => (fails ? false : (saved.push(value), true)) });
    store.add(MINI, 'a:q1');
    store.commit();
    fails = false;
    store.commit();
    store.commit();
    expect(saved).toEqual([{ version: 1, machines: { [MINI]: ['a:q1'] } }]);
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
