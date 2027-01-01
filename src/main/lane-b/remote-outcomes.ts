// Remote lane B's outcomes and capabilities (P5 O7 M2, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "Outcomes
// as results", "The capability list"; Interfaces §F, §J, §K).
//
// An act's `ActOutcome` (which never rejects) as the command's own result: `done` its output, checked with the link
// surface's codec as `dispatchOverLink` checks a call's; `failed` the error as the command's; `refused` by §F, but A4's
// `offline` ("Not sent: <machine> doesn't answer", which the composer shows with Send again) and the channel's image bound;
// `not-sent` (the machine tombstoned it: nothing ran) and `unknown` (it may have run; its answer is lost) in words, with
// `issues.unknown` naming why. An act the channel carried and whose outcome hasn't come by the pending bound answers
// `pendingResult`: the act goes on querying. RW6: a send's or a Stop's names the act (`issues.pending`), and the window
// waits for its end by that name (`remote.outcome`); neither says that the machine or the session took it.
//
// The capability list (RL7's per-session half): the link as this device sees it, and every control of the session's
// lane B port with the remote overlay. A reason (the machine refused this device, the link closed, the session isn't
// placed) closes every control; otherwise only what a session on another machine can't take yet is closed. A link that is
// down or reconnecting closes nothing: an act waits under the link's hold (A4), and a session with a record and no status
// (released, or opening) is resumed by the act that needs it. RW4: a session whose machine stopped vouching for it while
// the link is up closes every control, and one not known to be current closes those that answer a request.
import { isRefusalReason } from '../../../apps/org-protocol/src/index.ts';
import { NOT_KEPT_REFUSAL } from '@shared/files/outside';
import { STALE_STOP } from '@shared/ipc/schema/session'; // RW1
import { ipcError, IPC_ERROR_CODES, type IpcErrorCode } from '@shared/ipc/errors';
import { ACT_WORDS, failureWords, refusalWords, unsureWords } from '@shared/ipc/remote-unavailable';
import type { CommandName, CommandResult } from '@shared/ipc/schema';
import { CONTROL_KEYS, MACHINE_RIGHTS, REMOTE_TOO_LARGE_WORDS, type ControlKey, type RemoteCapability, type RemoteLinkState, type RemoteView } from '@shared/ipc/schema/remote';
import { READ_REFUSED } from '@shared/org/reader';
import { codecOf } from '@shared/ipc/validate';
import { isWakingWhy } from '@shared/sessions/waking';
import { LINK_REGISTRY } from '../machines/link-surface';
import { refusalError } from '../machines/remote/dispatch';
import type { ActOutcome, RemoteLink } from '../machines/remote/link';
import { silentWords } from '@shared/machine/condition';
import { answersClosed, cantOpenWords, endedWords, isStopped, keptWords } from '@shared/machine/view-words';
import type { RemoteSessionState } from './remote-session';

const codec = codecOf(LINK_REGISTRY);
const isIpcCode = (code: string): code is IpcErrorCode => (IPC_ERROR_CODES as readonly string[]).includes(code);
const record = (value: unknown): Record<string, unknown> | null => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
const failure = (code: IpcErrorCode, message: string, issues?: unknown): CommandResult<CommandName> => ({ ok: false, error: ipcError(code, message, issues) });

/** RW9 F3: a file's save goes whole, in one frame of the channel. */
const SAVES: ReadonlySet<CommandName> = new Set<CommandName>(['files.write', 'files.writeOutside', 'folder.write']);
/** The channel's image bound, as the composer words it (MESSAGE_MAX_BYTES less headroom, base64): one sentence, shared. */
export const TOO_LARGE_WORDS = REMOTE_TOO_LARGE_WORDS;

/**
 * What a session on another machine can't take yet, by control: closed with these words whatever the link says. P5 O7
 * M4 opened `media` (a file goes up to the machine as an upload, the composer's remote-uploads.ts) and `rewind` and
 * `rewind-files` (the files panel follows the machine's checkout, so a rewind's effect on the files shows). The remote
 * drill-in (2026-11-06) opened `subagent-rows`: a running subagent's rows come in the session's stream and its slice is
 * `session.events` with its `agentId`; an ended one's transcript is `fs.agentEvents`; each crosses the link.
 */
