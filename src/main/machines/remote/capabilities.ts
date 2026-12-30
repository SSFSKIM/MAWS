// The device's RL2 capabilities (P5 O7, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, Interfaces §M): every
// addition to RL2's vocabulary this build reads and sends, listed in its `h1` (`identity.capabilities`, which the org
// sessions fill from here). The link sends an addition only to a peer whose `h2` listed it, and refuses the request
// locally (`not-offered`) otherwise, since the peer would close the channel on it. Each milestone that adds one appends it
// here and moves `RL2_PROTOCOL.minor`. The endpoint's own list is src/endpoint/capabilities.ts.
import type { Executor } from '../../../../apps/org-protocol/src/index.ts';

export const DEVICE_CAPABILITIES = [
  // M2: `query.executor` may be `machine`, the services' ledger, which `session.acquire` and M4's writes go to.
  'rl2.executor.machine',
  // M4: a `call` may name the session a path-class read is made from (`session`; the endpoint's `checkout` rule).
  'rl2.call-session',
  // M4: a `sub` may name a feed (`feed`): a session's `checkout` feed (git, files and scm changes), M6's `attention`.
  'rl2.feeds',
  // M4 (acceptance 12): `session.events` may carry `maxBytes`, and answers `omitted` for an item alone past it.
  'rl2.events-budget',
  // M3: `query.executor` may be `pty-host`, the pty host's ledger, which a remote terminal's acts go to.
  'rl2.executor.pty-host',
  // M3: the stream kinds (§N), a terminal's bytes and a forwarded port's connections, opened under their acts.
  'rl2.streams',
  // M5a: a `sub` may name the machine's `artifacts` feed (artifact and library changes, no session).
  'rl2.artifacts',
  // M5a: a call's `input` and `output` and an act's `args` and `result` may carry bytes in json-bytes' tagged form.
  'rl2.bytes',
  // M5b: the read open (§N): a stream with no `op`, an artifact page's request (`http`) or its document (`document`),
  // sent only to an endpoint that listed it; the endpoint's `streamOpened.http` and its refusal `read-only`.
  'rl2.read-open',
  // M7: the link reads `pong`'s `received` and `sent` (the machine's clock) from an endpoint that listed it, and keeps
  // each pong's stamps for the remote bench (link.ts `pongs`, `ping`).
  'rl2.pong-clock',
  // M5c: the client port across the channel: the endpoint's `client` (a machine service's request of this device: a
  // consent page to open) and this device's `clientAnswer`.
  'rl2.client-port',
  // M5c (round 3): a remote dashboard's snapshot holds (`artifacts.holdAssets`, `releaseAssets`), asked by main alone and
  // only of an endpoint that listed it; without it the dashboard draws unheld (src/main/dashboard/holds.ts).
  'rl2.asset-holds',
  // P5 O17 M9a: the agent's browser on a session (O17's Interfaces §K): a `browser.screencast` stream (its frames, its
  // controls), opened only on an endpoint that listed it, and a session's `browser.inventory` feed; else `not-offered`.
  'rl2.browser-screencast',
  // The question sheet's C6.2 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md, §Q1): the attention
  // feed's bodies an endpoint that listed it too sends, `{items, silent}` and `{appSessionId, items, silent}`, read with
  // their silent ids (src/main/lane-b/remote-attention.ts), and the sheet's names and its `sheet` feed, each asked only
  // where the current channel's endpoint listed it (`sheetOffered`). The name entered RL2 with C6.1, at minor 19, so
  // `RL2_PROTOCOL.minor` does not move for it here (Z18).
  'rl2.sheet',
  // RW4: a session's stream says where it stands current (`ready`), why it ended (`ended.why`) and that its service
  // stopped answering (`paused {reason: 'service'}`), read by the machine's owner (owner.ts), which takes a view of a
  // machine that didn't list it as unverified.
  'rl2.ready-mark',
  // RW6: the machine's ledgers by name (`ledgers`, `queried.ledger`), which an act notes as it goes (acts.ts).
  'rl2.ledger-names',
  // RW5: a lane B session's stream is asked for `light` where the endpoint listed it (subs.ts), and what comes packed is
  // read (apps/org-protocol/src/sealed-channel.ts): an opening's pages, a lane A stream's snapshot (RW8), and
  // `session.content`'s answers.
  'rl2.light-opening',
  // RW7 (docs/doperpowers/specs/2026-12-27-rw7-report.md, X6): with the other side's, the channel cuts and paces what it
  // sends (sealed-channel.ts), so that what is large holds back nothing small. The device then says the class of what it
  // asks (`as` on a `call` and a `sub`).
  'rl2.paced', // PACED_CAPABILITY
  // RW6: a session's `checkout` feed says `session.stated`: whose the session is and where an app session's conversation
  // stands (src/shared/sessions/stated.ts), read by one place (src/main/sessions/stated.ts).
  'rl2.stated',
  // RW10 G7: the same feed says `session.fatesChanged` to the session's owner, on which `session.fates` is read again.
  'rl2.fates', // FATES_CAPABILITY
  'rl2.pty-input', // RW12: streamOpened.pty.inputKnown
  'rl2.terminal-coverage', // ready and paused on the attention feed
  'rl2.live-offers', // caps restates the engine-dependent offers across handover
] as const;
export type Capability = (typeof DEVICE_CAPABILITIES)[number];
export const LEDGER_NAMES_CAPABILITY: Capability = 'rl2.ledger-names';
export const STATED_CAPABILITY: Capability = 'rl2.stated';

