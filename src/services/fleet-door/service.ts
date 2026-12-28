// A session into a channel or out of one, asked for in the app (docs/doperpowers/specs/2026-12-27-fleet-page-design.md,
// "Acts"): the one place that sends the app's own lines to sminos's channel door (../channels/service.ts), and the proof
// before each. `channels.act` runs a line and judges nothing, so what the hosted store's presses are proved by
// (src/endpoint/channel-standing.ts, src/endpoint/fleet/press.ts) is proved here in one step: the installed sminos's door
// takes the line in the form that binds it to its session (set 3), the listing read after the press by that same sminos
// has one thread of this Mac whose session is the one the person was shown, and MAWS runs no such session itself.
//
// A line has the press's own key, so one whose answer was lost is sent again as it was and applied once. What it came to
// is told as sminos said it; `refused` is said too where nothing was sent, and why. What that listing has as it is asked
// to be is not sent either: another window or sminos did it, so it is not this press's to take back.
import { isActLine, isActVerdict, THREAD_ACT_FLOOR, type ActVerdict } from '@shared/fleet/acts';
import { cutChannel } from '@shared/fleet/records';
import type { FleetActRun } from '@shared/fleet/source';
import type { CommandInput, CommandOutput } from '@shared/ipc/schema';
import type { ServiceHandler } from '@shared/spine/bus';
import type { ChannelOutcome } from '@shared/teams/model';
import type { ChannelsService } from '../channels/service';
import type { PeersListingService } from '../peers/service';

type Line = CommandInput<'fleet.press'>;

export const FLEET_DOOR_WORDS = {
  unread: 'sminos could not be asked, so nothing was changed.',
  old: 'This Mac’s sminos is too old to change channels from here.',
  maws: 'MAWS runs this session, and those are in no channels.',
  notThread: 'sminos has no such thread on this Mac now, so nothing was changed.',
  notSent: 'sminos could not be started, so nothing was changed.',
  refusedLine: 'sminos did not take the change.',
  lost: 'sminos did not answer. The change may have been made.',
  pending: 'sminos has passed it on, and it is not done yet.',
  forgotten: 'sminos no longer says what became of it.',
  notCarried: 'It was not carried out.',
} as const;
const W = FLEET_DOOR_WORDS;
// sminos's reasons for a request it settled as refused, where its word alone says little
const REASONS: Readonly<Record<string, string>> = {
  bound: 'The session went on in another one, so nothing was changed.',
  superseded: 'A later change took its place.',
  'read-only': 'Its Mac takes no changes.',
};

const refused = (words: string): ChannelOutcome => ({ is: 'refused', words });
const ENDED: ReadonlySet<unknown> = new Set(['retired', 'gone']);
const KEPT = 500;

export interface FleetDoorDeps {
  channels: Pick<ChannelsService, 'act' | 'doorSet' | 'show'>;
  peers: Pick<PeersListingService, 'fresh' | 'dirty'>;
  /** Whether MAWS runs the engine session itself, as its record says now. */
  runs(session: string): boolean;
}

export interface FleetDoor {
  press(input: Line): Promise<ChannelOutcome>;
  pressed(input: Pick<Line, 'line'>): Promise<ChannelOutcome>;
  channels(input: { ids: string[] }): Promise<CommandOutput<'fleet.channels'>>;
}

