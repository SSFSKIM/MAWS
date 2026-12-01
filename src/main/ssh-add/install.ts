// Installing mawsd on a Linux machine (board ticket 934, Add machine over SSH: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M4, A27, Interfaces 2 and 5; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at
// 5fc131cb7).
//
// A27's steps after the fetch, in order, and nothing with sudo:
// 2. the free space the check read is compared with what the pack needs: the archive and twice its unpacked size;
// 3. the archive is streamed on a channel's stdin into a directory made for this upload alone,
//    `~/.local/share/maws/mawsd/upload/<32 random hex>/` (0700), and unpacked there with the machine's tar. Two Macs
//    installing at once never share a directory, and a run removes only its own. It is beside the releases, not in
//    /tmp, which may forbid running programs;
// 4. `mawsd install --json --unprivileged --if-newer` runs from the unpacked pack with the pack's own Node; the machine
//    decides there, under its install lock, whether this pack replaces what is installed. Its outcome is read from its
//    JSON object, never from a sentence. The upload directory is removed whatever the outcome;
// 5. `status --json` through the wrapper is read until it names the commit of the release that is now current, for up
//    to 30 s. A release name's commit is git's abbreviation, as `status`'s is, so the two are compared as they are.
import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import type { SshSession } from '../ssh';
import { SshTimeout } from '../ssh';
import { remoteCommand, unquotable } from './commands';
import type { FetchedPack } from './packs';
import { readStatus, targetOf } from './probe';
import { machineFailure, type InstallProgress, type MachineFacts } from './types';

