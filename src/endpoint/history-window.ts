// X9: the index says where the words are, not who may read them. Each refusal is the same
// successful, empty answer. No per-id asynchronous work (not even a status call) before admission.
import { setTimeout as wait } from 'node:timers/promises';
import { packMessage, type CallMessage } from 'org-protocol';
import { HistoryAnswerSchema, HistoryFindAnswerSchema, type HistoryOf } from '@shared/graph/history-place';
import { ENGINE_PLACES_CAPABILITY, ENGINE_PLACES_ENDED_CAPABILITY, ENGINE_PLACES_FIND_CAPABILITY } from '@shared/host/socket-protocol';
import { HistoryWindowInputSchema, HistoryFindInputSchema } from '@shared/ipc/schema/history';
import type { SessionRanks } from './authorize';
import { writeBytes } from './bytes';
import type { CallsContext } from './calls';
import type { RemoteChannel } from './channels';
import type { Granted } from './gate';
import type { EndpointServices } from './services';
import type { SessionTarget } from './sources';
import { askSheetSession, type Placement } from './targets';

import { mayReadEnded } from './whose-session';
import type { OwnershipRead } from './rl10/ownership';

// A missing target is a candidate, not an admission: the session may have ended.
type Admission = { target: SessionTarget | null; session: string; stamp: string };

function admit(ctx: CallsContext, channel: RemoteChannel, decision: Granted, of: HistoryOf, ranks: SessionRanks, capability: string): Admission | null {
  const { records, sheetBindings: bindings } = ctx;
  if (!decision.stands?.() || !ranks.current() || !ctx.stillAdmitted?.(channel) ||
      !ctx.engineHostOffers(capability) || !ctx.standings?.linked() || records.settling?.()) return null;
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
  if (!terminal && ranks.recorded?.(session) === false && asked === session) {
    if (!ctx.engineHostOffers(ENGINE_PLACES_ENDED_CAPABILITY)) return null;
    return { target: null, session, stamp: JSON.stringify([session, binding]) };
  }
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
  return { target, session, stamp: JSON.stringify([target, record, binding]) };
}

// A row in MAWS's index says nothing about a live process. A reservation
// whose engine id isn't known yet could be resuming this very conversation.
async function ended(ctx: CallsContext, session: string, dispatch: EndpointServices['dispatch'], afterPacking = false): Promise<OwnershipRead | null> {
  const held = await ctx.ownership?.(session, afterPacking);
  if (!held?.current()) return null;
  const rows = await dispatch('engine-host', 'engine.sessions', undefined);
  if (!rows.ok || !Array.isArray(rows.value)) return null;
  for (const row of rows.value) {
    if (row?.process === 'exited') continue;
    if (typeof row?.engineSessionId !== 'string' || !row.engineSessionId || row.engineSessionId === session) return null;
  }
  return held;
}

