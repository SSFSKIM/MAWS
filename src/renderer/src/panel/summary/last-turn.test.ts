import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AgentId } from '@shared/graph/ids';
import { turnRows } from '../../transcript/model/derive';
import { rowId, turnId } from '../../transcript/model/keys';
import { applyEvents, createState } from '../../transcript/model/reduce';
import { BASH_RESULT, builder, tool, uuid } from '../../transcript/model/test-events';
import { filesMade } from './results';
import { digestWords, plainWords, saidAndDone } from './last-turn';

const reduce = (events: SessionEvent[]) => applyEvents(createState(null, null), events);
const TURN = (u: string) => turnId.ofMessage(uuid(u));

describe('what a session said and did last', () => {
  it('a message to the person is the words told, whatever the session wrote after it, and goes to its row', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('m1', 'mcp__to-human__message', { text: 'The import **works**.\n\nPlanner has the export.' });
    b.result('m1', [{ type: 'text', text: 'sent' }]);
    b.toolUse('t1', 'Bash', { command: 'npm test', description: 'Run the tests' });
    b.text('a2', 0, 'Checking the rest.');
    const { said, turn } = saidAndDone(reduce(b.events));
    expect(said).toMatchObject({ text: 'The import works. Planner has the export.', toPerson: true, row: rowId.toHuman(tool('m1')), turnId: TURN('u1') });
    expect(turn).toMatchObject({ turnId: TURN('u1'), state: 'working', activity: 'Run the tests', endedAt: null, failures: [] });
  });

  it('what still fails is what the turn’s own last line names, in its words, and nothing a later step repaired', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('t1', 'Bash', { command: 'npm test' });
    b.result('t1', 'Exit code 1\nTypeError: x is undefined', { isError: true });
    b.toolUse('t2', 'Bash', { command: 'npm test' });
    b.result('t2', 'ok', { structured: BASH_RESULT('ok') });
    b.toolUse('t3', 'Bash', { command: 'npm run sign' });
    b.result('t3', 'Exit code 1\nerror: the certificate has expired', { isError: true });
    b.end(['u1']);
    const state = reduce(b.events);
    const line = turnRows(state, TURN('u1'))!.findLast((row) => row.kind === 'divider')!;
    const { failures } = saidAndDone(state).turn!;
    expect(failures).toEqual(line.kind === 'divider' && line.outcome.failed.map((one) => ({ ...one, turnId: TURN('u1') })));
    expect(failures).toHaveLength(1);
    expect(failures[0]!.reason).toContain('certificate has expired');
  });

  it.each([['while its turn runs', true], ['while no turn runs', false]])('a subagent’s message that came %s is the words told', (_, running) => {
    const b = builder();
    b.turn('u1');
    b.text('a1', 0, 'I started an agent.');
    if (!running) b.end(['u1']);
    const sent = b.emit('subagent.message', { direction: 'from_child', fromAgentId: 'a1' as AgentId, toAgentId: null, task: 'Count the gauges', text: 'Two are **off**.' });
    if (running) b.end(['u1']);
    expect(saidAndDone(reduce(b.events)).said).toMatchObject({ text: 'Two are off.', toPerson: true, row: rowId.relayed(sent.id), turnId: TURN('u1') });
  });

  it('a subagent’s message gives way to the answer its turn ended with after it', () => {
    const b = builder();
    b.turn('u1');
    b.emit('subagent.message', { direction: 'from_child', fromAgentId: 'a1' as AgentId, toAgentId: null, task: 'Count the gauges', text: 'Two are off.' });
    b.text('a1', 0, 'Both gauges are fixed.');
    expect(saidAndDone(reduce(b.events)).said).toMatchObject({ text: 'Two are off.' }); // until it ends, those are its working words
    b.end(['u1']);
    expect(saidAndDone(reduce(b.events)).said).toMatchObject({ text: 'Both gauges are fixed.', toPerson: true });
  });

  it('a message that was refused told nobody anything', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('m1', 'mcp__to-human__message', { text: 'Never arrived.' });
    b.result('m1', 'no such tool', { isError: true });
    b.text('a2', 0, 'The answer.');
    b.end(['u1']);
    expect(saidAndDone(reduce(b.events)).said).toMatchObject({ text: 'The answer.', toPerson: true });
  });

  it('while it works, the answer of the turn before stands before words of this one; alone, those are no more than its last line', () => {
    const b = builder();
    b.turn('u1');
    b.text('a1', 0, 'First answer.');
    b.end(['u1']);
    b.turn('u2');
    b.text('a2', 0, 'Looking.');
    expect(saidAndDone(reduce(b.events)).said).toMatchObject({ text: 'First answer.', toPerson: true });
    const alone = builder();
    alone.turn('u1');
    alone.text('a1', 0, 'Looking.');
    expect(saidAndDone(reduce(alone.events)).said).toMatchObject({ text: 'Looking.', toPerson: false });
  });

  it('a turn that is over says when; what was asked last is the newest one someone asked for that is over', () => {
    const b = builder();
    b.turn('u1');
    b.text('a1', 0, 'Done.');
    b.end(['u1']);
    const first = saidAndDone(reduce(b.events));
    expect(first.turn).toMatchObject({ state: 'completed', activity: null });
    expect(first.turn!.endedAt).not.toBeNull();
    expect(first.asked).toBe(first.turn!.startedAt);
    b.turn('u2');
    expect(saidAndDone(reduce(b.events)).asked).toBe(first.asked); // it is not over yet
  });

  it('holds nothing for nothing, and the same value while no turn changed', () => {
    expect(saidAndDone(undefined)).toEqual({ turn: null, said: null, asked: null });
    const b = builder();
    b.turn('u1');
    b.text('a1', 0, 'Done.');
    b.end(['u1']);
    const state = reduce(b.events);
    expect(saidAndDone(state)).toBe(saidAndDone(state));
  });
});

