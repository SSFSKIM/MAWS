// The checkouts' root (P5 O3-C, docs/doperpowers/plans/2026-10-28-p5-o3-c-spine-library.md, Interfaces §D; O3 §5),
// composed from injected dependencies alone: git's read service and watcher (`git.*`, `git.changed`), `git.lsFiles`,
// files (`files.*`) and scm (`scm.*`). They read the spine through its view: a session's directories, its intent's,
// every project row, the File artifacts linked to it; files also asks where a session's transcript is (UX wave U6c). P5 O3-E M2 (docs/doperpowers/plans/2026-10-30-p5-o3-e-checkout.md,
// Interfaces §D; D4): the spine's root composes them as its last parts, over its in-process view and its counting bus,
// so they load, settle, stop and re-execute with the spine wherever it runs (`mawsd`, the one product shape; the
// embedded binding is the suites'); a release or a yield also waits for scm's runs in flight (D14).
import { homedir } from 'node:os';
import type { ShellSource } from '@shared/host/shell-env';
import type { ClientPort } from '@shared/client/port';
import type { AppSessionId } from '@shared/graph/ids';
import type { Home } from '@shared/machine/home-folders';
import { machineHomes } from '@shared/machine/machine-home';
import type { ServicesBus } from '@shared/spine/bus';
import type { SessionDigest } from '@shared/ipc/schema';
import type { SpineView } from '@shared/spine/view';
import { fileAdmission } from './files/admission';
import { allowlistOf } from './files/allowlist';
import type { FileGrants } from './files/grants';
import type { FileLinks } from './files/links';
import { createIgnoreCheck } from './files/ignored';
import type { Ending } from './files/in-place';
import { createNamedPaths, type NamedTextProvider } from './files/named';
import { registerFilesHandlers } from './files/register';
import { FolderBindings } from './folders/bindings';
import { registerFolderHandlers } from './folders/register';
import { trustedBy } from './machine/trusted';
import type { TrustReader } from './machine/setup';
import type { FilesService } from './files/service';
import { createUpload, createUploadReader, scheduleUploadSweep, type UploadStart } from './files/upload';
import { FileLister, followSpineRoots, spineAdmitted, spineRoots } from './git/ls-files';
import { createMutatingRunner } from './git/mutate';
import { registerGitHandlers } from './git/register';
import { createGitRunner } from './git/runner';
import type { MissMemory } from './git/miss-memory';
import { GitService } from './git/service';
import { workingFolder } from '@shared/sessions/working-folder';
import { registerScmHandlers } from './scm/register';
import { ScmService } from './scm/service';
import type { UploadRecords } from './fs/upload-roots';
import { stopParts } from './stop-parts';
import type { Settling } from './work';

export interface CheckoutsDeps {
  view: SpineView;
  bus: ServicesBus;
  clientPort: ClientPort;
  shell: ShellSource; // the login-shell capture: scm's trust reader's environment, its runners' base
  env: NodeJS.ProcessEnv;
  uploadRoots: UploadRecords | null; // P5 O3-E (Interfaces §F): files.upload's root record (<profile>/sessions/uploads.json); null in a run refused the spine, where every upload is refused
  uploadStart: UploadStart;
  // UX wave U6c (docs/doperpowers/plans/2026-11-12-ux-wave-U6c-linked-file.md, decision 13): where a session's transcript
  // is now, asked at every search; null when the session has none (or the index is not read)
  transcript: (appSessionId: AppSessionId) => Promise<string | null>;
  // Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §6): every engine session id the session's
  // conversation has had, oldest first, which a subagent's follow may name (./files/named.ts); absent: its transcript's
  chain?: (appSessionId: AppSessionId) => Promise<readonly string[]>;
  // UX wave U6e (docs/doperpowers/plans/2026-11-14-ux-wave-U6e-outside-file-editable.md, §B, Wiring): the grants of chosen
  // files (<profile>/sessions/file-grants.json; null in a run refused the spine, where nothing is chosen), whether the
  // session's agent sent a file, and MAWS's own folders, which no write of files reaches
  grants: FileGrants | null;
  // UX wave U6b-4c (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4c-markdown-links.md, Interfaces §B): the link records of
  // followed files (<profile>/sessions/file-links.json; null in a run refused the spine, where nothing is followed)
  links: FileLinks | null;
  // RW9 F3: the folder a file's save is written down in before it touches the file (./files/in-place.ts); null in a run
  // refused the spine, whose saves another process may be keeping there
  journal?: string | null;
  /** What a save cut off by the end of an earlier run came to, by its operation. */
  saveEnded?: (ending: Ending) => void;
  sent: (appSessionId: AppSessionId, real: string) => Promise<boolean>;
  own: () => readonly string[];
  // UX wave U6f (docs/doperpowers/plans/2026-11-15-ux-wave-U6f-outside-file-another-machine.md, §B): the machine's home
  // and platform as `machine.folders.list` reads them, which another machine's outside acts walk under; absent: the
  // service's own (`machineHome`, this process's platform)
  where?: Home;
  // RW9 F1: this machine's ref, which a folder's binding names; absent (a suite's): no folder is opened for another machine
  machine?: string;
  sessions?: TrustReader; // the trust card reads the same engine environment as the start
  // perf-under-load M19 (board 951; Design §7a, DL-53): when this Mac last missed a file event, kept in mawsd's directory
  // so a restart remembers it; absent: kept in memory alone
  gitMisses?: MissMemory;
  // The Task Board's B7c (MAWS issue 1055): texts a session wrote outside its transcript (the task board's: ./task-board/texts.ts),
  // which files' admission by name asks where the transcript names a path by no counted form; absent: none
  namedTexts?: readonly NamedTextProvider[];
}

