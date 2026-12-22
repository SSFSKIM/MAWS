// The reads and the acts of pull requests over a stand-in GitHub: what is asked of `gh`, what each answer is read as,
// and how an act ends. No `gh` runs here and nothing reaches a network.
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PullAct, PullQuestion } from '@shared/ipc/schema/pulls';
import { ghChild, type GhCall } from '../../../test/support/fake-gh-child';
import { answer, github, oid, pull, repository, type FakeAnswer, type FakeState } from '../../../test/support/fake-github';
import { PullActs, QuestionGone } from './acts';
import { Gh } from './gh';
import { endOfLog, PullReads } from './service';

const ATLAS = 'harbor/atlas';
const at = (number: number, name = ATLAS) => ({ repository: name, number });
let clock = Date.parse('2026-12-22T10:00:00Z');

function over(state: FakeState, answered?: (call: GhCall) => FakeAnswer | null) {
  clock = Date.parse('2026-12-22T10:00:00Z');
  const child = ghChild(state, answered);
  const gh = new Gh({ captured: () => Promise.resolve({ PATH: '/invented' }), env: { MAWS_GH: '/invented/gh' }, spawn: child.spawn, kill: child.kill, now: () => clock });
  const asked = Object.keys(state.repositories);
  const reads = new PullReads({ gh, now: () => clock, repositories: () => Promise.resolve({ projects: [], asked }) });
  const ended: string[] = [];
  const posted: (string | null)[] = [];
  const acts = new PullActs({ gh, now: () => clock, ended: (refs) => { ended.push(refs.map((ref) => `${ref.repository}#${ref.number}`).join()); reads.forget(refs); }, posted: (_ref, id) => posted.push(id) });
  return { ...child, gh, reads, acts, ended, posted, state };
}
const one = (over: Partial<Parameters<typeof pull>[0]>) => github({ [ATLAS]: repository([pull({ number: 7, ...over })]) });
const verdict = async (state: FakeState) => (await over(state).reads.view(at(7), false)).value!.verdict;

describe('what GitHub says of a pull request', () => {
  it('offers a merge for GitHub’s own word alone', async () => {
    expect((await verdict(one({ checks: [{ name: 'Types', state: 'SUCCESS', required: true }] }))).state).toBe('ready');
    expect(await verdict(one({ standing: 'BLOCKED', checks: [{ name: 'Unit', state: 'FAILURE', required: true }] }))).toMatchObject({ state: 'blocked', failing: ['Unit'] });
    expect((await verdict(one({ mergeable: 'CONFLICTING', standing: 'DIRTY' }))).state).toBe('conflict');
    expect((await verdict(one({ draft: true }))).state).toBe('draft');
    expect((await verdict(one({ mergeable: 'UNKNOWN', standing: 'UNKNOWN' }))).state).toBe('computing');
    expect((await verdict(one({ state: 'MERGED', mergedAt: '2026-12-22T09:30:00Z' }))).state).toBe('merged');
    expect((await verdict(one({ standing: 'BEHIND' }))).state).toBe('behind');
    expect(await verdict(one({ standing: 'BLOCKED', review: 'REVIEW_REQUIRED' }))).toMatchObject({ state: 'blocked', review: 'required' });
    expect((await verdict(github({ [ATLAS]: repository([pull({ number: 7 })], { permission: 'READ' }) }))).state).toBe('forbidden');
  });

  it('lets a failing check that is not required through, and names it', async () => {
    expect(await verdict(one({ standing: 'UNSTABLE', checks: [{ name: 'Types', state: 'SUCCESS', required: true }, { name: 'Pictures', state: 'FAILURE' }] }))).toMatchObject({ state: 'ready', failing: [], optional: ['Pictures'] });
  });

  it('never calls an answer read in part ready', async () => {
    const state = one({ checks: [{ name: 'Types', state: 'SUCCESS', required: true }] });
    const { reads } = over(state, ({ argv, input, operation }) => {
      if (operation !== 'One') return null;
      const answered = answer(state, argv, input);
      return { ...answered, code: 1, stdout: JSON.stringify({ ...(JSON.parse(answered.stdout) as object), errors: [{ type: 'FORBIDDEN', path: ['repository', 'pullRequest', 'checks'], message: 'Resource not accessible' }] }) };
    });
    const { value } = await reads.view(at(7), false);
    expect(value!.verdict.state).toBe('partial');
    expect(value!.missing).toEqual(['checks']);
  });

  it('counts the last run of a check that ran twice', async () => {
    const { value } = await over(one({ checks: [{ name: 'Unit', state: 'FAILURE', startedAt: '2026-12-22T07:00:00Z' }, { name: 'Unit', state: 'SUCCESS', startedAt: '2026-12-22T08:00:00Z' }] })).reads.view(at(7), false);
    expect(value!.checks.map(({ name, state }) => [name, state])).toEqual([['Unit', 'passed']]);
    const two = await over(one({ checks: [{ name: 'Unit', state: 'FAILURE', required: true, startedAt: '2026-12-22T07:00:00Z' }, { name: 'Unit', state: 'SUCCESS', app: 'other', startedAt: '2026-12-22T08:00:00Z' }] })).reads.view(at(7), false);
    expect(two.value!.checks.map(({ state }) => state), 'and those of two apps apart').toEqual(['failed', 'passed']);
  });
});

