// The local service over a fake read runner, a fake status and a fake mutating runner: the trust gate's environment,
// the per-repository chain and its deadline, the status answer and the folder a request acts in. What each mutation does to
// a repository (its argv, hooks, the index on disk) is service.git.test.ts's.
import fs, { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { GitFileStatus, GitStatus } from '@shared/ipc/schema/git';
import { GitFixture } from '../../../test/support/git-fixture';
import { TrustStoreFixture } from '../../../test/support/trust-store';
import { NotARepositoryError } from '../git/runner';
import { AWAY_DETAIL, ScmService, type FolderGuard, type ScmServiceDeps } from './service';
import { record as sessionRecord } from '../../../test/support/builders';
import { fakeSpineView, type FakeSpineView } from '../../../test/support/fake-spine-view';

// P5 O3-C (reader R15): a session's record as the spine's view holds it, by its directory
const at = (id: AppSessionId, directory: string, worktree: { path: string; branch: string | null } | null = null) => sessionRecord(id, { directory, worktree });

// `realpath` as node answers it, except that a test may hold every call for one path until it releases it (a mount
// that hangs)
const fsGate = vi.hoisted(() => ({ path: null as string | null, held: null as Promise<void> | null }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    realpath: async (path: string) => {
      if (path === fsGate.path && fsGate.held !== null) await fsGate.held;
      return actual.realpath(path);
    },
  };
});

const ID = 'a1111111-1111-4111-8111-111111111111' as AppSessionId;
const OTHER = 'b2222222-2222-4222-8222-222222222222' as AppSessionId;

const file = (path: string, xy: string, oldPath: string | null = null): GitFileStatus =>
  xy === '??' ? { path, oldPath: null, index: '?', worktree: '?', untracked: true } : { path, oldPath, index: xy[0], worktree: xy[1], untracked: false };

