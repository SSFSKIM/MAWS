// The fleet by channel (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, G2, G10; the
// composite's D2 to D4, R19, R20, R35): the channel list, each channel its name, its size and what waits in words that
// each lead somewhere; a channel's page, its threads opened in place and its machines one line at its foot, opened to a
// row per machine where one is pinned or unpinned; and Unchanneled, by project. A thread in two channels counts in each
// channel's words and once in a place's number (D12), so the words do not add up to the places'.
import { useState } from 'react';
import { actLineOf, actSettled, actStanding } from '@shared/fleet/standing';
import { actLine, takesPins } from '@shared/fleet/lines';
import type { FleetPart } from '@shared/fleet/parts';
import { sminosNameOf, type ChannelMachine, type FleetChannelView, type FleetSession } from '@shared/fleet/view';
import { useFleet } from './context';
import { ageOf, FLEET } from './copy';
import type { CameFrom, Lead } from './host';
import { LeadLink, TEXT_BUTTON, useReadings, WaitingWords } from './parts';
import { ActFate, channelSetOf, newest, ThreadRow, useRequests } from './threads';

/** What waits for a set of threads, each thread counted once. */
function useWaitingOf(threads: readonly FleetSession[]) {
  const { data } = useFleet();
  const { inbox } = useReadings();
  let questions = 0;
  let tasks = 0;
  let blocking = false;
  let messages = 0;
  for (const thread of threads) {
    const waits = data.waiting(thread.machine.ref, thread.session);
    questions += waits.questions;
    tasks += waits.tasks;
    if (waits.blocking) blocking = true;
    if ((inbox.find((c) => c.machine.ref === thread.machine.ref && c.session === thread.session)?.unread ?? 0) > 0) messages += 1;
  }
  return { questions, tasks, blocking, messages };
}

const channelLeads = (id: string) => ({ questions: { to: 'questions', channel: id } as Lead, tasks: { to: 'tasks', channel: id } as Lead, messages: { to: 'messages', channel: id } as Lead });

function ChannelEntry({ channel, current, compact }: { channel: FleetChannelView; current: boolean; compact: boolean }) {
  const waits = useWaitingOf(channel.threads);
  const from: CameFrom = { lead: { to: 'fleet' }, label: FLEET.channels };
  return (
    <li data-fleet-channel={channel.name} className={`list-none ${compact ? 'rounded-md' : 'border-b border-border'} ${current ? 'bg-bg-active' : ''}`}>
      <div className={`flex flex-col gap-1 ${compact ? 'px-2.5 py-1.5' : 'px-4 py-3'}`}>
        <LeadLink lead={{ to: 'channel', id: channel.id }} className={`flex items-baseline gap-2 rounded-sm outline-accent focus-visible:outline-2 ${compact ? '' : 'text-[17px] font-semibold'}`}>
          <span className="min-w-0 truncate">{channel.name}</span>
          <span className="flex-none text-ui-sm font-normal text-fg-faint">{FLEET.threads(channel.threads.length)}</span>
        </LeadLink>
        <WaitingWords {...waits} leads={channelLeads(channel.id)} from={from} />
      </div>
    </li>
  );
}

/** A store part's copy behind, said once at the foot of a list (look round 2): "mini · copy from 2h ago". */
export function BehindLines() {
  const { data } = useFleet();
  const behind = data.parts.flatMap((part) => {
    if (part.sort !== 'store' || part.copy.session.heard === null) return [];
    return data.now - Date.parse(part.copy.session.heard) > 10 * 60_000 ? [{ part, age: ageOf(part.copy.session.heard, data.now) }] : [];
  });
  return behind.map(({ part, age }) => (
    <p key={part.machine.ref} data-fleet-behind={part.machine.name} className="m-0 px-4 py-1 text-ui-sm text-fg-muted">
      {FLEET.behind(part.machine.name, `${age} ago`)}
    </p>
  ));
}

