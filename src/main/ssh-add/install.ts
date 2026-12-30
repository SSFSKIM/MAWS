// Installing mawsd on a Linux machine (board ticket 934, Add machine over SSH: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M4, A27, Interfaces 2 and 5; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at
// 5fc131cb7).
//
// A27's steps after the fetch, and nothing with sudo:
// 2. the free space the check read is compared with what the pack needs: the archive and twice its unpacked size. Where it is
//    too little, what ended attempts left there is cleared first, and the space is read again;
// 3. and 4. on one channel, one `sh` script owns a directory made for this upload alone,
//    `~/.local/share/maws/mawsd/upload/<32 random hex>/` (0700): it makes it, unpacks the archive streamed on its stdin
//    into it with the machine's tar, runs `mawsd install --json --unprivileged --if-newer` from the unpacked pack with
//    the pack's own Node, and removes the directory on its way out, by a trap on EXIT, HUP, INT and TERM, whatever the
//    outcome: a dropped connection or a cancel included, since the script that owns the directory is the one that
//    removes it, on the machine. Two Macs installing at once never share a directory, and a run removes only its own
//    (the trap removes only a directory this script made). It is beside the releases, not in /tmp, which may forbid
//    running programs. The machine decides there, under its install lock, whether this pack replaces what is
//    installed; the outcome is read from install --json's object, and counts only with the exit code its contract
//    gives (0 for a success, 1 or 2 for a refusal), never from a sentence. A directory the trap could not remove is
//    said on stderr and reported (`leftover`, or in a failure's technical text), never in place of the outcome;
// 5. `status --json` through the wrapper is read until it names the commit of the release that is now current, within
//    30 s: each read and each wait is held to what is left of the 30 s. A release name's commit is git's abbreviation,
//    as `status`'s is, so the two are compared as they are.
import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import type { Confirmed } from '@shared/daemon/confirmed';
import type { SshSession } from '../ssh';
import { SshTimeout } from '../ssh';
import { DEFAULT_LABEL } from '../../mawsd/units/unit';
import { remoteCommand, unquotable } from './commands';
import type { FetchedPack } from './packs';
import { readStatus, targetOf } from './probe';
import { machineFailure, type InstallProgress, type MachineFacts, type MachineFailure } from './types';

export interface InstallDeps {
  random?: () => string; // the upload's 32 hex
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  uploadIdleMs?: number; // UPLOAD_IDLE_MS, for a test
  activateMs?: number; // ACTIVATE_MS, for a test
  // RW11 H5 (../upkeep): what `mawsd install` is told besides; the room it needs over the pack's own; and what is asked before the
  // last piece of the archive is let go: where it throws, that piece never leaves, and nothing begins there
  confirmed?: Confirmed;
  room?: number;
  lettingGo?: () => Promise<void>;
  redact?: (text: string) => string; // applied to what the machine printed, whole, before it is clipped into a failure's text
}

/** The install's outcome; `leftover` names the upload directory the machine could not remove, when it said so. */
export type Installed = { change: 'installed' | 'replaced' | 'same'; release: string; leftover: string | null };

const START_WAIT_MS = 30_000;
const STATUS_POLL_MS = 1_000;
const STATUS_MS = 10_000;
// The upload channel has no total bound, which a slow link would outlive while it moves: the copy ends once no byte
// has gone for UPLOAD_IDLE_MS, and what follows the last byte (the unpack, the machine's install lock, which --if-newer
// waits 120 s for, the copy into releases, lingering and the unit's start) has ACTIVATE_MS. Either one past its bound
// closes the connection, which ends the channel (the session gives a channel no other stop); the run has failed then.
const UPLOAD_IDLE_MS = 60_000;
const ACTIVATE_MS = 240_000;
const MB = 1_000_000;
const TAIL = 4_000;

const tail = (text: string) => (text.length > TAIL ? text.slice(-TAIL) : text).trim();