export interface CheckoutsRoot extends Settling {
  readonly files: Pick<FilesService, 'readResolved'>; // files.readResolved's handler: library.read's reach in process (P5 O4 M3, src/services/library/files.ts)
  readonly folders: FolderBindings | null; // RW9 F6: a chat's start in a folder opened from another machine; null in a run that has none
  stop(): void;
}

export function startCheckouts({ view, bus, clientPort, shell, env, uploadRoots, uploadStart, transcript, chain, grants, links, journal = null, saveEnded, sent, own, where, machine, sessions, gitMisses, namedTexts }: CheckoutsDeps): CheckoutsRoot {
  const engineEnv = () => shell.read();
  // The read-only git service (C4 M6): git.* for any directory in a repository, and git.changed for watched roots
  // RW9 F4: where the engine hasn't been told to trust the folder, a read runs nothing its repository names. Until the
  // login shell has said where the engine's store is, the default one is asked: a read at the start doesn't wait for it
  const trusted = trustedBy({ env: () => (shell.answered() ? shell.read() : env), where: where ?? { home: homedir(), platform: process.platform } });
  const git = new GitService({ trusted, emit: (change) => void bus.emit('git.changed', change), log: (line) => console.log(line), ...(gitMisses !== undefined && { misses: gitMisses }) }); // P5 O3-E: [git] lines in mawsd's log
  registerGitHandlers(git, bus);
  const unfollowTurns = followTurnEnds(view, git);
  // C7: the `@` menu's listing. Listable roots: the directories of every unarchived session, every setup intent and every
  // project row, through the view (reader R13), read again after any record, project or intent change it reports; UX wave
  // U8c-2: and, at each load outside them, the folders the records' facts name that the admission accepts then
  const lister = new FileLister({ run: createGitRunner(), roots: () => spineRoots(view), admitted: spineAdmitted(view) });
  const unfollowRoots = followSpineRoots(view, lister);
  bus.register('git.lsFiles', (input) => lister.list(input));
  // C8c: files.* over each session's own directories (the allowlist through the view, reader R12: the record, else an
  // unstarted session's setup intent); watches are released per client inside the handlers. E2, P3-L M6b: a File
  // artifact's file outside the roots, admitted by the library's index through the view (reader R14).
  // P5 O3-E M3 (Interfaces §F): files.upload into the session's attachments directory, its roots recorded under the
  // spine's lock and swept at the start and hourly while the checkouts run. UX wave U6c: a file outside the roots that the
  // session's own transcript links, read-only, for this machine's callers that ask by name: one search and its queue for
  // the daemon (./files/named.ts). UX wave U6f: each save and choice another machine makes outside a session's folders
  // is a line of the same `[files]` log, in mawsd's log of this machine. UX wave U6b-4c: a link the person clicked in a
  // Markdown file the session may read or in one of its subagents' transcripts, recorded for the session once the daemon
  // found it there, each record a line of that log
  const filesLog = (line: string) => console.warn(`[files] ${line}`);
  // UX wave U6b-3a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-3a-what-changed.md, decisions 12 and 13): which entries of
  // a listing git ignores, one bounded check per listing, at most four at once; its runs end at the stop, before files'
  const ignore = createIgnoreCheck();
  // one search for the daemon: the session's own transcript (`names`) and, UX wave U6b-4c (Interfaces §E), one of its
  // subagents' for a follow that names the agent (`namesInAgent`), sharing its slot, its queue and its memory; B7c: and,
  // where the transcript does not name it, the texts the session wrote on the task board
  const named = createNamedPaths({ transcript, ...(chain !== undefined && { chain }), ...(namedTexts !== undefined && { providers: namedTexts }) });
  const files = registerFilesHandlers(allowlistOf(view), {
    bus,
    emit: (payload) => void bus.emit('files.changed', payload),
    emitFolder: (payload) => void bus.emit('folder.changed', payload), // RW9 F1
    port: clientPort, // files.openExternal; E1: files.reveal
    admitted: fileAdmission(view),
    named: named.names,
    ...(grants === null ? {} : { grants }), // U6e
    ...(links === null ? {} : { links }), // U6b-4c: a link followed, from a Markdown file or a subagent's transcript
    agentNames: named.namesInAgent, // U6b-4c
    ...(journal === null ? {} : { journal, saveEnded }), // RW9 F3
    log: filesLog, // U6b-4c: one line per link recorded, the session and the time
    sent,
    own,
    ignored: ignore.names,
    outsideLog: filesLog, // U6f
    ...(where === undefined ? {} : { home: () => where.home, platform: where.platform }), // U6f
    upload: uploadRoots ? createUpload({ sessions: view, start: uploadStart, roots: uploadRoots, git: createGitRunner(), log: filesLog }) : undefined,
    readUploads: createUploadReader({ sessions: view, start: uploadStart }), // P5 O7 M8: a remote send's uploads, read for the endpoint
  });
  // RW9 F1 (docs/doperpowers/specs/2026-12-30-rw9-f1-binding-design.md): a folder before any chat runs in it, for the
  // members the endpoint judged; its files through the same service, over the folder the one check gave
  const folders = machine === undefined || where === undefined ? null : new FolderBindings({ machine, where, homes: machineHomes, projects: () => view.projectRows().filter((row) => row.discovered !== true && row.hidden !== true).map((row) => row.directory) /* registered, and not only seen in a past session */, own });
  if (folders !== null) registerFolderHandlers({ bus, bindings: folders, files, git, sessions });
  const stopUploadSweep = uploadRoots ? scheduleUploadSweep(uploadRoots, { log: filesLog }) : () => {};
  // E6: source control over the session's checkout (reader R15); mutations through the mutating runner under the
  // login-shell capture, which is also the environment its trust gate reads (the engine's); after each mutation git's
  // watcher re-reads the root, so git.changed tells every surface. Push and gh stream as scm.remote.output; the stop ends
  // them. The process's environment serves only MAWS_GIT and MAWS_GH.
  const scm = new ScmService({
    view,
    read: createGitRunner(),
    status: (directory) => git.status(directory),
    mutate: createMutatingRunner({ captured: engineEnv }),
    refresh: (directory) => git.refresh(directory),
    captured: engineEnv,
    shellAnswered: () => shell.answered(),
    env,
    emit: (event) => void bus.emit('scm.remote.output', event),
  });
  registerScmHandlers(scm, bus);
  return {
    files,
    folders, // RW9 F6: a chat's start in one
    busy: () => scm.runs.busy(),
    settled: () => scm.runs.settled(),
    // each part stopped whatever an earlier one threw (D21)
    stop: () =>
      stopParts('checkouts', [
        ['git turns', unfollowTurns],
        ['git', () => git.dispose()],
        ['git.lsFiles roots', unfollowRoots],
        ['ignore check', () => void ignore.dispose()],
        ['files', () => files.dispose()],
        ['folders', () => void folders?.dispose()],
        ['upload sweep', stopUploadSweep],
        ['scm', () => scm.dispose()],
      ]),
  };
}

