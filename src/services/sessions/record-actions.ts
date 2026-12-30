// What the session service does to a record (C10 execution document, Interfaces "Session service": `session.archive`,
// `session.delete`, `session.rename`, `session.revealPath`, and the intent a `session.fork` of it starts). The service
// runs each inside the record's serialised operation; the holder is always a fresh read (holders.ts), never
// `SessionRecord.holder`.
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import type { Lineage, SessionRecord } from '@shared/graph/session';
import type { Reader } from '@shared/ipc/client';
import type { FirstMessage, ForkTarget, Location, SetupIntent } from '@shared/sessions/intent';
import type { ArchiveOutcome, DeleteOutcome, DeleteShown } from '@shared/ipc/schema/session';
import type { CommandOutput } from '@shared/ipc/schema';
import { isTranscriptMissing } from '@shared/ipc/schema/fs';
import { EffortSchema } from '@shared/engine/launch-spec';
import { resolveStorePaths, slugOf } from '../../engine-host/fs/paths';
import type { ProjectStore } from '../index/projects';
import { emptyProgress, HostError, hostCall, isUnknownSession, realOrSelf, reservationOf } from './context';
import { describeConversation, enumerateConversation, type DeletionManifests } from './delete-manifest';
import { canonicalPath, holderAuthority } from './holders';
import { messageOf, type Setup } from './setup-steps';

export function recordOf(s: Setup, appSessionId: AppSessionId): SessionRecord {
  const record = s.sessions.get(appSessionId);
  if (record === null) throw new Error(`unknown app session: ${appSessionId}`);
  return record;
}

const authorityOf = (s: Setup, record: SessionRecord) => holderAuthority({ dispatch: s.dispatch, sessions: s.sessions }, { engineSessionId: record.engineSessionId, appSessionId: record.appId });

// `session.archive`: never a foreign holder's process; under `onlyIfIdle` (the cleanup dialog's step, whose snapshot
// may be stale) any live session is skipped, nothing stopped; under `unlessWorking` (the person's act on one session) the
// engine host stops a process that only waits, deciding in the step that stops it, and any other is skipped. The store file is kept (C3's archive deletes only the
// journal), so an unarchived session resumes with its queue and grants.
export async function archiveRecord(s: Setup, appSessionId: AppSessionId, opts: { onlyIfIdle?: boolean; unlessWorking?: boolean; eligible?: () => Promise<boolean>; stillEligible?: () => boolean }): Promise<ArchiveOutcome> {
  const record = recordOf(s, appSessionId);
  const verdict = await authorityOf(s, record);
  if (verdict.live === 'foreign') return { status: 'held', holder: verdict.holder };
  if (opts.onlyIfIdle && verdict.live !== 'none') return { status: 'skipped_live', holder: verdict.holder };
  if (opts.eligible && !(await opts.eligible())) return { status: 'skipped_ineligible' };
  if ((await reservationOf(s.dispatch, appSessionId)) !== null) {
    if (opts.onlyIfIdle) return { status: 'skipped_live', holder: { kind: 'self' } };
    if (opts.unlessWorking) {
      const ended = await hostCall(s.dispatch, 'session.stop', { appSessionId, reason: 'archive', unlessWorking: true }).catch((error: unknown) => {
        if (error instanceof HostError && error.code === 'invalid_input') return { exited: false }; // a host of the build before cannot say
        throw error;
      });
      if (!ended.exited) return { status: 'skipped_live', holder: { kind: 'self' } };
    } else await hostCall(s.dispatch, 'session.stop', { appSessionId, reason: 'archive' });
  }
  // the session runs under another record's process, whose work this one cannot answer for
  else if (opts.unlessWorking && verdict.live === 'self') return { status: 'skipped_live', holder: verdict.holder };
  // C12 start: a session released under the memory budget is archived as the live session it reads as: the host drops
  // its journal and its row as for a live archive, and with the row the released id, so the unarchived session's next
  // launch is a fresh one, not a resume after a release (C12 execution document, Decision Log: the released id on archive)
  else if (await releasedByHost(s, appSessionId)) await hostCall(s.dispatch, 'session.stop', { appSessionId, reason: 'archive' });
  // C12 end
  if (opts.eligible) {
    if (!(await opts.eligible())) return { status: 'skipped_ineligible' };
    const latest = await authorityOf(s, recordOf(s, appSessionId));
    if (latest.live !== 'none') return { status: 'skipped_live', holder: latest.holder };
    if (opts.stillEligible && !opts.stillEligible()) return { status: 'skipped_ineligible' };
  }
  s.sessions.update(appSessionId, { archived: true });
  return { archived: true };
}

