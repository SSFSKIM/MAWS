// Main's machines (P5 O6 M3, docs/doperpowers/plans/2026-10-27-p5-o6-machine-dimension.md, "Machine links"): the
// composition of the connection manager, its links, `machines.list` and `machines.changed`. The router reaches every
// other machine through `dispatch` (`RouterOptions.remote`). P5 O3-D M6: this profile's machine services reach another
// profile's app from this profile's `mawsd` (its machine.sock), never from main; O6's stand-in that served them from
// main is gone.
//
// P5 O7 M1 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "Composition"): the RL2 links' source (one link per
// machine the org session lists) joins the manager as its second source, `remote(ref)` is the one way main's consumers
// reach a machine's endpoint, and wake, unlock and focus probe every link (the network watch is the source's own).
// P5 O15 M2b (docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md §F): the wake and the unlock come from main's one
// wake source, which hears powerMonitor; a wake reaches every link's `wake` with its length, and the links share the
// one reach that app.ts made, the hub's prober with it.
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { app } from 'electron';
import type { CommandName, CommandResult, EventName, EventPayload } from '@shared/ipc/schema';
import { machineHome } from '@shared/machine/machine-home';
import type { MachineRef } from '@shared/machine/ref';
import type { OrgSession } from '../org/session';
import type { CommandBudgets } from './budgets';
import type { Reach } from '../net/reach';
import type { WakeSource } from '../net/wake';
import { mainClient } from '../ipc/clients';
import { emit, emitFrom } from '../ipc/events';
import type { MainContext, MainHandler, RemoteDispatch } from '../ipc/router';
import { configuredMachines } from './config';
import { createCustomized } from './customized';
import { createDepartures, type DepartureStore } from './departures';
import { KNOWN_MACHINES_FILE } from './known-machines';
import { createLocalLink } from './local-link';
import { createConnectionManager, type ConnectionManagerDeps } from './manager';
import { createMachinePresses, MACHINE_PRESSES_FILE, type MachinePresses } from './presses';
import { createSocketLink } from './socket-link';
import { installRemoteBenchSeam } from './remote/bench-seam';
import type { McpEntry } from '@shared/plugins/cli';
import type { RemoteLink, RemoteLinkDeps } from './remote/link';
import { createRemoteSource, ownsItself, type Enrolled } from './remote/source';
import { createSetupFiles } from './setup-files';
import { createMachineSetups, MACHINE_SETUPS_FILE, type MachineSetups } from './setups';
import { createMachinesSaid, MACHINE_SAID_FILE, type MachineSaidDeps, type MachinesSaid } from './said';

export interface MachinesDeps {
  local: MachineRef;
  localName: string;
  userData: string;
  packaged: boolean;
  env: NodeJS.ProcessEnv;
  build: string; // this app's build, said in a link's hello
  loaded: Promise<void>; // RW10 G1: the org session's files are read, so it says who is signed in
  session: OrgSession; // the org session the RL2 links read: signed out until O8's sign-in, or MAWS_DEV_ORG's in development
  linkDeps?: Partial<RemoteLinkDeps>; // P5 O7 M2: what every RL2 link takes in place of its defaults (the dev session's directMap as `dialDirect`)
  budgets: CommandBudgets; // P5 O7 M5a: each command's budget on every link (the services' COMMAND_BUDGETS_MS)
  wake: WakeSource; // P5 O15 M2b: main's wake notices and unlocks
  reach: Reach; // P5 O15 M2b: the window after a wake or an address change, and its probes
  register<N extends 'machines.list' | 'machines.departures' | 'machines.check' | 'machines.stops' | 'machines.restart' | 'machines.waiting' | `customization.${'beside' | 'list' | 'change' | 'changing' | 'both'}`>(name: N, handler: MainHandler<N>): void;
  dispatchLocal(name: CommandName, input: unknown, ctx: MainContext): Promise<CommandResult<CommandName>>;
  invokeOwn(name: CommandName, input: unknown, ctx: MainContext): Promise<CommandResult<CommandName>>; // RW10 G11: main's own calls, a main-only command's among them
  openUrl(url: string, machine: MachineRef): boolean; // RW10 G11: the page of a connector's sign-in on that machine, in the person's browser
  localCapabilities?: ConnectionManagerDeps['localCapabilities']; // panel scalpel-3#2: the local state's, as main reads them
}

