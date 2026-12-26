// The wake's send (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §9, §10; M4's Decisions): how a stopped
// thread of this Mac is woken from the Peers tool, and how the message's arrival is known. Main alone asks for either
// (`peers.send`, `peers.seen`, ./register.ts), for a session it has checked is a thread of this Mac the reader may see.
//
// - The send is S1's guarded one, `sminos send --session <id> -- <id> <text>`: delivered only if that session fills
//   the target now, under its lifecycle lock, and never to another project's member or another machine's session of
//   the same id; with no `--wait`, so it records, then wakes a stopped thread or delivers to a live one, and never
//   stops a turn. The text is the message's one argument (`--` before the positionals, so a text that opens with `-`
//   is not taken for a flag), at most `SEND_TEXT_MAX_BYTES`. The command is run as the listing's is (./service.ts):
//   located, never from the PATH, with no shell, the parent session's variables removed and SMINOS_HOME set, bounded at
//   `sendMs`. Below `PEERS_SEND_FLOOR` nothing runs. One send per session at a time; nothing is ever run again.
// - What it came to is M0's table (`classifySend`), by token, never by a whole sentence, and by the status sminos says,
//   never the recipient's name it prints before it: an `id:` last line on an exit 0 with `sent to …`, or a status of
//   the endpoint's, that says the daemon delivers it, or that it is owed behind an earlier message, is pending; with
//   sminos's held status (`held:lane`, or its other `recorded and held`) it is held, sminos's reason kept; exit 4 with
//   no `id:` line and sminos's refusal before it records (`no send:`, or a seat or session it finds retired, vacant or
//   gone) is refused, in those words; exit 2 is refused as a usage error, logged as a defect of MAWS's own call;
//   anything else, a run past its bound included, is unknown. Sent is never an outcome of the command.
// - The receipt (`seen`): the message is in the conversation once a row of the session's transcript carries its id as
//   a delivered message (`deliveredMessageIds`, M0's four shapes), read from where the transcript ended when the send
//   ran, each check going on from where the last stopped (past a row longer than one read, which holds none), in the
//   file that cursor is of (its device and inode); for an id this daemon did not send (it started since), or a
//   transcript replaced or cut short since, the transcript's last `SEEN_WINDOW_BYTES`. The daemon's log gets an exit
//   code and byte counts, never what was typed or what sminos said.
import type { ShellSource } from '@shared/host/shell-env';
import { open, stat } from 'node:fs/promises';
import type { SessionId } from '@shared/graph/ids';
import { deliveredMessageIds } from '@shared/engine/sminos-delivery';
import { PEER_TEXT_MAX_BYTES } from '@shared/ipc/schema/peers';
import { storeTranscript } from '../../engine-host/fs/continuation';
import { resolveStorePaths } from '../../engine-host/fs/paths';
import { locateCommand, type LocateDeps } from '../sheet/locate';
import { boardEnvironment, runBoard, type BoardRun } from '../task-board/cli';
import { pluginVersion } from './service';
import { PEERS_TIMING } from './timing';
import { atLeast, PEERS_SEND_FLOOR } from './version';

export type SendOutcome = { outcome: 'pending' | 'held' | 'refused' | 'unknown'; words: string; id: string | null };
type FileIdentity = { dev: number; ino: number };

export interface PeersSender {
  /** One guarded `sminos send` to the thread `session` is, as the person at this Mac. */
  send(session: string, text: string): Promise<SendOutcome>;
  /** Whether the message `id` is in `session`'s conversation now. */
  seen(session: string, id: string): Promise<boolean>;
}

export interface PeersSenderDeps {
  home: Promise<string>;
  shell: ShellSource; // the login shell's environment, read at each run
  env: Record<string, string | undefined>;
  configHome: Promise<string>;
  locate?: Pick<LocateDeps, 'underTest' | 'systemRoot'>;
  timing?: { sendMs?: number };
  log?: (line: string) => void;
}