// The one script of steps 3 and 4: `$1` the upload root, `$2` this upload's directory, `$3` the pack's release, `$4` the
// profile the check read, `$5` the KiB that what follows the unpacking needs, `$6` how many 64 KiB of the archive come
// before the piece that is held back (`-`: none is). The directory is 0700 by the umask, its parents too. 90 and 91: the directory or the unpack
// failed. Its last command's exit is the install's, and the EXIT trap keeps it. The install names the checked profile and
// the canonical label itself (A20, A27): a login environment's MAWS_USER_DATA or MAWS_MAWSD_LABEL would otherwise point
// the canonical unit at a profile nobody checked, or make a scratch unit that runs from this directory and skips the lock.
// What follows `$6` is passed on to the install as it is (an update's `--update <confirmed>`), and with it the moment this
// machine began to wait for that piece, in seconds of its own running: an update's time counts from there, its unpacking
// too, for this Mac counts from when it let the piece go. dd takes whole blocks and not a byte more; where it can't, the
// moment is the copy's beginning.
//
// An upload whose `sh` was killed leaves its directory, which would keep the next one from finding room. Whoever is at one
// names it in its command line, from before it is there until its last program has ended, so one that no process names is
// nobody's; where the processes can't be read none is touched. (No `!` beside a word: a csh reads its history there.)
const ENDED_SH =
  'ended() { [ -r /proc/self/cmdline ] || return 0; for one in "$1"/*; do name=${one##*/}; printf "%s\\n" "$name" | grep -qxE "[0-9a-f]{32}" && [ -d "$one" ] && [ ! -L "$one" ] || continue; printf "%s\\n" "$name" | grep -qsF -f - /proc/[0-9]*/cmdline || rm -rf -- "$one"; done; }';
export const UPLOAD_AND_INSTALL = [
  'set -u',
  'dir=$2',
  'made=',
  'finish() { code=$?; trap - EXIT HUP INT TERM; if [ -n "$made" ]; then left=$(rm -rf -- "$dir" 2>&1); if [ -e "$dir" ]; then printf "maws-upload-left %s\\n" "$left" >&2; fi; fi; exit "$code"; }',
  'trap finish EXIT',
  'trap "exit 129" HUP',
  'trap "exit 130" INT',
  'trap "exit 143" TERM',
  'umask 077',
  'mkdir -p "$1" || exit 90',
  ENDED_SH,
  'ended "$1"',
  // the directory is claimed before it is made, so a signal between the two still removes it; a mkdir that fails
  // drops the claim, since what is there then is not this script's (its 32 random hex make that another's only by chance)
  'made=yes',
  'mkdir "$dir" || { made=; exit 90; }',
  'blocks=$6',
  'since=',
  '[ "$blocks" = - ] || [ ! -r /proc/uptime ] || read -r since rest </proc/uptime',
  'took() { [ "$blocks" != - ] || exec cat; [ "$blocks" = 0 ] || dd bs=65536 count="$blocks" iflag=fullblock 2>/dev/null; [ -z "$since" ] || cat /proc/uptime >"$dir/.since"; exec cat; }',
  'took | tar -xzf - -C "$dir" || { [ "$(df -Pk "$dir" | awk "NR == 2 { print \\$4 }")" -lt "$5" ] 2>/dev/null && printf "maws-upload-full\\n" >&2; exit 91; }',
  'printf "maws-upload-unpacked\\n" >&2',
  'unset MAWS_USER_DATA MAWS_MAWSD_LABEL',
  'release=$3',
  'profile=$4',
  'shift 6',
  '[ ! -s "$dir/.since" ] || read -r since rest <"$dir/.since"',
  '[ -z "$since" ] || set -- "$@" --since "${since%%.*}"',
  `"$dir/$release/runtime/bin/node" "$dir/$release/out/main/mawsd.js" --profile "$profile" --label ${DEFAULT_LABEL} install --json --unprivileged --if-newer "$@" </dev/null`,
].join('; '); // one physical line (A16): a csh login shell refuses a newline inside the quotes
// Room made where there is too little: `$1` the upload root, `$2` mawsd's directory, `$3` the pack's release. What an ended
// install left of a copy goes only while the installs' lock is held, for another may be at it now.
const MAKE_ROOM = [
  'set -u',
  ENDED_SH,
  'ended "$1"',
  'swept() { flock --exclusive --timeout 20 9 || return 0; for one in "$2"/releases/.*.staged; do [ ! -d "$one" ] || rm -rf -- "$one"; done; }',
  '[ ! -d "$2/releases" ] || swept "$1" "$2" 9>>"$2/install.lock"',
  'printf "free=%s\\n" "$(df -Pk "$HOME" | awk "NR == 2 { print \\$4 }")"',
  '[ ! -e "$2/releases/$3/package.json" ] || echo lies=yes',
].join('; ');
const MAKE_ROOM_MS = 60_000;

