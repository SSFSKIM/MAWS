// X2's registered names without their schemas: the preload's allowlist (charter §13 X2, "the preload bridges only
// registered names"). Zod-free, so the sandboxed preload bundles a name list rather than every schema; the renderer
// client and main validate against the registries in `./schema.ts`, which re-exports the channels and `NAMESPACES`
// from here. Each namespace's list lives in `./names/<namespace>.ts` beside its registry module, and `./schema.ts`
// pins at compile time that the bridged and main-only lists together name exactly the registries' keys.
import * as attention from './names/attention';
import * as engine from './names/engine';
import * as fs from './names/fs';
import * as git from './names/git';
import * as layout from './names/layout';
import * as pty from './names/pty';
import * as session from './names/session';
import * as settings from './names/settings';
// C8c start
import * as files from './names/files';
// C8c end
// E8 start
import * as plugins from './names/plugins';
import * as marketplaces from './names/marketplaces';
// E8 end
// E9 start
import * as voice from './names/voice';
// E9 end
// E1 start
import * as maws from './names/maws';
// E1 end
// E6 start
import * as scm from './names/scm';
// E6 end
// E3 start
import * as side from './names/side';
// E3 end
// E2 start
// E2 end
// E10 start
import * as host from './names/host';
// E10 end
// E4a start
import * as browser from './names/browser';
// E4a end
// P2-C start (2026-10-09)
import * as mods from './names/mods';
import * as ownerChannel from './names/owner-channel'; // P2-C M4 (2026-10-09)
// P2-C end
// P3-A start (M4)
import * as artifacts from './names/artifacts';
import * as spaces from './names/spaces';
// P3-A end
// P3-L start (M1)
import * as library from './names/library';
// P3-L end
import * as designSystems from './names/design-systems'; // P3-D (the P3 spec's Decision Log 61)
import * as presentations from './names/presentations'; // P3-C M6
import * as connectors from './names/connectors'; // P3-H H3b
import * as delivery from './names/delivery'; // P4-B5
import * as customization from './names/customization'; // UX2-K
import * as catalog from './names/catalog'; // P4-AGG M2
import * as daemon from './names/daemon'; // P5 O2 M5
import * as machine from './names/machine'; // P5 O6 M1
import * as machines from './names/machines'; // P5 O6 M3
import * as org from './names/org'; // P5 O8 M1
import * as laneA from './names/lane-a'; // P5 O9 M2
import * as sheet from './names/sheet'; // the question sheet's C3 M2
import * as taskBoard from './names/task-board'; // the Task Board's B3 M1
import * as peers from './names/peers'; // the Peers spec's M1
import * as triage from './names/triage'; // the attention sidebar
import * as fleet from './names/fleet'; // the Fleet page
import * as history from './names/history';
import * as folder from './names/folder'; // RW9 F1
import * as pulls from './names/pulls'; // pull requests
import * as messages from './names/messages'; // the Inbox
import * as machineSettings from './names/machine-settings'; // P5 O3-D
import * as clientPort from './names/client-port'; // P5 O3-D
import * as render from './names/render'; // P5 O5 M3
import * as remote from './names/remote'; // P5 O7 M2
import * as intent from './names/intent'; // RW6
import * as browserEngine from './names/browser-engine'; // P5 O17
import * as channel from './names/channel'; // P5 O8 M7b
import * as endpoint from './names/endpoint'; // P5 O8 M6b
import * as projects from './names/projects'; // the project registry's M12
import * as ssh from './names/ssh'; // board ticket 934, Add machine over SSH