describe('the list', () => {
  it('is one request for forty pull requests of ten repositories, and serves another ask of the same moment', async () => {
    const repositories = Object.fromEntries(Array.from({ length: 10 }, (_, r) => [`harbor/r${r}`, repository([1, 2, 3, 4].map((number) => pull({ number, title: `r${r} ${number}` })))]));
    const { reads, operations } = over(github(repositories));
    const { value, trouble } = await reads.list(false, [], false);
    expect([value!.rows.length, value!.repositories.length, trouble]).toEqual([40, 10, null]);
    await reads.list(false, [], false);
    expect(operations()).toEqual(['List']);
  });

  it('asks which checks are required for the rows that turn on it, in one more', async () => {
    const { reads, operations } = over(github({ [ATLAS]: repository([
      pull({ number: 1, standing: 'BLOCKED', checks: [{ name: 'Unit', state: 'FAILURE', required: true }] }),
      pull({ number: 2, standing: 'UNSTABLE', checks: [{ name: 'Pictures', state: 'FAILURE' }] }),
      pull({ number: 3, checks: [{ name: 'Unit', state: 'SUCCESS', required: true }] }),
    ]) }));
    const { value } = await reads.list(false, [], false);
    const of = (number: number) => value!.rows.find((row) => row.number === number)!.verdict;
    expect(of(1)).toMatchObject({ state: 'blocked', failing: ['Unit'] });
    expect(of(2)).toMatchObject({ state: 'ready', optional: ['Pictures'] });
    expect(of(3).state).toBe('ready');
    expect(operations()).toEqual(['List', 'Required']);
  });

  it('keeps the rest of a list one repository refused, and names that one', async () => {
    const { reads } = over(github({ [ATLAS]: repository([pull({ number: 7 })]) }));
    const { value, trouble } = await reads.list(false, ['harbor/hidden'], false);
    expect(value!.rows).toHaveLength(1);
    expect(value!.refused).toEqual([{ repository: 'harbor/hidden', detail: expect.stringContaining('harbor/hidden') }]);
    expect(trouble).toBeNull();
  });

  it('offers the way of merging its default branch allows', async () => {
    const { value } = await over(github({ [ATLAS]: repository([pull({ number: 7 })], { first: 'MERGE', linear: true }) })).reads.list(false, [], false);
    expect(value!.rows[0]!.method).toBe('squash');
  });

  it('keeps what it read last of a repository it could not read again, and why, and dates an old answer by when it was read', async () => {
    const state = github(Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`harbor/r${i}`, repository([pull({ number: 1 })])])));
    let down = false;
    const run = over(state, ({ operation, input }) => (down && operation === 'List' && input.includes('"r20"') ? { code: 1, stdout: '', stderr: 'gh: Bad gateway (HTTP 502)\n' } : null));
    const first = await run.reads.list(false, [], false);
    down = true;
    clock += 60_000;
    const again = await run.reads.list(false, [], false);
    expect([again.value!.rows.length, again.trouble?.kind, again.value!.refused.map(({ repository: name }) => name)]).toEqual([21, 'offline', ['harbor/r20']]);
    expect([again.readAt, again.value!.rows.find((row) => row.repository === 'harbor/r20')!.verdict.state], 'with its own age, and not ready').toEqual([first.readAt, 'partial']);
    expect((await run.reads.list(false, [], false)).trouble?.kind, 'served again').toBe('offline');
    run.reads.forget([at(1, 'harbor/r0')]);
    run.state.mode = 'offline';
    const last = await run.reads.list(false, [], false);
    expect([last.readAt, first.readAt]).toEqual([again.readAt, '2026-12-22T10:00:00.000Z']);
  });

  it('says nothing of which checks are required where it read them in part', async () => {
    const state = github({ [ATLAS]: repository([pull({ number: 2, standing: 'UNSTABLE', checks: [{ name: 'Unit', state: 'FAILURE', required: true }] })]) });
    const { value } = await over(state, ({ argv, input, operation }) => (operation === 'Required' ? { ...answer(state, argv, input), stdout: answer(state, argv, input).stdout.replace('"isRequired":true', '"isRequired":null') } : null)).reads.list(false, [], false);
    expect(value!.rows[0]!.verdict).toMatchObject({ failing: [], optional: [] });
  });

  it('reads a long list on, a bounded number of times', async () => {
    const many = (count: number) => github({ [ATLAS]: repository(Array.from({ length: count }, (_, i) => pull({ number: i + 1 }))) });
    const some = over(many(60));
    const { value } = await some.reads.list(false, [], false);
    expect([value!.rows.length, value!.more, some.operations().length]).toEqual([60, [], 2]);
    const all = await over(many(400)).reads.list(false, [], false);
    expect(all.value!.more).toEqual([ATLAS]);
  });
});

