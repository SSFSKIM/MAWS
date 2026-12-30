// Review's data (C8c execution document, Interfaces *Review's data*): the patches of the git scopes, one read per
// (directory, scope, read) however many surfaces hold it (the panel's Review and a diff tab over the same scope share it),
// re-read 250 ms after the last new status C8a's git store takes for the directory (its `git.changed`), one read in
// flight per key; a scope past REVIEW_SCOPE_BYTES_CAP keeps its file list and fetches one file at a time. Last turn
// reads no git: its files come from the transcript store. The held scopes are kept in ./held-diffs (P4 W2-B).
//
// UX wave U5b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U5b-review-source-control.md, §E and §G): which read a scope
// takes. Where the machine serves the reads (`servesReads`), Uncommitted is the working tree against HEAD and This branch
// the working tree against the merge base with the default branch (`git.changesSince`, the new files counted; the base
// from the branch read, ./branch-read), and a commit is its own diff (`git.commitDiff`), kept once read; elsewhere
// Uncommitted is `git.diff` as before and This branch is off. A target's key holds its read and what it is against, so a
// merge base that moves, or a machine found to serve the reads, is a new target and the scope is read again.
//
// What a tab has loaded, it keeps (the branch's max panel, the document's Decision Log 49; §G): a listed commit's read is
// held by the tab (its view state), not by its mounted body, from its first read until the tab closes or its selection
// names another commit or none, so a tab shown again reads nothing again. A machine that stops serving the reads (a
// disconnect, or the reads no longer listed) stops new reads of the three only (the store's `may`): what they answered
// stays drawn, and a read owed meanwhile is asked once they are served again. A disconnect leaves a drawn surface's
// scopes on the reads they were made with.
//
// Who a read names (Decision Log 54): every read the store asks, now, later or again (a scope's, a file's, a retry, a
// membership check, one owed and replayed), is addressed by a holder that is there when it is asked, never by the
// requester as it was. What a tab keeps goes when the tab closes, its selection changes or its session's record is gone
// (the store follows the sessions store, since no surface is drawn for a session without one); a tab retargeted to
// another session on the same commit keeps the loaded answer and rebinds its hold.
//
// The status and the watch that keeps it current are C8a's `useGit`; the surfaces hold its watch while mounted.
import { useEffect, useMemo, useState } from 'react';
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { type MawsBridge } from '@shared/ipc/schema';
import type { GitCommit, GitDiffInput, GitStatus } from '@shared/ipc/schema/git';
import { silentWords } from '@shared/machine/condition';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../../../ipc/client';
import { folderCheckout, gitAt, isFolderCheckout, repositoryOf } from '../../../ipc/git-at'; // RW9 F4
import { checkoutKey, machineFor, pathTarget } from '../../../ipc/machine';
import { placeOf } from '../../../ipc/place';
import { usePlaceMark } from '../../../panel/folder-checkout';
import { unstartedFolder } from '../../../panel/unstarted-folder';
import { onHandedOver, useGit } from '../../../stores/git';
import { useMachines } from '../../../stores/machines';
import { heldRecord, useTerminalRecords } from '../../../lane-a/terminal-records';
import { useSessions } from '../../../stores/sessions';
import { useTranscriptStore, type TurnActivity, type TurnId } from '../../../transcript';
import { useWhole } from '../../../transcript/view/whole'; // RW5
import { turnRows } from '../../../transcript/model/derive'; // RW5
import { REVIEW_COPY } from '../copy';
import { branchReadOf, useBranchReads } from './branch-read';
import { createHeldDiffs, diffKeys, followGitStatus, HELD_DIFF_REFRESH_MS, mapWith, mapWithout, settled, type DiffRead, type FileDiff, type ScopeDiff } from './held-diffs';
import { readFailure, servesReads, useServesReads, type ReadError } from './reads';
import { gitScopeFiles, indexDiffers, dividerOf, turnScopeFiles, type ReviewFile, type ReviewScope } from './review-model';
import { readable, useHoldsWhileShown, useWhileShown } from '../../../app/shown'; // perf-under-load M7

export type { FileDiff, ScopeDiff } from './held-diffs';

