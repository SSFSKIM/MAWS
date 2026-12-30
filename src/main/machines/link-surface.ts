// The link surface (P5 O6 M3, docs/doperpowers/plans/2026-10-27-p5-o6-machine-dimension.md, "The link surface"): what a
// machine's services answer for another machine's app, as one derived `WireRegistry`. It is the same for a profile's
// `mawsd` (P5 O3-D M6: its services front answers it; O6's stand-in is gone) and for O7's channels.
//
// - Commands: every command whose route class is not `client` (src/shared/ipc/routes.ts), and no `internal` one (main's
//   own, which no caller holds), each presented with owner `machine` and its own schemas. The attention sidebar's
//   `triage.*` and the Inbox's `messages.*` are none of it: they are one person's view of their sessions, kept for the app they sit at, and another
//   profile's `mawsd` refuses them of a link as well (src/mawsd/front.ts, APP_COMMANDS).
// - Events: the link events, whose payload names a session, a pty or a path in a session's checkout, or reports the
//   machine's engine or pty host. Every other event is the app's own until the child that spans its surface moves it.
//   `ownerChannel.changed` is a link event: its payload names its session (`appSessionId`).
//
// Main-owned schemas cross the link outside the wire manifest (the O6 document's Constraints, "The wire"), so a link joins
// two profiles of one build; cross-build machine links come when O3 brings the moved namespaces into the manifest.
import { gradeOf } from '@shared/ipc/grades';
import { commands as MESSAGES_COMMANDS } from '@shared/ipc/names/messages';
import { commands as TRIAGE_COMMANDS } from '@shared/ipc/names/triage';
import { REGISTRY, type WireRegistry } from '@shared/ipc/registry';
import { routeOf } from '@shared/ipc/routes';
import type { CommandName, EventName } from '@shared/ipc/schema';

// Each event is placed by one rule: a namespace (`session.*`) or one name. link-surface.test.ts holds the two sides to a
// partition of the registry's events, so a new event lands on the side its author chose.
const LINK_RULES = {
  namespaces: ['session', 'fs', 'laneA', 'channel'], // P5 O9 M2: laneA.changed and laneA.plane name a session; P5 O8 M7b: channel.changed, the machine's journal
  names: ['attention.changed', 'engine.hostState', 'pty.hostState', 'pty.data', 'pty.exit', 'pty.keys', 'git.changed', 'files.changed', 'scm.remote.output', 'ownerChannel.changed', 'machineSettings.changed' /* P5 O3-D: the machine's half of the settings */],
};
const CLIENT_RULES = {
  // `maws.*` are the host-to-app bridges, which the machine's own app answers
  namespaces: ['layout', 'voice', 'browser', 'maws', 'settings', 'catalog', 'connectors', 'delivery', 'library', 'spaces', 'artifacts', 'plugins', 'machines', 'org', 'render', 'remote' /* P5 O7 M2: main's remote lane B adapter to its own pages */, 'browserEngine' /* P5 O17 */, 'ssh' /* board ticket 934: the Add machine over SSH run, main's own */, 'peers' /* the Peers spec's M1: main's projection to its own windows, and the machine's listing to its own app alone */, 'fleet' /* the Fleet page: the same projection, and the person's own view of their sessions */, 'pulls' /* pull requests in the app: main's own reads of GitHub, to its own page */, 'intent' /* RW6: what this Mac's person sent, main's own to its own windows */],
  // P5 O3-D: `clientPort.request` is the machine's request to the client that asked, answered by that client's own app.
  // P5 O5 M3: `render.*` go from a profile's `mawsd` to its own render host alone, never over a machine link. P5 O17:
  // `browserEngine.*` likewise, to its own tab engines; and the engine host's `host.browserIdle` is `mawsd`'s own, heard
  // by no app and no link
  // P5 O16 M3c: `daemon.engineHandover` is a profile's `mawsd` telling its own app why engine-host.sock holds that app's
  // hello (main's start budget and host.status's reason read it); a linked machine's app reaches that engine host
  // through the services front, whose hellos it never holds, as host.supervisorStatus is the app's own
  // UX wave U2b (panel finding 3): `mods.foldSummariesChanged` is the machine's own switch said to its own app's mods lists;
  // no list of another machine's mods is drawn here (`mods.list` is not offered over a link, remote-unavailable.ts)
  names: ['attention.navigate', 'attention.notified', 'attention.windowFocusChanged' /* ticket 979: a page's own native window */, 'engine.budget', 'host.status', 'host.supervisorStatus', 'clientPort.request', 'daemon.engineHandover', 'host.browserIdle', 'engine.prestart' /* ticket 851 (R4-6): the engine host's word to mawsd's endpoint about a prestart's hidden row, heard by no app and no link */, 'projects.act.request', 'projects.act.withdrawn' /* the project registry's M12: mawsd's request to its own app and its withdrawal, never a link's */, 'mods.foldSummariesChanged',
    'sheet.changed' /* the question sheet's C3 M2: this machine's sheets to its own app, which no profile's mawsd relays; C6.2: main's adapter says it for an RL2 machine from that machine's `sheet` feed (src/main/lane-b/remote-sheet.ts) */,
    'folder.git.changed' /* RW9 F4: likewise */,
    'folder.changed' /* RW9 F1: main's adapter says it for an RL2 machine from that machine's `folder` feed (src/main/lane-b/remote-folders.ts) */,
    'taskBoard.changed' /* the Task Board's B3 M1: this machine's board to its own app; no remote caller reads the board until B4 */,
    'triage.changed' /* the attention sidebar: the person's own view of their sessions, this machine's to its own app */,
    'messages.changed' /* the Inbox: what the person has read, this machine's to its own app */,
    'attention.showAsked' /* the Messages page's press, this machine's to its own app */],
};

const placedBy = (rules: { namespaces: string[]; names: string[] }) => (name: string) => rules.names.includes(name) || rules.namespaces.includes(name.slice(0, name.indexOf('.')));
const eventNames = Object.keys(REGISTRY.events) as EventName[];
export const LINK_EVENTS: readonly EventName[] = eventNames.filter(placedBy(LINK_RULES));
export const CLIENT_EVENTS: readonly EventName[] = eventNames.filter(placedBy(CLIENT_RULES));

const OWN_APP: ReadonlySet<string> = new Set([...TRIAGE_COMMANDS, ...MESSAGES_COMMANDS]);

// Whether a command crosses a machine link.
export function onLink(name: string): boolean {
  if (!Object.hasOwn(REGISTRY.commands, name) || REGISTRY.mainOnly.has(name) || OWN_APP.has(name)) return false;
  return routeOf(name as CommandName) !== 'client' && gradeOf(name) !== 'internal';
}

export const LINK_REGISTRY: WireRegistry = {
  commands: Object.fromEntries(
    Object.entries(REGISTRY.commands)
      .filter(([name]) => onLink(name))
      .map(([name, spec]) => [name, { ...spec, owner: 'machine' as const }]),
  ),
  events: Object.fromEntries(LINK_EVENTS.map((name) => [name, REGISTRY.events[name]])),
  hostEvents: [],
  ptyHostEvents: [], // P5 O2 M4: as hostEvents, the link serves no host
  machineEvents: LINK_EVENTS, // P5 O3-D: what the link's `machine` host carries
  mainOnly: new Set(),
};
