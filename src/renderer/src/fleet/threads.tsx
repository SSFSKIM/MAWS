// A thread's row and its acts (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, G10; the
// composite's D3, D4 and D12; R19, R20, R35): one line closed (two on a phone), its alias and what it works on, with what
// waits in words at its end; opened in place to its summary, where it runs and its acts. An act on a thread goes to the
// thread's own machine and names the session the row drew; it is offered only where that Mac's channel door says set 3
// or above. An act's states are read in G10's order (`actStanding`) and drawn where the acts were.
import { useState } from 'react';
import { actLineOf, actSettled, actStanding } from '@shared/fleet/standing';
import { actLine, takesThreadActs } from '@shared/fleet/lines';
import type { FleetPart, FleetPress } from '@shared/fleet/parts';
import { behindOf, type FleetChannelView, type FleetSession } from '@shared/fleet/view';
import { useFleet, type SendAct } from './context';
import { actWords, ageOf, agoOf, FLEET } from './copy';
import type { CameFrom } from './host';
import { BUTTON, LeadLink, StateMark, TEXT_BUTTON, useReadings, WaitingWords } from './parts';

/** The channel door's set on a part's machine: its `channel` copy's, or a local part's own. */
export const channelSetOf = (part: FleetPart): number | null => (part.sort === 'store' ? (part.copy.channel.on && !part.copy.channel.readOnly ? part.copy.channel.set : null) : part.channelSet);

/** The newest press of the member's on a thread (by its line's thread) of `acts`, in this channel where it names one. */
export function pressesOn(presses: readonly FleetPress[], thread: FleetSession, channel: string | null): FleetPress[] {
  return presses.filter((press) => {
    if (press.kind !== 'channel' || press.machine !== thread.machine.ref) return false;
    const line = actLineOf(press);
    if (line === null || !('thread' in line) || line.thread !== thread.thread) return false;
    return line.act === 'retire' || line.act === 'create' || (channel !== null && 'channel' in line && line.channel === channel);
  });
}

export const newest = (presses: readonly FleetPress[]) => [...presses].sort((a, b) => (a.recorded === null ? 1 : b.recorded === null ? -1 : Date.parse(b.recorded) - Date.parse(a.recorded)))[0] ?? null;

/** What a press's act is, for its words. */
const actOf = (press: FleetPress) => actLineOf(press)?.act ?? 'act';

/** The line under a row an act's fate draws, with what it offers: Cancel while it waits unhanded, the same bytes again
 * for one of unknown arrival, and the act again (a new press) where its request aged out. */
export function ActFate({ press, mac, channel, alias, again }: { press: FleetPress; mac: string; channel: string | null; alias: string; again?: () => void }) {
  const { host } = useFleet();
  const { requestsOf } = useRequests();
  const standing = actStanding(press, requestsOf);
  const act = actOf(press);
  return (
    <p data-fleet-act={act} data-fleet-act-state={standing.is} className="m-0 flex flex-wrap items-baseline gap-x-3 text-fg">
      <span>{actWords(act, standing, { mac, channel, alias })}</span>
      {standing.is === 'waiting' && !standing.handed && (
        <button type="button" className={TEXT_BUTTON} onClick={() => host.cancel(press.machine, press.key)}>
          {FLEET.cancel}
        </button>
      )}
      {standing.is === 'unknown' && (
        <button type="button" className={TEXT_BUTTON} onClick={() => host.again(press.machine, press.key)}>
          {FLEET.sendAgain}
        </button>
      )}
      {standing.is === 'aged-out' && again !== undefined && (
        <button type="button" className={TEXT_BUTTON} onClick={again}>
          {FLEET.again(FLEET.actVerb[act] ?? act)}
        </button>
      )}
    </p>
  );
}

/** The merged requests of each channel, for a `pending` verdict's request: null for a channel the copy does not hold. */
export function useRequests(): { requestsOf: (channel: string) => FleetChannelView['requests'] | null } {
  const { channels } = useReadings().fleet;
  return { requestsOf: (id) => channels.find((c) => c.id === id)?.requests ?? null };
}

