// Where the projects of the Tasks part stand while tasks come and go under the person's eyes.
import { expect, it } from 'vitest';
import type { InboxProject } from '../../inbox/model';
import { pack, type Column } from './arrange';

const column = (project: string, count: number, blocking = false): Column => ({ project: project as InboxProject, given: null, count, blocking, asked: [{ key: project, session: null, first: {} as never, rows: Array.from({ length: count }, () => ({}) as never) }] });

it('moves no project for what is done or asked, and lays out anew for what the person asked to see', () => {
  const first = pack(null, [column('small', 1), column('large', 5), column('held', 1, true), column('mid', 3)], 2, '');
  expect(first.tracks).toEqual([['held', 'mid'], ['large', 'small']]);
  // the large one done but for one, another gone, and a new one
  const next = pack(first, [column('large', 1), column('mid', 4), column('small', 1), column('new', 9, true)], 2, '');
  expect(next.tracks).toEqual([['held', 'mid'], ['large', 'small', 'new']]);
  expect(pack(next, [column('large', 1)], 2, ''), 'the same, with nothing new to place').toBe(next);
  expect(pack(next, [column('large', 1), column('new', 9, true)], 2, 'atlas').tracks).toEqual([['new'], ['large']]);
});