/** What is free there once nothing of an ended attempt lies about, and whether this release does already; null: it didn't say. */
async function madeRoom(session: SshSession, root: string, mawsd: string, release: string): Promise<{ free: number | null; lies: boolean }> {
  const { stdout } = await session.run(remoteCommand({ sh: MAKE_ROOM, args: [root, mawsd, release] }), { timeoutMs: MAKE_ROOM_MS });
  const free = /^free=(\d+)$/m.exec(stdout)?.[1];
  return { free: free === undefined ? null : Number(free) * 1024, lies: /^lies=yes$/m.test(stdout) };
}

const UNPACKED = 'maws-upload-unpacked';
const FULL = 'maws-upload-full'; // the unpacking failed, and what is left is too little for what follows it: tar's own words are in any language, and don't always say it
const LEFT = /^maws-upload-left ?(.*)$/m;

/** The commit a release name carries: `<version>-<commit>-<content>`. */
export function releaseCommit(release: string): string | null {
  return /-([0-9a-f]{7,40})-[0-9A-Za-z]+$/.exec(release)?.[1] ?? null;
}

export type InstallAnswer =
  | { ok: true; change: Installed['change']; release: { release: string }; wrapper: string; unit?: string } // `unit`: what became of it, `unchanged` where nothing was restarted
  | { ok: false; reason: string; detail: string; user?: string; what?: string; there?: string }; // `what`, `there`: of `changed` (RW11 H5)

export function readAnswer(stdout: string): InstallAnswer | null {
  let answer: unknown;
  try {
    answer = JSON.parse(stdout.trim().split('\n').pop() ?? '');
  } catch {
    return null;
  }
  if (typeof answer !== 'object' || answer === null) return null;
  const a = answer as Record<string, unknown>;
  if (a.ok === false && typeof a.reason === 'string') return { ok: false, reason: a.reason, detail: typeof a.detail === 'string' ? a.detail : '', ...(typeof a.user === 'string' && { user: a.user }), ...(typeof a.what === 'string' && { what: a.what }), ...(typeof a.there === 'string' && { there: a.there }) };
  // a success names its release: one with none installed no pack as the canonical release (a scratch label's), so it is not one
  const release = a.release as { release?: unknown } | null | undefined;
  if (a.ok === true && (a.change === 'installed' || a.change === 'replaced' || a.change === 'same') && typeof a.wrapper === 'string' && typeof release?.release === 'string') {
    const unit = (a.unit as { change?: unknown } | null | undefined)?.change;
    return { ok: true, change: a.change, release: { release: release.release }, wrapper: a.wrapper, ...(typeof unit === 'string' && { unit }) };
  }
  return null;
}

/** A refusal of `install --json`, its detail and its user being what the machine printed: redacted (A15) before they go on. */
function refusalOf(refusal: Extract<InstallAnswer, { ok: false }>, redact: (text: string) => string): MachineFailure {
  const answer = { ...refusal, detail: redact(refusal.detail), ...(refusal.user === undefined ? {} : { user: redact(refusal.user) }) };
  switch (answer.reason) {
    case 'newer':
    case 'incomparable':
    case 'unknown-release':
    case 'no-user-manager':
      return machineFailure(answer.reason, {}, answer.detail);
    case 'linger':
      return machineFailure('linger', { user: answer.user ?? '' }, answer.detail);
    case 'other-profile': // A20 rechecked under the machine's install lock: an install since repointed the unit
      return machineFailure('other-profile', {}, answer.detail);
    case 'busy': // --if-newer waited its bound for another install's lock: a failed install, said so
      return machineFailure('install', {}, answer.detail || 'another mawsd install held the machine; nothing was changed');
    default:
      return machineFailure('install', {}, answer.detail);
  }
}