/** The longest message the wake sends, in UTF-8 bytes (M4's Decisions). */
export const SEND_TEXT_MAX_BYTES = PEER_TEXT_MAX_BYTES;
const SEEN_WINDOW_BYTES = 4 * 1024 * 1024; // where no send of this daemon's marks the transcript's end
const SEEN_READ_BYTES = 16 * 1024 * 1024; // one check reads at most this much; the next goes on from there
const MARKS_KEPT = 200;

const WORDS = {
  tooOld: `Waking it needs sminos ${PEERS_SEND_FLOOR} or newer; nothing was sent.`,
  noVersion: 'MAWS could not read the installed sminos’s version; nothing was sent.',
  notInstalled: 'No sminos is installed and enabled for this user; nothing was sent.',
  noHome: 'MAWS could not find the sminos home or the login shell’s environment; nothing was sent.',
  notStarted: 'The sminos command could not be started; nothing was sent.',
  tooLong: 'The message is longer than sminos takes (64 KiB); nothing was sent.',
  busy: 'A message to it is already on its way through sminos; this one was not sent.',
  usage: 'sminos refused MAWS’s call as a usage error; nothing was sent.',
  timeout: 'sminos did not answer in time; the message may already be recorded.',
  unread: 'sminos answered in a way MAWS does not read; the message may already be recorded.',
  threw: 'MAWS could not run sminos; the message may already be recorded.',
} as const;

const ID_LINE = /^id: ([0-9a-f]{8})$/;
// The line sminos says what became of the message in: `recorded <ref> for <name>`, then `: ` or `; ` and its status, or
// `sent to <name>`, its status after it in brackets. The name is a seat's alias or, for a seatless thread, its harness's
// name as it is, spaces and a `: ` or `; ` of its own included; so the status is found at each `: ` or `; ` in turn, a
// held one first (it opens the status), and the name before it is never read for one.
const RECORDED = /^recorded \S+ for (.+)$/;
const SENT = /^sent to \S/;
const statusesOf = (after: string): string[] => [...after.matchAll(/[:;] /g)].map((split) => after.slice(split.index + 2));
// `owed behind an earlier message`: recorded behind an earlier event its writer still owes the session (`deliver_sent`)
const PENDING = /the endpoint decides its delivery|the daemon delivers it|^owed behind an earlier message\b/;
// sminos's held lines open the status (`held_line`, `LANE_LINE`): its token and the machine it waits on, then its reason
const HELD = /^recorded and held(?: \(held:[^)]*\))?(?: on [^:]+)?: (.+)$/;
// sminos's refusals before it records anything, exit 4 with no `id:` line: its guard's (`no send:`), and a seat it finds
// retired, vacant or gone under the seat's lock (a retire after the listing was read), or the session named so; a thread
// that has ended (`ended_refusal`); and a session that is no thread and does not run
const REFUSED = /^sminos: ((?:no send: |(?:seat )?\S+ is (?:retired|vacant|gone)\b).+|.+; nothing was recorded for it\b.*|.+ is not live \(.+\) — a session sminos did not spawn\b.*)$/;

const WORDS_MAX = 1_000; // the wire's bound on what crosses to main
const clip = (outcome: SendOutcome): SendOutcome => (outcome.words.length <= WORDS_MAX ? outcome : { ...outcome, words: `${outcome.words.slice(0, WORDS_MAX - 1)}…` });
const lines = (text: string) => text.split('\n').map((line) => line.trimEnd()).filter((line) => line !== '');

/** What one run of the guarded send came to, by M0's table. */
export function classifySend(run: BoardRun): SendOutcome {
  return clip(outcomeOf(run));
}