export const NAMESPACES = [
  'session', 'engine', 'fs', 'git', 'pty', 'layout', 'attention', 'settings',
  // C8c start
  'files',
  // C8c end
  'plugins', 'marketplaces', // E8
  // E9 start
  'voice',
  // E9 end
  // E1 start
  'maws',
  // E1 end
  // E6 start
  'scm',
  // E6 end
  // E3 start
  'side',
  // E3 end
  // E10 start
  'host',
  // E10 end
  // E4a start
  'browser',
  // E4a end
  // P2-C start (2026-10-09)
  'mods',
  'ownerChannel', // M4
  // P2-C end
  'artifacts', 'spaces', // P3-A M4
  'library', // P3-L M1
  'designSystems', // P3-D (Decision Log 61)
  'presentations', // P3-C M6
  'connectors', // P3-H H3b
  'delivery', // P4-B5
  'customization', // UX2-K
  'catalog', // P4-AGG M2
  'daemon', // P5 O2 M5
  'machine', // P5 O6 M1
  'machines', // P5 O6 M3
  'org', // P5 O8 M1
  'laneA', // P5 O9 M2
  'machineSettings', 'clientPort', // P5 O3-D
  'render', // P5 O5 M3
  'remote', // P5 O7 M2
  'intent', // RW6
  'browserEngine', // P5 O17
  'channel', // P5 O8 M7b
  'endpoint', // P5 O8 M6b
  'projects', // the project registry's M12
  'sheet', // the question sheet's C3 M2
  'taskBoard', // the Task Board's B3 M1
  'ssh', // board ticket 934, Add machine over SSH
  'peers', // the Peers spec's M1
  'triage', // the attention sidebar
  'pulls', // pull requests
  'messages', // the Inbox
  'fleet', // the Fleet page
  'history',
  'folder', // RW9 F1: a folder on another machine, before any chat
] as const;
export type Namespace = (typeof NAMESPACES)[number];

// One entry per namespace; `satisfies` refuses a missing namespace or a name outside its own.
export const NAMES = {
  session, engine, fs, git, pty, layout, attention, settings,
  files, // C8c
  plugins, marketplaces, // E8
  voice, // E9
  maws, // E1
  scm, // E6
  side, // E3
  host, // E10
  browser, // E4a
  mods, // P2-C (2026-10-09)
  ownerChannel, // P2-C M4 (2026-10-09)
  artifacts, spaces, // P3-A M4
  library, // P3-L M1
  designSystems, // P3-D (Decision Log 61)
  presentations, // P3-C M6
  connectors, // P3-H H3b
  delivery, // P4-B5
  customization, // UX2-K
  catalog, // P4-AGG M2
  daemon, // P5 O2 M5
  machine, // P5 O6 M1
  machines, // P5 O6 M3
  org, // P5 O8 M1
  laneA, // P5 O9 M2
  machineSettings, clientPort, // P5 O3-D
  render, // P5 O5 M3
  remote, // P5 O7 M2
  intent, // RW6
  browserEngine, // P5 O17
  channel, // P5 O8 M7b
  endpoint, // P5 O8 M6b
  projects, // the project registry's M12
  ssh, // board ticket 934, Add machine over SSH
  sheet, // the question sheet's C3 M2
  taskBoard, // the Task Board's B3 M1
  peers, // the Peers spec's M1
  triage, // the attention sidebar
  pulls, // pull requests
  messages, // the Inbox
  fleet, // the Fleet page
  history,
  folder, // RW9 F1
} as const satisfies { [N in Namespace]: { commands: readonly `${N}.${string}`[]; events: readonly `${N}.${string}`[] } };