/** All but the last piece of the archive, then `lettingGo`, then that piece: without it the unpacking there fails, and nothing begins. */
async function* withheld(archive: string, lettingGo: () => Promise<void>): AsyncGenerator<Uint8Array> {
  let held = Buffer.alloc(0);
  for await (const chunk of createReadStream(archive) as AsyncIterable<Buffer>) {
    held = Buffer.concat([held, chunk]);
    if (held.length <= LAST_PIECE) continue;
    yield held.subarray(0, held.length - LAST_PIECE);
    held = held.subarray(held.length - LAST_PIECE);
  }
  await lettingGo();
  yield held;
}
const BLOCK = 64 * 1024;
const LAST_PIECE = BLOCK;

/** What `mawsd install` answered from the pack that was sent; null: nothing that reads as an answer, and what was printed. */
export type Sent = { answer: InstallAnswer | null; code: number; printed: string; leftover: string | null; failing(failure: MachineFailure): MachineFailure };

/** Steps 2 to 4: the room, the upload, and the install in the same channel. */
export async function sendAndInstall(session: SshSession, facts: MachineFacts, fetched: FetchedPack, onProgress: (progress: InstallProgress) => void, deps: InstallDeps = {}): Promise<Sent> {
  const { pack, archive } = fetched;
  const redact = deps.redact ?? ((text: string) => text);
  const clip = (text: string) => tail(redact(text)); // the answer is read from the bytes; only this copy is redacted
  if (targetOf(facts)?.platform !== 'linux') throw new Error(`mawsd is installed over SSH on Linux only, not on ${facts.os}`);
  if (facts.unusualPath !== null || unquotable(facts.home)) throw machineFailure('unusual-home', { home: facts.home });
  const mawsd = `${facts.home}/.local/share/maws/mawsd`;
  const root = `${mawsd}/upload`;
  let needs = pack.bytes + 2 * pack.unpackedBytes + (deps.room ?? 0);
  if (facts.freeBytes !== null && facts.freeBytes < needs) {
    const made = await madeRoom(session, root, mawsd, pack.release);
    if (made.lies) needs -= pack.unpackedBytes;
    const free = made.free ?? facts.freeBytes;
    if (free < needs) throw machineFailure('no-room', { n: String(Math.ceil(needs / MB)) }, `${free} bytes free; ${needs} needed`);
  }

  const dir = `${root}/${deps.random?.() ?? randomBytes(16).toString('hex')}`;
  onProgress({ phase: 'copy', done: 0, total: pack.bytes });
  const idleMs = deps.uploadIdleMs ?? UPLOAD_IDLE_MS;
  const activateMs = deps.activateMs ?? ACTIVATE_MS;
  let stalled: MachineFailure | null = null;
  let bound: ReturnType<typeof setTimeout> | null = null;
  const holdTo = (ms: number, failure: MachineFailure) => {
    if (bound !== null) clearTimeout(bound);
    bound = setTimeout(() => {
      stalled = failure;
      void session.close().catch(() => undefined);
    }, ms);
  };
  const idle = () => holdTo(idleMs, machineFailure('copy', {}, `the upload made no progress for ${idleMs / 1000} s`));
  let ran: { code: number; stdout: string; stderr: string };
  try {
    idle();
    ran = await session.run(remoteCommand({ sh: UPLOAD_AND_INSTALL, args: [root, dir, pack.release, facts.profile, String(Math.ceil((pack.unpackedBytes + (deps.room ?? 0)) / 1024)), deps.confirmed === undefined ? '-' : String(Math.max(0, Math.floor(pack.bytes / BLOCK - LAST_PIECE / BLOCK))), ...(deps.confirmed === undefined ? [] : ['--update', JSON.stringify(deps.confirmed)])] }), {
      stdin: deps.lettingGo === undefined ? createReadStream(archive) : withheld(archive, deps.lettingGo),
      onProgress: (bytes) => {
        if (bytes < pack.bytes) {
          idle();
          return onProgress({ phase: 'copy', done: bytes, total: pack.bytes });
        }
        holdTo(activateMs, machineFailure('install', {}, `mawsd install did not finish within ${activateMs / 1000} s of the upload`));
        onProgress({ phase: 'install', done: 0, total: null });
      },
    });
  } catch (error) {
    // a bound passed (the machine's trap removes the directory as the connection ends), or the archive could not be read;
    // a lost connection is the session's own failure and passes through
    if (stalled !== null) throw stalled;
    if (error instanceof Error) throw machineFailure('copy', {}, error.message);
    throw error;
  } finally {
    if (bound !== null) clearTimeout(bound);
  }
  if (stalled !== null) throw stalled; // an answer that came as the bound closed the connection: the run has failed
  const left = LEFT.exec(ran.stderr);
  const leftover = left === null ? null : dir;
  const failing = (failure: MachineFailure): MachineFailure =>
    left === null ? failure : { ...failure, technical: `${failure.technical}\nThe upload directory ${dir} was not removed: ${left[1] || 'it is still there'}`.trim() };
  const stderr = ran.stderr.replace(LEFT, '').replace(`${UNPACKED}\n`, '').replace(`${FULL}\n`, '');
  if (ran.stderr.includes(FULL)) throw failing(machineFailure('no-room', { n: String(Math.ceil(needs / MB)) }, clip(stderr)));
  if (!ran.stderr.includes(UNPACKED)) throw failing(machineFailure('copy', {}, clip(stderr) || `the upload exited ${ran.code}`));
  const answer = readAnswer(ran.stdout);
  const printed = clip(`${ran.stdout}\n${stderr}`) || `mawsd install exited ${ran.code}`;
  return { answer, code: ran.code, printed, leftover, failing };
}