export const REVIEW_REFRESH_MS = HELD_DIFF_REFRESH_MS;

export type GitScope = Exclude<ReviewScope, 'turn'>;
// UX wave U5b-2 (§E): the command a scope is read with
export type ScopeRead = 'git.diff' | 'git.changesSince' | 'git.commitDiff';
export interface DiffTarget {
  machine: MachineRef; // P5 O6 M4: the directory's, its session's machine
  directory: string;
  scope: GitScope;
  read: ScopeRead; // UX wave U5b-2: `git.diff` (Staged; Uncommitted where the reads are not served), the working-tree read, a commit's diff
  against: string | null; // the working-tree read's `against` (`HEAD`, or This branch's merge base), a commit's diff's commit; null for `git.diff`
  session?: AppSessionId; // P5 O7 M4: the session the scope is read for, named on its reads (not part of its key)
}

export interface ReviewStore {
  diffs: ReadonlyMap<string, ScopeDiff>; // by diffKey
  files: ReadonlyMap<string, FileDiff>; // by fileKey: one file of a scope past its cap
  onHead: ReadonlyMap<string, boolean>; // UX wave U5b-2: by a commit's diffKey, HEAD's membership as the last check answered
  hold(target: DiffTarget): (keep?: boolean) => void; // ref-counted; the first reads, the last forgets (with `keep`: kept drawn, perf-under-load M7)
  refresh(target: DiffTarget): void; // re-read now (the tool shown again, a focus request); a kept commit's only when it failed
  statusChanged(checkout: string): void; // a new status for the git store's checkout: every held scope of it re-reads, trailing; never a commit's
  loadFile(target: DiffTarget, path: string, untracked?: boolean): void; // P5 O7 M8: `untracked`, a file the status lists untracked
  retryFile(target: DiffTarget, path: string, untracked?: boolean): void; // UX wave U5b: Retry, a file's own read that failed
  retryFailed(target: DiffTarget): void; // UX wave U5b-2 (§G): the target's read, or its files' own reads, that failed
  checkMembership(target: DiffTarget): void; // UX wave U5b-2 (§G): a commit's `onHead` asked again, with `patch: false`
  // Decision Log 49: the tab's listed commit (`tab`, the tab's own object), held from its first read (`read`: it may be
  // asked now) until the tab's selection names another commit or none (`target` null), or the tab closes (`releaseTab`);
  // asked again where held (the tab drawn again, the reads served again), it asks what of the commit failed
  keepCommit(tab: object, target: DiffTarget | null, read: boolean): void;
  commitHead(tab: object, head: string | null): void; // the status's head as the tab saw it: a move asks one membership check
  releaseTab(tab: object): void; // the tab closed
  // board 951, sweep#5: the transcript key holding the tab's selected turn, kept from the transcript store's eviction
  // (`keep`) until the selection names another key or none, or the tab closes
  keepTurn(tab: object, key: string | null): void;
  handOver(machine: MachineRef, from: string, to: string): void; // RW9 F6: the scopes read of the directory `from` are drawn for `to` until its own are read
  reset(): void; // tests
}

const keys = diffKeys<DiffTarget>((t) => `${checkoutKey(t.machine, t.directory)}\0${t.scope}\0${t.read}\0${t.against ?? ''}`, '\0');

export const diffOf = (s: Pick<ReviewStore, 'diffs'>, t: DiffTarget) => s.diffs.get(keys.diff(t));
export const fileDiffOf = (s: Pick<ReviewStore, 'files'>, t: DiffTarget, path: string) => s.files.get(keys.file(t, path));
export const onHeadOf = (s: Pick<ReviewStore, 'onHead'>, t: DiffTarget) => s.onHead.get(keys.diff(t));

const diffInput = (t: DiffTarget, path?: string): GitDiffInput => ({
  directory: t.directory,
  scope: t.scope === 'staged' ? 'staged' : 'all',
  ...(path !== undefined ? { path } : {}),
});