describe('what the marks on sessions’ rows are read from', () => {
  it('is one request for all of them, and none for those that were merged or read moments ago', async () => {
    const state = github({ [ATLAS]: repository([pull({ number: 1 }), pull({ number: 2, draft: true }), pull({ number: 3, state: 'MERGED', mergedAt: '2026-12-22T09:30:00Z' }), pull({ number: 4, state: 'CLOSED' })]) });
    const { reads, operations, calls } = over(state);
    const asked = [at(1), at(2), at(3), at(4), at(9), at(1, 'harbor/hidden')];
    expect((await reads.states(asked)).value).toEqual([{ ...at(1), state: 'open' }, { ...at(2), state: 'draft' }, { ...at(3), state: 'merged' }, { ...at(4), state: 'closed' }]);
    await reads.states([at(1), at(3)]);
    expect(operations(), 'held').toEqual(['States']);
    clock += 60_000;
    await reads.states([at(3)]);
    expect(operations(), 'merged for good').toEqual(['States']);
    state.repositories[ATLAS]!.pulls[0]!.state = 'MERGED';
    expect((await reads.states([at(1), at(3)])).value).toEqual([{ ...at(1), state: 'merged' }, { ...at(3), state: 'merged' }]);
    expect(calls.at(-1)!.input).not.toContain('"p1"');
  });

  it('asks a hundred at once, and lets no merged one stand in for an open one', async () => {
    const state = github({ [ATLAS]: repository(Array.from({ length: 101 }, (_, i) => pull({ number: i + 1, ...(i < 100 && { state: 'MERGED' as const }) }))) });
    const { reads, operations } = over(state);
    const all = Array.from({ length: 101 }, (_, i) => at(i + 1));
    expect((await reads.states(all)).value!.filter((each) => each.state === 'open')).toEqual([{ ...at(101), state: 'open' }]);
    clock += 60_000;
    await reads.states(all);
    expect(operations(), 'then about the open one alone').toEqual(['States', 'States', 'States']);
  });

  it('is read afresh after an act, and stays as it was last known while GitHub cannot be asked', async () => {
    const state = one({});
    let down = false;
    const { reads } = over(state, () => (down ? { code: 1, stdout: '', stderr: 'gh: Bad gateway (HTTP 502)\n' } : null));
    await reads.states([at(7)]);
    state.repositories[ATLAS]!.pulls[0]!.draft = true;
    reads.forget([at(7)]);
    expect((await reads.states([at(7)])).value).toEqual([{ ...at(7), state: 'draft' }]);
    down = true;
    clock += 60_000;
    const end = await reads.states([at(7)]);
    expect([end.value, end.trouble?.kind]).toEqual([[{ ...at(7), state: 'draft' }], 'offline']);
  });
});

