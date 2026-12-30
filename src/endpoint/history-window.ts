// X9: the index says where the words are, not who may read them. Each refusal is the same
// successful, empty answer. No per-id asynchronous work (not even a status call) before admission.
import { createHash } from 'node:crypto';
import { packMessage, type CallMessage } from 'org-protocol';
import { HistoryAnswerSchema, type HistoryOf } from '@shared/graph/history-place';
import { ENGINE_PLACES_CAPABILITY, ENGINE_RESULTS_CAPABILITY } from '@shared/host/socket-protocol';
import { HistoryWindowInputSchema, ResultReadSchema, ResultAnswerSchema } from '@shared/ipc/schema/history';
import type { SessionRanks } from './authorize';
import { writeBytes } from './bytes';
import type { CallsContext } from './calls';
import type { RemoteChannel } from './channels';
import type { Granted } from './gate';
import type { EndpointServices } from './services';
import type { SessionTarget } from './sources';
import { askSheetSession, type Placement } from './targets';

type Admission = { target: SessionTarget; stamp: string };

function admit(ctx: CallsContext, channel: RemoteChannel, decision: Granted, of: HistoryOf, ranks: SessionRanks): Admission | null {
  const { records, sheetBindings: bindings } = ctx;
  if (!decision.stands?.() || !ranks.current() || !ctx.stillAdmitted?.(channel) ||
      !ctx.engineHostOffers(ENGINE_PLACES_CAPABILITY) || !ctx.standings?.linked() || records.settling?.()) return null;
  const ready = bindings.ready();
  const asked = 'conversation' in of ? of.conversation : ready && bindings.conversationOf?.(of.appSessionId);
  if (!asked) return null;
  const binding = ready ? bindings.of(asked) : null;
  if ('appSessionId' in of && (binding?.appSessionId !== of.appSessionId || binding.engineSessionId !== asked)) return null;
  const read = (target: SessionTarget) => records.peek ? records.peek(target) : records.record(target);
  // A terminal's own record wins even over an index record which now describes another conversation.
  const session = binding?.continuedFrom?.includes(asked) && !read({ lane: 'A', session: asked }) ? binding.engineSessionId : asked;
  if (!session) return null;
  const terminal = read({ lane: 'A', session });
  let target: SessionTarget;
  if (terminal) target = { lane: 'A', session };
  else {
    if (!binding || binding.engineSessionId !== session) return null;
    const joined = records.appSessionId?.(session);
    if (joined && joined !== binding.appSessionId) return null;
    target = { lane: 'B', session, appSessionId: binding.appSessionId };
  }
  const record = terminal ?? read(target);
  // No MAWS row by itself, and no historical spawner, proves that a session is there.
  if (!record || record.session !== session || record.lane !== target.lane || !ranks.holds({ target }, 'view')) return null;
  return { target, stamp: JSON.stringify([target, record, binding]) };
}

