// The router's path to an RL2 machine (P5 O7 M1, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "The router's
// path", Interfaces §F): `MachineLink.dispatch` for a remote link. A command whose grade is plainly `list` or `view` goes
// as an RL2 `call` and its output is read with the link surface's codec; every other command needs an action, whose
// context and digest come from what the person saw (M2 builds those for lane B), so it is refused here without a round
// trip. `ClientRef` is not sent: the channel's member and device are the caller (RL §5.5).
//
// P5 O7 M4 ("The checkout rule and its boundary"): the session a path-class command is made from (`MainContext.session`,
// from the preload envelope) goes as the call's `session`, which the endpoint's `checkout` rule bounds a `git.*` read by.
// The link sends it only to a peer that listed `rl2.call-session`; without it such a read is the endpoint's `no-target`
// (a current endpoint) or `not-offered` (an older one, which offers no checkout row).
//
// P5 O7 M5a ("The link gives each call its command's budget"): a command the link's budget table names (the services'
// `COMMAND_BUDGETS_MS`, injected) is waited for its budget and a round trip (`RTT_MARGIN_MS`), every other for the link's
// default, so a cold machine's `artifacts.export` (a render host's start, then the export) is answered rather than given
// up on at 10 s while the machine finishes it. The endpoint times no call, so this side's deadline is the one that matters.
//
// A refusal keeps the IPC error codes as they are, since an added code is breaking (O1): `offline` and `unavailable` are
// `host_unavailable`, `timeout` is `timeout`, an `IPC_ERROR_CODES` member passes through, and anything else is `internal`
// with the machine's word in `issues.refusal`.
import type { SendClass } from '../../../../apps/org-protocol/src/index.ts';
import { ipcError, IPC_ERROR_CODES, type IpcErrorCode } from '@shared/ipc/errors';
import type { AppSessionId } from '@shared/graph/ids';
import { gradeOf } from '@shared/ipc/grades';
import { REGISTRY } from '@shared/ipc/registry';
import type { CommandInput, CommandName, CommandOutput, CommandResult } from '@shared/ipc/schema';
import { codecOf } from '@shared/ipc/validate';
import { budgetedMs, type CommandBudgets } from '../budgets';
import { LINK_REGISTRY, onLink } from '../link-surface';
import type { CallOptions, CallResult } from './link';

const codec = codecOf(LINK_REGISTRY);
const mainCodec = codecOf(REGISTRY);
const isIpcCode = (code: string): code is IpcErrorCode => (IPC_ERROR_CODES as readonly string[]).includes(code);

/** A refusal of `name` by machine `machine` as the router's IPC error (§F). */
export function refusalError(name: string, machine: string, error: { code: string; message?: string }): CommandResult<CommandName> {
  const { code } = error;
  if (code === 'offline') return { ok: false, error: ipcError('host_unavailable', `${name}: machine ${machine} is not reachable`) };
  // The endpoint did answer (e.g. a service timed out). A reader mustn't mistake this for a dropped
  // channel and wait for a reconnect that will never come.
  if (code === 'unavailable') return { ok: false, error: ipcError('host_unavailable', `${name}: machine ${machine} is unavailable`, { answered: true }) };
  if (code === 'timeout') return { ok: false, error: ipcError('timeout', error.message ?? `${name}: machine ${machine} did not answer in time`) };
  if (isIpcCode(code)) return { ok: false, error: ipcError(code, error.message ?? `${name}: ${code} on machine ${machine}`) };
  return { ok: false, error: ipcError('internal', `${name}: refused ${code} by machine ${machine}`, { refusal: code }) };
}

/**
 * JSON has no undefined: the endpoint answers a command that returned nothing as `output: null` (calls.ts), so a null
 * where the command's output takes no null but takes undefined is that nothing.
 */
function voidAsUndefined(name: CommandName, output: unknown): unknown {
  if (output !== null) return output;
  const schema = LINK_REGISTRY.commands[name]!.output;
  return !schema.safeParse(null).success && schema.safeParse(undefined).success ? undefined : output;
}

type Caller = { readonly name: string; readonly budgets?: CommandBudgets; call(name: string, input: unknown, options?: CallOptions): Promise<CallResult> };

/** RW4: `link` for the reads of one view: at a channel, one resent there included, those on screen (`first`) go before the rest; `as`, their class (RW7) where that alone doesn't say it. */
export const inTurn = (link: Caller, first: () => boolean, as?: SendClass): Caller => ({
  name: link.name,
  ...(link.budgets !== undefined && { budgets: link.budgets }),
  call: (name, input, options) => link.call(name, input, { ...options, first, ...(as !== undefined && { as }) }),
});