export const REMOTE_GAPS: Readonly<Partial<Record<ControlKey, string>>> = {
  'take-over': 'not offered for a session on another machine',
  reopen: 'not offered for a session on another machine',
};

/** What didn't happen where nothing of an act went, of those that have no words of their own (ACT_WORDS). */
const DONE: Readonly<Partial<Record<CommandName, string>>> = {
  'delivery.send': 'sent', 'session.spawn': 'started', 'session.acquire': 'started', 'pty.spawn': 'started', 'pty.spawnIn': 'started',
  'session.setModel': 'changed', 'session.setEffort': 'changed', 'session.setThinking': 'changed', 'session.setPermissionMode': 'changed', 'session.mcpToggle': 'changed',
  'session.queue.edit': 'changed', 'session.queue.hold': 'changed', 'session.queue.promote': 'changed', 'session.queue.setPaused': 'changed', 'session.queue.remove': 'removed', 'session.stopTask': 'stopped', 'session.rewind': 'rewound', 'session.rewindFiles': 'rewound',
  'scm.commit': 'committed', 'scm.push': 'pushed', 'scm.discard': 'discarded', 'scm.stage': 'staged', 'scm.unstage': 'unstaged', 'scm.pr.create': 'created',
  'artifacts.update': 'changed', 'artifacts.delete': 'deleted', 'artifacts.create': 'created', 'artifacts.duplicate': 'duplicated', 'artifacts.saveVersion': 'saved', 'artifacts.restore': 'restored',
};

/**
 * The UX wave (U9, UC-7.5; Interfaces §3): a refusal of `name` by machine `machine` (or by the link, or by this device
 * before a send), in the router's IPC codes as `refusalError` maps them. A command with words (ACT_WORDS) says UC-7.5's
 * sentence, the code in `issues.refusal`, so a control shows `error.message` as it is; any other keeps today's sentence.
 */
export function refusalResult(name: CommandName, machine: string, code: string): CommandResult<CommandName> {
  const not = `Not ${DONE[name] ?? 'sent'}`;
  const away = DONE[name] === undefined ? undefined : { refusal: code };
  const today = code === 'offline' ? failure('host_unavailable', `${not}: ${silentWords(machine)}`, away) : code === 'not-sent' ? failure('host_unavailable', `${not}: ${machine} never received it`, away) : refusalError(name, machine, { code });
  if (name === 'session.answer') {
    if (code === 'not-offered') return failure('internal', `Not answered: update MAWS on ${machine} to verify this request`, { refusal: code });
    // Keep the reason for the adapter: a refusal after acknowledgement can be an older engine host.
    if (code === 'unavailable') return failure('host_unavailable', `Not answered: the session on ${machine} is unavailable`, { refusal: code });
    if (code === 'offline' || code === 'not-sent') return failure('host_unavailable', `Not answered: ${code === 'offline' ? silentWords(machine) : `${machine} never got it`}`, { refusal: code });
    // Every refusal keeps its code: it is the card's proof that an answer it showed unconfirmed was never applied.
    if (!today.ok) return failure(today.error.code, today.error.message, { refusal: code });
  }
  if (today.ok || ACT_WORDS[name] === undefined) return today;
  return failure(today.error.code, refusalWords(name, machine, code), { refusal: code });
}

/** What is said where the machine answers again, and what was pressed before it was away doesn't go by itself. */
export const AWAY_MEANWHILE = (machine: string): string => `${machine} was away meanwhile`;
export const awayMeanwhile = (name: CommandName, machine: string): CommandResult<CommandName> => failure('host_unavailable', `Not ${ACT_WORDS[name]?.done ?? DONE[name] ?? 'sent'}: ${AWAY_MEANWHILE(machine)}`, { refusal: 'offline' });