describe('an answer that does not come', () => {
  const trouble = async (state: FakeState, answered?: (call: GhCall) => FakeAnswer | null, name = ATLAS) => (await over(state, answered).reads.view(at(7, name), false)).trouble?.kind;

  it('says which: signed out, offline, no access', async () => {
    expect(await trouble({ ...one({}), mode: 'signed_out' })).toBe('signed_out');
    expect(await trouble({ ...one({}), mode: 'offline' })).toBe('offline');
    expect(await trouble(one({}), undefined, 'harbor/hidden')).toBe('no_access');
  });

  it('says that gh is missing', async () => {
    const gh = new Gh({ captured: () => Promise.resolve({ PATH: '/nowhere-invented' }), env: {} });
    expect(await gh.read('query X { x }', {})).toMatchObject({ ok: false, trouble: { kind: 'gh_missing' }, sent: 'no' });
  });

  // a Mac under load answers with the app's own PATH first, and with the shell's once the shell has started
  it('looks for a missing gh again at each read, and holds nothing of the one before', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'maws-gh-'));
    try {
      writeFileSync(join(dir, 'gh'), '');
      chmodSync(join(dir, 'gh'), 0o755);
      let PATH = '/nowhere-invented';
      const child = ghChild(one({}));
      const gh = new Gh({ captured: () => Promise.resolve({ PATH }), env: {}, spawn: child.spawn, kill: child.kill, now: () => clock });
      const reads = new PullReads({ gh, now: () => clock, repositories: () => Promise.resolve({ projects: [], asked: [ATLAS] }) });
      const all = async () => [await reads.view(at(7), false), await reads.list(false, [], false), await reads.states([at(7)])].map((read) => read.trouble?.kind ?? null);
      expect(await all()).toEqual(['gh_missing', 'gh_missing', 'gh_missing']);
      PATH = dir;
      expect(await all()).toEqual([null, null, null]);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it('keeps the last answer with its age', async () => {
    const run = over(one({}));
    const first = await run.reads.view(at(7), false);
    run.state.mode = 'offline';
    clock += 120_000;
    expect(await run.reads.view(at(7), false)).toEqual({ value: first.value, readAt: first.readAt, trouble: expect.objectContaining({ kind: 'offline' }) });
  });

  it('asks what is left when a read’s turn comes, not when it was asked for', async () => {
    const run = over(github(Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`harbor/r${i}`, repository([pull({ number: 7 })])]))));
    run.state.rate.remaining = 400;
    const ends = await Promise.all(Array.from({ length: 6 }, (_, i) => run.reads.view(at(7, `harbor/r${i}`), false)));
    expect(ends.map(({ trouble }) => trouble?.kind ?? null)).toEqual([null, null, null, null, 'allowance', 'allowance']);
    expect(run.operations()).toHaveLength(4);
  });

  it('stops reading while little of the hour’s allowance is left, and still acts', async () => {
    const run = over(one({}));
    run.state.rate.remaining = 400;
    await run.reads.view(at(7), false);
    clock += 120_000;
    const { trouble, value } = await run.reads.view(at(7), false);
    expect(trouble).toMatchObject({ kind: 'allowance', until: '2026-12-22T23:00:00.000Z' });
    expect(value).not.toBeNull();
    expect(run.operations()).toEqual(['One']);
    expect((await run.acts.act({ act: 'comment', pull: at(7), body: 'Looks right' })).result).toBe('done');
  });
});