type Names = typeof NAMES;
export type BridgedCommandName = { [N in Namespace]: Names[N]['commands'][number] }[Namespace];
export type MainOnlyCommandName = (typeof folder.mainOnlyCommands)[number] /* RW9 F1 */ | (typeof engine.mainOnlyCommands)[number] | (typeof host.mainOnlyCommands)[number] /* E10: host's */ | (typeof artifacts.mainOnlyCommands)[number] /* P3-A M4 */ | (typeof library.mainOnlyCommands)[number] /* P3-L M1 */ | (typeof designSystems.mainOnlyCommands)[number] /* P3-D */ | (typeof connectors.mainOnlyCommands)[number] /* P3-H H3b */ | (typeof maws.mainOnlyCommands)[number] /* P3-E E3 */ | (typeof session.mainOnlyCommands)[number] | (typeof customization.mainOnlyCommands)[number] /* P4-AGG M4 */ | (typeof pty.mainOnlyCommands)[number] /* P5 O2 M4 */ | (typeof daemon.mainOnlyCommands)[number] /* P5 O2 M5 */ | (typeof fs.mainOnlyCommands)[number] | (typeof machine.mainOnlyCommands)[number] | (typeof clientPort.mainOnlyCommands)[number] /* P5 O3-D */ | (typeof files.mainOnlyCommands)[number] /* P5 O3-E */ | (typeof render.mainOnlyCommands)[number] /* P5 O5 M3 */ | (typeof delivery.mainOnlyCommands)[number] /* P5 O4 M2 */ | (typeof browserEngine.mainOnlyCommands)[number] /* P5 O17 */ | (typeof channel.mainOnlyCommands)[number] /* P5 O8 M7b */ | (typeof endpoint.mainOnlyCommands)[number] /* P5 O8 M6b */ | (typeof projects.mainOnlyCommands)[number] /* the project registry's M12 */ | (typeof laneA.mainOnlyCommands)[number] /* the UX wave's U1a */ | (typeof sheet.mainOnlyCommands)[number] | (typeof attention.mainOnlyCommands)[number] /* the question sheet's C6.1 */ | (typeof peers.mainOnlyCommands)[number] /* the Peers spec's M1 */ | (typeof fleet.mainOnlyCommands)[number]; // the Fleet page
export const MAIN_ONLY_COMMANDS: readonly MainOnlyCommandName[] = [...folder.mainOnlyCommands /* RW9 F1 */, ...engine.mainOnlyCommands, ...host.mainOnlyCommands, ...artifacts.mainOnlyCommands /* P3-A M4 */, ...library.mainOnlyCommands /* P3-L M1 */, ...designSystems.mainOnlyCommands /* P3-D */, ...connectors.mainOnlyCommands /* P3-H H3b */, ...maws.mainOnlyCommands /* P3-E E3 */, ...session.mainOnlyCommands /* P4-AGG M4 */, ...customization.mainOnlyCommands /* P4-AGG M4 */, ...pty.mainOnlyCommands /* P5 O2 M4 */, ...daemon.mainOnlyCommands /* P5 O2 M5 */, ...fs.mainOnlyCommands, ...machine.mainOnlyCommands, ...clientPort.mainOnlyCommands /* P5 O3-D */, ...files.mainOnlyCommands /* P5 O3-E */, ...render.mainOnlyCommands /* P5 O5 M3 */, ...delivery.mainOnlyCommands /* P5 O4 M2 */, ...browserEngine.mainOnlyCommands /* P5 O17 */, ...channel.mainOnlyCommands /* P5 O8 M7b */, ...endpoint.mainOnlyCommands /* P5 O8 M6b */, ...projects.mainOnlyCommands /* the project registry's M12 */, ...laneA.mainOnlyCommands /* the UX wave's U1a */, ...sheet.mainOnlyCommands, ...attention.mainOnlyCommands /* the question sheet's C6.1 */, ...peers.mainOnlyCommands /* the Peers spec's M1 */, ...fleet.mainOnlyCommands /* the Fleet page */];
export type BridgedEventName = { [N in Namespace]: Names[N]['events'][number] }[Namespace];
// P5 O8 M7b: an event main and the endpoint hear and no window does: the preload refuses its subscription, and main sends
// it to no window, whichever path brings it (src/main/ipc/events.ts).
export type MainOnlyEventName = (typeof channel.mainOnlyEvents)[number] | (typeof projects.mainOnlyEvents)[number] /* the project registry's M12: the act request, main's to show */ | (typeof engine.mainOnlyEvents)[number] /* ticket 851: a prestart's word, the endpoint's */ | (typeof peers.mainOnlyEvents)[number]; // the Peers spec's M1: the machine's listing moved
export const MAIN_ONLY_EVENTS: readonly MainOnlyEventName[] = [...channel.mainOnlyEvents, ...projects.mainOnlyEvents, ...engine.mainOnlyEvents, ...peers.mainOnlyEvents];

// Pure, so a bundle that takes only `NAMESPACES` or a channel (the renderer and main, through `./schema.ts`) drops
// the lists; the renderer's and main's bundles are byte-identical to before the split.
const namesOf = (kind: 'commands' | 'events'): ReadonlySet<string> => new Set(NAMESPACES.flatMap((ns) => NAMES[ns][kind]));
const commandNames = /* @__PURE__ */ namesOf('commands');
const eventNames = /* @__PURE__ */ namesOf('events');

// A set, so a prototype key such as `constructor` or `toString` is not a registered name.
export const isBridgedCommandName = (name: unknown): name is BridgedCommandName =>
  typeof name === 'string' && commandNames.has(name);
export const isBridgedEventName = (name: unknown): name is BridgedEventName =>
  typeof name === 'string' && eventNames.has(name);

export const commandChannel = (name: BridgedCommandName | MainOnlyCommandName) => `maws:cmd:${name}`;
export const eventChannel = (name: BridgedEventName) => `maws:evt:${name}`;