export interface InstallDeps {
  random?: () => string; // the upload's 32 hex
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export type Installed = { change: 'installed' | 'replaced' | 'same'; release: string };

const START_WAIT_MS = 30_000;
const STATUS_POLL_MS = 1_000;
const STATUS_MS = 10_000;
const INSTALL_MS = 180_000; // the copy into releases, the unit's start, lingering
const MB = 1_000_000;
const TAIL = 4_000;

const tail = (text: string) => (text.length > TAIL ? text.slice(-TAIL) : text).trim();

// Each line ends the upload if it fails; the directory is 0700 by the umask, its parents too.
const UPLOAD = 'set -e; umask 077; mkdir -p "$1"; mkdir "$2"; tar -xzf - -C "$2"';
const REMOVE = 'rm -rf -- "$1"';

/** The commit a release name carries: `<version>-<commit>-<content>`. */
export function releaseCommit(release: string): string | null {
  return /-([0-9a-f]{7,40})-[0-9A-Za-z]+$/.exec(release)?.[1] ?? null;
}

type InstallAnswer =
  | { ok: true; change: Installed['change']; release: { release: string } | null; wrapper: string }
  | { ok: false; reason: string; detail: string; user?: string };

function readAnswer(stdout: string): InstallAnswer | null {
  let answer: unknown;
  try {
    answer = JSON.parse(stdout.trim().split('\n').pop() ?? '');
  } catch {
    return null;
  }
  if (typeof answer !== 'object' || answer === null) return null;
  const a = answer as Record<string, unknown>;
  if (a.ok === false && typeof a.reason === 'string') return { ok: false, reason: a.reason, detail: typeof a.detail === 'string' ? a.detail : '', ...(typeof a.user === 'string' && { user: a.user }) };
  const release = a.release as { release?: unknown } | null | undefined;
  if (a.ok === true && (a.change === 'installed' || a.change === 'replaced' || a.change === 'same') && typeof a.wrapper === 'string' && (release === null || typeof release?.release === 'string')) {
    return { ok: true, change: a.change, release: release === null ? null : { release: release!.release as string }, wrapper: a.wrapper };
  }
  return null;
}

function refusalOf(answer: Extract<InstallAnswer, { ok: false }>) {
  switch (answer.reason) {
    case 'newer':
    case 'incomparable':
    case 'unknown-release':
    case 'no-user-manager':
      return machineFailure(answer.reason, {}, answer.detail);
    case 'linger':
      return machineFailure('linger', { user: answer.user ?? '' }, answer.detail);
    default:
      return machineFailure('install', {}, answer.detail);
  }
}

export async function installMawsd(session: SshSession, facts: MachineFacts, fetched: FetchedPack, onProgress: (progress: InstallProgress) => void, deps: InstallDeps = {}): Promise<Installed> {
  const { pack, archive } = fetched;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  if (targetOf(facts)?.platform !== 'linux') throw new Error(`mawsd is installed over SSH on Linux only, not on ${facts.os}`);
  if (unquotable(facts.home)) throw machineFailure('unusual-home', { home: facts.home });
  const needs = pack.bytes + 2 * pack.unpackedBytes;
  if (facts.freeBytes !== null && facts.freeBytes < needs) throw machineFailure('no-room', { n: String(Math.ceil(needs / MB)) }, `${facts.freeBytes} bytes free; ${needs} needed`);

  const root = `${facts.home}/.local/share/maws/mawsd/upload`;
  const dir = `${root}/${deps.random?.() ?? randomBytes(16).toString('hex')}`;
  const unpacked = `${dir}/${pack.release}`;
  let answer: InstallAnswer | null;
  let printed: string;
  try {
    onProgress({ phase: 'copy', done: 0, total: pack.bytes });
    let copied: { code: number; stderr: string };
    try {
      copied = await session.run(remoteCommand({ sh: UPLOAD, args: [root, dir] }), {
        stdin: createReadStream(archive),
        onProgress: (bytes) => onProgress({ phase: 'copy', done: bytes, total: pack.bytes }),
      });
    } catch (error) {
      if (error instanceof Error) throw machineFailure('copy', {}, error.message); // a timeout, or the archive could not be read; a lost connection is the session's own failure
      throw error;
    }
    if (copied.code !== 0) throw machineFailure('copy', {}, tail(copied.stderr) || `the upload exited ${copied.code}`);

    onProgress({ phase: 'install', done: 0, total: null });
    let ran: { code: number; stdout: string; stderr: string };
    try {
      ran = await session.run(remoteCommand({ program: `${unpacked}/runtime/bin/node`, args: [`${unpacked}/out/main/mawsd.js`, 'install', '--json', '--unprivileged', '--if-newer'] }), { timeoutMs: INSTALL_MS });
    } catch (error) {
      if (error instanceof SshTimeout) throw machineFailure('install', {}, error.message);
      throw error;
    }
    answer = readAnswer(ran.stdout);
    printed = tail(`${ran.stdout}\n${ran.stderr}`) || `mawsd install exited ${ran.code}`;
  } finally {
    await session.run(remoteCommand({ sh: REMOVE, args: [dir] }), { timeoutMs: STATUS_MS }).catch(() => undefined);
  }
  if (answer === null) throw machineFailure('install', {}, printed);
  if (!answer.ok) throw refusalOf(answer);

  const release = answer.release?.release ?? pack.release;
  const commit = releaseCommit(release);
  const wrapper = answer.wrapper.startsWith('/') && !unquotable(answer.wrapper) ? answer.wrapper : `${facts.profile}/mawsd/bin/mawsd`;
  const deadline = now() + START_WAIT_MS;
  let last: string;
  for (;;) {
    try {
      const status = await session.run(remoteCommand({ program: wrapper, args: ['status', '--json'] }), { timeoutMs: STATUS_MS });
      const read = readStatus(status.stdout, null);
      if (read.running && commit !== null && read.commit === commit) return { change: answer.change, release };
      last = tail(`${status.stdout}\n${status.stderr}`) || `mawsd status exited ${status.code}`;
    } catch (error) {
      if (!(error instanceof SshTimeout)) throw error;
      last = error.message;
    }
    if (now() >= deadline) throw machineFailure('not-started', {}, `mawsd status did not name ${commit ?? release} within ${START_WAIT_MS / 1000} s: ${last}`);
    await sleep(STATUS_POLL_MS);
  }
}