export interface Machines {
  dispatch: RemoteDispatch;
  remote(machine: MachineRef): RemoteLink | null; // the one link to that machine, or null when the org lists none
  linked(machine: MachineRef): boolean; // a profile this app reaches by its socket, up or not (ConnectionManager.linked)
  onRemote(listener: (machines: readonly MachineRef[]) => void): () => void; // the roster changed: links were created or closed
  onEnrolled(listener: (enrolled: Enrolled | null) => void): () => void; // RW9 F5: whose each machine of the roster is (remote/source.ts)
  departures: { add(store: DepartureStore): void }; // RW11 H3: what this Mac keeps of other machines joins here (departures.ts)
  /** RW11 H1: what the machines say of themselves is followed from here on, and what is asked of them (H5, ./presses.ts), for whom and under which keys as given (./said.ts). */
  followSaid(whose: Pick<MachineSaidDeps, 'bound' | 'boundAt' | 'onBound'>): void;
  /** RW11 H5: the start its mawsd named last, and whether that is its word of now (./said.ts). */
  start(machine: MachineRef): { start: string; live: boolean } | null;
  /** RW11 H5: what became of an act over SSH is told with the machine's state (../upkeep/run.ts), and that it is another. */
  followUpkeep(of: NonNullable<ConnectionManagerDeps['upkeep']>): void;
  upkeepMoved(): void;
  /** Each event a session of another machine says to the windows, for what it tells of the machine. */
  heard(machine: MachineRef, name: EventName, payload: EventPayload<EventName>): void;
  stop(): Promise<void>;
}

