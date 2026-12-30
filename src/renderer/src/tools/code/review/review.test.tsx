// Review (C8c execution document, M3): the patch split per file, the pure model (scopes, the ref grammar, the first
// changed line, the caps, the file lists), and the tool over C8a's host with a fake X2 client and a seeded transcript
// store; from UX wave U5b's M3 the tool and the diff tab are one stack of sections.
import { readFileSync } from 'node:fs';
import { EditorView } from '@codemirror/view';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { GitCommit, GitDiffFile, GitStatus } from '@shared/ipc/schema/git';
import { record } from '../../../../../../test/support/builders';
import { loadSyntheticJournal } from '../../../../../../test/support/fixtures';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../../test/support/machine';
import { createClient } from '../../../ipc/client';
import { checkoutKey, machineFor } from '../../../ipc/machine';
import { ShownProvider } from '../../../app/shown'; // perf-under-load M7
import { createGitStore } from '../../../stores/git'; // perf-under-load M7
import { connectPanelEvents } from '../../../ipc/events';
import { connectPanelHost, panelHost, registerPanelTool } from '../../../panel/host';
import { filesTool } from '../files/FilesTool'; // UX wave U6b-1
import { FloatingSummary } from '../../../panel/summary/Summary';
import { queryClient } from '../../../ipc/query';
import { useLayout } from '../../../stores/layout';
import { useSessions } from '../../../stores/sessions';
import { useMachines } from '../../../stores/machines'; // UX wave U5b-2: a machine that serves the reads
import { deferred, fail, answeredAt, installFakeMain, ok } from '../../../test-support/code';
import { remoteTranscriptOf, resetRemoteTranscripts } from '../../../lane-a/remote-source';
import { fakeHash, leaveRl2, overRl2 } from '../../../test-support/code-disk';
import { fakeStackLayout } from '../../../test-support/review-layout';
import { A, B, panelOf, resetPanelStores, TestHost } from '../../../test-support/panel';
import { ipcSource, useTranscriptStore, type Row, type TranscriptSource, type TurnActivity, type TurnId } from '../../../transcript';
import { journalToEvents } from '../../../transcript/dev/journal';
import { DETACHED_KEPT } from '../../../stores/transcript'; // board 951, sweep#5
import { api, builder, parent, task, tool, uuid } from '../../../transcript/model/test-events';
import { codeTranscriptActions } from '../open-file';
import { useViewer } from '../viewer/viewer-store';
import { DiffTab, resetDiffTabs } from './DiffTab';
import { reviewLayout } from './measure';
import { createReviewStore, diffOf, fileDiffOf, onHeadOf, REVIEW_REFRESH_MS, useReview, useReviewData, type DiffTarget } from './review-store';
import { reviewTool } from './ReviewTool';
import { useBranchReads } from './branch-read';
import type { ReviewParams } from './review-model';
import {
  REVIEW_SCOPE_BYTES_CAP,
  diffViewHunks,
  firstChangedLine,
  formatRef,
  gitScopeFiles,
  hunkText,
  parseRef,
  REVIEW_FILE_BYTES_CAP,
  REVIEW_FILE_LINES_CAP,
  splitPatch,
  tooLarge,
  turnScopeFiles,
  latestTurnWithFiles,
  type ChangedFile,
} from './review-model';
import { currentSet } from '../../../stores/layout-model';

// The highlighter would load shiki's grammars; the diff paints plain until it is ready, which here is never.
vi.mock('@git-diff-view/shiki', () => ({ getDiffViewHighlighter: () => new Promise(() => {}) }));

const THREE_FILES = readFileSync(resolve(__dirname, '../../../../../../test/fixtures/git/three-files.patch'), 'utf8');
const T = 'turn:6f1c2e0a-0000-4000-8000-000000000001' as TurnId;

export function statusOf(over: Partial<GitStatus> = {}): GitStatus {
  return {
    repoRoot: '/repo',
    gitDir: '/repo/.git',
    commonDir: '/repo/.git',
    isWorktree: false,
    branch: 'main',
    head: '0123456789abcdef',
    upstream: null,
    remoteUrl: null,
    ahead: 0,
    behind: 0,
    dirty: false,
    files: [],
    stashCount: 0,
    checkedAt: '2026-09-29T10:00:00.000Z',
    ...over,
  };
}

describe('patch splitting', () => {
  it('splits the three-file patch: the binary with no hunks, the ten-hunk file, the rename with its old path', () => {
    const files = splitPatch(THREE_FILES);
    expect(files.map((f) => [f.path, f.oldPath, f.kind, f.hunks.length])).toEqual([
      ['assets/logo.png', null, 'binary', 0],
      ['src/big.ts', null, 'modified', 10],
      ['src/math-helpers.ts', 'src/helpers.ts', 'renamed', 1],
    ]);
    for (const file of files) for (const hunk of file.hunks) expect(hunk.startsWith('@@')).toBe(true);
    const lastLine = THREE_FILES.trimEnd().split('\n').at(-1)!;
    expect(files[2].hunks[0].split('\n').at(-1)).toBe(lastLine);
    expect(files[1].hunks[0].split('\n')).toHaveLength(9); // the header and eight lines, nothing of the next hunk
    expect(files[1].header).toBe('diff --git a/src/big.ts b/src/big.ts\nindex 858a0a6..4a55494 100644\n--- a/src/big.ts\n+++ b/src/big.ts');
  });

  it.each([
    ['my notes.md ', 'my notes.md '],
    ['tab\tname.md', '"tab\\tname.md"'],
  ])('joins the patch for %s to numstat without the tab delimiter', (path, encoded) => {
    const prefixed = (prefix: string) => encoded.startsWith('"') ? `"${prefix}/${encoded.slice(1)}` : `${prefix}/${encoded}`;
    const patch = `diff --git ${prefixed('a')} ${prefixed('b')}\n--- ${prefixed('a')}\t\n+++ ${prefixed('b')}\t\n@@ -1 +1 @@\n-old\n+new\n`;
    const rows = gitScopeFiles({ scope: 'uncommitted', repoRoot: '/repo', status: null,
      files: [{ path, oldPath: null, insertions: 1, deletions: 1, binary: false }],
      patch: new Map(splitPatch(patch).map((file) => [file.path, file])),
    });
    expect(rows[0].hunks).toEqual(['@@ -1 +1 @@\n-old\n+new']);
  });

  it('unquotes git’s C-style paths: a space, a UTF-8 octal escape and a quote', () => {
    const patch = [
      'diff --git "a/docs/my notes \\303\\251t\\303\\251.md" "b/docs/my notes \\303\\251t\\303\\251.md"',
      'index 1..2 100644',
      '--- "a/docs/my notes \\303\\251t\\303\\251.md"',
      '+++ "b/docs/my notes \\303\\251t\\303\\251.md"',
      '@@ -1 +1 @@',
      '-a',
      '+b',
      'diff --git "a/say \\"hi\\".txt" "b/say \\"hi\\".txt"',
      'new file mode 100644',
      '--- /dev/null',
      '+++ "b/say \\"hi\\".txt"',
      '@@ -0,0 +1 @@',
      '+hi',
    ].join('\n');
    expect(splitPatch(patch).map((f) => f.path)).toEqual(['docs/my notes été.md', 'say "hi".txt']);
  });

  it('reads an unquoted path with spaces from equal halves, and a rename of one from its rename lines', () => {
    const patch = [
      'diff --git a/a b/c.ts a/a b/c.ts',
      'index 1..2 100644',
      '@@ -1 +1 @@',
      '-x',
      '+y',
      'diff --git a/one two.ts b/three four.ts',
      'similarity index 100%',
      'rename from one two.ts',
      'rename to three four.ts',
    ].join('\n');
    expect(splitPatch(patch).map((f) => [f.path, f.oldPath, f.kind, f.hunks.length])).toEqual([
      ['a b/c.ts', null, 'modified', 1],
      ['three four.ts', 'one two.ts', 'renamed', 0],
    ]);
  });
});

describe('review model', () => {
  it('formats and parses refs, a TurnId being its own scope word and a path free to hold " @ "', () => {
    expect(formatRef('uncommitted')).toBe('uncommitted');
    expect(formatRef('uncommitted', 'src/app.ts')).toBe('uncommitted @ src/app.ts');
    expect(parseRef('uncommitted @ src/app.ts')).toEqual({ scope: 'uncommitted', turnId: null, commit: null, path: 'src/app.ts' });
    expect(parseRef('staged')).toEqual({ scope: 'staged', turnId: null, commit: null, path: null });
    expect(parseRef(formatRef('branch'))).toEqual({ scope: 'branch', turnId: null, commit: null, path: null });
    expect(parseRef(formatRef(T, 'a @ b.ts'))).toEqual({ scope: 'turn', turnId: T, commit: null, path: 'a @ b.ts' });
    expect(parseRef(formatRef(T))).toEqual({ scope: 'turn', turnId: T, commit: null, path: null });
    for (const bad of ['', 'turn', 'turn:', 'everything', 'uncommitted @ ', 'Uncommitted']) expect(parseRef(bad), bad).toBeNull();
  });

  it('opens a hunk at its first added line in the new file, a pure deletion at its new start', () => {
    expect(firstChangedLine('@@ -10,3 +10,5 @@\n a\n+b\n+c\n d\n e')).toBe(11); // a modification
    expect(firstChangedLine('@@ -4,6 +4,7 @@ fn()\n a\n b\n c\n+d\n e\n f\n g')).toBe(7); // an insertion
    expect(firstChangedLine('@@ -10,2 +10,0 @@\n-a\n-b')).toBe(10); // a pure deletion
    expect(firstChangedLine('@@ -3,3 +3,3 @@\n a\n-b\n+c\n d')).toBe(4); // a replacement: the added line
    expect(firstChangedLine('@@ -1,2 +0,0 @@\n-a\n-b')).toBe(1); // the whole file deleted
    expect(firstChangedLine('@@ -0,0 +1 @@\n+a')).toBe(1);
  });

  it('calls a file too large past the changed-lines cap or the bytes cap, and not at them', () => {
    const lines = (n: number) => `@@ -1,0 +1,${n} @@\n${'+x\n'.repeat(n).slice(0, -1)}`;
    expect(tooLarge({ hunks: [lines(REVIEW_FILE_LINES_CAP)] })).toBe(false);
    expect(tooLarge({ hunks: [lines(REVIEW_FILE_LINES_CAP + 1)] })).toBe(true);
    expect(tooLarge({ hunks: [lines(1000), lines(1001)] })).toBe(true); // summed across hunks
    const wide = `@@ -1,0 +1,1 @@\n+${'x'.repeat(REVIEW_FILE_BYTES_CAP)}`;
    expect(tooLarge({ hunks: [wide] })).toBe(true);
    expect(tooLarge({ hunks: [] })).toBe(false);
  });

  it('prints an unprefixed hunk line as a context line, as C6’s edit detail reads it (M4)', () => {
    expect(hunkText({ oldStart: 1, oldLines: 3, newStart: 1, newLines: 3, lines: ['import x', '', '-a', '+b', '\\ No newline at end of file'] })).toBe(
      '@@ -1,3 +1,3 @@\n import x\n \n-a\n+b\n\\ No newline at end of file',
    );
  });

  // The branch's max panel, ruling 3 (Decision Log 51): a commit's file kind comes from the commit alone; the working
  // tree's unmerged paths mark a file Conflict only in the scopes read from the index and the working tree
  it('marks a file Conflict from the status’s unmerged entry in Uncommitted, This branch and Staged, and never in a commit', () => {
    const conflicted = splitPatch(KINDS.patch).find((file) => file.path === 'src/conflict.ts')!;
    const files = [{ path: 'src/conflict.ts', oldPath: null, insertions: 1, deletions: 1, binary: false }];
    const kindIn = (scope: 'uncommitted' | 'branch' | 'staged' | 'commit', patch: ReadonlyMap<string, typeof conflicted> | null) =>
      gitScopeFiles({ scope, repoRoot: '/repo', files, patch, status: KINDS_STATUS }).find((row) => row.path === 'src/conflict.ts')!.kind;
    for (const patch of [new Map([[conflicted.path, conflicted]]), null]) {
      for (const scope of ['uncommitted', 'branch', 'staged'] as const) expect(kindIn(scope, patch), scope).toBe('conflict');
      expect(kindIn('commit', patch)).toBe('modified'); // the commit changed the file; that the working tree is in a merge now is not the commit's
    }
  });

  it('lists Last turn from changed files, each file’s hunks from its edited entries joined on the edit’s own path', () => {
    const changedFiles: ChangedFile[] = [
      { path: '/p/a.ts', change: 'update', added: 3, removed: 1, cellId: 'c1' as ChangedFile['cellId'] },
      { path: '/p/new.ts', change: 'create', added: 1, removed: 0, cellId: 'c2' as ChangedFile['cellId'] },
      { path: '/p/gone.ts', change: 'delete', added: 0, removed: 2, cellId: 'c3' as ChangedFile['cellId'] },
    ];
    const edit = (filePath: string, lines: string[]) => ({ kind: 'edit' as const, filePath, change: 'update' as const, added: 0, removed: 0, hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: lines.length, lines }] });
    const activity = {
      files: [
        { path: 'a.ts', use: 'edited', at: '', edit: edit('/p/a.ts', ['-x', '+y']) }, // `path` is the input's, the join is on filePath
        { path: '/p/a.ts', use: 'read', at: '', edit: null },
        { path: '/p/a.ts', use: 'edited', at: '', edit: edit('/p/a.ts', ['+z', '+w']) },
        { path: '/p/new.ts', use: 'edited', at: '', edit: edit('/p/new.ts', ['+n']) },
      ],
    } as unknown as TurnActivity;
    const rows = turnScopeFiles(changedFiles, activity);
    expect(rows.map((r) => [r.path, r.kind, r.added, r.removed, r.openPath])).toEqual([
      ['/p/a.ts', 'modified', 3, 1, '/p/a.ts'],
      ['/p/new.ts', 'added', 1, 0, '/p/new.ts'],
      ['/p/gone.ts', 'deleted', 0, 2, null],
    ]);
    expect(rows[0].hunks).toEqual(['@@ -1,1 +1,2 @@\n-x\n+y', '@@ -1,1 +1,2 @@\n+z\n+w']);
    expect(rows[0].blocks).toEqual([1, 1]); // one block per edit, each numbered against its own version
    expect(rows[1].blocks).toEqual([1]);
    expect(rows[2].hunks).toEqual([]);
    expect(rows[2].blocks).toEqual([]);
  });

  it('finds the latest turn whose divider lists files, and none answers null', () => {
    const T2 = 'turn:6f1c2e0a-0000-4000-8000-000000000002' as TurnId;
    const T3 = 'turn:6f1c2e0a-0000-4000-8000-000000000003' as TurnId;
    const file = { path: '/repo/a.ts', change: 'update', added: 1, removed: 0, cellId: 'c1' };
    const divider = (turnId: TurnId, files?: unknown[]) => ({ kind: 'divider', turnId, files }) as unknown as Row;
    const other = { kind: 'cell', turnId: T3 } as unknown as Row;
    expect(latestTurnWithFiles([divider(T, [file]), divider(T2, [file]), divider(T3, []), other])).toBe(T2);
    expect(latestTurnWithFiles([divider(T), divider(T2, []), other])).toBeNull();
    expect(latestTurnWithFiles([])).toBeNull();
  });
});

// ---- the store over a fake X2 client ---------------------------------------------------------------------------------