// The read a target, or one file of it, is made with (§E's table).
function readOf(t: DiffTarget, path?: string): DiffRead {
  const one = path !== undefined ? { path } : {};
  if (t.read === 'git.changesSince') return { name: 'git.changesSince', input: { directory: t.directory, against: t.against ?? 'HEAD', ...one } };
  if (t.read === 'git.commitDiff' && t.against !== null) return { name: 'git.commitDiff', input: { directory: t.directory, commit: t.against, ...one } };
  return { name: 'git.diff', input: diffInput(t, path) };
}

/** RW9 F4: whether the chat, not started, is still set to the folder the target is read in: it has no record. */
function inFolder(t: DiffTarget, tab: AppSessionId): boolean {
  if (!isFolderCheckout(t.directory)) return unstartedFolder(tab) === t.directory;
  const place = placeOf(tab);
  return place.at === 'folder' && folderCheckout(place.folder) === t.directory;
}

export function createReviewStore(
  client: MawsBridge,
  options: { git?: typeof useGit; machines?: typeof useMachines; sessions?: typeof useSessions } = {},
): UseBoundStore<StoreApi<ReviewStore>> {
  const { machines, sessions } = options;
  // Decision Log 54: a target's session is there while the sessions store holds its record (always, without that store)
  const present = (t: DiffTarget): boolean => sessions === undefined || t.session === undefined || sessions.getState().records.has(t.session) || heldRecord(t.session) !== null || inFolder(t, t.session);
  // Decision Log 49: the three reads are asked only of a machine that serves them now (`git.diff` always); without the
  // machines store (a test's own store) every read may be asked
  const may = (t: DiffTarget): boolean => machines === undefined || t.read === 'git.diff' || servesReads(t.machine, machines.getState().machines) === true;
  const store = create<ReviewStore>()((set, get) => {
    // a commit's diff is kept (decision 17): read once, and asked again only where it failed
    const answered = options.git && ((t: DiffTarget) => options.git!.getState().answered(t.machine, t.directory)); // perf-under-load M7
    const heldDiffs = createHeldDiffs(client, set, { keys, input: diffInput, read: readOf, kept: (t) => t.read === 'git.commitDiff', may, ...(answered && { answered }) });
    const checking = new Map<string, { again: boolean }>(); // a membership check in flight, by the commit's diffKey
    const owedChecks = new Set<string>(); // Decision Log 49: a membership check `may` refused, by the commit's diffKey
    const kept = new Map<object, { key: string; target: DiffTarget; release: () => void; head: string | null }>(); // by tab
    // M9 fix 2 (Decision Log 38, 2): a commit's membership belongs to the holds that asked it: the last release forgets it
    // and drops a check still out, as it forgets the diff, so the next full read's `onHead` stands until HEAD moves again
    const commitHolds = new Map<string, number>();
    const turnKeeps = new Map<object, { key: string; release: () => void }>(); // board 951, sweep#5: by tab
    let epoch = 0; // bumped by `reset`: a release made before it touches nothing a hold after it made

    // Decision Log 54: a membership check is addressed by a holder of the commit there when it is asked (now, again after
    // the one in flight, or owed and replayed); with none left, nothing is asked
    const check = async (key: string): Promise<void> => {
      const holder = heldDiffs.holderAt(key);
      if (holder === null || holder.against === null) return void owedChecks.delete(key);
      if (!may(holder)) return void owedChecks.add(key);
      owedChecks.delete(key);
      const inFlight = checking.get(key);
      if (inFlight) {
        inFlight.again = true;
        return;
      }
      const mine = { again: false };
      checking.set(key, mine);
      const result = await settled(gitAt(client, 'git.commitDiff', { directory: holder.directory, commit: holder.against, patch: false }, pathTarget(holder.machine, holder.session)));
      if (checking.get(key) !== mine) return; // reset, or the commit let go, meanwhile
      checking.delete(key);
      if (result.ok) set((s) => ({ onHead: mapWith(s.onHead, key, result.value.onHead) }));
      if (mine.again) void check(key);
    };

    // The reads served again (Decision Log 49): what was refused meanwhile is asked
    machines?.subscribe((state, prev) => {
      if (state.machines === prev.machines) return;
      heldDiffs.resume();
      for (const key of [...owedChecks]) void check(key);
    });

    // Decision Log 54: a tab whose session's record is gone lets go of what it keeps
    const letGo = (tab: object) => {
      const was = kept.get(tab);
      if (!was) return;
      kept.delete(tab);
      was.release();
    };
    const sweep = () => {
      for (const [tab, entry] of [...kept]) if (!present(entry.target)) letGo(tab);
    };
    sessions?.subscribe((state, prev) => void (state.records !== prev.records && sweep()));
    if (sessions) useTerminalRecords.subscribe(sweep); // a terminal session's of another machine

    return {
      diffs: new Map(),
      files: new Map(),
      onHead: new Map(),

      hold(target) {
        const release = heldDiffs.hold(target);
        if (target.read !== 'git.commitDiff') return release;
        const key = keys.diff(target);
        commitHolds.set(key, (commitHolds.get(key) ?? 0) + 1);
        const born = epoch;
        let released = false;
        return () => {
          if (released) return;
          released = true;
          release();
          if (born !== epoch) return; // made before a reset: the counts are a later hold's
          const left = (commitHolds.get(key) ?? 1) - 1;
          if (left > 0) return void commitHolds.set(key, left);
          commitHolds.delete(key);
          owedChecks.delete(key);
          checking.delete(key); // its answer, when it comes, is dropped
          if (get().onHead.has(key)) set((s) => ({ onHead: mapWithout(s.onHead, (k) => k === key) }));
        };
      },
      refresh: heldDiffs.refresh,

      statusChanged(checkout) {
        heldDiffs.reread((t) => checkoutKey(t.machine, t.directory) === checkout);
      },

      // P5 O7 M8 ("Untracked files"): an untracked file is no scope's diff; it is read as Source control reads it, the
      // `untracked` scope (the file against /dev/null, as `git add` would stage it), so it shows as added
      loadFile(target, path, untracked = false) {
        heldDiffs.loadFile(target, path, untracked ? { directory: target.directory, scope: 'untracked', path } : undefined);
      },

      // UX wave U5b (§F, the bodies): Retry in a file's row asks its own read again; a read in flight or answered is left
      retryFile(target, path, untracked = false) {
        if (fileDiffOf(get(), target, path)?.status !== 'error') return;
        heldDiffs.reloadFile(target, path, untracked ? { directory: target.directory, scope: 'untracked', path } : undefined);
      },

      retryFailed: heldDiffs.retryFailed,

      checkMembership(target) {
        if (target.read === 'git.commitDiff' && target.against !== null) void check(keys.diff(target));
      },

      keepCommit(tab, target, read) {
        const was = kept.get(tab);
        // the selection changed (what the tab loaded for the other commit goes), or names a session that is gone
        if (was && (target === null || was.key !== keys.diff(target) || !present(target))) letGo(tab);
        if (target === null || !present(target)) return;
        const held = kept.get(tab);
        if (held) {
          // Decision Log 54: the tab retargeted to another session on the same commit keeps the loaded answer, its hold
          // rebound to that session (the new hold taken first, so the entry is never left without one)
          if (held.target.session !== target.session) {
            kept.set(tab, { ...held, target, release: get().hold(target) });
            held.release();
          }
          // the tab drawn again, or able to read again, with its commit held: what of it failed is asked again (§G)
          if (read) heldDiffs.retryFailed(target);
          return;
        }
        if (read) kept.set(tab, { key: keys.diff(target), target, release: get().hold(target), head: null });
      },

      commitHead(tab, head) {
        const entry = kept.get(tab);
        if (!entry || head === null) return;
        const before = entry.head;
        entry.head = head;
        if (before !== null && before !== head) get().checkMembership(entry.target);
      },

      releaseTab(tab) {
        letGo(tab);
        get().keepTurn(tab, null);
      },

      keepTurn(tab, key) {
        const was = turnKeeps.get(tab);
        if (was?.key === key) return;
        if (key === null) turnKeeps.delete(tab);
        else turnKeeps.set(tab, { key, release: useTranscriptStore.getState().keep(key) });
        was?.release();
      },

      handOver(machine, from, to) {
        const [was, now] = [`${checkoutKey(machine, from)}\0`, `${checkoutKey(machine, to)}\0`];
        heldDiffs.handOver(was, now);
        set((s) => ({ onHead: new Map([...s.onHead].flatMap(([key, on]) => (key.startsWith(was) ? [[key, on] as const, [now + key.slice(was.length), on] as const] : [[key, on] as const]))) }));
      },

      reset() {
        epoch += 1;
        heldDiffs.clear();
        checking.clear();
        owedChecks.clear();
        kept.clear();
        for (const { release } of turnKeeps.values()) release();
        turnKeeps.clear();
        commitHolds.clear();
        set({ diffs: new Map(), files: new Map(), onHead: new Map() });
      },
    };
  });

  // A new status C8a's store took for a directory re-reads the scopes held over that directory.
  if (options.git) followGitStatus(options.git, (checkout) => store.getState().statusChanged(checkout));
  return store;
}