/** An act's outcome as the command's result (§F, A4, the image bound, a lost answer). */
export function outcomeAsResult(name: CommandName, machine: string, outcome: ActOutcome): CommandResult<CommandName> {
  switch (outcome.state) {
    case 'done': {
      const output = codec.readCommandOutput(name, outcome.result);
      if (!output.ok) return { ok: false, error: output.error };
      return { ok: true, value: output.value } as CommandResult<CommandName>;
    }
    case 'failed': {
      const error = record(outcome.error);
      const code = typeof error?.code === 'string' ? error.code : 'failed';
      const said = typeof error?.message === 'string' ? error.message : `${name}: failed on machine ${machine}`;
      // U9 (M2): a failure of an act with words that names one of RL4's refusals (a fork above the machine's ceiling,
      // refused where the services allocate it) keeps it, and reads as that refusal does, the mode it names included
      const issues = record(error?.issues) ?? {};
      // RW6: the machine's engine host gave no answer in time, so it may have run: not a failure
      if (name === 'session.bash' && issues.unknown !== undefined) return failure('internal', unsureWords(name, machine, 'gone'), issues);
      // A ledgered timeout on the host's bounded memory read means the deadline passed before the append.
      if (name === 'session.memoryAppend' && code === 'timeout') return failure('internal', failureWords(name, said));
      if (code === 'timeout' && (name === 'session.bash' || name === 'session.send' || name === 'session.send.waking' || name === 'session.steer' || name === 'session.interrupt')) return failure('timeout', unsureWords(name, machine, 'gone'), { unknown: 'timeout' });
      const refusal = issues.refusal;
      // UX wave U6f (decision 4): the services' ledger kept no answer for this operation, so the adapter asks afresh;
      // the word survives the projection, whatever words the act has
      if (refusal === NOT_KEPT_REFUSAL) return failure('internal', said, { refusal: NOT_KEPT_REFUSAL });
      // RW1: a bound Stop the engine host refused before its write; the adapter words it (its words are the host's)
      if (refusal === STALE_STOP) return failure('internal', said, { refusal: STALE_STOP });
      if (name === 'session.acquire' && (isWakingWhy(refusal) || refusal === 'host-older')) return failure('internal', said, { refusal }); // RW10 G2: worded by what was pressed (./remote.ts)
      if (ACT_WORDS[name] !== undefined && isRefusalReason(refusal)) {
        const mode = typeof issues.mode === 'string' ? { mode: issues.mode } : undefined;
        return failure(isIpcCode(code) ? code : 'internal', refusalWords(name, machine, refusal, mode), { refusal });
      }
      // U9: the machine ran it and it failed: "Not <done>: <the machine's own sentence>"
      // RW9 F3: a save's is the files service's own, which the editor introduces and compares (`FILES_MOVED`)
      const message = ACT_WORDS[name] === undefined || name === 'files.write' || name === 'folder.write' ? said : failureWords(name, said);
      return isIpcCode(code) ? failure(code, message) : failure('internal', message, { refusal: code });
    }
    case 'refused':
      if (outcome.reason === 'too-large') return failure('invalid_input', SAVES.has(name) ? `it is too large to be saved on ${machine} from here` : TOO_LARGE_WORDS);
      return refusalResult(name, machine, outcome.reason);
    case 'not-sent':
      return refusalResult(name, machine, 'not-sent');
    case 'unknown':
      if (name === 'session.answer') return unconfirmedAnswer(machine);
      // P5 O7 M5c: a channel-bound act (a page's lease) whose channel ended with a copy out: it may have run
      if (outcome.reason === 'channel-lost') return failure('host_unavailable', `${name}: the connection to ${machine} ended before it answered; it is unknown whether it ran`, { unknown: outcome.reason });
      return failure('timeout', unsureWords(name, machine, 'gone'), { unknown: outcome.reason });
  }
}

/**
 * RW1/RW6: the refusal of a bound Stop the engine host would not write, after this device's check passed (./remote.ts), as
 * its caller hears it and as a later run reads it from the machine's ledger (src/main/intents/ways.ts).
 * Its refusal does not say the turn ended: the host also refuses when it cannot tell (output unread or lost, a session
 * not ready, a transport reconnecting, a status naming no turn), so it is worded as unconfirmed, its own words never
 * shown. One refused at its claim (`context`) touched nothing; one refused at a later step of its stop (`stale-stop`)
 * may have held waiting steers back into the app queue first, which stay there, so the person is pointed at the queue.
 */