export function createFleetDoor({ channels, peers, runs }: FleetDoorDeps): FleetDoor {
  const requests = new Map<string, string>(); // a line's key to the request sminos passed on for it
  const changed = new Set<string>(); // each session and channel a line was sent for: the listing may show that line's own act, or be from before it
  const unanswered = new Set<string>(); // the keys whose lines may have been applied: one of them that cannot be sent again is not refused
  const keep = (set: Set<string>, value: string) => {
    set.add(value);
    if (set.size > KEPT) set.delete(set.values().next().value!);
  };

  function verdictOf(run: Extract<FleetActRun, { started: true }>, key: string): ActVerdict | null {
    try {
      const said: unknown = JSON.parse(run.stdout);
      return run.code === 0 && isActVerdict(said) && said.key === key ? said : null;
    } catch {
      return null;
    }
  }

  async function press({ session, line }: Line): Promise<ChannelOutcome> {
    const act = line.op === 'join' ? 'add' : 'remove';
    let lost = unanswered.has(line.key); // a run whose answer did not come: it may have been applied
    const unsent = (words: string): ChannelOutcome => (lost ? { is: 'unknown', words: W.lost } : refused(words));
    const set = await channels.doorSet();
    if (set.is === 'unknown') return unsent(W.unread);
    if (set.is === 'none' || set.set < THREAD_ACT_FLOOR || !set.acts.includes(act)) return unsent(W.old);
    const read = await peers.fresh();
    if (!read.ok || set.token !== `sminos ${read.sminos}`) return unsent(W.unread);
    const here = read.rows.filter((row) => row.local && !ENDED.has(row.state));
    const shown = here.filter((row) => row.session === session);
    const thread = shown.length === 1 ? shown[0]!.thread : null;
    if (typeof thread !== 'string' || here.filter((row) => row.thread === thread).length !== 1) return unsent(W.notThread);
    const sent = { v: 1, key: line.key, act, channel: line.channel, thread, session };
    if (!isActLine(sent)) return refused(W.refusedLine);
    const { channels: listed } = shown[0]!; // absent: in none, or not said
    const pair = `${session}\n${line.channel}`;
    if (!changed.has(pair) && Array.isArray(listed) && listed.includes(line.channel) === (line.op === 'join')) return { is: 'done', words: '', already: true };
    const text = JSON.stringify(sent);
    const stands = () => !runs(session);
    for (let tries = 0; tries < 2; tries += 1) {
      if (!stands()) return unsent(W.maws);
      const run = await channels.act(text, set.token, stands);
      if (!run.started) {
        if (!lost) return stands() ? refused(W.notSent) : refused(W.maws);
        continue;
      }
      keep(changed, pair);
      if (run.code === 2 || run.code === 3) return refused(W.refusedLine); // for no line, or a caller it does not take: nothing is applied
      const verdict = verdictOf(run, line.key);
      if (verdict === null) {
        lost = true;
        keep(unanswered, line.key);
        continue;
      }
      unanswered.delete(line.key);
      const words = verdict.words.slice(0, 1_000);
      if (verdict.verdict === 'refused') return refused(words);
      peers.dirty('asked'); // its row lists other channels now, or will once a request is carried
      if (verdict.verdict === 'applied') return { is: 'done', words };
      if (verdict.request !== undefined) {
        requests.set(line.key, verdict.request);
        if (requests.size > KEPT) requests.delete(requests.keys().next().value!);
      }
      return { is: 'passed', words };
    }
    return { is: 'unknown', words: W.lost };
  }

  async function pressed({ line }: Pick<Line, 'line'>): Promise<ChannelOutcome> {
    const id = requests.get(line.key);
    if (id === undefined) return { is: 'unknown', words: W.forgotten };
    const read = await channels.show(line.channel);
    if (!read.ok) return { is: 'passed', words: W.pending };
    const request = cutChannel(read.shown, new Set())?.requests.find((entry) => entry.id === id);
    switch (request?.state) {
      case undefined:
        return { is: 'unknown', words: W.forgotten };
      case 'pending':
        return { is: 'passed', words: W.pending };
      case 'applied':
        peers.dirty('asked');
        return { is: 'done', words: '' };
      case 'refused':
        return refused(request!.reason === null ? W.notCarried : (REASONS[request!.reason] ?? `sminos refused it (${request!.reason}).`));
      default:
        return refused(W.notCarried);
    }
  }

  return {
    press,
    pressed,
    async channels({ ids }) {
      const named: { id: string; name: string }[] = [];
      for (const id of ids) {
        const read = await channels.show(id); // one after another: each starts sminos
        const channel = read.ok ? cutChannel(read.shown, new Set()) : null;
        if (channel?.id === id) named.push({ id, name: channel.name });
      }
      return { channels: named };
    },
  };
}

type Register = <N extends 'fleet.press' | 'fleet.pressed' | 'fleet.channels'>(name: N, handler: ServiceHandler<N>) => void;
export function registerFleetDoor(door: FleetDoor, register: Register): void {
  register('fleet.press', (input) => door.press(input));
  register('fleet.pressed', (input) => door.pressed(input));
  register('fleet.channels', (input) => door.channels(input));
}