/** The channel list: the fleet's root on a phone, and the wide sidebar's lower part. */
export function ChannelList({ current, compact = false }: { current?: string | null; compact?: boolean }) {
  const { fleet } = useReadings();
  const { data } = useFleet();
  const unchanneled = fleet.unchanneled.reduce((n, group) => n + group.sessions.length, 0);
  const row = compact ? 'flex items-center gap-2 rounded-md px-2.5 py-1.5 text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2' : 'flex items-center gap-2 px-4 py-3 text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2';
  if (data.parts.length === 0) return <p className="m-0 px-4 py-6 text-fg-muted">{FLEET.noSessions}</p>;
  return (
    <nav aria-label={FLEET.channels} data-fleet-channels={compact ? 'compact' : 'full'} className="flex flex-col">
      {compact && <h2 className="m-0 px-2.5 pt-3 pb-1 text-[11px] font-medium tracking-wider text-fg-faint uppercase">{FLEET.channelsHeading}</h2>}
      <ul className="m-0 flex flex-col p-0">
        {fleet.channels.map((channel) => (
          <ChannelEntry key={channel.id} channel={channel} current={current === channel.id} compact={compact} />
        ))}
        {fleet.channels.length === 0 && !compact && <li className="list-none px-4 py-3 text-fg-muted">{FLEET.noChannels}</li>}
        <li className={`list-none ${compact ? '' : 'border-b border-border'}`}>
          <LeadLink lead={{ to: 'unchanneled' }} className={`${row} ${current === 'unchanneled' ? 'bg-bg-active' : ''}`}>
            <span className={compact ? '' : 'text-[17px] font-semibold'}>{FLEET.unchanneled}</span>
            <span className="text-ui-sm text-fg-faint">{FLEET.threads(unchanneled)}</span>
          </LeadLink>
        </li>
      </ul>
      <div className="flex flex-col py-1">
        <LeadLink lead={{ to: 'find', channel: null }} className={`${row} text-fg-muted`}>
          <span aria-hidden>+</span> {FLEET.newChannel}
        </LeadLink>
        <LeadLink lead={{ to: 'find', channel: null }} className={`${row} text-fg-muted`}>
          <span aria-hidden>⌕</span> {FLEET.find}
        </LeadLink>
      </div>
      {!compact && <BehindLines />}
    </nav>
  );
}

/** A channel's page: its threads, an add not yet settled as a muted row at the end, and its machines. */
export function ChannelPage({ id }: { id: string }) {
  const { fleet } = useReadings();
  const { presses } = useFleet();
  const { requestsOf } = useRequests();
  const [opened, setOpened] = useState<string | null>(null);
  const channel = fleet.channels.find((c) => c.id === id);
  if (channel === undefined) {
    // A channel whose only member is joining shows through its add's press, not yet in any record
    return <p data-testid="no-channel" className="m-0 px-4 py-6 text-fg-muted">{FLEET.noChannel}</p>;
  }
  const from: CameFrom = { lead: { to: 'channel', id }, label: channel.name };
  // the newest add of each session not yet a member, while it is still on its way or unsettled: an old add that
  // settled (applied, then dropped since; or cancelled, refused, aged out) draws no joining row
  const joining = fleet.sessions.flatMap((session) => {
    if (session.thread === null || channel.threads.some((t) => t.thread === session.thread)) return [];
    const adds = presses.filter((press) => {
      const line = press.machine === session.machine.ref && press.kind === 'channel' ? actLineOf(press) : null;
      return line !== null && line.act === 'add' && line.channel === id && line.thread === session.thread && line.session === session.session;
    });
    // an add still on its way, of unknown arrival among them, is drawn before any settled one
    const add = newest(adds.filter((press) => !actSettled(actStanding(press, requestsOf))));
    return add === null ? [] : [{ session, add }];
  });
  return (
    <section data-fleet-channel-page={channel.name} className="flex flex-col gap-1 py-3">
      <header className="flex items-baseline gap-2 border-b border-border px-4 pb-3">
        <h1 className="m-0 min-w-0 truncate text-[19px] font-semibold">{channel.name}</h1>
        <span className="flex-none text-fg-faint">{FLEET.threads(channel.threads.length)}</span>
        <LeadLink lead={{ to: 'find', channel: id }} from={from} className={`ml-auto ${TEXT_BUTTON}`}>
          <span aria-hidden className="mr-1">+</span>
          {FLEET.addThread}
        </LeadLink>
      </header>
      <ul className="m-0 flex flex-col gap-0.5 p-0 px-1">
        {channel.threads.map((thread) => {
          const key = `${thread.machine.ref}\n${thread.session}`;
          return <ThreadRow key={key} thread={thread} channel={channel} from={from} open={opened === key} onOpen={(open) => setOpened(open ? key : null)} />;
        })}
        {joining.map(({ session, add }) => (
          <li key={`joining ${add.key}`} data-fleet-joining={session.alias} className="list-none px-3 py-2 text-fg-muted">
            <span>{session.alias}</span>
            <div className="pl-4 text-ui-sm">
              <ActFate press={add} mac={session.machine.name} channel={channel.name} alias={session.alias} />
            </div>
          </li>
        ))}
      </ul>
      <Machines channel={channel} />
    </section>
  );
}