/**
 * The endpoint's additions this device sends without reading anything new back, so it lists none of them in its own
 * `h1`: P5 O7 M8's `rl2.upload-blocks` (`session.send`'s `uploads`); 2026-11-06's `rl2.spawn-home` (`session.spawn`'s
 * `checkout: '~'`, which the machine menu offers only where the endpoint listed it: MachineState's `capabilities`), and
 * the same day's `rl2.agent-scope` (a lane A `sub`'s `agentId`, subs.ts; the drill-in shows a subagent's own transcript
 * of a terminal session only where the endpoint listed it). P5 O8 M7b's `rl2.channel`: a project's `channel` feed, asked
 * only of an endpoint that listed it (subs.ts); against one that didn't, the Channel tab reads `channel.history` once on
 * open (src/main/org/channel/machines.ts).
 */
export type EndpointCapability = 'rl2.remove-worktree' | 'rl2.delete-conversation' | 'rl2.worktree-fork' | 'rl2.folds' | 'rl2.dynamic-sign-in' | 'rl2.prompt-history' | 'rl2.terminal-wakes' /* RW10 G8 */ | 'rl2.sheet-pictures' | 'rl2.summaries' /* RW10 G3 */ | 'rl2.terminal-media' | 'rl2.save-parts' | 'rl2.terminal-tools' /* RW10 G9 */ | 'rl2.whose-session' /* RW10 X8 */ | 'rl2.machine-says' /* RW11 H1 */ | 'rl2.first-answer' /* RW10 G13, FIRST_ANSWER_CAPABILITY */ | 'rl2.terminal-requests' /* RW10 G1 */ | 'rl2.upload-blocks' | 'rl2.pressed-wakes' /* RW10 G2 */ | 'rl2.composer-acts' | 'rl2.add-directory' | 'rl2.run-acts' /* RW10 G10 */ | 'rl2.side-threads' | 'rl2.folders' /* RW9 F1 */ | 'rl2.folders.write' /* RW9 F3 */ | 'rl2.folders.git' /* RW9 F4 */ | 'rl2.folders.start' /* RW9 F6 */ | 'rl2.folders.trust' | 'rl2.folder-terminals' /* RW9 F5 */ | 'rl2.spawn-home' | 'rl2.agent-scope' | 'rl2.channel' | 'rl2.turn-bound-stop' /* RW1, experimental: a Stop bound to its turn (TURN_BOUND_STOP_CAPABILITY) */;

/**
 * The question sheet's C6.1 (§P8): whether an endpoint whose `h2` listed `peerCapabilities` serves the sheet, the one
 * predicate a device asks before it sends a sheet call, a sheet act or the `sheet` feed's `sub` (an older endpoint reads
 * that `sub` `malformed` and closes the channel). False while no channel is current (null).
 */
export const sheetOffered = (peerCapabilities: readonly string[] | null): boolean => peerCapabilities?.includes('rl2.sheet') === true;

/** Whether the peer of the current channel listed `capability` in its handshake; false while no channel is current. */
export function peerLists(link: { peerCapabilities(): readonly string[] | null }, capability: Capability | EndpointCapability): boolean {
  return link.peerCapabilities()?.includes(capability) === true;
}

/** The capability a peer must list before an act or a query names `executor`; RL2's first three need none. */
const EXECUTOR_CAPABILITY: Readonly<Partial<Record<Executor, string>>> = { machine: 'rl2.executor.machine', 'pty-host': 'rl2.executor.pty-host' };

/** Whether a peer that listed `capabilities` reads acts and queries for `executor`. */
export function peerTakesExecutor(executor: Executor, capabilities: readonly string[]): boolean {
  const needed = EXECUTOR_CAPABILITY[executor];
  return needed === undefined || capabilities.includes(needed);
}