export const useReview = createReviewStore(ipc, { git: useGit, machines: useMachines, sessions: useSessions });
onHandedOver((machine, from, to) => useReview.getState().handOver(machine, from, to));
// perf-under-load M7, group C fix (board 951): the store as a surface reads it while shown (`useWhileShown`); a hidden
// Review hears nothing of a scope another surface keeps current, and reads it once when shown again
export const reviewRead = readable(useReview);

// ---- what a Review surface shows for a session's directory and a scope ----------------------------------------------

const NOT_A_REPOSITORY = 'not a git repository'; // C4's message (src/services/git/runner.ts), as C8a's Environment reads it

// Settled: known, available with its base and merge base, or unavailable with the reason (the disabled chip's tooltip). UX
// wave U5b-2: from the branch read, where the machine serves it. A branch read that failed before it ever answered leaves
// the chip enabled, its `failure` said in the scope's body with Retry (M9 fix 2, Decision Log 38); with an answer kept, a
// later failure changes nothing (§E).
export type BranchAvailability =
  | { settled: false; base: null; mergeBase: null; reason: null; failure: null }
  | { settled: true; base: string; mergeBase: string; reason: null; failure: null }
  | { settled: true; base: null; mergeBase: null; reason: string; failure: null }
  | { settled: true; base: null; mergeBase: null; reason: null; failure: ReadError };