/** A VM's spend in its currency; a currency the platform cannot format (the record's text is free) shows beside the number. */
function money(spent: number | null, currency: string | null): string | null {
  if (spent === null) return null;
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency: currency ?? 'USD', maximumFractionDigits: 0 }).format(spent);
  } catch {
    return `${Math.round(spent)}${currency === null ? '' : ` ${currency}`}`;
  }
}

function machineWords(machine: ChannelMachine, now: number): string {
  const behind = machine.behind === null || machine.behind === '' ? '' : ` (copy from ${ageOf(machine.behind, now)} ago)`;
  const host = machine.host === null || machine.host.adopted ? '' : `, ${FLEET.vm(machine.host.created === null ? null : ageOf(new Date(machine.host.created * 1000).toISOString(), now), money(machine.host.spent, machine.host.currency))}`;
  return `${machine.name}${behind}${host}`;
}

/** Where a pin or an unpin of `name` goes: the pinned machine if it carries the channel's log, else a member's machine. */
function pinTarget(channel: FleetChannelView, name: string): FleetPart | null {
  const carrier = channel.carriers.find((part) => part.machine.name.toLowerCase() === name.toLowerCase() || sminosNameOf(part).toLowerCase() === name.toLowerCase());
  return carrier ?? channel.threads[0]?.part ?? null;
}