const DIR = '/repo';
const APP_PATCH = ['diff --git a/src/app.ts b/src/app.ts', 'index 1..2 100644', '--- a/src/app.ts', '+++ b/src/app.ts', '@@ -4,3 +4,4 @@', ' d', '+e', ' f', ' g', '@@ -12,3 +13,4 @@', ' m', '+n', ' o', ' p', ''].join('\n');
const APP_FILES = [{ path: 'src/app.ts', oldPath: null, insertions: 2, deletions: 0, binary: false }];
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('review store', () => {
  afterEach(() => vi.useRealTimers());

  // perf-under-load M7 (board 951): Review hidden neither re-reads nor re-highlights; it reads once on return
  it('a hold given back keeping what it read is re-read by no new status, and read once when held again', async () => {
    vi.useFakeTimers();
    const main = installFakeMain((name) => (name === 'git.diff' ? ok({ patch: APP_PATCH, files: APP_FILES }) : ok()));
    const store = createReviewStore(createClient(() => main.bridge));
    const target: DiffTarget = { machine: TEST_MACHINE, directory: DIR, scope: 'uncommitted', read: 'git.diff', against: null };
    const off = store.getState().hold(target);
    await vi.advanceTimersByTimeAsync(0);
    expect(main.callsOf('git.diff')).toHaveLength(1);
    off(true);
    store.getState().statusChanged(checkoutKey(TEST_MACHINE, DIR));
    await vi.advanceTimersByTimeAsync(REVIEW_REFRESH_MS * 2);
    expect(main.callsOf('git.diff'), 'hidden: no read').toHaveLength(1);
    expect(diffOf(store.getState(), target)?.status, 'what it read stays drawn').toBe('ok');
    const again = store.getState().hold(target);
    expect(diffOf(store.getState(), target)?.status, 'drawn until the read answers').toBe('ok');
    store.getState().refresh(target); // the tool shown again asks too: one read, after the refresh's window
    await vi.advanceTimersByTimeAsync(REVIEW_REFRESH_MS);
    expect(main.callsOf('git.diff')).toHaveLength(2);
    off(); // the kept hold given back plainly, its target held again: nothing goes
    expect(diffOf(store.getState(), target)?.status).toBe('ok');
    again(true);
    again();
    expect(diffOf(store.getState(), target)).toBeUndefined();
  });

  // perf-under-load M7, review round 2 (board 951): a remote watch can answer long after the debounce; the return read
  // waits for it, so its changed status is that read and not a second one, and a change heard after it is still read
  it('shown again, reads once when the watch taken again answers after the debounce, and again for a later change', async () => {
    vi.useFakeTimers();
    let files = APP_FILES;
    let watchReply: ReturnType<typeof deferred<void>> | null = null;
    const dirty = (insertions: number) => statusOf({ dirty: true, files: [{ path: 'src/app.ts', oldPath: null, index: '.', worktree: 'M', untracked: false }], head: `h${insertions}` });
    let status = dirty(2);
    const main = installFakeMain(async (name) => {
      if (name === 'git.diff') return ok({ patch: APP_PATCH, files });
      if (name === 'git.watch') {
        if (watchReply) await watchReply.promise;
        return ok(status);
      }
      return ok();
    });
    const client = createClient(() => main.bridge);
    const git = createGitStore(client);
    const store = createReviewStore(client, { git });
    const target: DiffTarget = { machine: TEST_MACHINE, directory: DIR, scope: 'uncommitted', read: 'git.diff', against: null };
    const showReview = () => [git.getState().watch(TEST_MACHINE, DIR, undefined, 'review', { diff: false }), store.getState().hold(target)];
    const [watch, scope] = showReview();
    await vi.advanceTimersByTimeAsync(0);
    expect(main.callsOf('git.diff')).toHaveLength(1);
    watch(true); // hidden
    scope(true);
    files = APP_FILES.map((file) => ({ ...file, insertions: file.insertions + 7 })); // an edit while hidden
    status = dirty(9);
    watchReply = deferred<void>(); // a slow watch, answered past the debounce
    const [again, scopeAgain] = showReview();
    store.getState().refresh(target); // the tool's own ask on show
    await vi.advanceTimersByTimeAsync(REVIEW_REFRESH_MS * 4);
    expect(main.callsOf('git.diff'), 'nothing read before the watch answers').toHaveLength(1);
    watchReply.resolve();
    await vi.advanceTimersByTimeAsync(REVIEW_REFRESH_MS * 4);
    expect(main.callsOf('git.diff'), 'one read for the return and the watch’s changed status').toHaveLength(2);
    const drawn = diffOf(store.getState(), target);
    expect(drawn?.status === 'ok' && drawn.files[0]?.insertions, 'the edit drawn').toBe(APP_FILES[0].insertions + 7);
    // a change heard after that is a new read
    git.getState().applyChanged({ repoRoot: DIR, status: dirty(11), reason: 'worktree' }, TEST_MACHINE);
    await vi.advanceTimersByTimeAsync(REVIEW_REFRESH_MS * 4);
    expect(main.callsOf('git.diff')).toHaveLength(3);
    again();
    scopeAgain();
    watch();
    scope();
  });

  it('re-reads a held scope once, 250 ms after the last new status for its directory, and once more for a change during a read', async () => {
    vi.useFakeTimers();
    const gate: { held: boolean; release: (() => void) | null } = { held: false, release: null };
    const main = installFakeMain(async (name) => {
      if (name !== 'git.diff') return ok();
      if (gate.held) await new Promise<void>((resolve) => (gate.release = resolve));
      return ok({ patch: APP_PATCH, files: APP_FILES });
    });
    const store = createReviewStore(createClient(() => main.bridge));
    const off = store.getState().hold({ machine: TEST_MACHINE, directory: DIR, scope: 'uncommitted', read: 'git.diff', against: null });
    await vi.advanceTimersByTimeAsync(0);
    expect(main.callsOf('git.diff')).toHaveLength(1);
    store.getState().statusChanged(checkoutKey(TEST_MACHINE, DIR));
    await vi.advanceTimersByTimeAsync(100);
    store.getState().statusChanged(checkoutKey(TEST_MACHINE, DIR));
    await vi.advanceTimersByTimeAsync(REVIEW_REFRESH_MS - 1);
    expect(main.callsOf('git.diff')).toHaveLength(1); // trailing: the second change restarted the wait
    gate.held = true;
    await vi.advanceTimersByTimeAsync(1);
    expect(main.callsOf('git.diff')).toHaveLength(2);
    store.getState().statusChanged(checkoutKey(TEST_MACHINE, DIR)); // during the read
    await vi.advanceTimersByTimeAsync(REVIEW_REFRESH_MS);
    expect(main.callsOf('git.diff')).toHaveLength(2); // one in flight per (directory, scope)
    gate.held = false;
    gate.release!();
    await vi.advanceTimersByTimeAsync(0);
    expect(main.callsOf('git.diff')).toHaveLength(3);
    off();
    store.getState().statusChanged(checkoutKey(TEST_MACHINE, DIR));
    await vi.advanceTimersByTimeAsync(REVIEW_REFRESH_MS * 2);
    expect(main.callsOf('git.diff')).toHaveLength(3); // released: nothing more
  });

  it('ignores an original file read that resolves after its refreshed replacement', async () => {
    const reads: ((patch: string) => void)[] = [];
    const main = installFakeMain(async (name, input) => {
      if (name !== 'git.diff') return ok();
      if (!input.path) return ok({ patch: 'x'.repeat(REVIEW_SCOPE_BYTES_CAP + 1), files: APP_FILES });
      const patch = await new Promise<string>((resolve) => reads.push(resolve));
      return ok({ patch, files: APP_FILES });
    });
    const store = createReviewStore(createClient(() => main.bridge));
    const target = { machine: TEST_MACHINE, directory: DIR, scope: 'uncommitted', read: 'git.diff', against: null } as const;
    const off = store.getState().hold(target);
    await tick();
    store.getState().loadFile(target, 'src/app.ts');
    store.getState().refresh(target);
    await tick();
    store.getState().loadFile(target, 'src/app.ts');
    const patch = (value: string) => `diff --git a/src/app.ts b/src/app.ts\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1 +1 @@\n-before\n+${value}\n`;
    reads[1](patch('new'));
    await tick();
    expect(fileDiffOf(store.getState(), target, 'src/app.ts')).toMatchObject({ status: 'ok', file: { hunks: ['@@ -1 +1 @@\n-before\n+new'] } });
    reads[0](patch('old'));
    await tick();
    expect(fileDiffOf(store.getState(), target, 'src/app.ts')).toMatchObject({ status: 'ok', file: { hunks: ['@@ -1 +1 @@\n-before\n+new'] } });
    off();
  });

  // UX wave U5b-2 (§E, §G): the working-tree read and a commit's diff, each a target of its own
  const SHA = '3f9a1c27b84e5d60a1f2c3b4d5e6f708192a3b4c';
  const MERGE_BASE = '9d0c1b2a39485766a5b4c3d2e1f0a9b8c7d6e5f4';
  const COMMIT: GitCommit = { sha: SHA, shortSha: '3f9a1c2', author: 'Ada', authoredAt: '2026-11-14T10:00:00.000Z', subject: 'Quote the berth names', parents: ['0000000000000000000000000000000000000001'] };
  const commitTarget = (sha = SHA): DiffTarget => ({ machine: TEST_MACHINE, directory: DIR, scope: 'commit', read: 'git.commitDiff', against: sha });

  it('keeps a commit’s diff once read: neither a new status nor a refresh reads it again, while This branch re-reads as before (S16)', async () => {
    vi.useFakeTimers();
    const main = installFakeMain((name) =>
      name === 'git.commitDiff' ? ok({ commit: COMMIT, onHead: true, patch: APP_PATCH, files: APP_FILES }) : name === 'git.changesSince' ? ok({ patch: APP_PATCH, files: APP_FILES, untracked: [] }) : ok(),
    );
    const store = createReviewStore(createClient(() => main.bridge));
    const since: DiffTarget = { machine: TEST_MACHINE, directory: DIR, scope: 'branch', read: 'git.changesSince', against: MERGE_BASE };
    const offs = [store.getState().hold(commitTarget()), store.getState().hold(since)];
    await vi.advanceTimersByTimeAsync(0);
    expect(main.callsOf('git.commitDiff')).toEqual([{ directory: DIR, commit: SHA }]);
    expect(diffOf(store.getState(), commitTarget())).toMatchObject({ status: 'ok', commit: { commit: COMMIT, onHead: true } });
    store.getState().statusChanged(checkoutKey(TEST_MACHINE, DIR));
    await vi.advanceTimersByTimeAsync(REVIEW_REFRESH_MS * 2);
    store.getState().refresh(commitTarget());
    store.getState().retryFailed(commitTarget());
    await vi.advanceTimersByTimeAsync(0);
    expect(main.callsOf('git.commitDiff')).toHaveLength(1);
    expect(main.callsOf('git.changesSince')).toHaveLength(2); // This branch, re-read 250 ms after the new status
    offs.forEach((off) => off());
  });

  // ---- who a read names (the fix wave's review, Decision Log 54) ------------------------------------------------------------
  // Every read the store asks, now, later or again, is addressed by a holder that is there when it is asked; what a tab
  // keeps goes when the tab closes, its selection changes or its session is gone; a session changed with the commit kept
  // rebinds the hold. Two sessions of another machine share one checkout here, so the session each read names is seen.
  describe('who a read names (Decision Log 54)', () => {
    const ONE = addressOf(OTHER_MACHINE, 'app-one' as AppSessionId);
    const TWO = addressOf(OTHER_MACHINE, 'app-two' as AppSessionId);
    const named = { [ONE]: { machine: OTHER_MACHINE, session: 'app-one' }, [TWO]: { machine: OTHER_MACHINE, session: 'app-two' } };
    const on = (session: AppSessionId, over: Partial<DiffTarget> = {}): DiffTarget => ({ machine: OTHER_MACHINE, directory: '/work', scope: 'uncommitted', read: 'git.changesSince', against: 'HEAD', session, ...over });
    const commitOn = (session: AppSessionId) => on(session, { scope: 'commit', read: 'git.commitDiff', against: SHA });
    const roster = (capabilities?: string[]) =>
      useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'berth-mini', local: false, state: 'up', since: '2026-11-16T10:00:00.000Z', generation: 0, ...(capabilities ? { capabilities } : {}) }]);
    let fileFails = false;
    const setup = () => {
      const main = installFakeMain((name, input) => {
        if (typeof input.path === 'string' && fileFails) return fail('the disk is busy');
        if (name === 'git.changesSince') return ok({ patch: typeof input.path === 'string' ? APP_PATCH : 'x'.repeat(REVIEW_SCOPE_BYTES_CAP + 1), files: APP_FILES, untracked: [] });
        if (name === 'git.commitDiff') return ok({ commit: COMMIT, onHead: input.patch !== false, patch: input.patch === false ? '' : APP_PATCH, files: input.patch === false ? [] : APP_FILES });
        return ok();
      });
      const store = createReviewStore(createClient(() => main.bridge), { machines: useMachines, sessions: useSessions });
      return { main, store };
    };
    beforeEach(() => {
      fileFails = false;
      roster(['rl2.git-reads']);
      useSessions.setState((s) => ({ records: new Map(s.records).set(ONE, record(ONE, { directory: '/work' })).set(TWO, record(TWO, { directory: '/work' })) }));
    });
    afterEach(() => {
      useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
      useSessions.setState((s) => {
        const records = new Map(s.records);
        records.delete(ONE);
        records.delete(TWO);
        return { records };
      });
    });
    const drop = (session: AppSessionId) =>
      useSessions.setState((s) => {
        const records = new Map(s.records);
        records.delete(session);
        return { records };
      });

    it('a held scope’s read, a file’s read and their retries name the earliest holder still holding it once another lets go', async () => {
      const { main, store } = setup();
      const first = store.getState().hold(on(ONE));
      const second = store.getState().hold(on(TWO));
      await tick();
      first();
      store.getState().refresh(on(ONE)); // asked by a surface that left: addressed by the one still there
      await tick();
      fileFails = true;
      store.getState().loadFile(on(ONE), 'src/app.ts');
      await tick();
      fileFails = false;
      store.getState().retryFile(on(TWO), 'src/app.ts');
      await tick();
      expect(main.targetsOf('git.changesSince')).toEqual([named[ONE], named[TWO], named[TWO], named[TWO]]);
      expect(fileDiffOf(store.getState(), on(TWO), 'src/app.ts')?.status).toBe('ok');
      second();
    });

    it('a read owed while the reads were lost, the scope’s or a file’s, is asked through the holder there when they return', async () => {
      vi.useFakeTimers();
      const { main, store } = setup();
      const first = store.getState().hold(on(ONE));
      const second = store.getState().hold(on(TWO));
      await vi.advanceTimersByTimeAsync(0);
      roster();
      store.getState().statusChanged(checkoutKey(OTHER_MACHINE, '/work'));
      store.getState().loadFile(on(ONE), 'src/app.ts');
      await vi.advanceTimersByTimeAsync(REVIEW_REFRESH_MS * 2);
      expect(main.targetsOf('git.changesSince')).toHaveLength(1);
      first();
      roster(['rl2.git-reads']);
      await vi.advanceTimersByTimeAsync(0);
      expect(main.targetsOf('git.changesSince')).toEqual([named[ONE], named[TWO], named[TWO]]);
      second();
    });

    it('an owed membership check is asked through a holder still there when the reads return, and not at all once none is (finding c)', async () => {
      const { main, store } = setup();
      const first = store.getState().hold(commitOn(ONE));
      const second = store.getState().hold(commitOn(TWO));
      await tick();
      roster();
      store.getState().checkMembership(commitOn(ONE));
      first();
      roster(['rl2.git-reads']);
      await tick();
      expect(main.callsOf('git.commitDiff').filter((input) => input.patch === false)).toHaveLength(1);
      expect(main.targetsOf('git.commitDiff').at(-1)).toEqual(named[TWO]);
      roster();
      store.getState().checkMembership(commitOn(TWO));
      second();
      roster(['rl2.git-reads']);
      await tick();
      expect(main.callsOf('git.commitDiff').filter((input) => input.patch === false)).toHaveLength(1); // none holds it: nothing asked
    });

    it('a tab retargeted to another session on the same commit keeps its answer and names the new session from then on (finding b)', async () => {
      const { main, store } = setup();
      const tab = {};
      store.getState().keepCommit(tab, commitOn(ONE), true);
      await tick();
      store.getState().keepCommit(tab, commitOn(TWO), true);
      await tick();
      expect(main.callsOf('git.commitDiff')).toHaveLength(1); // the loaded answer kept
      expect(diffOf(store.getState(), commitOn(TWO))?.status).toBe('ok');
      fileFails = true;
      store.getState().loadFile(commitOn(TWO), 'src/app.ts');
      await tick();
      fileFails = false;
      store.getState().retryFailed(commitOn(TWO));
      store.getState().checkMembership(commitOn(TWO));
      await tick();
      expect(main.targetsOf('git.commitDiff')).toEqual([named[ONE], named[TWO], named[TWO], named[TWO]]);
      act(() => drop(ONE)); // the first session gone: the tab holds the commit for the second
      expect(diffOf(store.getState(), commitOn(TWO))?.status).toBe('ok');
      store.getState().releaseTab(tab);
      expect(diffOf(store.getState(), commitOn(TWO))).toBeUndefined();
    });

    it('a tab whose session is gone lets go of its commit, and nothing is asked for it after (finding a)', async () => {
      const { main, store } = setup();
      const tab = {};
      const other = {};
      store.getState().keepCommit(tab, commitOn(ONE), true);
      await tick();
      roster();
      store.getState().checkMembership(commitOn(ONE)); // owed
      act(() => drop(ONE));
      expect(diffOf(store.getState(), commitOn(ONE))).toBeUndefined();
      roster(['rl2.git-reads']);
      store.getState().checkMembership(commitOn(ONE));
      store.getState().retryFailed(commitOn(ONE));
      store.getState().keepCommit(other, commitOn(ONE), true); // a tab for a session that is gone keeps nothing
      await tick();
      expect(main.callsOf('git.commitDiff')).toHaveLength(1);
      expect(diffOf(store.getState(), commitOn(ONE))).toBeUndefined();
    });
  });

  it('checks a commit’s membership with patch: false, one more when HEAD moves twice during a check (async 3)', async () => {
    const answers: ((onHead: boolean) => void)[] = [];
    const main = installFakeMain(async (name, input) => {
      if (name !== 'git.commitDiff') return ok();
      if (input.patch !== false) return ok({ commit: COMMIT, onHead: true, patch: APP_PATCH, files: APP_FILES });
      const onHead = await new Promise<boolean>((resolve) => answers.push(resolve));
      return ok({ commit: COMMIT, onHead, patch: '', files: [] });
    });
    const store = createReviewStore(createClient(() => main.bridge));
    const off = store.getState().hold(commitTarget());
    await tick();
    store.getState().checkMembership(commitTarget());
    store.getState().checkMembership(commitTarget());
    store.getState().checkMembership(commitTarget());
    await tick();
    expect(main.callsOf('git.commitDiff').filter((input) => input.patch === false)).toHaveLength(1);
    answers[0](true);
    await tick();
    expect(main.callsOf('git.commitDiff').filter((input) => input.patch === false)).toEqual([
      { directory: DIR, commit: SHA, patch: false },
      { directory: DIR, commit: SHA, patch: false },
    ]);
    answers[1](false);
    await tick();
    expect(onHeadOf(store.getState(), commitTarget())).toBe(false);
    expect(main.callsOf('git.commitDiff').filter((input) => input.patch !== false)).toHaveLength(1); // the patch is not read again
    off();
  });
});