export type ReviewList =
  | { phase: 'pending' }
  | { phase: 'unavailable'; message: string; retry?: () => void } // the whole sentence the body shows; UX wave U5b-2: with Retry, what it asks again (a commit's diff, a failed first branch read)
  | { phase: 'ready'; files: ReviewFile[] };

// UX wave U5b-2 (§E, §G): the commit a chip is listed for, as its kept read answered (null until it did)
export interface ReviewCommit {
  target: DiffTarget | null; // the listed commit's, held by the tab while the chip is listed, whichever scope is shown (Decision Log 49)
  commit: GitCommit | null;
  onHead: boolean | null; // HEAD holds it: the read's answer, then each membership check's
}

export interface ReviewData {
  status: GitStatus | null;
  gitFailed: boolean; // no status because the watch failed (not a repository, git unavailable)
  servesReads: boolean | null; // UX wave U5b-2: the session's machine serves the three reads (`servesReads`)
  machine: string | null; // UX wave U5b-2: the machine's name in words, null for this Mac
  branch: BranchAvailability;
  staged: boolean; // the index differs from HEAD
  target: DiffTarget | null; // the git scope held, for a file fetched past the cap and a refresh
  commit: ReviewCommit;
  pastCap: boolean; // the scope's patch is past REVIEW_SCOPE_BYTES_CAP: its files open folded and each is read on its own
  list: ReviewList;
}

type TranscriptEntries = ReturnType<typeof useTranscriptStore.getState>['entries'];

// The transcript store key holding a turn of the session: its own key, or a child agent's (`<appSessionId>:<agentId>`).
export function turnKeyOf(entries: TranscriptEntries, appSessionId: AppSessionId, turnId: TurnId): string | null {
  for (const key of Object.keys(entries)) {
    if (key !== appSessionId && !key.startsWith(`${appSessionId}:`)) continue;
    if (entries[key].state.turns.has(turnId)) return key;
  }
  return null;
}