describe('files and logs', () => {
  it('gives the files of the shown commit, and none once it has moved', async () => {
    const state = one({ files: [{ path: 'src/a.ts', additions: 1, deletions: 1, patch: '@@ -1 +1 @@\n-a\n+b' }, { path: 'logo.png', additions: 0, deletions: 0 }] });
    const run = over(state);
    const [head, base, baseOid] = [oid('c7'), 'main', oid(0)];
    expect((await run.reads.files({ ...at(7), head, base, baseOid })).value).toMatchObject({ moved: false, files: [{ path: 'src/a.ts', drawn: true }, { path: 'logo.png', drawn: false }] });
    expect(await run.reads.patch({ ...at(7), head, base, baseOid, path: 'src/a.ts' })).toBe('@@ -1 +1 @@\n-a\n+b');
    state.repositories[ATLAS]!.pulls[0]!.head = oid('d7');
    const later = over(state);
    expect((await later.reads.files({ ...at(7), head, base, baseOid })).value).toMatchObject({ moved: true, files: [] });
    // the same head against another base is another comparison
    state.repositories[ATLAS]!.pulls[0]!.head = head;
    state.repositories[ATLAS]!.pulls[0]!.base = 'next';
    expect((await run.reads.files({ ...at(7), head, base: 'next', baseOid })).value).toMatchObject({ moved: false });
    expect((await over(state).reads.files({ ...at(7), head, base, baseOid })).value).toMatchObject({ moved: true });
    const asked = run.calls.length;
    await run.reads.files({ ...at(7), head, base: 'next', baseOid: oid(1) });
    expect(run.calls.length, 'and so is one whose base moved on').toBeGreaterThan(asked);
  });

  it('reads a list of files and the lines of one once when both are asked at once, in either order', async () => {
    const [ref, path] = [{ ...at(7), head: oid('c7'), base: 'main', baseOid: oid(0) }, 'a.ts'];
    for (const order of ['files first', 'patch first']) {
      const run = over(one({ files: [{ path, additions: 1, deletions: 0, patch: '@@ +1 @@\n+b' }] }));
      const asks = { files: () => run.reads.files(ref), patch: () => run.reads.patch({ ...ref, path }) };
      const [files, patch] = order === 'files first' ? await Promise.all([asks.files(), asks.patch()]) : await Promise.all([asks.patch(), asks.files()]).then(([p, f]) => [f, p] as const);
      expect([files.value?.files.length, patch, run.calls.length], order).toEqual([1, '@@ +1 @@\n+b', 2]);
    }
  });

  it('counts what is left of REST requests apart from the others', async () => {
    const run = over(one({ files: [{ path: 'a.ts', additions: 1, deletions: 0 }] }));
    run.state.rest = 300;
    await run.reads.files({ ...at(7), head: oid('c7'), base: 'main', baseOid: oid(0) });
    expect((await run.reads.log({ ...at(7), job: 9 })).trouble).toMatchObject({ kind: 'allowance', until: '2026-12-22T23:00:00.000Z' });
    expect((await run.reads.view(at(7), false)).trouble).toBeNull();
  });

  it('reads a log with colours in it, which gh prints only when told to', async () => {
    const state = one({});
    state.logs['9'] = 'one\n\u001B[31mFAIL\u001B[0m a.test.ts\n';
    const run = over(state);
    expect((await run.reads.log({ ...at(7), job: 9 })).value).toEqual({ text: 'one\nFAIL a.test.ts', cut: false });
  });

  it('reads a log to its last error, less the times and colours', () => {
    const raw = ['2026-12-22T08:00:00.1234567Z ##[group]Run tests', '2026-12-22T08:00:01.1234567Z \u001B[31mFAIL\u001B[0m a.test.ts', '2026-12-22T08:00:02.1234567Z ##[error]Process completed with exit code 1.', '2026-12-22T08:00:03.1234567Z Post job cleanup.', ''].join('\n');
    expect(endOfLog(raw)).toEqual({ text: 'Run tests\nFAIL a.test.ts\nProcess completed with exit code 1.', cut: false });
  });
});