function outcomeOf(run: BoardRun): SendOutcome {
  if (!run.started) return { outcome: 'refused', words: WORDS.notStarted, id: null }; // nothing ran, so nothing was recorded
  if (run.timedOut) return { outcome: 'unknown', words: WORDS.timeout, id: null };
  if (run.overflowed) return { outcome: 'unknown', words: WORDS.unread, id: null };
  const out = lines(run.stdout);
  const id = ID_LINE.exec(out.at(-1) ?? '')?.[1] ?? null;
  if (run.code === 0) {
    if (id === null) return { outcome: 'unknown', words: WORDS.unread, id: null };
    for (const line of out.slice(0, -1)) {
      if (SENT.test(line)) return { outcome: 'pending', words: line, id };
      const after = RECORDED.exec(line)?.[1];
      if (after === undefined) continue;
      const statuses = statusesOf(after);
      const held = statuses.map((status) => HELD.exec(status)).find((match) => match !== null);
      if (held !== undefined) return { outcome: 'held', words: held[1]!, id };
      if (statuses.some((status) => PENDING.test(status))) return { outcome: 'pending', words: line, id };
    }
    return { outcome: 'unknown', words: WORDS.unread, id: null };
  }
  if (run.code === 4 && id === null) {
    const refusal = lines(run.stderr).map((line) => REFUSED.exec(line)?.[1]).find((words) => words !== undefined);
    if (refusal !== undefined) return { outcome: 'refused', words: refusal, id: null };
  }
  if (run.code === 2) return { outcome: 'refused', words: WORDS.usage, id: null };
  return { outcome: 'unknown', words: WORDS.unread, id: null };
}