export function startMachines(deps: MachinesDeps): Machines {
  const { local, localName, userData, packaged, env, build, dispatchLocal } = deps;
  const log = (line: string) => console.log(`[machines] ${line}`);
  const remote = createRemoteSource({ session: deps.session, local, userData, log, linkDeps: { budgets: deps.budgets, reach: deps.reach, ...deps.linkDeps } });
  let said: MachinesSaid | null = null;
  let presses: MachinePresses | null = null;
  let setups: MachineSetups | null = null;
  let upkeep: ConnectionManagerDeps['upkeep'];
  let word: ConnectionManagerDeps['bound'];
  const manager = createConnectionManager({
    said: (machine) => said?.of(machine),
    pressed: (machine) => presses?.of(machine),
    upkeep: (machine) => upkeep?.(machine),
    bound: (machine) => word?.(machine),
    local,
    localName,
    localLink: createLocalLink({ ref: local, name: localName, dispatchLocal }),
    knownMachinesFile: join(userData, KNOWN_MACHINES_FILE),
    configured: configuredMachines({ packaged, env, log }),
    emitFrom,
    connect: (profile) => createSocketLink({ profile, build, log, budgets: deps.budgets }),
    remote,
    ...(deps.localCapabilities !== undefined && { localCapabilities: deps.localCapabilities }),
    localHome: machineHome(), // the home this machine's daemon expands `~` with: the same user's, read the same way
    localBuild: build,
    log,
  });
  const remoteListeners = new Set<(machines: readonly MachineRef[]) => void>();
  remote.onChanged(() => {
    const refs = remote.machines().map((machine) => machine.ref);
    for (const listener of [...remoteListeners]) listener(refs);
  });
  const offWake = deps.wake.onWake((notice) => remote.wakeAll(notice.sleptMs));
  const offUnlock = deps.wake.onUnlock(() => remote.probeAll('unlock'));
  const onFocus = () => remote.probeAll('focus');
  app.on('browser-window-focus', onFocus);
  let reading = true;
  const listed = () => ({ machines: manager.list(), ...(reading && { reading: true as const }) });
  void deps.loaded.then(() => remote.settled()).then(() => {
    reading = false;
    emit('machines.changed', listed());
  });
  deps.register('machines.list', listed);
  const departures = createDepartures({ session: deps.session, local, log });
  departures.onMoved(() => void emit('machines.departuresChanged', {}));
  deps.register('machines.departures', ({ mark }) => departures.since(mark));
  deps.register('machines.check', async ({ machine, chats }) => ({ answered: (await said?.check(machine as MachineRef, chats)) ?? false }));
  deps.register('machines.stops', async ({ machine, press, chats }) => (await presses?.stops(machine as MachineRef, press, chats)) ?? { answered: false, why: 'offline' });
  deps.register('machines.restart', async ({ machine, question }) => (await presses?.restart(machine as MachineRef, question)) ?? { is: 'refused', why: 'offline' });
  deps.register('machines.waiting', ({ machine }) => presses?.waiting(machine as MachineRef));
  // P5 O7 M7: the remote bench's handle on the links (MAWS_E2E=1, unpackaged), read through Playwright's app.evaluate
  const removeBenchSeam = installRemoteBenchSeam(env, packaged, { machines: () => remote.machines(), link: (ref) => remote.link(ref) });
  manager.onChanged(() => void emit('machines.changed', listed()));

  return {
    dispatch: (machine, name, input, ctx) => manager.dispatch(machine, name, input, ctx),
    remote: (machine) => remote.link(machine),
    linked: (machine) => manager.linked(machine),
    onRemote(listener) {
      remoteListeners.add(listener);
      return () => void remoteListeners.delete(listener);
    },
    onEnrolled: (listener) => remote.onEnrolled(listener),
    departures,
    followSaid({ bound, boundAt, onBound }) {
      if (said === null) {
        word = (machine) => { const now = bound(machine); return now.is === 'bound' ? createHash('sha256').update(`shown ${now.binding}`).digest('base64url').slice(0, 22) : undefined; };
        const words = () => remote.machines().map(({ ref, mine }) => (mine === true ? word!(ref) : '')).join(' ');
        let told = words();
        onBound(() => { const now = words(); if (now !== told) { told = now; manager.moved(); } }); // it tells of much more than this
        const shared = {
          remote: (machine: MachineRef) => remote.link(machine),
          onRemote(listener: (machines: readonly MachineRef[]) => void) {
            const off = remote.onChanged(() => listener(remote.machines().map(({ ref }) => ref)));
            listener(remote.machines().map(({ ref }) => ref));
            return off;
          },
          bound, boundAt, onBound, now: Date.now, log,
        };
        const follows = (said = createMachinesSaid({
          ...shared, file: join(userData, MACHINE_SAID_FILE),
          changed: () => {
            presses?.heard(); // first: what ends a press and that it ended are told in one
            manager.moved();
          },
        }));
        // RW10 G11: another machine's setup beside this Mac's, asked of both as the page does
        const looks = createCustomized({ ...shared, mine: (machine) => ownsItself(deps.session, machine), ask: (name, input) => deps.invokeOwn(name, input, { client: mainClient, target: local }) as never });
        deps.register('customization.beside', async ({ machine, bound }) => {
          const ref = machine as MachineRef;
          const gone = { is: 'unread', why: 'gone' } as const;
          if (bound === undefined || word?.(ref) !== bound) return gone;
          const answer = await looks.look(ref);
          return word?.(ref) === bound ? answer : gone;
        });
        // P2: and what is changed there by it
        const changes = (setups = createMachineSetups({
          ...shared, target: (machine) => manager.list().find((entry) => entry.ref === machine), file: join(userData, MACHINE_SETUPS_FILE), held: looks.held, files: createSetupFiles(homedir()),
          mine: (machine) => ownsItself(deps.session, machine),
          mineNow: (machine) => remote.machines().some(({ ref, mine }) => ref === machine && mine === true),
          home: machineHome(),
          async marketplaces(folder) {
            const answer = await deps.invokeOwn('marketplaces.list', { cwd: folder }, { client: mainClient, target: local }) as CommandResult<'marketplaces.list'>;
            return answer.ok ? answer.value.marketplaces : null;
          },
          async options(plugins) {
            const answer = await deps.invokeOwn('customization.options', { plugins: [...plugins] }, { client: mainClient, target: local }) as CommandResult<'customization.options'>;
            return answer.ok ? answer.value.plugins : {};
          },
          async catalog(id) { // P6
            const answer = await deps.invokeOwn('catalog.item', { id, cwd: null }, { client: mainClient, target: local }) as CommandResult<'catalog.item'>;
            return answer.ok ? answer.value : null;
          },
          async connectors(key, ids) { // P3
            const answer = await deps.invokeOwn('customization.connectors', { key, ids: [...ids] }, { client: mainClient, target: local }) as CommandResult<'customization.connectors'>;
            return answer.ok ? { ...answer.value, connectors: answer.value.connectors.map((each) => ({ ...each, entry: each.entry as McpEntry | null })) } : null;
          },
          openUrl: deps.openUrl,
          // both machines of a scene are this one, where the port is the other's
          ...(env.MAWS_E2E === '1' && env.MAWS_E2E_CALLBACK_SHIFT !== undefined && { port: (at: number) => at + Number(env.MAWS_E2E_CALLBACK_SHIFT) }),
        }));
        deps.register('customization.both', ({ machine, question, at }) => changes.both(machine as MachineRef, question, at));
        deps.register('customization.list', ({ machine, look, of, agreed, catalog, on }) => changes.list(machine as MachineRef, look, of, agreed, catalog, on));
        deps.register('customization.change', ({ machine, question, ticked, options }) => changes.change(machine as MachineRef, question, ticked, options));
        deps.register('customization.changing', async ({ machine, bound, ...how }) => {
          const ref = machine as MachineRef;
          if (how.question === undefined && (bound === undefined || word?.(ref) !== bound)) return null;
          const answer = await changes.changing(ref, how);
          return bound !== undefined && word?.(ref) === bound ? answer : null;
        });
        presses = createMachinePresses({ ...shared, file: join(userData, MACHINE_PRESSES_FILE), word: (machine) => follows.word(machine), older: (machine, chats) => follows.older(machine, chats), changed: () => manager.moved() });
        for (const store of [said.departures, presses.departures, setups.departures]) departures.add(store); // RW11 H3
      }
      manager.moved();
    },
    start: (machine) => said?.start(machine) ?? null,
    followUpkeep(of) {
      upkeep = of;
      manager.moved();
    },
    upkeepMoved: () => manager.moved(),
    heard: (machine, name, payload) => said?.heard(machine, name, payload),
    async stop() {
      departures.close();
      offWake();
      offUnlock();
      app.off('browser-window-focus', onFocus);
      removeBenchSeam();
      presses?.stop();
      setups?.stop();
      said?.stop();
      manager.close();
      remote.close();
    },
  };
}
