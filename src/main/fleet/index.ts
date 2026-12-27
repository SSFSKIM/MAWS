// The Fleet page in main (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Contracts" and "Acts"): one snapshot of
// the teams, channels and words the person may see (./projection.ts), a line at sminos's channel door, and "Where the
// work stands" (./write.ts).
//
// - The snapshot comes from the one listing Peers reads, on its signals and its bound (../peers/index.ts, `shared`): it is
//   held while a window is shown, asked for when that begins and when the listing itself has moved, and never for a turn's
//   end. What else moves (a record, a share, the reader) projects the kept rows again, so nothing more is run for it, and
//   what a reader may no longer see is gone from the next answer and from one under way: an answer is projected in the
//   step that gives it.
// - The last good listing is kept through a failed read (`known` stays true); before any, `known` is false. The revision
//   rises, and `fleet.changed` is told, only where the snapshot differs: an age alone makes no difference (`steadied`).
// - A channel's name is asked for once, when a session the person may see is first in it; one that could not be read is
//   asked for again a minute later.
import type { AppSessionId } from '@shared/graph/ids';
import type { ClientRef } from '@shared/ipc/client';
import type { CommandInput, CommandOutput, CommandResult } from '@shared/ipc/schema';
import { bareOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { SminosRow } from '@shared/peers/model';
import type { SpineView } from '@shared/spine/view';
import type { ChannelOutcome, FleetRead, FleetSession } from '@shared/teams/model';
import type { SharedListing } from '../peers';
import type { AskDeps, EngineFound } from '../pulls/account-engine';
import { projectFleet, steadied } from './projection';
import { WorkWriter } from './write';

type MachineCommand = 'fleet.press' | 'fleet.pressed' | 'fleet.channels' | 'fleet.keep' | 'session.recentTurns';
type WindowCommand = 'fleet.read' | 'fleet.watch' | 'fleet.channel' | 'fleet.fate' | 'fleet.write';
type Context = { client: ClientRef; target: MachineRef };

export interface FleetDeps extends AskDeps {
  local: MachineRef;
  shared: SharedListing;
  view: Pick<SpineView, 'records' | 'on'>;
  /** main's own route to this machine's `mawsd`. */
  invoke<N extends MachineCommand>(name: N, input: CommandInput<N>): Promise<CommandResult<N>>;
  engine(): Promise<EngineFound>;
  emit(payload: { revision: number; reader: boolean }): void;
  register<N extends WindowCommand>(name: N, handler: (input: CommandInput<N>, context: Context) => CommandOutput<N> | Promise<CommandOutput<N>>): void;
  log(line: string): void;
}

const SETTLE_MS = 100; // a burst of records is one projection
const NAMED_AT_ONCE = 3; // what the command's time allows (src/services/command-budgets.ts)
const NAME_AGAIN_MS = 60_000;

export const FLEET_WORDS = {
  anotherMac: 'It runs on another Mac, so its channels are not changed from here.',
  maws: 'MAWS runs this session, and those are in no channels.',
  moved: 'This session went on in another one since it was shown, so nothing was changed.',
  lost: 'No answer came. The change may have been made.',
  pending: 'sminos has passed it on, and it is not done yet.',
  writeElsewhere: 'Its conversation is on another Mac.',
} as const;

export function startFleet(deps: FleetDeps): { stop(): void } {
  const { shared, view, local } = deps;
  const offs: (() => void)[] = [];
  const watching = new Map<string, () => void>();
  let stopped = false;

  // ---- the snapshot ----

  let rows: readonly SminosRow[] | null = null; // the last good listing's
  const names = new Map<string, string>();
  let now: Omit<FleetRead, 'revision'> = { known: false, sessions: [], channels: [] };
  let signature = JSON.stringify(now);
  let revision = 0;
  const watched = () => !stopped && watching.size > 0;

  let shrunk = false; // what the reader may see could have shrunk since a change was last told
  async function project(): Promise<void> {
    const resolve = await shared.refOf();
    if (rows === null) return;
    // nothing awaits from here: what is told is what may be seen in this step
    const records = new Map(view.records().map((record) => [record.appId as string, record]));
    const recordOf = (target: AppSessionId) => {
      const record = target.startsWith(`${local}/`) ? records.get(bareOf(target)) : undefined;
      return record === undefined ? null : { engineSessionId: record.engineSessionId, self: record.holder.kind === 'self' };
    };
    const sessions = steadied(projectFleet({ joins: shared.joins(resolve), recordOf }, rows), new Map(now.sessions.map((session) => [session.session, session])));
    const listed = new Set(sessions.flatMap((session: FleetSession) => session.channels));
    const channels = [...names].filter(([id]) => listed.has(id)).map(([id, name]) => ({ id, name }));
    channels.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1));
    const next = { known: true, sessions, channels };
    void name();
    const said = JSON.stringify(next);
    if (said === signature) return;
    now = next;
    signature = said;
    revision += 1;
    const reader = shrunk;
    shrunk = false;
    if (!stopped) deps.emit({ revision, reader });
  }

  let settling: ReturnType<typeof setTimeout> | null = null;
  const projectSoon = () => {
    if (settling !== null || !watched()) return;
    settling = setTimeout(() => {
      settling = null;
      void project();
    }, SETTLE_MS);
  };

  let loading: Promise<void> | null = null;
  let again = false;
  function load(): Promise<void> {
    if (loading !== null) {
      again = true;
      return loading;
    }
    loading = (async () => {
      do {
        again = false;
        const read = await shared.listing();
        if (read?.ok === true) rows = read.rows;
      } while (again && watched());
      await project();
    })().finally(() => (loading = null));
    return loading;
  }

  // the names of the channels the sessions here are in that no answer has named yet
  let naming = false;
  let unnamed: ReturnType<typeof setTimeout> | null = null; // some could not be read, and are left until it is over
  async function name(): Promise<void> {
    if (naming || unnamed !== null) return;
    naming = true;
    const wanted = () => (watched() ? [...new Set(now.sessions.flatMap((session) => session.channels))].filter((id) => !names.has(id) && !tried.has(id)).slice(0, NAMED_AT_ONCE) : []);
    const tried = new Set<string>();
    await null; // the projection that asks is told first
    for (let ids = wanted(); ids.length > 0; ids = wanted()) {
      for (const id of ids) tried.add(id);
      const read = await deps.invoke('fleet.channels', { ids });
      for (const channel of read.ok ? read.value.channels : []) names.set(channel.id, channel.name);
      if (read.ok && read.value.channels.length > 0) await project();
    }
    naming = false;
    if (stopped || [...tried].every((id) => names.has(id))) return;
    unnamed = setTimeout(() => {
      unnamed = null;
      void name();
    }, NAME_AGAIN_MS);
  }

  offs.push(
    shared.onRaised(({ rows: moved, reader }) => {
      if (!watched()) return;
      shrunk ||= reader;
      if (reader) void project(); // at once: what may no longer be seen goes
      if (moved) void load();
      else if (!reader) projectSoon();
    }),
  );
  // Whether MAWS runs a session decides whether its channels can be changed, and no join reads it
  const held = new Map(view.records().map((record) => [record.appId as string, record.holder.kind === 'self']));
  offs.push(
    view.on('record', (id, record) => {
      const self = record?.holder.kind === 'self';
      if (held.get(id) === self) return;
      if (record === null) held.delete(id);
      else held.set(id, self);
      projectSoon();
    }),
  );

  deps.register('fleet.watch', ({ on }, { client }) => {
    if (!on) {
      watching.get(client.id)?.();
      return;
    }
    if (watching.has(client.id)) return;
    const end = () => {
      if (watching.get(client.id) !== end) return;
      watching.delete(client.id);
      unfollow();
      shared.watch(client, false);
    };
    let unfollow = () => {};
    const first = watching.size === 0;
    watching.set(client.id, end);
    shared.watch(client, true);
    unfollow = client.onGone(end);
    if (first && watched()) void load();
  });
  deps.register('fleet.read', async () => {
    if (!watched()) return { revision, known: false, sessions: [], channels: [] };
    if (rows === null && loading !== null) await loading;
    await project();
    return { revision, ...now };
  });

  // ---- a channel joined or left ----

  type Line = CommandInput<'fleet.channel'>;
  const refused = (words: string): ChannelOutcome => ({ is: 'refused', words });

  /** Why no line is sent for the session; null where it is the one the person was shown, and this Mac's own thread's as far as main can tell. */
  function refusal(target: MachineRef, { appSessionId, session }: Line): string | null {
    if (target !== local) return FLEET_WORDS.anotherMac;
    const record = view.records().find((entry) => entry.appId === appSessionId);
    if (record?.engineSessionId !== session) return FLEET_WORDS.moved;
    return record.holder.kind === 'self' ? FLEET_WORDS.maws : null;
  }

  deps.register('fleet.channel', async (input, { target }) => {
    const why = refusal(target, input);
    if (why !== null) return refused(why);
    const send = () => deps.invoke('fleet.press', { session: input.session, line: input.line });
    const first = await send();
    if (first.ok) return first.value;
    deps.log(`fleet: a channel's line was not answered: ${first.error.code}`);
    if (refusal(target, input) !== null) return { is: 'unknown', words: FLEET_WORDS.lost };
    // its answer was lost: the same line under the same key is applied once. A refusal now may be of a line that was
    // applied before the thread moved on, so it says nothing for certain
    const second = await send();
    return second.ok && second.value.is !== 'refused' ? second.value : { is: 'unknown', words: FLEET_WORDS.lost };
  });
  deps.register('fleet.fate', async ({ line }, { target }) => {
    if (target !== local) return refused(FLEET_WORDS.anotherMac);
    const answer = await deps.invoke('fleet.pressed', { line });
    return answer.ok ? answer.value : { is: 'passed', words: FLEET_WORDS.pending };
  });

  // ---- where the work stands ----

  const writer = new WorkWriter({ ...deps });
  deps.register('fleet.write', ({ appSessionId }, { target }) => (target === local ? writer.write(appSessionId as AppSessionId) : { ok: false, why: FLEET_WORDS.writeElsewhere }));

  return {
    stop() {
      stopped = true;
      writer.stop();
      if (settling !== null) clearTimeout(settling);
      if (unnamed !== null) clearTimeout(unnamed);
      for (const off of offs) off();
      for (const end of [...watching.values()]) end();
    },
  };
}