describe('an act', () => {
  const run = async (state: FakeState, act: PullAct) => { const all = over(state); return { ...all, outcome: await all.acts.act(act) }; };

  it('hands text to gh as data on its input: one that starts with @ or a dash is posted as written', async () => {
    for (const body of ['@ren look at this', '--body-file /etc/hosts', '-F x=@y', '{owner} $x "quoted"']) {
      const { outcome, calls, state } = await run(one({}), { act: 'comment', pull: at(7), body });
      expect(outcome.result).toBe('done');
      expect(state.repositories[ATLAS]!.pulls[0]!.comments[0]!.body).toBe(body);
      for (const { argv } of calls) expect(argv).toEqual(['api', 'graphql', '--hostname', 'github.com', '--method', 'POST', '--input', '-']);
    }
  });

  it('writes to a thread of the named pull request alone', async () => {
    const state = github({ [ATLAS]: repository([pull({ number: 7 }), pull({ number: 8, threads: [{ id: 'RT_8', path: 'a.ts', line: 1, settled: false, remarks: [{ id: 'RC_1', author: 'ren', at: '2026-12-22T09:00:00Z', body: 'why?' }] }] })]) });
    const wrong = await run(state, { act: 'settle', pull: at(7), thread: 'RT_8', settled: true });
    expect(wrong.outcome).toMatchObject({ result: 'refused', reason: 'not_found' });
    expect((await run(state, { act: 'reply', pull: at(8), thread: 'RT_8', body: 'because' })).outcome.result).toBe('done');
    expect((await run(state, { act: 'settle', pull: at(8), thread: 'RT_8', settled: true })).outcome.result).toBe('done');
    expect(state.repositories[ATLAS]!.pulls[1]!.threads[0]).toMatchObject({ settled: true, remarks: [{}, { body: 'because' }] });
  });

  it('hands on GitHub’s id of the words it posted, and that it has none where the answer was lost', async () => {
    const talk = { ...one({ author: 'ren', threads: [{ id: 'RT_1', path: 'a.ts', line: 1, settled: false, remarks: [{ id: 'RC_0', author: 'ren', at: '2026-12-22T08:00:00Z', body: 'why?' }] }] }) };
    const all = over(talk);
    await all.acts.act({ act: 'comment', pull: at(7), body: 'one' });
    await all.acts.act({ act: 'reply', pull: at(7), thread: 'RT_1', body: 'two' });
    await all.acts.act({ act: 'review', pull: at(7), head: oid('c7'), verdict: 'approve', body: '' });
    const now = talk.repositories[ATLAS]!.pulls[0]!;
    expect(all.posted).toEqual([now.comments.at(-1)!.id, now.threads[0]!.remarks.at(-1)!.id, now.reviews.at(-1)!.id]);
    talk.lose = 'answer';
    await all.acts.act({ act: 'comment', pull: at(7), body: 'three' });
    await all.acts.act({ act: 'draft', pull: at(7), draft: true });
    expect(all.posted.slice(3)).toEqual([null]);
  });

  it('approves the shown commit of another’s, and says where it landed when a push came between', async () => {
    const mine = await run(one({}), { act: 'review', pull: at(7), head: oid('c7'), verdict: 'approve', body: '' });
    expect(mine.outcome).toMatchObject({ result: 'refused', reason: 'mine' });
    const moved = await run(one({ author: 'ren', head: oid('d7') }), { act: 'review', pull: at(7), head: oid('c7'), verdict: 'approve', body: '' });
    expect(moved.outcome).toMatchObject({ result: 'skipped', reason: 'head_moved' });
    expect(moved.operations()).toEqual(['One']);
    const overtaken = await run({ ...one({ author: 'ren' }), push: oid('e7') }, { act: 'review', pull: at(7), head: oid('c7'), verdict: 'approve', body: '' });
    expect(overtaken.outcome).toEqual({ ...at(7), result: 'done', reason: 'landed_earlier', detail: null, commit: oid('c7'), effect: null });
  });

  it('does not write over words that changed meanwhile', async () => {
    const { outcome, state } = await run(one({ title: 'Newer' }), { act: 'edit', pull: at(7), was: { title: 'Older', body: '' }, title: 'Mine', body: '' });
    expect(outcome).toMatchObject({ result: 'skipped', reason: 'text_moved' });
    expect(state.repositories[ATLAS]!.pulls[0]!.title).toBe('Newer');
  });

  it('keeps the reviewers already asked beside a new one', async () => {
    const { state } = await run(one({ reviewers: ['ren'] }), { act: 'reviewers', pull: at(7), add: ['ola'], remove: [] });
    expect(state.repositories[ATLAS]!.pulls[0]!.reviewers).toEqual(['ren', 'ola']);
  });

  it('takes a reviewer off only while everyone asked is known by name', async () => {
    const act: PullAct = { act: 'reviewers', pull: at(7), add: [], remove: ['ren'] };
    const known = await run(one({ reviewers: ['ren', 'ola'] }), act);
    expect([known.outcome.result, known.state.repositories[ATLAS]!.pulls[0]!.reviewers]).toEqual(['done', ['ola']]);
    const state = one({ reviewers: ['ren', 'ola'] });
    const all = over(state, ({ argv, input, operation }) => {
      if (operation !== 'One') return null;
      const answered = answer(state, argv, input);
      return { ...answered, stdout: answered.stdout.replace('"__typename":"User","login":"ola"', '"__typename":"EnterpriseTeam"') };
    });
    expect(await all.acts.act(act)).toMatchObject({ result: 'refused', reason: 'reviewers_unread' });
    expect(state.repositories[ATLAS]!.pulls[0]!.reviewers).toEqual(['ren', 'ola']);
  });

  it('is not known where GitHub’s error stands inside what it answered, and is done where its answer came with one', async () => {
    const lost = over(one({}), ({ operation }) => (operation === 'addComment' ? { code: 1, stdout: JSON.stringify({ data: { addComment: null }, errors: [{ type: 'INTERNAL', path: ['addComment', 'commentEdge', 'node', 'id'], message: 'Something went wrong' }] }), stderr: '' } : null));
    expect((await lost.acts.act({ act: 'comment', pull: at(7), body: 'one' })).result).toBe('unknown');
    expect(lost.posted).toEqual([null]);
    const told = over(one({}), ({ operation }) => (operation === 'closePullRequest' ? { code: 1, stdout: JSON.stringify({ data: { closePullRequest: { pullRequest: null } }, errors: [{ type: 'INTERNAL', path: ['closePullRequest', 'pullRequest'], message: 'Something went wrong' }] }), stderr: '' } : null));
    expect((await told.acts.act({ act: 'close', pull: at(7) })).result).toBe('done');
  });

  it('adds and takes off labels by name', async () => {
    const { state, outcome } = await run(one({ labels: ['bug'] }), { act: 'labels', pull: at(7), add: ['design'], remove: ['bug'] });
    expect([outcome.result, state.repositories[ATLAS]!.pulls[0]!.labels]).toEqual(['done', ['design']]);
  });
});