/** A result, and whether the link sent the input for a peer lacking a capability (`lacking`, fix wave 2). */
export type LinkResult = CommandResult<CommandName> & { fellBack?: true };

export async function dispatchOverLink(link: Caller, name: CommandName, input: unknown, session?: AppSessionId, lacking?: CallOptions['lacking']): Promise<LinkResult> {
  if (!onLink(name)) return { ok: false, error: ipcError('host_unavailable', `${name}: machine ${link.name} cannot answer it: ${name} does not cross a machine link`) };
  const grade = gradeOf(name);
  if (grade !== 'list' && grade !== 'view') return { ok: false, error: ipcError('internal', `${name}: refused act-required by machine ${link.name}`, { refusal: 'act-required' }) };
  // A remote session's checkout is lane B's: lane A's roots are sminos's, which no `checkout` row reads.
  // The palette issues the current query again on a new generation. Replaying old keystrokes would compete with it.
  const search = name === 'session.search' || (name === 'library.list' && (input as CommandInput<'library.list'>)?.filter?.query !== undefined);
  return callOverLink(link, name, input, { ...(search && { oneChannel: true }), ...(session !== undefined && { session: { lane: 'B' as const, id: session } }), ...(lacking !== undefined && { lacking }) });
}

/**
 * P5 O7 M5c ("O4's surfaces: the grade"): `name` as a call whatever its grade, its output read as `dispatchOverLink` reads
 * one. Only the adapter's `MACHINE_CALLS` come here directly (a page's lease reads, graded by effect on the artifact, which
 * the endpoint offers as calls); every other command takes `dispatchOverLink`, which keeps the grade check.
 */
export function callOverLink(link: Caller, name: CommandName, input: unknown, options: Omit<CallOptions, 'timeoutMs'> = {}): Promise<LinkResult> {
  return askOverLink(link, name, input, options)();
}

/** The same, asked now and its output read (checked against the command's schema, which takes a while for a large one) once the answer is wanted. */
export function askOverLink(link: Caller, name: CommandName, input: unknown, options: Omit<CallOptions, 'timeoutMs'> = {}): () => Promise<LinkResult> {
  if (!onLink(name)) return async () => ({ ok: false, error: ipcError('host_unavailable', `${name}: machine ${link.name} cannot answer it: ${name} does not cross a machine link`) });
  const timeoutMs = budgetedMs(link.budgets, name);
  const withBudget: CallOptions = { ...options, ...(timeoutMs !== undefined && { timeoutMs }) };
  const answer = Object.keys(withBudget).length === 0 ? link.call(name, input) : link.call(name, input, withBudget);
  return async () => readAnswer(link, name, await answer);
}

function readAnswer(link: Caller, name: CommandName, result: CallResult): LinkResult {
  const fellBack = result.fellBack === true ? { fellBack: true as const } : {};
  if (!result.ok) return { ...refusalError(name, link.name, result.error), ...fellBack };
  const output = codec.readCommandOutput(name, voidAsUndefined(name, result.output));
  if (!output.ok) return { ok: false, error: ipcError('internal', output.error.message, output.error.issues), ...fellBack };
  return { ok: true, value: output.value, ...fellBack } as LinkResult;
}

/**
 * P5 O7 M5c round 3: the main-only commands main itself asks of another machine's endpoint, never a window (the router
 * refuses a window every main-only name, and none of these is on the link surface): a remote dashboard's snapshot holds
 * (src/main/dashboard/holds.ts), each on the channel current when it is asked (`oneChannel`), since the endpoint keeps a
 * hold per channel and releases them all at its end.
 */
export type MainOverLink = 'artifacts.holdAssets' | 'artifacts.releaseAssets';

/** One of MainOverLink as a call on the current channel, its output read with the registry's own schema. */
export async function callMainOverLink<N extends MainOverLink>(link: Caller, name: N, input: CommandInput<N>): Promise<CommandResult<N>> {
  const result = await link.call(name, input, { oneChannel: true });
  if (!result.ok) return refusalError(name, link.name, result.error) as CommandResult<N>;
  const output = mainCodec.readCommandOutput(name, result.output);
  if (!output.ok) return { ok: false, error: ipcError('internal', output.error.message, output.error.issues) };
  return { ok: true, value: output.value as CommandOutput<N> };
}