// ---- the stack over C8a's host ---------------------------------------------------------------------------------------
// UX wave U5b, M3 (the execution document's §F): Review is one scroller of sections, a sticky header over a body each.

// The library measures text on a canvas, which happy-dom does not draw.
HTMLCanvasElement.prototype.getContext = (() => ({ font: '', measureText: (text: string) => ({ width: text.length * 7 }) })) as never;

const STAGED_PATCH = ['diff --git a/src/staged.ts b/src/staged.ts', 'new file mode 100644', 'index 0000000..3b18e51', '--- /dev/null', '+++ b/src/staged.ts', '@@ -0,0 +1 @@', '+export const staged = 1;', ''].join('\n');
const DIRTY = statusOf({
  dirty: true,
  files: [
    { path: 'src/app.ts', oldPath: null, index: '.', worktree: 'M', untracked: false },
    { path: 'src/staged.ts', oldPath: null, index: 'A', worktree: '.', untracked: false },
    { path: 'scratch.txt', oldPath: null, index: '?', worktree: '?', untracked: true },
  ],
});

type DiffAnswer = { patch: string; files: GitDiffFile[] };
interface ReviewMainOptions {
  status?: GitStatus;
  uncommitted?: DiffAnswer;
}
function reviewMain(options: ReviewMainOptions = {}) {
  // `diff`: a test's own answer to a `git.diff` (a held one), else undefined for the scripted answers below
  // UX wave U5b-2: the three reads, answered where a case scripts them (`branch`, `since`, `commits`)
  const state: {
    status: GitStatus;
    uncommitted: DiffAnswer;
    perFile: Record<string, DiffAnswer>;
    workingFile?: string;
    diff?: (input: Record<string, unknown>) => Promise<ReturnType<typeof ok>> | undefined;
    branch?: () => ReturnType<typeof ok> | Promise<ReturnType<typeof ok>>;
    since?: (input: Record<string, unknown>) => ReturnType<typeof ok> | Promise<ReturnType<typeof ok>>;
    commits?: (input: Record<string, unknown>) => ReturnType<typeof ok> | Promise<ReturnType<typeof ok>>;
  } = {
    perFile: {},
    status: options.status ?? DIRTY,
    uncommitted: options.uncommitted ?? {
      patch: APP_PATCH + STAGED_PATCH,
      files: [...APP_FILES, { path: 'src/staged.ts', oldPath: null, insertions: 1, deletions: 0, binary: false }],
    },
  };
  const main = installFakeMain((name, input) => {
    switch (name) {
      case 'files.read': {
        const content = state.workingFile;
        if (content === undefined) return fail('File not found');
        return ok({ encoding: 'utf8', content, bytes: content.length, offset: 0, length: content.length, truncated: false, mime: 'text/plain', hash: fakeHash(content), utf8: true });
      }
      case 'git.watch':
        return ok(answeredAt(state.status, input));
      case 'git.diff': {
        const held = state.diff?.(input);
        if (held) return held;
        if (typeof input.path === 'string') return ok(state.perFile[input.path] ?? { patch: '', files: [] });
        return ok(input.scope === 'staged' ? { patch: STAGED_PATCH, files: [{ path: 'src/staged.ts', oldPath: null, insertions: 1, deletions: 0, binary: false }] } : state.uncommitted);
      }
      case 'layout.get':
        return ok({ value: null });
      case 'fs.workflows':
        return ok({ runs: [] });
      case 'git.branchCommits':
        return state.branch?.() ?? ok();
      case 'git.changesSince':
        return state.since?.(input) ?? ok();
      case 'git.commitDiff':
        return state.commits?.(input) ?? ok();
      case 'git.worktree.branch': // C10: the main worktree is on main
        return ok({ repoRoot: input.repoRoot, branch: input.branch, head: state.status.head, checkedOutAt: input.branch === 'main' ? '/repo' : null, base: 'main', ahead: 0, merged: true });
      default:
        return ok();
    }
  });
  return { ...main, state };
}

