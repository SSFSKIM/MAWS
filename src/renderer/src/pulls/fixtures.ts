// Invented pull requests for this folder's suites.
import type { PullCheck, PullList, PullRow, PullTalk, PullVerdict, PullView } from '@shared/ipc/schema/pulls';

export const oid = (seed: string): string => seed.padEnd(40, '0').replace(/[^0-9a-f]/g, 'a');
export const verdict = (over: Partial<PullVerdict> = {}): PullVerdict => ({ state: 'ready', failing: [], running: [], optional: [], review: null, ...over });
export const head = (seed: string, over: Partial<PullRow['head']> = {}): PullRow['head'] => ({ oid: oid(seed), ref: 'work', repository: 'harbor/atlas', fork: false, ...over });
export const check = (name: string, state: PullCheck['state'], over: Partial<PullCheck> = {}): PullCheck => ({ id: name, name, group: null, state, required: true, summary: null, url: null, job: null, ...over });
export const comment = (id: string, body: string, author = 'ren'): PullTalk => ({ kind: 'comment', id, author, at: '2026-12-22T08:00:00Z', body, url: null });
export const thread = (id: string, body: string, over: Partial<Extract<PullTalk, { kind: 'thread' }>> = {}): Extract<PullTalk, { kind: 'thread' }> => ({
  kind: 'thread', id, at: '2026-12-22T08:30:00Z', path: 'src/space.ts', line: 42, settled: false, outdated: false, canSettle: true, canReply: true, more: 0,
  remarks: [{ id: `${id}-1`, author: 'ren', at: '2026-12-22T08:30:00Z', body, url: null }], ...over,
});
export const row = (number: number, over: Partial<PullRow> = {}): PullRow => ({
  repository: 'harbor/atlas', number, title: `Change ${number}`, state: 'open', author: 'mika', updatedAt: '2026-12-22T09:00:00Z', head: head(`c${number}`, { ref: `work-${number}` }), base: 'main',
  verdict: verdict(), checks: 'passed', unsettled: 0, waiting: null, method: 'squash', queue: false, ...over,
});
export const list = (rows: PullRow[], over: Partial<PullList> = {}): PullList => ({ rows, repositories: ['harbor/atlas'], refused: [], more: [], projects: [], ...over });
export const view = (over: Partial<PullView> = {}): PullView => ({
  repository: 'harbor/atlas', number: 7, title: 'Draw the map tiles', body: '', state: 'open', author: 'mika', mine: true, createdAt: '2026-12-20T09:00:00Z', updatedAt: '2026-12-22T09:00:00Z', merged: null,
  head: head('c7'), commits: [oid('c7')], base: 'main', baseOid: oid('b0'), verdict: verdict(), conflicts: 'none', checks: [check('Unit', 'passed')], talk: [], unsettled: 0, files: 1, additions: 3, deletions: 1, labels: [], reviewers: [],
  methods: ['squash', 'merge'], settleFirst: false, canArm: true, queue: false, waiting: null, can: { merge: true, edit: true }, missing: [], ...over,
});
export const read = <T>(value: T) => ({ value, readAt: '2026-12-22T09:59:00Z', trouble: null });