export function createPeersSender(deps: PeersSenderDeps): PeersSender {
  const sendMs = deps.timing?.sendMs ?? PEERS_TIMING.sendMs;
  const log = deps.log ?? (() => {});
  for (const input of [deps.home, deps.configHome]) input.catch(() => {}); // each awaited only when a send runs
  const sending = new Set<string>();
  // by message id, the newest `MARKS_KEPT`: where the session's transcript ended at the send, and which file it was
  const marks = new Map<string, { session: string; offset: number; file: FileIdentity | null }>();
  const transcripts = new Map<string, string>(); // a session's transcript, as last found

  async function transcriptOf(session: string): Promise<string | null> {
    const configHome = await deps.configHome.catch(() => null);
    if (configHome === null) return null;
    const path = await storeTranscript(resolveStorePaths({ CLAUDE_CONFIG_DIR: configHome }), session as SessionId, transcripts.get(session)).catch(() => null);
    if (path === null) transcripts.delete(session);
    else transcripts.set(session, path);
    return path;
  }

  async function run(session: string, text: string): Promise<SendOutcome> {
    const inputs = await Promise.all([deps.shell.read(), deps.configHome, deps.home]).catch(() => null);
    if (inputs === null) return { outcome: 'refused', words: WORDS.noHome, id: null };
    const [shell, configHome, home] = inputs;
    const env = boardEnvironment(shell);
    const found = await locateCommand({ env: deps.env, shell: env, configHome, ...deps.locate });
    if ('reason' in found || (await stat(found.path).catch(() => null)) === null) return { outcome: 'refused', words: WORDS.notInstalled, id: null };
    const version = await pluginVersion(found.path);
    if (version === null) return { outcome: 'refused', words: WORDS.noVersion, id: null };
    if (!atLeast(version, PEERS_SEND_FLOOR)) return { outcome: 'refused', words: WORDS.tooOld, id: null };
    // where the conversation ends before the message can enter it: its receipt is looked for after this
    const transcript = await transcriptOf(session);
    const at = transcript === null ? null : await stat(transcript).catch(() => null);
    const offset = at?.size ?? 0;
    const file = at === null ? null : { dev: at.dev, ino: at.ino };
    const ran = await runBoard({ path: found.path, env: { ...env, SMINOS_HOME: home } }, ['send', '--session', session, '--', session, text], '', sendMs);
    const outcome = classifySend(ran);
    if (ran.started && ran.code === 2) log(`peers: \`sminos send\` refused MAWS’s call as a usage error (exit 2, ${Buffer.byteLength(ran.stderr)} bytes on stderr): a defect of MAWS’s`);
    else if (outcome.outcome === 'unknown') log(`peers: \`sminos send\` ended unread: ${ran.started ? (ran.timedOut ? 'past its bound' : `exit ${ran.code ?? 'none'}, ${Buffer.byteLength(ran.stdout)} bytes out, ${Buffer.byteLength(ran.stderr)} on stderr`) : 'not started'}`);
    if (outcome.id !== null) {
      marks.set(outcome.id, { session, offset, file });
      if (marks.size > MARKS_KEPT) marks.delete(marks.keys().next().value!);
    }
    return outcome;
  }

  // Whether a row from `from` on carries the message, where the last whole line read ended, and which file it read.
  async function scan(path: string, id: string, from: { offset: number; file: FileIdentity | null } | null): Promise<{ seen: boolean; end: number; file: FileIdentity } | null> {
    const file = await open(path, 'r').catch(() => null);
    if (file === null) return null;
    try {
      const info = await file.stat();
      if (!info.isFile()) return null;
      // a mark of another file (another device and inode: the transcript replaced since), or past this one's end, is not
      // this file's: the end's window is read instead
      const identity = { dev: info.dev, ino: info.ino };
      const ours = from !== null && (from.file === null || (from.file.dev === identity.dev && from.file.ino === identity.ino)) ? from.offset : null;
      const start = ours !== null && ours <= info.size ? ours : Math.max(0, info.size - SEEN_WINDOW_BYTES);
      const back = start > 0 ? 1 : 0; // the byte before: whether `start` begins a line
      const length = Math.min(info.size - start, SEEN_READ_BYTES) + back;
      const bytes = Buffer.alloc(length);
      await file.read(bytes, 0, length, start - back);
      const lastBreak = bytes.lastIndexOf(0x0a);
      if (lastBreak < back) {
        // no whole line past `start`: none yet, or a row longer than one read, which holds no message (a delivered row
        // is the message and its frame); the next check goes on past what this one read of it, the rest of it dropped
        // there as the line `start` falls in
        return { seen: false, end: length - back === SEEN_READ_BYTES ? start + SEEN_READ_BYTES : start, file: identity };
      }
      const whole = bytes.subarray(0, lastBreak).toString('utf8').split('\n');
      if (back === 1) whole.shift(); // the line `start` falls in, or the empty one before it
      const needle = `id=${id}]`;
      const seen = whole.some((line) => {
        if (!line.includes(needle)) return false;
        try {
          return deliveredMessageIds(JSON.parse(line) as Record<string, unknown>).includes(id);
        } catch {
          return false;
        }
      });
      return { seen, end: start - back + lastBreak + 1, file: identity };
    } finally {
      await file.close();
    }
  }

  return {
    async send(session, text) {
      if (Buffer.byteLength(text) > SEND_TEXT_MAX_BYTES) return { outcome: 'refused', words: WORDS.tooLong, id: null };
      if (sending.has(session)) return { outcome: 'refused', words: WORDS.busy, id: null };
      sending.add(session);
      try {
        return await run(session, text);
      } catch (error) {
        log(`peers: \`sminos send\` could not be run (${error instanceof Error ? error.name : typeof error})`);
        return { outcome: 'unknown', words: WORDS.threw, id: null };
      } finally {
        sending.delete(session);
      }
    },

    async seen(session, id) {
      const path = await transcriptOf(session);
      if (path === null) return false;
      const mark = marks.get(id);
      const own = mark?.session === session ? mark : undefined;
      const read = await scan(path, id, own ?? null);
      if (read === null) return false;
      if (own !== undefined) {
        if (read.seen) marks.delete(id);
        else Object.assign(own, { offset: read.end, file: read.file });
      }
      return read.seen;
    },
  };
}