/** Check and dispatch in one step, then check and hand to the channel in one step (also after asynchronous packing). */
export async function sendHistoryWindow(
  ctx: CallsContext, channel: RemoteChannel, m: CallMessage, decision: Granted,
  dispatch: EndpointServices['dispatch'], heard: ReadonlyMap<string, Placement[]>,
): Promise<void> {
  const refuse = () => { if (!channel.closed) channel.send({ t: 'result', id: m.id, ok: true, output: { is: 'unavailable' } }); };
  let off: (() => void) | undefined;
  try {
    const ask = m.name === 'history.result' ? ResultReadSchema.parse(m.input) : HistoryWindowInputSchema.parse(m.input);
    // X10: a continuation belongs to the reader that took the prefix, not to a connection or the current tab.
    const state = ctx.standings?.org();
    const enrollment = 'item' in ask && state ? await ctx.standings!.enrollments.word(state.org, channel.member, state.machine) : null;
    // A machine at rest has let its index go, which names the app sessions: taken up for every ask alike, whatever it names
    if (!ctx.sheetBindings.ready()) await askSheetSession(undefined, dispatch).catch(() => null);
    const first = await ctx.ranks(channel.member);
    const admission = admit(ctx, channel, decision, ask.of, first);
    if (!admission) return refuse();
    const { target } = admission;
    const conversation = target.session;
    if ('item' in ask && (!enrollment || !ctx.engineHostOffers(ENGINE_RESULTS_CAPABILITY) || ask.of.conversation !== conversation)) return refuse();
    let moved = false;
    off = ctx.records.onChange(changed => {
      if (changed.session === conversation || ('conversation' in ask.of && changed.session === ask.of.conversation)) moved = true;
    });
    const bound = (version: string) => {
      const key = createHash('sha256').update(JSON.stringify([enrollment, channel.member, channel.device, target, ask.agent, 'item' in ask && [ask.branch, ask.item], version])).digest('base64url');
      return `${key}.${version}`;
    };
    const raw = 'item' in ask ? ask.version?.slice(44) : undefined;
    if (raw !== undefined && ('item' in ask && (!raw || bound(raw) !== ask.version))) return refuse();
    if (!('item' in ask) && !ctx.engineHostOffers(ENGINE_RESULTS_CAPABILITY)) delete ask.results;
    const read = 'item' in ask
      ? await dispatch('engine-host', 'history.result', { ...ask, version: raw })
      : await dispatch('engine-host', 'history.window', { ...ask, of: { conversation, exact: true } });
    if (!read.ok) return refuse();
    let answer = 'item' in ask ? ResultAnswerSchema.parse(read.value) : HistoryAnswerSchema.parse(read.value);
    // The cursor of a reading expires on release or host restart. Resolve this exact occurrence on
    // the current branch, never an index position. Its original reader, request and byte version still
    // bind the continuation, and the host still requires membership in the active branch.
    if ('item' in ask && ask.branch && answer.is === 'stale' && (raw || ask.item.is !== 'event' || ask.item.digest)) {
      if (moved || admit(ctx, channel, decision, ask.of, first)?.stamp !== admission.stamp) return refuse();
      const renewed = await dispatch('engine-host', 'history.result', { ...ask, branch: undefined, version: raw });
      if (!renewed.ok) return refuse();
      answer = ResultAnswerSchema.parse(renewed.value);
    }
    if ('item' in ask && answer.is === 'part') {
      if (raw !== undefined && raw !== answer.version) answer = { is: 'changed' };
      else answer.version = bound(answer.version);
    }
    if (answer.is === 'window') {
      if (answer.conversation !== conversation || answer.session.is !== 'there' ||
          answer.events.some(e => e.sessionId !== conversation || e.agentId !== (ask.agent ?? null))) return refuse();
      if (target.lane === 'A') answer.session.appSessionId = null;
      else if (answer.session.appSessionId !== null && answer.session.appSessionId !== target.appSessionId) return refuse();
    }
    if ('appSessionId' in ask.of && answer.is === 'gone' && answer.why !== 'cleaned') answer = { is: 'gone', why: 'not-here' };
    const output = writeBytes(channel, answer);
    const bytes = Buffer.byteLength(JSON.stringify(output));
    if ('item' in ask ? bytes > 4 * 1024 ** 2 - 65536 : bytes > ask.maxBytes) return refuse();
    const result = { t: 'result' as const, id: m.id, ok: true as const, output };
    const prepared = bytes > 65536 && channel.capabilities.includes('rl2.light-opening') ? await packMessage(result) : result;
    const final = await ctx.ranks(channel.member);
    const now = admit(ctx, channel, decision, ask.of, final);
    if ('item' in ask && !ctx.engineHostOffers(ENGINE_RESULTS_CAPABILITY)) return refuse();
    if (!first.current() || moved || now?.stamp !== admission.stamp) return refuse();
    if (target.lane === 'B' && heard.get(target.appSessionId)?.some(p => p?.target.session !== conversation)) return refuse();
    channel.send(prepared, { flow: `call:${m.id}`, as: 'bulk' });
  } catch {
    refuse();
  } finally {
    off?.();
  }
}