/** Check and dispatch in one step, then check and hand to the channel in one step (also after asynchronous packing). */
export async function sendHistory(
  ctx: CallsContext, channel: RemoteChannel, m: CallMessage, decision: Granted,
  dispatch: EndpointServices['dispatch'], heard: ReadonlyMap<string, Placement[]>, finds: Set<string>,
): Promise<void> {
  // No faster "private" or "no such conversation" than "can't tell". Success
  // has no floor. One ordinary ownership read, including its timeout, fits here.
  const floor = performance.now() + 250;
  const refuse = async () => {
    if (!channel.closed && performance.now() < floor) await wait(floor - performance.now());
    if (!channel.closed) channel.send({ t: 'result', id: m.id, ok: true, output: { is: 'unavailable' } });
  };
  let unwatch: (() => void) | undefined;
  let off: (() => void) | undefined;
  let active: string | undefined;
  try {
    const find = m.name === 'history.find';
    const capability = find ? ENGINE_PLACES_FIND_CAPABILITY : ENGINE_PLACES_CAPABILITY;
    const ask = (find ? HistoryFindInputSchema : HistoryWindowInputSchema).parse(m.input);
    // A machine at rest has let its index go, which names the app sessions: taken up for every ask alike, whatever it names
    if (!ctx.sheetBindings.ready()) await askSheetSession(undefined, dispatch).catch(() => null);
    const first = await ctx.ranks(channel.member, true);
    const admission = admit(ctx, channel, decision, ask.of, first, capability);
    if (!admission) return refuse();
    const { target, session: conversation } = admission;
    const current = (ranks: SessionRanks) => admit(ctx, channel, decision, ask.of, ranks, capability)?.stamp === admission.stamp;
    const owns = (held: OwnershipRead | null, ranks: SessionRanks) => held?.current() &&
      mayReadEnded(held.statement, channel.member, name => ranks.theirsAlone?.(name) === true);
    if (find) {
      const key = JSON.stringify([channel.device, conversation]);
      if (finds.has(key)) return refuse();
      finds.add(key);
      active = key;
    }
    let moved = false;
    off = ctx.records.onChange(changed => {
      if (changed.session === conversation || ('conversation' in ask.of && changed.session === ask.of.conversation)) moved = true;
    });
    let original: OwnershipRead | null = null;
    if (!target) {
      if (!ctx.watchEngine) return refuse();
      unwatch = ctx.watchEngine(conversation, () => { moved = true; });
      original = await ended(ctx, conversation, dispatch);
      if (!owns(original, first) || moved || !current(first)) return refuse();
    }
    // A device never chooses the heading, even when it asked for one explicitly.
    const input = { ...ask, of: { conversation, exact: true as const } }; // authorized, so never the one it went on in; the peer's own `of` stays here
    if ('ended' in input) delete input.ended;
    if (!target && 'maxBytes' in input) input.ended = true;
    const read = await dispatch('engine-host', find ? 'history.find' : 'history.window', input);
    if (!read.ok) return refuse();
    let answer = (find ? HistoryFindAnswerSchema : HistoryAnswerSchema).parse(read.value);
    if (answer.is === 'searched' && (answer.conversation !== conversation || (answer.match && answer.match.conversation !== conversation))) return refuse();
    if (answer.is === 'window') {
      if (answer.conversation !== conversation ||
          answer.events.some(e => e.sessionId !== conversation || e.agentId !== (ask.agent ?? null))) return refuse();
      if (answer.session.is === 'ended') {
        if (target) return refuse();
      } else {
        if (!target) return refuse();
        if (target.lane === 'A') answer.session.appSessionId = null;
        else if (answer.session.appSessionId !== null && answer.session.appSessionId !== target.appSessionId) return refuse();
      }
    }
    if (answer.is === 'unavailable' || (!target && answer.is === 'unread')) return refuse();
    if ('appSessionId' in ask.of && answer.is === 'gone' && answer.why !== 'cleaned') answer = { is: 'gone', why: 'not-here' };
    const output = writeBytes(channel, answer);
    const bytes = Buffer.byteLength(JSON.stringify(output));
    if ('maxBytes' in ask && bytes > ask.maxBytes) return refuse();
    const result = { t: 'result' as const, id: m.id, ok: true as const, output };
    const prepared = bytes > 65536 && channel.capabilities.includes('rl2.light-opening') ? await packMessage(result) : result;
    if (moved || !first.current() || (original && !original.current())) return refuse();
    const [final, last] = await Promise.all([ctx.ranks(channel.member, true), target ? null : ended(ctx, conversation, dispatch, true)]);
    if (!first.current() || moved || !current(final)) return refuse();
    if (!target && (!original?.current() || !owns(last, final) || JSON.stringify(last?.statement) !== JSON.stringify(original.statement))) return refuse();
    if (target?.lane === 'B' && heard.get(target.appSessionId)?.some(p => p?.target.session !== conversation)) return refuse();
    channel.send(prepared, { flow: `call:${m.id}`, as: 'bulk' });
  } catch {
    return refuse();
  } finally {
    if (active) finds.delete(active);
    unwatch?.();
    off?.();
  }
}