// perf-under-load M19 (Design §7a): a session that ends a turn has the held roots of its folders read once (#908's first
// proposal): its working folder and the agent's folder. A session MAWS runs (holder `self`) ends a turn when its digest's
// `lastTurnEndedAt` moves. One another process runs carries its transcript's last record there, which any record moves
// (src/services/index/source.ts), so only its phase coming to rest from running is a turn's end (a bridged session's).
// The digests the view holds when it starts are the baseline, so the first end after a restart is read.
const RUNNING: ReadonlySet<SessionDigest['phase']> = new Set(['starting', 'working', 'waiting']);
export function followTurnEnds(view: Pick<SpineView, 'on' | 'record' | 'digests'>, git: Pick<GitService, 'turnEnded'>): () => void {
  const seen = new Map<string, Pick<SessionDigest, 'phase' | 'lastTurnEndedAt'>>();
  for (const digest of view.digests()) seen.set(digest.appSessionId, digest);
  return view.on('digest', (digest) => {
    const before = seen.get(digest.appSessionId);
    seen.set(digest.appSessionId, digest);
    if (before === undefined) return;
    const record = view.record(digest.appSessionId);
    if (record === null) return;
    const ended = record.holder.kind === 'self'
      ? digest.lastTurnEndedAt !== null && digest.lastTurnEndedAt !== before.lastTurnEndedAt
      : RUNNING.has(before.phase) && !RUNNING.has(digest.phase);
    if (!ended) return;
    const folder = workingFolder(record);
    const folders = [...new Set([folder.path, folder.cwd])].filter((path) => path !== '');
    if (folders.length > 0) git.turnEnded(folders);
  });
}