// C12: whether the host's row for the session is the exit of a release (its last exit, since a launch replaces the row);
// E10: the budget's or the supervisor's idle release
async function releasedByHost(s: Setup, appSessionId: AppSessionId): Promise<boolean> {
  const table = await hostCall(s.dispatch, 'engine.sessions', undefined);
  return table.some((row) => row.appSessionId === appSessionId && row.process === 'exited' && (row.exit?.reason === 'budget' || row.exit?.reason === 'idle'));
}

// `session.delete`: whole or not at all. Refused for a foreign holder, and for a MAWS-live session unless the caller
// asked to stop it, in which case only a confirmed exit continues; the files are enumerated and persisted before the
// first Trash move, the transcript last; then C3's store file and journal are forgotten and the record removed.
export async function deleteRecord(
  s: Setup,
  io: { manifests: DeletionManifests; trash: (path: string) => Promise<void> },
  appSessionId: AppSessionId,
  stopIfLive: boolean,
  shown?: DeleteShown,
): Promise<DeleteOutcome> {
  const seen = recordOf(s, appSessionId);
  if (shown && seen.engineSessionId !== shown.conversation) throw new Error(DELETE_CHANGED);
  let verdict = await authorityOf(s, seen);
  if (shown) {
    if ((shown.launch !== null) !== (verdict.live === 'self')) throw new Error(DELETE_CHANGED);
    const live = await reservationOf(s.dispatch, appSessionId);
    if ((live?.launchId ?? null) !== shown.launch || (live && live.engineSessionId !== shown.conversation)) throw new Error(DELETE_CHANGED);
  }
  if (verdict.live === 'foreign') return { status: 'held', holder: verdict.holder };
  if (verdict.live === 'self') {
    if (!stopIfLive) return { status: 'live' };
    // A launch shown running must be stopped by this press. If it has gone, the bound stop refuses.
    if (shown || (await reservationOf(s.dispatch, appSessionId)) !== null) {
      const stopped = await hostCall(s.dispatch, 'session.stop', { appSessionId, reason: 'archive', ...(shown && { shown }) }).catch((error: unknown) => {
        if (shown && isUnknownSession(error)) throw new Error(DELETE_CHANGED);
        throw error;
      });
      if (stopped.skipped) throw new Error(DELETE_CHANGED);
      if (!stopped.exited) return { status: 'stop_unconfirmed', detail: 'the session has not exited yet; try again in a moment' };
    }
    verdict = await authorityOf(s, seen);
    if (verdict.live !== 'none') return { status: 'held', holder: verdict.holder };
  }
  const settled = await stillItsOwn(s, appSessionId, seen);
  if ('held' in settled) return { status: 'held', holder: settled.held };
  if ('unread' in settled) return { status: 'stop_unconfirmed', detail: UNSETTLED };
  const record = settled.record;
  if (shown && record.engineSessionId !== shown.conversation) throw new Error(DELETE_CHANGED);
  const described = s.sessions.describedSessionOf(appSessionId);

  const existing = await io.manifests.get(appSessionId);
  const paths = record.engineSessionId === null ? [] : await enumerateConversation(projectDirOf(s, record), record.engineSessionId);
  const previous = existing?.engineSessionId === record.engineSessionId ? existing.trashed : [];
  const manifest = { appSessionId, engineSessionId: record.engineSessionId, paths: [...new Set([...previous, ...paths])], trashed: previous, createdAt: existing?.createdAt ?? s.now() };
  await io.manifests.put(manifest);
  // board 940: the record is the one checked, read right before the first move to the Trash (no await between)
  const now = s.sessions.get(appSessionId);
  if (now?.engineSessionId !== record.engineSessionId || s.sessions.describedSessionOf(appSessionId) !== described) {
    await (existing === null ? io.manifests.remove(appSessionId) : io.manifests.put(existing));
    return { status: 'stop_unconfirmed', detail: UNSETTLED };
  }
  const trashed: string[] = [];
  const interrupted = async (path: string, error: unknown): Promise<DeleteOutcome> => {
    const moved = [...new Set([...previous, ...trashed])];
    try {
      await io.manifests.put({ ...manifest, trashed: moved });
    } catch (failure) {
      s.log(`could not update the deletion of ${appSessionId}: ${messageOf(failure)}`);
    }
    return { status: 'partial', trashed: moved, failed: { path, error: messageOf(error) } };
  };
  for (const path of paths) {
    try {
      await io.trash(path);
    } catch (error) {
      return interrupted(path, error);
    }
    trashed.push(path);
  }
  try {
    await hostCall(s.dispatch, 'session.forget', { appSessionId });
    s.sessions.remove(appSessionId);
  } catch (error) {
    return interrupted('', error); // no path failed: only retiring the session remains
  }
  return { status: 'deleted', trashed };
}

// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §3, "Guards"): the session may move to the
// background while the guard is out. The guard's fresh read meets the move first: the successor's custody answers a
// read about the parked session (`fs.holders`), from the park on, before X's file names Y. Behind it, as a backstop: the
// record is read again, a changed engine session is asked about afresh, and a transcript that names a successor, through
// an edge the index has not set apart, to a successor with no record of its own, is refused while that successor is held. A transcript the host says is missing
// has nothing to lose; one that cannot be read refuses (`unread`): it may be the one moving.
const ROUNDS = 4; // a record moves at most once per hop; more rounds than that is a chain moving under the delete
const UNSETTLED = 'the session may be moving to the background; nothing was moved. Try again in a moment.';
async function stillItsOwn(s: Setup, appSessionId: AppSessionId, seen: SessionRecord): Promise<{ record: SessionRecord } | { held: Extract<DeleteOutcome, { status: 'held' }>['holder'] } | { unread: true }> {
  let record = seen;
  for (let round = 0; round < ROUNDS; round += 1) {
    const now = recordOf(s, appSessionId);
    if (now.engineSessionId !== record.engineSessionId) {
      record = now;
      const verdict = await authorityOf(s, record);
      if (verdict.live !== 'none') return { held: verdict.holder };
      continue;
    }
    if (record.engineSessionId === null) return { record };
    let next: CommandOutput<'fs.continuation'>;
    try {
      next = await hostCall(s.dispatch, 'fs.continuation', { sessionId: record.engineSessionId });
    } catch (error) {
      // no file: nothing of it to lose; an engine host too old to know the read (§8): the delete it had before
      const older = error instanceof HostError && error.code === 'unknown_command';
      if (!older && !(error instanceof Error && isTranscriptMissing(error.message))) return { unread: true };
      next = null;
    }
    // a successor with a record of its own is no move of this one: two records drawn as two, which no continuation joins
    // (a move made under an older build), so it does not hold this delete (the panel's scalpel-2#4)
    const own = next === null ? null : s.sessions.getByEngineId(next.successor);
    if (next !== null && s.sessions.continuation(record.engineSessionId, next.successor)?.state !== 'apart' && (own === null || own.appId === appSessionId)) {
      const verdict = await holderAuthority({ dispatch: s.dispatch, sessions: s.sessions }, { engineSessionId: next.successor, appSessionId });
      if (verdict.live !== 'none') return { held: verdict.holder };
    }
    if (recordOf(s, appSessionId).engineSessionId === record.engineSessionId) return { record };
  }
  return { unread: true };
}

// The engine's store as the delete sheet names it: the config home the engine reads (C4's `resolveStorePaths` over the
// environment the engine receives), `~`-abbreviated under the home directory C4 resolves `~/.claude` from, so a scratch
// config home reads as itself.
function storeLabel(env: NodeJS.ProcessEnv): string {
  const { configHome } = resolveStorePaths(env);
  const home = homedir();
  return configHome === home ? '~' : configHome.startsWith(`${home}/`) ? `~${configHome.slice(home.length)}` : configHome;
}

// `session.deletions.preview`: what `session.delete` would move, and the store it moves from, for its sheet; nothing moves.
const DELETE_CHANGED = 'The session changed. Close this dialog and check it again.';
export async function previewDeletion(s: Setup, appSessionId: AppSessionId, remote = false): Promise<CommandOutput<'session.deletions.preview'>> {
  const record = recordOf(s, appSessionId);
  const store = storeLabel(s.env);
  if (remote) {
    const conversation = record.engineSessionId;
    const live = await reservationOf(s.dispatch, appSessionId);
    if (!conversation || (live && live.engineSessionId !== conversation) || recordOf(s, appSessionId).engineSessionId !== conversation) throw new Error(DELETE_CHANGED);
    const holder = await authorityOf(s, record);
    if (holder.live === 'foreign' || (holder.live === 'self' && !live)) throw new Error('Another process is using this conversation. Close it there first.');
    return { ...(await describeConversation(projectDirOf(s, record), conversation)), store, shown: { conversation, launch: live?.launchId ?? null } };
  }
  if (record.engineSessionId === null) return { transcript: null, subagents: 0, recordings: 0, paths: 0, store };
  return { ...(await describeConversation(projectDirOf(s, record), record.engineSessionId)), store };
}

// The directory of the record's current transcript: its summary's path, else (a `/clear` rebind cleared it until the
// new transcript's first summary) the slug of the record's directory.
function projectDirOf(s: Setup, record: SessionRecord): string {
  const summary = s.sessions.summaryOf(record.appId);
  if (summary?.transcriptPath) return dirname(summary.transcriptPath);
  return join(resolveStorePaths(s.env).projects, slugOf(record.directory));
}