describe('scm service', () => {
  let root: string; // the checkout: a real directory, so the trust key is its realpath
  let trust: TrustStoreFixture;
  let files: GitFileStatus[];
  let head: string;
  let read: ReturnType<typeof vi.fn<ScmServiceDeps['read']>>;
  let readStatus: ReturnType<typeof vi.fn<ScmServiceDeps['status']>>;
  let mutate: ReturnType<typeof vi.fn<ScmServiceDeps['mutate']>>;
  let refresh: ReturnType<typeof vi.fn<ScmServiceDeps['refresh']>>;
  let view: FakeSpineView;
  let captured: Record<string, string>;

  const statusOf = (directory: string): GitStatus => ({
    repoRoot: directory, gitDir: `${directory}/.git`, commonDir: `${directory}/.git`, isWorktree: false, branch: 'main', head, upstream: 'origin/main',
    remoteUrl: null, ahead: 0, behind: 0, dirty: files.length > 0, files: [...files], stashCount: 0, checkedAt: '2026-10-06T00:00:00.000Z',
  });

  function service({ admitMs, shellAnswered }: Pick<ScmServiceDeps, 'admitMs' | 'shellAnswered'> = {}): ScmService {
    return new ScmService({
      admitMs,
      shellAnswered,
      view,
      read, status: readStatus, mutate, refresh,
      pushRead: () => read, // E11: status lists remotes through the push's own reader; the fake answers both
      captured: async () => captured,
      env: {},
      emit: () => {},
      now: () => Date.parse('2026-10-06T12:00:00.000Z'),
    });
  }

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-scm-')));
    trust = new TrustStoreFixture();
    trust.write({ [root]: { hasTrustDialogAccepted: true } });
    captured = { HOME: root, CLAUDE_CONFIG_DIR: trust.configHome };
    files = [file('a.txt', '.M'), file('s.ts', 'M.'), file('new.ts', 'R.', 'old.ts'), file('u.txt', '??'), file('udir/', '??')];
    head = 'abc123';
    view = fakeSpineView({ records: [at(ID, root)] });
    read = vi.fn<ScmServiceDeps['read']>(async (directory, args) => {
      // the trust key's read and the chain's key: canonical paths, as `--path-format=absolute` answers them
      if (args[0] === 'rev-parse') {
        const top = realpathSync(directory);
        return `${top}\n${top}/.git\n${top}/.git\n`;
      }
      if (args[0] === 'log') return `${'f'.repeat(40)}\0From the panel\n`;
      if (args[0] === 'remote') return ''; // scm.status: no remote (E11: one `remote -v`); scm.pr.state asks their names
      throw new Error(`unexpected read: git ${args.join(' ')}`);
    });
    readStatus = vi.fn<ScmServiceDeps['status']>(async (directory) => statusOf(directory));
    mutate = vi.fn<ScmServiceDeps['mutate']>(async () => ({ stdout: '', stderr: '' }));
    refresh = vi.fn();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    trust.dispose();
    rmSync(root, { recursive: true, force: true });
  });

  describe("scm trust reads the captured environment's config home", () => {
    it('refuses every mutation in a checkout the capture’s config does not trust, whatever the process’s says', async () => {
      const processStore = new TrustStoreFixture();
      try {
        processStore.write({ [root]: { hasTrustDialogAccepted: true } });
        vi.stubEnv('CLAUDE_CONFIG_DIR', processStore.configHome);
        trust.write({});
        const scm = service();
        expect(await scm.stage({ appSessionId: ID, paths: ['a.txt'] })).toMatchObject({ refused: 'untrusted' });
        expect(await scm.unstage({ appSessionId: ID, paths: ['s.ts'] })).toMatchObject({ refused: 'untrusted' });
        expect(await scm.discard({ appSessionId: ID, entries: [{ path: 'a.txt', group: 'unstaged' }] })).toMatchObject({ refused: 'untrusted' });
        expect(await scm.commit({ appSessionId: ID, message: 'x', noVerify: false })).toMatchObject({ refused: 'untrusted' });
        expect(await scm.status(ID)).toMatchObject({ trusted: false, trustKey: root });
        expect(readStatus).not.toHaveBeenCalled();
        expect(mutate).not.toHaveBeenCalled();
        expect(refresh).not.toHaveBeenCalled();

        processStore.write({});
        trust.write({ [root]: { hasTrustDialogAccepted: true } });
        expect(await scm.stage({ appSessionId: ID, paths: ['a.txt'] })).toMatchObject({ ok: true });
        expect(await scm.status(ID)).toMatchObject({ trusted: true });
      } finally {
        processStore.dispose();
      }
    });
  });

  describe('serialises mutations per repository', () => {

    // P4 W2-B (tracker 2026-10-06 "The mutation chain and admission queue are keyed by the checkout's realpath…"): a
    // checkout's key is resolved in a queue of its own, so one on a mount that hangs holds up nobody else's
    it('lets a checkout whose mount hangs hold up only its own mutations', async () => {
      const other = realpathSync(mkdtempSync(join(tmpdir(), 'maws-scm-other-')));
      trust.write({ [root]: { hasTrustDialogAccepted: true }, [other]: { hasTrustDialogAccepted: true } });
      view.putRecord(at(OTHER, other));
      let release!: () => void;
      const hung = new Promise<void>((resolve) => { release = resolve; });
      fsGate.path = root; // the root's realpath and every git call in it wait for the release
      fsGate.held = hung;
      const answer = read.getMockImplementation()!;
      read.mockImplementation(async (directory, args) => {
        if (directory === root) await hung;
        return answer(directory, args);
      });
      try {
        const scm = service();
        const stalled = scm.stage({ appSessionId: ID, paths: ['a.txt'] });
        const elsewhere = scm.stage({ appSessionId: OTHER, paths: ['u.txt'] });
        await vi.waitFor(() => expect(mutate).toHaveBeenCalledExactlyOnceWith(other, ['add', '--', ':(top,literal)u.txt'], { timeoutMs: 10_000 }), { timeout: 2_000 });
        expect(await elsewhere).toMatchObject({ ok: true });
        release();
        expect(await stalled).toMatchObject({ ok: true });
        expect(mutate).toHaveBeenLastCalledWith(root, ['add', '--', ':(top,literal)a.txt'], { timeoutMs: 10_000 });
      } finally {
        release();
        fsGate.path = null;
        fsGate.held = null;
        rmSync(other, { recursive: true, force: true });
      }
    });
  });

  // P5 O3-E M2 (docs/doperpowers/plans/2026-10-30-p5-o3-e-checkout.md, Interfaces §H; D17): a mutation is admitted
  // within the admission deadline of its call, or answers `busy` and runs nothing, ever (on the daemon shape main has
  // answered it by then)
  describe('bounds a mutation’s wait for its turn', () => {
    const ADMIT_MS = 60;
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    it('answers busy for a stage queued behind a commit whose hooks run past the deadline, and never stages it', async () => {
      let release!: () => void;
      mutate.mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => { release = resolve; });
        return { stdout: '', stderr: '' };
      });
      const scm = service({ admitMs: ADMIT_MS });
      const commit = scm.commit({ appSessionId: ID, message: 'x', noVerify: false });
      await vi.waitFor(() => expect(mutate).toHaveBeenCalledOnce());
      const stage = scm.stage({ appSessionId: ID, paths: ['a.txt'] });
      expect(await stage).toMatchObject({ refused: 'busy' });
      release();
      expect(await commit).toMatchObject({ ok: true });
      await wait(20);
      expect(mutate.mock.calls.map(([, args]) => args[0])).toEqual(['commit']); // the stage never ran
      expect(await scm.stage({ appSessionId: ID, paths: ['a.txt'] })).toMatchObject({ ok: true }); // the chain goes on
    });

    // UX wave U8c-2, M3 fix wave 1: the deadline runs from the call through the request's capture of its folder (the
    // admission's reads, the caller's guard) and the queue; a capture that ends past it starts nothing.
    it('answers busy at the deadline for an act whose capture is held past it, and starts nothing once the capture ends', async () => {
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      let fail!: (error: Error) => void;
      const failing = new Promise<void>((_resolve, reject) => (fail = reject));
      const scm = service({ admitMs: ADMIT_MS });
      let judged = 0;
      const holding: FolderGuard = () => {
        judged++;
        return held;
      };
      view.putRecord(at(OTHER, join(root, 'other'))); // a folder of its own, so its capture is not queued behind the held one
      const answers = [
        scm.stage({ appSessionId: ID, paths: ['a.txt'] }, holding),
        scm.commit({ appSessionId: ID, message: 'x', noVerify: false }, holding),
        scm.run({ appSessionId: ID, token: 'c4444444-4444-4444-8444-444444444444' }, 'push', holding),
        scm.unstage({ appSessionId: OTHER, paths: ['s.ts'] }, () => failing),
      ];
      expect(await Promise.all(answers)).toMatchObject([{ refused: 'busy' }, { refused: 'busy' }, { refused: 'busy' }, { refused: 'busy' }]);
      release();
      fail(new Error('the guard refused after the deadline'));
      await wait(20);
      expect(judged).toBe(1); // the commit and the run waited behind the stage's capture in their folder's queue and never began theirs
      expect(read).not.toHaveBeenCalled();
      expect(readStatus).not.toHaveBeenCalled();
      expect(mutate).not.toHaveBeenCalled();
      expect(await scm.stage({ appSessionId: ID, paths: ['a.txt'] })).toMatchObject({ ok: true }); // nothing is left holding the queue
    });
  });

  describe('status', () => {
    it('answers trust, the remotes without user-info, the default remote and base, and gh missing when it is on no PATH', async () => {
      read.mockImplementation(async (directory, args) => {
        const command = args.join(' ');
        if (args[0] === 'rev-parse') return `${directory}\n${directory}/.git\n${directory}/.git\n`;
        // E11 (tracker row E6 "small per-call costs in scm.*"): one `remote -v`; a remote with no URL lists none
        if (command === 'remote -v') return 'origin\thttps://user:token@github.com/o/r.git (fetch)\norigin\thttps://user:token@github.com/o/r.git (push)\nupstream\t\n';
        if (command === 'for-each-ref --format=%(HEAD)%00%(upstream:remotename) refs/heads') return ' \0\n*\0upstream\n';
        if (command === 'symbolic-ref -q refs/remotes/upstream/HEAD') return 'refs/remotes/upstream/trunk\n';
        throw new Error(`unexpected read: git ${command}`);
      });
      expect(await service().status(ID)).toEqual({
        directory: root, repository: true, trusted: true, trustKey: root,
        remotes: [{ name: 'origin', url: 'https://github.com/o/r.git' }, { name: 'upstream', url: null }],
        defaultRemote: 'upstream', defaultBase: 'trunk', gh: { state: 'missing' }, checkedAt: '2026-10-06T12:00:00.000Z',
      });
      expect(readStatus).not.toHaveBeenCalled();
      expect(read.mock.calls.filter(([, args]) => args[0] === 'remote').map(([, args]) => args.join(' '))).toEqual(['remote -v']);
    });

    it("reads a partial clone's fetch URL past git's filter suffix", async () => {
      read.mockImplementation(async (directory, args) => {
        const command = args.join(' ');
        if (args[0] === 'rev-parse') return `${directory}\n${directory}/.git\n${directory}/.git\n`;
        // a promisor remote with a filter prints `<url> (fetch) [<filter>]` (git's builtin/remote.c)
        if (command === 'remote -v') return 'origin\thttps://github.com/o/r.git (fetch) [blob:none]\norigin\thttps://github.com/o/r.git (push)\n';
        if (command === 'for-each-ref --format=%(HEAD)%00%(upstream:remotename) refs/heads') return '*\0origin\n';
        if (command === 'symbolic-ref -q refs/remotes/origin/HEAD') return 'refs/remotes/origin/main\n';
        throw new Error(`unexpected read: git ${command}`);
      });
      expect((await service().status(ID)).remotes).toEqual([{ name: 'origin', url: 'https://github.com/o/r.git' }]);
    });

    // E11 (tracker row E6 "small per-call costs in scm.*"): the gh probe's failure is not kept, and rejects nothing unhandled
    it('drops a gh probe that failed, so the next status probes again', async () => {
      let calls = 0;
      const scm = new ScmService({
        view,
        read: async (directory, args) => {
          if (args[0] === 'rev-parse') return `${directory}\n${directory}/.git\n${directory}/.git\n`;
          if (args.join(' ') === 'remote -v') return '';
          throw new Error(`unexpected read: git ${args.join(' ')}`);
        },
        pushRead: () => async () => '', // no remote
        status: readStatus, mutate, refresh,
        captured: async () => {
          calls += 1;
          if (calls === 2) throw new Error('the login shell did not answer'); // the gh probe's read (the trust read is the first)
          return captured;
        },
        env: {},
        emit: () => {},
        now: () => Date.parse('2026-10-06T12:00:00.000Z'),
      });
      await expect(scm.status(ID)).rejects.toThrow('the login shell did not answer');
      expect(await scm.status(ID)).toMatchObject({ gh: { state: 'missing' } });
    });

    // A busy Mac: MAWS looked on its own bare PATH and said "GitHub CLI not installed" for as long as it ran
    it('says gh is missing only once the shell has said the person’s PATH', async () => {
      let answered = false;
      const scm = service({ shellAnswered: () => answered });
      captured = { ...captured, PATH: join(root, 'nowhere') };
      expect((await scm.status(ID)).gh).toEqual({ state: 'missing', unsure: 'shell' });
      answered = true;
      expect((await scm.status(ID)).gh).toEqual({ state: 'missing' });
    });

    it('answers a directory outside any repository without reading remotes', async () => {
      read.mockImplementation(async () => { throw new NotARepositoryError(); });
      expect(await service().status(ID)).toMatchObject({ directory: root, repository: false, trusted: true, remotes: [], defaultRemote: null, defaultBase: null });
      expect(read).toHaveBeenCalledOnce(); // the trust key's rev-parse
    });
  });

  // UX wave U8c-2, M3 (docs/doperpowers/plans/2026-11-12-ux-wave-U8c-live-working-folder.md, decision 8; §G): one capture
  // of the record per request gives the folder (the working folder as the admission takes it), whether the session is
  // away from its launch folder, and the caller's guard on that folder; every act refuses while the session is away.
  describe('a session whose agent works away from its launch folder', () => {
    let repo: GitFixture;
    let wt: string;
    let second: string;
    const TOKEN = 'c3333333-3333-4333-8333-333333333333';
    const movedTo = (folder: string) => view.putRecord(sessionRecord(ID, { directory: repo.root, worktree: null, agentFolder: { checkout: folder, cwd: folder, branch: 'wt', linked: true } }));
    const away = { refused: 'changed', detail: AWAY_DETAIL, output: '' };
    beforeEach(async () => {
      repo = await GitFixture.create();
      wt = await repo.addWorktree('wt');
      second = await repo.addWorktree('second');
      trust.write({ [root]: { hasTrustDialogAccepted: true }, [repo.root]: { hasTrustDialogAccepted: true }, [wt]: { hasTrustDialogAccepted: true }, [second]: { hasTrustDialogAccepted: true } });
    });
    afterEach(() => repo.dispose());

    it('refuses every act, running nothing and reading nothing', async () => {
      movedTo(wt);
      const scm = service();
      expect(await scm.stage({ appSessionId: ID, paths: ['a.txt'] })).toEqual(away);
      expect(await scm.unstage({ appSessionId: ID, paths: ['s.ts'] })).toEqual(away);
      expect(await scm.discard({ appSessionId: ID, entries: [{ path: 'a.txt', group: 'unstaged' }] })).toEqual(away);
      expect(await scm.commit({ appSessionId: ID, message: 'x', noVerify: false })).toEqual(away);
      expect(await scm.planPush({ appSessionId: ID })).toEqual(away);
      expect(await scm.planPr({ appSessionId: ID, title: 'T', body: '', base: 'main', draft: false })).toEqual(away);
      expect(await scm.run({ appSessionId: ID, token: TOKEN }, 'push')).toEqual(away);
      expect(await scm.run({ appSessionId: ID, token: TOKEN }, 'pr')).toEqual(away);
      expect(mutate).not.toHaveBeenCalled();
      expect(read).not.toHaveBeenCalled();
      expect(readStatus).not.toHaveBeenCalled();
      expect(refresh).not.toHaveBeenCalled();
    });

    it('finishes in the launch folder an act whose record moves after the service took its folder', async () => {
      view.putRecord(sessionRecord(ID, { directory: repo.root, worktree: null }));
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      let reached!: () => void;
      const reachedStatus = new Promise<void>((resolve) => (reached = resolve));
      readStatus.mockImplementationOnce(async (directory) => {
        reached();
        await held;
        return statusOf(directory);
      });
      const answer = service().stage({ appSessionId: ID, paths: ['a.txt'] });
      await reachedStatus;
      movedTo(wt); // the agent leaves while the stage is under way
      release();
      expect(await answer).toMatchObject({ ok: true });
      expect(mutate).toHaveBeenCalledExactlyOnceWith(repo.root, ['add', '--', ':(top,literal)a.txt'], { timeoutMs: 10_000 });
      expect(readStatus.mock.calls.map(([directory]) => directory)).toEqual([repo.root, repo.root]);
    });

    it('reads in the working folder, and fails a read whose working folder is no worktree of the repository', async () => {
      movedTo(wt);
      expect(await service().status(ID)).toMatchObject({ directory: wt, trusted: true });
      expect(new Set(read.mock.calls.map(([directory]) => directory))).toEqual(new Set([wt]));
      const plain = realpathSync(mkdtempSync(join(tmpdir(), 'maws-scm-plain-')));
      try {
        movedTo(plain);
        read.mockClear();
        await expect(service().status(ID)).rejects.toThrow("path outside the session's directories");
        await expect(service().last(ID)).rejects.toThrow("path outside the session's directories");
        expect(read).not.toHaveBeenCalled();
      } finally {
        rmSync(plain, { recursive: true, force: true });
      }
    });

    it('runs a read at the folder its guard judged, though the record changes while the guard is held, and nothing when the guard refuses', async () => {
      movedTo(wt);
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      const judged: string[] = [];
      const guard: FolderGuard = async (folder) => {
        judged.push(folder);
        await held;
      };
      const answer = service().status(ID, {}, guard);
      await vi.waitFor(() => expect(judged).toEqual([wt]));
      movedTo(second);
      release();
      expect(await answer).toMatchObject({ directory: wt });
      expect(read.mock.calls.filter(([directory]) => directory !== wt)).toEqual([]);

      read.mockClear();
      const refuse: FolderGuard = async () => {
        throw new Error('refused by the guard');
      };
      await expect(service().status(ID, {}, refuse)).rejects.toThrow('refused by the guard');
      await expect(service().stage({ appSessionId: ID, paths: ['a.txt'] }, refuse)).rejects.toThrow('refused by the guard');
      expect(read).not.toHaveBeenCalled();
      expect(mutate).not.toHaveBeenCalled();
    });

    // The branch review (finding 5): a mutation takes its place in its checkout's queue at the call and is admitted there,
    // so a Stage whose folder admission answers last still runs before the Commit asked after it.
    it("runs Stage then Commit in the order they were asked when Stage's folder admission answers last", async () => {
      // filed in a worktree, the agent back in the launch checkout: not away, and the folder is admitted by reading git's files
      view.putRecord(sessionRecord(ID, { directory: wt, worktree: { path: wt, branch: 'wt' }, launchFolder: repo.root, agentFolder: { checkout: repo.root, cwd: repo.root, branch: 'main', linked: false } }));
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      const realpath = fs.promises.realpath;
      let holding = true; // the first realpath of the folder, which is Stage's admission
      const spy = vi.spyOn(fs.promises, 'realpath').mockImplementation((async (path: string, options?: unknown) => {
        if (holding && path === repo.root) {
          holding = false;
          await held;
        }
        return realpath(path, options as never);
      }) as typeof realpath);
      try {
        const scm = service();
        const stage = scm.stage({ appSessionId: ID, paths: ['a.txt'] });
        const commit = scm.commit({ appSessionId: ID, message: 'x', noVerify: false });
        await new Promise((resolve) => setTimeout(resolve, 100)); // long enough for the Commit to run if nothing held it
        release();
        expect(await Promise.all([stage, commit])).toMatchObject([{ ok: true }, { ok: true }]);
        expect(mutate.mock.calls.map(([, args]) => args[0])).toEqual(['add', 'commit']);
      } finally {
        spy.mockRestore();
      }
    });

    // 2026-12-23 (the plan's Decision Log 26): a removed worktree's pull request is asked about by its own branch, from a
    // checkout that is left, whether the record says it is gone or the disk alone does; everything else of it refuses.
    it('asks about the branch of a worktree that is gone, never the branch of the checkout it asks from', async () => {
      const gone = join(repo.root, '.claude/worktrees/gone');
      const records = {
        'the record says so': sessionRecord(ID, { directory: repo.root, worktree: null, branch: 'main', agentFolder: { checkout: gone, cwd: '', branch: 'feat/gone', linked: true } }),
        'the disk says so': sessionRecord(ID, { directory: repo.root, worktree: null, branch: 'main', agentFolder: { checkout: gone, cwd: gone, branch: 'feat/gone', linked: true } }),
        'the session was filed in it': sessionRecord(ID, { directory: gone, worktree: { path: gone, branch: 'feat/gone' }, branch: 'feat/gone' }),
      };
      for (const [name, value] of Object.entries(records)) {
        view.putRecord(value);
        const judged: string[] = [];
        const scm = service();
        expect(await scm.prState({ appSessionId: ID, refresh: false }, async (folder) => void judged.push(folder)), name).toMatchObject({ branch: 'feat/gone', error: 'no_remote', pr: null });
        expect(judged, name).toEqual([repo.root]);
        expect(readStatus, name).not.toHaveBeenCalled();
        expect(await scm.stage({ appSessionId: ID, paths: ['a.txt'] }).catch(() => 'refused'), name).not.toMatchObject({ ok: true });
      }
      view.putRecord(sessionRecord(ID, { directory: '/gone/for/good', worktree: null, agentFolder: { checkout: '/gone/for/good', cwd: '', branch: null, linked: false } }));
      expect(await service().prState({ appSessionId: ID, refresh: false })).toMatchObject({ branch: null, error: 'not_repository' });
      expect(mutate).not.toHaveBeenCalled();
    });
  });
});