/** A channel's machines: one line at its foot, opened to a row per machine with Pin a machine and Unpin (R20). */
function Machines({ channel }: { channel: FleetChannelView }) {
  const { data, presses, send, host } = useFleet();
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const line = `${FLEET.onMachines} ${channel.machines.map((m) => machineWords(m, data.now)).join(', ')}`;
  const named = new Set(channel.machines.map((m) => m.name.toLowerCase()));
  const others = data.parts.filter((part) => !named.has(sminosNameOf(part).toLowerCase()) && !named.has(part.machine.name.toLowerCase()));
  // a member's Mac is listed by its name in the roster; sminos names it as its sessions' records do
  const sminosNameFor = (name: string) => {
    const part = data.parts.find((p) => p.machine.name.toLowerCase() === name.toLowerCase() || sminosNameOf(p).toLowerCase() === name.toLowerCase());
    return part === undefined ? name : sminosNameOf(part);
  };
  const pinPresses = presses.filter((press) => {
    const act = actLineOf(press);
    return press.kind === 'channel' && act !== null && (act.act === 'pin' || act.act === 'unpin') && act.channel === channel.id;
  });
  const pin = async (act: 'pin' | 'unpin', name: string, target: FleetPart | null) => {
    if (target === null) return;
    if (!takesPins(channelSetOf(target))) return setSaid(FLEET.tooOld(target.machine.name));
    const made = actLine({ act, channel: channel.id, machine: name }, host.newKey());
    if (made === null) return setSaid(FLEET.notSent('this machine cannot be named to sminos'));
    setSaid(await send(target, 'channel', made, null));
  };
  return (
    <div data-fleet-machines="" className="px-4 pt-3 text-ui-sm text-fg-muted">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="rounded-sm text-left outline-accent hover:text-fg focus-visible:outline-2">
        {line}
      </button>
      {open && (
        <ul className="m-0 mt-2 flex flex-col gap-1 p-0">
          {channel.machines.map((machine) => (
            <li key={machine.name} data-fleet-machine-row={machine.name} className="flex list-none flex-wrap items-baseline gap-2 text-fg">
              <span>{machineWords(machine, data.now)}</span>
              {machine.pinned && <span className="text-fg-faint">{FLEET.pinned}</span>}
              {machine.pinned ? (
                <button type="button" className={TEXT_BUTTON} onClick={() => void pin('unpin', machine.name, pinTarget(channel, machine.name))}>
                  {FLEET.unpin}
                </button>
              ) : (
                // a member's Mac, or a host listed unpinned: pinned, it stays listed once its last thread leaves
                <button type="button" className={TEXT_BUTTON} onClick={() => void pin('pin', sminosNameFor(machine.name), pinTarget(channel, sminosNameFor(machine.name)))}>
                  {FLEET.pin}
                </button>
              )}
            </li>
          ))}
          {others.length > 0 && <li className="list-none pt-1 text-fg-faint">{FLEET.pinMachine}</li>}
          {others.map((part) => (
            <li key={part.machine.ref} data-fleet-machine-row={part.machine.name} className="flex list-none items-baseline gap-2 text-fg">
              <span>{part.machine.name}</span>
              <button type="button" className={TEXT_BUTTON} onClick={() => void pin('pin', sminosNameOf(part), pinTarget(channel, sminosNameOf(part)))}>
                {FLEET.pin}
              </button>
            </li>
          ))}
          {pinPresses.map((press) => (
            <li key={press.key} className="list-none">
              <ActFate press={press} mac={data.parts.find((p) => p.machine.ref === press.machine)?.machine.name ?? press.machine} channel={channel.name} alias={channel.name} />
            </li>
          ))}
          {said !== null && <li role="alert" className="list-none text-danger">{FLEET.notSent(said)}</li>}
        </ul>
      )}
    </div>
  );
}

/** The sessions in no channel, by project; a lane B session among them, listed and not offered (D2). */
export function UnchanneledPage() {
  const { fleet } = useReadings();
  const [opened, setOpened] = useState<string | null>(null);
  const from: CameFrom = { lead: { to: 'unchanneled' }, label: FLEET.unchanneled };
  return (
    <section data-fleet-unchanneled="" className="flex flex-col gap-1 py-3">
      <header className="flex items-baseline gap-2 border-b border-border px-4 pb-3">
        <h1 className="m-0 text-[19px] font-semibold">{FLEET.unchanneled}</h1>
      </header>
      {fleet.unchanneled.map((group) => (
        <div key={group.project ?? ''} className="flex flex-col">
          <h2 className="m-0 px-4 pt-3 pb-1 text-ui-sm font-medium text-fg-muted">{group.project ?? FLEET.noProject}</h2>
          <ul className="m-0 flex flex-col gap-0.5 p-0 px-1">
            {group.sessions.map((thread) => {
              const key = `${thread.machine.ref}\n${thread.session}`;
              return <ThreadRow key={key} thread={thread} channel={null} from={from} open={opened === key} onOpen={(open) => setOpened(open ? key : null)} />;
            })}
          </ul>
        </div>
      ))}
      {fleet.privates.map(({ machine, count }) => (
        <p key={machine.ref} className="m-0 px-4 pt-3 text-ui-sm text-fg-muted">
          {FLEET.privateSessions(count, machine.name)}
        </p>
      ))}
    </section>
  );
}