const chipOf = (id: string) => document.querySelector<HTMLButtonElement>(`[data-chip="${id}"]`);
// An element's accessible description, from the ids it names (the word cut's tips describe their owners)
const describedBy = (element: Element | null | undefined) =>
  (element?.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');
// A chip: its scope, greyed (natively, or drawn aria-disabled with its reason), pressed, and its description: a greyed
// chip's reason, the pressed chip's scope words, a commit's chip its subject's (the word cut, T357, P288)
const chips = () => [...document.querySelectorAll<HTMLButtonElement>('[data-chip]')].map((c) => [c.dataset.chip, c.disabled || c.getAttribute('aria-disabled') === 'true', c.getAttribute('aria-pressed'), describedBy(c)]);
const header = () => document.querySelector('[data-review-header]')?.textContent ?? null;
// What the scope reads, where the foot line said it until the word cut (T357): the pressed chip's description, or the
// line that owns the words in a diff tab; the foot line itself is gone, but for a commit HEAD no longer holds (N53)
const scopeWords = () => describedBy(document.querySelector('[data-review-scope-words]') ?? document.querySelector('[data-chip][aria-pressed="true"]'));
const footer = () => document.querySelector('[data-review-footer]')?.textContent ?? null;
const stale = () => document.querySelector('[data-review-stale]')?.textContent ?? null;
// A commit's words, once its foot line's (N51 to N53): its chip's description, and the stale word at rest
const commitWords = () => [scopeWords(), stale()];
const stack = () => document.querySelector<HTMLElement>('[data-review-stack]');
const stackText = () => stack()?.textContent ?? null;
const sections = () => [...document.querySelectorAll<HTMLElement>('[data-review-file]')];
const paths = () => sections().map((section) => section.dataset.reviewFile);
const sectionOf = (path: string) => sections().find((section) => section.dataset.reviewFile === path) ?? null;
const inSection = <E extends HTMLElement = HTMLElement>(path: string, selector: string) => sectionOf(path)?.querySelector<E>(selector) ?? null;
const badgeOf = (path: string) => inSection(path, '[data-review-badge]')?.textContent ?? null;
const countsOf = (path: string) => inSection(path, '[data-review-counts]')?.textContent ?? null;
const pathOf = (path: string) => inSection(path, '[data-review-path]')?.textContent ?? null;
const folded = (path: string) => sectionOf(path)?.hasAttribute('data-folded') ?? null;
const viewed = (path: string) => sectionOf(path)?.hasAttribute('data-viewed') ?? null;
const bodyOf = (path: string) => inSection(path, '[data-review-body]');
const fold = (path: string) => fireEvent.click(inSection(path, '[data-review-fold]')!);
const markViewed = (path: string) => fireEvent.click(inSection(path, '[data-review-viewed]')!);
const hunkLabel = () => document.querySelector('[data-review-hunk]')?.textContent ?? null;
const reads = (path?: string) => main().callsOf('git.diff').filter((input) => input.path === path);
let current: ReturnType<typeof reviewMain> | null = null;
const main = () => current!;

// The diff body is awaited over turns of the event loop, which the fake main's answers, the lazy chunk and React's work
// need, not over a time budget (E11 W-E: a `waitFor` second timed out under load before the body painted).
async function painted(check: () => boolean): Promise<void> {
  for (let turn = 0; turn < 50 && !check(); turn++) await act(() => new Promise<void>((resolve) => setImmediate(resolve)));
  expect(check()).toBe(true);
}

const openReview = (params?: ReviewParams) => act(() => void panelHost.addTool('review', { appSessionId: A, params }));
// UX wave U6b-1: what the session's Files tabs hold, and the main strip's file tabs (none: a file opens beside the chat)
const sideFiles = () => (panelOf(A)?.tabs ?? []).filter((tab) => tab.toolId === 'files').map((tab) => useLayout.getState().panelParams[tab.id]);
const mainFileTabs = () => currentSet(useLayout.getState().main).panes.flatMap((p) => p.tabs).filter((t) => t.kind === 'file');
// Review's tab brought back into view: its body is drawn again, and counts its hunks once it has its diff
async function showReview() {
  act(() => panelHost.selectTab(panelOf(A)!.tabs.find((tab) => tab.toolId === 'review')!.id));
  await waitFor(() => expect(document.querySelector('[data-review-hunk]')?.textContent).toMatch(/^\d+ \/ \d+$/));
}
// UX wave U8c-2: the agent in a worktree of /repo reached by `cd` (a fact on the record), or back at /repo (null)
const WT = '/repo/.claude/worktrees/w1';
const moveTo = (checkout: string | null) =>
  act(() => useSessions.setState((s) => ({ records: new Map(s.records).set(A, record(A, { directory: '/repo', ...(checkout ? { agentFolder: { checkout, cwd: checkout, branch: 'w1', linked: true } } : {}) })) })));

async function attachTranscript(events: SessionEvent[]) {
  const source: TranscriptSource = { subscribe: () => () => {}, snapshot: () => Promise.resolve(events) };
  await act(() => useTranscriptStore.getState().attach(A, source));
}
const changedTurn = () => {
  const divider = useTranscriptStore.getState().rows(A).find((row) => row.kind === 'divider' && row.files?.length);
  if (divider?.kind !== 'divider' || !divider.files?.length) throw new Error('no changed-file divider');
  return { ...divider, files: divider.files };
};

// One file of each kind a header badges, over Uncommitted: a modified file, a new one, a deleted one, a pure rename, a
// binary, a conflict and an untracked file.
const KINDS: DiffAnswer = {
  patch: [
    APP_PATCH,
    ['diff --git a/src/new.ts b/src/new.ts', 'new file mode 100644', 'index 0000000..3b18e51', '--- /dev/null', '+++ b/src/new.ts', '@@ -0,0 +1,2 @@', '+one', '+two', ''].join('\n'),
    ['diff --git a/src/old.ts b/src/old.ts', 'deleted file mode 100644', 'index 3b18e51..0000000', '--- a/src/old.ts', '+++ /dev/null', '@@ -1,2 +0,0 @@', '-one', '-two', ''].join('\n'),
    ['diff --git a/src/a.ts b/src/b.ts', 'similarity index 100%', 'rename from src/a.ts', 'rename to src/b.ts', ''].join('\n'),
    ['diff --git a/logo.png b/logo.png', 'index 1..2 100644', 'Binary files a/logo.png and b/logo.png differ', ''].join('\n'),
    ['diff --git a/src/conflict.ts b/src/conflict.ts', 'index 1..2 100644', '--- a/src/conflict.ts', '+++ b/src/conflict.ts', '@@ -1 +1 @@', '-ours', '+theirs', ''].join('\n'),
  ].join(''),
  files: [
    ...APP_FILES,
    { path: 'src/new.ts', oldPath: null, insertions: 2, deletions: 0, binary: false },
    { path: 'src/old.ts', oldPath: null, insertions: 0, deletions: 2, binary: false },
    { path: 'src/b.ts', oldPath: 'src/a.ts', insertions: 0, deletions: 0, binary: false },
    { path: 'logo.png', oldPath: null, insertions: 0, deletions: 0, binary: true },
    { path: 'src/conflict.ts', oldPath: null, insertions: 1, deletions: 1, binary: false },
  ],
};
const KINDS_STATUS = statusOf({
  dirty: true,
  files: [
    { path: 'src/app.ts', oldPath: null, index: '.', worktree: 'M', untracked: false },
    { path: 'src/conflict.ts', oldPath: null, index: 'U', worktree: 'U', untracked: false },
    { path: 'scratch.txt', oldPath: null, index: '?', worktree: '?', untracked: true },
  ],
});

describe('review tool', () => {
  const offs: (() => void)[] = [];
  // E11 W-E: the diff view's lazy chunk (`@git-diff-view/react` under the React Compiler) is loaded once here, so no
  // case waits on its import, whose transform is the step that grows with the machine's load.
  beforeAll(async () => {
    await import('./FileBody');
    await import('../viewer/CodeView');
  });
  beforeEach(() => {
    resetPanelStores();
    useReview.getState().reset();
    resetDiffTabs();
    useViewer.getState().reset();
    current = reviewMain();
    useSessions.setState((s) => ({ records: new Map(s.records).set(A, record(A, { directory: '/repo' })) }));
    offs.push(connectPanelEvents(), registerPanelTool(reviewTool), registerPanelTool(filesTool)); // UX wave U6b-1: Open opens beside the chat
  });
  afterEach(() => {
    cleanup();
    offs.splice(0).forEach((off) => off());
    for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('opens on Uncommitted for a dirty tree: the chips, the totals without the scope’s name, every file a section in the list’s order, the scope’s words on its chip', async () => {
    openReview(); // before the page renders, so the resting summary never mounts
    render(<TestHost />);
    await waitFor(() => expect(header()).toBe('3 files · +3 −0'));
    expect(chips()).toEqual([
      ['uncommitted', false, 'true', 'main · Working tree against HEAD'],
      ['branch', true, 'false', ''], // UX wave U5b-2: no roster here, so whether the machine serves the reads is not known
      ['turn', true, 'false', 'No files changed in the loaded part of this chat'] /* no chat is loaded here */,
      ['staged', false, 'false', ''],
    ]);
    expect(paths()).toEqual(['src/app.ts', 'src/staged.ts', 'scratch.txt']);
    // the word cut (T357): no foot line; the scope's words are the pressed chip's tooltip and description
    expect(footer()).toBeNull();
    expect(scopeWords()).toBe('main · Working tree against HEAD');
    expect(header()).not.toContain('Working tree');
    // Review reads the diff once (C8a's git store reads none for Review's watch, perf-under-load M7: no change line is
    // drawn here), and the untracked file, whose section is unfolded, is read on its own (as Source control reads it)
    await waitFor(() => expect(reads('scratch.txt')).toEqual([{ directory: '/repo', scope: 'untracked', path: 'scratch.txt' }]));
    expect(reads()).toEqual([{ directory: '/repo', scope: 'all' }]);
  });

  // perf-under-load M7, group C fix (board 951; scalpel-4#5): a diff tab that is shown holds the same scope as a hidden
  // Review. Its re-read neither rebuilds the hidden Review nor makes it read a file on its own; shown again, it draws the
  // new answer.
  it('hidden, takes nothing from a scope another surface re-reads, and draws it when shown again', async () => {
    const view = render(<ShownProvider shown><TestHost /></ShownProvider>);
    openReview();
    await waitFor(() => expect(header()).toBe('3 files · +3 −0'));
    await waitFor(() => expect(reads('scratch.txt')).toHaveLength(1));
    const tab = useReview.getState().hold({ machine: machineFor(A), directory: '/repo', scope: 'uncommitted', read: 'git.diff', against: null, session: A }); // a diff tab, shown
    view.rerender(<ShownProvider shown={false}><TestHost /></ShownProvider>);
    main().state.uncommitted = { patch: APP_PATCH, files: APP_FILES }; // staged.ts is gone
    const before = reads().length;
    act(() => useReview.getState().refresh({ machine: machineFor(A), directory: '/repo', scope: 'uncommitted', read: 'git.diff', against: null, session: A }));
    await waitFor(() => expect(reads().length).toBe(before + 1));
    await act(tick); // the re-read answered
    expect(header(), 'hidden: not rebuilt').toBe('3 files · +3 −0');
    expect(reads('scratch.txt'), 'hidden: no file read through the shown tab’s hold').toHaveLength(1);
    view.rerender(<ShownProvider shown><TestHost /></ShownProvider>);
    await waitFor(() => expect(header()).toBe('2 files · +2 −0'));
    tab();
  });

  it('asks the remote terminal’s page, not the app’s history, for a Last turn outside the window', async () => {
    const id = addressOf(OTHER_MACHINE, 'eng-review' as AppSessionId);
    overRl2(id, {}, 'A');
    const plane = remoteTranscriptOf(id);
    const load = vi.spyOn(plane, 'loadOlder').mockImplementation(() => {});
    try {
      useSessions.setState((s) => ({ records: new Map(s.records).set(id, record(id, { directory: '/repo' })) }));
      await act(() => useTranscriptStore.getState().attach(id, { subscribe: () => () => {}, snapshot: () => Promise.resolve([]) }));
      act(() => useLayout.getState().goTo(id));
      act(() => void panelHost.addTool('review', { appSessionId: id }));
      render(<TestHost />);
      act(() => plane.state.setState({ phase: 'live', more: true }));
      const earlier = await screen.findByRole('button', { name: 'Load earlier messages' });
      expect(load).not.toHaveBeenCalled();
      fireEvent.click(earlier);
      expect(load).toHaveBeenCalledOnce();
      act(() => plane.state.setState({ more: false }));
      expect(screen.queryByRole('button', { name: 'Load earlier messages' })).toBeNull();
      expect(chips().find(([key]) => key === 'turn')?.[3]).toBe('No turn has changed files yet');
    } finally {
      cleanup();
      leaveRl2();
      resetRemoteTranscripts();
    }
  });

  // The right sidebar's design (2026-12-23): Last turn looks in what is loaded, so it offers the page before it, by a press
  it('offers the page of earlier messages while the loaded part holds no changed files, and asks for none by itself', async () => {
    const { older } = ipcSource(A);
    const load = vi.spyOn(older!, 'loadOlder').mockImplementation(() => {});
    await attachTranscript([]);
    act(() => older!.state.setState({ more: true }));
    openReview();
    render(<TestHost />);
    const earlier = await screen.findByRole('button', { name: 'Load earlier messages' });
    expect(load).not.toHaveBeenCalled();
    fireEvent.click(earlier);
    expect(load).toHaveBeenCalledTimes(1);
    act(() => older!.state.setState({ more: false })); // the whole chat is loaded, and holds none
    expect(screen.queryByRole('button', { name: 'Load earlier messages' })).toBeNull();
    expect(chips().find(([id]) => id === 'turn')?.[3]).toBe('No turn has changed files yet');
    load.mockRestore();
  });

  it('shows Staged only while the index differs, and leaves This branch unsettled, with no reason, where the window cannot tell whether the machine serves the reads', async () => {
    main().state.status = statusOf({ dirty: false, branch: null, head: 'fedcba9876543210' });
    main().state.uncommitted = { patch: '', files: [] };
    render(<TestHost />);
    openReview();
    await waitFor(() => expect(chipOf('uncommitted')?.getAttribute('aria-pressed')).toBe('true'));
    expect(chips()).toEqual([
      ['uncommitted', false, 'true', 'detached at fedcba9 · Working tree against HEAD'],
      ['branch', true, 'false', ''],
      ['turn', true, 'false', 'No files changed in the loaded part of this chat'] /* no chat is loaded here */,
    ]);
    await waitFor(() => expect(document.querySelector('[data-review-empty]')?.textContent).toBe('No changes')); // the word cut (T362)
    expect(sections()).toEqual([]);
    expect(document.querySelector('[data-review-toolbar]')).toBeNull();
    expect(footer()).toBeNull();
  });

  it('keeps a failed read’s sentence a plain line in the panel, where the pressed chip has the words', async () => {
    main().state.diff = (input) => (input.path === undefined ? Promise.resolve(fail('git busy')) : undefined);
    openReview();
    render(<TestHost />);
    await waitFor(() => expect(document.querySelector('[data-review-unavailable]')?.textContent).toBe('Diff unavailable: git busy'));
    expect(document.querySelector('[data-review-unavailable]')!.matches('[data-review-scope-words]')).toBe(false);
    expect(document.querySelector<HTMLElement>('[data-review-unavailable]')!.tabIndex).toBe(-1);
    expect(scopeWords()).toBe('main · Working tree against HEAD');
  });

  // The word cut's M3 panel (scalpel-4#2): a chip's scope words come with its own press, under the focus that pressed it;
  // the chip shows them then, not only once the keyboard has left it and come back
  it('shows the scope’s words on the chip just pressed from the keyboard, which keeps the focus', async () => {
    openReview();
    render(<TestHost />);
    await waitFor(() => expect(header()).toBe('3 files · +3 −0'));
    const user = userEvent.setup();
    act(() => chipOf('staged')!.focus());
    expect(screen.queryByRole('tooltip')).toBeNull(); // an unpressed chip has nothing to say
    await user.keyboard(' ');
    await waitFor(() => expect(chipOf('staged')!.getAttribute('aria-pressed')).toBe('true'));
    await waitFor(() => expect(screen.queryByRole('tooltip')?.textContent).toBe('main · Index against HEAD'));
    expect(document.activeElement).toBe(chipOf('staged'));
    expect(scopeWords()).toBe('main · Index against HEAD');
  });

  it('keeps Staged selected but disabled once the index matches HEAD again', async () => {
    render(<TestHost />);
    openReview({ scope: 'staged' });
    await waitFor(() => expect(header()).toBe('1 file · +1 −0'));
    expect(paths()).toEqual(['src/staged.ts']);
    const clean = statusOf({ dirty: true, files: [DIRTY.files[0], DIRTY.files[2]] });
    main().state.status = clean;
    act(() => main().emit('git.changed', { repoRoot: '/repo', status: clean, reason: 'index' }));
    // the word cut (P288): the reason in a person's words, on a chip that keeps the keyboard
    await waitFor(() => expect(chips().find((c) => c[0] === 'staged')).toEqual(['staged', true, 'true', 'Nothing staged']));
    expect(chipOf('staged')!.disabled).toBe(false);
    expect(document.querySelector<HTMLElement>('[data-review]')!.dataset.scope).toBe('staged');
  });

  it('heads each file with its path, a badge for every kind but Modified, its counts, Viewed and Open file ↗, and no menu and no Staged badge', async () => {
    main().state.status = KINDS_STATUS;
    main().state.uncommitted = KINDS;
    openReview();
    render(<TestHost />);
    await waitFor(() => expect(paths()).toEqual(['src/app.ts', 'src/new.ts', 'src/old.ts', 'src/b.ts', 'logo.png', 'src/conflict.ts', 'scratch.txt']));
    expect(paths().map((path) => [path, badgeOf(path!), countsOf(path!)])).toEqual([
      ['src/app.ts', null, '+2 −0'],
      ['src/new.ts', 'Added', '+2'], // a new file shows its added lines alone
      ['src/old.ts', 'Deleted', '+0 −2'],
      ['src/b.ts', 'Renamed', null], // a pure rename: no counts
      ['logo.png', 'Binary', null],
      ['src/conflict.ts', 'Conflict', '+1 −1'],
      ['scratch.txt', 'Untracked', null], // not counted before U5b-2's working-tree read
    ]);
    expect(pathOf('src/app.ts')).toBe('src/app.ts');
    expect(pathOf('src/b.ts')).toBe('src/a.ts → src/b.ts'); // both paths fit (nothing is measured narrower)
    await waitFor(() => expect(inSection('scratch.txt', '[data-review-viewed]')).not.toBeNull());
    for (const path of paths()) {
      expect(inSection(path!, '[data-review-viewed]'), path).not.toBeNull();
      expect(inSection(path!, '[data-open-file]')?.textContent ?? null, path).toBe(path === 'src/old.ts' ? null : 'Open file ↗');
      expect(sectionOf(path!)!.querySelector('[aria-haspopup="menu"]'), path).toBeNull();
    }
    expect(stackText()).not.toContain('Staged');
    expect(bodyOf('logo.png')).toBeNull(); // the word cut (N44): its badge says Binary; no body says it again
    expect(bodyOf('src/b.ts')).toBeNull(); // a rename with no change has no body
    expect(sectionOf('src/old.ts')!.querySelector('[data-review-open-placeholder]')).not.toBeNull(); // its column kept
  });

  it('folds and unfolds at a click on a header; marking Viewed folds; Collapse all reads Expand all, and each acts on every file', async () => {
    openReview();
    render(<TestHost />);
    await waitFor(() => expect(bodyOf('src/app.ts')).not.toBeNull());
    const foldButton = () => inSection('src/app.ts', '[data-review-fold]')!;
    expect(foldButton().getAttribute('aria-expanded')).toBe('true');
    fold('src/app.ts');
    expect(folded('src/app.ts')).toBe(true);
    expect(bodyOf('src/app.ts')).toBeNull();
    expect(foldButton().getAttribute('aria-expanded')).toBe('false');
    fold('src/app.ts');
    expect(folded('src/app.ts')).toBe(false);
    await waitFor(() => expect(bodyOf('src/app.ts')).not.toBeNull());
    markViewed('src/staged.ts');
    expect(viewed('src/staged.ts')).toBe(true);
    expect(folded('src/staged.ts')).toBe(true);
    expect(bodyOf('src/staged.ts')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(paths().map((path) => folded(path!))).toEqual([true, true, true]);
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    expect(paths().map((path) => folded(path!))).toEqual([false, false, false]);
    expect(viewed('src/staged.ts')).toBe(true); // unfolding keeps the mark
    expect(screen.getByRole('button', { name: 'Collapse all' })).toBeTruthy();
    markViewed('src/app.ts'); // opened by the person's own choice: the mark folds it still
    expect([viewed('src/app.ts'), folded('src/app.ts')]).toEqual([true, true]);
  });

  it('past the 8 MiB cap opens every file folded and draws no counter; unfolding one reads that file alone; counts carry the separator', async () => {
    const files = [
      { path: 'src/app.ts', oldPath: null, insertions: 21530, deletions: 4210, binary: false },
      { path: 'vendor/charts.js', oldPath: null, insertions: 18420, deletions: 0, binary: false },
    ];
    main().state.status = statusOf({ dirty: true, files: [DIRTY.files[0], { ...DIRTY.files[0], path: 'vendor/charts.js' }] });
    main().state.uncommitted = { patch: APP_PATCH + 'x'.repeat(REVIEW_SCOPE_BYTES_CAP), files };
    main().state.perFile = { 'src/app.ts': { patch: APP_PATCH, files: APP_FILES } };
    openReview();
    render(<TestHost />);
    await waitFor(() => expect(header()).toBe('2 files · +39,950 −4,210'));
    expect(countsOf('src/app.ts')).toBe('+21,530 −4,210');
    expect(paths().map((path) => folded(path!))).toEqual([true, true]);
    expect(screen.getByRole('button', { name: 'Expand all' })).toBeTruthy();
    expect(hunkLabel()).toBeNull();
    expect(screen.queryByLabelText('Next hunk')).toBeNull();
    await act(tick);
    expect(main().callsOf('git.diff').filter((input) => input.path !== undefined)).toEqual([]);
    fold('src/app.ts');
    await waitFor(() => expect(hunkLabel()).toBe('1 / 2'));
    expect(main().callsOf('git.diff').filter((input) => input.path !== undefined)).toEqual([{ directory: '/repo', scope: 'all', path: 'src/app.ts' }]);
  });

  it('says why a binary file’s own read failed, with Retry, and draws it as a binary once the read answers', async () => {
    const binary = {
      patch: 'diff --git a/logo.png b/logo.png\nindex 1..2 100644\nBinary files a/logo.png and b/logo.png differ\n',
      files: [{ path: 'logo.png', oldPath: null, insertions: 0, deletions: 0, binary: true }],
    };
    main().state.uncommitted = { patch: binary.patch + 'x'.repeat(REVIEW_SCOPE_BYTES_CAP), files: binary.files };
    let failing = true;
    main().state.diff = (input) => (input.path === 'logo.png' ? Promise.resolve(failing ? fail('git busy') : ok(binary)) : undefined);
    openReview();
    render(<TestHost />);
    await waitFor(() => expect(sectionOf('logo.png')).not.toBeNull());
    fold('logo.png');
    await waitFor(() => expect(bodyOf('logo.png')?.textContent).toBe('Diff unavailable: git busyRetry'));
    failing = false;
    fireEvent.click(within(bodyOf('logo.png')!).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(inSection('logo.png', '[data-review-viewed]')).not.toBeNull()); // its header read: a mark can sign it
    expect(reads('logo.png')).toHaveLength(2);
    expect(bodyOf('logo.png')).toBeNull(); // drawn as a binary: its badge says so, and no body (the word cut, N44)
    expect(badgeOf('logo.png')).toBe('Binary');
  });

  it('in a narrow column shows Viewed as a check box and Open file as ↗, which mark and open the file (card 2)', async () => {
    vi.spyOn(reviewLayout, 'width').mockImplementation((element) => (element.matches('[data-review]') ? 380 : 0)); // the side column's own width
    openReview();
    render(<TestHost />);
    await waitFor(() => expect(inSection('src/app.ts', '[data-review-viewed]')).not.toBeNull());
    const box = () => within(sectionOf('src/app.ts')!).getByRole<HTMLInputElement>('checkbox');
    expect(box().checked).toBe(false);
    fireEvent.click(box());
    expect([viewed('src/app.ts'), folded('src/app.ts'), box().checked]).toEqual([true, true, true]);
    const open = within(sectionOf('src/app.ts')!).getByRole('button', { name: 'Open file ↗' });
    expect(open.textContent).toBe('↗');
    fireEvent.click(open);
    expect(sideFiles()).toEqual([expect.objectContaining({ file: '/repo/src/app.ts' })]);
  });

  it('counts hunks across the files, folded or not; ↑ and ↓ move through them; Open file ↗ opens the counter’s hunk in its file, else the file’s first', async () => {
    main().state.status = statusOf({ dirty: true, files: DIRTY.files.slice(0, 2) });
    render(<TestHost />);
    openReview();
    await waitFor(() => expect(hunkLabel()).toBe('1 / 3'));
    expect(screen.getByLabelText('Previous hunk')).toHaveProperty('disabled', true);
    fireEvent.click(inSection('src/app.ts', '[data-open-file]')!);
    expect(sideFiles()).toEqual([expect.objectContaining({ file: '/repo/src/app.ts', line: 5 })]);
    expect(mainFileTabs()).toEqual([]);
    await showReview(); // UX wave U6b-1: the file is in view in Review's place; Review comes back on its hunk
    expect(hunkLabel()).toBe('1 / 3');
    fireEvent.click(screen.getByLabelText('Next hunk'));
    expect(hunkLabel()).toBe('2 / 3');
    fireEvent.click(inSection('src/app.ts', '[data-open-file]')!);
    expect(sideFiles()).toEqual([expect.objectContaining({ file: '/repo/src/app.ts', line: 14 })]); // the same tab, at the new line
    await showReview();
    expect(hunkLabel()).toBe('2 / 3');
    fireEvent.click(screen.getByLabelText('Next hunk'));
    expect(hunkLabel()).toBe('3 / 3'); // across into the next file
    expect(screen.getByLabelText('Next hunk')).toHaveProperty('disabled', true);
    fireEvent.click(inSection('src/app.ts', '[data-open-file]')!);
    expect(sideFiles()).toEqual([expect.objectContaining({ file: '/repo/src/app.ts', line: 5 })]); // its own first hunk
    await showReview();
    fireEvent.click(inSection('src/staged.ts', '[data-open-file]')!);
    expect(sideFiles()).toContainEqual(expect.objectContaining({ file: '/repo/src/staged.ts', line: 1 }));
    expect(mainFileTabs()).toEqual([]);
    await showReview();
    expect(hunkLabel()).toBe('3 / 3');
    fold('src/app.ts');
    expect(hunkLabel()).toBe('3 / 3'); // a folded file's hunks are counted too (M4): a jump unfolds it
  });

  it('lists Last turn with no turn set: chosen, it shows the latest turn that changed files', async () => {
    main().state.status = statusOf({ dirty: false });
    await attachTranscript(journalToEvents(loadSyntheticJournal('edit-and-receipt')));
    const divider = changedTurn();
    render(<TestHost />);
    openReview();
    await waitFor(() => expect(chipOf('turn')).not.toBeNull());
    expect(chipOf('turn')!.disabled).toBe(false);
    fireEvent.click(chipOf('turn')!);
    await waitFor(() => expect(paths()).toEqual(divider.files.map((file) => file.path)));
    expect(chipOf('turn')!.getAttribute('aria-pressed')).toBe('true');
    expect(header()).toBe('3 files · +7 −4');
  });

  it('keeps a file’s drawn diff when a re-read changes another file (its diff object is kept while its text is equal)', async () => {
    main().state.status = statusOf({ dirty: true, files: DIRTY.files.slice(0, 2) });
    openReview();
    render(<TestHost />);
    await painted(() => (bodyOf('src/app.ts')?.querySelector('table') ?? null) !== null && (bodyOf('src/staged.ts')?.querySelector('table') ?? null) !== null);
    const appTable = bodyOf('src/app.ts')!.querySelector('table');
    const stagedTable = bodyOf('src/staged.ts')!.querySelector('table');
    const before = reads().length;
    main().state.uncommitted = { patch: APP_PATCH + STAGED_PATCH.replace('+export const staged = 1;', '+export const staged = 2;'), files: main().state.uncommitted.files };
    act(() => main().emit('git.changed', { repoRoot: '/repo', status: statusOf({ ...DIRTY }), reason: 'worktree' }));
    await waitFor(() => expect(reads()).toHaveLength(before + 1)); // the re-read, 250 ms on
    await painted(() => bodyOf('src/staged.ts')?.textContent?.includes('staged = 2') ?? false);
    expect(bodyOf('src/app.ts')!.querySelector('table')).toBe(appTable); // the same rows, not drawn again
    expect(bodyOf('src/staged.ts')!.querySelector('table')).not.toBe(stagedTable);
  });

  // P5 O7 M8 ("Untracked files"): an untracked file is read as Source control reads it, `git.diff`'s `untracked` scope
  // (the file against /dev/null), so it shows as added; one path serves this Mac's checkout and another machine's
  it('draws an untracked file as added from its own read, opens it at its first line, and drops its section once it is tracked', async () => {
    main().state.perFile['scratch.txt'] = {
      patch: ['diff --git a/scratch.txt b/scratch.txt', 'new file mode 100644', 'index 0000000..ce01362', '--- /dev/null', '+++ b/scratch.txt', '@@ -0,0 +1,2 @@', '+hello', '+there', ''].join('\n'),
      files: [{ path: 'scratch.txt', oldPath: null, insertions: 2, deletions: 0, binary: false }],
    };
    render(<TestHost />);
    openReview({ path: 'scratch.txt' });
    await painted(() => bodyOf('scratch.txt')?.textContent?.includes('there') ?? false);
    expect(reads('scratch.txt')).toEqual([{ directory: '/repo', scope: 'untracked', path: 'scratch.txt' }]);
    expect(document.querySelector('[data-review-note]')).toBeNull();
    fireEvent.click(inSection('scratch.txt', '[data-open-file]')!);
    expect(sideFiles()).toEqual([expect.objectContaining({ file: '/repo/scratch.txt', line: 1 })]);
    await showReview(); // UX wave U6b-1: the file is in view in Review's place
    const tracked = statusOf({ dirty: true, files: DIRTY.files.slice(0, 2) });
    act(() => main().emit('git.changed', { repoRoot: '/repo', status: tracked, reason: 'worktree' }));
    await waitFor(() => expect(paths()).toEqual(['src/app.ts', 'src/staged.ts']));
  });

  // The word cut (T361): an untracked folder's body says what it is, "Untracked folder", where the note called it a file
  it('says “Untracked folder” for an untracked folder, which has no diff and no read of its own', async () => {
    main().state.status = statusOf({ dirty: true, files: [{ path: 'drafts/', oldPath: null, index: '?', worktree: '?', untracked: true }] });
    main().state.uncommitted = { patch: '', files: [] };
    render(<TestHost />);
    openReview();
    await waitFor(() => expect(paths()).toEqual(['drafts/']));
    expect(badgeOf('drafts/')).toBe('Untracked');
    expect(inSection('drafts/', '[data-review-note]')?.textContent).toBe('Untracked folder');
    expect(reads('drafts/')).toEqual([]);
  });

  it('marks a binary file viewed over its header, and drops the mark, unfolding it, when the header changes', async () => {
    const binary = (index: string) => ({
      patch: `diff --git a/logo.png b/logo.png\nindex ${index} 100644\nBinary files a/logo.png and b/logo.png differ\n`,
      files: [{ path: 'logo.png', oldPath: null, insertions: 0, deletions: 0, binary: true }],
    });
    main().state.uncommitted = binary('1..2');
    openReview();
    render(<TestHost />);
    await waitFor(() => expect(inSection('logo.png', '[data-review-viewed]')).not.toBeNull());
    expect(bodyOf('logo.png')).toBeNull(); // the word cut (N44)
    markViewed('logo.png');
    expect([viewed('logo.png'), folded('logo.png')]).toEqual([true, true]);
    main().state.uncommitted = binary('1..3');
    act(() => main().emit('git.changed', { repoRoot: '/repo', status: statusOf({ ...DIRTY }), reason: 'worktree' }));
    await waitFor(() => expect(viewed('logo.png')).toBe(false));
    expect(folded('logo.png')).toBe(false);
  });

  // P5 O7 M8 review: an untracked binary is read in the untracked scope like any untracked file; its read answers a binary
  // patch, so its mark signs that header (the new blob's `index` line), and a changed blob drops it
  it('signs an untracked binary’s mark over the header its read answers, and drops it when the blob changes', async () => {
    const binary = (index: string) => ({
      patch: `diff --git a/scratch.txt b/scratch.txt\nnew file mode 100644\nindex 0000000..${index}\nBinary files /dev/null and b/scratch.txt differ\n`,
      files: [{ path: 'scratch.txt', oldPath: null, insertions: 0, deletions: 0, binary: true }],
    });
    main().state.perFile['scratch.txt'] = binary('9fc36a0');
    render(<TestHost />);
    openReview({ path: 'scratch.txt' });
    // its badge says Untracked, so its body still says it is a binary (the word cut, N44, cuts only what is said twice)
    await waitFor(() => expect(bodyOf('scratch.txt')?.textContent).toBe('Binary file'));
    expect(badgeOf('scratch.txt')).toBe('Untracked');
    markViewed('scratch.txt');
    expect([viewed('scratch.txt'), folded('scratch.txt')]).toEqual([true, true]);
    act(() => main().emit('git.changed', { repoRoot: '/repo', status: statusOf({ ...DIRTY }), reason: 'worktree' }));
    await waitFor(() => expect(reads('scratch.txt')).toHaveLength(2)); // folded, but read to know whether the mark holds
    await act(tick);
    expect([viewed('scratch.txt'), folded('scratch.txt')]).toEqual([true, true]); // the same blob: the mark stands
    main().state.perFile['scratch.txt'] = binary('76ca49d');
    act(() => main().emit('git.changed', { repoRoot: '/repo', status: statusOf({ ...DIRTY }), reason: 'worktree' }));
    await waitFor(() => expect(reads('scratch.txt')).toHaveLength(3));
    await waitFor(() => expect(viewed('scratch.txt')).toBe(false));
    expect(folded('scratch.txt')).toBe(false); // a mark that dropped unfolds its file
  });

  it('keeps viewed marks across unmounts and drops a mark, unfolding the file, when its hunks change', async () => {
    render(<TestHost />);
    openReview();
    await waitFor(() => expect(inSection('src/app.ts', '[data-review-viewed]')).not.toBeNull());
    markViewed('src/app.ts');
    expect(viewed('src/app.ts')).toBe(true);
    act(() => panelHost.showSummary());
    expect(document.querySelector('[data-review]')).toBeNull();
    act(() => panelHost.selectTab(panelOf(A)!.tabs[0].id));
    await waitFor(() => expect(viewed('src/app.ts')).toBe(true));
    expect(folded('src/app.ts')).toBe(true);
    expect(inSection('src/app.ts', '[data-review-viewed]')!.getAttribute('aria-pressed')).toBe('true');
    expect(inSection('src/app.ts', '[data-review-viewed]')!.textContent).toBe('Viewed');
    main().state.uncommitted = { patch: APP_PATCH.replace('+n', '+changed'), files: APP_FILES };
    act(() => main().emit('git.changed', { repoRoot: '/repo', status: statusOf({ ...DIRTY }), reason: 'worktree' }));
    await waitFor(() => expect(viewed('src/app.ts')).toBe(false));
    expect(folded('src/app.ts')).toBe(false);
  });

  it('keeps the mode, a fold and a viewed mark under a pin across a session switch', async () => {
    const user = userEvent.setup();
    useSessions.setState((s) => ({ records: new Map(s.records).set(B, record(B, { directory: '/repo-b' })) }));
    render(<TestHost />);
    act(() => void panelHost.addTool('review', { appSessionId: A, pin: true }));
    await waitFor(() => expect(inSection('src/app.ts', '[data-review-viewed]')).not.toBeNull());
    markViewed('src/app.ts');
    fold('src/staged.ts');
    await user.click(screen.getByRole('button', { name: 'View' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Split' }));
    act(() => useLayout.getState().openSession(B));
    act(() => panelHost.selectTab(useLayout.getState().panelPinned[0].id)); // B's own selection starts on the summary
    await waitFor(() => expect(main().callsOf('git.watch')).toContainEqual({ directory: '/repo-b' }));
    await waitFor(() => expect(header()).toBe('3 files · +3 −0'));
    expect([viewed('src/app.ts'), folded('src/staged.ts')]).toEqual([false, false]); // marks and folds are per directory and scope
    act(() => useLayout.getState().openSession(A));
    await waitFor(() => expect(viewed('src/app.ts')).toBe(true));
    expect(folded('src/staged.ts')).toBe(true);
    expect(document.querySelector<HTMLElement>('[data-review]')!.dataset.mode).toBe('split');
  });

  it('returns to the selected older turn after Review changes scopes, without borrowing a recorded line', async () => {
    const b = builder();
    for (const id of ['first', 'second']) {
      const file = `/repo/${id}.ts`;
      b.turn(id);
      b.toolUse(`edit-${id}`, 'Edit', { file_path: file, old_string: 'old', new_string: id }, `m-${id}`, 0);
      b.result(`edit-${id}`, 'ok', { structured: { filePath: file, structuredPatch: [{ oldStart: 8, oldLines: 1, newStart: 8, newLines: 1, lines: ['-old', `+${id}`] }], userModified: false } });
      b.end([id]);
    }
    await attachTranscript(b.events);
    const turnId = changedTurn().turnId!;
    render(<TestHost />);
    openReview({ scope: 'turn', turnId, path: '/repo/first.ts' });
    await waitFor(() => expect(paths()).toEqual(['/repo/first.ts']));
    expect(chipOf('turn')!.textContent).toBe('Selected turn');
    fireEvent.click(inSection('/repo/first.ts', '[data-open-file]')!);
    expect(sideFiles()).toMatchObject([{ file: '/repo/first.ts', line: null }]);
    await waitFor(() => expect(document.querySelector('[data-refusal]')).not.toBeNull());
    openReview({ scope: 'uncommitted' });
    await waitFor(() => expect(paths()).toContain('src/app.ts'));
    act(() => panelHost.selectTab(panelOf(A)!.tabs.find((tab) => tab.toolId === 'files')!.id));
    fireEvent.click(await screen.findByRole('button', { name: 'Back to Review' }));
    await waitFor(() => expect(paths()).toEqual(['/repo/first.ts']));
    expect(chipOf('turn')!.getAttribute('aria-pressed')).toBe('true');
  });

  it.each([
    ['/repo/README.md', '/repo/README.md', 'something else'],
    ['src/README.md', '/repo/src/README.md', 'the change'],
  ])('checks the recorded edit against the current line and returns to the reported path: %s', async (file, resolved, current) => {
    const b = builder();
    b.turn('user');
    b.toolUse('edit', 'Edit', { file_path: file, old_string: 'old', new_string: 'the change' }, 'm1', 0);
    b.result('edit', 'ok', { structured: { filePath: file, structuredPatch: [{ oldStart: 2, oldLines: 1, newStart: 2, newLines: 1, lines: ['-old', '+the change'] }], userModified: false } });
    b.end(['user']);
    main().state.workingFile = `Title\r\n${current}\r\n`;
    await attachTranscript(b.events);
    render(<TestHost />);
    openReview({ scope: 'turn', turnId: changedTurn().turnId! });
    await waitFor(() => expect(paths()).toEqual([file]));
    fireEvent.click(inSection(file, '[data-open-file]')!);
    expect(sideFiles()).toMatchObject([{ file: resolved, line: null }]); // even a validated jump isn't persisted
    if (current === 'the change') {
      await waitFor(() => expect(document.querySelector('.cm-flash-line')?.textContent).toBe('the change'));
    } else {
      await waitFor(() => expect(screen.getByRole('button', { name: 'Source' })).toBeTruthy());
      expect(document.querySelector('.cm-editor')).toBeNull();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Back to Review' }));
    await waitFor(() => expect(paths()).toEqual([file]));
    expect(document.querySelector('[data-review-missing]')).toBeNull();
  });

  it('preserves a dirty editor and selection on the round trip; a different checkout cannot reuse the link', async () => {
    main().state.workingFile = 'a\nb\nc\nd\ne\nf\n';
    render(<TestHost />);
    openReview({ scope: 'uncommitted' });
    await waitFor(() => expect(paths()).toContain('src/app.ts'));
    fireEvent.click(inSection('src/app.ts', '[data-open-file]')!);
    const editor = () => EditorView.findFromDOM(document.querySelector('.cm-editor') as HTMLElement)!;
    await waitFor(() => expect(document.querySelector('.cm-editor')).not.toBeNull());
    act(() => editor().dispatch({ changes: { from: 0, insert: 'mine\n' }, selection: { anchor: 0, head: 4 } }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to Review' }));
    await waitFor(() => expect(paths()).toContain('src/app.ts'));
    fireEvent.click(inSection('src/app.ts', '[data-open-file]')!);
    expect(sideFiles()).toMatchObject([{ file: '/repo/src/app.ts', line: null }]);
    await waitFor(() => expect(document.querySelector('.cm-editor')).not.toBeNull());
    expect(editor().state.doc.toString()).toBe('mine\na\nb\nc\nd\ne\nf\n');
    expect(editor().state.selection.main).toMatchObject({ anchor: 0, head: 4 });
    expect(main().callsOf('files.write')).toEqual([]);
    moveTo(WT);
    expect(screen.getByRole('button', { name: 'Back to Review' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('names a missing file instead of silently showing a different change, then clears that request on aggregate open', async () => {
    render(<TestHost />);
    openReview({ scope: 'uncommitted', path: 'src/gone.ts' });
    await waitFor(() => expect(paths()).toContain('src/app.ts'));
    expect(document.querySelector('[data-review-missing]')?.textContent).toContain('src/gone.ts');
    openReview({ scope: 'uncommitted' });
    await waitFor(() => expect(document.querySelector('[data-review-missing]')).toBeNull());
  });

  it('opens a turn in its originating conversation even while another session is focused', async () => {
    useSessions.setState((s) => ({ records: new Map(s.records).set(B, record(B, { directory: '/repo-b' })) }));
    await attachTranscript(journalToEvents(loadSyntheticJournal('edit-and-receipt')));
    const divider = changedTurn();
    act(() => useLayout.getState().openSession(B));
    act(() => codeTranscriptActions.reviewChanges(divider.turnId!, undefined, A));
    expect(panelOf(A)?.tabs.map((tab) => tab.toolId) ?? []).toContain('review');
    expect(panelOf(B)?.tabs.some((tab) => tab.toolId === 'review')).not.toBe(true);
    expect(useLayout.getState().shown, 'its session is not brought forward (session tabs, Binding 6)').toBe(B);
    render(<TestHost />);
    act(() => useLayout.getState().goTo(A));
    await waitFor(() => expect(paths()).toEqual(divider.files.map((file) => file.path)));
  });

  it('shows Last turn from divider metadata and C6’s activity, the same with the turn collapsed and expanded', async () => {
    main().state.status = statusOf({ dirty: false }); // a clean tree: C8a's git store reads no diff either
    await attachTranscript(journalToEvents(loadSyntheticJournal('edit-and-receipt')));
    const divider = changedTurn();
    expect(useTranscriptStore.getState().rows(A).some((row) => row.kind === 'receipt')).toBe(false);
    expect(useTranscriptStore.getState().rows(A).some((row) => row.kind === 'group' || row.kind === 'cell')).toBe(false); // a closed turn collapses
    render(<TestHost />);
    openReview({ scope: 'turn', turnId: divider.turnId!, path: divider.files[1].path });
    await painted(() => (bodyOf(divider.files[1].path)?.querySelector('table') ?? null) !== null);
    expect(chips().map((c) => [c[0], c[2]])).toEqual([
      ['uncommitted', 'false'],
      ['branch', 'false'],
      ['turn', 'true'],
    ]);
    expect(header()).toBe('3 files · +7 −4');
    expect(paths()).toEqual([
      '/tmp/maws-synth-edit-and-receipt/src/app.ts',
      '/tmp/maws-synth-edit-and-receipt/src/store.ts',
      '/tmp/maws-synth-edit-and-receipt/src/util/rows.ts',
    ]);
    expect(pathOf('/tmp/maws-synth-edit-and-receipt/src/app.ts')).toBe('/tmp/maws-synth-edit-and-receipt/src/app.ts'); // outside the repository: absolute
    const collapsed = { paths: paths(), body: stackText() };
    expect(collapsed.body).toContain('+'); // an edit's added lines
    act(() => useTranscriptStore.getState().expandAll(A, { cells: true }));
    expect(useTranscriptStore.getState().rows(A).some((row) => row.kind === 'group' || row.kind === 'cell')).toBe(true);
    expect({ paths: paths(), body: stackText() }).toEqual(collapsed);
    expect(main().callsOf('git.diff')).toEqual([]); // Last turn reads no git
  });

  it('shows a child agent’s edit from its own activity entry', async () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('a1', 'Agent', { description: 'Fix it', prompt: 'fix' }, 'm1', 0);
    b.emit('subagent.started', { taskId: task('agent-1'), toolUseId: tool('a1'), description: 'Fix it', subagentType: 'general-purpose', isBackground: false, spawnDepth: 1, prompt: 'fix' });
    const child = { parentToolUseId: parent('a1') };
    b.emit('tool.use', { toolUseId: tool('c1'), toolName: 'Edit', input: { file_path: '/repo/child.ts', old_string: 'alpha', new_string: 'omega' }, apiMessageId: api('mc'), messageUuid: uuid('mc-u0') }, child);
    const hunk = { oldStart: 3, oldLines: 1, newStart: 3, newLines: 1, lines: ['-alpha', '+omega'] };
    b.emit('tool.result', { toolUseId: tool('c1'), content: 'ok' as never, isError: false, structured: { filePath: '/repo/child.ts', structuredPatch: [hunk], userModified: false }, spillPath: null, denial: null, safeguard: 'not_evaluated', messageUuid: uuid('c1-result') }, child);
    b.emit('subagent.finished', { taskId: task('agent-1'), status: 'completed', summary: 'done', outputFile: null, reason: null });
    b.text('m2', 0, 'Done.');
    b.end(['u1']);
    await attachTranscript(b.events);
    const divider = changedTurn();
    render(<TestHost />);
    openReview({ scope: 'turn', turnId: divider.turnId! });
    await painted(() => stackText()?.includes('omega') ?? false);
    expect(paths()).toEqual(['/repo/child.ts']);
    await waitFor(() => expect([pathOf('/repo/child.ts'), badgeOf('/repo/child.ts'), countsOf('/repo/child.ts')]).toEqual(['child.ts', null, '+1 −1'])); // inside the repository: relative, once the status answers
    expect(stackText()).toContain('alpha');
    fireEvent.click(inSection('/repo/child.ts', '[data-open-file]')!);
    expect(sideFiles()).toEqual([expect.objectContaining({ file: '/repo/child.ts', line: null })]); // a recorded edit isn't a working-tree line
  });

  it('draws each edit of a file as its own block: a Write, an overlapping Edit, and a later edit above', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const b = builder();
    b.turn('u1');
    const file = '/repo/two.ts';
    const lines = Array.from({ length: 12 }, (_, i) => `l${i + 1}`);
    const edit = (id: string, name: string, input: Record<string, unknown>, hunk: { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] }, extra = {}) => {
      b.toolUse(id, name, { file_path: file, ...input }, `m-${id}`, 0);
      b.result(id, 'ok', { structured: { filePath: file, structuredPatch: [hunk], userModified: false, ...extra } });
    };
    edit('w1', 'Write', { content: `${lines.join('\n')}\n` }, { oldStart: 1, oldLines: 0, newStart: 1, newLines: 12, lines: lines.map((l) => `+${l}`) }, { type: 'create', originalFile: null });
    edit('e1', 'Edit', { old_string: 'l8', new_string: 'EIGHT' }, { oldStart: 7, oldLines: 5, newStart: 7, newLines: 5, lines: [' l7', '-l8', '+EIGHT', ' l9', ' l10', ' l11'] });
    edit('e2', 'Edit', { old_string: 'l3', new_string: 'l3\nABOVE' }, { oldStart: 2, oldLines: 3, newStart: 2, newLines: 4, lines: [' l2', ' l3', '+ABOVE', ' l4'] });
    b.text('m9', 0, 'Done.');
    b.end(['u1']);
    main().state.status = statusOf({ dirty: false });
    await attachTranscript(b.events);
    const divider = changedTurn();
    render(<TestHost />);
    openReview({ scope: 'turn', turnId: divider.turnId! });
    await waitFor(() => expect(document.querySelectorAll('[data-review-block]')).toHaveLength(3));
    await waitFor(() => expect(hunkLabel()).toBe('1 / 3'));
    for (const text of ['+l12', '+EIGHT', '+ABOVE']) expect(stackText()).toContain(text); // every edit's hunk drawn
    fireEvent.click(screen.getByLabelText('Next hunk'));
    fireEvent.click(screen.getByLabelText('Next hunk'));
    expect(hunkLabel()).toBe('3 / 3');
    fireEvent.click(inSection(file, '[data-open-file]')!);
    expect(sideFiles()).toEqual([expect.objectContaining({ file, line: null })]); // no jump to the third block’s historical coordinates
    // No warning from the diff view, save the store library's own timing note, which a loaded machine triggers.
    const warned = warn.mock.calls.filter(([first]) => !(typeof first === 'string' && first.startsWith('[reactivity-store]')));
    expect(warned).toEqual([]);
    warn.mockRestore();
  });

  // Landing 2 review (board 951, sweep#5): the transcript store evicts a key after 16 newer detaches. A child's turn
  // selected in Review stays reachable: the tab keeps the key holding it, hidden or shown, until its selection changes
  // or the tab closes; another scope shown keeps the saved turn too, which Last turn returns to (`selectLastTurn`).
  it('keeps a selected child turn loaded past the transcript store’s eviction, hidden and under another scope, until the tab lets it go', async () => {
    const child = `${A}:a1`;
    const events = journalToEvents(loadSyntheticJournal('edit-and-receipt'));
    const fixed = (snapshot: SessionEvent[]): TranscriptSource => ({ subscribe: () => () => {}, snapshot: () => Promise.resolve(snapshot) });
    await act(() => useTranscriptStore.getState().attach(child, fixed(events)));
    const divider = useTranscriptStore.getState().rows(child).find((row) => row.kind === 'divider' && row.files?.length);
    const tab = {};
    const shown = renderHook((scope: 'turn' | 'uncommitted') => useReviewData({ appSessionId: A, directory: '/repo', scope, turnId: divider!.turnId!, tab }), { initialProps: 'turn' });
    expect(shown.result.current.list.phase).toBe('ready');
    shown.rerender('uncommitted'); // Uncommitted chosen: the tab keeps its turn
    shown.unmount(); // the tab hidden: its body unmounts
    const evict = async () => {
      for (let n = 0; n <= DETACHED_KEPT; n++) {
        await act(() => useTranscriptStore.getState().attach(`other-${n}`, fixed([])));
        act(() => useTranscriptStore.getState().detach(`other-${n}`));
      }
    };
    act(() => useTranscriptStore.getState().detach(child)); // the child's transcript closed
    await evict();
    const again = renderHook(() => useReviewData({ appSessionId: A, directory: '/repo', scope: 'turn', turnId: divider!.turnId!, tab }));
    expect(again.result.current.list.phase, 'shown again').toBe('ready');
    again.unmount();
    act(() => useReview.getState().releaseTab(tab)); // the tab closed
    await evict();
    expect(useTranscriptStore.getState().entries[child], 'let go with the tab').toBeUndefined();
  });

  it('brings a requested file’s section to the top and unfolds it, re-targeting the shown Review in place', async () => {
    await attachTranscript(journalToEvents(loadSyntheticJournal('edit-and-receipt')));
    const divider = changedTurn();
    render(<TestHost />);
    openReview();
    await waitFor(() => expect(paths()).toHaveLength(3));
    fold('src/staged.ts');
    const shell = document.querySelector('[data-review]');
    const page = fakeStackLayout({ viewport: 60 });
    try {
      await page.settle();
      openReview({ scope: 'uncommitted', path: 'src/staged.ts' });
      await page.settle();
      expect(folded('src/staged.ts')).toBe(false);
      const top = page.topOf(sectionOf('src/staged.ts')!);
      expect(top).toBeGreaterThan(0);
      expect(stack()!.scrollTop).toBe(top);
      openReview(); // an open with no params decides nothing new: the scope and the place stand
      await waitFor(() => expect(chipOf('uncommitted')?.getAttribute('aria-pressed')).toBe('true'));
      await page.settle();
      expect(stack()!.scrollTop).toBe(top);
      expect(document.querySelector('[data-review]')).toBe(shell); // re-targeted in place, never unmounted
      expect(panelOf(A)?.tabs).toHaveLength(1);
    } finally {
      page.restore();
    }
    act(() => codeTranscriptActions.reviewChanges(divider.turnId!, divider.files[2].path));
    await waitFor(() => expect(chipOf('turn')?.getAttribute('aria-pressed')).toBe('true'));
    expect(paths()).toContain(divider.files[2].path);
    expect(panelOf(A)?.tabs).toHaveLength(1);
  });

  // UX wave U8c-2 (M4 decision 5, §I): a change of the session's working folder starts Review over there (the scope decided
  // again); the viewed marks and folds are the checkout's, found again on return.
  it('starts over in the agent’s new folder, and finds a checkout’s viewed marks again on return', async () => {
    render(<TestHost />);
    openReview();
    await waitFor(() => expect(inSection('src/app.ts', '[data-review-viewed]')).not.toBeNull());
    markViewed('src/app.ts'); // in /repo
    expect(viewed('src/app.ts')).toBe(true);
    fireEvent.click(chipOf('staged')!);
    await waitFor(() => expect(paths()).toEqual(['src/staged.ts']));
    moveTo(WT);
    await waitFor(() => expect(main().callsOf('git.diff')).toContainEqual({ directory: WT, scope: 'all' }));
    await waitFor(() => expect(chipOf('uncommitted')?.getAttribute('aria-pressed')).toBe('true')); // decided again for the new folder
    await waitFor(() => expect(paths()).toEqual(['src/app.ts', 'src/staged.ts', 'scratch.txt']));
    expect(viewed('src/app.ts')).toBe(false); // marked in the other checkout
    moveTo(null);
    await waitFor(() => expect(viewed('src/app.ts')).toBe(true));
  });

  // UX wave U8b (A8, l5-code-16): the line is a control named Open changes, its counts its description, and Environment is
  // open. The word cut (P36, T364): "+3 −0 · 3 files", the untracked count its tooltip and part of its description, no
  // staged count
  it('fills the Environment card’s change line as a control that opens Review', async () => {
    render(<QueryClientProvider client={queryClient}><FloatingSummary appSessionId={A} /><TestHost /></QueryClientProvider>);
    await waitFor(() => expect(screen.getByTestId('change-line').textContent).toBe('+3 −0 · 3 files'));
    const line = screen.getByRole('button', { name: 'Open changes', description: '+3 −0 · 3 files 1 untracked' });
    expect(line.textContent).toBe('+3 −0 · 3 files›');
    fireEvent.click(line);
    await waitFor(() => expect(header()).toBe('3 files · +3 −0'));
    expect(paths()).toEqual(['src/app.ts', 'src/staged.ts', 'scratch.txt']);
  });
});

// UX wave U5b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U5b-review-source-control.md, M9; §E): "This branch" is the
// working tree against the merge base with the repository's default branch, for every session, and a new file's lines are
// counted, in its header and in the totals. The machine serves the reads (its `capabilities` list `rl2.git-reads`).
describe('This branch and the new files counted (UX wave U5b-2)', () => {
  const offs: (() => void)[] = [];
  const MERGE_BASE = '9d0c1b2a39485766a5b4c3d2e1f0a9b8c7d6e5f4';
  const FEATURE = statusOf({
    branch: 'feature/x',
    upstream: 'origin/feature/x',
    dirty: true,
    files: [
      { path: 'src/app.ts', oldPath: null, index: '.', worktree: 'M', untracked: false },
      { path: 'notes/berths.md', oldPath: null, index: '?', worktree: '?', untracked: true },
    ],
  });
  const COMMITTED = ['diff --git a/src/committed.ts b/src/committed.ts', 'index 5..6 100644', '--- a/src/committed.ts', '+++ b/src/committed.ts', '@@ -1,2 +1,3 @@', ' one', '+two', ' three', ''].join('\n');
  const COMMITTED_FILE = { path: 'src/committed.ts', oldPath: null, insertions: 1, deletions: 0, binary: false };
  const UNTRACKED = [{ path: 'notes/berths.md', insertions: 12, binary: false }];
  const branchAnswer = (over: Record<string, unknown> = {}) =>
    ok({ base: { ref: 'origin/main', mergeBase: MERGE_BASE }, upstream: 'origin/feature/x', commits: [], counts: { all: 1, notPushed: 1, pushed: 0 }, behind: 0, ...over });
  const serveReads = (capabilities: string[] = ['rl2.git-reads']) =>
    useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: '2026-11-15T10:00:00.000Z', generation: 0, capabilities }]);

  beforeAll(async () => {
    await import('./FileBody');
  });
  beforeEach(() => {
    resetPanelStores();
    useReview.getState().reset();
    resetDiffTabs();
    useViewer.getState().reset();
    useBranchReads.getState().reset();
    current = reviewMain({ status: FEATURE, uncommitted: { patch: APP_PATCH, files: APP_FILES } }); // git.diff's answer where the reads are not served
    main().state.branch = () => branchAnswer();
    main().state.since = (input) =>
      ok(input.against === 'HEAD' ? { patch: APP_PATCH, files: APP_FILES, untracked: UNTRACKED } : { patch: COMMITTED + APP_PATCH, files: [COMMITTED_FILE, ...APP_FILES], untracked: UNTRACKED });
    useSessions.setState((s) => ({ records: new Map(s.records).set(A, record(A, { directory: '/repo' })) }));
    offs.push(connectPanelEvents(), connectPanelHost(), registerPanelTool(reviewTool), registerPanelTool(filesTool)); // connected: what waits for a session is opened as it is shown
  });
  afterEach(() => {
    cleanup();
    offs.splice(0).forEach((off) => off());
    useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
    useBranchReads.getState().reset();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shows a new file of twelve lines as "+12" beside "Untracked", and counts it in the totals, in Uncommitted and in This branch, which is measured against the merge base with the default branch', async () => {
    serveReads();
    openReview();
    render(<TestHost />);
    await waitFor(() => expect(paths()).toEqual(['src/app.ts', 'notes/berths.md']));
    expect(main().callsOf('git.changesSince')).toContainEqual({ directory: '/repo', against: 'HEAD' });
    expect(badgeOf('notes/berths.md')).toBe('Untracked');
    expect(countsOf('notes/berths.md')).toBe('+12');
    expect(header()).toBe('2 files · +14 −0');
    fireEvent.click(chipOf('branch')!);
    await waitFor(() => expect(paths()).toEqual(['src/committed.ts', 'src/app.ts', 'notes/berths.md']));
    expect(countsOf('notes/berths.md')).toBe('+12');
    expect(header()).toBe('3 files · +15 −0');
    expect(main().callsOf('git.changesSince')).toContainEqual({ directory: '/repo', against: MERGE_BASE });
    expect(scopeWords()).toBe('feature/x · Since origin/main');
  });

  it('measures a worktree session against the same default branch, not what the main checkout has checked out', async () => {
    main().state.status = statusOf({ ...FEATURE, isWorktree: true, branch: 'feature/y', dirty: false, files: [] });
    serveReads();
    openReview();
    render(<TestHost />);
    await waitFor(() => expect(scopeWords()).toBe('feature/y · Since origin/main')); // a clean tree opens on This branch
    expect(main().callsOf('git.worktree.branch')).toEqual([]);
  });

  it('reads This branch again when the branch read answers another merge base', async () => {
    const MOVED = '1111111111111111111111111111111111111111';
    serveReads();
    openReview({ scope: 'branch' });
    render(<TestHost />);
    await waitFor(() => expect(main().callsOf('git.changesSince')).toContainEqual({ directory: '/repo', against: MERGE_BASE }));
    main().state.branch = () => branchAnswer({ base: { ref: 'origin/main', mergeBase: MOVED }, behind: 2 });
    act(() => main().emit('git.changed', { repoRoot: '/repo', status: FEATURE, reason: 'refs' }));
    await waitFor(() => expect(main().callsOf('git.changesSince')).toContainEqual({ directory: '/repo', against: MOVED }));
  });

  it('ends the totals with the new files not counted past the caps', async () => {
    main().state.status = statusOf({ ...FEATURE, files: [...FEATURE.files, { path: 'big.csv', oldPath: null, index: '?', worktree: '?', untracked: true }, { path: 'more.md', oldPath: null, index: '?', worktree: '?', untracked: true }] });
    main().state.since = () => ok({ patch: APP_PATCH, files: APP_FILES, untracked: [...UNTRACKED, { path: 'big.csv', insertions: null, binary: false }] }); // big.csv past its byte cap, more.md past the count's files
    serveReads();
    openReview();
    render(<TestHost />);
    await waitFor(() => expect(header()).toBe('4 files · +14 −0 · 2 untracked not counted'));
    expect(countsOf('big.csv')).toBeNull();
    expect(countsOf('more.md')).toBeNull();
  });

  it('where the machine does not serve the reads, reads Uncommitted with git.diff, its new files uncounted and named in the totals, and turns This branch off with its sentence (R2)', async () => {
    serveReads(['rl2.project-acts']);
    openReview();
    render(<TestHost />);
    await waitFor(() => expect(header()).toBe('2 files · +2 −0 · 1 untracked not counted'));
    expect(chips().find((c) => c[0] === 'branch')).toEqual(['branch', true, 'false', 'This branch needs a newer MAWS on this Mac']);
    expect(countsOf('notes/berths.md')).toBeNull();
    expect(reads()).toContainEqual({ directory: '/repo', scope: 'all' });
    expect(main().callsOf('git.changesSince')).toEqual([]);
    expect(main().callsOf('git.branchCommits')).toEqual([]);
  });

  // ---- a commit in Review (S13, S14, S16 to S18, S20, S22) -----------------------------------------------------------------
  const SHA = '3f9a1c27b84e5d60a1f2c3b4d5e6f708192a3b4c';
  const OTHER_SHA = 'aa11bb22cc33dd44ee55ff6600778899aabbccdd';
  const commitOf = (sha: string) => ({ sha, shortSha: sha.slice(0, 7), author: 'Ada', authoredAt: '2026-11-14T10:00:00.000Z', subject: 'Quote the berth names', parents: ['0000000000000000000000000000000000000001'] });
  const commitAnswer = (sha: string) => ok({ commit: commitOf(sha), onHead: true, patch: COMMITTED + APP_PATCH, files: [COMMITTED_FILE, ...APP_FILES] });
  const openCommitted = (commit: string, path?: string) => act(() => void panelHost.addTool('review', { appSessionId: A, params: { scope: 'commit', commit, ...(path ? { path } : {}) } }));

  it('opens the working file, not a line in the commit, and returns to the exact commit', async () => {
    serveReads();
    main().state.commits = (input) => commitAnswer(input.commit as string);
    openCommitted(SHA);
    render(<TestHost />);
    await waitFor(() => expect(paths()).toContain('src/committed.ts'));
    fireEvent.click(within(sectionOf('src/committed.ts')!).getByRole('button', { name: /Open working file/ }));
    expect(sideFiles()).toMatchObject([{ file: '/repo/src/committed.ts', line: null }]);
    openCommitted(OTHER_SHA);
    await waitFor(() => expect(chipOf('commit')?.textContent).toBe('Commit aa11bb2'));
    act(() => panelHost.selectTab(panelOf(A)!.tabs.find((tab) => tab.toolId === 'files')!.id));
    const back = await screen.findByRole('button', { name: 'Back to Review' });
    expect(describedBy(back)).toContain('Commit 3f9a1c2');
    fireEvent.click(back);
    await waitFor(() => expect(chipOf('commit')?.textContent).toBe('Commit 3f9a1c2'));
    expect(chipOf('commit')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('opens a commit: its chip listed and pressed, its subject the title, the totals without a scope word, its files, and its footer; HEAD moving asks one membership check, whose answer ends the footer (S13, S17)', async () => {
    serveReads();
    main().state.commits = (input) => (input.patch === false ? ok({ commit: commitOf(SHA), onHead: false, patch: '', files: [] }) : commitAnswer(SHA));
    openCommitted(SHA, 'src/app.ts');
    render(<TestHost />);
    await waitFor(() => expect(commitWords()).toEqual(['Quote the berth names', null]));
    expect(chips().find((c) => c[0] === 'commit')).toEqual(['commit', false, 'true', 'Quote the berth names']);
    expect(chipOf('commit')!.textContent).toBe('Commit 3f9a1c2');
    expect(header()).toBe('2 files · +3 −0');
    expect(paths()).toEqual(['src/committed.ts', 'src/app.ts']);
    expect(main().callsOf('git.commitDiff')).toEqual([{ directory: '/repo', commit: SHA }]);
    const amended = { ...FEATURE, head: 'fedcba9876543210' };
    main().state.status = amended;
    act(() => main().emit('git.changed', { repoRoot: '/repo', status: amended, reason: 'head' }));
    await waitFor(() => expect(commitWords()).toEqual(['Quote the berth names', 'Not on feature/x now']));
    expect(main().callsOf('git.commitDiff')).toEqual([
      { directory: '/repo', commit: SHA },
      { directory: '/repo', commit: SHA, patch: false },
    ]);
  });

  it('holds the commit’s read open: This branch chosen meanwhile is shown and the chip stays listed; chosen again, the chip reads nothing more (S14)', async () => {
    serveReads();
    const first = deferred<ReturnType<typeof ok>>();
    main().state.commits = () => first.promise;
    openCommitted(SHA);
    render(<TestHost />);
    await waitFor(() => expect(main().callsOf('git.commitDiff')).toHaveLength(1));
    fireEvent.click(chipOf('branch')!);
    await waitFor(() => expect(scopeWords()).toBe('feature/x · Since origin/main'));
    expect(chipOf('commit')?.getAttribute('aria-pressed')).toBe('false');
    first.resolve(commitAnswer(SHA));
    await waitFor(() => expect(describedBy(chipOf('commit'))).toBe('Quote the berth names'));
    fireEvent.click(chipOf('commit')!);
    await waitFor(() => expect(paths()).toEqual(['src/committed.ts', 'src/app.ts']));
    expect(main().callsOf('git.commitDiff')).toHaveLength(1); // one read in all
  });

  it('keeps a commit’s marks its own: a file marked Viewed in one commit is not marked in another or in This branch (S18)', async () => {
    serveReads();
    main().state.commits = (input) => commitAnswer(input.commit as string);
    openCommitted(SHA);
    render(<TestHost />);
    await waitFor(() => expect(paths()).toEqual(['src/committed.ts', 'src/app.ts']));
    markViewed('src/app.ts');
    await waitFor(() => expect(viewed('src/app.ts')).toBe(true));
    openCommitted(OTHER_SHA);
    await waitFor(() => expect(chipOf('commit')?.textContent).toBe('Commit aa11bb2'));
    await waitFor(() => expect(paths()).toEqual(['src/committed.ts', 'src/app.ts']));
    expect(viewed('src/app.ts')).toBe(false);
    fireEvent.click(chipOf('branch')!);
    await waitFor(() => expect(paths()).toEqual(['src/committed.ts', 'src/app.ts', 'notes/berths.md']));
    expect(viewed('src/app.ts')).toBe(false);
  });

  it('a diff tab whose ref names a commit on a machine without the reads says so and sends nothing (S20)', async () => {
    serveReads([]);
    const tab = { kind: 'diff' as const, id: 'diff-commit', appSessionId: A, ref: `commit:${SHA}`, pinned: false };
    render(<DiffTab tab={tab} />);
    await waitFor(() => expect(document.querySelector('[data-review-unavailable]')?.textContent).toBe('Diff unavailable: this Mac’s MAWS needs updating'));
    expect(main().callsOf('git.commitDiff')).toEqual([]);
  });

  it('a commit’s read that failed offline says so with Retry, which brings the diff; so does the machine heard again (S22)', async () => {
    serveReads();
    let fails = true;
    main().state.commits = () => (fails ? ({ ok: false, error: { code: 'host_unavailable', message: 'the link dropped' } } as never) : commitAnswer(SHA));
    openCommitted(SHA);
    render(<TestHost />);
    await waitFor(() => expect(document.querySelector('[data-review-unavailable]')?.textContent).toBe('Diff unavailable: This Mac doesn’t answerRetry'));
    fails = false;
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-review-retry]')!);
    await waitFor(() => expect(paths()).toEqual(['src/committed.ts', 'src/app.ts']));
    expect(main().callsOf('git.commitDiff')).toHaveLength(2);

    act(() => useReview.getState().reset());
    fails = true;
    openCommitted(OTHER_SHA);
    await waitFor(() => expect(document.querySelector('[data-review-retry]')).not.toBeNull());
    const calls = main().callsOf('git.commitDiff').length;
    fails = false;
    act(() => useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'down', since: '2026-11-15T10:01:00.000Z', generation: 0, capabilities: ['rl2.git-reads'] }]));
    act(() => useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: '2026-11-15T10:02:00.000Z', generation: 1, capabilities: ['rl2.git-reads'] }]));
    await waitFor(() => expect(main().callsOf('git.commitDiff')).toHaveLength(calls + 1));
    await waitFor(() => expect(paths()).toEqual(['src/committed.ts', 'src/app.ts']));
  });

  // M9 fix 2 (Decision Log 38, 2): a commit's membership belongs to the hold that asked it; reopened, the fresh read's stands
  it('reopened after HEAD moved, shows the fresh read’s membership, not the last check’s', async () => {
    serveReads();
    main().state.commits = (input) => (input.patch === false ? ok({ commit: commitOf(SHA), onHead: false, patch: '', files: [] }) : commitAnswer(SHA));
    openCommitted(SHA);
    render(<TestHost />);
    await waitFor(() => expect(commitWords()).toEqual(['Quote the berth names', null]));
    const moved = { ...FEATURE, head: 'fedcba9876543210' };
    main().state.status = moved;
    act(() => main().emit('git.changed', { repoRoot: '/repo', status: moved, reason: 'head' }));
    await waitFor(() => expect(commitWords()).toEqual(['Quote the berth names', 'Not on feature/x now']));
    await act(() => panelHost.closeTab(panelOf(A)!.tabs.find((tab) => tab.toolId === 'review')!.id));
    await waitFor(() => expect(commitWords()).toEqual(['', null]));
    main().state.status = FEATURE; // HEAD moved back while Review was closed
    act(() => main().emit('git.changed', { repoRoot: '/repo', status: { ...FEATURE }, reason: 'head' }));
    openCommitted(SHA);
    await waitFor(() => expect(main().callsOf('git.commitDiff').filter((input) => input.patch !== false)).toHaveLength(2)); // read afresh
    await waitFor(() => expect(commitWords()).toEqual(['Quote the berth names', null]));
    await act(tick);
    expect(commitWords()).toEqual(['Quote the berth names', null]);
  });

  // M9 fix 2 (Decision Log 38, 3): a branch read that failed before it ever answered leaves This branch enabled; chosen, it
  // says the failure in §H's words with Retry, which asks the branch read again and nothing else
  it('a first branch read that failed: This branch enabled, its failure and Retry in the body; Retry asks one branch read and, answered, shows the branch; a later failure changes nothing seen', async () => {
    serveReads();
    let answer: Promise<ReturnType<typeof ok>> | ReturnType<typeof ok> = fail('fatal: no merge base');
    main().state.branch = () => answer;
    openReview();
    render(<TestHost />);
    await waitFor(() => expect(main().callsOf('git.branchCommits')).toHaveLength(1));
    await waitFor(() => expect(chipOf('branch')?.disabled).toBe(false));
    fireEvent.click(chipOf('branch')!);
    await waitFor(() => expect(document.querySelector('[data-review-unavailable]')?.textContent).toBe('Diff unavailable: fatal: no merge baseRetry'));
    const held = deferred<ReturnType<typeof ok>>();
    answer = held.promise;
    const others = () => (['git.changesSince', 'git.diff', 'git.commitDiff'] as const).map((name) => main().callsOf(name).length);
    const before = others();
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-review-retry]')!);
    await waitFor(() => expect(main().callsOf('git.branchCommits')).toHaveLength(2));
    await act(tick);
    expect(main().callsOf('git.branchCommits')).toHaveLength(2);
    expect(others()).toEqual(before); // only the branch read
    held.resolve(branchAnswer());
    await waitFor(() => expect(scopeWords()).toBe('feature/x · Since origin/main'));
    await waitFor(() => expect(paths()).toEqual(['src/committed.ts', 'src/app.ts', 'notes/berths.md']));
    answer = fail('fatal: the remote hung up');
    act(() => main().emit('git.changed', { repoRoot: '/repo', status: FEATURE, reason: 'refs' }));
    await waitFor(() => expect(main().callsOf('git.branchCommits')).toHaveLength(3));
    await act(tick);
    expect(scopeWords()).toBe('feature/x · Since origin/main');
    expect(document.querySelector('[data-review-unavailable]')).toBeNull();
    expect(chipOf('branch')?.disabled).toBe(false);
  });

  // M9 fix 2 (the review's fifth finding; S22): a commit's file whose own read failed past the cap, asked again by each of
  // the three triggers; the scope's read and a file that answered are not asked again
  it('asks a commit’s failed file again by its Retry, by Review shown again and by the machine heard again, and nothing that answered (S22)', async () => {
    serveReads();
    let fails = true;
    main().state.commits = (input) => {
      if (typeof input.path !== 'string') return ok({ commit: commitOf(SHA), onHead: true, patch: 'x'.repeat(REVIEW_SCOPE_BYTES_CAP + 1), files: [COMMITTED_FILE, ...APP_FILES] });
      if (input.path === 'src/app.ts' && fails) return fail('the disk is busy');
      return ok({ commit: commitOf(SHA), onHead: true, patch: input.path === 'src/app.ts' ? APP_PATCH : COMMITTED, files: [] });
    };
    openCommitted(SHA);
    render(<TestHost />);
    await waitFor(() => expect(paths()).toEqual(['src/committed.ts', 'src/app.ts']));
    fold('src/committed.ts');
    fold('src/app.ts');
    const readsOf = (path?: string) => main().callsOf('git.commitDiff').filter((input) => input.path === path && input.patch !== false).length;
    const failure = () => sectionOf('src/app.ts')?.querySelector('[role="status"]')?.textContent ?? null;
    await waitFor(() => expect(failure()).toBe('Diff unavailable: the disk is busyRetry'));
    await waitFor(() => expect(readsOf('src/committed.ts')).toBe(1));
    const expectOneMore = async (app: number) => {
      await waitFor(() => expect(readsOf('src/app.ts')).toBe(app + 1));
      await act(tick);
      expect([readsOf(), readsOf('src/committed.ts'), readsOf('src/app.ts')]).toEqual([1, 1, app + 1]);
    };

    let app = readsOf('src/app.ts');
    fireEvent.click(within(sectionOf('src/app.ts')!).getByRole('button', { name: 'Retry' }));
    await expectOneMore(app);

    app = readsOf('src/app.ts');
    act(() => useLayout.getState().setPanel({ collapsed: true })); // the side column folded: Review mounted, out of view
    act(() => useLayout.getState().setPanel({ collapsed: false })); // and shown again
    await expectOneMore(app);

    app = readsOf('src/app.ts');
    fails = false;
    act(() => useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'down', since: '2026-11-15T10:01:00.000Z', generation: 0, capabilities: ['rl2.git-reads'] }]));
    act(() => useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: '2026-11-15T10:02:00.000Z', generation: 1, capabilities: ['rl2.git-reads'] }]));
    await expectOneMore(app);
    await waitFor(() => expect(failure()).toBeNull());
  });

  // ---- what a tab has loaded, it keeps (the branch's max panel, ruling 1; Decision Log 49; §G) ------------------------------
  // A tab that has loaded a commit's read keeps it until the tab closes or its selection changes; a capability lost stops
  // new reads only, and they resume when it returns; showing another tab and coming back reads nothing again. Counted in
  // reads asked, never in time.
  const roster = (state: 'up' | 'down', capabilities?: readonly string[]) =>
    act(() => useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'This Mac', local: true, state, since: '2026-11-16T10:00:00.000Z', generation: 1, ...(capabilities ? { capabilities: [...capabilities] } : {}) }]));
  const fullReads = () => main().callsOf('git.commitDiff').filter((input) => input.patch !== false).length;
  const checks = () => main().callsOf('git.commitDiff').filter((input) => input.patch === false).length;
  const reviewTab = () => panelOf(A)!.tabs.find((tab) => tab.toolId === 'review')!.id;
  const hideReview = async () => {
    act(() => void panelHost.addTool('files', { appSessionId: A })); // another tab of the side column shown in Review's place
    await waitFor(() => expect(document.querySelector('[data-review]')).toBeNull());
  };
  const showAgain = () => act(() => panelHost.selectTab(reviewTab()));
  const COMMIT_PATHS = ['src/committed.ts', 'src/app.ts'];
  const notOnHead = (input: Record<string, unknown>) => (input.patch === false ? ok({ commit: commitOf(SHA), onHead: false, patch: '', files: [] }) : commitAnswer(SHA));
  const moveHead = () => {
    const moved = { ...FEATURE, head: 'fedcba9876543210' };
    main().state.status = moved;
    act(() => main().emit('git.changed', { repoRoot: '/repo', status: moved, reason: 'head' }));
  };

  it('keeps a commit’s diff drawn when the reads are no longer listed, asking nothing, and asks nothing it has once they return', async () => {
    serveReads();
    main().state.commits = () => commitAnswer(SHA);
    openCommitted(SHA);
    render(<TestHost />);
    await waitFor(() => expect(paths()).toEqual(COMMIT_PATHS));
    roster('up', ['rl2.project-acts']);
    await act(tick);
    expect(paths()).toEqual(COMMIT_PATHS);
    expect(commitWords()).toEqual(['Quote the berth names', null]);
    expect(document.querySelector('[data-review-unavailable]')).toBeNull();
    roster('up', ['rl2.git-reads']);
    await act(tick);
    expect(paths()).toEqual(COMMIT_PATHS);
    expect(main().callsOf('git.commitDiff')).toHaveLength(1);
  });

  it('reads nothing again when its tab is hidden and shown again; HEAD moved meanwhile asks one membership check', async () => {
    serveReads();
    main().state.commits = notOnHead;
    openCommitted(SHA);
    render(<TestHost />);
    await waitFor(() => expect(paths()).toEqual(COMMIT_PATHS));
    await hideReview();
    showAgain();
    await waitFor(() => expect(paths()).toEqual(COMMIT_PATHS));
    await act(tick);
    expect([fullReads(), checks()]).toEqual([1, 0]);
    await hideReview();
    moveHead();
    showAgain();
    await waitFor(() => expect(commitWords()).toEqual(['Quote the berth names', 'Not on feature/x now']));
    await act(tick);
    expect([fullReads(), checks()]).toEqual([1, 1]);
  });

  // §G's "Review being shown again": a kept commit's read that failed is asked again when its tab is drawn again
  it('asks a commit’s failed read again when its tab is shown again', async () => {
    serveReads();
    let fails = true;
    main().state.commits = () => (fails ? fail('the disk is busy') : commitAnswer(SHA));
    openCommitted(SHA);
    render(<TestHost />);
    await waitFor(() => expect(document.querySelector('[data-review-retry]')).not.toBeNull());
    await hideReview();
    fails = false;
    showAgain();
    await waitFor(() => expect(paths()).toEqual(COMMIT_PATHS));
    await act(tick);
    expect(fullReads()).toBe(2);
  });

  it('asks a read owed while the reads were lost once they return, and nothing it has', async () => {
    serveReads();
    main().state.commits = notOnHead;
    openCommitted(SHA);
    render(<TestHost />);
    await waitFor(() => expect(paths()).toEqual(COMMIT_PATHS));
    roster('down');
    moveHead(); // a membership check is owed, and not asked while the reads are lost
    await act(tick);
    expect([fullReads(), checks()]).toEqual([1, 0]);
    expect(paths()).toEqual(COMMIT_PATHS); // what it read stays drawn through the disconnect
    expect(commitWords()).toEqual(['Quote the berth names', null]);
    roster('up', ['rl2.git-reads']);
    await waitFor(() => expect(commitWords()).toEqual(['Quote the berth names', 'Not on feature/x now']));
    await act(tick);
    expect([fullReads(), checks()]).toEqual([1, 1]);
  });

  // The same rule for the working-tree scopes while Review stays shown: a disconnect keeps what Uncommitted and This branch
  // read with the reads, and asks nothing in their place (Uncommitted is not read again with git.diff; This branch stays on)
  it('keeps Uncommitted’s and This branch’s diffs drawn through a disconnect, asking nothing in their place', async () => {
    serveReads();
    openReview();
    render(<TestHost />);
    await waitFor(() => expect(paths()).toEqual(['src/app.ts', 'notes/berths.md']));
    const asked = () => (['git.changesSince', 'git.diff', 'git.branchCommits'] as const).map((name) => main().callsOf(name).length);
    let before = asked();
    roster('down');
    await act(tick);
    expect(paths()).toEqual(['src/app.ts', 'notes/berths.md']);
    expect(countsOf('notes/berths.md')).toBe('+12');
    expect(asked()).toEqual(before);
    roster('up', ['rl2.git-reads']);
    fireEvent.click(chipOf('branch')!);
    await waitFor(() => expect(paths()).toEqual(['src/committed.ts', 'src/app.ts', 'notes/berths.md']));
    await act(tick);
    before = asked();
    roster('down');
    await act(tick);
    expect(paths()).toEqual(['src/committed.ts', 'src/app.ts', 'notes/berths.md']);
    expect(chipOf('branch')?.disabled).toBe(false);
    expect(scopeWords()).toBe('feature/x · Since origin/main');
    expect(asked()).toEqual(before);
  });
});