export function unconfirmedStop(machine: string, refusal: 'context' | typeof STALE_STOP): CommandResult<CommandName> & { ok: false } {
  const unconfirmed = `${machine} couldn’t confirm the turn you stopped was still running`;
  return { ok: false, error: ipcError('internal', failureWords('session.interrupt', refusal === 'context' ? unconfirmed : `${unconfirmed}; check the session’s queue for messages held back`), { refusal: STALE_STOP }) };
}

// Unknown does not mean a failed write. A new approval would have a different operation id.
function unconfirmedAnswer(machine: string): CommandResult<CommandName> {
  return failure('timeout', `It’s unclear whether ${machine} received your answer. Check the session before acting again.`, { refusal: 'answer-unconfirmed' });
}

/** The renderer's answer at the pending bound, for an act the channel carried whose outcome hasn't come; `act`: what its end is asked by. */
export function pendingResult(name: CommandName, machine: string, act?: string): CommandResult<CommandName> {
  return failure('timeout', unsureWords(name, machine, 'asking'), act === undefined ? undefined : { pending: act });
}

/** RW6: the end of an act this main process never answered pending, or let go: nothing here says what became of it. */
export const lostOutcome = (): CommandResult<CommandName> => failure('timeout', 'MAWS can’t say what became of this', { unknown: 'lost' });

/** The link as a remote session's state carries it (§K). */
export function remoteLinkView(link: Pick<RemoteLink, 'state' | 'carrier' | 'refusal' | 'caps'>): RemoteLinkState {
  const caps = link.caps();
  const grades = caps?.machine.grades ?? [];
  return {
    state: link.state(),
    carrier: link.carrier(),
    refusal: link.refusal(),
    member: caps?.member ?? null,
    rights: MACHINE_RIGHTS.filter((right) => grades.includes(right)),
  };
}

/** Why no control of the session acts from this device, or null when they do. */
export function sessionReason(state: Pick<RemoteSessionState, 'record' | 'stream' | 'ended' | 'readRefused'>, link: RemoteLinkState, machine: string, view: RemoteView | null = null): string | null {
  if (link.refusal === 'removed') return `This Mac is no longer allowed on ${machine}`;
  if (link.refusal !== null) return `${machine} refused this device (${link.refusal})`;
  if (state.ended === 'closed') return `the link to ${machine} closed`;
  // The session's own right withdrawn (a share or grant taken back) while the device stays allowed on the machine.
  // One it never let this person open says no more than that.
  if (state.ended === 'removed' || state.ended === 'grade') return view?.reason === 'access' ? cantOpenWords(machine) : `${machine} no longer lets you open this session`;
  // board #525: the read refused at the member's grade, in the words the renderer knows (it names whom to ask)
  if (state.record === null && state.readRefused === true) return READ_REFUSED;
  if (state.record === null) return state.stream === 'ended' ? `${machine} can’t place this session` : `Opening on ${machine}…`;
  // RW4: the link is up and the machine stopped vouching for the session: a control may not promise what can't be seen
  if (link.state === 'up' && view !== null && view.verifies && isStopped(view)) return endedWords(view, machine);
  return null;
}

/** RW4: the controls that settle a request the view shows waiting. */
const ANSWERS: ReadonlySet<ControlKey> = new Set(['answer', 'decide', 'decide.scope', 'decide.interrupt', 'decide.addDirectory', 'elicitation.answer']);

/** Every control of the session's port with the remote overlay (§K's `controls`). */
export function controlsOverlay(state: Pick<RemoteSessionState, 'record' | 'stream' | 'ended' | 'readRefused'>, link: RemoteLinkState, machine: string, view: RemoteView | null = null): Record<ControlKey, RemoteCapability> {
  const reason = sessionReason(state, link, machine, view);
  const answers = view === null ? null : answersClosed(view, machine);
  const controls = {} as Record<ControlKey, RemoteCapability>;
  for (const key of CONTROL_KEYS) {
    const kept = view === null ? null : keptWords(view, machine, link.state === 'up', key === 'send'); // RW5
    const closed = reason ?? REMOTE_GAPS[key] ?? kept ?? (ANSWERS.has(key) ? answers : null);
    controls[key] = closed === null ? { available: true } : { available: false, reason: closed };
  }
  return controls;
}