export async function installMawsd(session: SshSession, facts: MachineFacts, fetched: FetchedPack, onProgress: (progress: InstallProgress) => void, deps: InstallDeps = {}): Promise<Installed> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const redact = deps.redact ?? ((text: string) => text);
  const clip = (text: string) => tail(redact(text));
  const { answer, code, printed, leftover, failing } = await sendAndInstall(session, facts, fetched, onProgress, deps);
  if (answer === null) throw failing(machineFailure('install', {}, printed));
  if (!answer.ok) throw failing(code === 1 || code === 2 ? refusalOf(answer, redact) : machineFailure('install', {}, `${printed} (a refusal with exit ${code})`));
  if (code !== 0) throw failing(machineFailure('install', {}, `${printed} (a success with exit ${code})`));

  const release = answer.release.release;
  const commit = releaseCommit(release);
  const wrapper = answer.wrapper.startsWith('/') && !unquotable(answer.wrapper) ? answer.wrapper : `${facts.profile}/mawsd/bin/mawsd`;
  const deadline = now() + START_WAIT_MS;
  let last = 'mawsd status was not read';
  for (let remaining = deadline - now(); remaining > 0; remaining = deadline - now()) {
    try {
      const status = await session.run(remoteCommand({ program: wrapper, args: ['status', '--json'] }), { timeoutMs: Math.min(STATUS_MS, remaining) });
      const read = readStatus(status, null);
      if (read.running && commit !== null && read.commit === commit && deadline - now() > 0) return { change: answer.change, release, leftover };
      last = clip(`${status.stdout}\n${status.stderr}`) || `mawsd status exited ${status.code}`;
    } catch (error) {
      if (!(error instanceof SshTimeout)) throw error;
      last = error.message;
    }
    const wait = Math.min(STATUS_POLL_MS, deadline - now());
    if (wait > 0) await sleep(wait);
  }
  throw machineFailure('not-started', {}, `mawsd status did not name ${commit ?? release} within ${START_WAIT_MS / 1000} s: ${last}`);
}