// "This branch" (§E): off where the machine does not serve the reads; not settled while that is unknown, or while the
// branch read has not answered; with no default branch, off with its reason.
function branchOf(status: GitStatus | null, serves: boolean | null, read: ReturnType<typeof branchReadOf>, machine: string | null): BranchAvailability {
  const unsettled = { settled: false, base: null, mergeBase: null, reason: null, failure: null } as const;
  if (!status || serves === null) return unsettled;
  if (!serves) return { settled: true, base: null, mergeBase: null, reason: REVIEW_COPY.branchNeedsReads(machine), failure: null };
  if (!read || (read.answer === null && read.failure === null)) return unsettled;
  if (read.answer === null) return { settled: true, base: null, mergeBase: null, reason: null, failure: read.failure! };
  const base = read.answer.base;
  return base === null
    ? { settled: true, base: null, mergeBase: null, reason: REVIEW_COPY.noDefaultBranch, failure: null }
    : { settled: true, base: base.ref, mergeBase: base.mergeBase, reason: null, failure: null };
}

// Holds C8a's git watch on the directory, the branch read while in view, and the scope's read while mounted; a listed
// commit's read is the tab's (`tab`, kept until it closes: Decision Log 49). Last turn reads the transcript store.
// `folder`: the path of the folder of a chat that hasn't started (RW9 F4); on another machine `directory` stands for its binding.
export function useReviewData(input: { appSessionId: AppSessionId; directory: string; scope: ReviewScope | null; turnId: TurnId | null; commit?: string | null; visible?: boolean; tab: object; folder?: string | null }): ReviewData {
  const { appSessionId, directory, scope, turnId, commit = null, visible = true, tab, folder = null } = input;
  const machine = machineFor(appSessionId);
  const mark = usePlaceMark(appSessionId);
  const machineWords = mark.local ? null : mark.name;
  const serves = useServesReads(machine);
  // Decision Log 49: a disconnect (whether the machine serves the reads no longer known) leaves this surface's scopes on
  // the reads they were made with, so nothing drawn is dropped and nothing is read in its place; the reads themselves are
  // not asked meanwhile (the store's `may`). The reads no longer listed is an answer, and the scopes follow §E's table.
  const [lastKnown, setLastKnown] = useState(serves);
  if (serves !== null && serves !== lastKnown) setLastKnown(serves);
  const reads = serves ?? lastKnown;
  const entry = useGit((s) => s.entries.get(checkoutKey(machine, directory)));
  const status = entry?.status ?? null;
  const gitError = entry?.error ?? null;
  const repoRoot = status?.repoRoot ?? null;
  const repository = repositoryOf(directory, repoRoot); // what the branch read is kept by (RW9 F4)
  const read = useBranchReads((s) => (repository !== null ? branchReadOf(s, machine, repository) : undefined));
  const branch = useMemo(() => branchOf(status, reads, read, machineWords), [status, reads, read, machineWords]);

  // P5 O7 M4: made from the session. perf-under-load M7 (board 951): held while Review is shown; hidden, it neither reads
  // nor highlights again, and reads once on return
  useHoldsWhileShown(directory === '' ? [] : [`${checkoutKey(machine, directory)}\n${appSessionId}`], () => useGit.getState().watch(machine, directory, appSessionId, 'review', { diff: false }));
  // UX wave U5b-2 (§E): the branch read is held while the surface is in view, and only where the machine serves it
  useEffect(() => {
    if (serves !== true || repoRoot === null || !visible) return;
    return useBranchReads.getState().hold({ machine, repoRoot: repositoryOf(directory, repoRoot)!, directory, session: appSessionId });
  }, [serves, repoRoot, visible, machine, directory, appSessionId]);

  const known = status !== null;
  const mergeBase = branch.mergeBase;

  // UX wave U5b-2 (§G): a listed commit's diff is held while its chip is, whichever scope is shown, so choosing it again
  // reads nothing; when HEAD moves, one membership check is asked for it. Decision Log 49: it is the tab's, held from the
  // first moment it may be read (the status known, the reads served) until the tab's selection changes or the tab closes,
  // so the tab hidden and shown again, or the reads lost, keep what it loaded; the head the tab last saw is kept with it.
  const commitTarget = useMemo<DiffTarget | null>(
    () => (commit !== null ? { machine, directory, scope: 'commit', read: 'git.commitDiff', against: commit, session: appSessionId } : null),
    [commit, machine, directory, appSessionId],
  );
  const mayRead = known && serves === true;
  useEffect(() => useReview.getState().keepCommit(tab, commitTarget, mayRead), [tab, commitTarget, mayRead]);
  const commitDiff = useWhileShown(reviewRead, (s) => (commitTarget ? diffOf(s, commitTarget) : undefined));
  const checkedOnHead = useWhileShown(reviewRead, (s) => (commitTarget ? onHeadOf(s, commitTarget) : undefined));
  const head = status?.head ?? null;
  // after the keep, which starts a held commit's head afresh. Landing 2 confirming review (board 951): only while shown, so
  // a hidden Review asks no membership check; shown again, the head it then sees is compared once with the last it saw
  useEffect(() => {
    if (visible) useReview.getState().commitHead(tab, head);
  }, [tab, commitTarget, mayRead, head, visible]);

  const target = useMemo<DiffTarget | null>(() => {
    if (!known || scope === null || scope === 'turn') return null;
    if (scope === 'commit') return commitTarget; // the tab's own hold reads it
    const of = (read: ScopeRead, against: string | null): DiffTarget => ({ machine, directory, scope, read, against, session: appSessionId });
    if (scope === 'branch') return mergeBase === null ? null : of('git.changesSince', mergeBase);
    if (scope === 'uncommitted' && reads === true) return of('git.changesSince', 'HEAD');
    return of('git.diff', null);
  }, [known, scope, machine, directory, mergeBase, reads, commitTarget, appSessionId]);
  const scopeKey = target && target.read !== 'git.commitDiff' ? keys.diff(target) : null;
  useHoldsWhileShown(scopeKey === null ? [] : [`${scopeKey}\n${appSessionId}`], () => useReview.getState().hold(target!)); // perf-under-load M7: while shown
  const diff = useWhileShown(reviewRead, (s) => (target ? diffOf(s, target) : undefined));
  const commitInfo = useMemo<ReviewCommit>(() => {
    const answered = commitDiff?.status === 'ok' ? (commitDiff.commit ?? null) : null;
    return { target: commitTarget, commit: answered?.commit ?? null, onHead: checkedOnHead ?? answered?.onHead ?? null };
  }, [commitTarget, commitDiff, checkedOnHead]);

  // Last turn: the store key holding the turn, then the turn's activity entry, which C6 keeps while the turn is
  // unchanged, so another turn streaming recomputes nothing here; the divider is read with it.
  // board 951, sweep#5: the tab keeps the key holding its saved turn past the transcript store's eviction (no cleanup:
  // hidden, the tab keeps it), whichever scope is shown, since Last turn chosen again returns to that turn
  const savedKey = useTranscriptStore((s) => (turnId !== null ? turnKeyOf(s.entries, appSessionId, turnId) : null));
  useEffect(() => useReview.getState().keepTurn(tab, savedKey), [tab, savedKey]);
  const turnKey = scope === 'turn' ? savedKey : null;
  const activity = useTranscriptStore((s): TurnActivity | null => (turnKey !== null ? (s.activity(turnKey).find((a) => a.turnId === turnId) ?? null) : null));
  const turn = useMemo(() => {
    if (turnKey === null || turnId === null) return null;
    const entry = useTranscriptStore.getState().entries[turnKey];
    // RW5: a turn held light is above the first row drawn; its own rows say that it is, and it is read whole below
    return entry ? { divider: dividerOf(entry.state.cut === null && entry.state.from === undefined ? entry.rows : (turnRows(entry.state, turnId) ?? entry.rows), turnId), activity } : null;
  }, [turnKey, turnId, activity]);
  const partial = turn?.divider?.partial !== undefined;
  const { state: bringing, retry: bringAgain } = useWhole(turnKey ?? '', partial ? turnId : null);

  const offline = mark.offline;
  const list = useMemo<ReviewList>(() => {
    if (scope === null) return { phase: 'pending' };
    if (scope === 'turn') {
      if (!turn) return { phase: 'unavailable', message: REVIEW_COPY.unavailable(REVIEW_COPY.turnNotLoaded) };
      if (partial && bringing === 'loading') return { phase: 'pending' }; // RW5
      if (partial) return { phase: 'unavailable', message: REVIEW_COPY.unavailable(bringing === 'failed' ? REVIEW_COPY.turnNotRead : REVIEW_COPY.turnTooLarge), ...(bringing === 'failed' && { retry: bringAgain }) };
      return { phase: 'ready', files: turnScopeFiles(turn.divider?.files ?? [], turn.activity, status?.repoRoot ?? null) };
    }
    if (!status) {
      if (gitError === NOT_A_REPOSITORY) return { phase: 'unavailable', message: REVIEW_COPY.notRepository };
      if (gitError) return { phase: 'unavailable', message: REVIEW_COPY.unavailable(gitError) };
      return { phase: 'pending' };
    }
    // This branch off says why; a branch read that failed before it ever answered says its failure in §H's words for the
    // kind, with Retry asking the branch read again and nothing else (M9 fix 2, Decision Log 38)
    if (scope === 'branch' && branch.settled && branch.base === null) {
      if (branch.failure === null) return { phase: 'unavailable', message: branch.reason };
      const failed = commitFailure(branch.failure, offline, machineWords, mark.name, mark.words ?? undefined);
      return { phase: 'unavailable', message: failed.message, ...(failed.retry && repository !== null && { retry: () => useBranchReads.getState().retry(machine, repository) }) };
    }
    // a commit where the machine does not serve the reads (§E's last column; S20): nothing is asked; one the tab has
    // loaded stays drawn (Decision Log 49)
    if (scope === 'commit' && serves === false && diff?.status !== 'ok') return { phase: 'unavailable', message: REVIEW_COPY.commitNeedsReads(machineWords) };
    if (!diff || diff.status === 'loading') return { phase: 'pending' };
    if (diff.status === 'error') {
      if (scope !== 'commit') return { phase: 'unavailable', message: REVIEW_COPY.unavailable(diff.message) };
      const failed = commitFailure(diff, offline, machineWords, mark.name, mark.words ?? undefined);
      return { phase: 'unavailable', message: failed.message, ...(failed.retry && target !== null && { retry: () => useReview.getState().retryFailed(target) }) };
    }
    const files = gitScopeFiles({ scope, repoRoot: status.repoRoot, files: diff.files, patch: diff.patch, status, untracked: diff.untracked ?? null });
    // RW9 F4: before a chat its machine gives the files of the folder alone, and Git speaks for the whole repository
    const opens = (path: string | null) => folder === null || path === null || path.startsWith(`${folder.replace(/\/+$/, '')}/`);
    return { phase: 'ready', files: files.map((file) => (opens(file.openPath) ? file : { ...file, openPath: null })) };
  }, [scope, turn, partial, bringing, bringAgain, status, gitError, branch, serves, diff, offline, machineWords, mark.name, mark.words, machine, repository, target, folder]);

  const pastCap = diff?.status === 'ok' && diff.patch === null;
  return { status, gitFailed: status === null && gitError !== null, servesReads: reads, machine: machineWords, branch, staged: indexDiffers(status), target, commit: commitInfo, pastCap, list };
}

// §H's refusals told apart, for a commit's diff in Review, the scope's read or one file's: the sentence, and whether Retry
// stands beside it (an older machine's has none: nothing more is asked there). `machine` is the name in words, null for
// this Mac; `name` the machine's name for the other sentences; `why` what keeps it away, where that is known.
export function commitFailure(error: ReadError, offline: boolean, machine: string | null, name: string, why?: string): { message: string; retry: boolean } {
  const failure = readFailure(error, offline);
  switch (failure.kind) {
    case 'older':
      return { message: REVIEW_COPY.commitNeedsReads(machine), retry: false };
    case 'offline':
      return { message: REVIEW_COPY.commitOffline(why ?? silentWords(name)), retry: true };
    case 'refused':
      return { message: REVIEW_COPY.commitRefused(name), retry: true };
    case 'failed':
      return { message: REVIEW_COPY.unavailable(failure.message), retry: true };
  }
}