describe('a question', () => {
  const shown = (number: number, name = ATLAS, over: object = {}) => ({ ...at(number, name), head: oid(`c${number}`), base: 'main', method: 'squash' as const, queue: false, ...over });
  const asked = async (state: FakeState, question: PullQuestion, before: (s: FakeState) => void = () => {}) => {
    const all = over(state);
    const { token } = all.acts.ask(question);
    before(state);
    return { ...all, token, outcomes: await all.acts.answer(token) };
  };
  const first = (state: FakeState) => state.repositories[ATLAS]!.pulls[0]!;

  it('merges the shown commit by the named method, once', async () => {
    const { outcomes, calls, acts, token, state } = await asked(one({}), { act: 'merge', pulls: [shown(7)] });
    expect(outcomes).toMatchObject([{ result: 'done', effect: 'merged' }]);
    expect(JSON.parse(calls.at(-1)!.input)).toMatchObject({ variables: { input: { expectedHeadOid: oid('c7'), mergeMethod: 'SQUASH' } } });
    expect(first(state).state).toBe('MERGED');
    await expect(acts.answer(token)).rejects.toThrow(QuestionGone);
  });

  it('puts into the queue only what was asked about as going there, and never merges it instead', async () => {
    const queued = await asked(github({ [ATLAS]: repository([pull({ number: 7 })], { queue: true }) }), { act: 'merge', pulls: [shown(7, ATLAS, { queue: true })] });
    expect([queued.outcomes[0], first(queued.state).state]).toMatchObject([{ result: 'done', effect: 'queued' }, 'OPEN']);
    for (const queue of [true, false]) {
      const changed = await asked(github({ [ATLAS]: repository([pull({ number: 7 })], { queue: !queue }) }), { act: 'merge', pulls: [shown(7, ATLAS, { queue })] });
      expect(changed.outcomes).toMatchObject([{ result: 'skipped', reason: 'queue_moved' }]);
      expect(changed.operations()).toEqual(['One']);
    }
  });

  it('merges nothing while a rule of the branch could not be read', async () => {
    const state = one({});
    const all = over(state, ({ argv, input, operation }) => {
      if (operation !== 'One') return null;
      const answered = answer(state, argv, input);
      return { ...answered, code: 1, stdout: JSON.stringify({ ...(JSON.parse(answered.stdout) as object), errors: [{ type: 'FORBIDDEN', path: ['repository', 'pullRequest', 'baseRef', 'rules'], message: 'Resource not accessible' }] }) };
    });
    expect((await all.reads.view(at(7), false)).value!.verdict.state).toBe('partial');
    expect(await all.acts.answer(all.acts.ask({ act: 'merge', pulls: [shown(7)] }).token)).toMatchObject([{ result: 'skipped', reason: 'not_ready' }]);
  });

  it('merges nothing when the head moved, before the look or after it', async () => {
    const before = await asked(one({}), { act: 'merge', pulls: [shown(7)] }, (state) => { first(state).head = oid('d7'); });
    expect(before.outcomes).toMatchObject([{ result: 'skipped', reason: 'head_moved' }]);
    expect(before.operations()).toEqual(['One']);
    const between = await asked(one({}), { act: 'merge', pulls: [shown(7)] }, (state) => { state.push = oid('d7'); });
    expect(between.outcomes).toMatchObject([{ result: 'skipped', reason: 'head_moved' }]);
    expect(first(between.state).state).toBe('OPEN');
  });

  it('gives a refusal in GitHub’s words, and never asks past a rule', async () => {
    const words = 'Repository rule violations found: changes must be made through a pull request.';
    const refused = await asked(github({ [ATLAS]: repository([pull({ number: 7 })], { refuse: words }) }), { act: 'merge', pulls: [shown(7)] });
    expect(refused.outcomes).toMatchObject([{ result: 'refused', detail: words }]);
    const admin = await asked(github({ [ATLAS]: repository([pull({ number: 7, standing: 'BLOCKED' })], { permission: 'ADMIN' }) }), { act: 'merge', pulls: [shown(7)] });
    expect(admin.outcomes).toMatchObject([{ result: 'skipped', reason: 'not_ready' }]);
    expect(admin.operations()).toEqual(['One']);
  });

  it('reads an unanswered merge again and sends it once', async () => {
    const went = await asked({ ...one({}), lose: 'answer' }, { act: 'merge', pulls: [shown(7)] });
    expect(went.outcomes).toMatchObject([{ result: 'done' }]);
    expect(went.operations()).toEqual(['One', 'mergePullRequest', 'One']);
    const lost = await asked({ ...one({}), lose: 'request' }, { act: 'merge', pulls: [shown(7)] });
    expect(lost.outcomes).toMatchObject([{ result: 'unknown' }]);
    expect(lost.operations()).toEqual(['One', 'mergePullRequest', 'One']);
  });

  it('does not take a merge into another branch for the one whose answer was lost', async () => {
    const state = one({});
    const all = over(state, ({ operation }) => {
      if (operation !== 'mergePullRequest') return null;
      Object.assign(first(state), { state: 'MERGED', base: 'next' });
      return { code: 1, stdout: '', stderr: 'gh: Bad gateway (HTTP 502)\n' };
    });
    expect(await all.acts.answer(all.acts.ask({ act: 'merge', pulls: [shown(7)] }).token)).toMatchObject([{ result: 'unknown' }]);
  });

  it('ends each of several alone: same numbers, one changed meanwhile, one whose answer is lost', async () => {
    const B = 'harbor/beacon';
    const state = github({ [ATLAS]: repository([pull({ number: 7 }), pull({ number: 8 })]), [B]: repository([pull({ number: 7 }), pull({ number: 9 })]) });
    const all = over(state, ({ operation, input }) => (operation === 'mergePullRequest' && input.includes('PR_harbor_beacon_9') ? { code: 1, stdout: '', stderr: 'gh: Bad gateway (HTTP 502)\n' } : null));
    const { token } = all.acts.ask({ act: 'merge', pulls: [shown(7), shown(8), shown(7, B), shown(9, B)] });
    state.repositories[ATLAS]!.pulls[1]!.head = oid('d8');
    const outcomes = await all.acts.answer(token);
    expect(outcomes.map(({ repository: name, number, result, reason }) => [name, number, result, reason])).toEqual([
      [ATLAS, 7, 'done', null], [ATLAS, 8, 'skipped', 'head_moved'], [B, 7, 'done', null], [B, 9, 'unknown', null],
    ]);
    expect(all.ended, 'and says once which are to be read again').toEqual([[`${ATLAS}#7`, `${ATLAS}#8`, `${B}#7`, `${B}#9`].join()]);
  });

  it('tries no more of several once GitHub cannot be reached, and says so of each', async () => {
    const state = github({ [ATLAS]: repository([pull({ number: 7 }), pull({ number: 8 })]) });
    const { outcomes } = await asked(state, { act: 'close', pulls: [shown(7), shown(8)].map(({ repository, number, head, base }) => ({ repository, number, head, base })) }, () => { state.mode = 'offline'; });
    expect(outcomes.map(({ result, reason }) => [result, reason])).toEqual([['refused', 'trouble'], ['untried', 'trouble']]);
  });

  it('is frozen as it was asked and gone after its time', async () => {
    const { acts } = over(one({}));
    const question: PullQuestion = { act: 'merge', pulls: [shown(7)] };
    const { token } = acts.ask(question);
    question.pulls[0]!.number = 8;
    expect((await acts.answer(token))[0]).toMatchObject({ number: 7, result: 'done' });
    const late = acts.ask({ act: 'close', pulls: [at(7), at(7)].map((each) => ({ ...each, head: oid('c7'), base: 'main' })) });
    clock += 11 * 60_000;
    await expect(acts.answer(late.token)).rejects.toThrow(QuestionGone);
  });

  it('arms GitHub’s own standing request while a required check is out, and merges at once when all have passed', async () => {
    const waiting = await asked(one({ standing: 'BLOCKED', checks: [{ name: 'Unit', state: 'IN_PROGRESS', required: true }] }), { act: 'arm', pulls: [shown(7)] });
    expect([waiting.outcomes[0]!.result, first(waiting.state).armed]).toEqual(['done', 'SQUASH']);
    const passed = await asked(one({ checks: [{ name: 'Unit', state: 'SUCCESS', required: true }] }), { act: 'arm', pulls: [shown(7)] });
    expect([passed.outcomes[0]!.result, first(passed.state).state]).toEqual(['done', 'MERGED']);
    const optional = await asked(one({ standing: 'UNSTABLE', checks: [{ name: 'Pictures', state: 'IN_PROGRESS' }] }), { act: 'arm', pulls: [shown(7)] });
    expect(optional.outcomes).toMatchObject([{ result: 'refused', reason: 'nothing_to_wait_for' }]);
    expect(first(optional.state).state).toBe('OPEN');
  });
});
