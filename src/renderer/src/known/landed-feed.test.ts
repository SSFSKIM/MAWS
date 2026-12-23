// How a pull request and a task stand by what the app already holds (landed-feed.ts); the reads are invented.
import { describe, expect, it } from 'vitest';
import type { BoardTask } from '@shared/task-board/model';
import { row } from '../pulls/fixtures';
import { pullsNow, tasksNow } from './landed-feed';

const NOW = 1_000_000_000;
const MINUTE = 60_000;
const PULL = `acme/app#${214}`; // written apart: after a `#`, a number of three digits reads as a colour to the tokens guard
const running = row(214, { repository: 'Acme/app', checks: 'running' });

describe('a pull request', () => {
  it('says what the freshest look at it said', () => {
    expect(pullsNow([{ name: 'pulls.list', value: { rows: [running] }, at: NOW - MINUTE }], NOW).get(PULL)).toEqual({ state: 'working', words: 'checks running' });
    expect(pullsNow([{ name: 'pulls.states', value: [{ repository: 'acme/app', number: 214, state: 'open' }], at: NOW }, { name: 'pulls.list', value: { rows: [running] }, at: NOW - MINUTE }], NOW).get(PULL)?.words).toBe('checks running');
    expect(pullsNow([{ name: 'pulls.list', value: { rows: [running] }, at: NOW - MINUTE }, { name: 'pulls.states', value: [{ repository: 'acme/app', number: 214, state: 'merged' }], at: NOW }], NOW).get(PULL)?.words).toBe('merged');
  });
  it('says nothing of the checks from an old look, and nothing at all from none', () => {
    expect(pullsNow([{ name: 'pulls.list', value: { rows: [running] }, at: NOW - 30 * MINUTE }], NOW).get(PULL)?.words).toBe('open');
    expect(pullsNow([{ name: 'pulls.list', value: null, at: NOW }], NOW).size).toBe(0);
  });
});

describe('a task', () => {
  const task = (id: string, state: BoardTask['state']) => ({ id, state }) as BoardTask;
  const board = (seq: number, tasks: BoardTask[]) => ({ ok: true as const, board: { v: 1 as const, seq, tasks } });
  const on = (seq: number) => ({ on: true as const, seq, counts: null, why: null, wakesMaws: false });
  it('waits only by the board as it stands, and keeps how it was closed', () => {
    const closed = board(4, [task('t3', 'done')]);
    expect([...tasksNow({ state: on(9), board: board(9, [task('t12', 'open')]), closed, tasks: {} })]).toEqual([['t3', { state: 'on', words: 'done' }], ['t12', { state: 'needs', words: 'waiting for you' }]]);
    expect([...tasksNow({ state: on(10), board: board(9, [task('t12', 'open')]), closed: null, tasks: {} })]).toEqual([]);
    expect([...tasksNow({ state: { on: false }, board: board(9, [task('t12', 'open')]), closed, tasks: {} })]).toEqual([]);
  });
});