it('words are one plain run, a fence and a rule left out', () => {
  expect(plainWords('## Result\n\n- one\n- `two`\n\n```\n')).toBe('Result one two');
  expect(plainWords(' \n---\n')).toBeNull();
  expect(digestWords(null)).toBeNull();
});

describe('the files a session made', () => {
  const write = (b: ReturnType<typeof builder>, id: string, path: string, created = true) => {
    b.toolUse(id, 'Write', { file_path: path, content: 'x' });
    b.result(id, 'ok', { structured: { type: created ? 'create' : 'update', filePath: path, content: 'x', structuredPatch: [], originalFile: created ? null : 'y' } });
  };
  it('documents and pictures it created, newest first; no source file, none that was there, none kept for agents, none deleted', () => {
    const b = builder();
    b.turn('u1');
    write(b, 'w1', '/work/a/findings.md');
    write(b, 'w2', '/work/a/table.ts');
    write(b, 'w3', '/work/a/README.md', false);
    write(b, 'w4', '/work/a/.claude/notes.md');
    write(b, 'w5', '/work/a/rows.svg');
    b.end(['u1']);
    expect(filesMade(reduce(b.events)).map((made) => [made.kind, made.title])).toEqual([['picture', 'rows.svg'], ['document', 'findings.md']]);
  });
  it('whatever it handed over, and nothing of a call that failed', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('s1', 'SendUserFile', { files: ['/work/a/build.zip'] });
    b.result('s1', 'sent');
    b.toolUse('s2', 'SendUserFile', { files: ['/work/a/gone.zip'] });
    b.result('s2', 'no such file', { isError: true });
    b.toolUse('t1', 'Bash', { command: 'true' });
    b.result('t1', '', { structured: BASH_RESULT('') });
    b.end(['u1']);
    expect(filesMade(reduce(b.events)).map((made) => made.title)).toEqual(['build.zip']);
  });
});