describe('a file’s diff body', () => {
  afterEach(cleanup);

  it('keeps the app standing when the diff view cannot parse a block, saying so in the block, and draws it once its diff changes (M4)', async () => {
    const { default: FileBody } = await import('./FileBody');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const data = (blocks: string[][]) => blocks.map((hunks) => ({ oldFile: { fileName: 'a.ts' }, newFile: { fileName: 'a.ts' }, hunks: diffViewHunks({ path: 'a.ts', oldPath: null, hunks }) }));
    const { rerender } = render(<FileBody path="a.ts" data={data([['@@ -1,1 +1,1 @@\nnot a diff line'], ['@@ -1 +1 @@\n-a\n+b']])} mode="unified" wrap={false} />);
    await waitFor(() => expect(document.body.textContent).toContain('Diff unavailable: Malformed diff, empty hunk'));
    expect(document.querySelectorAll('[data-review-block]')).toHaveLength(2); // the other block still draws
    rerender(<FileBody path="a.ts" data={data([['@@ -1 +1 @@\n-before\n+after']])} mode="unified" wrap={false} />);
    await waitFor(() => expect(document.body.textContent).toContain('after'));
    expect(document.body.textContent).not.toContain('Diff unavailable');
    errors.mockRestore();
  });
});

describe('review diff tab', () => {
  const offs: (() => void)[] = [];
  beforeEach(() => {
    resetPanelStores();
    useReview.getState().reset();
    resetDiffTabs();
    current = reviewMain();
    useSessions.setState((s) => ({ records: new Map(s.records).set(A, record(A, { directory: '/repo' })) }));
    offs.push(connectPanelEvents());
  });
  afterEach(() => {
    cleanup();
    offs.splice(0).forEach((off) => off());
  });
  const diffTab = (ref: string) => ({ id: `diff:${A}:${ref}`, kind: 'diff' as const, appSessionId: A, ref, pinned: false });

  it('draws the same stack for a ref, with no chips', async () => {
    render(<DiffTab tab={diffTab('uncommitted @ src/staged.ts')} />);
    await waitFor(() => expect(paths()).toEqual(['src/app.ts', 'src/staged.ts', 'scratch.txt']));
    expect(header()).toBe('3 files · +3 −0');
    expect(chips()).toEqual([]);
    expect(scopeWords()).toBe('main · Working tree against HEAD'); // with no chips, the totals line owns the scope's words (T357)
    expect(folded('src/staged.ts')).toBe(false);
  });

  it('refuses a path outside the repository and opens nothing', async () => {
    render(<DiffTab tab={diffTab('uncommitted @ /etc/hosts')} />);
    await waitFor(() => expect(document.querySelector('[data-review-refused]')?.textContent).toBe("Refused: path outside the session's directories/etc/hosts"));
    expect(paths()).toEqual(['src/app.ts', 'src/staged.ts', 'scratch.txt']);
    expect(sideFiles()).toEqual([]);
    expect(mainFileTabs()).toEqual([]);
  });

  it('forgets a closed tab’s view: reopened, it starts again from its ref', async () => {
    const ref = 'uncommitted @ src/staged.ts';
    act(() => useLayout.getState().openTab({ kind: 'diff', appSessionId: A, ref }));
    const tab = currentSet(useLayout.getState().main).panes[0].tabs.find((t) => t.kind === 'diff')!;
    const { unmount } = render(<DiffTab tab={tab as ReturnType<typeof diffTab>} />);
    await waitFor(() => expect(paths()).toHaveLength(3));
    fold('src/app.ts');
    unmount();
    act(() => useLayout.getState().closeTab(tab.id));
    act(() => useLayout.getState().openTab({ kind: 'diff', appSessionId: A, ref }));
    render(<DiffTab tab={tab as ReturnType<typeof diffTab>} />);
    await waitFor(() => expect(paths()).toHaveLength(3));
    expect(folded('src/app.ts')).toBe(false);
  });

  // Session tabs (2026-12-22, Binding 1): some space holds the tab, wherever it stands and whichever session is shown
  it('keeps its view while its tab stands in the right sidebar, and while another session is shown', async () => {
    const ref = 'uncommitted @ src/staged.ts';
    act(() => useLayout.getState().openTab({ kind: 'diff', appSessionId: A, ref }));
    const tab = diffTab(ref);
    const first = render(<DiffTab tab={tab} />);
    await waitFor(() => expect(paths()).toHaveLength(3));
    fold('src/app.ts');
    first.unmount();
    act(() => void useLayout.getState().moveTo(tab.id, { place: 'side' }));
    act(() => useLayout.getState().goTo(B));
    act(() => useLayout.getState().goTo(A));
    render(<DiffTab tab={tab} />);
    await waitFor(() => expect(paths()).toHaveLength(3));
    expect(folded('src/app.ts')).toBe(true);
  });

  // Fix wave 1 (the architect's ruling a): the ref's file has no change in the folder the agent moved to. The tab shows
  // that folder's changes, with nothing of the old folder's file and no error.
  it('shows the new folder’s changes when its ref’s file has none there, with nothing of the old folder and no error', async () => {
    const OTHER_PATCH = APP_PATCH.replaceAll('src/app.ts', 'src/other.ts');
    main().state.diff = (input) => (input.directory === WT && input.path === undefined ? Promise.resolve(ok({ patch: OTHER_PATCH, files: [{ ...APP_FILES[0], path: 'src/other.ts' }] })) : undefined);
    render(<DiffTab tab={diffTab('uncommitted @ src/staged.ts')} />);
    await painted(() => bodyOf('src/staged.ts')?.textContent?.includes('export const staged = 1;') ?? false);
    moveTo(WT);
    await waitFor(() => expect(paths()).toEqual(['src/other.ts', 'scratch.txt'])); // the fake's status lists scratch.txt untracked in every folder
    expect(header()).toBe('2 files · +2 −0');
    expect(document.body.textContent).not.toContain('src/staged.ts');
    expect(document.body.textContent).not.toContain('export const staged = 1;');
    expect(document.querySelector('[data-review-refused]')).toBeNull();
    expect(document.querySelector('[data-review-unavailable]')).toBeNull();
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('says why a ref does not parse or names a turn not loaded', async () => {
    const { unmount } = render(<DiffTab tab={diffTab('everything')} />);
    expect(document.querySelector('[data-review-unavailable]')?.textContent).toBe('Diff unavailable: unknown refeverything');
    unmount();
    render(<DiffTab tab={diffTab(formatRef(T))} />);
    await waitFor(() => expect(document.querySelector('[data-review-unavailable]')?.textContent).toBe('Diff unavailable: the turn is not loaded · Open the session'));
  });
});