// `session.rename`: a ready process renames through the engine (its store carries the title and C4 reads it back);
// otherwise C4's override, which a later terminal `/rename` supersedes. The UX wave (U9, R9): under a reader (another
// machine's member, through the endpoint) the answer is the record as `session.get` answers that reader, read after the
// rename, never the owners' reading.
export async function renameRecord(s: Setup, appSessionId: AppSessionId, title: string, reader?: Reader): Promise<{ record: SessionRecord; via: 'engine' | 'override' }> {
  const record = recordOf(s, appSessionId);
  const text = title.trim();
  const live = await reservationOf(s.dispatch, appSessionId);
  let via: 'engine' | 'override' = 'override';
  let renamed: SessionRecord;
  if (live?.process === 'ready') {
    await hostCall(s.dispatch, 'session.renameSession', { appSessionId, title: text });
    renamed = s.sessions.get(appSessionId) ?? record;
    via = 'engine';
  } else renamed = s.sessions.update(appSessionId, { title: { text, source: 'user' } });
  if (reader === undefined) return { record: renamed, via };
  const read = s.sessions.get(appSessionId, reader);
  if (read === null) throw new Error(`unknown app session: ${appSessionId}`);
  return { record: read, via };
}

// `session.revealPath`: only a project directory, a session's directory or worktree, or a path under the store's
// `projects/`. Answers the canonical path to reveal.
export async function revealablePath(s: Setup, projects: Pick<ProjectStore, 'list'>, path: string): Promise<string> {
  const target = await canonicalPath(path);
  const within = (dir: string) => target === dir || target.startsWith(`${dir}/`);
  const allowed = [
    ...projects.list({ includeHidden: true }).map((p) => p.directory),
    ...s.sessions.list({ includeArchived: true }).flatMap((r) => [r.directory, ...(r.worktree ? [r.worktree.path] : [])]),
  ];
  const store = await realOrSelf(resolveStorePaths(s.env).projects);
  const ok = within(store) || (await Promise.all(allowed.map(canonicalPath))).some((dir) => target === dir);
  if (!ok) throw new Error(`not a project, session directory or store path: ${path}`);
  return target;
}

// The intent a fork starts: the source's conversation (its described transcript's engine id), its directories, model, effort, mode
// and route, in place or in a new worktree of its repository; `null` with the reason when the target cannot be one.
// E3: with the lineage its record will carry, a fork of the source unless the caller says otherwise (a side thread).
export async function forkIntentOf(
  s: Setup,
  source: SessionRecord,
  target: ForkTarget,
  args: { message: FirstMessage | null; rewindTo: MessageUuid | null },
  lineage?: Lineage,
): Promise<SetupIntent | { invalid: string }> {
  let location: Location;
  if (target.kind === 'inPlace') location = { kind: 'directory', path: source.directory };
  else {
    const listed = await s.worktrees.list(source.directory).catch(() => null);
    if (listed === null) return { invalid: `not a git repository: ${source.directory}` };
    location = { kind: 'newWorktree', repoRoot: listed.repoRoot, name: target.name, branch: target.branch };
  }
  const effort = EffortSchema.safeParse(source.effort);
  const routed = source.gateway.routed;
  // P5 O7 M9: the source's route, `route` before `routed`; a source never verified takes the machine's default
  const route = source.gateway.route ?? (routed === null ? s.settings().gateway.route : undefined);
  const now = s.now();
  return {
    appSessionId: randomUUID() as AppSessionId,
    projectId: source.projectId,
    createdAt: now,
    updatedAt: now,
    kind: 'fork',
    // board 940 (§3, phase 1): the conversation a fork copies is the transcript the record describes, which is not the
    // record's engine session's between a continuation and the successor's first write (the successor has no file yet)
    source: { appSessionId: source.appId, engineSessionId: s.sessions.describedSessionOf(source.appId) ?? source.engineSessionId!, rewindTo: args.rewindTo },
    location,
    additionalDirectories: source.additionalDirectories,
    model: source.model.requested,
    effort: effort.success ? effort.data : null,
    permissionMode: source.permissionMode.requested,
    gateway: routed === true ? 'gateway' : routed === false ? 'direct' : s.settings().gateway.defaultRoute,
    ...(route !== undefined && { route }), // P5 O7 M9
    trust: 'unanswered',
    trustKey: null,
    message: args.message,
    draft: null,
    progress: emptyProgress(),
    lineage: lineage ?? { kind: 'fork', parentAppSessionId: source.appId, parentEngineSessionId: source.engineSessionId, openedBy: 'fork' }, // E3 (X11)
  };
}