/** Sends one act on a thread, and keeps the words of one that was not sent. */
function useThreadAct(send: SendAct, thread: FleetSession) {
  const { host } = useFleet();
  const [said, setSaid] = useState<string | null>(null);
  const act = async (fields: Parameters<typeof actLine>[0]) => {
    const line = actLine(fields, host.newKey());
    if (line === null) return setSaid(FLEET.notSent('this thread cannot be named to its Mac'));
    setSaid(await send(thread.part, 'channel', line, null));
  };
  return { said, act };
}

type RowProps = {
  thread: FleetSession;
  /** The channel the row is drawn in; null under Unchanneled. */
  channel: FleetChannelView | null;
  from: CameFrom;
  open: boolean;
  onOpen(open: boolean): void;
};

export function ThreadRow({ thread, channel, from, open, onOpen }: RowProps) {
  const { data, presses, send } = useFleet();
  const { inbox } = useReadings();
  const { requestsOf } = useRequests();
  const waiting = data.waiting(thread.machine.ref, thread.session);
  const conversation = inbox.find((c) => c.machine.ref === thread.machine.ref && c.session === thread.session);
  const unread = conversation?.unread ?? 0;
  const behind = behindOf(thread.part, data.now) !== null;
  const mine = pressesOn(presses, thread, channel?.id ?? null);
  const last = newest(mine);
  const { said, act } = useThreadAct(send, thread);
  const [confirming, setConfirming] = useState(false);
  const mac = thread.machine.name;
  const isLead = channel?.lead?.thread !== undefined && channel.lead.thread !== null && channel.lead.thread === thread.thread;
  const stopped = thread.state === 'stopped';
  const stoppedFor = stopped && thread.stateAge !== null ? agoOf(new Date(Date.parse(thread.readAt) - thread.stateAge * 1000).toISOString(), data.now) : null;
  // An add that applied shows in the row itself: its words would say what the row already does
  const shownFate = last !== null && !(actStanding(last, requestsOf).is === 'applied' && actOf(last) === 'add') ? last : null;
  const set = channelSetOf(thread.part);
  const acts = takesThreadActs(set);
  const busy = shownFate !== null && !actSettled(actStanding(shownFate, requestsOf));
  const session = thread.session;
  const lineThread = thread.thread;
  const leads = {
    questions: waiting.sheet === null ? ({ to: 'questions', channel: channel?.id ?? null } as const) : ({ to: 'sheet', machine: thread.machine.ref, session: waiting.sheet } as const),
    tasks: waiting.task === null ? ({ to: 'tasks', channel: channel?.id ?? null } as const) : ({ to: 'task', machine: thread.machine.ref, task: waiting.task } as const),
    messages: { to: 'conversation', machine: thread.machine.ref, session } as const,
  };
  /** The act again where its request aged out: a new press, made as the row would make it now (its session, and only
   *  where its Mac's door takes an act on a thread), never a copy of the old line's session. */
  const againOf = (press: FleetPress) => {
    const line = actLineOf(press);
    if (line === null || !acts || lineThread === null) return;
    if (line.act === 'add' || line.act === 'remove') void act({ act: line.act, channel: line.channel, thread: lineThread, session });
    else if (line.act === 'create') void act({ act: 'create', name: line.name, thread: lineThread, session });
    else if (line.act === 'retire') void act({ act: 'retire', thread: lineThread, session });
  };
  const head = (
    <div className="flex min-w-0 items-baseline gap-2">
      <StateMark session={thread} behind={behind} />
      <span className={`min-w-0 truncate font-medium ${stopped ? 'text-fg-muted' : 'text-fg'}`}>{thread.alias}</span>
      {isLead && <span className="flex-none text-fg-faint">{FLEET.lead}</span>}
      <span className="ml-auto flex flex-none items-baseline gap-1.5 text-ui-sm">
        {stopped && <span className="text-fg-faint">{thread.released ? FLEET.released : FLEET.stopped(stoppedFor)}</span>}
        <WaitingWords questions={waiting.questions} messages={unread} tasks={waiting.tasks} blocking={waiting.blocking} leads={leads} from={from} />
      </span>
    </div>
  );
  return (
    <li data-fleet-thread={thread.alias} data-fleet-session={thread.session} data-fleet-machine={thread.machine.ref} className={`list-none rounded-lg ${open ? 'border border-border bg-bg-raised' : ''}`}>
      <div className="flex flex-col gap-0.5 px-3 py-2">
        <button type="button" aria-expanded={open} onClick={() => onOpen(!open)} className="flex min-w-0 flex-col gap-0.5 rounded-sm text-left outline-accent focus-visible:outline-2">
          {head}
          {thread.charge !== null && thread.charge !== '' && <span className={`min-w-0 pl-4 text-fg-muted ${open ? '' : 'truncate'}`}>{thread.charge}</span>}
        </button>
        {!open && shownFate !== null && (
          <div className="pl-4 text-ui-sm">
            <ActFate press={shownFate} mac={mac} channel={channel?.name ?? null} alias={thread.alias} />
          </div>
        )}
        {open && (
          <div data-fleet-opened="" className="flex flex-col gap-2 pt-2 pl-4">
            {thread.summary.length > 0 ? (
              <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                {thread.summary.map(([name, text]) => (
                  <div key={name} className="contents">
                    <dt className="text-fg-faint">{name}</dt>
                    <dd className="m-0 text-fg">{text}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="m-0 text-fg-muted">{FLEET.noSummary}</p>
            )}
            <p className="m-0 text-ui-sm text-fg-muted">
              {[
                thread.summaryAge === null ? null : FLEET.summaryFrom(agoOf(new Date(Date.parse(thread.readAt) - thread.summaryAge * 1000).toISOString(), data.now)),
                behind ? `on ${mac}, copy from ${ageOf(thread.part.sort === 'store' ? (thread.part.copy.session.heard ?? thread.readAt) : thread.readAt, data.now)} ago` : FLEET.on(mac),
                thread.project === null ? null : FLEET.project(thread.project),
              ]
                .filter((part) => part !== null)
                .join(' · ')}
            </p>
            {isLead && channel !== null && (
              <p className="m-0 text-ui-sm text-fg-muted">
                {FLEET.leadNote(channel.name)}
                <code className="rounded-sm bg-bg-hover px-1">{FLEET.leadCommand}</code>
              </p>
            )}
            {stopped && <p className="m-0 text-ui-sm text-fg-muted">{FLEET.wakes}</p>}
            {shownFate !== null && <ActFate press={shownFate} mac={mac} channel={channel?.name ?? null} alias={thread.alias} again={() => againOf(shownFate)} />}
            {said !== null && <p className="m-0 text-ui-sm text-danger" role="alert">{FLEET.notSent(said)}</p>}
            {confirming ? (
              <div className="flex flex-wrap items-center gap-2" data-fleet-retire-confirm="">
                <span className="text-fg">{FLEET.retireConfirm(thread.alias)}</span>
                <button
                  type="button"
                  className={BUTTON}
                  onClick={() => {
                    setConfirming(false);
                    if (lineThread !== null) void act({ act: 'retire', thread: lineThread, session });
                  }}
                >
                  {FLEET.confirm}
                </button>
                <button type="button" className={TEXT_BUTTON} onClick={() => setConfirming(false)}>
                  {FLEET.cancel}
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <LeadLink lead={leads.messages} from={from} className={BUTTON}>
                  {FLEET.messagesAct}
                </LeadLink>
                {thread.lane === 'B' || lineThread === null ? (
                  <span className="text-ui-sm text-fg-muted">{FLEET.runsIt}</span>
                ) : !acts ? (
                  <span className="text-ui-sm text-fg-muted">{FLEET.tooOld(mac)}</span>
                ) : (
                  <>
                    {channel !== null ? (
                      <button type="button" disabled={busy} className={TEXT_BUTTON} onClick={() => void act({ act: 'remove', channel: channel.id, thread: lineThread, session })}>
                        {FLEET.drop(channel.name)}
                      </button>
                    ) : (
                      <LeadLink lead={{ to: 'find', channel: null }} from={from} className={TEXT_BUTTON}>
                        {FLEET.addTo}
                      </LeadLink>
                    )}
                    {stopped && (
                      <button type="button" disabled={busy} className={TEXT_BUTTON} onClick={() => setConfirming(true)}>
                        {FLEET.retire}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
            {acts && thread.lane === 'A' && !stopped && <p className="m-0 text-ui-sm text-fg-muted">{FLEET.retireLater}</p>}
          </div>
        )}
      </div>
    </li>
  );

}
