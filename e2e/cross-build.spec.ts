// The two-build cross-minor check (P5 OX1: O1's execution document, M6 and its residue 11; docs/tech-debt-tracker.md's
// row "No real two-build check exists"; O6's residue 38): this checkout's built app against another build's supervisor
// on one profile, and the other build's app against this one's. The other build is the peer the gate checked out and
// built beside this checkout (MAWS_E2E_PEER_ROOT: its root, with its own out/ and node_modules; gate.yml's PEER_E2E and
// the `Peer:` trailer scripts/ci-gate.sh writes, the merge base with master unless `--peer` names another). Without a
// peer the group runs nothing. Of the two builds the older is the one of the lower WIRE_MINOR (on a tie, the peer).
//   (update)    the older app starts a kept session and quits with keep; the newer app attaches to its supervisor;
//   (downgrade) the newer app keeps the session; the older one attaches.
// P5 O15 M1 (docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md): both apps run on the daemon shape there, the
// crossing every swap makes: the attaching app meets the keeper's private `mawsd`, of the other build, and its build
// check has it restart onto the attacher's (src/main/hosts/daemon.ts, watchDaemon), the kept engine host running on
// under the new `mawsd`. A peer this build's `mawsd` refuses (one before O4, whose app lists no `machine.connectors`:
// D11) skips both, saying so; the scenes below that pin the peer to its embedded shape cover it, where the peer still
// has that shape.
// In each, the attaching app's hello crosses the minor (host.log names the app's wire, the app's main the supervisor's),
// the app is served as another build (`matches: 'build'`, the update banner, exit-when-idle armed), the kept session's
// tail reaches its main (the auto-mode denial journaled while no app ran raises the Needs-you item only main's live
// derivation raises; the request raised while away is pending, its answer is played on and its rows arrive live), a
// launch on the kept supervisor plays a turn, and once every session there is idle the kept supervisor exits by itself
// and the app moves to a supervisor of its own build, which serves a launch too.
// Across the gap, OX1's negotiation (src/shared/ipc/wire.ts): a peer that lacks a command answers `unknown_command`,
// and one that lacks an event or an object key drops it (the tolerant reader, logged once), refusing nothing else a
// peer of its major sends. So in the update a command the newer build added that the engine host serves answers
// `unknown_command` from the older supervisor and is served once the app has moved, and one main serves answers alike
// whichever supervisor is attached; in both directions neither end logs a refusal of what the other sent. The older app
// cannot name a command it lacks: its preload bridges only its own registry.
// P5 O3-D M6, the probe's rule for `machine`-owned commands (docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md,
// Interfaces §J): since O3-D the spine's commands are `machine`'s, served under the `host` binding by the daemon on the
// daemon shape and by main on the embedded one. In every scene here the attacher's own build serves them, its own
// `mawsd` (this build's on the daemon shape: the keeper's never serves the attacher) or its own main, so their two
// probes compare equal as main's do. A scene whose daemon were not the attacher's build (none today) would compare that
// older daemon's `unknown_command` with the own daemon's answer, as the `engine-host` rule does (`servedByAttacher`).
// The `(pre-O3 app, daemon)` scene asserts the refusal, not a probe.
// P5 O2 M8 (docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M9's two-build check, "this branch's mawsd against that
// build's engine host"): the same crossing with this build on the daemon shape (MAWS_HOST_MODE=daemon), whose private
// `mawsd` is the engine host's client, the peer on the embedded shape's detached supervisor, which every build from
// E10 to O15 M2 has and a build before O2 is limited to. A peer from after O15 M2 has no embedded shape (its app runs on
// `mawsd` whatever MAWS_HOST_MODE says), so both skip for it, saying so: (update) and (downgrade) cross such a peer.
//   (update, daemon)    the peer's app keeps a session on its own supervisor; this build's app attaches on the daemon
//                       shape: its `mawsd` connects to the peer's engine host across the minor, which it serves until
//                       idle (exit-when-idle armed, as E10's replace policy), relays it to the app, and then starts an
//                       engine host of its own build, the same `mawsd` serving both;
//   (downgrade, daemon) this build's app keeps a session under its `mawsd`; the peer's app, launched on the embedded
//                       shape, attaches to that engine host directly, is served as another build and moves to a
//                       supervisor of its own. A peer at or past O2 (wire minor 5) ends `mawsd` as it leaves the daemon
//                       shape, before its hosts start (O3 Decision Log 11 (14)); one before O2 would take the engine
//                       host from `mawsd`, which would exit 0 (residue 38). P5 O3-D M6: the peer's app never says hello
//                       to this build's `mawsd`, so the relay's refusal of an app without `machine.spine` (Interfaces
//                       §L) is not met here; `mawsd`'s exit releases its spine and `spine.lock`, so the peer's own spine
//                       runs alone: one writer, the lock the peer's main's (a peer from O3-A on) or none (a peer before
//                       it, which knows no lock).
// P5 O3-D M6 (acceptance 9; the M6 section's last decision): in `(update, daemon)` the kept engine host is the peer's, a
// build before O3-D whose welcome lists no `host.attachment` while O3-D is not on master. To such a host `mawsd` keeps
// O2's connection per app attachment, so the scene quits this build's app mid-turn and reattaches it while the kept
// host serves: `mawsd`'s link to it is recycled at the departure and at the reattach and is never told the attachment,
// the turn's end, journaled while no app ran, reaches the reattached app and the spine's digest, and its error item is
// still one. Once the kept host is replaced at idle by one of this build, a quit and a reattach cross no new connection:
// the permanent client. A peer whose host lists the capability gets the permanent connection from the start, and the
// pre-O3 peer's run (`--peer <O2-era sha>`) keeps the recycle's checks. What acceptance 9 also names, a bridge request,
// a hold and a remote subscription outstanding at the quit, is not driven here: see the M6 report's residue.
//   (pre-O3 app, daemon) acceptance 11's second half: this build's app leaves its `mawsd` running the spine on a
//                       post-D profile; an O2-era peer's app (before O3-A: no `spine.lock`, no `machine.spine`) is
//                       launched on the daemon shape. It is refused at the relay, `mawsd` yields its spine to it, the
//                       old app finds the index unavailable, and no spine file changes after the yield while it idles.
//                       Run only with such a peer (`--peer <O2-era master sha>`); skipped otherwise.
// P5 O5 M2 (docs/doperpowers/plans/2026-10-31-p5-o5-chromium.md, acceptance 10's artifact page): in (update, daemon) this
// build's app loads an artifact page made in the kept engine host, the peer's: through its own `mawsd`'s artifact
// endpoint when that `mawsd`'s welcome lists `machine.artifacts`, which resolves the URL through the peer's engine host
// (`artifacts.content`, unchanged since P3-A), through main's own handler when it lists it not. A newer app held on an
// older `mawsd` is not staged: the app's build check restarts a private `mawsd` of another build at its first status
// read (src/main/hosts/daemon.ts, watchDaemon), so it serves the app only until then; main reads the welcome at each
// request (src/main/artifacts/index.ts), and its unit test holds that choice.
// P5 O5 M4 (acceptance 10, both directions of the render service): an app of one build on a `mawsd` of the other. A
// private `mawsd` of another build would be restarted by the app's build check at its first status read, so each scene
// runs the other build's `mawsd` as the profile's LaunchAgent (./support/unit-daemon.ts), which the check leaves as it
// is; they load a LaunchAgent, so they run in CI alone, and the gate job sweeps the label prefix at its end.
//   (update, render)    this build's app on the peer's unit `mawsd`, whose welcome lists no `machine.render`: main keeps
//                       today's capture and export services, so an artifact page loads through main's handler, main's
//                       capture renders it, and `artifacts.export`, machine-owned now, is answered in main (the router's
//                       fallback) for the library's Export and with Send to's `dialect`, the peer's `mawsd` rendering
//                       nothing;
//   (downgrade, render) retired at O5's landing 2: the pair it staged, a pre-render peer's app on this build's unit
//                       `mawsd`, is one this build's `mawsd` refuses (D11: every peer before the render service predates
//                       O4), and every later peer renders, so it could only skip. The (pre-O4 app, daemon) scene holds
//                       the refusal; the unit's render seam is held by e2e:daemon-unit and daemon-render.test.ts.
// A session's `artifact_screenshot` and `artifact_export` through either pair is not driven: the unit and render-seam
// unit tests (src/mawsd/daemon-render.test.ts) hold that a post-O5 `mawsd` takes the engine host's requests and posts
// them to no client, and that an older one's are answered by main's listeners (src/main/artifacts/index.ts).
// P5 O4 M4 (docs/doperpowers/plans/2026-10-31-p5-o4-services.md, acceptance 10; D11, D31): route D's sealed grants and
// the connectors left the app for `mawsd` at O4, so a post-O4 `mawsd` refuses the hello of an app whose capabilities
// list `machine.spine` but not `machine.connectors`, on each of its sockets (OX1's exception; D45 for pty-host.sock):
//   (pre-O4 app, daemon) this build's app leaves its `mawsd` running, idle, over a grant it adopted; the peer's app,
//                       from O3-D to before O4 (it lists `machine.spine`, not `machine.connectors`), is launched on the
//                       daemon shape over it. Its three sockets refuse it, naming `machine.connectors`; the refusal says
//                       a session is live (D45), so it shows the update banner; and `mawsd` still exits once idle. What
//                       its build check does, whether a Connectors sheet is reachable in it (D11's residual: a Forget it
//                       could still make by hand), and what follows the idle exit are recorded. Run with
//                       such a peer (the merge-base peer until O4 lands); skipped for an O2-era peer, which the
//                       (pre-O3 app, daemon) scene covers, and for a peer that lists `machine.connectors`.
//   (downgrade, daemon) also carries a grant as a pre-O4 build kept it (format 1, sealed by this build's own
//                       safeStorage under the mock keychain), which the keeper's launch adopts (format 2) before the peer
//                       launches; a pre-O4 peer's sheet lists it as an unreadable row (D11: a downgrade's residual).
//   (update, daemon)    also proves acceptance 3's old-host rule at app level. Both ends' logs say which engine host was
//                       told the connectors are its client's (`host.connectors`): the kept older host's welcome lists it
//                       not, the host of this build lists it. And at each of acceptance 9's two quits, while no app
//                       runs, an agent's dataset refresh is asked through the serving host's dashboard seam: the kept
//                       older host settles it `noClient` (O3-D's rule, the app's attachment), the host that replaced it
//                       at idle hands it to `mawsd`, whose connectors answer it with no app.
// P5 O16 M3c (docs/doperpowers/plans/2026-10-31-p5-o16-holder.md, M3; D9, D11; acceptance 1): every crossing branches on
// `host.holder`. Where both builds list it, the kept engine host is asked to hand over as soon as the other build's
// client (its main, or its `mawsd`) is welcomed: the kept session, on the stub engine under a session host (a replay
// launch survives no handover), is adopted at once by a host of the attacher's build, which serves the app from then on,
// with no banner and no wait for idle (handedOverCrossing). Where either does not (the merge-base peer at O16's landing),
// O3-D's crossing above stands; the first landing after O16 that bumps WIRE_MINOR runs the handover's branch against
// O16's merge as the peer.
// The attention sidebar: (triage, both ways), what the person put away in either build's sidebar, read across the two in
// both directions; its block is at the end of this file, and its rows are in U13a's UC-14 coverage table.
// UX wave U7b: (destinations, both ways), the pages' key and the four retired tab kinds, the same way; its block follows
// (triage, both ways), and its rows are in the same table.
// UX wave U4a: (stage, its message waiting) and (stage, its message taken), a take-back's stage, the one stored value of
// U4a build F can meet; their block is at the end of this file, and their row is in U13a's UC-14 coverage table.
// Board ticket 711: (envelope, to the peer) and (envelope, from the peer), an async ask's answer envelope one build's host
// writes and the other build's window reads; their block is at the end of this file, and their row is in the same table.
// UX wave U10b-4: (space instructions, both ways), a key of the artifact store's `meta` the older builds never read, and
// a draft's chip named for them, read across the two builds in both directions; its block is at the end of this file,
// and its rows are in U13a's UC-14 coverage table (the table's first rows for the artifact store).
// UX wave U6e: (an outside file, both ways) and (outside file, on the peer's daemon), a chosen file outside the session's
// folders across build F and master at U6e's parent pin; their block is at the end of this file, and their row is in
// U13a's UC-14 coverage table.
// UX wave U3b: (a command's output, both ways), a session kept with a slash command's output in its journal, shown by the
// other build's window as the row the build that reads the frames makes; its block is at the end of this file.
// UX wave U6b-2: (file frame, both ways), `files.read`'s `raw` and its answer's `identity` across a daemon of each build;
// its block is at the end of this file, and its row is in U13a's UC-14 coverage table.
// UX wave U6f: (another machine's outside file, the peer as that machine), this build's app reaching a `mawsd` of the
// peer's build as the other machine over RL2; its block is after U6e's, and its row is in U13a's UC-14 coverage table.
// UX wave U5b: (reads, on the peer's daemon), (source control, from the peer), (a commit's comment, to the peer) and (a
// commit's side thread, to the peer), no new stored form: the git reads an older daemon lacks, its acting pane over this
// build's daemon, and a commit's comment in a message's words and a side thread's lineage; their block is at the end of
// this file, and their row is in U13a's UC-14 coverage table.
// Ticket 733a: (composed forms, to the peer), a form's content inside a pasted segment and an attached read's JSON
// inside one, in a session's transcript, drawn by the three older builds and by this one; its block is at the end of this
// file, and its two rows are in U13a's UC-14 coverage table.
// UX wave U2b: (to-human, from the peer) and (to-human, to the peer), the to-human view across the cutover (who draws, the
// launch's reservation, the summaries' switch); their block is at the end of this file, and their rows are in U13a's
// UC-14 coverage table.
// UX wave U6b-4c: (a followed link, both ways), the daemon's records of followed links, a profile file neither older
// build names, across build F and build M; its block is after U6e's, and its row is in U13a's UC-14 coverage table.
// (outside file, on the peer's daemon) gains its step: a link in a Markdown file is followed to the peer's
// `unknown_command`, and the tab shows the first notice.
// Run by `pnpm e2e:cross-build` (MAWS_CROSS_BUILD_E2E=1), which the gate adds to a run whose tree and peer differ in
// WIRE_MINOR (.github/scripts/gate-plan.mjs).
// An equal wire (decision 3475): a change to a stored form alone takes no WIRE_MINOR bump, yet a go-back to the build the
// machines run reads it, so scripts/ci-gate-peer.mjs admits a peer of this build's own wire when it is named with
// --peer-exact beside this group in --gates. No minor is crossed then: the assertions that hold a crossing of one (OX1's
// additive rule, the hello and welcome at each end's minor, the gap's `unknown_command`) are skipped, each said in the
// report as a skipped check naming the wire (skipWireSkew), and everything else runs, the stored forms read both ways first.
import { execFileSync, spawn as spawnChild } from 'node:child_process'; // UX wave U8c-2: git and the index, read as a person would; board ticket 1136: spawn, the peer's desk-web build
import { createHash, randomUUID } from 'node:crypto'; // UX wave U6e: createHash, the files service's content hash
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'; // UX wave U6f: mkdtempSync, realpathSync
import { tmpdir } from 'node:os'; // UX wave U6f: the two-machine scene's scratch
import { basename, dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { chromium, expect, test, type Browser, type Locator, type Page } from '@playwright/test'; // board ticket 1136: chromium, the earlier phone page's browser
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import type { HostStatus } from '@shared/ipc/schema/host';
import { DRAFT_CLAIM, type Draft, type TakeBackMark } from '@shared/ipc/schema/session'; // UX wave U4a: a take-back's stage
import type { CommandInput, CommandResult } from '@shared/ipc/schema';
import { classifyWireChange, type WireManifest } from '@shared/ipc/wire';
import { daemonPaths } from '@shared/daemon/files';
import { RELAY_URL } from '../src/engine-host/launch'; // P5 O7 M9
import { slugOf } from '../src/engine-host/fs/paths'; // UX wave U8c-2: the engine's project folder of a path
import { isolatedGitEnv } from '../test/support/git-env'; // UX wave U8c-2
import { CONNECTORS_CAPABILITY, CONNECTORS_CLIENT_CAPABILITY, HOLDER_CAPABILITY, MACHINE_SPINE_CAPABILITY } from '@shared/host/socket-protocol';
import { DEFAULT_IDLE_EXIT_MS } from '../src/mawsd/clocks';
import { reachMachine } from '../src/mawsd/machine-client';
import { answered, ENGINE_HOST_BROWSER_WORK, SCREENCAST, startPages as startHeadlessPages } from './support/headless-browser'; // P5 O17 M8; M7: the pre-O17 app's cell
import { connectorControl, writeCuaEngine, type ConnectorControl } from '../test/support/cua-engine'; // P5 O17 M7
import { invoke, replaySpec, turnsJournal, value } from './support/c7-replay';
import { AgentSeam, refusalOf } from './support/dashboards'; // UX wave U10b: refusalOf
import { TOOL_ERRORS } from '../src/shared/maws/tools'; // UX wave U10b
import { DATASET, readDataset, SOURCE, writeBoard } from './support/live-data';
import { readSealedText } from './support/connector-direct-checks';
import { expectMockCustody } from './support/connector-direct-oauth';
import { placeholderGrantText, sealWithAppSafeStorage, writeLegacySealed } from './support/connector-oauth';
import { ciRefusal, e2eLabel, runIdOf } from './support/daemon-unit-guard.mjs';
import { installUnitDaemon, type UnitDaemon } from './support/unit-daemon';
import { launchMaws, REPO_ROOT, type MawsLaunch } from './support/launch'; // UX wave U6f: launchMaws, A of the two-machine scene
import { addressed, localRef } from './support/address'; // U13a; UX wave U6e: localRef, a main file tab's machine
import { menu } from './support/menu'; // U13a: Settings and the split
import { activeMainTab, closeSideTab, mainTabById, mainTabs, moveSideTab, openAppDestination, openSurface, pageRegion, pinSurfaceForSessions, sessionCard, sessionCards, sideColumn, sideGroup, sideTab, sideTabNames, settingsDialog, surface /* UX wave U6b-3a */, surfaceRow, unfoldSessionCard } from './support/shell'; // U13a; UX wave U8b: the side column's groups and tabs; UX wave U7b: the page and the dialog; U8c-2: unfoldSessionCard
import { listHeading, newChatIn, openProject, projectLine, showProjectList, showView, sidebarOf, sidebarRow as rowOfThisBuild, waitingRow, waitingRowInEither } from './support/sidebar'; // U13a; UX wave U7a: sidebarOf; UX wave U5b: a new chat, the parent of a side thread
import { answerOf, fitTo, refusedSample, sampleOf, samplesFor, type ProbeAnswer } from './support/cross-build-samples';
import { endProfileProcesses, isAlive } from './support/processes';
import { spineFiles, spineFilesOpen } from '../test/support/spine-files';
import { adoptedOf, attentionOf, eventsOf, firstPrompt /* board ticket 711 */, isRequestRow, isTailItemRow, pendingPermissions, PERMISSION, PROMPT, statusOf, suffix, TAIL_ITEM, tailFixture, untilRequested, withScratch, type JournalRow, type Run, type Scratch } from './support/supervisor-scratch';
import { stubSpec, type StubEngine } from './support/stub-engine'; // P5 O16 M3c
import { askFixture } from './support/maws-tools'; // board ticket 711: the recorded ask with ids the model chose
import { markPixels, minimalPdf } from './support/media-fixtures'; // UX wave U6b-2: the PDF of (file frame, both ways)
import type { Anchor } from '@shared/anchor/anchor'; // UX wave U5b: a comment's anchor on a commit's line
import { commentsMessage, PROMOTION_HEAD, promotionMessage, quotedComment } from '../src/shared/anchor/message'; // UX wave U5b: the text this build writes for a comment; ticket 733a: a promotion
import { PASTED_BLOCK } from '@shared/composer/pasted-content'; // ticket 733a: the engine's frame, as its parser reads it
import { pastedTagId } from '@shared/composer/pasted-framing'; // ticket 733a: a segment's id
import { linkedReadBlock } from '../src/shared/maws/linked-read'; // ticket 733a: an attached read, as this build's host writes it
import { seedTranscript, SideJournal, transcript as transcriptRecords } from './support/side-replay'; // UX wave U5b: a side thread on the replay
import { clickRevealed } from './support/hover'; // UX wave U5b: a line's add control in Review
import { NATIVE_TO_HUMAN_ENV } from '../src/shared/owner/contract'; // UX wave U2b: the advertisement's variable
import { FOLD_SUMMARIES_ENV, FOLD_SUMMARIES_OFF } from '../src/shared/owner/folds'; // UX wave U2b: the summaries' value
import { installToHumanPlugin } from '../test/support/to-human-plugin'; // UX wave U2b: the plugin's style, its installation and its declaration
import { transcriptSeed } from '../test/support/r3-surface'; // UX wave U2b: a transcript of invented rows
import { B_NAME, startRemoteScene, type RemoteScene } from './support/remote-scene'; // UX wave U6f: the peer as the other machine
import { addressOf } from '../src/shared/machine/address'; // UX wave U6f
import { machineProjectId } from '../src/shared/machine/project-ids'; // UX wave U6f: a plain folder's project on B
import type { MachineRef } from '../src/shared/machine/ref'; // UX wave U6f
import type { StoredSpace, StoredSpaces } from '../src/shared/layout/spaces'; // session tabs: what each space is stored as
import { OUTSIDE_ACTS, OUTSIDE_FILES_CAPABILITY } from '../src/shared/files/outside'; // UX wave U6f: the four acts and their capability
import { exchangeJournal } from './support/to-human-replay'; // UX wave U2b: the live launch's turn (the cross-build scenes' fix)
import { zoomOfPage, zoomTo } from './support/zoom'; // UX wave U6b-5b: the window's zoom
import { expectNewChatInFront } from './support/screen-reader-only';
import { FAKE_SMINOS, seedRecord } from '../test/support/sheet-records'; // the question sheet's C9 M7: a record seeded with its files; board ticket 1136: the stand-in door
import { PATHS, PLACED, placedFiles, placedQuestion, SHEET_MEDIA } from '../test/support/sheet-files'; // the question sheet's C9 M7
import { SHEET_WORDS } from '../src/renderer/src/sheet/copy'; // the question sheet's C9 M7: the file part's sentence
import { ATTACHED_PAGE_BYTES } from '../src/shared/attached-files/kinds'; // the question sheet's C9 M7: a page of sheet.file
// Ticket 733a (its document, Design 3): the ids of the pasted segments a text holds, in order. A form composed for the
// main conversation, and a read the host attaches, carry the session's own (`pastedTagId` of its engine id); a thread's
// first message, composed before its session exists, a random one, so a scene reads that id from what was sent.
const segmentIds = (text: string) => [...text.matchAll(PASTED_BLOCK)].map((match) => match[1]!);

const PEER = process.env.MAWS_E2E_PEER_ROOT || null;
test.skip(process.env.MAWS_CROSS_BUILD_E2E !== '1', 'the two-build check runs under pnpm e2e:cross-build (MAWS_CROSS_BUILD_E2E=1)');
test.skip(PEER === null, 'no peer build beside this checkout (MAWS_E2E_PEER_ROOT): the gate builds one for a run whose Peer: trailer names it');

const ROW_MS = '250'; // the kept turn: about 11 s from the prompt to the request, 10 s from the answer to the result
const IDLE_MS = 10_000; // the attaching app's idle time: its sessions on the kept supervisor are released this long after they idle
// P5 O3-D M6 fix round 1 (item 6): on the daemon shape the kept turn ends while no app runs and the app reattaches after
// it, so the kept supervisor must stay that long: its released session would let it exit before the reattach
const REATTACH_IDLE_MS = 30_000;
// P5 O3-D M6: the ceiling on the yield's refusal-to-release, set from its first measured run (cross-build --peer 0c94ece9b,
// run 41036338153, a hosted macos-26: refusal → released 10 ms, the old app's launch → released 967 ms). The refusal and
// the yield are the hello's own synchronous check (spine.lock read, the pid's liveness and start), and an idle spine's
// release is its stores' close (the index's WAL checkpoint, milliseconds); the scene's spine is idle, so a release that
// waited on work in flight (the product's own bound, SPINE_TIMING.yieldSettleMs, 60 s) would itself be the finding.
// 5 s is 500 times the reading, a margin for a loaded Mac's checkpoint and log writes.
const REFUSAL_TO_RELEASE_MS = 5_000;

// ---- the two builds ---------------------------------------------------------------------------------------------------

interface Build {
  label: string;
  root: string | undefined; // launch.ts's `root`: undefined for this checkout
  manifest: WireManifest; // its src/shared/ipc/wire-manifest.json, which its wire.test.ts holds its code to
  mainOnly: Set<string>; // the commands its windows cannot send: its preload bridges only the others
}
const wireOf = (build: Build) => `${build.manifest.major}.${build.manifest.minor}`;
// Whether two builds speak one wire (builds() holds their majors equal), and the report's word for a wire-skew assertion
// skipped for such a pair: skipped, not passed, since it would hold nothing
const sameWire = (a: Build, b: Build) => a.manifest.minor === b.manifest.minor;
const skipWireSkew = (build: Build, check: string) =>
  test.info().annotations.push({ type: 'skipped check', description: `${check}: both builds speak wire ${wireOf(build)} (equal wire: stored forms only), so no minor is crossed` });
type CommandEntry = { owner: string; input: unknown };
const commandOf = (build: Build, name: string) => build.manifest.entries[`commands.${name}`] as CommandEntry | undefined;

function buildAt(root: string, label: string): Build {
  const path = join(root, 'src/shared/ipc/wire-manifest.json');
  if (!existsSync(path)) throw new Error(`${label} at ${root} has no ${path}: a build before protocol 3 has no minor to cross`);
  return { label, root: root === REPO_ROOT ? undefined : root, manifest: JSON.parse(readFileSync(path, 'utf8')) as WireManifest, mainOnly: mainOnlyOf(root) };
}

// Every `mainOnlyCommands` list of a build's src/shared/ipc/names/*.ts (its schema.ts pins them, with the bridged lists,
// to its registry's keys), read from its source with the comments dropped.
function mainOnlyOf(root: string): Set<string> {
  const dir = join(root, 'src/shared/ipc/names');
  const names = new Set<string>();
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
    const source = readFileSync(join(dir, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    for (const [, list] of source.matchAll(/mainOnlyCommands\s*=\s*\[([^\]]*)\]/g)) for (const [, name] of list!.matchAll(/'([^']+)'/g)) names.add(name!);
  }
  if (!names.has('host.configure')) throw new Error(`${dir} names no main-only command the check can read (host.configure is one)`);
  return names;
}

function builds(): { older: Build; newer: Build; here: Build; peer: Build } {
  const here = buildAt(REPO_ROOT, 'this build');
  const peer = buildAt(PEER!, 'the peer');
  expect(peer.manifest.major, `the peer speaks wire ${wireOf(peer)} and this build ${wireOf(here)}: the group checks two builds of one major`).toBe(here.manifest.major);
  const [older, newer] = here.manifest.minor < peer.manifest.minor ? [here, peer] : [peer, here];
  // OX1's rule between the two, as between two minors: within a major nothing may change but additively (a JSON Schema
  // rendering rebased after a zod upgrade reads as breaking here too; such a pair is not one this check can vouch for)
  if (sameWire(older, newer)) skipWireSkew(here, "OX1's additive rule from the older minor to the newer (classifyWireChange)");
  else expect(classifyWireChange(older.manifest, newer.manifest).breaking, `${older.label} (wire ${wireOf(older)}) to ${newer.label} (wire ${wireOf(newer)})`).toEqual([]);
  return { older, newer, here, peer };
}

// ---- the samples (./support/cross-build-samples.ts) ------------------------------------------------------------------

const inputsOf = (s: Scratch) => samplesFor(s.userData);

// ---- one crossing -----------------------------------------------------------------------------------------------------

type Answer = ProbeAnswer;

// Each command `newer` added that its windows can send, invoked from one of `newer`'s app with its sample input.
async function probe(page: Page, newer: Build, older: Build, inputs: Record<string, unknown>): Promise<Map<string, Answer>> {
  const answers = new Map<string, Answer>();
  for (const name of addedCommands(newer, older).filter((name) => !newer.mainOnly.has(name))) {
    const input = name in inputs ? inputs[name] : sampleOf(commandOf(newer, name)!.input);
    answers.set(name, answerOf(await page.evaluate(([n, i]) => window.maws.invoke(n as never, i as never), [name, input] as const), input));
  }
  return answers;
}
const addedCommands = (newer: Build, older: Build) =>
  Object.keys(newer.manifest.entries).filter((key) => key.startsWith('commands.') && !(key in older.manifest.entries)).map((key) => key.slice('commands.'.length));

// A launch from this checkout's defaults, fitted to the build whose app receives it.
async function launchOn(build: Build, page: Page, id: string, replay: string, s: Scratch): Promise<void> {
  const input = fitTo(commandOf(build, 'session.launch')!.input, { spec: replaySpec(id, replay, { cwd: s.repo }) });
  expect(value(await invoke(page, 'session.launch', input as CommandInput<'session.launch'>))).toMatchObject({ status: 'launching' });
  await expect.poll(async () => value(await invoke(page, 'session.status', { appSessionId: id as AppSessionId })).process).toBe('ready');
}
const turnEnded = (page: Page, id: AppSessionId, timeout = 60_000) =>
  expect.poll(async () => (await statusOf(page, id)).turn === null && (await eventsOf(page, id)).some((e) => e.kind === 'turn.ended'), { timeout, message: 'the turn has ended' }).toBe(true);
const banner = (page: Page, text: string | RegExp) => page.locator('[data-banner-host]').getByRole('status').filter({ hasText: text });
// The update banner while a kept supervisor of the other build serves (app/copy.ts, ENGINE_HOST_UPDATE.updated), in either
// build's words: this build's "Updated. Finishes when 1 session goes idle." (the word cut, W27) or a peer's from before
// it, "MAWS was updated. 1 session is still running on the previous version's supervisor; …"
const updatedBanner = (page: Page) => banner(page, /MAWS was updated\. |Updated\. Finishes when /);
const ONE_STILL_RUNNING = /1 session (is still running|goes idle)/;

// What a receiver logs when it refuses what the other build sent (src/main/hosts/supervisor.ts; src/shared/host/runtime.ts
// and socket-server.ts). A key or an event a build lacks is dropped and logged as such (DROPPED), which is no refusal.
// A handler's own output its registry refuses is logged too (`produced an invalid output`): a wire fault either way.
const MAIN_REFUSES = /\[hosts\] (?:dropped a malformed message from engine-host|dropped engine-host's invalid |engine-host answered \S+ with an invalid output|dropped engine-host's response to unknown request)|\[ipc\] \S+ produced an invalid output/;
const HOST_REFUSES = /dropped a malformed message from main|closed the client: |closed a connection: |refused to emit |\[host\] \S+ produced an invalid output/;
const DROPPED = /dropped \S+ from .*, a field this build does not know|dropped engine-host's event \S+: not in this build's event registry/;

// The shape each app runs on: the embedded shape's detached supervisor, or the daemon shape (P5 O2), whose `mawsd` is
// the engine host's client and relays it to the app.
type Shape = 'detached' | 'daemon';
interface Shapes { keeper: Shape; attacher: Shape }
const DAEMON_SHAPE_MINOR = 5; // P5 O2's wire minor: a build at or past it knows the daemon shape, and leaves it on purpose
// P5 O15 M1: (update) and (downgrade) run both builds on the daemon shape
const ON_MAWSD: Shapes = { keeper: 'daemon', attacher: 'daemon' };
const onShape = (shape: Shape) => (st: HostStatus) => shape === 'detached' || st.daemon !== null; // the daemon shape's main also knows its mawsd
// P5 O15 M1: and the attacher's on its own `mawsd`, not the keeper's it met first and had restart (`keeperDaemon`)
const onOwnShape = (shape: Shape, keeperDaemon: number | null) => (st: HostStatus) => onShape(shape)(st) && (shape === 'detached' || st.daemon!.pid !== keeperDaemon);
// P5 O3-D M6: whether a build's engine host serves `host.attachment` (its manifest's capabilities, the union its peers
// list), so a post-D `mawsd` keeps one permanent connection to it rather than O2's per attachment
const hostsAttachment = (build: Build) => build.manifest.capabilities.includes('host.attachment');
// P5 O4 M4: whether a build's engine host keys connector operations and dataset refreshes on a client that lists
// `host.connectors` (Interfaces §D), and whether its app lists `machine.connectors` (an app from O4 on, which obeys
// `mawsd` as the connectors' owner and reads the sealed store's format 2)
const hostsConnectors = (build: Build) => build.manifest.capabilities.includes(CONNECTORS_CAPABILITY);
// P5 O16 M3c: whether a build's engine host hands its sessions over and its clients ask it to (`host.holder`, on the
// engine host's welcome and on the app's and `mawsd`'s hellos alike); a crossing hands over only where both builds do
const holds = (build: Build) => build.manifest.capabilities.includes(HOLDER_CAPABILITY);
const appObeysConnectors = (build: Build) => build.manifest.capabilities.includes(CONNECTORS_CLIENT_CAPABILITY);
// P5 O3-D M6: whether a build's app takes `spine.lock` (O3-A on): one before it runs its spine with no lock at all
const takesSpineLock = (build: Build) => ['src/main/settings/spine-lock.ts', 'src/services/settings/spine-lock.ts'].some((file) => existsSync(join(build.root ?? REPO_ROOT, file)));
// The profile's spine.lock as takeLock writes it, or null when no process holds it
function spineLockOf(userData: string): { pid: number; buildId: string } | null {
  try {
    return JSON.parse(readFileSync(join(userData, 'spine.lock'), 'utf8')) as { pid: number; buildId: string };
  } catch {
    return null;
  }
}
// P5 O3-D M6 (Interfaces §J): who serves a command of `owner` to the attaching app in every scene here: the attacher's
// own build for `main` and `machine` (its main, or its own mawsd on the daemon shape), the attached supervisor for
// `engine-host`. A `machine` command served by a daemon of the other build would take the `engine-host` rule.
const servedByAttacher = (owner: string) => owner !== 'engine-host';
// The connections a supervisor's log shows from one client (a `mawsd`'s pid, as its hello's appPid), counted
const connectsFrom = (log: string, appPid: number) => (log.match(new RegExp(`client connected: appPid ${appPid} `, 'g')) ?? []).length;
// The departures a supervisor's log shows: `client disconnected`, which the socket server of every build from E10 on
// prints when a welcomed client's connection closes (src/shared/host/socket-server.ts, at the O2-era peer 0c94ece9b, the
// merge-base peer and this tree alike), so an older host's own word that its client left
const departuresIn = (log: string) => (log.match(/client disconnected/g) ?? []).length;
// What `mawsd`'s own log says of its link to an engine host (P5 O3-D M6 fix round 1): the capabilities the host's
// latest welcome listed (the transport's `connected to supervisor pid … capabilities […]`, from which `mawsd` chooses
// its permanent link or O2's recycle at each welcome), and the recycles it made (`recycling the connection to pid …`)
function welcomedWith(daemonLog: string, hostPid: number): string[] | null {
  const line = daemonLog.split('\n').filter((l) => l.includes(`connected to supervisor pid ${hostPid} build `)).at(-1);
  const listed = line === undefined ? null : /capabilities \[([^\]]*)\]/.exec(line);
  return listed ? listed[1]!.split(', ').filter(Boolean) : null;
}
// P5 O15 M1: what an app's build check logs as it asks a private `mawsd` of another build to restart (src/main/hosts/daemon.ts,
// watchDaemon; the same words at the merge-base peer)
const restartAsked = (daemonPid: number) => new RegExp(`\\[hosts\\] mawsd pid ${daemonPid} runs build \\S+, this app's is \\S+; asking it to restart`);
const recyclesTo = (daemonLog: string, hostPid: number) => daemonLog.split('\n').filter((l) => l.includes(`recycling the connection to pid ${hostPid}`)).length;

// P5 O4 M4: what a scene adds to a crossing, each answering the lines it records: `keeperReady`, once the keeper's app
// is on its own supervisor, before its session; `attacherMoved`, at the end, the attacher on a supervisor of its build;
// on the daemon attacher's two reattaches (acceptance 9), while no app runs: `awayOnKept`, the kept older engine host
// serving, `awayOnOwn`, the engine host of the attacher's build serving. `env`, added to every launch's.
interface CrossingSteps {
  env?: Record<string, string>;
  keeperReady?(run: Run): Promise<string[]>;
  awayOnKept?(id: AppSessionId): Promise<string[]>; // P5 O17 M8: the kept session's id
  awayOnOwn?(id: AppSessionId): Promise<string[]>;
  attacherMoved?(run: Run): Promise<string[]>;
  // board ticket 421: a check of the attacher's own session service while the kept engine host serves it, after the
  // launch there; its one launch takes the replay journal `kept-host-launch`, after the machine route's. Only the
  // fallback crossing reaches it: a scene that passes it must first skip a crossing that hands over (both list host.holder)
  onKeptHost?(page: Page): Promise<string[]>;
}

// A crossing needs the attacher's engine host to be another build's. Two builds a minor apart always differ there; two
// of one wire may not (a change outside every bundle the engine host takes, a stored form of the renderer's), and the
// attacher's main then meets a host of its own build: matched `same`, served, never handed over or moved. So the scene
// is skipped, saying so, as soon as the attacher names the bundle it would start (host.status's appBuildId).
async function skipOneEngineHost(attaching: Run, keptBuild: string, keeper: Build, attacher: Build): Promise<void> {
  const { appBuildId } = value(await invoke(attaching.page, 'host.status', undefined));
  test.skip(appBuildId === keptBuild, `${keeper.label} (wire ${wireOf(keeper)}) and ${attacher.label} (wire ${wireOf(attacher)}) bundle one engine host, build ${keptBuild}: there is no other build's engine host to attach to`);
}

async function crossing(s: Scratch, keeper: Build, attacher: Build, gap: { newer: Build; older: Build } | null, shapes: Shapes, steps: CrossingSteps = {}): Promise<string[]> {
  if (holds(keeper) && holds(attacher)) {
    // board ticket 421: a check that needs the kept host to serve the attacher never passes unrun across a handover
    expect(steps.onKeptHost, `${keeper.label} and ${attacher.label} hand over: the kept engine host never serves the attacher, so its check cannot run`).toBeUndefined();
    return handedOverCrossing(s, keeper, attacher, shapes, steps); // P5 O16 M3c
  }
  const shapeOf = (shape: Shape) => (shape === 'daemon' ? ' on the daemon shape' : '');
  const said: string[] = [`${keeper.label} (wire ${wireOf(keeper)})${shapeOf(shapes.keeper)} keeps a session; ${attacher.label} (wire ${wireOf(attacher)})${shapeOf(shapes.attacher)} attaches`];
  // an equal wire has no gap to probe: neither build lacks a command of the other's
  const crossesMinor = !sameWire(keeper, attacher);
  if (!crossesMinor && gap) {
    skipWireSkew(keeper, "the gap: the newer build's added commands, unknown_command from the older supervisor");
    said.push('  gap: not probed: the two builds speak one wire');
    gap = null;
  }

  // the keeper: a paced replay kept across a quit, its auto-mode denial and its request still ahead
  const first = await s.launch({ MAWS_HOST_MODE: shapes.keeper, MAWS_E2E_QUIT_ANSWER: 'keep', MAWS_E2E_REPLAY_ROW_MS: ROW_MS, ...steps.env }, keeper.root);
  const own = await s.ready(first.page, onShape(shapes.keeper));
  expect(own, `${keeper.label} on its own supervisor`).toMatchObject({ matches: 'same', supervisor: { buildId: own.appBuildId } });
  const kept = own.supervisor!;
  const keeperDaemon = shapes.keeper === 'daemon' ? own.daemon!.pid : null;
  if (steps.keeperReady) said.push(...(await steps.keeperReady(first)));
  const id = await s.record(first.page);
  const fixture = tailFixture(s.root);
  await launchOn(keeper, first.page, id, fixture, s);
  value(await invoke(first.page, 'session.send', { appSessionId: id, content: PROMPT }));
  await expect.poll(async () => (await eventsOf(first.page, id)).length, { message: 'a few rows have streamed' }).toBeGreaterThan(5);
  expect(first.maws.consoleErrors()).toEqual([]);
  await s.quit(first);
  // P5 O3-D (Q1): a keeper on the daemon shape (this build) is not asked; its sessions outlive the app under its mawsd
  expect(first.quitLines()).toContain(shapes.keeper === 'daemon' ? 'quit-guard: 1 mid-turn, not asked: they outlive the app' : 'quit-guard: 1 mid-turn, auto-answered keep, 1 session kept');
  expect(isAlive(kept.pid), 'the kept supervisor outlives its app').toBe(true);
  if (keeperDaemon !== null) expect(isAlive(keeperDaemon), 'the keeper’s mawsd serves its kept session').toBe(true);
  const atQuit = s.journal(id);
  const seqAtQuit = Math.max(...atQuit.map((r) => r.seq));
  expect(atQuit.filter((r) => isTailItemRow(r) || isRequestRow(r)), 'the denial and the request come after the app has exited').toEqual([]);
  await expect.poll(() => s.journal(id).some(isRequestRow), { timeout: 30_000, message: 'the request reaches the journal while no app runs' }).toBe(true);

  // the other build's app attaches, and is served as another build until the kept sessions are idle
  const idleMs = shapes.attacher === 'daemon' ? REATTACH_IDLE_MS : IDLE_MS;
  // P5 O7 M9: the journal the service's legacy launch on the older host plays (its replay seam hands it to that start)
  const legacyRoute = routesMachine(attacher) && !routesMachine(keeper) ? turnsJournal(s.root, 'machine-legacy', 1) : null;
  // board ticket 421: the journal of the one launch `steps.onKeptHost` makes through the service, played after the above
  const keptHostLaunch = steps.onKeptHost ? turnsJournal(s.root, 'kept-host-launch', 1) : null;
  const replays = [legacyRoute, keptHostLaunch].filter((journal) => journal !== null);
  const attach = () => s.launch({ MAWS_HOST_MODE: shapes.attacher, MAWS_E2E_SUPERVISOR_IDLE_MS: String(idleMs), ...(replays.length > 0 && { MAWS_E2E_REPLAY_FIXTURES: replays.join(',') }), ...steps.env }, attacher.root);
  let second = await attach();
  await skipOneEngineHost(second, kept.buildId, keeper, attacher);
  const attacherRuns: Run[] = [second]; // P5 O3-D M6: the attacher's launches (acceptance 9 quits and reattaches it)
  const served = await s.ready(second.page, (st) => st.supervisor!.exitWhenIdle && onOwnShape(shapes.attacher, keeperDaemon)(st));
  expect(served, `${attacher.label} served by ${keeper.label}'s supervisor`).toMatchObject({ matches: 'build', supervisor: { pid: kept.pid, buildId: kept.buildId, liveSessions: 1, exitWhenIdle: true } });
  const build = served.appBuildId;
  expect(build, 'two builds').not.toBe(kept.buildId);
  await expect(updatedBanner(second.page)).toContainText(ONE_STILL_RUNNING);
  // UX wave U1a (§F): the signal that keeps a plan's mode away under an engine host of another build, as the window
  // holds it: attached, the engine host's wire fingerprint is the kept build's and not this app's, wherever the two
  // builds' registries differ; once the app has moved to a supervisor of its own build, the two are equal (below)
  const registriesDiffer = !isDeepStrictEqual(keeper.manifest.entries, attacher.manifest.entries);
  if (registriesDiffer) expect(served.supervisor!.wire, "attached: the kept engine host's wire fingerprint, not the app's").not.toBe(served.appWire);
  said.push(`  plan-mode gate: supervisor.wire ${served.supervisor!.wire === served.appWire ? 'equals' : 'differs from'} appWire while attached${registriesDiffer ? '' : ' (the registries are equal)'}`);
  // the hello across the minor, as each end logged it; on the daemon shape the engine host's client is `mawsd`, which
  // says this build's engine-host build and wire, and the app's main reads the welcome `mawsd` reflects from upstream
  const attacherDaemon = shapes.attacher === 'daemon' ? served.daemon!.pid : null;
  const hello = `client connected: appPid ${attacherDaemon ?? second.child.pid} build ${build} wire ${wireOf(attacher)} capabilities [`;
  const welcome = `connected to supervisor pid ${kept.pid} build ${kept.buildId} wire ${wireOf(keeper)} capabilities [`;
  if (crossesMinor) {
    expect(s.log(), `host.log: the attaching ${attacherDaemon === null ? 'app' : 'app’s mawsd'}'s hello, at its own minor`).toContain(hello);
    expect(second.output(), "the attaching app's main: the welcome, at the supervisor's minor").toContain(welcome);
    if (attacherDaemon !== null) expect(s.daemonLog(), "mawsd's log: the upstream's welcome, at the supervisor's minor").toContain(welcome);
    said.push(`  hello: ${hello}…`, `  welcome: ${welcome}…`);
  } else {
    skipWireSkew(keeper, "the hello and the welcome across the minor, each at its end's wire (host.log, the attaching app's main, mawsd's log)");
    said.push('  hello, welcome: not checked across a minor: the two builds speak one wire');
  }
  if (keeperDaemon !== null) {
    // How the keeper's `mawsd` goes depends on the attacher's build and shape. On the daemon shape (P5 O15 M1) its build
    // check asks that `mawsd`, of another build, to restart, and its own serves the kept engine host. One that knows the
    // daemon shape (P5 O2, wire minor 5) launched embedded leaves it on purpose: on a profile with a `mawsd`, it ends that
    // `mawsd` before its own hosts start (src/main/hosts/daemon.ts, prepareShape and leaveDaemonShape), and the kept
    // engine host runs on. One from before O2 takes the engine host from the `mawsd`, which stops reaching it and exits 0
    // (residue 38).
    const leaves = attacher.manifest.minor >= DAEMON_SHAPE_MINOR;
    await expect.poll(() => isAlive(keeperDaemon), { timeout: 15_000, message: 'the keeper’s mawsd exits once the engine host is taken' }).toBe(false);
    if (shapes.attacher === 'daemon') {
      expect(second.output(), `${attacher.label}'s main asks the keeper's mawsd, of another build, to restart`).toMatch(restartAsked(keeperDaemon));
      said.push(`  mawsd pid ${keeperDaemon} exited: ${attacher.label}'s app had it restart onto its own build, pid ${attacherDaemon}`);
    } else if (leaves) {
      expect(second.output(), `${attacher.label}'s main ends the profile's mawsd as it leaves the daemon shape`).toContain(`[hosts] ending mawsd, pid ${keeperDaemon}, as the profile leaves the daemon shape`);
      expect(s.daemonLog(), 'mawsd says why it left').toContain('exiting (signal)');
      said.push(`  mawsd pid ${keeperDaemon} exited: ${attacher.label}'s app ended it, leaving the daemon shape`);
      // P5 O3-D M6 (§2's one writer across the downgrade): mawsd's exit gave up its spine and spine.lock, so the peer's
      // own spine runs alone, the lock its main's (a peer from O3-A on) or no lock (a peer before O3-A, which knows none)
      const lock = spineLockOf(s.userData);
      if (takesSpineLock(attacher)) expect(lock?.pid, `${attacher.label}'s main holds spine.lock, mawsd having given it up`).toBe(second.child.pid);
      else expect(lock, `no spine.lock: mawsd gave it up and ${attacher.label} knows none`).toBeNull();
      said.push(`  spine.lock: ${lock === null ? 'none' : `pid ${lock.pid} (${attacher.label}'s main)`}`);
    } else {
      expect(s.daemonLog(), 'mawsd says why it left').toContain('the engine-host was taken by another client; exiting');
      said.push(`  mawsd pid ${keeperDaemon} exited: the engine host was taken by ${attacher.label}'s app`);
    }
  }

  // the tail: what the kept supervisor journaled while no app ran reaches this main, its live derivation included
  const atAttach = await eventsOf(second.page, id);
  const seqOf = (e: SessionEvent) => Number(suffix(e.id).split(':')[0]);
  expect(atAttach.filter((e) => seqOf(e) > seqAtQuit).length, 'events from rows journaled after the keeper had exited').toBeGreaterThan(0);
  const denial = atAttach.find((e) => e.kind === 'tool.result' && e.denial === 'automode-unavailable');
  expect(denial && seqOf(denial), 'the denial was journaled after the keeper had exited').toBeGreaterThan(seqAtQuit);
  // P5 O3-D M6 (the architect's ruling; O3 Decision Log 5(1)): on a pre-A attacher after this build's mawsd held the
  // stream, the denial's item is the one gap of the downgrade. mawsd, the engine host's permanent client while no app
  // ran, took the tail (the host's connect burst sends only what no client has received, src/engine-host/session-stream.ts
  // `republish`) and its spine derived the item into the index at 14, which a pre-A app cannot read (its 13): so neither
  // the item nor the events reach the old app. Every other check of the scene runs. Without the daemon no client takes
  // the tail while away, and the burst brings it to the old app, which derives the item live.
  const derivedUnreadable = shapes.keeper === 'daemon' && !takesSpineLock(attacher);
  if (derivedUnreadable) {
    test.info().annotations.push({ type: 'skipped check', description: `the denial's Needs-you item, derived from the tail: ${attacher.label} (wire ${wireOf(attacher)}) is from before O3-A; this build's mawsd took the tail while away and derived the item into the index at 14, which it cannot read (O3 DL 5(1))` });
    said.push(`  tail: the denial's Needs-you item not checked: ${attacher.label} is from before O3-A and cannot read the index at 14 where mawsd derived it (O3 DL 5(1))`);
  } else {
    await expect.poll(async () => (await attentionOf(second.page, id, 'auto_mode_unavailable')).map((i) => i.summary), { message: 'the denial’s Needs-you item, derived from the tail' }).toEqual([TAIL_ITEM]);
  }
  await expect.poll(async () => (await pendingPermissions(second.page, id)).length, { message: 'the request raised while away' }).toBe(1);
  said.push(`  tail: ${atAttach.filter((e) => seqOf(e) > seqAtQuit).length} events journaled after the keeper's quit; ${derivedUnreadable ? "the request's item" : "the denial's item and the request's"} reached main`);

  // P5 O5 M2: an artifact page of the kept engine host, loaded by this build's app on the daemon shape
  if (attacherDaemon !== null) said.push(await artifactPage(s, second, attacher.label, servesArtifacts(attacher)));

  // across the gap: the newer build's commands, as the older supervisor answers them
  const before = gap ? await probe(second.page, gap.newer, gap.older, inputsOf(s)) : null;

  // a launch on the kept supervisor plays a turn
  const launched = `xb-launch-${Date.now()}` as AppSessionId;
  await launchOn(attacher, second.page, launched, turnsJournal(s.root, 'launch', 1), s);
  value(await invoke(second.page, 'session.send', { appSessionId: launched, content: 'turn 1' }));
  await turnEnded(second.page, launched, 30_000);
  await s.ready(second.page, (st) => st.supervisor!.pid === kept.pid && st.supervisor!.liveSessions === 2); // the launch ran on the kept supervisor
  if (legacyRoute !== null) said.push(...(await machineRouteOnOlderHost(s, second.page, keeper))); // P5 O7 M9
  if (steps.onKeptHost) said.push(...(await steps.onKeptHost(second.page))); // board ticket 421

  // the kept request answered through this app: the kept supervisor plays on, its rows arriving live
  await second.page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __xb: string[] }).__xb = seen;
    window.maws.on('session.eventBatch', (batch) => seen.push(...batch.events.map((e) => `${batch.appSessionId}|${e.id}`)));
  });
  const requested = atAttach.find((e) => e.kind === 'permission.requested') as Extract<SessionEvent, { kind: 'permission.requested' }>;
  value(await invoke(second.page, 'session.answer', { appSessionId: id, requestId: requested.requestId, answer: { kind: 'permission', decision: 'allow', scope: 'once' } }));
  const arrived = () => second.page.evaluate((id) => (window as unknown as { __xb: string[] }).__xb.filter((k) => k.startsWith(`${id}|`)).length, id);
  await expect.poll(arrived, { message: 'rows arrive live after the answer' }).toBeGreaterThan(5);
  const live = await arrived();
  // P5 O3-D M6 (acceptance 9): this build's app quits mid-turn and reattaches while the kept, older engine host serves
  if (attacherDaemon !== null) second = await quitAndReattach(s, second, attach, attacherRuns, { kept, daemon: attacherDaemon, id, capable: hostsAttachment(keeper), connectors: hostsConnectors(keeper), away: steps.awayOnKept, said });
  await turnEnded(second.page, id);
  said.push(`  served: a launch played its turn on the kept supervisor; the kept turn played on after this app's answer, ${live} rows live`);

  // the move: once both sessions are idle they are released, the kept supervisor exits, and the app starts its own
  const moved = await s.ready(second.page, (st) => st.supervisor!.pid !== kept.pid && onShape(shapes.attacher)(st), idleMs + 45_000);
  expect(moved, `${attacher.label} on a supervisor of its own build`).toMatchObject({ matches: 'same', supervisor: { buildId: build, exitWhenIdle: false } });
  expect(moved.supervisor!.wire, "moved (U1a §F): the engine host's wire fingerprint is the app's").toBe(moved.appWire);
  if (attacherDaemon !== null) expect(moved.daemon!.pid, 'the same mawsd serves the new engine host').toBe(attacherDaemon);
  await expect.poll(() => isAlive(kept.pid), { timeout: 10_000, message: 'the kept supervisor is gone' }).toBe(false);
  expect(s.lock(), 'the lock names the new supervisor').toMatchObject({ pid: moved.supervisor!.pid, buildId: build });
  expect(s.log(), 'the kept supervisor exited by itself once idle').toContain('exiting (exitWhenIdle)');
  expect(second.output()).toContain(`connected to supervisor pid ${moved.supervisor!.pid} build ${build} wire ${wireOf(attacher)} capabilities [`);
  await expect(updatedBanner(second.page)).toHaveCount(0);
  const afterMove = `xb-after-${Date.now()}` as AppSessionId;
  await launchOn(attacher, second.page, afterMove, join(REPO_ROOT, PERMISSION), s);
  said.push(`  moved: supervisor pid ${kept.pid} (build ${kept.buildId}) exited when idle; pid ${moved.supervisor!.pid} (build ${build}) serves a launch`);
  // P5 O3-D M6 (acceptance 9): the engine host of this build, which lists host.attachment, has mawsd's permanent client
  if (attacherDaemon !== null) second = await permanentAcrossReattach(s, second, attach, attacherRuns, { host: moved.supervisor!.pid, daemon: attacherDaemon, id: afterMove, connectors: hostsConnectors(attacher), away: steps.awayOnOwn, said });

  // across the gap, against what the newer build's own supervisor answers
  if (gap && before) {
    const after = await probe(second.page, gap.newer, gap.older, inputsOf(s));
    for (const [name, onOlder] of before) {
      const onOwn = after.get(name)!;
      const { owner } = commandOf(gap.newer, name)!;
      expect(!refusedSample(onOwn), `${name}: its sample input is refused (${onOwn.ok ? '' : onOwn.message}); give it one in e2e/support/cross-build-samples.ts (INPUTS, or samplesFor for one naming a scratch path)`).toBe(true);
      if (!servedByAttacher(owner)) {
        expect(onOwn, `${name} is served by its own build's supervisor`).not.toMatchObject({ ok: false, code: 'unknown_command' });
        expect(onOlder, `${name}, which the older supervisor lacks`).toMatchObject({ ok: false, code: 'unknown_command' });
        said.push(`  gap: ${name} (${owner}) answers unknown_command from the older supervisor and ${onOwn.ok ? 'ok' : onOwn.code} from its own`);
      } else {
        expect(onOlder, `${name} (owner ${owner}) answers alike whichever supervisor is attached: the attacher's own build serves it`).toEqual(onOwn);
        said.push(`  gap: ${name} (${owner}) answers ${onOwn.ok ? 'ok' : onOwn.code} on either supervisor, served by ${attacher.label}'s own ${owner === 'machine' && shapes.attacher === 'daemon' ? 'mawsd' : 'main'}`);
      }
    }
    for (const name of addedCommands(gap.newer, gap.older).filter((name) => gap.newer.mainOnly.has(name))) said.push(`  gap: ${name} is main-only, out of a window's reach; the scenes' own traffic is its check`);
    if (addedCommands(gap.newer, gap.older).length === 0) said.push(`  gap: ${gap.newer.label} adds no command to ${gap.older.label}'s wire`);
  }

  // neither end refused what the other build sent; what either dropped as unknown is named
  const appLines = attacherRuns.flatMap((run) => run.output().split('\n'));
  const hostLines = s.log().split('\n');
  expect(appLines.filter((l) => MAIN_REFUSES.test(l)), `${attacher.label}'s main refuses nothing ${keeper.label}'s supervisor sent`).toEqual([]);
  expect(hostLines.filter((l) => HOST_REFUSES.test(l)), 'neither supervisor refuses what the other build sent').toEqual([]);
  // `mawsd` forwards raw, so it has nothing of the other build's to refuse; its log is read for the record, not held to
  // the pattern, since it also closes its own machine.sock probes
  const daemonLines = s.daemonLog().split('\n');
  if (shapes.keeper === 'daemon' || shapes.attacher === 'daemon') said.push(`  mawsd's log: ${daemonLines.filter((l) => HOST_REFUSES.test(l)).length} lines of the refusal pattern${daemonLines.filter((l) => HOST_REFUSES.test(l)).map((l) => ` | ${l.trim()}`).join('')}`);
  const dropped = [...appLines, ...hostLines, ...daemonLines].filter((l) => DROPPED.test(l));
  said.push(dropped.length === 0 ? '  dropped: nothing, at either end' : `  dropped (the tolerant reader): ${dropped.map((l) => l.trim()).join(' | ')}`);
  for (const run of attacherRuns) expect(run.maws.consoleErrors()).toEqual([]);
  if (steps.attacherMoved) said.push(...(await steps.attacherMoved(second)));
  return said;
}

// P5 O16 M3c (M3; D9, D11, D40): the crossing where both builds list `host.holder`. The keeper's session is a stub launch
// under a session host, kept across the quit as above; the attacher's client is welcomed by the kept host, finds another
// build that hands over, and asks it to at once, so the kept host drains, detaches the session and exits, and a host of
// the attacher's build, started by that client, adopts it and serves the app from the start: no banner, no exit armed
// for idle, the session live with the same engine process. What the older supervisor would have answered across the gap
// is not probed (it never serves the app), nor acceptance 9's reattach to it; the permanent link to the attacher's own
// host is, as in the crossing above.
async function handedOverCrossing(s: Scratch, keeper: Build, attacher: Build, shapes: Shapes, steps: CrossingSteps): Promise<string[]> {
  const shapeOf = (shape: Shape) => (shape === 'daemon' ? ' on the daemon shape' : '');
  const said: string[] = [`${keeper.label} (wire ${wireOf(keeper)})${shapeOf(shapes.keeper)} keeps a session; ${attacher.label} (wire ${wireOf(attacher)})${shapeOf(shapes.attacher)} attaches; both list ${HOLDER_CAPABILITY}: the handover`];
  const stub = s.useStub({ rowMs: Number(ROW_MS) });

  // the keeper: a paced stub launch kept across a quit, its auto-mode denial and its request still ahead
  const first = await s.launch({ MAWS_HOST_MODE: shapes.keeper, MAWS_E2E_QUIT_ANSWER: 'keep', MAWS_E2E_REPLAY_ROW_MS: ROW_MS, ...steps.env }, keeper.root);
  const own = await s.ready(first.page, onShape(shapes.keeper));
  expect(own, `${keeper.label} on its own supervisor`).toMatchObject({ matches: 'same', supervisor: { buildId: own.appBuildId } });
  const kept = own.supervisor!;
  const keeperDaemon = shapes.keeper === 'daemon' ? own.daemon!.pid : null;
  if (steps.keeperReady) said.push(...(await steps.keeperReady(first)));
  const id = await s.record(first.page);
  const input = fitTo(commandOf(keeper, 'session.launch')!.input, { spec: stubSpec(stub, id, tailFixture(s.root), { cwd: s.repo }) });
  expect(value(await invoke(first.page, 'session.launch', input as CommandInput<'session.launch'>))).toMatchObject({ status: 'launching' });
  await expect.poll(async () => (await statusOf(first.page, id)).process).toBe('ready');
  value(await invoke(first.page, 'session.send', { appSessionId: id, content: PROMPT }));
  await expect.poll(async () => (await eventsOf(first.page, id)).length, { message: 'a few rows have streamed' }).toBeGreaterThan(5);
  const engine = (await statusOf(first.page, id)).pid;
  expect(engine, 'the kept session runs a process (the stub, under a session host)').not.toBeNull();
  expect(first.maws.consoleErrors()).toEqual([]);
  await s.quit(first);
  expect(first.quitLines()).toContain(shapes.keeper === 'daemon' ? 'quit-guard: 1 mid-turn, not asked: they outlive the app' : 'quit-guard: 1 mid-turn, auto-answered keep, 1 session kept');
  expect(isAlive(kept.pid), 'the kept supervisor outlives its app').toBe(true);
  const seqAtQuit = Math.max(...s.journal(id).map((r) => r.seq));
  await expect.poll(() => s.journal(id).some(isRequestRow), { timeout: 30_000, message: 'the request reaches the journal while no app runs' }).toBe(true);

  // the other build's app attaches: its client asks the kept host to hand over, and a host of its own build adopts
  const attach = () => s.launch({ MAWS_HOST_MODE: shapes.attacher, MAWS_E2E_SUPERVISOR_IDLE_MS: String(shapes.attacher === 'daemon' ? REATTACH_IDLE_MS : IDLE_MS), ...steps.env }, attacher.root);
  let second = await attach();
  await skipOneEngineHost(second, kept.buildId, keeper, attacher);
  const attacherRuns: Run[] = [second];
  const served = await s.ready(second.page, (st) => st.supervisor!.pid !== kept.pid && onOwnShape(shapes.attacher, keeperDaemon)(st), 90_000);
  const build = served.appBuildId;
  expect(build, 'two builds').not.toBe(kept.buildId);
  expect(served, `${attacher.label} on a supervisor of its own build at once`).toMatchObject({ matches: 'same', supervisor: { buildId: build, exitWhenIdle: false } });
  await expect.poll(() => isAlive(kept.pid), { timeout: 15_000, message: 'the kept supervisor is gone' }).toBe(false);
  const attacherDaemon = shapes.attacher === 'daemon' ? served.daemon!.pid : null;
  const hello = `client connected: appPid ${attacherDaemon ?? second.child.pid} build ${build} wire ${wireOf(attacher)} capabilities [`;
  if (sameWire(keeper, attacher)) skipWireSkew(keeper, "the hello to the kept host across the minor, at the attacher's wire (host.log)");
  else expect(s.log(), `host.log: the attaching ${attacherDaemon === null ? 'app' : 'app’s mawsd'}'s hello to the kept host, at its own minor`).toContain(hello);
  expect(s.log(), 'host.log: the kept host handed over').toContain('exiting (handover)');
  await expect(updatedBanner(second.page), 'no banner: the kept host hands over, never waits for idle (P5 O16 M3c fix wave 2: served at most until its first quiet status)').toHaveCount(0);
  if (keeperDaemon !== null) {
    await expect.poll(() => isAlive(keeperDaemon), { timeout: 15_000, message: 'the keeper’s mawsd exits once the engine host is taken' }).toBe(false);
    if (shapes.attacher === 'daemon') expect(second.output(), `${attacher.label}'s main asks the keeper's mawsd, of another build, to restart`).toMatch(restartAsked(keeperDaemon)); // P5 O15 M1
    else expect(second.output(), `${attacher.label}'s main ends the profile's mawsd as it leaves the daemon shape`).toContain(`[hosts] ending mawsd, pid ${keeperDaemon}, as the profile leaves the daemon shape`);
  }
  await expect.poll(() => adoptedOf(second.page, id), { timeout: 60_000, message: 'the kept session adopted' }).toBe(true);
  expect((await statusOf(second.page, id)).pid, 'the same engine process').toBe(engine);
  said.push(`  hello: ${hello}…`, `  handed over: supervisor pid ${kept.pid} (build ${kept.buildId}) exited by the handover; pid ${served.supervisor!.pid} (build ${build}) adopted the session (engine pid ${engine})`);

  // the tail: what was journaled while no app ran reaches this main, its live derivation included
  const atAttach = await eventsOf(second.page, id);
  const seqOf = (e: SessionEvent) => Number(suffix(e.id).split(':')[0]);
  expect(atAttach.filter((e) => seqOf(e) > seqAtQuit).length, 'events from rows journaled after the keeper had exited').toBeGreaterThan(0);
  await expect.poll(async () => (await attentionOf(second.page, id, 'auto_mode_unavailable')).map((i) => i.summary), { message: 'the denial’s Needs-you item, derived from the tail' }).toEqual([TAIL_ITEM]);
  await expect.poll(async () => (await pendingPermissions(second.page, id)).length, { message: 'the request raised while away, once' }).toBe(1);
  if (attacherDaemon !== null) said.push(await artifactPage(s, second, attacher.label, servesArtifacts(attacher)));
  said.push('  gap: not probed: the older supervisor never served this app (its session was handed over at the attach)');
  // P5 O7 M9: likewise the machine route on an older engine host (machineRouteOnOlderHost), which a peer from before
  // host.holder reaches
  if (routesMachine(attacher) && !routesMachine(keeper)) said.push(`  machine route on ${keeper.label}'s engine host: not driven, it never served this app (a peer before host.holder drives it)`);

  // a launch on the successor plays a turn; the kept request answered there, the adopted session plays on
  const launched = `xb-launch-${Date.now()}` as AppSessionId;
  await launchOn(attacher, second.page, launched, turnsJournal(s.root, 'launch', 1), s);
  value(await invoke(second.page, 'session.send', { appSessionId: launched, content: 'turn 1' }));
  await turnEnded(second.page, launched, 30_000);
  const requested = (await eventsOf(second.page, id)).find((e) => e.kind === 'permission.requested') as Extract<SessionEvent, { kind: 'permission.requested' }>;
  value(await invoke(second.page, 'session.answer', { appSessionId: id, requestId: requested.requestId, answer: { kind: 'permission', decision: 'allow', scope: 'once' } }));
  await turnEnded(second.page, id);
  expect(s.journal(id).filter((r) => r.direction === 'out' && r.frame.type === 'user'), 'the prompt was written once').toHaveLength(1);
  said.push('  served: the adopted session played its turn to the end on the successor; a launch played its turn there too');
  const afterMove = `xb-after-${Date.now()}` as AppSessionId;
  await launchOn(attacher, second.page, afterMove, join(REPO_ROOT, PERMISSION), s);
  if (attacherDaemon !== null) second = await permanentAcrossReattach(s, second, attach, attacherRuns, { host: served.supervisor!.pid, daemon: attacherDaemon, id: afterMove, connectors: hostsConnectors(attacher), away: steps.awayOnOwn, said });

  // neither end refused what the other build sent; what either dropped as unknown is named
  const appLines = attacherRuns.flatMap((run) => run.output().split('\n'));
  expect(appLines.filter((l) => MAIN_REFUSES.test(l)), `${attacher.label}'s main refuses nothing ${keeper.label}'s supervisor sent`).toEqual([]);
  expect(s.log().split('\n').filter((l) => HOST_REFUSES.test(l)), 'neither supervisor refuses what the other build sent').toEqual([]);
  const dropped = [...appLines, ...s.log().split('\n'), ...s.daemonLog().split('\n')].filter((l) => DROPPED.test(l));
  said.push(dropped.length === 0 ? '  dropped: nothing, at either end' : `  dropped (the tolerant reader): ${dropped.map((l) => l.trim()).join(' | ')}`);
  for (const run of attacherRuns) expect(run.maws.consoleErrors()).toEqual([]);
  if (steps.attacherMoved) said.push(...(await steps.attacherMoved(second)));
  return said;
}

// P5 O3-D M6 (acceptance 9; §8 of O3's design): this build's app, attached through its `mawsd` to the kept engine host,
// quits mid-turn and reattaches while that host serves. To a host whose welcome lists no `host.attachment` (a build
// before O3-D, kept across the update) `mawsd` keeps O2's connection per attachment: its link is recycled at the
// departure and at the reattach (a new connection in the host's log each time) and the host is never sent the signal
// (it knows no such command and would answer `unknown_command`, which `mawsd` logs as `failed`). To a host that lists
// it, neither: one permanent connection. Either way the turn plays on while no app runs, and its end reaches the
// reattached app's status and the spine's digest (O2's burst on a recycled link, or the front's follow from the app's
// cursor), and the session's auto-mode denial is still one Needs-you item.
// Fix round 1 (the architect's ruling): M3's unit tests prove the outstanding-at-quit items (a bridge request, a hold, a
// remote subscription) against a fake older host; this scene ties that fake to the real one, each end in its own words.
// `mawsd`'s log: the kept host's welcome it chose its path from (no host.attachment listed), its recycles at the
// departure and at the reattach, and no host.attachment sent. The older host's log: its client leaving at the quit
// (`client disconnected`, which O2-era and current hosts both print) and a fresh one coming.
async function quitAndReattach(s: Scratch, run: Run, attach: () => Promise<Run>, runs: Run[], o: { kept: { pid: number }; daemon: number; id: AppSessionId; capable: boolean; connectors: boolean; away?: (id: AppSessionId) => Promise<string[]>; said: string[] }): Promise<Run> {
  const before = connectsFrom(s.log(), o.daemon);
  const leftBefore = departuresIn(s.log());
  const recycledBefore = recyclesTo(s.daemonLog(), o.kept.pid);
  const listed = welcomedWith(s.daemonLog(), o.kept.pid);
  expect(listed, `mawsd’s log: the kept host’s welcome (pid ${o.kept.pid})`).not.toBeNull();
  expect(listed!.includes('host.attachment'), `mawsd’s log: the kept host’s welcome ${o.capable ? 'lists' : 'lists no'} host.attachment, so mawsd ${o.capable ? 'keeps a permanent link' : 'takes O2’s recycle'}`).toBe(o.capable);
  // P5 O4 M4 (acceptance 3's old-host rule, D10): a kept host from before O4 lists no host.connectors, so it keys its
  // connector operations and dataset refreshes on the app's attachment, as at O3-D, until it is replaced at idle
  expect(listed!.includes(CONNECTORS_CAPABILITY), `mawsd’s log: the kept host’s welcome ${o.connectors ? 'lists' : 'lists no'} ${CONNECTORS_CAPABILITY}`).toBe(o.connectors);
  o.said.push(`  ${CONNECTORS_CAPABILITY} (acceptance 3's old-host rule): the kept host's welcome ${o.connectors ? 'lists it: its refreshes key on mawsd’s connection' : 'lists it not: its refreshes keep the app’s attachment until it is replaced at idle'}`);
  const lastSeq = () => Math.max(0, ...s.journal(o.id).map((r) => r.seq));
  await s.quit(run);
  expect(run.quitLines().filter((line) => line.startsWith('quit-guard: ')), 'the daemon shape asks nothing at quit (Q1)').toEqual([expect.stringMatching(/not asked: they outlive the app$/)]);
  const awayFrom = lastSeq();
  await expect.poll(lastSeq, { timeout: 30_000, message: 'the turn journals rows while no app runs' }).toBeGreaterThan(awayFrom);
  if (!o.capable) {
    await expect.poll(() => recyclesTo(s.daemonLog(), o.kept.pid), { timeout: 15_000, message: 'mawsd’s log: it recycles its link to the older host at the departure' }).toBeGreaterThan(recycledBefore);
    await expect.poll(() => departuresIn(s.log()), { timeout: 15_000, message: 'the older host’s log: its client left at the quit (client disconnected)' }).toBeGreaterThan(leftBefore);
    await expect.poll(() => connectsFrom(s.log(), o.daemon), { timeout: 15_000, message: 'the older host’s log: mawsd connects afresh after the departure' }).toBeGreaterThan(before);
  }
  // the turn ends while no app runs (fix round 1, item 6): what the reattach recovers is then known, the end included
  const endRow = () => s.journal(o.id).find((r) => r.seq > awayFrom && r.direction === 'in' && r.frame.type === 'result');
  await expect.poll(() => endRow() !== undefined, { timeout: 30_000, message: 'the turn ends while no app runs' }).toBe(true);
  if (o.away) o.said.push(...(await o.away(o.id))); // P5 O4 M4: the kept older host serving, no app
  const departed = connectsFrom(s.log(), o.daemon);
  const leftAway = departuresIn(s.log());
  const recycledAway = recyclesTo(s.daemonLog(), o.kept.pid);
  const atReattach = lastSeq();
  const next = await attach();
  runs.push(next);
  await s.ready(next.page, (st) => st.supervisor!.pid === o.kept.pid && st.daemon?.pid === o.daemon);
  if (o.capable) {
    expect(connectsFrom(s.log(), o.daemon), 'the permanent client: no new connection across the quit and the reattach').toBe(before);
    expect(departuresIn(s.log()), 'the permanent client: the host saw no client leave').toBe(leftBefore);
    expect(recyclesTo(s.daemonLog(), o.kept.pid), 'mawsd’s log: a permanent link is not recycled').toBe(recycledBefore);
  } else {
    await expect.poll(() => recyclesTo(s.daemonLog(), o.kept.pid), { timeout: 15_000, message: 'mawsd’s log: it recycles its link to the older host at the reattach' }).toBeGreaterThan(recycledAway);
    await expect.poll(() => departuresIn(s.log()), { timeout: 15_000, message: 'the older host’s log: the link it served while no app ran left at the reattach' }).toBeGreaterThan(leftAway);
    await expect.poll(() => connectsFrom(s.log(), o.daemon), { timeout: 15_000, message: 'the older host’s log: mawsd connects afresh at the reattach' }).toBeGreaterThan(departed);
  }
  expect(s.daemonLog(), o.capable ? 'the host of this build hears each attachment' : 'mawsd sent no host.attachment to the older host, which would answer unknown_command, logged as failed').not.toMatch(/host\.attachment \{attached: (true|false)\} failed/);
  // the catch-up at the reattach, by identity (fix round 1, item 6): the rows journaled while no app ran (awayFrom <
  // seq <= atReattach, the turn's end among them) are the session's events, and the turn's end, its `turn.ended` at the
  // end row's seq, reaches main's view (the engine status, through the front's follow from the app's cursor) and the
  // spine's (the digest's lastTurnEndedAt is that event's own time, folded from the recycled link's burst on an older
  // host: the spine heard no event while no app ran there); the refold adds no second item for the denial folded before
  // the quit
  const ended = endRow()!;
  expect(ended.seq, 'the turn’s end was journaled before the reattach').toBeLessThanOrEqual(atReattach);
  const seqOfEvent = (e: SessionEvent) => Number(suffix(e.id).split(':')[0]);
  const awayEvents = (await eventsOf(next.page, o.id)).filter((e) => seqOfEvent(e) > awayFrom && seqOfEvent(e) <= atReattach);
  const endEvent = awayEvents.find((e) => e.kind === 'turn.ended');
  expect(endEvent && seqOfEvent(endEvent), 'the turn’s end is the event of the end row journaled while no app ran').toBe(ended.seq);
  await turnEnded(next.page, o.id);
  await expect
    .poll(async () => {
      const digest = value(await invoke(next.page, 'session.digests', undefined)).digests.find((d) => d.appSessionId === o.id);
      return digest === undefined ? null : { lastTurnEndedAt: digest.lastTurnEndedAt, working: digest.phase === 'working' };
    }, { message: 'the spine’s digest has the turn’s end recovered at the reattach' })
    .toEqual({ lastTurnEndedAt: endEvent!.at, working: false });
  const away = s.journal(o.id).filter((r) => r.seq > awayFrom && r.seq <= atReattach).length;
  expect((await attentionOf(next.page, o.id, 'auto_mode_unavailable')).map((i) => i.summary), 'the auto-mode denial is still one Needs-you item').toEqual([TAIL_ITEM]);
  expect(await pendingPermissions(next.page, o.id), 'the request answered before the quit stays answered').toEqual([]);
  o.said.push(
    `  reattach (acceptance 9, ${o.capable ? 'a host that serves host.attachment: one permanent connection' : 'an older host: O2’s link per attachment'}): connections from mawsd pid ${o.daemon} ${before} → ${departed} at the departure → ${connectsFrom(s.log(), o.daemon)} at the reattach; ${away} rows journaled while no app ran, the turn’s end (seq ${ended.seq}) among them; ${awayEvents.length} events of theirs, the end’s recovered by the digest`,
  );
  return next;
}

// P5 O3-D M6 (acceptance 9): once the kept host was replaced at idle by an engine host of this build, which lists
// host.attachment, `mawsd` is its permanent client: a session held mid-turn at its request (the unpaced replay holds there,
// so neither the park nor the idle release ends the host while no app runs), the app's quit and reattach cross no new
// connection, and the request is pending once after it.
async function permanentAcrossReattach(s: Scratch, run: Run, attach: () => Promise<Run>, runs: Run[], o: { host: number; daemon: number; id: AppSessionId; connectors: boolean; away?: (id: AppSessionId) => Promise<string[]>; said: string[] }): Promise<Run> {
  value(await invoke(run.page, 'session.send', { appSessionId: o.id, content: PROMPT }));
  await expect.poll(async () => (await pendingPermissions(run.page, o.id)).length, { timeout: 30_000, message: 'the request, held' }).toBe(1);
  const connects = connectsFrom(s.log(), o.daemon);
  const last = (s.log().match(new RegExp(`client connected: appPid ${o.daemon} .*`, 'g')) ?? []).at(-1) ?? '';
  expect(last, 'mawsd’s connection to the host of this build declares the attachment').toContain('host.attachment');
  // P5 O4 M4 (acceptance 3, D10): to the host that replaced the kept one both ends list host.connectors, so its connector
  // operations and dataset refreshes key on mawsd's connection and complete with no app
  if (o.connectors) {
    expect(last, `mawsd’s hello to the host of this build lists ${CONNECTORS_CAPABILITY}`).toContain(CONNECTORS_CAPABILITY);
    expect(welcomedWith(s.daemonLog(), o.host), `mawsd’s log: the host of this build’s welcome lists ${CONNECTORS_CAPABILITY}`).toContain(CONNECTORS_CAPABILITY);
    o.said.push(`  ${CONNECTORS_CAPABILITY} (acceptance 3): supervisor pid ${o.host} of this build and mawsd pid ${o.daemon} both list it, so its refreshes key on mawsd's connection`);
  }
  await s.quit(run);
  if (o.away) o.said.push(...(await o.away(o.id))); // P5 O4 M4: the host of this build serving, no app
  const next = await attach();
  runs.push(next);
  await s.ready(next.page, (st) => st.supervisor!.pid === o.host && st.daemon?.pid === o.daemon);
  expect(connectsFrom(s.log(), o.daemon), 'the permanent client: no new connection across the quit and the reattach').toBe(connects);
  expect(s.daemonLog(), 'the host of this build hears each attachment').not.toMatch(/host\.attachment \{attached: (true|false)\} failed/);
  await expect.poll(async () => (await pendingPermissions(next.page, o.id)).length, { message: 'the request, pending once after the reattach' }).toBe(1);
  o.said.push(`  permanent (acceptance 9): supervisor pid ${o.host} of this build kept mawsd pid ${o.daemon}’s one connection across a quit and a reattach (${connects} connections from it in the log)`);
  return next;
}

// P5 O4 M4 (acceptance 3's old-host rule at app level, D10): an agent's refresh of a dataset's query while no app runs,
// asked as `session` through the serving engine host's dashboard seam (MAWS_DASHBOARD_E2E, a seam every peer from E3 on
// has), the session's own board written first. A host keyed on the app's attachment (O3-D's rule: it serves
// host.attachment and lists no host.connectors) settles it `noClient` at once, in the tool's own words. A host keyed on
// its client's connection (this build's, which lists host.connectors, or an O2-era one, whose client is `mawsd`'s
// reconnected link) hands the request to `mawsd`, whose connectors answer it with no app: the board's query names a
// server no route reaches, so nothing is published, in the connectors' words rather than an ending of the host's.
const NO_CLIENT = 'MAWS is not open; the dataset cannot be refreshed';
const ENDED_BY_HOST = /MAWS is not open|MAWS did not answer in time|the request was withdrawn/;
async function refreshWithNoApp(agent: AgentSeam, session: string, host: string, noClient: boolean): Promise<string[]> {
  const artifact = await writeBoard(agent, session);
  await readDataset(agent, session, artifact); // the session's last read: `baseRevision: 'last'` is its revision
  const answer = await agent.call(session, 'artifact_dataset', { artifact, id: DATASET, refresh: true, baseRevision: 'last' }, { timeoutMs: 200_000 });
  expect(answer.isError, `nothing is published: no route reaches ${SOURCE.server} (${answer.text || JSON.stringify(answer.result)})`).toBe(true);
  if (noClient) expect(answer.text, `${host}, keyed on the app's attachment: the refresh settles noClient`).toContain(NO_CLIENT);
  else expect(answer.text, `${host}, keyed on mawsd's connection: mawsd answers the refresh`).not.toMatch(ENDED_BY_HOST);
  return [`  refresh with no app (acceptance 3), ${host}: ${noClient ? 'settled noClient' : 'answered by mawsd'}: ${answer.text}`];
}

// P5 O7 M9 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, M9 "The route"; its Proves, "an older engine host
// given the legacy route"): the machine's own route started by the attacher's session service (this build's) on the kept
// engine host of a build before M9, whose welcome lists no engine.route-machine. The machine's user settings (the
// profile's config home, which the service resolves the base URL over) are set per case and put back after:
// - none of the gateway keys and no base URL: the start goes, and the older host launches the legacy direct route (its
//   spawn row's settings blank the base URL), sent no `route`; the record keeps the route chosen, `machine`;
// - another host's base URL, or a token the machine sets with none: refused `route-unsupported`, nothing launched;
// - the relay's own URL with the relay down: refused with ROUTE_RELAY_UNSUPPORTED, Start anyway included (the older host
//   checks the relay on the legacy gateway route, so nothing could start past it).
// m9-2's service tests hold the same rules against a fake host (src/services/sessions/service.test.ts, "a host that
// predates the machine route"); this holds them against a real older engine host and this build's real wiring of its
// welcome. It runs where the older host serves the attacher, which a peer from before host.holder gives (--peer 95050efd1):
// a holder peer hands over at the attach, so the older host never serves this build's app.
const ROUTE_MACHINE_CAPABILITY = 'engine.route-machine';
const routesMachine = (build: Build) => build.manifest.capabilities.includes(ROUTE_MACHINE_CAPABILITY);
const ROUTE_UNSUPPORTED = "This machine's engine host predates the machine route; restart MAWS there, or choose gateway or direct for this session.";
const ROUTE_RELAY_UNSUPPORTED =
  "ClaudeUsage's relay isn't answering, and this machine's engine host predates the machine route, so it can't start past the relay check; wait for the relay, restart MAWS there, or choose direct for this session.";
async function machineRouteOnOlderHost(s: Scratch, page: Page, older: Build): Promise<string[]> {
  const said: string[] = [];
  const settings = join(s.userData, 'claude-config', 'settings.json');
  const before = existsSync(settings) ? readFileSync(settings, 'utf8') : null;
  const userEnv = (env: Record<string, string> | null) => writeFileSync(settings, JSON.stringify({ ...(before === null ? {} : (JSON.parse(before) as Record<string, unknown>)), ...(env !== null && { env }) }));
  const create = async () => value(await invoke(page, 'session.create', { projectId: null, location: { kind: 'directory', path: s.repo } })).appSessionId;
  const start = async (id: AppSessionId, options: { startAnyway?: true } = {}) => value(await invoke(page, 'session.start', { appSessionId: id, message: null, options: { route: 'machine', trust: 'declined', ...options } }));
  const refused = (id: AppSessionId, message: string) => ({ status: 'invalid', appSessionId: id, field: 'route', message });
  try {
    userEnv(null);
    const legacy = await create();
    expect(await start(legacy), 'no base URL and no gateway key: the start goes').toMatchObject({ status: 'starting' });
    await expect.poll(async () => { const st = await invoke(page, 'session.status', { appSessionId: legacy }); return st.ok ? st.value.process : null; }, { timeout: 60_000, message: `${older.label}'s engine host launches it` }).toBe('ready');
    const spawn = s.journal(legacy).find((r) => r.direction === 'meta' && r.frame.event === 'spawn')?.frame as { args?: string[] } | undefined;
    const args = spawn?.args ?? [];
    const blanked = (JSON.parse(args[args.indexOf('--settings') + 1] ?? '{}') as { env?: Record<string, string> }).env;
    expect(blanked?.ANTHROPIC_BASE_URL, `${older.label}'s engine host launched the legacy direct route (its spawn row: ${JSON.stringify(args)})`).toBe('');
    const status = await statusOf(page, legacy);
    expect(status.gateway.mode, 'the older host verified the legacy direct route').toBe('direct');
    expect(status.gateway, 'which carries no route of its own').not.toHaveProperty('route');
    expect(value(await invoke(page, 'session.get', { appSessionId: legacy }))?.gateway.route, 'the record keeps the route chosen').toBe('machine');
    value(await invoke(page, 'session.stop', { appSessionId: legacy, reason: 'stop' }));
    await expect.poll(async () => { const st = await invoke(page, 'session.status', { appSessionId: legacy }); return st.ok ? st.value.process : 'released'; }, { timeout: 60_000 }).not.toBe('ready');
    said.push(`  machine route on ${older.label}'s engine host (no engine.route-machine): no base URL and no gateway key launched the legacy direct route, no route sent`);

    for (const [what, env] of [['another host’s base URL', { ANTHROPIC_BASE_URL: 'https://inference.example.invalid' }], ['a token the machine sets, with no base URL', { ANTHROPIC_AUTH_TOKEN: 'machine-token' }]] as const) {
      userEnv(env);
      const id = await create();
      expect(await start(id), `${what}: route-unsupported`).toEqual(refused(id, ROUTE_UNSUPPORTED));
      expect(s.journal(id), `${what}: nothing launched`).toEqual([]);
      said.push(`  machine route, ${what}: refused route-unsupported, nothing launched`);
    }

    userEnv({ ANTHROPIC_BASE_URL: RELAY_URL });
    const relay = value(await invoke(page, 'engine.relayHealth', { force: true }));
    if (relay.ok) {
      test.info().annotations.push({ type: 'skipped check', description: `the dead relay's refusal: a relay answers at ${relay.url} on this runner` });
      said.push(`  machine route at the relay: not checked, a relay answers at ${relay.url}`);
    } else {
      const id = await create();
      expect(await start(id), 'the relay down: refused, with no sheet').toEqual(refused(id, ROUTE_RELAY_UNSUPPORTED));
      expect(await start(id, { startAnyway: true }), 'and Start anyway cannot pass it').toEqual(refused(id, ROUTE_RELAY_UNSUPPORTED));
      expect(s.journal(id)).toEqual([]);
      said.push(`  machine route at the relay, the relay down (${relay.url}): refused ROUTE_RELAY_UNSUPPORTED, Start anyway too`);
    }
  } finally {
    if (before === null) rmSync(settings, { force: true });
    else writeFileSync(settings, before);
  }
  return said;
}

// Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, D8): whether a build's engine host serves a launch
// spec's set of MAWS's tools, and this build's spine on an older one: a new chat whose intent holds a set that is not the
// full set is served the full set there, so the host is sent none (its line carries MAWS's ask flags, and its spawn row,
// of a build before the key, no set) and the record holds none. Run by its own scene, below, which reaches it only where
// the older host serves this build's spine: a peer from before host.holder (as the machine route's check above).
const servesMawsTools = (build: Build) => build.manifest.capabilities.includes('engine.mawsTools');
async function mawsToolsOnOlderHost(s: Scratch, page: Page, older: Build): Promise<string[]> {
  const id = value(await invoke(page, 'session.create', { projectId: null, location: { kind: 'directory', path: s.repo } })).appSessionId;
  value(await invoke(page, 'session.intent.patch', { appSessionId: id, patch: { mawsTools: { artifacts: false, documents: false, dashboards: false, auxiliary: true, question: 'engine' } } }));
  expect(value(await invoke(page, 'session.start', { appSessionId: id, message: null, options: { route: 'direct', trust: 'declined' } })), 'a new session on an older host goes, at the full set').toMatchObject({ status: 'starting' });
  await expect.poll(async () => { const st = await invoke(page, 'session.status', { appSessionId: id }); return st.ok ? st.value.process : null; }, { timeout: 60_000, message: `${older.label}'s engine host launches it` }).toBe('ready');
  const spawn = s.journal(id).find((r) => r.direction === 'meta' && r.frame.event === 'spawn')?.frame as { args?: string[]; mawsTools?: unknown } | undefined;
  const args = spawn?.args ?? [];
  expect(args.flatMap((arg, k) => (arg === '--disallowedTools' ? [args[k + 1]] : [])), `${older.label}'s engine host was sent no set: the full set's line (its spawn row: ${JSON.stringify(args)})`).toEqual(['AskUserQuestion']);
  expect(spawn, `${older.label}'s spawn row knows no set`).not.toHaveProperty('mawsTools');
  expect(value(await invoke(page, 'session.get', { appSessionId: id })), 'the record holds none: the session is at the full set').not.toHaveProperty('mawsTools');
  value(await invoke(page, 'session.stop', { appSessionId: id, reason: 'stop' }));
  await expect.poll(async () => { const st = await invoke(page, 'session.status', { appSessionId: id }); return st.ok ? st.value.process : 'released'; }, { timeout: 60_000 }).not.toBe('ready');
  return [`  set of MAWS's tools on ${older.label}'s engine host (no engine.mawsTools): a new chat at Artifacts off and Question Default launched at the full set, no set sent or recorded`];
}

// P5 O5 M2: whether a build's `mawsd` serves the artifact endpoint (its manifest's capabilities, the union its peers list)
const servesArtifacts = (build: Build) => build.manifest.capabilities.includes('machine.artifacts');
// P5 O5 M2: an html artifact made in the attached engine host, its page loaded through the app's scheme; the endpoint's
// load in `mawsd`'s log when the app's own `mawsd` serves the endpoint
async function artifactPage(s: Scratch, run: Run, label: string, endpoint: boolean): Promise<string> {
  const MARK = 'CROSS_BUILD_PAGE';
  const created = (await run.page.evaluate(
    (html) => window.maws.invoke('artifacts.create' as never, { kind: 'html', title: 'Cross-build page', content: { bytes: new TextEncoder().encode(html), name: 'index.html' } } as never),
    `<!doctype html><html><head><title>x</title></head><body><p>${MARK}</p></body></html>`,
  )) as { ok: true; value: { artifact: { id: string } } } | { ok: false; error: { message: string } };
  if (!created.ok) throw new Error(`artifacts.create on the kept engine host failed: ${created.error.message}`);
  const url = `maws-artifact://${created.value.artifact.id}/live/index.html`;
  const page = await run.maws.app.evaluate(async ({ session }, target) => {
    const response = await session.defaultSession.fetch(target);
    return { status: response.status, text: await response.text() };
  }, url);
  expect(page.status, `${label}'s app loads the page`).toBe(200);
  expect(page.text).toContain(MARK);
  expect(page.text).toContain('data-maws-bridge');
  const throughEndpoint = s.daemonLog().includes('[artifacts] the artifact endpoint’s handler loaded at its first use');
  expect(throughEndpoint, `mawsd's log: the page came ${endpoint ? 'through' : 'not through'} its artifact endpoint`).toBe(endpoint);
  return `  artifact page: ${url} loaded with the bridge script, ${throughEndpoint ? "through this build's mawsd's artifact endpoint, resolved by the kept engine host" : "by main's own handler (the app's mawsd lists no machine.artifacts)"}`;
}

// P5 O17 M8 (docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, Interfaces §A's cells with no app): whether a build's
// engine host lists `host.browserWork` in its welcome (its socket-protocol.ts's PEER_CAPABILITIES.engineHost line: the
// wire manifest's union lists the capability from O17 M3 on, before any engine host serves it), and the kept session's
// browser reading from this build's mawsd while no app runs: the headless route's screencast when the serving engine
// host lists it (macOS), else the old-host reason; on Linux the Linux reason whatever serves
function hostsBrowserWork(build: Build): boolean {
  if (build.root === undefined) return ENGINE_HOST_BROWSER_WORK;
  const path = join(build.root, 'src', 'shared', 'host', 'socket-protocol.ts');
  const line = existsSync(path) ? readFileSync(path, 'utf8').split('\n').find((l) => /^\s*engineHost:\s*\[/.test(l)) : undefined;
  return line !== undefined && /HOST_BROWSER_WORK_CAPABILITY|'host\.browserWork'/.test(line.slice(0, line.indexOf(']')));
}
async function browserWithNoApp(s: Scratch, id: AppSessionId, host: string, listsWork: boolean): Promise<string[]> {
  const expected = process.platform === 'linux' ? { available: false, reason: expect.stringMatching(/^cua's host cannot check its peers on Linux yet/) } : listsWork ? SCREENCAST : { available: false, reason: expect.stringMatching(/^the engine host on .+ predates browser work holds; it is replaced when idle$/) };
  const reached = await reachMachine(daemonPaths(s.userData), { build: 'e2e-cross-build-browser' });
  if (!reached.ok) throw new Error(`machine.sock: ${reached.state}: ${reached.why}`);
  let reading: unknown = null;
  try {
    await expect.poll(async () => {
      const answer = await reached.link.request('session.capabilities', { appSessionId: id });
      reading = answer.ok ? (answer.value as { browser?: unknown }).browser ?? null : answer.error;
      return reading;
    }, { timeout: 30_000, message: `the kept session's browser with no app, ${host} serving` }).toMatchObject(expected);
  } finally {
    reached.link.close();
  }
  return [`  browser with no app (O17 §A), ${host}: ${JSON.stringify(reading)}`];
}

const record = (lines: string[]) => {
  test.info().annotations.push({ type: 'cross-build', description: lines.join('\n') });
  for (const line of lines) console.log(`[cross-build] ${line}`);
};

// ---- P5 O4 M4: a grant as a pre-O4 build kept it, and the Connectors sheet that lists the saved ones --------------------

// U7 (Interfaces §B): this build's app seals a placeholder grant's version 1 record with its own safeStorage, as a pre-O4
// build's Electron sealer did (format 1), once main is shown to run on the mock keychain with this scratch profile. The
// file is written after that app quits, so the next launch of this build adopts it at its machine host's first streaming.
async function sealLegacyGrant(run: Run, s: Scratch): Promise<{ id: string; sealed: string }> {
  await expectMockCustody(run.maws.app, s.userData);
  const id = randomUUID();
  return { id, sealed: await sealWithAppSafeStorage(run.maws.app, placeholderGrantText(id)) };
}
const oauthDirOf = (userData: string) => join(userData, 'connectors', 'oauth');
// The format line of `<profile>/connectors/oauth/<id>.sealed` (1: safeStorage's, 2: the machine's key), null when absent
function sealedFormat(userData: string, id: string): 1 | 2 | null {
  const path = join(oauthDirOf(userData), `${id}.sealed`);
  if (!existsSync(path)) return null;
  const read = readSealedText(readFileSync(path, 'utf8'));
  return read.ok ? read.format : null;
}
// This build's adoption at a launch: the file re-sealed in place under the machine's key, and main's count
async function expectAdopted(run: Run, s: Scratch, id: string): Promise<void> {
  await expect.poll(() => sealedFormat(s.userData, id), { timeout: 30_000, message: 'the grant adopted in place: format 2 under its id' }).toBe(2);
  await expect.poll(() => run.output(), { timeout: 10_000, message: 'main said the adoption' }).toMatch(/\[connectors\] adopted 1 of 1 legacy grants\n/);
}

// A page that declares one tool, so its header offers the owner's Connectors sheet (whose rows list every saved
// connection the store cannot read, whatever the page names); its space links no directory.
const GRANTS_PAGE = 'Cross-build grants';
const GRANTS_PAGE_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>${GRANTS_PAGE}</title></head>
<body>
<p id="declared">declaring</p>
<script>
mawsConnectors.declare([{ server: 'xb-page', tool: 'read' }]).then((d) => { document.getElementById('declared').textContent = d.ok ? 'declared' : d.state + ':' + d.reason; });
</script>
</body></html>
`;
async function createGrantsPage(page: Page): Promise<string> {
  const spaceId = value(await invoke(page, 'spaces.create', { name: 'Cross-build' })).space.id;
  const created = await page.evaluate(
    ([html, title, space]) => window.maws.invoke('artifacts.create', { kind: 'html', title, spaceId: space, content: { bytes: new TextEncoder().encode(html), name: 'index.html' } }),
    [GRANTS_PAGE_HTML, GRANTS_PAGE, spaceId] as const,
  );
  return value(created as CommandResult<'artifacts.create'>).artifact.id;
}
// The page's Connectors sheet: the page from its tab the layout restored (`restored`: the caller saved one), else from
// the library, then the header's action. `missing`: null once the sheet shows, else the step that did not.
const sheetSelector = '[data-connectors-sheet]';
const unreadableRowsShown = (page: Page) => page.locator(`${sheetSelector} [data-connector-server][data-kind="unreadable"]`);
type Step = [string, () => Promise<unknown>];
async function openGrantsSheet(page: Page, artifactId: string, restored = false): Promise<{ from: 'its restored tab' | 'the library'; missing: string | null }> {
  const tab = page.locator(`[data-region="main"] [data-artifact-tab="${artifactId}"]`);
  const shows = (act: () => Promise<unknown>) => act().then(() => true, () => false);
  const fromTab = restored && (await shows(() => expect(tab.locator('[data-artifact-frame="html"]')).toBeVisible({ timeout: 10_000 })));
  const fromLibrary: Step[] = [
    ['the sidebar’s Artifacts', () => page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click({ timeout: 10_000 })],
    ['the page’s row in the library', () => page.locator('[data-library]').getByRole('article', { name: GRANTS_PAGE, exact: true }).click({ timeout: 15_000 })],
  ];
  const steps: Step[] = [
    ...(fromTab ? [] : fromLibrary),
    ['the page’s declaration', () => expect(tab.frameLocator('[data-artifact-frame="html"]').locator('#declared')).not.toHaveText('declaring', { timeout: 20_000 })],
    ['the header’s Connectors', () => page.locator('[data-region="main"]').getByRole('button', { name: 'Connectors' }).click({ timeout: 10_000 })],
    ['the sheet', () => expect(page.locator(sheetSelector)).toBeVisible({ timeout: 10_000 })],
  ];
  const from = fromTab ? 'its restored tab' : 'the library';
  for (const [step, act] of steps) if (!(await shows(act))) return { from, missing: step };
  return { from, missing: null };
}
// The ids of the unreadable rows `connectors.servers` (the command the sheet reads) answers for the page, or its refusal
async function unreadableRows(page: Page, artifactId: string): Promise<string[] | string> {
  const answer = await invoke(page, 'connectors.servers', { artifactId, tools: [] });
  if (!answer.ok) return `${answer.error.code}: ${answer.error.message}`;
  return answer.value.servers.flatMap((row) => (row.kind === 'unreadable' ? [row.connectionId] : []));
}

test.beforeEach(() => test.setTimeout(240_000));

// P5 O15 M1: a peer whose app lists no `machine.connectors` (before O4) is refused by this build's `mawsd` on each of
// its sockets (D11), so it cannot run on the daemon shape beside this build: (pre-O4 app, daemon) holds that refusal,
// and (update, daemon) and (downgrade, daemon) cross with it on its embedded shape
// P5 O15 M2b (docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md, Decision Log 35): a peer with no embedded shape
// (after O15 M2) runs on `mawsd` whatever MAWS_HOST_MODE says, so the two scenes that pin the peer to the embedded shape
// skip for it; this pair crosses it
const embeddedPeer = (peer: Build): [boolean, string] => [runsEmbedded(peer), `the peer (wire ${wireOf(peer)}) has no embedded shape (its src/main/hosts/mode.ts has no hostModeFromEnv): its app runs on mawsd whatever MAWS_HOST_MODE says, so it is crossed by (update) and (downgrade), not on the embedded shape`];
const crossesOnMawsd = (peer: Build) => [appObeysConnectors(peer), `the peer (wire ${wireOf(peer)}) lists no ${CONNECTORS_CLIENT_CAPABILITY}: this build's mawsd refuses its app (D11), so it cannot cross on the daemon shape; (pre-O4 app, daemon) holds the refusal`] as const;

test('(update) the older build’s app keeps a session; the newer build’s app attaches across the minor, is served, launches, meets what the older lacks, and moves to its own supervisor', async () => {
  const { older, newer, peer } = builds();
  const [crosses, why] = crossesOnMawsd(peer);
  test.skip(!crosses, why);
  await withScratch('xb-update', async (s) => record(await crossing(s, older, newer, { newer, older }, ON_MAWSD)));
});

test('(downgrade) the newer build’s app keeps a session; the older build’s app attaches across the minor, is served, launches, and moves to its own supervisor', async () => {
  const { older, newer, peer } = builds();
  const [crosses, why] = crossesOnMawsd(peer);
  test.skip(!crosses, why);
  await withScratch('xb-downgrade', async (s) => record(await crossing(s, newer, older, null, ON_MAWSD)));
});

// P5 O4 M4 (acceptance 3's old-host rule at app level, acceptance 10): besides which engine host lists host.connectors
// (quitAndReattach, permanentAcrossReattach), an agent's refresh with no app at each of the two quits (refreshWithNoApp):
// `noClient` from the kept older host when it keys on the app's attachment, answered by mawsd from the host of this build
// that replaced it. The hosts' dashboard seam is on (MAWS_DASHBOARD_E2E) for every launch of the scene.
test('(update, daemon) the peer’s app keeps a session on its own supervisor; this build’s app attaches on the daemon shape, its mawsd relays the peer’s engine host across the minor until idle, then starts its own', async () => {
  test.setTimeout(600_000); // P5 O3-D M6: acceptance 9's two quits and reattaches; P5 O4 M4: a refresh at each, 200 s at most
  const { here, peer, newer, older } = builds();
  const [embedded, notEmbedded] = embeddedPeer(peer);
  test.skip(!embedded, notEmbedded);
  const gap = here === newer ? { newer, older } : null;
  // a short root: the browser reading with no app (O17 §A) needs the daemon's cua socket for the session to fit 103 bytes
  await withScratch('xb-daemon-update', async (s) => {
    const agent = new AgentSeam(join(s.userData, 'dashboard-e2e'));
    const said = await crossing(s, peer, here, gap, { keeper: 'detached', attacher: 'daemon' }, {
      env: { MAWS_DASHBOARD_E2E: '1' },
      awayOnKept: async (id) => [
        ...(await refreshWithNoApp(agent, 'xb-agent-kept', `${peer.label}'s kept engine host`, hostsAttachment(peer) && !hostsConnectors(peer))),
        ...(await browserWithNoApp(s, id, `${peer.label}'s kept engine host`, hostsBrowserWork(peer))), // P5 O17 M8
      ],
      awayOnOwn: async (id) => [
        ...(await refreshWithNoApp(agent, 'xb-agent-own', `${here.label}'s engine host`, false)),
        ...(await browserWithNoApp(s, id, `${here.label}'s engine host`, hostsBrowserWork(here))), // P5 O17 M8
      ],
    });
    record(said);
  }, { shortRoot: true });
});

// Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, D8; its M3): the update crossing whose kept engine
// host, of a build that serves no set of MAWS's tools, serves this build's spine, which launches a new chat there at the
// full set (mawsToolsOnOlderHost). That fallback is reached only where the kept host serves the attacher: a peer from
// before host.holder (--peer 95050efd1, as the machine route's check). Any other peer skips the scene, saying why, so it
// never passes without its assertions.
test('(maws tools, older engine host) the peer’s engine host, which serves no set of MAWS’s tools, serves this build’s spine: a new chat holding a set launches at the full set, none sent and none recorded', async () => {
  const { here, peer } = builds();
  test.skip(servesMawsTools(peer), `the peer (wire ${wireOf(peer)}) serves engine.mawsTools: there is no older engine host to fall back on`);
  test.skip(holds(peer) && holds(here), `the peer (wire ${wireOf(peer)}) lists ${HOLDER_CAPABILITY}: it hands the kept session over at the attach, so its engine host never serves this build's spine; run with a peer from before it (--peer 95050efd1)`);
  const [crosses, why] = crossesOnMawsd(peer);
  test.skip(!crosses, why);
  await withScratch('xb-maws-tools', async (s) => record(await crossing(s, peer, here, null, ON_MAWSD, { onKeptHost: (page) => mawsToolsOnOlderHost(s, page, peer) })));
});

// P5 O4 M4 (D11's downgrade residual): before the crossing, a launch of this build seals a grant as a pre-O4 build kept it
// (format 1), and the machine it started is ended, so the keeper's launch starts it afresh under its own environment
// (the paced replay); the keeper's launch adopts the grant (format 2). At the end the peer, on a supervisor of its own
// build, lists it in its Connectors sheet: an unreadable row when the peer is from before O4 (format 2 is not its
// store's; it can Forget it, then Connect again), a readable one, so no unreadable row, when the peer knows format 2.
test('(downgrade, daemon) this build’s app keeps a session under its mawsd; the peer’s app ends mawsd (or, before O2, takes the engine host from it), attaches that engine host, is served as another build, and moves to its own supervisor', async () => {
  test.setTimeout(300_000); // the sealing launch before the crossing
  const { here, peer, newer, older } = builds();
  const [embedded, notEmbedded] = embeddedPeer(peer);
  test.skip(!embedded, notEmbedded);
  const gap = peer === newer ? { newer, older } : null;
  await withScratch('xb-daemon-downgrade', async (s) => {
    const sealing = await s.launch({ MAWS_HOST_MODE: 'daemon' });
    await s.ready(sealing.page, onShape('daemon'));
    const grant = await sealLegacyGrant(sealing, s);
    await s.quit(sealing);
    await endProfileProcesses(s.userData);
    writeLegacySealed(oauthDirOf(s.userData), grant.id, grant.sealed);
    const unreadableToPeer = !appObeysConnectors(peer);
    const said = await crossing(s, here, peer, gap, { keeper: 'daemon', attacher: 'detached' }, {
      keeperReady: async (run) => {
        await expectAdopted(run, s, grant.id);
        return [`  grant ${grant.id}: planted in format 1, adopted by ${here.label}'s mawsd at the keeper's launch (format 2)`];
      },
      attacherMoved: async (run) => {
        const artifactId = await createGrantsPage(run.page);
        expect(await unreadableRows(run.page, artifactId), `${peer.label}'s connectors.servers: the adopted grant ${unreadableToPeer ? 'is an unreadable row (format 2 is not its store’s)' : 'is readable'}`).toEqual(unreadableToPeer ? [grant.id] : []);
        expect((await openGrantsSheet(run.page, artifactId)).missing, `${peer.label}'s Connectors sheet opens from the page’s header (null: it did; else the step that did not show)`).toBeNull();
        await expect(unreadableRowsShown(run.page), `${peer.label}'s sheet shows ${unreadableToPeer ? 'the one unreadable row' : 'no unreadable row'}`).toHaveCount(unreadableToPeer ? 1 : 0, { timeout: 20_000 });
        expect(sealedFormat(s.userData, grant.id), `${peer.label} left the adopted file as it was`).toBe(2);
        return [`  grant ${grant.id}: ${peer.label}'s Connectors sheet lists it ${unreadableToPeer ? 'as an unreadable row (Forget, then Connect again: the downgrade’s residual, D11)' : 'as readable: it knows the machine’s format'}`];
      },
    });
    record(said);
  });
});

// P5 O15 M2 (docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md, acceptance 3, Interfaces §C "Acceptance 3's
// data"; Decision Log 14): nothing lost. The peer, a real build that still has the embedded shape (its main composes the
// spine and holds spine.lock), makes on one profile a session (a turn played to its end), an artifact, a draft and a
// layout of more than one tab (the library's tab and the artifact's, opened as a person opens them), and quits; this
// build, which has no embedded shape, opens that profile on `mawsd`. After the library's first successful reconciliation,
// and again after a relaunch of this build on a fresh `mawsd` (whose own first reconciliation runs again): the session is
// listed, the artifact is in the library and its page loads, the draft is back, the layout holds the same tabs, and
// `mawsd.log` says the spine loaded with no line of the index's rebuild (the database moved aside as unusable,
// src/services/index/db.ts) or of its refusal as newer than the build knows. A peer with no embedded shape skips, saying so.
// Fix wave 3: `library.list` reads the index at once, so the artifact's presence proves no reconciliation; what does is a
// canary, a library row whose artifact the engine host no longer holds (deleted while the library's refreshes were held,
// the e2e seam `__maws_library.holdRefreshes`, MAWS_E2E=1 only: the library misses that change until the next host
// connection). Only a reconciliation that read the host's snapshot and applied it removes that row
// (src/services/library/sync.ts `reconcile` → store.ts `reconcile`, which deletes every row the snapshot lists not; a
// snapshot that fails keeps the last state), so each pass waits for its canary to leave the library first.
const runsEmbedded = (build: Build) => {
  const mode = join(build.root ?? REPO_ROOT, 'src/main/hosts/mode.ts');
  return existsSync(mode) && readFileSync(mode, 'utf8').includes('export function hostModeFromEnv');
};
const INDEX_REBUILT = /\[index\] \S+ is not a usable database \(.*\); moved aside as /; // db.ts: the index moved aside and made anew
const INDEX_REFUSED = /\[index\] \S+: user_version \d+ is newer than this app knows/; // db.ts: the index left unopened
const DATA_ARTIFACT = 'Acceptance 3 page';
const DATA_MARK = 'ACCEPTANCE_3_PAGE';
const DATA_DRAFT = 'the draft the embedded shape kept';
// Every tab id in a `main.tabs` value, whatever its version: the ids of each `tabs` list's entries, sorted
function tabIdsOf(value: unknown): string[] {
  const ids: string[] = [];
  const walk = (node: unknown, key: string | null) => {
    if (Array.isArray(node)) {
      for (const item of node) {
        if (key === 'tabs' && item !== null && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string') ids.push((item as { id: string }).id);
        walk(item, null);
      }
    } else if (node !== null && typeof node === 'object') for (const [k, v] of Object.entries(node)) if (k !== 'closedTabs') walk(v, k);
  };
  walk(value, null);
  return ids.sort();
}
const mainTabsOf = async (page: Page) => value(await invoke(page, 'layout.get', { key: 'main.tabs' })).value;
const inLibrary = async (page: Page, artifactId: string) => value(await invoke(page, 'library.list', {})).rows.some((row) => row.id === artifactId);
const createHtmlArtifact = async (page: Page, title: string, body: string) =>
  value(
    (await page.evaluate(
      ([html, t]) => window.maws.invoke('artifacts.create' as never, { kind: 'html', title: t, content: { bytes: new TextEncoder().encode(html), name: 'index.html' } } as never),
      [`<!doctype html><html><head><title>x</title></head><body><p>${body}</p></body></html>`, title] as const,
    )) as CommandResult<'artifacts.create'>,
  ).artifact.id;
// A canary: an artifact the library lists while the engine host holds it no more, deleted once the library holds its
// refreshes (main's seam, which on this build's daemon shape relays to `mawsd`'s library)
async function plantCanary(run: Run, title: string): Promise<string> {
  const id = await createHtmlArtifact(run.page, title, 'canary');
  await expect.poll(() => inLibrary(run.page, id), { timeout: 20_000, message: `the canary ${title} in the library` }).toBe(true);
  await run.maws.app.evaluate(() => (globalThis as unknown as { __maws_library: { holdRefreshes(): Promise<void> } }).__maws_library.holdRefreshes());
  value(await invoke(run.page, 'artifacts.delete', { artifactId: id }));
  expect(await inLibrary(run.page, id), `the canary ${title} still listed: the library missed its deletion`).toBe(true);
  return id;
}

test('(embedded profile, mawsd) a profile the peer made on its embedded shape opens on this build’s mawsd with its session, artifact, draft and layout, after the library’s first reconciliation and after a relaunch onto a fresh mawsd, and no index rebuild', async () => {
  test.setTimeout(300_000);
  const { here, peer } = builds();
  test.skip(!runsEmbedded(peer), `the peer (wire ${wireOf(peer)}) has no embedded shape (its src/main/hosts/mode.ts has no hostModeFromEnv): acceptance 3's data needs a build that still composes the spine in its app; M5 files this scene's retirement`);
  await withScratch('xb-embedded-data', async (s) => {
    const said: string[] = [`${peer.label} (wire ${wireOf(peer)}) on its embedded shape makes the data; ${here.label} (wire ${wireOf(here)}) opens the profile on mawsd`];
    // the peer, embedded: its main holds spine.lock and composes the spine
    const old = await s.launch({ MAWS_HOST_MODE: 'detached', MAWS_E2E_QUIT_ANSWER: 'quit' }, peer.root);
    const theirs = await s.ready(old.page, (st) => st.transport !== 'daemon');
    expect(theirs.daemon, `${peer.label} runs no mawsd on its embedded shape`).toBeNull();
    expect(spineLockOf(s.userData)?.pid, `${peer.label}'s main holds spine.lock`).toBe(old.child.pid);
    // a session: the seeded record, with a turn played to its end. Fix wave 4: the journal's turn is a human one, which
    // the replay plays only once its `out` row is sent (`turn 1`), as crossing's launch does
    const id = await s.record(old.page);
    await launchOn(peer, old.page, id, turnsJournal(s.root, 'acceptance-3', 1), s);
    value(await invoke(old.page, 'session.send', { appSessionId: id, content: 'turn 1' }));
    await turnEnded(old.page, id);
    // an artifact, in the peer's engine host's store
    const artifactId = await createHtmlArtifact(old.page, DATA_ARTIFACT, DATA_MARK);
    // a draft, as the composer keeps one (src/renderer/src/composer/editor/controller.ts), for a session with no tab open
    const doc = { type: 'doc', attrs: { attachments: [] }, content: [{ type: 'paragraph', content: [{ type: 'text', text: DATA_DRAFT }] }] };
    value(await invoke(old.page, 'session.drafts.set', { appSessionId: id, draft: { doc, attachments: [], updatedAt: new Date().toISOString() } }));
    // a layout of more than one tab: the library's, then the artifact's from its row, as a person opens them
    await old.page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click({ timeout: 15_000 });
    await old.page.locator('[data-library]').getByRole('article', { name: DATA_ARTIFACT, exact: true }).click({ timeout: 20_000 });
    await expect(old.page.locator(`[data-region="main"] [data-artifact-tab="${artifactId}"]`), `${peer.label} opened the artifact's tab`).toBeVisible({ timeout: 20_000 });
    let tabs: string[] = [];
    await expect
      .poll(async () => (tabs = tabIdsOf(await mainTabsOf(old.page))), { timeout: 20_000, message: `${peer.label} saved its layout: the library's tab and the artifact's among more than one` })
      .toEqual(expect.arrayContaining(['artifacts', expect.stringContaining(artifactId)]));
    expect(tabs.length, 'more than one tab').toBeGreaterThan(1);
    // the first pass's canary, planted last: from here the peer's library follows no change
    let canary = await plantCanary(old, 'Acceptance 3 canary (the peer’s)');
    expect(old.maws.consoleErrors()).toEqual([]);
    await s.quit(old);
    await endProfileProcesses(s.userData); // the embedded shape's detached supervisor: this build's mawsd starts afresh
    said.push(`  made: session ${id} (a turn to its end), artifact ${artifactId}, a draft, the tabs ${tabs.join(', ')}`);

    // this build on mawsd, twice: after its library's first reconciliation, and after a relaunch on a fresh mawsd
    const passes = ['after the library’s first reconciliation', 'after a relaunch, on a fresh mawsd, after its reconciliation'];
    for (const [n, pass] of passes.entries()) {
      const run = await s.launch();
      const ours = await s.ready(run.page, (st) => st.daemon !== null, 60_000);
      await expect.poll(() => spineLockOf(s.userData)?.pid ?? null, { timeout: 30_000, message: `${pass}: ${here.label}'s mawsd holds spine.lock` }).toBe(ours.daemon!.pid);
      await expect.poll(() => inLibrary(run.page, canary), { timeout: 60_000, message: `${pass}: the canary gone, so a reconciliation read the host's snapshot and applied it` }).toBe(false);
      expect(await inLibrary(run.page, artifactId), `${pass}: the artifact in the library`).toBe(true);
      expect(value(await invoke(run.page, 'session.list', {})).sessions.map((row) => row.appId), `${pass}: the session listed`).toContain(id);
      const page = await run.maws.app.evaluate(async ({ session }, target) => {
        const response = await session.defaultSession.fetch(target);
        return { status: response.status, text: await response.text() };
      }, `maws-artifact://${artifactId}/live/index.html`);
      expect(page.status, `${pass}: the artifact's page loads`).toBe(200);
      expect(page.text).toContain(DATA_MARK);
      expect(JSON.stringify(value(await invoke(run.page, 'session.drafts.get', { appSessionId: id }))), `${pass}: the draft`).toContain(DATA_DRAFT);
      // UX wave U7b (O-40): the peer's library tab is a retired kind here, dropped at read from the strip and from what this
      // build writes back; every other id is kept
      const kept = tabs.filter((tab) => tab !== 'artifacts');
      await expect
        .poll(async () => {
          const stored = tabIdsOf(await mainTabsOf(run.page));
          const strip = await stripIds(run.page);
          return [stored.includes('artifacts') || strip.includes('artifacts'), kept.every((tab) => stored.includes(tab))];
        }, { timeout: 20_000, message: `${pass}: the layout's tabs, the library's dropped` })
        .toEqual([false, true]);
      await expect.poll(() => s.daemonLog(), { timeout: 30_000, message: `${pass}: mawsd's spine loaded` }).toMatch(/\[spine\] loaded in \d+ ms/);
      expect(s.daemonLog(), `${pass}: no index rebuild in mawsd.log`).not.toMatch(INDEX_REBUILT);
      expect(s.daemonLog(), `${pass}: the index opened, not refused`).not.toMatch(INDEX_REFUSED);
      said.push(`  ${pass}: on ${here.label}'s mawsd pid ${ours.daemon!.pid}, the canary ${canary} reconciled away, all four present, no rebuild`);
      if (n === 0) canary = await plantCanary(run, 'Acceptance 3 canary (this build’s)'); // the relaunch's, before mawsd ends
      await s.quit(run);
      if (n === 0) await endProfileProcesses(s.userData); // the relaunch starts a fresh mawsd, whose library reconciles again
    }
    record(said);
  });
});

// The upgrade's restart of `mawsd` (2026-10-31: after an upgrade New chat stayed disabled until the app was reopened). The
// older peer's app on the daemon shape leaves its private `mawsd` running; this build's app attaches to it, finds another
// build and asks it to restart (src/main/hosts/daemon.ts, the build check), and its own `mawsd` serves on. The page's
// first reads may fall in that window; whether they do or not, once this build's `mawsd` serves, the sidebar's New chat
// is enabled (src/renderer/src/app/launch-mode.ts asks again when the machine is heard), and a session tab the layout
// restored is kept and saved (a failed local snapshot is unknown, not empty: src/renderer/src/ipc/events.ts).
test('(update, mawsd restart) this build’s app meets the older peer’s mawsd, has it restart onto this build, and New chat is enabled and a restored session tab kept once it serves', async () => {
  const { here, peer, newer } = builds();
  test.skip(here !== newer || !peer.manifest.capabilities.includes('machine.spine'), `the peer (wire ${wireOf(peer)}) is not an older build whose mawsd runs the spine`);
  await withScratch('xb-mawsd-restart', async (s) => {
    const old = await s.launch({ MAWS_HOST_MODE: 'daemon' }, peer.root);
    const theirs = (await s.ready(old.page, onShape('daemon'))).daemon!;
    const id = await s.record(old.page); // the seeded session, in the index both builds' spines open
    await s.quit(old);
    expect(isAlive(theirs.pid), 'the peer’s mawsd outlives its app').toBe(true);
    // its tab in the layout this build's app restores (a version-1 value, which hydration writes back filed: so whole)
    const layoutFile = join(s.userData, 'layout.json');
    const layout = existsSync(layoutFile) ? (JSON.parse(readFileSync(layoutFile, 'utf8')) as Record<string, unknown>) : {};
    for (const key of Object.keys(layout)) if (key.startsWith('space')) delete layout[key]; // what a peer that stores spaces left would be read first (session tabs, Binding 7)
    const tab = { id: `session:${id}`, kind: 'session', appSessionId: id, pinned: false };
    writeFileSync(layoutFile, JSON.stringify({ ...layout, 'main.tabs': { version: 1, panes: [{ tabs: [tab], activeTabId: tab.id }], focusedPane: 0, splitRatio: 0.5, closedTabs: [] } }));
    const run = await s.launch({ MAWS_HOST_MODE: 'daemon' });
    const ours = (await s.ready(run.page, (st) => st.daemon !== null && st.daemon.pid !== theirs.pid, 60_000)).daemon!;
    expect(run.output(), 'this build’s main asks the peer’s mawsd to restart').toContain(`[hosts] mawsd pid ${theirs.pid} runs build ${theirs.build.buildId}, this app's is ${ours.build.buildId}; asking it to restart`);
    await expect(run.page.locator('[data-region="sidebar"]').getByRole('button', { name: 'New chat', exact: true }), 'New chat, once this build’s mawsd serves').toBeEnabled({ timeout: 30_000 });
    const saved = async () => {
      const tabs = value(await invoke(run.page, 'layout.get', { key: 'main.tabs' })).value as { version?: number } | null;
      return { version: tabs?.version ?? null, keeps: JSON.stringify(tabs).includes(id) };
    };
    await expect.poll(saved, { timeout: 30_000, message: 'the restored session tab, written back filed and whole' }).toEqual({ version: 3, keeps: true });
    record([`${peer.label}'s mawsd pid ${theirs.pid} (build ${theirs.build.buildId}) restarted onto ${here.label}'s, pid ${ours.pid} (build ${ours.build.buildId}); New chat enabled, the restored tab of ${id} kept`]);
  });
});

// UX wave U5a (docs/doperpowers/plans/2026-11-12-ux-wave-U5a-comment-card.md, §J; A18 and UC-14): the folder of the last
// export, main's own layout key `library.exportFolder`, which a build that does not name the key loads with the file and
// writes back whole with its own keys. This build exports once into a scratch folder; the peer launches on the profile,
// changes a tab and quits; this build launches again and its export dialog opens in that folder. Skipped unless the
// peer's LayoutKeySchema lacks the key: a skipped scene is not evidence. The dialog's default path is read from
// Electron's `dialog.showSaveDialog`, replaced in main as e2e/widgets.spec.ts does; MAWS_E2E_SAVE_PATH stays unset, since
// it skips the calculation under test.
const EXPORT_FOLDER_KEY = 'library.exportFolder';
const namesExportFolder = (build: Build) => readFileSync(join(build.root ?? REPO_ROOT, 'src/shared/ipc/schema/layout.ts'), 'utf8').includes(`'${EXPORT_FOLDER_KEY}'`);
// The save dialog replaced in `run`'s main: it records each default path it is opened at and answers `filePath`, or a
// cancel when null.
async function replaceSaveDialog(run: Run, filePath: string | null): Promise<void> {
  await run.maws.app.evaluate(({ dialog }, answer) => {
    const opened: string[] = [];
    (globalThis as unknown as { __u5aSaveDialog: string[] }).__u5aSaveDialog = opened;
    dialog.showSaveDialog = (async (...args: unknown[]) => {
      opened.push((args.at(-1) as { defaultPath?: string }).defaultPath ?? '');
      return answer === null ? { canceled: true, filePath: '' } : { canceled: false, filePath: answer };
    }) as typeof dialog.showSaveDialog;
  }, filePath);
}
const saveDialogOpenedAt = (run: Run) => run.maws.app.evaluate(() => (globalThis as unknown as { __u5aSaveDialog: string[] }).__u5aSaveDialog);
// The save seam's variable, which skips the dialog's folder under test: neither build may inherit it from the runner
const SAVE_SEAM = 'MAWS_E2E_SAVE_PATH';
const seamOf = (run: Run) => run.maws.app.evaluate((_electron, name) => process.env[name] ?? null, SAVE_SEAM);
const storedExportFolder = (userData: string): unknown => (JSON.parse(readFileSync(join(userData, 'layout.json'), 'utf8')) as Record<string, unknown>)[EXPORT_FOLDER_KEY];

test('(export folder) the last export’s folder, kept as main’s layout key, survives the peer’s launch on the profile, which does not name the key, and opens this build’s next export dialog there', async () => {
  const { here, peer } = builds();
  test.skip(namesExportFolder(peer), `the peer (wire ${wireOf(peer)}) names ${EXPORT_FOLDER_KEY} in its LayoutKeySchema: there is no build that lacks the key to cross`);
  // the launcher passes the runner's environment on (e2e/support/scratch-env.ts), so the runner's seam goes for the scene
  const inherited = process.env[SAVE_SEAM];
  delete process.env[SAVE_SEAM];
  try {
    await withScratch('xb-export-folder', async (s) => {
      const folder = join(s.root, 'exports');
      mkdirSync(folder, { recursive: true });
      // this build: one export saved into the scratch folder, through the dialog
      const first = await s.launch();
      await s.ready(first.page);
      expect(await seamOf(first), `${here.label} runs without ${SAVE_SEAM}`).toBeNull();
      const artifactId = await createHtmlArtifact(first.page, 'Export folder report', 'The quarter in one page.');
      const target = join(folder, 'Export folder report.html');
      await replaceSaveDialog(first, target);
      expect(value(await invoke(first.page, 'library.saveAs', { artifactId, source: { content: {} } })), `${here.label}'s export, saved where the dialog answered`).toEqual({ saved: true, path: target });
      expect(storedExportFolder(s.userData), `${here.label} kept the export's folder`).toEqual({ path: folder });
      await s.quit(first);

      // the peer on the same profile: a tab opened, so its layout store writes the file whole, then a quit
      const old = await s.launch({}, peer.root);
      await s.ready(old.page);
      expect(await seamOf(old), `${peer.label} runs without ${SAVE_SEAM}`).toBeNull();
      await old.page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click({ timeout: 15_000 });
      await expect.poll(async () => tabIdsOf(await mainTabsOf(old.page)), { timeout: 20_000, message: `${peer.label} saved its layout with the library's tab` }).toContain('artifacts');
      await s.quit(old);
      expect(tabIdsOf((JSON.parse(readFileSync(join(s.userData, 'layout.json'), 'utf8')) as Record<string, unknown>)['main.tabs']), `${peer.label} wrote layout.json`).toContain('artifacts');
      expect(storedExportFolder(s.userData), `${peer.label} wrote the file back with the key it does not name`).toEqual({ path: folder });

      // this build again: the export dialog opens in the folder of the last export
      const again = await s.launch();
      await s.ready(again.page);
      expect(await seamOf(again), `${here.label} runs without ${SAVE_SEAM}`).toBeNull();
      await replaceSaveDialog(again, null);
      expect(value(await invoke(again.page, 'library.saveAs', { artifactId, source: { content: {} } })), 'the dialog cancelled').toEqual({ saved: false });
      const opened = await saveDialogOpenedAt(again);
      expect(opened, 'one dialog').toHaveLength(1);
      expect(dirname(opened[0]!), `${here.label}'s dialog after ${peer.label}'s launch`).toBe(folder);
      record([`${EXPORT_FOLDER_KEY}: ${here.label} (wire ${wireOf(here)}) kept ${folder}; ${peer.label} (wire ${wireOf(peer)}) wrote layout.json with it kept; ${here.label}'s next dialog opened at ${opened[0]}`]);
    });
  } finally {
    if (inherited !== undefined) process.env[SAVE_SEAM] = inherited;
  }
});

// UX wave U6b-5b (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5b-zoom.md, M3 "(zoom, both ways)"; B10's relaunch and
// B12; UC-14): the window's zoom, main's own layout key `window.zoom` (`{ version: 1, factor }`, absent at 100 %), which a
// build that does not name the key loads with the file and writes back whole with its own keys. This build zooms to
// 125 % through View's items, and layout.json holds the key (polled from the file); the peer launches on the profile,
// folds its sidebar from View's item so that it writes its layout whole (`regions`; every build has the fold, where U7b
// retired the library's tab), and quits: the file still holds the key as written, and
// the peer's page read 1 (its `getZoomFactor()` in main; this build's zoom is isolated, so Chromium kept none of it);
// this build launches again at 125 % (main's factor and the window's zoom store). Skipped only for a peer whose
// LayoutKeySchema names the key (`layoutSchemaNames`, U7a's form of `namesExportFolder`): a skipped scene is not
// evidence. The runs of record are against build F and build M (`--peer-exact f1852de3a`, `--peer-exact 2c7044231`),
// the master this landing merges into, and master at `b89d6d1d7`; none of the four names the key. It replaces M1's
// "(zoom probe)", whose lines FINDINGS.md keeps.
const WINDOW_ZOOM_KEY = 'window.zoom';
// The factor main holds for the app's own window (the visible one, as the scenes' other helpers find it).
const mainFactorOf = (run: Run) => run.maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.isVisible())!.webContents.getZoomFactor());

test('(zoom, both ways) the window’s zoom, kept as main’s layout key, survives the peer’s launch on the profile, which does not name the key and opens at 100 %, and this build opens at it again', async () => {
  const { here, peer } = builds();
  test.skip(layoutSchemaNames(peer, WINDOW_ZOOM_KEY), `the peer (wire ${wireOf(peer)}) names ${WINDOW_ZOOM_KEY} in its LayoutKeySchema: there is no build that lacks the key to cross`);
  await withScratch('xb-window-zoom', async (s) => {
    // this build: 125 % through View's items, and the key in layout.json
    const first = await s.launch();
    await s.ready(first.page);
    await zoomTo(first.maws.app, first.page, 1.25);
    await expect.poll(() => storedLayout(s.userData)[WINDOW_ZOOM_KEY], { message: `${here.label} stored the zoom` }).toEqual({ version: 1, factor: 1.25 });
    expect(await mainFactorOf(first), `${here.label}'s page at 125 %`).toBe(1.25);
    await s.quit(first);

    // the peer on the same profile: its page at 100 %; its sidebar folded, so its layout store writes the file whole; a quit
    const old = await s.launch({}, peer.root);
    await s.ready(old.page);
    const theirs = await mainFactorOf(old);
    expect(theirs, `${peer.label} opens at 100 %`).toBe(1);
    await old.maws.app.evaluate(({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows().find((w) => w.isVisible())!.setBounds(bounds), WIDE);
    expect(sidebarFolded(s.userData), 'the sidebar not folded before the peer folds it').not.toBe(true);
    await menu(old.maws.app, 'sidebar.toggle');
    await expect.poll(() => sidebarFolded(s.userData), { timeout: 20_000, message: `${peer.label} wrote its fold to layout.json` }).toBe(true);
    await s.quit(old);
    const written = storedLayout(s.userData);
    expect(sidebarFolded(s.userData), `${peer.label} wrote layout.json`).toBe(true);
    expect(written[WINDOW_ZOOM_KEY], `${peer.label} wrote the file back with the key it does not name`).toEqual({ version: 1, factor: 1.25 });

    // this build again: the window at 125 % as it opens
    const again = await s.launch();
    await s.ready(again.page);
    expect(await mainFactorOf(again), `${here.label} opens at the stored factor`).toBe(1.25);
    await expect.poll(() => zoomOfPage(again.page), { message: `${here.label}'s zoom store reads the stored factor` }).toBe(1.25);
    await s.quit(again);
    record([`${WINDOW_ZOOM_KEY}: ${here.label} (wire ${wireOf(here)}) stored 1.25; ${peer.label} (wire ${wireOf(peer)}) opened at ${theirs} and wrote layout.json with the key kept; ${here.label} opened again at 1.25`]);
  });
});

// P5 O3-D M6, acceptance 11's second half (docs/doperpowers/plans/2026-10-29-p5-o3-d-cutover.md, Interfaces §L; the
// architect's rulings D29 and D32). This build's app on the daemon shape leaves its private `mawsd` running the spine
// over a post-D profile (the index at 14, the settings split); an O2-era app (the peer, before O3-A: it takes no
// spine.lock and lists no `machine.spine`) is then launched on the daemon shape over it. What the scene asserts, each
// with the ruling it rests on:
//   1. the relay's refusal (§L; D32): `mawsd` answers the old app's engine-host.sock hello `refuse wire` on its own
//      account, with its own identity, and the old app's main reads the refusal;
//   2. the yield (§L; D32): the old app holds no spine.lock, so `mawsd` yields its spine to that pid, releasing it
//      within REFUSAL_TO_RELEASE_MS of the refusal (a late or missing release fails as a §L ordering failure);
//   3. the old app's index unavailable (acceptance 11's wording; D32): its own main opens the index `mawsd` migrated to
//      14 and finds it newer than it knows (13), so leaves it unopened for its run (which keeps index.sqlite out of the
//      two writers' overlap below);
//   4. the post-D `mawsd` writes no spine file after the refusal (D32; the architect's ruling, fix round 1 item 5), per
//      process, since the old app's main runs a spine of its own on the same files from its launch (before O3-A the
//      spine is main's) and a file's bytes cannot say which process wrote them:
//      (a) from the refusal to `[spine] released` its only spine writes are its stores closing (the index's WAL
//          checkpointed, -wal and -shm removed): src/mawsd/process-yield.test.ts pins it on the built `mawsd`;
//      (b) at the release and at the window's end it holds no spine file open (lsof), or it is gone;
//      (c) no writer at idle: every spine file (SPINE_PATHS, test/support/spine-files.ts) byte-identical over 10 s
//          after the release while the old app idles.
//      The overlap is bounded and recorded: the refusal-to-release and the old app's launch-to-release times are
//      annotated, with the first spine file change seen after the old app's launch.
// What follows is O2's downgrade, which D29 keeps: the old app's `watchDaemon` asks `daemon.restart` of a private daemon
// of another build, so the post-D `mawsd` exits 75 and the old app's own build of `mawsd` (which runs no spine) serves
// it, its main running its spine alone with the index unavailable to it. The scene records what it sees of that end
// state and asserts none of it: the window between the refusal and the restart is a race of the old app's two sockets.
test('(pre-O3 app, daemon) an O2-era app on a profile whose mawsd runs the spine is refused at the relay, the spine yields to it, its index is unavailable, and no spine file changes while it idles', async () => {
  const { here, peer } = builds();
  test.skip(takesSpineLock(peer) || peer.manifest.minor < DAEMON_SHAPE_MINOR, `the peer (wire ${wireOf(peer)}) is not an O2-era build: it takes spine.lock, or knows no daemon shape; this scene runs with --peer <O2-era master sha>`);
  await withScratch('xb-pre-o3', async (s) => {
    const said: string[] = [`${here.label} (wire ${wireOf(here)}) on the daemon shape runs the spine in its mawsd; ${peer.label} (wire ${wireOf(peer)}), from before O3-A, launches on the daemon shape over it`];
    // this build's app makes the profile post-D (its mawsd's spine loads: spine.lock, the split, the index at 14), then quits
    const first = await s.launch({ MAWS_HOST_MODE: 'daemon' });
    const own = await s.ready(first.page, onShape('daemon'));
    await s.record(first.page); // the seeded session in the spine's index: the spine is loaded
    const daemon = own.daemon!.pid;
    await s.quit(first);
    expect(isAlive(daemon), 'this build’s mawsd outlives its app').toBe(true);
    expect(spineLockOf(s.userData)?.pid, 'mawsd holds spine.lock').toBe(daemon);
    const reached = await reachMachine(daemonPaths(s.userData), { build: 'e2e-cross-build' });
    if (!reached.ok) throw new Error(`machine.sock: ${reached.state}: ${reached.why}`);
    const status = await reached.link.request('daemon.status', undefined);
    reached.link.close();
    expect(status, 'mawsd runs the spine, loaded').toMatchObject({ ok: true, value: { pid: daemon, spine: { state: 'loaded' } } });
    const logFrom = s.daemonLog().length; // what this build's mawsd says from here

    // the O2-era app, on the daemon shape over the same profile. Its own main runs a spine from its start (before O3-A
    // the spine is main's), so the first change to a spine file after its launch is sampled, for the order's record
    const beforeOld = spineFiles(s.userData);
    const launchedAt = Date.now();
    let firstSpineChange: { at: number; path: string } | null = null;
    const sampler = setInterval(() => {
      if (firstSpineChange !== null) return;
      const now = spineFiles(s.userData);
      const path = [...new Set([...beforeOld.keys(), ...now.keys()])].find((key) => beforeOld.get(key) !== now.get(key));
      if (path !== undefined) firstSpineChange = { at: Date.now(), path };
    }, 100);
    sampler.unref(); // a failure before its clearInterval leaves it holding nothing (it stops sampling at its first change)
    const old = await s.launch({ MAWS_HOST_MODE: 'daemon' }, peer.root).catch((error: unknown) => {
      clearInterval(sampler);
      throw error;
    });
    const oldPid = old.child.pid!;
    const daemonSaid = () => s.daemonLog().slice(logFrom);
    // The race §L leaves between the old app's two sockets (fix round 1, item 4): its main connects machine.sock and
    // engine-host.sock at once (host-supervisor.ts's start), and O2's `watchDaemon` checks the build and asks
    // `daemon.restart` on machine.sock's readiness alone. Each competing event in the order mawsd logged it, so a
    // restart that came before the refusal fails here naming the order, not on a generic wait.
    const refusedLine = `engine-host.sock: refuse wire to appPid ${oldPid} (build `;
    const competing = () => {
      const log = daemonSaid();
      const at = (needle: string) => log.indexOf(needle);
      return ([['relay refusal', at(refusedLine)], ['daemon.restart received', at('restart asked')], ['yield', at(`[spine] yielding to pid ${oldPid}`)], ['exit', at('exiting (')]] as const)
        .filter(([, index]) => index >= 0)
        .sort((a, b) => a[1] - b[1])
        .map(([name]) => name);
    };
    // each event's time from the old app's launch, by its log line's own stamp (the supervisor log's ISO prefix)
    const timed = () => {
      const lines = daemonSaid().split('\n');
      const when = (needle: string) => {
        const line = lines.find((l) => l.includes(needle));
        return line === undefined ? null : Date.parse(line.slice(0, 24)) - launchedAt;
      };
      const change = firstSpineChange as { at: number; path: string } | null;
      return [
        `relay refusal +${when(refusedLine)} ms`, `daemon.restart received +${when('restart asked')} ms`, `yield +${when(`[spine] yielding to pid ${oldPid}`)} ms`,
        `released +${when('[spine] released')} ms`, `exit +${when('exiting (')} ms`,
        `first spine file change ${change === null ? 'none seen' : `+${change.at - launchedAt} ms (${change.path})`}`,
      ].join('; ');
    };
    await expect.poll(() => competing().some((name) => name === 'relay refusal' || name === 'daemon.restart received') || !isAlive(daemon), { timeout: 30_000, message: 'mawsd hears the old app: its hello at the relay, or its restart' }).toBe(true);
    const order = competing();
    said.push(`  order in mawsd's log: ${order.join(' → ') || 'nothing'}; the old app: ${old.output().split('\n').filter((line) => line.includes('asking it to restart') || /speaks wire \S+ with |is incompatible \(wire\)/.test(line)).map((line) => line.trim()).join(' | ') || 'nothing yet'}`);
    if (!order.includes('relay refusal') || order.indexOf('daemon.restart received') >= 0 && order.indexOf('daemon.restart received') < order.indexOf('relay refusal')) {
      clearInterval(sampler);
      said.push(`  times from the old app's launch: ${timed()}`);
      await test.info().attach('pre-o3-order', { body: `${said.join('\n')}\n\n--- mawsd.log since the old app's launch\n${daemonSaid()}\n--- the old app's output\n${old.output()}`, contentType: 'text/plain' });
      throw new Error(`§L ordering: the old app's daemon.restart reached mawsd before its relay hello was refused (D29); order: ${order.join(' → ') || 'nothing'}`);
    }
    // 1. the relay's refusal: mawsd's own `refuse wire`, and the old app's main reading it
    expect(daemonSaid(), 'mawsd refuses the old app’s hello at the relay').toContain(refusedLine);
    expect(daemonSaid(), 'its hello lists no machine.spine, and it holds no spine.lock').toMatch(new RegExp(`refuse wire to appPid ${oldPid} \\(build [^)]+\\): its hello lists no machine\\.spine, so it runs a spine of its own\n`));
    // P5 O4 M4 (D45): the refusal says at least one live session, so the old app's main waits on it (its banner) rather
    // than replacing mawsd in a loop
    await expect.poll(() => old.output(), { timeout: 30_000, message: 'the old app’s main reads the refusal of its wire and waits on it' }).toMatch(/is incompatible \(wire\) and runs [1-9]\d* sessions; waiting/);
    // 2. the yield: to the old app's pid, the loaded spine released within the yield's own bound of the refusal
    expect(daemonSaid(), 'mawsd yields its spine to the old app').toContain(`[spine] yielding to pid ${oldPid}, an app that runs its own spine`);
    const releasedSaid = () => daemonSaid().slice(daemonSaid().indexOf('[spine] yielding to pid')).includes('[spine] released');
    for (const until = Date.now() + REFUSAL_TO_RELEASE_MS + 5_000; !releasedSaid() && isAlive(daemon) && Date.now() < until; ) await old.page.waitForTimeout(250);
    const stamp = (needle: string) => {
      const line = daemonSaid().split('\n').find((l) => l.includes(needle));
      return line === undefined ? null : Date.parse(line.slice(0, 24));
    };
    if (!releasedSaid()) {
      clearInterval(sampler);
      said.push(`  times from the old app's launch: ${timed()}`);
      await test.info().attach('pre-o3-order', { body: `${said.join('\n')}\n\n--- mawsd.log since the old app's launch\n${daemonSaid()}\n--- the old app's output\n${old.output()}`, contentType: 'text/plain' });
      throw new Error(`§L ordering: the spine yielded to pid ${oldPid} was not released ${isAlive(daemon) ? `within ${REFUSAL_TO_RELEASE_MS + 5_000} ms` : 'before mawsd ended'}; order: ${competing().join(' → ')}`);
    }
    const refusalToReleaseMs = stamp('[spine] released')! - stamp(refusedLine)!;
    test.info().annotations.push({ type: 'pre-O3 overlap', description: `refusal → released ${refusalToReleaseMs} ms; the old app's launch → released ${stamp('[spine] released')! - launchedAt} ms` });
    expect(refusalToReleaseMs, '§L ordering: the yielded spine released within the yield’s own bound of the refusal').toBeLessThanOrEqual(REFUSAL_TO_RELEASE_MS);
    // 4(b) at the release: the post-D mawsd holds no spine file open, or is gone
    expect(isAlive(daemon) ? spineFilesOpen(daemon, s.userData) : [], 'released: the post-D mawsd holds no spine file open').toEqual([]);
    // 3. the old app's index unavailable: the version mawsd migrated it to is newer than the old build knows
    await expect.poll(() => old.output(), { timeout: 30_000, message: 'the old app finds the index unavailable' }).toMatch(/user_version 14 is newer than this app knows \(13\); the index is unavailable this run/);
    // 4(c) no writer at idle: no spine file changes over 10 s after the release while the old app idles; 4(b) again at the
    // window's end. 4(a), the release's own writes, is src/mawsd/process-yield.test.ts's
    clearInterval(sampler);
    said.push(`  times from the old app's launch: ${timed()}`);
    const afterYield = spineFiles(s.userData);
    await old.page.waitForTimeout(10_000);
    expect(spineFiles(s.userData), 'no writer at idle: every spine file byte-identical over 10 s after the release, and none new').toEqual(afterYield);
    expect(isAlive(daemon) ? spineFilesOpen(daemon, s.userData) : [], 'the window’s end: the post-D mawsd holds no spine file open').toEqual([]);
    said.push(`  refused: ${daemonSaid().split('\n').find((line) => line.includes(`refuse wire to appPid ${oldPid}`))?.trim()}`);
    said.push(`  yielded: ${daemonSaid().split('\n').filter((line) => line.includes('[spine] ')).map((line) => line.trim()).join(' | ')}`);
    said.push(`  the old app's index: ${old.output().split('\n').find((line) => line.includes('is newer than this app knows'))?.trim()}`);
    said.push(`  no writer at idle: spine files unchanged over 10 s after the release (${afterYield.size} entries); the post-D mawsd held none open at the release and at the end`);
    // O2's downgrade (D29), recorded, not asserted
    const lock = s.daemonLock();
    said.push(`  then (O2's downgrade, D29; recorded only): mawsd pid ${daemon} ${isAlive(daemon) ? 'still runs' : `exited${s.daemonLog().includes('exited (restart, code 75)') ? ' 75 at the old app’s daemon.restart' : ''}`}; the profile’s mawsd lock names ${lock === null ? 'nothing' : `pid ${lock.pid}`}; spine.lock ${spineLockOf(s.userData) === null ? 'absent' : `names pid ${spineLockOf(s.userData)!.pid}`}`);
    record(said);
  });
});

// P5 O4 M4, acceptance 10's refusal (docs/doperpowers/plans/2026-10-31-p5-o4-services.md, D11, D31, D37, D45). This
// build's app on the daemon shape leaves its private `mawsd` running the connectors, over a grant it adopted (sealed as a
// pre-O4 build kept it, format 1, adopted to format 2 at a launch), with a short idle time and nothing live. The peer's
// app, from O3-D to before O4 (its hello lists `machine.spine` and no `machine.connectors`), is then launched on the
// daemon shape over it. Asserted:
//   1. the refusal on the three sockets the app says hello on: `mawsd`'s own `refuse wire` line on engine-host.sock,
//      machine.sock and pty-host.sock, naming `machine.connectors`;
//   2. the update banner: the refusal says at least one live session (D45), so the old app's main waits on it, and its
//      window says so;
//   3. the banner's promise: `mawsd` exits, by the restart if the old app's build check asked one, else by itself once
//      idle with only the refused app asking (a refused hello is no client on its idle clock); and a `mawsd` of this
//      build that a restart re-executed exits by its idle clock too.
// Recorded, not asserted: the old app's build check (src/main/hosts/daemon.ts asks a private daemon of another build
// `daemon.restart` at the machine host's first ready), D11's residual (what the refused app's `connectors.servers`
// answers, and whether its Connectors sheet, with a Forget that would unlink a file, can be reached, from the page's tab
// this build's app left open, else from the library), and what follows the idle exit: which build's `mawsd` the profile
// runs next, and whether the old app's next hello gets through. Skipped for an O2-era peer (the (pre-O3 app, daemon)
// scene's) and for a peer that lists `machine.connectors` (an app from O4 on: no refusal to show), so the scene stays
// right once O4 lands on master.
const BUILD_CHECK_WINDOW_MS = 10_000; // the refused app watched this long after its banner, for its build check
const PRE_O4_IDLE_MS = 90_000; // mawsd's idle time here (MAWS_E2E_SUPERVISOR_IDLE_MS): past the scene's reads of the refused app
const AFTER_EXIT_MS = 30_000; // what follows the idle exit, watched this long (the old app asks again every 5 s)
const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('(pre-O4 app, daemon) an app from before O4 over this build’s mawsd is refused on its three sockets, naming machine.connectors, shows the update banner, and mawsd still exits once idle; its build check, its reach to a Connectors sheet and what follows the exit are recorded', async () => {
  test.setTimeout(480_000);
  const { here, peer } = builds();
  const spineReader = peer.manifest.capabilities.includes(MACHINE_SPINE_CAPABILITY);
  test.skip(!appObeysConnectors(here) || !spineReader || appObeysConnectors(peer), `the peer (wire ${wireOf(peer)}) is not an app from O3-D to before O4: it lists ${spineReader ? CONNECTORS_CLIENT_CAPABILITY : `no ${MACHINE_SPINE_CAPABILITY} (the (pre-O3 app, daemon) scene's peer)`}`);
  await withScratch('xb-pre-o4', async (s) => {
    const said = [`${here.label} (wire ${wireOf(here)}) on the daemon shape runs the connectors in its mawsd; ${peer.label} (wire ${wireOf(peer)}), from before O4, launches on the daemon shape over it`];
    const env = { MAWS_HOST_MODE: 'daemon', MAWS_E2E_SUPERVISOR_IDLE_MS: String(PRE_O4_IDLE_MS) }; // mawsd's idle time, through its spine's host.configure
    // this build's app: a grant sealed as a pre-O4 build kept it, and a page whose header offers the Connectors sheet,
    // its tab left open; the grant's file is written after the quit, so the next launch adopts it
    const first = await s.launch(env);
    await s.ready(first.page, onShape('daemon'));
    const grant = await sealLegacyGrant(first, s);
    const artifactId = await createGrantsPage(first.page);
    expect((await openGrantsSheet(first.page, artifactId)).missing, 'this build’s Connectors sheet opens from the page’s header').toBeNull();
    await s.quit(first);
    writeLegacySealed(oauthDirOf(s.userData), grant.id, grant.sealed);
    const second = await s.launch(env);
    const served = await s.ready(second.page, onShape('daemon'));
    const daemon = served.daemon!.pid;
    const ours = served.daemon!.build.buildId;
    await expectAdopted(second, s, grant.id);
    await s.quit(second);
    const quitAt = Date.now();
    expect(isAlive(daemon), 'this build’s mawsd outlives its app').toBe(true);
    said.push(`  this build's mawsd pid ${daemon} (build ${ours}) runs, idle time ${PRE_O4_IDLE_MS / 1000} s, nothing live; grant ${grant.id} adopted (format 2)`);
    const logFrom = s.daemonLog().length; // what this build's mawsd says from here

    // the pre-O4 app, on the daemon shape over it
    const old = await s.launch({ MAWS_HOST_MODE: 'daemon' }, peer.root);
    const oldPid = old.child.pid!;
    const daemonSaid = () => s.daemonLog().slice(logFrom);
    const sockets = ['engine-host.sock', 'machine.sock', 'pty-host.sock'] as const;
    const refusal = (socket: string) => new RegExp(`${literally(socket)}: refuse wire to appPid ${oldPid} \\(build [^)]+\\): its hello lists no ${literally(CONNECTORS_CLIENT_CAPABILITY)}`);
    const updateBanner = banner(old.page, 'MAWS was updated and cannot talk to the previous supervisor');
    const evidence = (label: string) => test.info().attach(label, { body: `${said.join('\n')}\n\n--- mawsd.log since the old app's launch\n${daemonSaid()}\n--- the old app's output\n${old.output()}`, contentType: 'text/plain' });
    try {
      // 1. the refusal on the three sockets
      for (const socket of sockets) await expect.poll(daemonSaid, { timeout: 30_000, message: `mawsd refuses the old app’s hello on ${socket}, naming ${CONNECTORS_CLIENT_CAPABILITY}` }).toMatch(refusal(socket));
      // 2. the update banner: the refusal says a session is live (D45), so the old app's main waits on it
      await expect.poll(() => old.output(), { timeout: 30_000, message: 'the old app’s main reads the refusal of its wire and waits on it' }).toMatch(/is incompatible \(wire\) and runs [1-9]\d* sessions; waiting/);
      await expect(updateBanner, 'the old app’s update banner').toBeVisible({ timeout: 30_000 });
    } catch (error) {
      await evidence('pre-o4-refusal');
      throw error;
    }
    said.push(`  refused: ${sockets.map((socket) => daemonSaid().split('\n').find((line) => refusal(socket).test(line))?.trim()).join(' | ')}`);
    said.push(`  the old app: ${old.output().split('\n').find((line) => /is incompatible \(wire\)/.test(line))?.trim()}; its banner: ${(await updateBanner.textContent())?.trim()}`);
    said.push(`  the spine: ${daemonSaid().includes(`[spine] yielding to pid ${oldPid}`) ? `yielded to pid ${oldPid}` : 'not yielded to the refused app'}`);

    // recorded: the old app's build check
    await old.page.waitForTimeout(BUILD_CHECK_WINDOW_MS);
    const checked = daemonSaid();
    const asked = checked.indexOf('restart asked');
    said.push(`  the build check (recorded): ${asked < 0 ? `no daemon.restart from the old app within ${BUILD_CHECK_WINDOW_MS / 1000} s of its banner` : `the old app asked daemon.restart; mawsd pid ${daemon} ${isAlive(daemon) ? 'still runs' : 'exited'}`}`);

    // recorded: D11's residual, what the refused app can still reach of the sealed store
    const listed = await unreadableRows(old.page, artifactId);
    const reach = await openGrantsSheet(old.page, artifactId, true);
    const shown = reach.missing === null ? await unreadableRowsShown(old.page).count() : 0;
    said.push(
      `  D11's residual (recorded, ${Math.round((Date.now() - quitAt) / 1000)} s after this build's app quit, mawsd ${isAlive(daemon) ? 'still up' : 'gone'}): the refused app's connectors.servers ${typeof listed === 'string' ? `answers ${listed}` : `lists ${listed.length} unreadable rows${listed.includes(grant.id) ? ', the adopted grant among them' : ''}`}; its Connectors sheet, sought from ${reach.from}, ${reach.missing === null ? `opens, with ${shown} unreadable rows, each with a Forget that would unlink its file` : `is not reachable: ${reach.missing} did not show`}`,
    );
    expect(sealedFormat(s.userData, grant.id), 'the adopted grant is as this build left it').toBe(2);

    // 3. the banner's promise: mawsd exits, by the restart the build check asked or, the refused app its only asker, by
    // its idle clock (the restart is read again at the exit: one asked after the window above is still the old app's)
    let restarted = asked >= 0;
    try {
      await expect.poll(() => isAlive(daemon), { timeout: PRE_O4_IDLE_MS + 60_000, message: restarted ? 'mawsd exits at the restart the old app asked' : 'mawsd exits once idle, with only the refused app asking' }).toBe(false);
      restarted = daemonSaid().includes('restart asked');
      expect(daemonSaid(), restarted ? 'its exit by the restart' : 'its idle exit').toMatch(restarted ? /restart asked\n(?:.*\n)*?.*exiting \(restart\)/ : /no client, both hosts parked and no hold for the idle time\n(?:.*\n)*?.*exiting \(idle\)/);
    } catch (error) {
      await evidence('pre-o4-exit');
      throw error;
    }
    const exitedAt = Date.now();
    const exitLogAt = s.daemonLog().length;
    const oldFrom = old.output().length;
    said.push(`  the exit: mawsd pid ${daemon} gone ${Math.round((exitedAt - quitAt) / 1000)} s after this build's app quit, ${restarted ? 'by the restart the old app asked' : 'by its idle clock'}`);

    // recorded: what follows the exit, as the old app asks again
    await old.page.waitForTimeout(AFTER_EXIT_MS);
    const lock = s.daemonLock();
    const oldBuild = await invoke(old.page, 'host.status', undefined).then((answer) => (answer.ok ? answer.value.appBuildId : null), () => null);
    const whose = lock === null ? 'none' : lock.buildId === ours ? 'this build’s' : lock.buildId === oldBuild ? 'the old app’s build' : 'another build';
    const connected = old.output().slice(oldFrom).split('\n').filter((line) => line.includes('connected to supervisor pid')).map((line) => line.trim());
    said.push(
      `  after the exit (recorded, ${AFTER_EXIT_MS / 1000} s): the profile's mawsd ${lock === null ? 'is none' : `is pid ${lock.pid} build ${lock.buildId} (${whose}), ${isAlive(lock.pid) ? 'running' : 'gone'}`}; the old app ${connected.length > 0 ? `got through: ${connected.join(' | ')}` : 'got no welcome'}; its banner ${(await updateBanner.count()) > 0 ? 'still shows' : 'is gone'}`,
    );

    // 3, after a restart: a mawsd of this build that it re-executed keeps the banner's promise too, exiting by its idle
    // clock with only the refused app asking (no app of this build configures it: its idle time is the default's)
    if (restarted && lock !== null && lock.pid !== daemon && lock.buildId === ours) {
      test.setTimeout(test.info().timeout + DEFAULT_IDLE_EXIT_MS + 120_000);
      const replacementSaid = () => s.daemonLog().slice(exitLogAt);
      try {
        await expect.poll(() => isAlive(lock.pid), { timeout: DEFAULT_IDLE_EXIT_MS + 60_000, message: `the replacement mawsd pid ${lock.pid} of this build exits once idle, with only the refused app asking` }).toBe(false);
        expect(replacementSaid(), 'the replacement’s idle exit').toMatch(/no client, both hosts parked and no hold for the idle time\n(?:.*\n)*?.*exiting \(idle\)/);
      } catch (error) {
        await evidence('pre-o4-replacement-exit');
        throw error;
      }
      said.push(`  the replacement: mawsd pid ${lock.pid} of this build, re-executed by the restart, exited by its idle clock`);
    }
    record(said);
  });
});

// ---- P5 O5 M4: the render service across builds, on a unit `mawsd` of the other build (acceptance 10) ------------------

const rendersOn = (build: Build) => build.manifest.capabilities.includes('machine.render');
const UNIT_SKIP = process.platform !== 'darwin' ? 'a unit mawsd is a LaunchAgent: macOS alone' : ciRefusal(process.env);
// The unit's environment beside its own: the e2e mark (its seams, daemon.e2eRender), the scratch engine store and usage
// directory, as a launch gives a private daemon (./support/scratch-env.ts)
const unitEnv = (userData: string): Record<string, string> => ({ MAWS_E2E: '1', CLAUDE_CONFIG_DIR: join(userData, 'claude-config'), MAWS_CLAUDE_USAGE_DIR: join(userData, 'claude-usage'), MAWS_MACHINE_ROLE: 'laptop' });
const RENDER_PAGE = '<!doctype html><html><head><title>Render</title></head><body style="margin:0;background:#2a6"><p>CROSS_BUILD_RENDER</p></body></html>';

async function withUnit(s: Scratch, build: Build, name: string, body: (unit: UnitDaemon) => Promise<void>, env: Record<string, string> = {} /* P5 O17 M7: the scene's own */): Promise<void> {
  const unit = await installUnitDaemon({ root: build.root ?? REPO_ROOT, userData: s.userData, label: e2eLabel(runIdOf(process.env), name), env: { ...unitEnv(s.userData), ...env } });
  s.daemons.add(unit.pid);
  try {
    await body(unit);
  } finally {
    unit.remove(); // before the scratch's cleanup ends its processes: KeepAlive would restart a killed unit
  }
}

async function createPage(run: Run): Promise<{ id: string; revision: number }> {
  const created = (await run.page.evaluate(
    (html) => window.maws.invoke('artifacts.create' as never, { kind: 'html', title: 'Cross-build render', content: { bytes: new TextEncoder().encode(html), name: 'index.html' } } as never),
    RENDER_PAGE,
  )) as { ok: true; value: { artifact: { id: string; revision: number } } } | { ok: false; error: { message: string } };
  if (!created.ok) throw new Error(`artifacts.create failed: ${created.error.message}`);
  return created.value.artifact;
}
const exported = async (run: Run, input: Record<string, unknown>) => {
  const answer = (await run.page.evaluate((i) => window.maws.invoke('artifacts.export' as never, i as never), input)) as { ok: true; value: { path: string; revision: number } } | { ok: false; error: { code: string; message: string } };
  if (!answer.ok) throw new Error(`artifacts.export ${JSON.stringify(input)}: ${answer.error.code} ${answer.error.message}`);
  return answer.value;
};
const machineWelcome = (output: string, daemonPid: number) => output.split('\n').filter((line) => line.includes(`connected to supervisor pid ${daemonPid} build `)).at(-1) ?? '';

test('(update, render) this build’s app on the peer’s unit mawsd, which lists no machine.render: main keeps its capture and export services; the library’s Export and Send to’s are answered in main', async () => {
  const { here, peer, newer } = builds();
  test.skip(here !== newer || rendersOn(peer) || !rendersOn(here) || !peer.manifest.capabilities.includes('machine.spine'), `the peer (wire ${wireOf(peer)}) is not an older build of the daemon shape before the render service`);
  test.skip(UNIT_SKIP !== null, UNIT_SKIP ?? '');
  await withScratch('xb-render-update', async (s) => {
    await withUnit(s, peer, 'xb-render-update', async (unit) => {
      const said = [`${here.label} (wire ${wireOf(here)}) on ${peer.label}'s unit mawsd (wire ${wireOf(peer)}), pid ${unit.pid}`];
      const run = await s.launch({ MAWS_HOST_MODE: 'daemon' });
      await s.ready(run.page, (st) => st.daemon?.pid === unit.pid, 60_000);
      expect(run.output(), 'the build check leaves a unit of another bundle as it is').toContain(`mawsd pid ${unit.pid} runs build `);
      expect(run.output()).toContain('its unit runs another bundle, so it is left as it is');
      const welcome = machineWelcome(run.output(), unit.pid);
      expect(welcome, "main's log: the unit mawsd's welcome").not.toBe('');
      expect(welcome, 'the peer’s mawsd lists no machine.render').not.toContain('machine.render');

      const { id, revision } = await createPage(run);
      const page = await run.maws.app.evaluate(async ({ session }, url) => {
        const response = await session.defaultSession.fetch(url);
        return { status: response.status, text: await response.text() };
      }, `maws-artifact://${id}/live/index.html`);
      expect(page.status, 'the page loads through main’s handler').toBe(200);
      expect(page.text).toContain('CROSS_BUILD_RENDER');
      // main's capture service, composed as today: the capture seam runs it in main (__maws_captures)
      const captured = (await run.maws.app.evaluate(
        (_electron, request) => (globalThis as unknown as { __maws_captures: { capture(r: unknown): Promise<{ ok: boolean; width?: number; error?: string }> } }).__maws_captures.capture(request),
        { appSessionId: 'xb-render', requestId: 'xb-render-1', artifactId: id, revision, width: 640, height: 480 },
      )) as { ok: boolean; width?: number; error?: string };
      expect(captured, JSON.stringify(captured).slice(0, 300)).toMatchObject({ ok: true, width: 640 });
      // artifacts.export, machine-owned: the router answers it in main while the daemon lists no machine.render
      const pdf = await exported(run, { artifactId: id, format: 'pdf' });
      expect(pdf.path.startsWith(join(s.userData, 'artifacts', id, 'exports'))).toBe(true);
      expect(readFileSync(pdf.path).subarray(0, 5).toString('latin1')).toBe('%PDF-');
      const sendTo = await exported(run, { artifactId: id, format: 'png', width: 640, height: 480, dialect: 'notion' }); // Send to's export, its dialect on the wire
      expect(readFileSync(sendTo.path).subarray(1, 4).toString('latin1')).toBe('PNG');
      expect(s.daemonLog(), 'the peer’s mawsd rendered nothing').not.toMatch(/\[render\]|\[render-host\]/);
      said.push(`  welcome: ${welcome.trim()}`, `  page, capture (640x480), library Export (${pdf.path}) and Send to's export (${sendTo.path}) answered in main`);
      await s.quit(run);
      record(said);
    });
  });
});

// P5 O17 M7 (docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, Interfaces §A's "any app" cell, R5): an app from before
// O17 (the peer) over this build's `mawsd`. A private `mawsd` of another build would be restarted by the app's build
// check, so this build's runs as the profile's unit, as in (update, render). The session starts through the ordinary
// start path on the cua engine stub (test/support/cua-engine.ts), whose connector dials `mawsd`'s socket for it: with the
// app attached `mawsd` relays it to the app's own socket (O5 M5), the app makes the tab, the render host starts nothing,
// and the engine host holds no browser work for it (an app's tabs are never browser work: they keep today's release). At
// the app's quit the session reads this build's headless route. The app's cua sockets (`<profile>/browser/cua`, with no
// fallback directory) fit sun_path only under a short root, so the scratch is a short one under /tmp (removed with it). Run on the crossing the
// landing's gate stages (the peer at O16's merge, both listing host.holder): the handover crossing calls no `awayOnKept`,
// so this cell stands on its own rather than in it.
test('(pre-O17 app, unit mawsd) the peer’s app over this build’s unit mawsd: the agent’s browser relayed to the app’s own tabs, which hold no browser work; at the app’s quit the session reads this build’s headless route', async () => {
  const { here, peer } = builds();
  test.skip(hostsBrowserWork(peer) || !hostsBrowserWork(here) || !appObeysConnectors(peer) || !('commands.machine.client' in peer.manifest.entries), `the peer (wire ${wireOf(peer)}) is not an app from O5 M5 to before O17 that this build's mawsd serves`);
  test.skip(UNIT_SKIP !== null, UNIT_SKIP ?? '');
  test.setTimeout(300_000);
  const pages = await startHeadlessPages();
  try {
    await withScratch('xb-o17-app', async (s) => {
      const bin = writeCuaEngine(join(s.root, 'cua-engine'), { ready: true, retry: true, control: true, lifeMs: 600_000 });
      await withUnit(s, here, 'xb-o17-app', async (unit) => {
        const said = [`${peer.label}'s app (wire ${wireOf(peer)}) on ${here.label}'s unit mawsd (wire ${wireOf(here)}), pid ${unit.pid}`];
        const run = await s.launch({ MAWS_HOST_MODE: 'daemon' }, peer.root);
        await s.ready(run.page, (st) => st.daemon?.pid === unit.pid, 60_000);
        expect(run.output(), 'the peer’s build check leaves a unit of another bundle as it is').toContain('its unit runs another bundle, so it is left as it is');
        // the engine store the unit's engine host reads (unitEnv): the repository trusted, the user's mode `default`
        const configDir = join(s.userData, 'claude-config');
        writeFileSync(join(configDir, '.claude.json'), `${JSON.stringify({ projects: { [s.repo]: { hasTrustDialogAccepted: true } } })}\n`);
        writeFileSync(join(configDir, 'settings.json'), `${JSON.stringify({ permissions: { defaultMode: 'default' } })}\n`);
        const reached = await reachMachine(daemonPaths(s.userData), { build: 'e2e-cross-build-o17-app' });
        if (!reached.ok) throw new Error(`machine.sock: ${reached.state}: ${reached.why}`);
        const link = reached.link;
        try {
          const ask = async <T,>(name: string, input?: unknown): Promise<T> => {
            const answer = await link.request(name, input, 30_000);
            if (!answer.ok) throw new Error(`${name}: ${answer.error.code}: ${answer.error.message}`);
            return answer.value as T;
          };
          const browserOf = async (id: AppSessionId) => (await ask<{ browser?: unknown }>('session.capabilities', { appSessionId: id })).browser;
          const holdOf = async (id: AppSessionId) => (await ask<{ work?: { holds?: { browser?: string } } }>('session.status', { appSessionId: id })).work?.holds?.browser;
          const project = await ask<{ id: string }>('session.projects.add', { directory: s.repo });
          const { appSessionId: id } = await ask<{ appSessionId: AppSessionId }>('session.create', { projectId: project.id, location: { kind: 'directory', path: s.repo } });
          expect(await ask('session.start', { appSessionId: id, message: { content: 'o17 pre-O17 app', display: 'o17 pre-O17 app' }, options: { gateway: 'direct' } })).toMatchObject({ status: 'starting' });
          await expect.poll(async () => { const st = await ask<{ process: string; turn: unknown; pid: number | null }>('session.status', { appSessionId: id }).catch(() => null); return st !== null && st.process === 'ready' && st.turn === null && st.pid !== null; }, { timeout: 60_000, message: 'the session’s engine ready, its first turn ended' }).toBe(true); // prettier-ignore
          await expect.poll(() => browserOf(id), { timeout: 30_000, message: 'relayed to the attached pre-O17 app (O5 M5)' }).toEqual({ available: true, viewed: 'local' });

          let cua: ConnectorControl | null = null;
          await expect.poll(async () => (cua = await connectorControl(s.repo).catch(() => null)) !== null, { timeout: 30_000, message: 'the session’s connector listens on its control socket' }).toBe(true);
          const agent = cua!;
          try {
            await expect.poll(async () => { const answer = await agent.call('tabs.query'); return answer.ok; }, { timeout: 30_000, message: 'cua served through the relay' }).toBe(true); // prettier-ignore
            await answered('tabs.create in the app', agent.call('tabs.create', { url: pages.url('/') }));
            expect(await answered('tabs.query', agent.call<unknown[]>('tabs.query')), 'the app holds the agent’s tab').toHaveLength(1);
            expect(await holdOf(id), 'an app’s tab is no browser work (R5)').toBeUndefined();
            expect((await ask<{ render: { starts: number } }>('daemon.status')).render.starts, 'the render host started nothing').toBe(0);
            expect(s.daemonLog(), 'every snapshot this build’s engine host was told, taken').not.toMatch(/\[browser\] host\.browserWork .* failed/);
            said.push(`  relayed: ${JSON.stringify(await browserOf(id))}; the app's tab holds no browser work; the render host started nothing`);

            await s.quit(run);
            await expect.poll(() => browserOf(id), { timeout: 30_000, message: 'with the app gone, this build’s headless route' }).toEqual(SCREENCAST);
            expect(await holdOf(id), 'nothing held once the app’s tab went with it').toBeUndefined();
            said.push(`  after the app's quit: ${JSON.stringify(await browserOf(id))}, nothing held`);
          } finally {
            agent.close();
          }
          expect(await ask('session.stop', { appSessionId: id, reason: 'stop' })).toMatchObject({ exited: true });
        } finally {
          link.close();
        }
        record(said);
      }, { MAWS_E2E_ENGINE_BIN: bin });
    }, { shortRoot: true });
  } finally {
    await pages.close();
  }
});

// ---- U13a: what the wave stores, build F reads (UC-14) ---------------------------------------------------------------
// The UX wave's U13a (docs/doperpowers/plans/2026-11-12-ux-wave-U13a-one-strip.md, M5; the section's "The round trip with
// build F") stores `main.tabs` as version 3 with the one set `none`, which build F (`f1852de3a`) reads with its strict
// reader and files into its per-project sets again. Since tabs belong to a session (docs/doperpowers/specs/
// 2026-12-22-session-tabs-design.md, Binding 7), what this build shows is stored under keys of its own (`space.<session>`,
// `spaces`), and `main.tabs`, `panel.<session>` and `panel.pinned` are what the older builds are given to read: the shown
// session's tabs and one for each session shown lately. Three scenes prove it both ways, each by what the reading
// build draws or by what it writes after an act, never by reading back a key that build has not written (F writes
// `main.tabs` at its launch only when its reader rewrote the value, learnt a title, dropped a fold or replayed a change,
// else at its next change of the tabs). Each runs only with a peer that still keeps a tab set per project (its
// `stores/layout-model.ts` has `switchSet`); a skipped scene is not evidence, and the run of record is the one whose
// peer is F (`--peer-exact f1852de3a`), counted only with all three run.
//   (layout, from the peer)  the peer files tabs under two sets, pins a tab and a tool, and quits; this build opens every
//                            tab once in the space it belongs to (Binding 8: a tab of no session in the space of the
//                            session that was in front), with the pin and the tab in front, writes the one set, keeps the
//                            pinned tool and remembers the side column's session under `none` alone; a relaunch shows and
//                            stores the same; the peer again draws the pin this build gave back.
//   (layout, to the peer)    this build stores a session's space with a split, a side surface, a pinned tool and a
//                            sidebar width; the peer draws them, says nothing of an invalid value, acts, and writes every
//                            tab back; this build comes back with the space as it left it, split and order and tab in
//                            front included, the peer's acts on the rest of the window read: the tool unpinned and the
//                            sidebar folded.
//   (settings, both ways)    one field of each settings file changed through Settings, read by the other build, changed
//                            there and read back here, with no `[settings] invalid` or `cannot read` line on either side.
// UC-14's coverage for U13a: for each stored thing this landing changes or relies on, the scene that asserts F reads what
// this build wrote and writes it on, and the scene that asserts this build reads what F wrote. A later landing that
// stores something new adds its row here and extends a scene (U8's `cards.open` and `panelTools.widths`, U7b's
// `destination` and the retired tab kinds, U6's open files, any new tab kind, any field a landing adds
// to a settings file).
//   | stored                                        | F reads this build's value, and writes on             | this build reads F's value                         |
//   |-----------------------------------------------|-------------------------------------------------------|----------------------------------------------------|
//   | `main.tabs`: which tabs                       | (layout, to the peer): the tab in front drawn; every   | (layout, from the peer); the return of (layout, to |
//   |                                               | id in what F writes after its act                     | the peer)                                          |
//   | `main.tabs`: pins (this build offers none on  | the last launch of (layout, from the peer): the pin   | (layout, from the peer)                            |
//   | a main tab; one already stored stays)         | drawn from what this build wrote                      |                                                    |
//   | `main.tabs`: order, the split, the floating   | not asserted: F rebuilds them by its own rules        | not read back (Binding 7): `space.<session>` holds |
//   | card                                          | (the plan's Interfaces §H)                            | them, the return of (layout, to the peer)          |
//   | session tabs: `space.<session>`,              | (spaces, both ways): the peer keeps all of them       | (spaces, both ways): every space, place, order and |
//   | `space.@home`, `spaces`, `spaces.projected`   | through its own writes, byte for byte, and refuses no | param as left, the two tabs opened in the peer in  |
//   |                                               | value; its strip and side lists are usable            | their session, nothing twice, twice over and after |
//   |                                               |                                                       | a write cut short; the first start: (spaces, from  |
//   |                                               |                                                       | the peer)                                          |
//   | `panelTools.surfaces`, not its default        | (layout, to the peer): the pinned tool drawn; F's      | both layout scenes: the pinned tools kept,         |
//   |                                               | written value keeps `none` beside its own entries     | `contexts` back to `none` alone                    |
//   | `regions`                                     | (layout, to the peer): the width drawn; version 5 in  | the return of (layout, to the peer): the sidebar   |
//   |                                               | what F writes                                         | folded                                             |
//   | `sidebar.hidden` (U7a)                        | never written here since the attention sidebar; the   | (triage, both ways): the peer's hides are snoozed  |
//   |                                               | return of (triage, both ways): the peer's own value,  | sessions here, taken once per profile, the peer's  |
//   |                                               | as it wrote it. A build before U7a keeps the key      | value left as it was                               |
//   | the index's `triage` table (the attention     | (triage, both ways): the peer opens the profile, lists| the return of (triage, both ways): the session     |
//   | sidebar)                                      | a session completed here as an open one, and leaves   | still completed after a stay under the peer. The   |
//   |                                               | the table alone                                       | peer never writes the table                        |
//   | `sidebar.view` (the attention sidebar)        | (triage, both ways): refused nowhere, and in the file | the return: the view as this build left it         |
//   |                                               | the peer wrote after its act                          |                                                    |
//   | `destination` (U7b)                           | (destinations, both ways): F draws its tabs and keeps | the return: not restored after F wrote `main.tabs`,|
//   |                                               | the key through its write                             | and deleted. F never writes the key                |
//   | tabs of the four kinds (U7b): Settings,       | not written by this build                             | (destinations, both ways): dropped, the page of the|
//   | Customize, Projects, the library              |                                                       | one in front opened; and "(embedded profile,       |
//   |                                               |                                                       | mawsd) …"                                          |
//   | `settings.json`, `machine-settings.json`      | (settings, both ways)                                 | (settings, both ways)                              |
//   | `machine-route.json`                          | not covered: written only when the machine's default  | not covered                                        |
//   |                                               | route is set, which neither this landing nor a scene   |                                                    |
//   |                                               | does                                                  |                                                    |
//   | the index: `sessions.launch_folder`,          | (moved, from this build): F shows the session where   | (moved, from this build): this build shows what F  |
//   | `sessions.agent_folder` (UX wave U8c-2)       | its directory says, finds its transcript there (its   | shows for a session F filed last, and the facts    |
//   |                                               | resume's recorded state) and files on                 | again after the session's next row                 |
//   | U6b-1: files beside the chat                  | (files beside the chat, both ways): F draws its one   | the return: the files beside the chat, the preview |
//   | (`panel.<session>` with several Files tabs,   | Files surface with its tree, refuses no value, opens  | still the preview, the file F opened a main tab    |
//   | their `panelTools.params`; `files.tree`)      | a file as a main tab and keeps every tab and          | only; the tab F pinned still its session's own,    |
//   |                                               | `files.tree` whole; F's pin of a file's tab           | with its file; the tree's width and open folder as |
//   |                                               |                                                       | stored                                             |
//   | a take-back's stage (U4a): the session's      | (stage, its message waiting), (stage, its message     | the return of each: the stage carried forward      |
//   | stored draft, its document's `takeBack`,      | taken): F's box shows it as an ordinary draft; what   | (withdrawn and in the box; with the message taken, |
//   | kept for the seconds a take-back lasts        | F leaves at its unmount is read and is what this      | cleared, saying the agent has it), or F's draft    |
//   |                                               | build finds                                           | standing beside the message, each said             |
//   | an async ask's answer envelope (board ticket  | (envelope, to the peer): F draws the answer on its    | (envelope, from the peer): this build draws the    |
//   | 711): the user message the host writes, kept  | question's row, whole, and never the envelope as raw  | answer of the form F writes the same way           |
//   | in the session's journal and transcript       | text                                                  |                                                    |
//   | a document's `page`, on its settings node     | (document page, both ways): F reads the document,     | the return: the page still in force in a read of   |
//   | (UX wave U10b-1)                              | exports it on its own size, accepts a suggestion on   | the document and of F's version, and in its PDF;   |
//   |                                               | it and saves a version; `artifacts.status` ok         | F's own document reads the system's page           |
//   | the artifact store's `meta` key               | (space instructions, both ways): F opens the store    | the return: each Space that still exists has its   |
//   | `spaceInstructions` (U10b-4), with no         | `ok`, not `readOnly` (`user_version` 4), never reads  | text (a renamed one keeps it, marked); the entry of|
//   | migration                                     | the key, and keeps it through its rename and delete   | one F deleted is answered for nothing and dropped  |
//   |                                               | of Spaces                                             | at the next write; a Space F made has none         |
//   | a stored draft whose pasted chip carries a    | (space instructions, both ways): F's box draws the    | the return: the chip by the same name, in the box  |
//   | name (U10b-4)                                 | chip by the name stored, and its draft keeps it       | and in the draft F left                            |
//   | the artifact store (UX wave U10b-2): the key  | (deleted draft, both ways): F's `artifacts.status` is | the return of (deleted draft, both ways): the     |
//   | `agentDraft:<id>` in `meta` (the mark), an    | `ok`; the draft this build's agent deleted is not in  | delete of the draft F's person typed in is refused |
//   | agent's delete recorded in it, and a cleared  | F's library; F's person types in the agent's other    | (`why: 'unknown'`); the agent's delete made before |
//   | `deletedAt`                                   | draft and F's store holds the text                    | the stay is still undone, and the store is `ok`    |
//   | U6e: `sessions/file-grants.json`, a profile   | (an outside file, both ways), for F and for master at | the return: both files read and savable again, the |
//   | file the peer does not know; the mark `agent` | U6e's parent pin: the peer draws its Files tree and   | one beside the chat saving once more; the grants   |
//   | in a Files tab's params; the tab of a chosen  | no viewer of either, refuses no value, writes its     | file as this build left it. The mark is written    |
//   | file (a Files tab, in either place)           | pin, and leaves the grants file's bytes as they were  | only by an agent's open, which no scene here       |
//   |                                               |                                                       | replays; both peers keep a tab's params whole      |
//   |                                               |                                                       | (U6b-1's row)                                      |
//   | U6b-2: nothing stored. On the wire,           | (file frame, both ways): on the peer's mawsd this     | the second half: the peer's app on this build's    |
//   | `files.read`'s `raw` and its answer's         | build's window draws the PDF's row, with the          | unit mawsd draws its row as it always did, Open    |
//   | `identity` (`src/shared/ipc/schema/files.ts`) | sentence for a service that cannot serve it, and      | externally reaching the seam, nothing refused. A   |
//   |                                               | no frame; the peer's daemon drops `raw`, refuses      | peer from before O4 is refused by this build's     |
//   |                                               | nothing, and its Open externally reaches the seam;    | mawsd: "not run: <reason>", held by                |
//   |                                               | on this build's own mawsd the tab draws the PDF       | service.test.ts "a plain read's answer is what it  |
//   |                                               |                                                       | was" and files.test.ts "an answer with identity is |
//   |                                               |                                                       | read by a reader that does not know it as the      |
//   |                                               |                                                       | answer without it". Both peers (F, M) run it       |
//   | UX wave U5b-2: Review's and Source control's  | no new stored form; the reads, lineage and the        | no new stored form; the same block, below          |
//   | view state stays in the window's memory       | commit's tag, below                                   |                                                    |
//   | ticket 733a: a form with a segment (a         | (composed forms, to the peer): the peer draws the     | no older build writes a segment into a form; this  |
//   | promotion's exchange, a plan, a comment's     | promotion as a side question, its exchange behind a   | build's reading of what they wrote is held by      |
//   | quoted line), the user message kept in the    | pasted chip that opens to it, never the tags; (a      | composed-rows.test.ts "a row of no form carries no |
//   | session's journal and transcript              | commit's comment, to the peer): the quoted line       | ranges; the pin's writers' rows are the pin's      |
//   |                                               | behind that chip                                      | rows"; the return: this build draws it in place    |
//   | ticket 733a: an attached read whose JSON      | (composed forms, to the peer): the peer recognises no | the return: the file chip, "<title>, read at       |
//   | stands in a segment, a text block of the      | read; the bubble's text recorded whole (the words,    | revision N"; a read an older build attached is     |
//   | user message                                  | the reminder's tags and lead as text, the JSON behind | held by user-text.test.ts "a read written before   |
//   |                                               | a pasted chip that opens to it)                       | this landing is the same chip"                     |
//   | `owner_channel_sessions.advertised` (UX wave  | (to-human, to the peer): the peer opens the index,    | (to-human, from the peer): a launch the peer       |
//   | U2b): the launch's reservation, an added      | lists the session, draws its own bar and record row,  | decided at 8 reads as MAWS's to draw (`drawnBy`    |
//   | nullable column                               | launches the session again (8, no summaries value),   | `maws`, the mirror); the return of (to-human, to   |
//   |                                               | records its launch and keeps it running; the column   | the peer), read while the peer's launch still      |
//   |                                               | is left as this build wrote it                        | runs: the reservation, bound to this build's       |
//   |                                               |                                                       | earlier launch, counts for nothing (`maws`); after |
//   |                                               |                                                       | this build's last resume it is bound to the new    |
//   |                                               |                                                       | launch                                             |
//   | `index_meta`, `toHuman.foldSummaries` (UX     | (to-human, to the peer): this build turns the switch  | the return of (to-human, to the peer): the mods    |
//   | wave U2b): the summaries' switch, a key of    | off before it quits; F opens the index, lists the     | list's row still reads `summaries: false`, and     |
//   | the index's own facts                         | session and launches it, and the key is left as it    | this build's next launch carries                   |
//   |                                               | was                                                   | TO_HUMAN_FOLD_SUMMARIES=off                        |
//   | U6b-3a: nothing stored. On the wire (its      | (what changed, both ways), after its same-build       | the second half: the peer's app on this build's    |
//   | minor 56, over U2b's 55 at the chain's        | control: on the peer's mawsd this build's window      | mawsd lists the folder, shows the dirty submodule  |
//   | merge, Decision Log 13):                      | lists the folder with nothing dimmed, draws the       | and then a second change in its own Review,        |
//   | `files.list`'s entries' `ignored`, and a      | dirty submodule as a file's row, and a second         | refuses no answer and no event, and its log names  |
//   | status entry's `submodule` and                | change reaches the Changed group by the peer's        | `ignored` and `submodule` as dropped (its          |
//   | `worktreeKind`, in answers and in             | `git.changed`                                         | repository sends no `worktreeKind`). Every peer    |
//   | `git.changed`                                 |                                                       | the gate crosses runs both halves: none is skipped |
//   | U6f: nothing stored on this Mac; on the other | (another machine's outside file, the peer as that     | not staged: an older app sends none of the four    |
//   | machine U6e's grants file, ledger records of  | machine): the peer's `mawsd` as B lists no            | acts, whose names its registry does not hold;      |
//   | four names, log lines; sent: four acts behind | `rl2.outside-files`, so this build's app sends it     | the endpoint's half is test/endpoint/outside-      |
//   | `rl2.outside-files`                           | none: Open File… and a link say to update B, B's      | offers.test.ts over both builds' committed tables  |
//   |                                               | ledger and log hold nothing of them, a save inside    |                                                    |
//   |                                               | B's checkout lands. Both peers (F, M) run it          |                                                    |
//   | U6b-4c: `sessions/file-links.json`, a profile | (a followed link, both ways), for F and for M: the    | the return: both files read and savable again, the |
//   | file the peer does not know; the tab of a     | peer draws its Files tree beside the chat and no      | one beside the chat saving once more; the links    |
//   | followed file (a Files tab, a main `file`     | viewer, the main tab's refusal, refuses no value,     | file as this build left it. An older window on     |
//   | tab)                                          | writes its pin, and leaves the links file's bytes as  | this build's daemon is not staged; at the schema   |
//   |                                               | they were. On the wire, `files.follow`: (outside      | (test/cross-build/files-schema.test.ts,            |
//   |                                               | file, on the peer's daemon), for F and for M: the     | src/shared/ipc/schema.test.ts): F's and M's        |
//   |                                               | click shows the first notice and a direct             | readers drop the whole `outside` object (F also    |
//   |                                               | `files.follow` through the page's bridge answers      | `named`), while a wave reader from before U6b-4c   |
//   |                                               | unknown_command; that the click sends the follow      | that knows `outside` drops only `outside.linked`   |
//   |                                               | before its read is held by the unit (viewer.test.tsx, | and keeps `why: 'result'`, the file read-only      |
//   |                                               | W1 (b) and K11), since the page cannot observe its    |                                                    |
//   |                                               | own click's call                                      |                                                    |
//   | U6b-5b: the window's zoom, `window.zoom`      | (zoom, both ways): F opens at 100 % (its page's       | the return: this build opens at 125 %, in main's   |
//   | in `layout.json` (`{ version: 1, factor }`,   | factor in main), and after it opens a tab the file    | factor and in the window's zoom store, the key as  |
//   | main's own key, absent at 100 %)              | it writes keeps the key as this build wrote it        | this build wrote it. Run against F, M, the master  |
//   |                                               |                                                       | this landing merges into and master at b89d6d1d7   |
const keepsSets = (build: Build) => {
  const model = join(build.root ?? REPO_ROOT, 'src/renderer/src/stores/layout-model.ts');
  return existsSync(model) && readFileSync(model, 'utf8').includes('export function switchSet');
};
const keepsSetsWhy = (peer: Build) => `the peer (wire ${wireOf(peer)}) keeps no tab set per project (its stores/layout-model.ts has no switchSet): UC-14's round trip is with build F, --peer-exact f1852de3a`;
const PINNED_TOOL = 'Session info'; // a tool outside the icon row's first four, listed only when pinned or open
const PINNED_TOOL_ID = 'session-info';
const LAYOUT_PAGE = 'Cross-build layout page';
type StoredSets = { version: number; current: string; sets: Record<string, { panes: { tabs: { id: string; pinned: boolean }[]; activeTabId: string }[]; focusedPane: number }> };
type StoredSpaceKey = `space.${string}`;
type StoredSurfaces = { pinnedTools: string[]; contexts: Record<string, string>; stacks: Record<string, string[]> };
type StoredRegions = { version: number; sidebar: { width: number; collapsed: boolean } };
const layoutOf = async <T>(page: Page, key: 'main.tabs' | 'panelTools.surfaces' | 'regions' | 'spaces' | StoredSpaceKey) => value(await invoke(page, 'layout.get', { key })).value as T | null;
// The strip's tabs as mounted: under a page this build's strip is invisible, and a role query of it would find none.
const stripIds = (page: Page) => mainTabs(page).locator('[role="tab"]').evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('data-tab-id') ?? ''));
const pinnedIn = (stored: StoredSets | null) => Object.values(stored?.sets ?? {}).flatMap((set) => set.panes.flatMap((pane) => pane.tabs.filter((tab) => tab.pinned).map((tab) => tab.id)));
// The ids of a split's row, in order (the same names in this build and in the ones before it)
const paneIds = (page: Page, row: 'Left pane tabs' | 'Right pane tabs') => page.getByRole('tablist', { name: row, exact: true }).getByRole('tab').evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('data-tab-id')));
// A session's row in either build's sidebar. This build's sidebar has two views, which ./support/sidebar.ts drives; the
// builds before it draw one tree: the project rows, a "Show more", and in an expanded project its sessions, with those the
// person hid under the project's own Hidden (`hidden`: the row is looked for there, and only there).
async function sidebarRow(page: Page, match: { appSessionId: string }, { hidden = false } = {}): Promise<Locator> {
  const sidebar = sidebarOf(page);
  await expect(sidebar.getByRole('button', { name: 'Artifacts', exact: true, includeHidden: true }), 'the sidebar is drawn').toBeAttached({ timeout: 20_000 });
  if (await sidebar.getByRole('tab', { name: 'Projects', exact: true, includeHidden: true }).count()) return rowOfThisBuild(page, match);
  const menuOf = `[role="treeitem"][data-menu="session:${await addressed(page, match.appSessionId)}"]`;
  let row = sidebar.locator(`[data-kind="project"] ${menuOf}`);
  await expect(async () => {
    const record = value(await invoke(page, 'session.list', { includeArchived: true })).sessions.find((r) => r.appId === match.appSessionId)!;
    const project = value(await invoke(page, 'session.projects.list', undefined)).projects.find((p) => p.id === record.projectId);
    if (project?.discovered && !project.hidden) value(await invoke(page, 'session.projects.add', { directory: project.directory })); // chosen, as Add project chooses it
    const more = sidebar.locator('[data-tree-id="more-projects"]');
    if (await more.count()) await more.click({ timeout: 1_000 });
    const keys = project === undefined ? [`machine:${await localRef(page)}`] : [...(project.org ? [project.org.key] : []), await addressed(page, project.id)];
    const line = sidebar.locator(keys.map((key) => `[data-kind="project"][data-tree-id="p:${key}"]`).join(', '));
    await expect(line).toHaveCount(1, { timeout: 1_000 });
    if ((await line.getAttribute('aria-expanded')) !== 'true') await projectLine(line).click({ timeout: 1_000 });
    await expect(line).toHaveAttribute('aria-expanded', 'true', { timeout: 1_000 });
    row = line.locator(menuOf);
    if (hidden) {
      await expect(row, 'not among the project’s own').toHaveCount(0);
      const own = sidebar.locator('[data-kind="hidden"]');
      if ((await own.getAttribute('aria-expanded', { timeout: 1_000 })) !== 'true') await own.click({ timeout: 1_000 });
      row = sidebar.locator(menuOf);
    }
    const rest = line.locator('[data-tree-id^="more:"]');
    if (!await row.count() && await rest.count()) await rest.click({ timeout: 1_000 });
    await expect(row).toHaveCount(1, { timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
  return row;
}
// Every console message the page gave, of every type (Playwright keeps them from the first load: e2e/support/launch.ts)
const consoleSaid = async (page: Page) => (await page.consoleMessages({ filter: 'all' })).map((message) => `${message.type()}: ${message.text()}`);
const INVALID_LAYOUT = /\[layout\] \S+ is not a valid value/; // stores/layout.ts in both builds, a warning
const SETTINGS_REFUSED = /\[settings\] (?:invalid|cannot read) /; // src/shared/settings/file-store.ts in both builds
// A tool brought into view from the icon row as a person brings it, in either build: its icon, or its item in "More
// surfaces" where the row folds it, unless its body is already drawn. Both builds mark that body `[data-surface]` named by
// the tool's title (build F's stacked section, this build's group body); this build's ./support/shell.ts helpers speak
// its own side column alone, so a step on the peer's page goes through these.
const toolBody = (page: Page, name: string) => page.locator(`[data-region="panel"]:not([inert]) [data-surface][aria-label=${JSON.stringify(name)}]`);
async function chooseTool(page: Page, name: string): Promise<void> {
  const icon = surfaceRow(page).getByRole('button', { name, exact: true });
  if (await icon.count()) await icon.click();
  else {
    await surfaceRow(page).getByRole('button', { name: 'More surfaces', exact: true }).click();
    await page.getByRole('menuitem', { name, exact: true }).click();
  }
}
async function showTool(page: Page, name: string): Promise<void> {
  if (!await toolBody(page, name).count()) await chooseTool(page, name);
  await expect(toolBody(page, name)).toBeVisible();
}
// Build F's side column (f1852de3a: panel/PanelHost.tsx, PanelHeader.tsx): at most two stacked surfaces, each a section
// named by its tool, its header's "Close surface" taking it out of the stack (its tab stays in the session's list)
const peerSurface = (page: Page, name: string) => page.locator(`[data-region="panel"]:not([inert]) [data-surface-stack] > section[data-surface][aria-label=${JSON.stringify(name)}]`);
const peerStack = (page: Page) => page.locator('[data-region="panel"]:not([inert]) [data-surface-stack] > section[data-surface]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label') ?? ''));
async function closeOnPeer(page: Page, name: string): Promise<void> {
  const shown = peerSurface(page, name);
  if (!await shown.count()) return;
  await shown.getByRole('button', { name: 'Close surface', exact: true }).click();
  await expect(shown).toHaveCount(0);
}
// A tool's own menu, as a person reaches it at any width: from its icon in the row, or, where a narrow row folds the
// tool into "More surfaces" (the row's icons past its room, pinned and open ones among them), from its item there by
// Shift+F10, as e2e/support/shell.ts's pinSurfaceForSessions does; the same in both builds (panel/SurfaceRow.tsx).
// UX wave U8c-2 (M6 decision 5): opened until it is open. `item` is the menu item the caller uses next (a string, or a
// pattern where the caller accepts either of two); a menu whose item does not show (the open lost to a click or a
// re-render, as U8b's "(side column, from the peer)" lost one) is closed and opened again.
async function openToolMenu(page: Page, name: string, item: string | RegExp): Promise<void> {
  await expect(async () => {
    if (await page.getByRole('menu').count()) await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0, { timeout: 1_000 });
    const icon = surfaceRow(page).getByRole('button', { name, exact: true });
    if (await icon.count()) await icon.click({ button: 'right' });
    else {
      await surfaceRow(page).getByRole('button', { name: 'More surfaces', exact: true }).click();
      const entry = page.getByRole('menuitem', { name, exact: true });
      await entry.focus();
      await entry.press('Shift+F10');
    }
    await expect(page.getByRole('menuitem', { name: item, exact: typeof item === 'string' })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}
async function closeMenus(page: Page): Promise<void> {
  await expect(async () => {
    if (await page.getByRole('menu').count()) await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
}
// A tool pinned to, or unpinned from, the icon row through its menu; opened first for the pin (a tool past the first
// four is listed only when pinned or open)
async function pinToToolbar(page: Page, name: string, pin: boolean): Promise<void> {
  if (pin) await showTool(page, name);
  await openToolMenu(page, name, pin ? 'Pin to toolbar' : 'Unpin from toolbar');
  await page.getByRole('menuitem', { name: pin ? 'Pin to toolbar' : 'Unpin from toolbar', exact: true }).click();
  await closeMenus(page);
}
// Whether the tool is pinned as a person sees it at any width: its menu offers to unpin it, or to pin it
async function expectToolPinned(page: Page, name: string, pinned: boolean, message: string): Promise<void> {
  await openToolMenu(page, name, /^(?:Pin to|Unpin from) toolbar$/);
  await expect(page.getByRole('menuitem', { name: pinned ? 'Unpin from toolbar' : 'Pin to toolbar', exact: true }), message).toBeVisible();
  await closeMenus(page);
}
// The library's tab and an artifact's, opened as a person opens them (the sidebar's Artifacts, then the page's row)
async function openLibraryAndPage(page: Page, artifactId: string): Promise<string> {
  await page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click({ timeout: 15_000 });
  await page.locator('[data-library]').getByRole('article', { name: LAYOUT_PAGE, exact: true }).click({ timeout: 20_000 });
  await expect(page.locator(`[data-region="main"] [data-artifact-tab="${artifactId}"]`), 'the artifact’s tab').toBeVisible({ timeout: 20_000 });
  let tab: string | undefined;
  await expect.poll(async () => (tab = (await stripIds(page)).find((id) => id.includes(artifactId))), { message: 'the artifact’s tab in the strip' }).toBeDefined();
  return tab!;
}
async function pinTab(page: Page, id: string): Promise<void> {
  await mainTabById(page, id).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Pin tab', exact: true }).click();
  await expect(mainTabById(page, id).getByRole('img', { name: 'Pinned' })).toBeVisible();
}

test('(layout, from the peer) a layout the peer filed under two tab sets opens whole in the space of the session that was in front, with its pin and its tab in front; the pinned tool kept and the side column’s session under none alone; the peer again draws the pin', async () => {
  const { here, peer } = builds();
  test.skip(!keepsSets(peer), keepsSetsWhy(peer));
  await withScratch('xb-layout-from', async (s) => {
    const said: string[] = [`${peer.label} (wire ${wireOf(peer)}) files the tabs under two sets; ${here.label} (wire ${wireOf(here)}) reads them as its sessions’ spaces`];
    // the peer: the library's tab and an artifact's while no project shows, then the seeded session from its sidebar row,
    // which the peer files in its row's set and shows; that tab pinned, and a tool pinned to the icon row
    const old = await s.launch({}, peer.root);
    await s.ready(old.page);
    const id = await s.record(old.page);
    const artifactId = await createHtmlArtifact(old.page, LAYOUT_PAGE, 'XB_LAYOUT_PAGE');
    await openLibraryAndPage(old.page, artifactId);
    await (await sidebarRow(old.page, { appSessionId: id })).click({ modifiers: ['Meta'] });
    let front = '';
    await expect.poll(async () => (front = (await activeMainTab(old.page).getAttribute('data-tab-id')) ?? ''), { timeout: 20_000, message: `${peer.label} shows the session’s tab` }).toMatch(/^session:/);
    await pinTab(old.page, front);
    await pinToToolbar(old.page, PINNED_TOOL, true);
    await closeOnPeer(old.page, PINNED_TOOL); // the peer's own "Close surface": its stack drops the tool, its tab stays
    let theirs: StoredSets | null = null;
    await expect
      .poll(async () => {
        theirs = await layoutOf<StoredSets>(old.page, 'main.tabs');
        return [Object.keys(theirs?.sets ?? {}).length >= 2, pinnedIn(theirs), (await layoutOf<StoredSurfaces>(old.page, 'panelTools.surfaces'))?.pinnedTools.includes(PINNED_TOOL_ID)];
      }, { timeout: 20_000, message: `${peer.label} wrote two sets, the pin and the pinned tool` })
      .toEqual([true, [front], true]);
    // UX wave U7b (O-40): the library is a page in this build, so the peer's library tab is a retired kind, dropped at
    // read; the session's tab was in front, so no page opens. Every other tab is expected as before
    const peerTabs = tabIdsOf(theirs);
    expect(peerTabs, `${peer.label} stored its library’s tab`).toContain('artifacts');
    const tabs = peerTabs.filter((tab) => tab !== 'artifacts');
    const keys = Object.keys(theirs!.sets);
    expect(old.maws.consoleErrors()).toEqual([]);
    await s.quit(old);
    await endProfileProcesses(s.userData); // this build's own mawsd from here
    said.push(`  ${peer.label} wrote ${keys.length} sets (${keys.map((key) => (key === 'none' ? 'none' : 'a row')).join(', ')}), ${peerTabs.length} tabs, in front ${front}, pinned ${front}`);

    // this build (session tabs, Binding 8): the session's tab and the artifact's, which is of no session, in the space of
    // the session that was in front, each once, the library's dropped; the pin, the tab in front, and no page. Stored as
    // that session's space, and as the one set for the older builds
    const run = await s.launch();
    await s.ready(run.page);
    await expect.poll(async () => (await stripIds(run.page)).sort(), { timeout: 20_000, message: 'every tab of every set in the space in front, the library’s dropped' }).toEqual(tabs);
    expect(new Set(await stripIds(run.page)).size, 'each once').toBe(tabs.length);
    await expect(mainTabById(run.page, front).getByRole('img', { name: 'Pinned' }), 'the pin').toBeVisible();
    await expect(activeMainTab(run.page), 'the tab that was in front').toHaveAttribute('data-tab-id', front);
    await expect(pageRegion(run.page), 'no page opens: the session’s tab was in front').toHaveCount(0);
    await expectToolPinned(run.page, PINNED_TOOL, true, 'the pinned tool kept in the icon row');
    await expect
      .poll(async () => {
        const ours = await layoutOf<StoredSets>(run.page, 'main.tabs');
        return [ours?.version, ours?.current, Object.keys(ours?.sets ?? {}), pinnedIn(ours)];
      }, { timeout: 20_000, message: 'written back as the one set' })
      .toEqual([3, 'none', ['none'], [front]]);
    const address = front.slice('session:'.length);
    await expect
      .poll(async () => {
        const space = await layoutOf<StoredSpace>(run.page, `space.${address}`);
        return [(await layoutOf<StoredSpaces>(run.page, 'spaces'))?.shown, space?.main.panes.flatMap((pane) => pane.tabs.map((tab) => tab.id)).sort(), space?.main.panes[0].activeTabId];
      }, { timeout: 20_000, message: 'and as the session’s own space, the one shown' })
      .toEqual([address, tabs, front]);
    const surfaces = (await layoutOf<StoredSurfaces>(run.page, 'panelTools.surfaces'))!;
    expect(surfaces.pinnedTools, 'the pinned tool kept').toContain(PINNED_TOOL_ID);
    expect(Object.keys(surfaces.contexts).filter((key) => key !== 'none'), 'the side column’s session remembered under none alone').toEqual([]);
    expect(run.maws.consoleErrors()).toEqual([]);
    said.push(`  ${here.label}: ${tabs.length} tabs in the session’s space (the library’s dropped, no page), the pin and the tab in front kept; contexts ${JSON.stringify(Object.keys(surfaces.contexts))}`);
    await s.quit(run);

    // a relaunch of this build reads what it wrote: the same space, and nothing more to write
    const beforeRelaunch = layoutJson(s);
    const again = await s.launch();
    await s.ready(again.page);
    await expect.poll(async () => (await stripIds(again.page)).sort(), { timeout: 20_000, message: 'the relaunch shows the same tabs' }).toEqual(tabs);
    await expect(activeMainTab(again.page)).toHaveAttribute('data-tab-id', front);
    await again.page.waitForTimeout(1_000); // past the layout's write-back delay: whatever the relaunch's read writes is written
    for (const key of ['main.tabs', 'spaces', `space.${address}`]) expect(layoutJson(s)[key], `the relaunch’s own read wrote nothing to ${key}`).toEqual(beforeRelaunch[key]);
    expect(again.maws.consoleErrors()).toEqual([]);
    await s.quit(again);
    await endProfileProcesses(s.userData);

    // the peer once more: the pin it made, drawn from what this build wrote
    const last = await s.launch({}, peer.root);
    await s.ready(last.page);
    await (await sidebarRow(last.page, { appSessionId: id })).click();
    await expect(mainTabById(last.page, front).getByRole('img', { name: 'Pinned' }), `${peer.label} draws the pin ${here.label} gave back`).toBeVisible({ timeout: 20_000 });
    expect((await consoleSaid(last.page)).filter((line) => INVALID_LAYOUT.test(line)), `${peer.label} took every layout value as valid`).toEqual([]);
    expect(last.maws.consoleErrors()).toEqual([]);
    await s.quit(last);
    said.push(`  a relaunch of ${here.label}: the same tabs, nothing written; ${peer.label} again: the pin drawn`);
    record(said);
  });
});

test('(layout, to the peer) a session’s space this build stored, split, with a side surface, a pinned tool and a sidebar width, is drawn by the peer, written on by it after its acts, and is as it was left back here', async () => {
  const { here, peer } = builds();
  test.skip(!keepsSets(peer), keepsSetsWhy(peer));
  await withScratch('xb-layout-to', async (s) => {
    const said: string[] = [`${here.label} (wire ${wireOf(here)}) stores a session’s space; ${peer.label} (wire ${wireOf(peer)}) reads what it is given, acts and writes it on`];
    // this build: the seeded session's chat and an artifact's tab (opened from the library, a page here: UX wave U7b); the
    // chat split into the other pane, Files open beside it and a tool pinned to the icon row; then Diagnostics' tab, a tab
    // of no session the peer knows, in front, and the sidebar 40 px wider than its default
    const run = await s.launch();
    await s.ready(run.page);
    const id = await s.record(run.page);
    await (await sidebarRow(run.page, { appSessionId: id })).click();
    const session = `session:${await addressed(run.page, id)}`;
    await expect(activeMainTab(run.page)).toHaveAttribute('data-tab-id', session, { timeout: 20_000 });
    const artifactId = await createHtmlArtifact(run.page, LAYOUT_PAGE, 'XB_LAYOUT_PAGE');
    const artifact = await openLibraryAndPage(run.page, artifactId);
    await mainTabById(run.page, session).click();
    await menu(run.maws.app, 'pane.split');
    await expect.poll(() => paneIds(run.page, 'Right pane tabs'), { message: 'the split' }).toEqual([session]);
    await openSurface(run.page, 'Files');
    await pinToToolbar(run.page, PINNED_TOOL, true);
    await openSurface(run.page, 'Files'); // UX wave U8b: Files back in view, the pinned tool a tab beside it (opening it took Files' place)
    await menu(run.maws.app, 'diagnostics.open');
    await expect(activeMainTab(run.page)).toHaveAttribute('data-tab-id', 'diagnostics');
    const resizer = run.page.locator('[data-region="sidebar"]').getByRole('separator', { name: 'Resize sidebar' });
    await resizer.focus();
    for (let i = 0; i < 5; i++) await run.page.keyboard.press('ArrowRight');
    await expect(resizer).toHaveAttribute('aria-valuenow', '280');
    let ours: StoredSets | null = null;
    let contextNone: string | undefined; // the side column's session this build remembers under `none`
    await expect
      .poll(async () => {
        ours = await layoutOf<StoredSets>(run.page, 'main.tabs');
        const surfaces = await layoutOf<StoredSurfaces>(run.page, 'panelTools.surfaces');
        const regions = await layoutOf<StoredRegions>(run.page, 'regions');
        contextNone = surfaces?.contexts.none;
        return [Object.keys(ours?.sets ?? {}), ours?.sets.none?.panes.length, surfaces?.pinnedTools.includes(PINNED_TOOL_ID), contextNone !== undefined, regions?.sidebar.width];
      }, { timeout: 20_000, message: `${here.label} wrote the tabs, the surfaces and the width` })
      .toEqual([['none'], 2, true, true, 280]);
    const tabs = tabIdsOf(ours);
    expect(tabs).toEqual([artifact, 'diagnostics', session].sort());
    const leftAs = { left: await paneIds(run.page, 'Left pane tabs'), right: await paneIds(run.page, 'Right pane tabs') };
    expect(run.maws.consoleErrors()).toEqual([]);
    await s.quit(run);
    await endProfileProcesses(s.userData);
    said.push(`  ${here.label} wrote ${tabs.join(', ')}: a split, Files open, ${PINNED_TOOL} pinned, the sidebar at 280`);

    // the peer: what it draws, and no word of an invalid value. Each wait on the peer, failing, names what the peer
    // drew and stored: its strip's tab ids, and its `main.tabs` sets by key with their tab ids
    const old = await s.launch({}, peer.root);
    await s.ready(old.page);
    const onPeer = async (what: string, act: () => Promise<unknown>) => {
      try {
        await act();
      } catch (error) {
        const strip = await stripIds(old.page).catch(() => ['(unread)']);
        const stored = await layoutOf<StoredSets>(old.page, 'main.tabs').catch(() => null);
        const sets = Object.fromEntries(Object.entries(stored?.sets ?? {}).map(([key, set]) => [key, set.panes.map((pane) => pane.tabs.map((tab) => tab.id))]));
        throw new Error(`${peer.label}: ${what}; its strip ${JSON.stringify(strip)}; its main.tabs sets ${JSON.stringify(sets)}`, { cause: error });
      }
    };
    await onPeer('draws the tab that was in front, selected', () => expect(mainTabById(old.page, 'diagnostics')).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 }));
    await onPeer('draws the sidebar at the width written', () => expect(old.page.locator('[data-region="sidebar"]').getByRole('separator', { name: 'Resize sidebar' })).toHaveAttribute('aria-valuenow', '280'));
    expect((await consoleSaid(old.page)).filter((line) => INVALID_LAYOUT.test(line)), `${peer.label} took every layout value as valid`).toEqual([]);
    // a tool's menu opens only while a session is in view (the icon row disables a session tool's icon and its folded
    // item otherwise), so the pin is read, and undone, with the session's tab in front: the peer filed it in its row's
    // set, so it is reached from its sidebar row, and the strip shows that set from here
    await onPeer('shows the session’s tab from its sidebar row', async () => {
      await (await sidebarRow(old.page, { appSessionId: id })).click();
      await expect(activeMainTab(old.page)).toHaveAttribute('data-tab-id', session, { timeout: 20_000 });
    });
    await onPeer('reads the pinned tool', () => expectToolPinned(old.page, PINNED_TOOL, true, `${peer.label} reads the pinned tool`));
    await onPeer('unpins the tool', () => pinToToolbar(old.page, PINNED_TOOL, false));
    // then the page's tab brought to the front of that set, as the peer does it: a tab of no session belongs to the set
    // shown, so the sidebar's Artifacts opens the peer's library as a tab in the project's set, and the page's row in
    // the library moves the page's tab there too and selects it (its stores/layout-model.ts, `openTab`;
    // its library/Row.tsx, the row's click). That selection, saved as the shown set's tab in front, is a write only the
    // peer makes. Then the sidebar folded. UX wave U7b: the peer's library tab is one more tab in what it writes, and a
    // retired kind for this build, which drops it at read
    await onPeer('opens its library', () => old.page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click({ timeout: 15_000 }));
    await onPeer('opens the page from its library row', () => old.page.locator(`[data-library] [data-artifact-row="${artifactId}"]`).click({ timeout: 15_000 }));
    await onPeer('shows the page’s tab in front', () => expect(activeMainTab(old.page)).toHaveAttribute('data-tab-id', artifact, { timeout: 15_000 }));
    await onPeer('folds the sidebar', () => old.page.getByRole('banner').getByRole('button', { name: 'Toggle sidebar' }).click());
    let theirs: StoredSets | null = null;
    let surfaces: StoredSurfaces | null = null;
    let regions: StoredRegions | null = null;
    await onPeer('writes its tab in front, every tab, the unpinned tool with none kept, and the folded sidebar', () =>
      expect
        .poll(async () => {
          theirs = await layoutOf<StoredSets>(old.page, 'main.tabs');
          surfaces = await layoutOf<StoredSurfaces>(old.page, 'panelTools.surfaces');
          regions = await layoutOf<StoredRegions>(old.page, 'regions');
          // the peer's own write first: the project's set shown, the page's tab its saved tab in front (this build left
          // Diagnostics' tab in front of `none`), so what follows is read from a value the peer wrote; every tab is
          // collected over every set, its own library tab among them, and `contexts.none` stays as this build wrote it
          const shown = theirs?.sets[theirs.current];
          return [theirs?.current !== 'none', shown?.panes[shown.focusedPane]?.activeTabId, theirs?.version, tabIdsOf(theirs), surfaces?.pinnedTools.includes(PINNED_TOOL_ID), surfaces?.contexts.none, regions?.version, regions?.sidebar.collapsed];
        }, { timeout: 20_000 })
        .toEqual([true, artifact, 3, [...tabs, 'artifacts'].sort(), false, contextNone, 5, true]),
    );
    expect(old.maws.consoleErrors()).toEqual([]);
    said.push(`  ${peer.label}: drew the tab in front, the tool and the width; wrote ${Object.keys(theirs!.sets).length} sets, contexts ${JSON.stringify(Object.keys(surfaces!.contexts))}`);
    await s.quit(old);
    await endProfileProcesses(s.userData);

    // this build again (Binding 7): the space as it was left, its split, its orders, its tab in front and Files beside it;
    // what the peer opened was its own library tab, a retired kind, which is dropped; no page (the page's tab was in
    // front); and the peer's acts on the window: the tool unpinned, the sidebar folded
    const back = await s.launch();
    await s.ready(back.page);
    await expect.poll(async () => (await stripIds(back.page)).sort(), { timeout: 20_000, message: 'every tab back in the space, the peer’s library tab dropped' }).toEqual(tabs);
    await expect(pageRegion(back.page), 'no page: the page’s tab was in front').toHaveCount(0);
    expect(new Set(await stripIds(back.page)).size, 'each once').toBe(tabs.length);
    expect({ left: await paneIds(back.page, 'Left pane tabs'), right: await paneIds(back.page, 'Right pane tabs') }, 'the split and both orders as left').toEqual(leftAs);
    await expect(activeMainTab(back.page), 'the tab in front as left').toHaveAttribute('data-tab-id', 'diagnostics');
    await expect(sideGroup(back.page, 'upper'), 'Files beside it').toHaveAttribute('aria-label', 'Files');
    await expectToolPinned(back.page, PINNED_TOOL, false, 'the tool unpinned');
    expect((await layoutOf<StoredSurfaces>(back.page, 'panelTools.surfaces'))?.pinnedTools ?? []).not.toContain(PINNED_TOOL_ID);
    await expect(back.page.getByRole('banner').getByRole('button', { name: 'Toggle sidebar' }), 'the sidebar folded').toHaveAttribute('aria-pressed', 'false');
    expect(back.maws.consoleErrors()).toEqual([]);
    await s.quit(back);
    said.push(`  ${here.label} again: ${tabs.length} tabs, the split and orders as left, the tool unpinned, the sidebar folded`);
    record(said);
  });
});

// The theme lives in `<profile>/settings.json` (the client's half, main's), the engine host's idle time in
// `<profile>/machine-settings.json` (the machine's half, `mawsd`'s); one act cannot reach both, so each is changed.
// UX wave U7b (O-40): Settings is read by build. This build draws it as a dialog over the window; the peer, a build that
// keeps tab sets (build F), as a tab, read through the main pane's tab panel.
type SettingsBuild = 'here' | 'peer';
const THEME = (page: Page, build: SettingsBuild, name: 'Light' | 'Dark' | 'System') => settingsPanel(page, build).getByRole('region', { name: 'Appearance' }).getByRole('radio', { name, exact: true });
const IDLE = (page: Page, build: SettingsBuild) => settingsPanel(page, build).getByRole('textbox', { name: 'Minutes before the supervisor exits when idle' });
const settingsPanel = (page: Page, build: SettingsBuild) => (build === 'here' ? settingsDialog(page) : page.locator('[data-region="main"]').getByRole('tabpanel'));
const settingsFile = (s: Scratch, name: 'settings.json' | 'machine-settings.json') => {
  const path = join(s.userData, name);
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as { theme?: string; supervisor?: { idleExitMinutes: number | null } }) : null;
};
async function changeSettings(run: Run, build: SettingsBuild, theme: 'Dark' | 'System', minutes: string): Promise<void> {
  await menu(run.maws.app, 'settings.open');
  await THEME(run.page, build, theme).check();
  await IDLE(run.page, build).fill(minutes);
  await IDLE(run.page, build).press('Enter');
  await expect(IDLE(run.page, build)).toHaveValue(minutes);
}
async function expectSettings(run: Run, build: SettingsBuild, theme: 'Dark' | 'System', minutes: string): Promise<void> {
  await menu(run.maws.app, 'settings.open');
  await expect(THEME(run.page, build, theme), `the theme ${theme} read`).toBeChecked({ timeout: 20_000 });
  await expect(IDLE(run.page, build), `the idle time ${minutes} read`).toHaveValue(minutes, { timeout: 20_000 });
}
const refusals = (run: Run, s: Scratch) => [...run.output().split('\n'), ...s.daemonLog().split('\n')].filter((line) => SETTINGS_REFUSED.test(line));

test('(settings, both ways) a theme and an idle time changed through this build’s Settings are read by the peer, changed there and read back here, and neither build refuses either file', async () => {
  const { here, peer } = builds();
  test.skip(!keepsSets(peer), keepsSetsWhy(peer));
  await withScratch('xb-settings', async (s) => {
    const said: string[] = [`${here.label} (wire ${wireOf(here)}) and ${peer.label} (wire ${wireOf(peer)}) take turns on both settings files`];
    const run = await s.launch();
    await s.ready(run.page);
    await changeSettings(run, 'here', 'Dark', '25');
    await expect(run.page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect.poll(() => [settingsFile(s, 'settings.json')?.theme, settingsFile(s, 'machine-settings.json')?.supervisor?.idleExitMinutes], { message: `${here.label} wrote both files` }).toEqual(['dark', 25]);
    expect(refusals(run, s)).toEqual([]);
    await s.quit(run);
    await endProfileProcesses(s.userData); // the peer's own mawsd reads the machine's file
    said.push(`  ${here.label} wrote the theme dark and the idle time 25`);

    const old = await s.launch({}, peer.root);
    await s.ready(old.page);
    await expect(old.page.locator('html'), `${peer.label} draws the theme`).toHaveAttribute('data-theme', 'dark', { timeout: 20_000 });
    await expectSettings(old, 'peer', 'Dark', '25');
    await changeSettings(old, 'peer', 'System', '40');
    await expect.poll(() => [settingsFile(s, 'settings.json')?.theme, settingsFile(s, 'machine-settings.json')?.supervisor?.idleExitMinutes], { message: `${peer.label} wrote both files` }).toEqual(['system', 40]);
    expect(refusals(old, s), `${peer.label} and its mawsd refused neither file`).toEqual([]);
    await s.quit(old);
    await endProfileProcesses(s.userData);
    said.push(`  ${peer.label} read both, then wrote the theme system and the idle time 40`);

    const back = await s.launch();
    await s.ready(back.page);
    await expectSettings(back, 'here', 'System', '40');
    expect(refusals(back, s), `${here.label} and its mawsd refused neither file`).toEqual([]);
    await s.quit(back);
    said.push(`  ${here.label} read both of the peer's values`);
    record(said);
  });
});

// ---- the attention sidebar: what the person put away, across a stay under the build before it -------------------------

// docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "Stored state": what the person snoozed or completed is
// in a table of the index, which the build before this one does not know, and that build's own hides, in its layout key
// `sidebar.hidden`, are read here once as sessions snoozed until the person wakes them, the key left as it was.
//   (triage, both ways) the peer opens the profile first, since the hides are taken once per profile, and holds a hide of
//                       the seeded session and of one on a machine that is not connected, as its own menu stores them.
//                       This build shows the seeded session under Snoozed, and its triage holds both with no end; the
//                       person wakes it, then completes it. The peer opens the profile again: the session is in its list
//                       of sessions, not archived, no stored layout value is refused, and it folds its sidebar. This
//                       build once more: the session is still completed, the sidebar folded as the peer left it, its
//                       view as this build left it. The peer's own `sidebar.hidden` is never touched. Skipped for a peer
//                       whose layout schema names `sidebar.view`: a build with this sidebar.
const layoutSchemaNames = (build: Build, key: string) => readFileSync(join(build.root ?? REPO_ROOT, 'src/shared/ipc/schema/layout.ts'), 'utf8').includes(`'${key}'`);
const storedLayout = (userData: string) => JSON.parse(readFileSync(join(userData, 'layout.json'), 'utf8')) as Record<string, unknown>;
const sidebarFolded = (userData: string) => (storedLayout(userData).regions as { sidebar?: { collapsed?: boolean } } | undefined)?.sidebar?.collapsed ?? null;
const NOT_CONNECTED = 'b1c2d3e4f5a60718' as MachineRef; // no machine of the scene's
const WIDE = { x: 72, y: 48, width: 1360, height: 860 }; // wide enough that the sidebar folds in place, not as an overlay

test('(triage, both ways) the sessions the peer hid are snoozed in this build; one woken and completed here is an open session to the peer, which refuses no layout value and folds its sidebar, and is completed here still', async () => {
  const { here, peer } = builds();
  test.skip(layoutSchemaNames(peer, 'sidebar.view'), `the peer (wire ${wireOf(peer)}) names sidebar.view in its layout schema: a build with the attention sidebar, not the one before it`);
  await withScratch('xb-triage', async (s) => {
    const said: string[] = [`${peer.label} (wire ${wireOf(peer)}) hides two sessions; ${here.label} (wire ${wireOf(here)}) opens the profile; then ${peer.label} and ${here.label} again`];
    const wide = (run: Run) => run.maws.app.evaluate(({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows()[0].setBounds(bounds), WIDE);
    const hides = () => storedLayout(s.userData)['sidebar.hidden'];
    type Triaged = { session: string; state: string; until: string | null };
    const triaged = async (page: Page) => value(await invoke(page, 'triage.list', undefined)).entries.map(({ session, state, until }): Triaged => ({ session, state, until })).sort((a, b) => a.session.localeCompare(b.session));
    const entries = (...list: Triaged[]) => list.sort((a, b) => a.session.localeCompare(b.session));

    // the peer, the first to open the profile: two hides under its own key, as its sidebar's menu stores them
    const first = await s.launch({}, peer.root);
    await s.ready(first.page, () => true, 60_000);
    const id = await s.record(first.page);
    const address = await addressed(first.page, id);
    const elsewhere = addressOf(NOT_CONNECTED, 'app-on-a-machine-that-is-off');
    const at = new Date().toISOString();
    // (`armedAt`: that build saw the session at rest since. It would set it itself on its second stay, for a session it can see)
    const stored = { version: 1, hidden: { [address]: { at, armedAt: at }, [elsewhere]: { at, armedAt: null } } };
    value(await invoke(first.page, 'layout.set', { key: 'sidebar.hidden', value: stored } as never));
    expect(first.maws.consoleErrors()).toEqual([]);
    await s.quit(first);
    await endProfileProcesses(s.userData); // this build's app starts a mawsd of its own build
    expect(hides(), 'layout.json holds both hides as the peer quit').toEqual(stored);
    said.push(`  ${peer.label}: hid ${address} and ${elsewhere}`);

    // this build: both snoozed until the person wakes them; the seeded one woken, then completed
    const ours = await s.launch();
    await s.ready(ours.page, (st) => st.daemon !== null, 60_000);
    await wide(ours);
    await expect.poll(() => triaged(ours.page), { timeout: 30_000, message: 'both hides taken, snoozed with no end' }).toEqual(entries({ session: id, state: 'snoozed', until: null }, { session: elsewhere, state: 'snoozed', until: null }));
    await showView(ours.page, 'Attention');
    await listHeading(ours.page, 'Snoozed').click();
    const row = sidebarOf(ours.page).locator(`[role="treeitem"][data-menu="session:${address}"]`);
    await expect(row, 'the seeded session under Snoozed').toHaveAttribute('data-place', 'snoozed');
    await expect(row.getByRole('img', { name: 'Snoozed', exact: true }), 'put away, not quiet by its age').toBeVisible();
    await row.click({ button: 'right' });
    await ours.page.getByRole('menuitem', { name: 'Wake now', exact: true }).click();
    await expect.poll(() => triaged(ours.page), { message: 'woken' }).toEqual(entries({ session: id, state: 'open', until: null }, { session: elsewhere, state: 'snoozed', until: null }));
    const woken = await sidebarRow(ours.page, { appSessionId: id });
    await expect(woken.getByRole('img', { name: 'Snoozed', exact: true })).toHaveCount(0);
    await woken.click({ button: 'right' });
    await ours.page.getByRole('menuitem', { name: 'Complete', exact: true }).click();
    const completed = entries({ session: id, state: 'completed', until: null }, { session: elsewhere, state: 'snoozed', until: null });
    await expect.poll(() => triaged(ours.page), { message: 'completed' }).toEqual(completed);
    await showView(ours.page, 'Attention');
    await expect(listHeading(ours.page, 'Completed')).toHaveAccessibleName('Completed, 1');
    await expect.poll(() => (storedLayout(s.userData)['sidebar.view'] as { open?: string[] } | undefined)?.open ?? [], { message: 'how this build left its sidebar is stored' }).toContain('snoozed');
    expect(ours.maws.consoleErrors()).toEqual([]);
    await s.quit(ours);
    await endProfileProcesses(s.userData);
    expect(hides(), 'the peer’s hides as they were').toEqual(stored);
    const view = storedLayout(s.userData)['sidebar.view'];
    said.push(`  ${here.label}: both snoozed with no end; ${id} woken, then completed`);

    // the peer again: an open session of its list, no layout value refused, its fold written with both keys kept
    const theirs = await s.launch({}, peer.root);
    const messages: string[] = [];
    theirs.page.on('console', (message) => messages.push(message.text()));
    messages.push(...(await theirs.page.consoleMessages({ filter: 'all' })).map((message) => message.text()));
    await s.ready(theirs.page, () => true, 60_000);
    await wide(theirs);
    const listed = value(await invoke(theirs.page, 'session.list', {})).sessions.find((record) => record.appId === id);
    expect(listed, `${peer.label} lists the session`).toBeDefined();
    expect(listed!.archived, 'and not as archived').toBe(false);
    await expect(await sidebarRow(theirs.page, { appSessionId: id }, { hidden: true }), 'under its own Hidden, as it left it').toBeVisible();
    expect(sidebarFolded(s.userData), 'the sidebar not folded before the peer folds it').not.toBe(true);
    await menu(theirs.maws.app, 'sidebar.toggle');
    await expect.poll(() => sidebarFolded(s.userData), { timeout: 10_000, message: `${peer.label} wrote its fold to layout.json` }).toBe(true);
    expect(messages.filter((text) => INVALID_LAYOUT.test(text)), `${peer.label} refuses no stored layout value`).toEqual([]);
    expect(theirs.maws.consoleErrors()).toEqual([]);
    await s.quit(theirs);
    await endProfileProcesses(s.userData);
    expect(hides(), `its hides as ${peer.label} quit`).toEqual(stored);
    expect(storedLayout(s.userData)['sidebar.view'], `this build’s own key in the file ${peer.label} wrote`).toEqual(view);
    said.push(`  ${peer.label}: the session listed, not archived, nothing refused, the sidebar folded`);

    // this build once more: the fold the peer left, and the session still completed
    const again = await s.launch();
    await s.ready(again.page, (st) => st.daemon !== null, 60_000);
    const sidebar = sidebarOf(again.page);
    await expect(sidebar, 'the sidebar folded as the peer left it').toHaveJSProperty('inert', true, { timeout: 20_000 });
    expect(((value(await invoke(again.page, 'layout.get', { key: 'regions' })).value) as { sidebar: { collapsed: boolean } }).sidebar.collapsed).toBe(true);
    await wide(again);
    await menu(again.maws.app, 'sidebar.toggle');
    await expect(sidebar).toHaveJSProperty('inert', false);
    expect(await triaged(again.page), 'the triage as this build left it, no hide taken twice').toEqual(completed);
    await expect(sidebar.getByRole('tab', { name: 'Attention', exact: true }), 'the view as this build left it').toHaveAttribute('aria-selected', 'true');
    await expect(listHeading(again.page, 'Snoozed')).toHaveAttribute('aria-expanded', 'true');
    await expect(await sidebarRow(again.page, { appSessionId: id }), 'still completed').toHaveAttribute('data-place', 'completed');
    expect(again.maws.consoleErrors()).toEqual([]);
    await s.quit(again);
    expect(hides(), 'the peer’s hides untouched throughout').toEqual(stored);
    said.push(`  ${here.label} again: the sidebar folded, the session completed still, the peer's hides untouched`);
    record(said);
  });
});

// ---- UX wave U10b-2: an agent's draft, its delete and its undo, across a stay under the peer ------------------------------

// UX wave U10b (docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md, M4 and M5, §C.1, §G; the wave's root,
// UC-14): an agent's draft carries a mark in the store's `meta` table (`agentDraft:<id>`), which this build keeps with
// every content row its own sessions write, and which a build from before U10b never reads (its `meta` is read by key
// only) and never keeps: a content row it appends leaves the mark behind the artifact's newest row. No migration is
// added, so the peer's store stays `ok`. Its row is in UC-14's coverage table above (U13a's block).
//   (deleted draft, both ways) this build's agent, a session of the host's agent seam, makes two drafts and deletes the
//                              second, and quits. The peer opens the profile: its `artifacts.status` is `ok`, its library
//                              lists the first draft and not the deleted one, and a person types in the first, which
//                              the peer's store holds. This build opens the profile again: the agent's delete of the
//                              draft the person typed in is refused with §C.1's sentence (`why: 'unknown'`, the mark
//                              behind the newest row), the delete made before the stay is still undone, and the store
//                              is `ok`. Skipped for a peer whose store keeps the mark (its storage.ts names agentDraft).
const keepsAgentDrafts = (build: Build) => readFileSync(join(build.root ?? REPO_ROOT, 'src/engine-host/documents/storage.ts'), 'utf8').includes('agentDraft');
const DRAFTER = 'xb-drafter'; // the agent's session, as the host's seam names it
const PERSON_TYPED = ' A person added this under the older build.';

test('(deleted draft, both ways) this build’s agent makes two drafts and deletes one; the peer’s store is ok, lists the kept draft alone, and takes a person’s edit there; this build refuses the agent’s delete of the edited draft and still undoes the earlier delete', async () => {
  const { here, peer } = builds();
  test.skip(keepsAgentDrafts(peer), `the peer (wire ${wireOf(peer)}) keeps the agent-draft mark (its storage.ts names agentDraft): a build from U10b on, not one that has never heard of it`);
  await withScratch('xb-deleted-draft', async (s) => {
    const said: string[] = [`${here.label} (wire ${wireOf(here)}) drafts and deletes; ${peer.label} (wire ${wireOf(peer)}) opens the profile and a person types; ${here.label} opens it again`];
    const env = { MAWS_DASHBOARD_E2E: '1' }; // the host's agent seam, on every launch of the scene
    const agent = new AgentSeam(join(s.userData, 'dashboard-e2e'));
    const statusOf = async (page: Page) => value(await invoke(page, 'artifacts.status', undefined));
    const listed = async (page: Page) => value(await invoke(page, 'library.list', {})).rows.map((row) => row.id);

    // this build: the agent's two drafts, the second deleted by the agent
    const ours = await s.launch(env);
    await s.ready(ours.page, (st) => st.daemon !== null, 60_000);
    const plan = (await agent.ok<{ artifactId: string }>(DRAFTER, 'artifact_create', { kind: 'document', title: 'Draft plan', handle: 'draft-plan', content: '# Draft plan\n\nAn agent wrote this.' })).artifactId;
    const notes = (await agent.ok<{ artifactId: string }>(DRAFTER, 'artifact_create', { kind: 'document', title: 'Draft notes', handle: 'draft-notes', content: '# Draft notes\n\nAn agent wrote these.' })).artifactId;
    expect(await agent.ok(DRAFTER, 'artifact_delete', { artifact: notes })).toEqual({ status: 'deleted', artifactId: notes, kind: 'document', title: 'Draft notes' });
    expect(value(await invoke(ours.page, 'artifacts.get', { artifactId: notes })).deleted, 'an agent’s delete, which Undo can take back').toEqual({ title: 'Draft notes', kind: 'document', undoable: true });
    expect(ours.maws.consoleErrors()).toEqual([]);
    await s.quit(ours);
    await endProfileProcesses(s.userData); // the peer's app starts a mawsd of its own build
    said.push(`  drafted: ${plan} (kept), ${notes} (deleted by the agent)`);

    // the peer: its store ok, the deleted draft not listed, a person's edit in the kept one
    const theirs = await s.launch(env, peer.root);
    await s.ready(theirs.page, () => true, 60_000);
    expect(await statusOf(theirs.page), `${peer.label}'s store after this build wrote: ok, not readOnly (no migration added)`).toMatchObject({ status: 'ok' });
    await expect.poll(() => listed(theirs.page), { timeout: 20_000, message: `${peer.label}'s library lists the kept draft` }).toContain(plan);
    expect(await listed(theirs.page), `${peer.label}'s library leaves out the draft the agent deleted`).not.toContain(notes);
    await theirs.page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click({ timeout: 15_000 });
    await theirs.page.locator('[data-library]').getByRole('article', { name: 'Draft plan', exact: true }).click({ timeout: 20_000 });
    const editor = theirs.page.locator(`[data-region="main"] [data-artifact-tab="${plan}"] .ProseMirror[data-editor="live"]`);
    await expect(editor, `${peer.label} draws the draft`).toContainText('An agent wrote this.', { timeout: 20_000 });
    // the store's revision, read through the window and no session's tool, so the only content write under the peer is
    // the person's
    const revisionOf = async (page: Page) => value(await invoke(page, 'artifacts.get', { artifactId: plan })).artifact?.revision ?? -1;
    const before = await revisionOf(theirs.page);
    await editor.click();
    await theirs.page.keyboard.press('End');
    await theirs.page.keyboard.type(PERSON_TYPED);
    await expect.poll(() => revisionOf(theirs.page), { timeout: 20_000, message: `${peer.label}'s store took the person's edit` }).toBeGreaterThan(before);
    expect(await statusOf(theirs.page), `${peer.label}'s store after its own write`).toMatchObject({ status: 'ok' });
    expect(theirs.maws.consoleErrors()).toEqual([]);
    await s.quit(theirs);
    await endProfileProcesses(s.userData);
    said.push(`  ${peer.label}: status ok, ${notes} not listed, a person's edit in ${plan}`);

    // this build again: the edited draft refused, the earlier delete undone
    const again = await s.launch(env);
    await s.ready(again.page, (st) => st.daemon !== null, 60_000);
    const refused = await agent.call(DRAFTER, 'artifact_delete', { artifact: plan });
    expect(refused.text, 'the delete of a draft a person wrote to under the peer').toContain(TOOL_ERRORS.deleteUnknown('Draft plan'));
    expect(refusalOf(refused)).toMatchObject({ reason: 'invalid', why: 'unknown' });
    expect(value(await invoke(again.page, 'artifacts.get', { artifactId: plan })).artifact?.title, 'the edited draft stays').toBe('Draft plan');
    expect(JSON.stringify(await agent.ok('xb-reader', 'artifact_read', { artifact: plan })), `the person's edit under ${peer.label}, read here`).toContain(PERSON_TYPED.trim());
    value(await invoke(again.page, 'artifacts.undelete', { artifactId: notes }));
    expect(value(await invoke(again.page, 'artifacts.get', { artifactId: notes })).artifact?.title, 'the agent’s delete made before the stay, undone after it').toBe('Draft notes');
    await expect.poll(() => listed(again.page), { timeout: 20_000, message: 'the library lists the restored draft' }).toContain(notes);
    expect(await statusOf(again.page)).toMatchObject({ status: 'ok' });
    expect(again.maws.consoleErrors()).toEqual([]);
    await s.quit(again);
    said.push(`  ${here.label} again: the delete of ${plan} refused (${refusalOf(refused).why as string}), ${notes} undeleted`);
    record(said);
  });
});

// ---- UX wave U7b: the pages and the retired tab kinds, read across the two builds ---------------------------------------

// UX wave U7b (docs/doperpowers/plans/2026-11-12-ux-wave-U7-sidebar-title-bar-destinations.md, M8 and Interfaces §F "At
// hydration" and §G; the wave's root, UC-14): Settings, Customize, Projects and the library are no tabs here, and an open
// page is stored under a layout key of its own, `destination`, which build F never asks for and its main keeps in the
// file. A tab of the four kinds stored by F is dropped at read, and where one of Customize, Projects or the library was
// in front its page opens. Its rows are in UC-14's coverage table above (U13a's block).
//   (destinations, both ways) the peer opens the seeded session, then Settings and Customize as tabs, leaves Customize in
//                             front and quits. This build opens the profile: neither tab is in the strip, every other
//                             tab is, the Customize page is open and no dialog. It opens Projects as a page and quits.
//                             The peer opens the profile: it draws its tabs, logs no "[layout] … is not a valid value",
//                             and after it selects the session's tab, which it files under the session's project,
//                             layout.json still holds `destination`. This build opens the profile again: no page is open
//                             (the peer wrote its sets, so the stored strip is no longer this build's form) and the key is
//                             gone. Skipped for a peer whose layout schema names `destination` (a build from U7b on, which
//                             has no such tabs to leave) and for a peer that keeps no tab set per project (the return's
//                             last step rests on the peer writing its sets).
type StoredDestination = { version: number; destination: { kind: string } };
const RETIRED = ['settings', 'customize', 'projects', 'artifacts'];
test('(destinations, both ways) the peer leaves Settings and Customize as tabs, Customize in front; this build drops both and opens the Customize page, then leaves Projects open; the peer keeps the key through its write; this build restores no page over the peer’s sets and deletes the key', async () => {
  const { here, peer } = builds();
  test.skip(layoutSchemaNames(peer, 'destination'), `the peer (wire ${wireOf(peer)}) names destination in its layout schema: a build from U7b on, which has no tabs of the four kinds to leave`);
  test.skip(!keepsSets(peer), keepsSetsWhy(peer));
  await withScratch('xb-destinations', async (s) => {
    const said: string[] = [`${peer.label} (wire ${wireOf(peer)}) leaves Settings and Customize as tabs; ${here.label} (wire ${wireOf(here)}) opens the profile; then each once more`];
    const wide = (run: Run) => run.maws.app.evaluate(({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows()[0].setBounds(bounds), WIDE);
    const frontOfStored = (stored: StoredSets | null) => {
      const set = stored?.sets[stored.current];
      return set?.panes[set.focusedPane]?.activeTabId ?? null;
    };

    // the peer: the seeded session's tab, then Settings and Customize as tabs, Customize in front
    const old = await s.launch({}, peer.root);
    await s.ready(old.page, () => true, 60_000);
    await wide(old);
    const id = await s.record(old.page);
    await (await sidebarRow(old.page, { appSessionId: id })).click();
    let session = '';
    await expect.poll(async () => (session = (await activeMainTab(old.page).getAttribute('data-tab-id')) ?? ''), { timeout: 20_000, message: `${peer.label} shows the session’s tab` }).toMatch(/^session:/);
    await menu(old.maws.app, 'settings.open');
    await expect(mainTabById(old.page, 'settings'), `${peer.label} opens Settings as a tab`).toBeVisible({ timeout: 15_000 });
    await old.page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Customize', exact: true }).click();
    await expect(mainTabById(old.page, 'customize'), `${peer.label} opens Customize as a tab, in front`).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
    let theirs: StoredSets | null = null;
    await expect
      .poll(async () => {
        theirs = await layoutOf<StoredSets>(old.page, 'main.tabs');
        const ids = tabIdsOf(theirs);
        return [ids.includes('settings'), ids.includes('customize'), ids.includes(session), frontOfStored(theirs)];
      }, { timeout: 20_000, message: `${peer.label} wrote both tabs, Customize in front` })
      .toEqual([true, true, true, 'customize']);
    const kept = tabIdsOf(theirs).filter((tab) => !RETIRED.includes(tab));
    expect(old.maws.consoleErrors()).toEqual([]);
    await s.quit(old);
    await endProfileProcesses(s.userData); // this build's own mawsd from here
    said.push(`  ${peer.label} wrote ${tabIdsOf(theirs).join(', ')}, customize in front`);

    // this build: neither tab, every other tab, the Customize page and no dialog; then Projects as a page
    const run = await s.launch();
    await s.ready(run.page, (st) => st.daemon !== null, 60_000);
    await wide(run);
    await expect(pageRegion(run.page), 'the page of the tab that was in front').toHaveAttribute('data-destination', 'customize', { timeout: 20_000 });
    await expect(settingsDialog(run.page), 'a Settings tab opens no dialog').toHaveCount(0);
    await expect.poll(async () => (await stripIds(run.page)).sort(), { timeout: 20_000, message: 'every tab but the two retired ones' }).toEqual(kept);
    await expect
      .poll(() => {
        const stored = storedLayout(s.userData);
        return [tabIdsOf(stored['main.tabs']).some((tab) => RETIRED.includes(tab)), (stored.destination as StoredDestination | undefined)?.destination.kind ?? null];
      }, { timeout: 20_000, message: 'written back without the two tabs, the page stored' })
      .toEqual([false, 'customize']);
    await run.page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Projects', exact: true }).click();
    await expect(pageRegion(run.page)).toHaveAttribute('data-destination', 'projects');
    await expect.poll(() => (storedLayout(s.userData).destination as StoredDestination | undefined)?.destination.kind ?? null, { timeout: 10_000, message: 'the Projects page stored' }).toBe('projects');
    expect(run.maws.consoleErrors()).toEqual([]);
    await s.quit(run);
    await endProfileProcesses(s.userData);
    const ours = storedLayout(s.userData).destination;
    expect(ours, 'the page stored as this build quit').toEqual({ version: 1, destination: { kind: 'projects' } });
    said.push(`  ${here.label}: ${kept.length} tabs, the two dropped, the Customize page opened, no dialog; quit on Projects`);

    // the peer: its tabs drawn, no layout value refused, the session's tab filed under its project, the key kept
    const back = await s.launch({}, peer.root);
    const messages: string[] = [];
    back.page.on('console', (message) => messages.push(message.text()));
    messages.push(...(await back.page.consoleMessages({ filter: 'all' })).map((message) => message.text()));
    await s.ready(back.page, () => true, 60_000);
    await wide(back);
    await expect.poll(async () => (await stripIds(back.page)).sort(), { timeout: 20_000, message: `${peer.label} draws its tabs` }).toEqual(kept);
    await (await sidebarRow(back.page, { appSessionId: id })).click();
    await expect(activeMainTab(back.page)).toHaveAttribute('data-tab-id', session, { timeout: 20_000 });
    await expect
      .poll(() => (storedLayout(s.userData)['main.tabs'] as StoredSets | undefined)?.current ?? 'none', { timeout: 20_000, message: `${peer.label} filed the session’s tab under its project and wrote its sets` })
      .not.toBe('none');
    expect(storedLayout(s.userData).destination, `the key is in the file ${peer.label} wrote after its act`).toEqual(ours);
    expect(messages.filter((text) => INVALID_LAYOUT.test(text)), `${peer.label} refuses no stored layout value`).toEqual([]);
    expect(back.maws.consoleErrors()).toEqual([]);
    await s.quit(back);
    await endProfileProcesses(s.userData);
    said.push(`  ${peer.label}: its tabs drawn, nothing refused, its sets written, destination kept`);

    // this build again: the stored strip is the peer's sets, so no page is restored, and the key is deleted
    const again = await s.launch();
    await s.ready(again.page, (st) => st.daemon !== null, 60_000);
    await expect(activeMainTab(again.page), 'the tabs show').toHaveAttribute('data-tab-id', session, { timeout: 20_000 });
    await expect(pageRegion(again.page), 'no page over the peer’s sets').toHaveCount(0);
    await expect.poll(() => 'destination' in storedLayout(s.userData), { timeout: 20_000, message: 'the key deleted' }).toBe(false);
    expect(again.maws.consoleErrors()).toEqual([]);
    await s.quit(again);
    said.push(`  ${here.label} again: no page, destination deleted`);
    record(said);
  });
});

// ---- UX wave U8b: the side column's tabs and groups, build F reads (UC-14) --------------------------------------------
// U8b (docs/doperpowers/plans/2026-11-12-ux-wave-U8b-column-and-tabs.md: Interfaces §A and §G, M9's decision 3) stores the
// side column as tabs in one or two groups. The keys build F knows keep their shapes: `panel.<session>` and `panel.pinned`
// are the strip, `panelTools.surfaces.stacks` the tabs in view (none while the column is hidden), `regions.panel.width`
// the last width dragged (380 at a reset); three keys are new, which F never reads and its main keeps in the file
// (`panelTools.groups`, `panelTools.widths`, `cards.open`). Two scenes prove it both ways, each by what the reading build
// draws or by what it writes after an act; a key the peer never writes is read only after a write of the peer's own is
// seen, to show that the peer kept it. Each runs only with a peer older than this landing (its
// src/shared/ipc/schema/layout.ts names no `panelTools.groups`), whose side column is F's: two stacked surfaces, "Close
// surface", 380 the automatic width, driven here by locators of its own UI (above: chooseTool, showTool, peerSurface,
// peerStack, closeOnPeer). The run of record is the one whose peer is F (`--peer-exact f1852de3a`).
//   (side column, from the peer)  the peer stacks Files and Session info, then Review in the lower place, keeps a
//                                 terminal for every session, shows it with no session shown and drags the column;
//                                 this build shows that pin selected with no session shown, then the session's two
//                                 groups, Files above and Review below, the pinned terminal in the strip and no Session
//                                 info tab (the first read's prune), at the peer's width as its wide width, and writes
//                                 the three keys; Session info opened again stays a tab across one more launch.
//   (side column, to the peer)    this build opens Review, keeps two terminals for every session and selects the
//                                 second with no session shown, opens an artifact beside the session, drags the
//                                 narrow width to exactly 380, moves Review below, drags the bar, resets the wide width,
//                                 hides the column and opens the Environment card; its relaunch shows the hidden column, then both
//                                 groups on one click, and hides it again; the peer draws its cards, then on a click its
//                                 surface at its automatic width, its sidebar and tab in front as left, the artifact's
//                                 record, says nothing of an invalid value, and writes its two surfaces; with no session
//                                 shown it draws both pins as its terminal's tabs, the second selected; the three keys
//                                 are as they were; this build comes back with its own column (session tabs, Binding 7):
//                                 hidden, then the artifact above and Review below, the wide width automatic and the
//                                 narrow one 380.
// UC-14's coverage for U8b (the rows of the U13a table above that this landing changes or adds):
//   | stored                                      | F reads this build's value, and writes on      | this build reads F's value                      |
//   |---------------------------------------------|------------------------------------------------|-------------------------------------------------|
//   | `panel.<session>`: the strip                | (to the peer): Review and the artifact drawn   | (from the peer): the tabs in view kept, Session |
//   |                                             | from it on a click                             | info dropped. From session tabs on, only a tab  |
//   |                                             |                                                | opened there is read back: (spaces, both ways)  |
//   | `panel.pinned`                              | (to the peer): two pinned terminals drawn as   | (from the peer): the pinned terminal            |
//   |                                             | its terminal's tabs with no session shown      |                                                 |
//   | `panelTools.activeNoSession`                | (to the peer): the second pin, not the first,  | (from the peer): the pin selected, no session   |
//   |                                             | the tab it selects with no session shown       |                                                 |
//   | `panelTools.surfaces`: `stacks`             | (to the peer): the hidden column's empty entry | (from the peer): two ids as two groups, one as  |
//   |                                             | drawn as F's cards; F's own two-surface write  | one. Not read back once this build's own        |
//   |                                             |                                                | `space.<session>` holds the column: the return  |
//   |                                             |                                                | of (to the peer)                                |
//   | `panelTools.params`                         | (to the peer): the artifact tab on its record  | the return of (to the peer): the record above   |
//   | `regions.panel.width`                       | (to the peer): 380 drawn as F's automatic one  | (from the peer): F's width as the wide one      |
//   | `panelTools.groups`, `panelTools.widths`,   | (to the peer): kept by F through its own write | (from the peer): written at the first read;     |
//   | `cards.open`                                |                                                | the return: the groups and both widths as left  |
const storesGroups = (build: Build) => {
  const schema = join(build.root ?? REPO_ROOT, 'src/shared/ipc/schema/layout.ts');
  return existsSync(schema) && readFileSync(schema, 'utf8').includes('panelTools.groups');
};
const storesGroupsWhy = (peer: Build) => `the peer (wire ${wireOf(peer)}) names panelTools.groups in its src/shared/ipc/schema/layout.ts: it has this landing's side column, which these scenes do not drive as the peer's; UC-14's round trip is with build F, --peer-exact f1852de3a`;
const F_AUTOMATIC_WIDTH = 380; // build F's automatic width (its app/shell-geometry.ts), which a reset here writes to `regions`
const NO_SESSION_SCOPE = '@none'; // the `stacks` key of the column while no session is shown, in both builds (schema/layout.ts)
const NARROW_AUTOMATIC_WIDTH = 360; // this build's automatic width of a column with no reading tool in view (app/shell-geometry.ts)
type PanelRef = { id: string; toolId: string; pinned: boolean };
// The side column's keys as main last wrote layout.json (whole, through a rename: a read never sees half a file), for one
// session: its scope in `stacks` is its address, as its `panel.<session>` key is
function sideOf(s: Scratch, address: string) {
  const path = join(s.userData, 'layout.json');
  const file = (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}) as Record<string, unknown>;
  const pinned = Array.isArray(file['panel.pinned']) ? (file['panel.pinned'] as PanelRef[]) : [];
  const own = (file[`panel.${address}`] as { tabs?: PanelRef[]; activeTabId?: string | null } | undefined)?.tabs ?? [];
  const toolOf = (id: string) => [...pinned, ...own].find((tab) => tab.id === id)?.toolId ?? `(no tab ${id})`;
  const stacks = (file['panelTools.surfaces'] as StoredSurfaces | undefined)?.stacks ?? {};
  const noSession = (file['panelTools.activeNoSession'] as { activeTabId?: string | null } | undefined)?.activeTabId ?? null;
  const lower = (file['panelTools.groups'] as { lower?: Record<string, { tabs: string[]; share: number }> } | undefined)?.lower?.[address];
  return {
    pinned: pinned.map((tab) => tab.toolId),
    pinnedIds: pinned.map((tab) => tab.id),
    noSession,
    stackNoSession: stacks[NO_SESSION_SCOPE] ?? null,
    own: own.map((tab) => tab.toolId),
    tabOf: (toolId: string) => own.find((tab) => tab.toolId === toolId)?.id,
    // the tools in view by the stored stack, and with no session shown by F's own rule (its active pin while no stack)
    inView: (stacks[address] ?? []).map(toolOf),
    inViewNoSession: (stacks[NO_SESSION_SCOPE] ?? (noSession === null ? [] : [noSession])).map(toolOf),
    lower: lower === undefined ? null : { tabs: lower.tabs.map(toolOf), share: lower.share },
    params: (file['panelTools.params'] as { params?: Record<string, unknown> } | undefined)?.params ?? {},
    width: (file.regions as { panel?: { width?: number } } | undefined)?.panel?.width,
    added: { 'panelTools.groups': file['panelTools.groups'], 'panelTools.widths': file['panelTools.widths'], 'cards.open': file['cards.open'] },
  };
}
const panelResizer = (page: Page) => page.locator('[data-region="panel"]').getByRole('separator', { name: 'Resize right panel', exact: true });
const widthOf = async (page: Page) => Number(await panelResizer(page).getAttribute('aria-valuenow'));
// A group's tabs by their tools' titles, in strip order (a tab's name is its title, then ` · ` and its suffix if any)
const titlesIn = async (page: Page, group: 'upper' | 'lower') => (await sideTabNames(page, group)).map((name) => name.split(' · ')[0].trim());
const sortedTitlesIn = async (page: Page, group: 'upper' | 'lower') => (await titlesIn(page, group)).sort();
// A pointer drag of a resizer by whole pixels from where it is grabbed (each build's app/Resizer.tsx follows the pointer)
async function dragBy(page: Page, handle: Locator, dx: number, dy = 0): Promise<void> {
  const box = (await handle.boundingBox())!;
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + box.height / 2);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
}
// The session from its sidebar row, its chat in front. This build shows the session's space as it was left (session tabs,
// Binding 5), so the chat's own tab is pressed where another was in front; an older build brings the tab forward itself.
async function showSession(page: Page, id: AppSessionId, session: string): Promise<void> {
  await (await sidebarRow(page, { appSessionId: id })).click();
  await expect(mainTabById(page, session), 'the session’s chat among the tabs').toBeVisible({ timeout: 20_000 });
  if ((await mainTabById(page, session).getAttribute('aria-selected')) !== 'true') await mainTabById(page, session).click();
  await expect(activeMainTab(page), 'the session’s tab in front').toHaveAttribute('data-tab-id', session, { timeout: 20_000 });
}

test('(side column, from the peer) two surfaces the peer stacked open as two groups, its pinned terminal in the strip and selected with no session shown, a tool it had hidden no tab, its width the wide one; the three keys written, and a tool opened again kept as a tab', async () => {
  const { here, peer } = builds();
  test.skip(storesGroups(peer), storesGroupsWhy(peer));
  await withScratch('xb-side-from', async (s) => {
    const said: string[] = [`${peer.label} (wire ${wireOf(peer)}) stacks surfaces; ${here.label} (wire ${wireOf(here)}) reads them as tabs in groups`];
    // the peer: the seeded session from its sidebar row; Files, Session info below it, then Review in Session info's
    // place; a terminal, which takes the lower place in its turn, kept for every session; Review shown below again
    const old = await s.launch({}, peer.root);
    await s.ready(old.page);
    const id = await s.record(old.page);
    const address = await addressed(old.page, id);
    const session = `session:${address}`;
    await showSession(old.page, id, session);
    await showTool(old.page, 'Files');
    await showTool(old.page, PINNED_TOOL);
    await expect.poll(() => peerStack(old.page), { message: `${peer.label} stacks ${PINNED_TOOL} below Files` }).toEqual(['Files', PINNED_TOOL]);
    await showTool(old.page, 'Review');
    await expect.poll(() => peerStack(old.page), { message: 'Review takes the lower place' }).toEqual(['Files', 'Review']);
    await showTool(old.page, 'Terminal');
    await expect.poll(() => peerStack(old.page), { message: 'the terminal takes the lower place' }).toEqual(['Files', 'Terminal']);
    await openToolMenu(old.page, 'Terminal', 'Keep open for every session');
    await old.page.getByRole('menuitem', { name: 'Keep open for every session', exact: true }).click();
    await closeMenus(old.page);
    await showTool(old.page, 'Review');
    await expect.poll(() => peerStack(old.page), { message: 'Review below Files again' }).toEqual(['Files', 'Review']);
    // no session shown (its tab closed): the pin brought into view, and the column dragged 64 px wider
    await mainTabById(old.page, session).getByRole('button', { name: /^Close / }).click();
    await expect(mainTabById(old.page, session), 'the session’s tab closed').toHaveCount(0);
    await showTool(old.page, 'Terminal');
    await expect.poll(() => peerStack(old.page), { message: 'the pin alone with no session shown' }).toEqual(['Terminal']);
    const start = await widthOf(old.page);
    await dragBy(old.page, panelResizer(old.page), -64);
    const dragged = start + 64;
    await expect(panelResizer(old.page), `${peer.label}’s column dragged`).toHaveAttribute('aria-valuenow', String(dragged));
    expect(dragged, 'a width the peer does not take for its automatic one').not.toBe(F_AUTOMATIC_WIDTH);
    await expect
      .poll(() => {
        const side = sideOf(s, address);
        return [side.pinned, [...side.own].sort(), side.inView, side.inViewNoSession, side.width, side.added['panelTools.groups'] ?? null];
      }, { timeout: 20_000, message: `${peer.label} wrote the pin, the session's tabs, both stacks and the width` })
      .toEqual([['terminal'], ['files', 'review', 'session-info'], ['files', 'review'], ['terminal'], dragged, null]);
    expect(old.maws.consoleErrors()).toEqual([]);
    await s.quit(old);
    await endProfileProcesses(s.userData); // this build's own mawsd from here
    said.push(`  ${peer.label}: Files and Review stacked (${PINNED_TOOL} hidden, its tab kept), the terminal pinned and shown with no session, the column at ${dragged}`);

    // this build: no session shown, the pin selected and alone at the narrow automatic width; the first read wrote the
    // three keys, the peer's one width the wide one
    const run = await s.launch();
    await s.ready(run.page);
    await expect(sideGroup(run.page, 'upper'), 'the pin in view with no session shown').toHaveAttribute('aria-label', 'Terminal', { timeout: 20_000 });
    await expect(sideGroup(run.page, 'lower')).toHaveCount(0);
    await expect(sideTab(sideGroup(run.page, 'upper'), /^Terminal/), 'the pin selected').toHaveAttribute('aria-selected', 'true');
    // a terminal is wide (UX wave U8b, Addendum 6): the pin in view draws the peer's dragged width, read as the wide one
    await expect(panelResizer(run.page), 'the pin, a terminal, at the wide width the peer dragged').toHaveAttribute('aria-valuenow', String(dragged));
    await expect
      .poll(() => {
        const { added } = sideOf(s, address);
        return [(added['panelTools.groups'] as { version?: number } | undefined)?.version, added['panelTools.widths'], added['cards.open']];
      }, { timeout: 20_000, message: 'the first read wrote the three keys' })
      .toEqual([1, { version: 1, wide: dragged, narrow: null }, { version: 1, open: [] }]);
    // the session: Files above and Review below in view, the pinned terminal in the strip, no Session info tab, at the
    // peer's width
    await showSession(run.page, id, session);
    await expect(sideGroup(run.page, 'upper'), 'Files above').toHaveAttribute('aria-label', 'Files', { timeout: 20_000 });
    await expect(sideGroup(run.page, 'lower'), 'Review below').toHaveAttribute('aria-label', 'Review');
    await expect.poll(() => titlesIn(run.page, 'upper'), { message: 'the pin first, then Files' }).toEqual(['Terminal', 'Files']);
    await expect.poll(() => titlesIn(run.page, 'lower')).toEqual(['Review']);
    await expect(sideTab(sideColumn(run.page), PINNED_TOOL), `no ${PINNED_TOOL} tab in either strip`).toHaveCount(0);
    await expect(panelResizer(run.page), 'the wide width at the peer’s').toHaveAttribute('aria-valuenow', String(dragged));
    // Session info opened again on purpose, then its group's other tab brought back into view: a tab not in view
    await openSurface(run.page, PINNED_TOOL);
    const holder = (await titlesIn(run.page, 'upper')).includes(PINNED_TOOL) ? 'upper' : 'lower';
    const other = holder === 'upper' ? 'Files' : 'Review';
    // a width dragged under the peer is not the narrow one (Addendum 8): with narrow tools alone in view, Session info in
    // one group and Background tasks brought into the other, the column is at the narrow automatic width; Background
    // tasks then closed, which gives its group's tab back to view
    const otherGroup = holder === 'upper' ? 'lower' : 'upper';
    await sideGroup(run.page, otherGroup).getByRole('button', { name: 'Add a tool', exact: true }).click();
    await run.page.getByRole('menuitem', { name: 'Background', exact: true }).click();
    await expect(sideGroup(run.page, otherGroup), 'Background tasks in the other group').toHaveAttribute('aria-label', 'Background');
    await expect(sideGroup(run.page, holder), `${PINNED_TOOL} in view`).toHaveAttribute('aria-label', PINNED_TOOL);
    await expect(panelResizer(run.page), 'a width dragged under the peer is not the narrow one').toHaveAttribute('aria-valuenow', String(NARROW_AUTOMATIC_WIDTH));
    await sideGroup(run.page, otherGroup).getByRole('button', { name: 'Close Background', exact: true }).click();
    await expect(sideTab(sideColumn(run.page), 'Background'), 'Background tasks closed').toHaveCount(0);
    await sideTab(sideGroup(run.page, holder), other).click();
    await expect(sideGroup(run.page, holder)).toHaveAttribute('aria-label', other);
    await expect(sideTab(sideColumn(run.page), PINNED_TOOL), `${PINNED_TOOL} a tab`).toHaveCount(1);
    expect(run.maws.consoleErrors()).toEqual([]);
    await s.quit(run);
    said.push(`  ${here.label}: the pin with no session, a terminal, drawn at the wide ${dragged}; Files above, Review below, the terminal in the strip, no ${PINNED_TOOL}; wide ${dragged}; ${PINNED_TOOL} opened again, and with Background tasks beside it the column drawn at the narrow ${NARROW_AUTOMATIC_WIDTH}, then Background tasks closed`);

    // one more launch: no first read again, so the tab not in view stands
    const again = await s.launch();
    await s.ready(again.page);
    await showSession(again.page, id, session);
    await expect(sideTab(sideColumn(again.page), PINNED_TOOL), `${PINNED_TOOL} still a tab`).toHaveCount(1, { timeout: 20_000 });
    await expect(again.page.locator(`[data-surface="${PINNED_TOOL_ID}"]`), 'and not in view').toHaveCount(0);
    expect(again.maws.consoleErrors()).toEqual([]);
    await s.quit(again);
    said.push(`  ${here.label} again: ${PINNED_TOOL} still a tab`);
    record(said);
  });
});

test('(side column, to the peer) two groups, a hidden column, an opened card and the two widths this build stored are drawn by the peer as its cards and then its surfaces, kept through its own write, and are here again as they were left, the widths too', async () => {
  const { here, peer } = builds();
  test.skip(storesGroups(peer), storesGroupsWhy(peer));
  await withScratch('xb-side-to', async (s) => {
    const said: string[] = [`${here.label} (wire ${wireOf(here)}) stores two groups and two widths; ${peer.label} (wire ${wireOf(peer)}) reads them, acts and writes on`];
    // this build: the session in front, the sidebar 40 px wider; Review, a terminal and an artifact beside it (the
    // artifact's tab holds its params), each in view in its turn
    const run = await s.launch();
    await s.ready(run.page);
    const id = await s.record(run.page);
    const address = await addressed(run.page, id);
    const session = `session:${address}`;
    await showSession(run.page, id, session);
    const sidebar = run.page.locator('[data-region="sidebar"]').getByRole('separator', { name: 'Resize sidebar' });
    await sidebar.focus();
    for (let i = 0; i < 5; i++) await run.page.keyboard.press('ArrowRight');
    await expect(sidebar).toHaveAttribute('aria-valuenow', '280');
    await openSurface(run.page, 'Review');
    await openSurface(run.page, 'Terminal');
    // two terminals kept for every session (`panel.pinned`): the one in view by its icon's menu, a second added by "+"
    // and pinned by its tab's glyph; with no session shown (Close on the chat in front goes to the home space, no other
    // session having been shown: the own chat has no close, session tabs, Binding 3) the second is selected
    // (`panelTools.activeNoSession`), not the first, and the session is shown again
    await pinSurfaceForSessions(run.page, 'Terminal');
    await sideGroup(run.page, 'upper').getByRole('button', { name: 'Add a tool', exact: true }).click();
    await run.page.getByRole('menuitem', { name: 'Terminal', exact: true }).click();
    await sideGroup(run.page, 'upper').locator('[data-side-strip] [data-tab-id]:has([role="tab"][aria-selected="true"])').getByRole('button', { name: /^Pin Terminal/ }).click(); // two tabs of one tool are numbered
    await expect.poll(() => sideOf(s, address).pinned, { timeout: 20_000, message: `${here.label} wrote two pinned terminals` }).toEqual(['terminal', 'terminal']);
    const [firstPin, secondPin] = sideOf(s, address).pinnedIds;
    await expect(mainTabById(run.page, session).getByRole('button', { name: /^Close / }), 'the chat has no close').toHaveCount(0);
    await mainTabById(run.page, session).click(); // the keyboard's place, whose front tab Close acts on
    await menu(run.maws.app, 'tab.close');
    await expect(mainTabById(run.page, session), 'the home space: no session shown').toHaveCount(0);
    if (!await sideGroup(run.page, 'upper').count()) await chooseTool(run.page, 'Terminal');
    await sideColumn(run.page).locator(`[data-side-strip] [data-tab-id="${secondPin}"] [role="tab"]`).click();
    await expect(sideColumn(run.page).locator(`[data-side-strip] [data-tab-id="${secondPin}"] [role="tab"]`), 'the second pin in view').toHaveAttribute('aria-selected', 'true');
    // both readings of the no-session column name the second pin: the selection, and the tab in view (`stacks`), which
    // the peer draws by its own rule (it falls back to the selection only for a scope with no `stacks` entry)
    await expect
      .poll(() => [sideOf(s, address).noSession, sideOf(s, address).stackNoSession], { timeout: 20_000, message: `${here.label} wrote the second pin as the selection and the tab in view with no session shown` })
      .toEqual([secondPin, [secondPin]]);
    await showSession(run.page, id, session);
    const artifactId = await createHtmlArtifact(run.page, LAYOUT_PAGE, 'XB_SIDE_PAGE');
    // its record in the Artifacts tool, from the tool's list: a tab of the older builds' side column (an artifact's own tab
    // stands in the right sidebar as itself and is given to them among their main tabs)
    await openSurface(run.page, 'Artifacts');
    const saved = surface(run.page, 'artifacts');
    await saved.locator('[data-artifacts-list]').getByRole('button', { name: 'All', exact: true }).click();
    await saved.locator(`[data-artifact-row][data-artifact-id="${artifactId}"]`).click();
    await expect(saved.locator(`[data-artifact-record="${artifactId}"]`), 'the artifact’s record').toBeVisible({ timeout: 20_000 });
    await expect(activeMainTab(run.page)).toHaveAttribute('data-tab-id', session);
    await expect(sideGroup(run.page, 'upper'), 'the artifact in view').toHaveAttribute('aria-label', 'Artifacts');
    await expect.poll(() => sortedTitlesIn(run.page, 'upper'), { message: 'one strip: the two pins and the session’s two tabs' }).toEqual(['Artifacts', 'Review', 'Terminal 1', 'Terminal 2']);
    // the narrow width (no reading tool in view) dragged to exactly 380, which the peer takes for its automatic width
    await expect(panelResizer(run.page), 'the narrow width automatic').toHaveAttribute('aria-valuenow', String(NARROW_AUTOMATIC_WIDTH));
    await dragBy(run.page, panelResizer(run.page), NARROW_AUTOMATIC_WIDTH - F_AUTOMATIC_WIDTH);
    await expect(panelResizer(run.page), 'the narrow width at 380').toHaveAttribute('aria-valuenow', String(F_AUTOMATIC_WIDTH));
    // Review below (the column wide from here), the bar dragged, the wide width dragged and then reset to automatic
    await moveSideTab(run.page, 'Review', 'below');
    await expect(sideGroup(run.page, 'lower'), 'Review below').toHaveAttribute('aria-label', 'Review');
    await expect(sideGroup(run.page, 'upper'), 'the artifact above').toHaveAttribute('aria-label', 'Artifacts');
    await expect(panelResizer(run.page), 'the wide width in use').not.toHaveAttribute('aria-valuenow', String(F_AUTOMATIC_WIDTH));
    const wide = await widthOf(run.page);
    const bar = sideColumn(run.page).getByRole('separator', { name: 'Resize groups', exact: true });
    const half = await bar.getAttribute('aria-valuenow');
    await dragBy(run.page, bar, 0, -48);
    await expect(bar, 'the bar dragged').not.toHaveAttribute('aria-valuenow', half ?? '');
    const share = await bar.getAttribute('aria-valuenow');
    await dragBy(run.page, panelResizer(run.page), 64);
    await expect(panelResizer(run.page), 'the wide width dragged').toHaveAttribute('aria-valuenow', String(wide - 64));
    await panelResizer(run.page).focus();
    await run.page.keyboard.press('Enter');
    await expect(panelResizer(run.page), 'the wide width automatic again').toHaveAttribute('aria-valuenow', String(wide));
    await expect
      .poll(() => {
        const side = sideOf(s, address);
        const artifactTab = side.tabOf('artifacts');
        return [side.added['panelTools.widths'], side.width, side.inView, side.lower?.tabs, side.lower !== null && side.lower.share !== 0.5, artifactTab !== undefined && artifactTab in side.params];
      }, { timeout: 20_000, message: `${here.label} wrote the widths, the two tabs in view, the lower group and the artifact's params` })
      .toEqual([{ version: 1, wide: null, narrow: F_AUTOMATIC_WIDTH }, F_AUTOMATIC_WIDTH, ['artifacts', 'review'], ['review'], true, true]);
    // the column hidden (the cards show), the Environment card opened
    await sideColumn(run.page).getByRole('button', { name: 'Hide side column', exact: true }).click();
    await expect(sessionCards(run.page), 'the cards in the hidden column’s place').toBeVisible();
    await expect(sideGroup(run.page, 'upper')).toHaveCount(0);
    const environment = sessionCard(run.page, 'Environment').getByRole('button', { name: /^Environment/ });
    await expect(environment, 'Environment folded by default').toHaveAttribute('aria-expanded', 'false');
    await environment.click();
    await expect(environment).toHaveAttribute('aria-expanded', 'true');
    await expect
      .poll(() => {
        const side = sideOf(s, address);
        return [side.inView, side.lower?.tabs, side.added['cards.open']];
      }, { timeout: 20_000, message: `${here.label} wrote the hidden column and the fold` })
      .toEqual([[], ['review'], { version: 1, open: ['environment'] }]);
    expect(run.maws.consoleErrors()).toEqual([]);
    await s.quit(run);
    said.push(`  ${here.label}: the artifact and the terminal above, Review below, the bar at ${share} %, narrow 380, wide automatic (${wide}), the column hidden, Environment open`);

    // this build again: the hidden column (the cards, Environment open); one click on Review shows both groups with
    // their tabs as left and the bar where it was; hidden again
    const relaunch = await s.launch();
    await s.ready(relaunch.page);
    await showSession(relaunch.page, id, session);
    await expect(sessionCards(relaunch.page), 'the column still hidden').toBeVisible({ timeout: 20_000 });
    await expect(sideGroup(relaunch.page, 'upper')).toHaveCount(0);
    await expect(sessionCard(relaunch.page, 'Environment').getByRole('button', { name: /^Environment/ }), 'Environment still open').toHaveAttribute('aria-expanded', 'true');
    await chooseTool(relaunch.page, 'Review');
    await expect(sideGroup(relaunch.page, 'upper'), 'the artifact above').toHaveAttribute('aria-label', 'Artifacts', { timeout: 20_000 });
    await expect(sideGroup(relaunch.page, 'lower'), 'Review below').toHaveAttribute('aria-label', 'Review');
    await expect.poll(() => sortedTitlesIn(relaunch.page, 'upper')).toEqual(['Artifacts', 'Terminal 1', 'Terminal 2']);
    await expect.poll(() => titlesIn(relaunch.page, 'lower')).toEqual(['Review']);
    await expect(sideColumn(relaunch.page).getByRole('separator', { name: 'Resize groups', exact: true }), 'the bar where it was').toHaveAttribute('aria-valuenow', share ?? '');
    await sideColumn(relaunch.page).getByRole('button', { name: 'Hide side column', exact: true }).click();
    await expect(sessionCards(relaunch.page)).toBeVisible();
    await expect.poll(() => sideOf(s, address).inView, { message: 'hidden again' }).toEqual([]);
    expect(relaunch.maws.consoleErrors()).toEqual([]);
    await s.quit(relaunch);
    await endProfileProcesses(s.userData);
    const left = sideOf(s, address).added;
    said.push(`  ${here.label} again: the hidden column, then both groups on one click, hidden again`);

    // the peer: its cards (the column was hidden), its sidebar and tab in front as left, no word of an invalid value;
    // then a click on Review draws it at the peer's automatic width (`regions` holds 380), and "Open saved artifact"
    // draws the artifact's tab on its record below it: two surfaces, which the peer writes
    const old = await s.launch({}, peer.root);
    await s.ready(old.page);
    await expect(activeMainTab(old.page), `${peer.label} shows the session’s tab in front`).toHaveAttribute('data-tab-id', session, { timeout: 20_000 });
    await expect(old.page.getByRole('complementary', { name: 'Session cards', exact: true }), `${peer.label} draws its cards`).toBeVisible({ timeout: 20_000 });
    expect(await peerStack(old.page), 'and no surface').toEqual([]);
    await expect(old.page.locator('[data-region="sidebar"]').getByRole('separator', { name: 'Resize sidebar' }), 'the sidebar at the width written').toHaveAttribute('aria-valuenow', '280');
    await chooseTool(old.page, 'Review');
    await expect.poll(() => peerStack(old.page), { message: `${peer.label} draws Review on a click` }).toEqual(['Review']);
    await expect(panelResizer(old.page), `${peer.label} reads 380 as its automatic width`).toHaveAttribute('aria-valuenow', String(wide));
    await surfaceRow(old.page).getByRole('button', { name: 'More surfaces', exact: true }).click();
    await old.page.getByRole('menuitem', { name: 'Open saved artifact', exact: true }).click();
    await expect.poll(() => peerStack(old.page), { message: `${peer.label} draws the artifact’s tab below Review` }).toEqual(['Review', 'Artifacts']);
    await expect(peerSurface(old.page, 'Artifacts').locator(`[data-artifact-record="${artifactId}"]`), 'the artifact’s tab on its record').toBeVisible({ timeout: 20_000 });
    await expect.poll(() => sideOf(s, address).inView, { timeout: 20_000, message: `${peer.label} writes its two surfaces` }).toEqual(['review', 'artifacts']);
    // with no session shown (its tab closed), the peer draws this build's pins as its terminal's tabs, the second one
    // selected, as this build left its no-session column
    await mainTabById(old.page, session).getByRole('button', { name: /^Close / }).click();
    await expect(mainTabById(old.page, session), `${peer.label} shows no session`).toHaveCount(0);
    await expect.poll(() => peerStack(old.page), { timeout: 20_000, message: `${peer.label} draws the pinned terminal with no session shown` }).toEqual(['Terminal']);
    const peerTerminal = peerSurface(old.page, 'Terminal');
    await expect(peerTerminal.locator(`[data-tab-id="${firstPin}"] [role="tab"]`), 'the first pin, a tab of its terminal').toHaveAttribute('aria-selected', 'false');
    await expect(peerTerminal.locator(`[data-tab-id="${secondPin}"] [role="tab"]`), 'the second pin, selected').toHaveAttribute('aria-selected', 'true');
    expect((await consoleSaid(old.page)).filter((line) => INVALID_LAYOUT.test(line)), `${peer.label} took every layout value as valid`).toEqual([]);
    expect(old.maws.consoleErrors()).toEqual([]);
    await s.quit(old);
    await endProfileProcesses(s.userData);
    expect(sideOf(s, address).added, `the three keys as ${here.label} left them, through ${peer.label}’s write`).toEqual(left);
    said.push(`  ${peer.label}: its cards, then Review at ${wide} and the artifact on its record; wrote its two surfaces; with no session shown, the two pins with the second selected; the three keys kept`);

    // this build (session tabs, Binding 7): the column as it left it, which the peer's stacking does not change: hidden, then
    // on a click the artifact above on its record and Review below, the bar where it was, the wide width automatic, the
    // narrow one 380 as stored and as drawn (Addendum 8: with narrow tools alone in view, Background tasks in Review's place)
    const back = await s.launch();
    await s.ready(back.page);
    await showSession(back.page, id, session);
    await expect(sessionCards(back.page), 'the column hidden as it was left').toBeVisible({ timeout: 20_000 });
    await expect(sideGroup(back.page, 'upper')).toHaveCount(0);
    await chooseTool(back.page, 'Review');
    await expect(sideGroup(back.page, 'upper'), 'the artifact above').toHaveAttribute('aria-label', 'Artifacts', { timeout: 20_000 });
    await expect(sideGroup(back.page, 'upper').locator(`[data-artifact-record="${artifactId}"]`), 'on its record').toBeVisible({ timeout: 20_000 });
    await expect(sideGroup(back.page, 'lower'), 'Review below').toHaveAttribute('aria-label', 'Review');
    await expect.poll(() => sortedTitlesIn(back.page, 'upper'), { message: 'each tab once' }).toEqual(['Artifacts', 'Terminal 1', 'Terminal 2']);
    await expect.poll(() => titlesIn(back.page, 'lower')).toEqual(['Review']);
    await expect(sideColumn(back.page).getByRole('separator', { name: 'Resize groups', exact: true }), 'the bar where it was').toHaveAttribute('aria-valuenow', share ?? '');
    await expect(panelResizer(back.page), 'the wide width automatic').toHaveAttribute('aria-valuenow', String(wide));
    expect(sideOf(s, address).added['panelTools.widths'], 'the narrow width still 380').toEqual({ version: 1, wide: null, narrow: F_AUTOMATIC_WIDTH });
    await sideGroup(back.page, 'lower').getByRole('button', { name: 'Add a tool', exact: true }).click();
    await back.page.getByRole('menuitem', { name: 'Background', exact: true }).click();
    await expect(sideGroup(back.page, 'lower'), 'Background tasks below').toHaveAttribute('aria-label', 'Background');
    await expect(panelResizer(back.page), 'the column drawn at the stored narrow width').toHaveAttribute('aria-valuenow', String(F_AUTOMATIC_WIDTH));
    await sideGroup(back.page, 'lower').getByRole('button', { name: 'Close Background', exact: true }).click();
    await expect(sideGroup(back.page, 'lower'), 'Review below again').toHaveAttribute('aria-label', 'Review');
    await expect(panelResizer(back.page), 'wide again').toHaveAttribute('aria-valuenow', String(wide));
    expect(back.maws.consoleErrors()).toEqual([]);
    await s.quit(back);
    said.push(`  ${here.label} again: hidden, then the artifact above and Review below as left, wide automatic (${wide}); Background tasks below drawn at the stored narrow 380, then closed`);
    record(said);
  });
});

// ---- UX wave U8c-2: where a session's agent is, build F reads (UC-14) -------------------------------------------------
// U8c-2 (docs/doperpowers/plans/2026-11-12-ux-wave-U8c-live-working-folder.md, §C and §L's scenes 4 and 5) stores where a
// session's agent is as two columns of the index, `sessions.launch_folder` and `sessions.agent_folder`, beside the
// columns build F knows, which keep F's rule: a move by the engine's worktree tool re-files the record under the
// worktree, a `cd` files nothing again. Its row is in U13a's table above. Both scenes run only with a peer older than
// this landing (its src/services/index/migrations.ts names no `agent_folder`); the run of record is the one whose peer
// is F (`--peer-exact f1852de3a`). No engine runs but the replay: a session is a transcript of invented rows in the
// scratch store over the scratch's repository, made a git repository with a worktree under `.claude/worktrees/`; a move
// by `cd` is rows with the worktree's `cwd`, a move by the tool the transcript and its folder renamed into the worktree's
// project folder (`slugOf` of its path, as the engine names it) with a `relocated` row and a row there.
//   (moved, from this build)     this build shows "moved from" for a session moved the tool's way, whose transcript holds
//                                a prompt snapshot. The peer, before any other row, lists it with its worktree mark, opens
//                                its transcript and resumes it on the replay: the launch decision it stores holds the
//                                snapshot's state (`none`), which build F's `recordedOf` (services/owner/launch.ts) finds
//                                only in the transcript at the path the record's directory gives (`unrecorded` where no
//                                file is). A row appended while the peer runs is filed by it. This build then shows the
//                                session with no "moved from" until one more row, and then shows it again.
//   (build F's app, unit mawsd)  §C's second table: this build's `mawsd` as the profile's unit and the peer's app over it,
//                                as (pre-O17 app, unit mawsd) stages it, for a session that reached the worktree by `cd`
//                                and one that entered it by the tool. In the peer's window the Source control panel draws
//                                its page with no error state, a Stage on a listed file draws M3 decision 8's sentence in
//                                its notice line, and `git status` reads the same in both checkouts before and after; for
//                                the first, Files draws the worktree among its roots. The panel's selectors are build
//                                F's at f1852de3a (tools/scm: ScmShell's header and failed state, FileRow's Stage,
//                                Notice's text; tools/files: a root's tree item).
const filesAgentFolder = (build: Build) => {
  const migrations = join(build.root ?? REPO_ROOT, 'src/services/index/migrations.ts');
  return existsSync(migrations) && readFileSync(migrations, 'utf8').includes('agent_folder');
};
const filesAgentFolderWhy = (peer: Build) => `the peer (wire ${wireOf(peer)}) names agent_folder in its src/services/index/migrations.ts: it files this landing's facts, not build F's record alone; UC-14's round trip is with build F, --peer-exact f1852de3a`;
const AWAY_SENTENCE = 'The session is working in another folder now, so nothing was changed'; // src/services/scm/service.ts, AWAY_DETAIL (M3 decision 8)
const gitAt = (cwd: string, ...args: string[]) => execFileSync('/usr/bin/git', ['-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args], { cwd, env: isolatedGitEnv(), encoding: 'utf8' });
const transcriptIn = (s: Scratch, folder: string, sid: string) => join(s.userData, 'claude-config', 'projects', slugOf(folder), `${sid}.jsonl`);

// The scratch's repository made a git repository (README.md and notes.txt committed on `main`) with the worktree `w1`
// under `.claude/worktrees/` on `worktree-w1`, which the repository's own status leaves out; answers its path.
function movingRepo(s: Scratch): string {
  writeFileSync(join(s.repo, 'README.md'), 'hello\n');
  writeFileSync(join(s.repo, 'notes.txt'), 'notes\n');
  gitAt(s.repo, 'init', '-q');
  mkdirSync(join(s.repo, '.git', 'info'), { recursive: true });
  writeFileSync(join(s.repo, '.git', 'info', 'exclude'), '.claude/\n');
  gitAt(s.repo, 'add', 'README.md', 'notes.txt');
  gitAt(s.repo, 'commit', '-q', '-m', 'first');
  gitAt(s.repo, 'worktree', 'add', '-q', '--no-track', '-b', 'worktree-w1', '.claude/worktrees/w1', 'HEAD');
  return join(s.repo, '.claude', 'worktrees', 'w1');
}
// The folders marked trusted in the scratch engine store, as a terminal's first trust dialog would
function trustIn(s: Scratch, folders: string[]): void {
  const path = join(s.userData, 'claude-config', '.claude.json');
  const state = (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}) as { projects?: Record<string, unknown> };
  writeFileSync(path, `${JSON.stringify({ ...state, projects: { ...state.projects, ...Object.fromEntries(folders.map((folder) => [folder, { hasTrustDialogAccepted: true }])) } }, null, 2)}\n`);
}
// One row appended to a transcript, chained to its last: a person's message (`text`, or its text blocks: ticket 733a), or
// the engine's prompt snapshot
function appendTurn(path: string, sid: string, cwd: string, gitBranch: string, text: string | readonly { type: 'text'; text: string }[] | { snapshot: string }): void {
  const rows = existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as { uuid?: unknown }) : [];
  const parentUuid = rows.filter((row) => typeof row.uuid === 'string').at(-1)?.uuid ?? null;
  const said = typeof text === 'string' || Array.isArray(text) ? { type: 'user', message: { role: 'user', content: text } } : { type: 'attachment', attachment: { type: 'prompt_snapshot', systemPrompt: [(text as { snapshot: string }).snapshot] } };
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify({ parentUuid, isSidechain: false, ...said, uuid: randomUUID(), timestamp: new Date().toISOString(), cwd, gitBranch, sessionId: sid, version: '2.1.283' })}\n`);
}
// The engine's worktree tool, as M1's test plays it: the transcript and its folder renamed into `to`'s project folder,
// then a `relocated` row and a row there; answers the transcript's new path
function moveByTool(s: Scratch, sid: string, from: string, to: string, gitBranch: string, text: string): string {
  const source = transcriptIn(s, from, sid);
  const target = transcriptIn(s, to, sid);
  mkdirSync(dirname(target), { recursive: true });
  renameSync(source, target);
  if (existsSync(join(dirname(source), sid))) renameSync(join(dirname(source), sid), join(dirname(target), sid));
  appendFileSync(target, `${JSON.stringify({ type: 'relocated', relocatedCwd: to, sessionId: sid })}\n`);
  appendTurn(target, sid, to, gitBranch, text);
  return target;
}
// A journal of the replay as the seeded session's own: its recorded session id replaced by the scratch's engine id, so
// the record, its transcript and the resume keep one engine session id (Scratch.asOwnSession, for a written journal)
function ownJournal(s: Scratch, path: string): string {
  const text = readFileSync(path, 'utf8');
  const recorded = text.split('\n').filter(Boolean).map((line) => JSON.parse(line) as JournalRow).find((row) => row.direction === 'in' && typeof row.frame.session_id === 'string')?.frame.session_id as string | undefined;
  const own = join(s.root, `own-${basename(path)}`);
  writeFileSync(own, recorded === undefined ? text : text.replaceAll(recorded, s.engineId));
  return own;
}
// One value of the profile's index as the build that wrote it left it (to-human-live's read of the launch decision)
function indexed(s: Scratch, sql: string): unknown {
  const out = execFileSync('/usr/bin/sqlite3', ['-readonly', '-json', join(s.userData, 'index.sqlite'), sql], { encoding: 'utf8' }).trim();
  const rows = (out === '' ? [] : JSON.parse(out)) as Record<string, unknown>[];
  return rows.length === 0 ? null : Object.values(rows[0]!)[0] ?? null;
}
// The app id of the session filed for an engine session id, once the index lists it
async function recordFor(page: Page, sid: string): Promise<AppSessionId> {
  let id = '';
  await expect
    .poll(async () => (id = value(await invoke(page, 'session.list', {})).sessions.find((r) => r.engineSessionId === sid)?.appId ?? ''), { timeout: 20_000, message: `the session ${sid} has a record` })
    .not.toBe('');
  return id as AppSessionId;
}
// This build's Environment card for the session in view, unfolded
async function environmentOf(page: Page, id: AppSessionId): Promise<Locator> {
  await (await sidebarRow(page, { appSessionId: id })).click();
  await unfoldSessionCard(page, 'Environment');
  return sessionCard(page, 'Environment');
}

test('(moved, from this build) a session moved the tool’s way here is listed by the peer with its mark, resumed over the transcript at its directory and filed on; this build then shows what the peer filed, and its facts again after the next row', async () => {
  const { here, peer } = builds();
  test.skip(filesAgentFolder(peer), filesAgentFolderWhy(peer));
  test.setTimeout(300_000);
  await withScratch('xb-moved', async (s) => {
    const said: string[] = [`${here.label} (wire ${wireOf(here)}) moves a session the tool's way; ${peer.label} (wire ${wireOf(peer)}) lists, resumes and files it; ${here.label} opens it again`];
    const worktree = movingRepo(s);
    trustIn(s, [s.repo, worktree]);
    appendTurn(transcriptIn(s, s.repo, s.engineId), s.engineId, s.repo, 'main', { snapshot: 'An invented system prompt for the cross-build scene.' });
    const moved = `moved from ${basename(s.repo)}`;

    // this build: the session at the repository, then moved the tool's way into the worktree
    const ours = await s.launch();
    await s.ready(ours.page, (st) => st.daemon !== null, 60_000);
    const id = await s.record(ours.page);
    let card = await environmentOf(ours.page, id);
    await expect(card.getByTestId('card-folder'), 'the card names the repository').toHaveText(s.repo, { timeout: 20_000 });
    await expect(card.getByTestId('moved-from')).toHaveCount(0);
    const transcript = moveByTool(s, s.engineId, s.repo, worktree, 'worktree-w1', 'Entered the worktree with the tool');
    await expect(card.getByTestId('card-folder'), 'the card names the worktree').toHaveText(worktree, { timeout: 20_000 });
    await expect(card.getByTestId('moved-from')).toHaveText(moved);
    expect(ours.maws.consoleErrors()).toEqual([]);
    await s.quit(ours);
    await endProfileProcesses(s.userData); // the peer's app starts a mawsd of its own build
    said.push(`  ${here.label}: the transcript moved into ${slugOf(worktree)}, the card's folder the worktree, "${moved}"`);

    // the peer, before any other row: listed with its mark, its transcript opened, resumed over the transcript there
    const journal = ownJournal(s, turnsJournal(s.root, 'xb-moved-resume', 1)); // one turn the resume never sends: it holds at the prompt
    const theirs = await s.launch({ MAWS_E2E_REPLAY_FIXTURES: journal }, peer.root);
    await s.ready(theirs.page, () => true, 60_000);
    const row = await sidebarRow(theirs.page, { appSessionId: id });
    await expect(row, `${peer.label} lists the session`).toBeVisible({ timeout: 20_000 });
    await expect(row.getByRole('img', { name: 'Worktree', exact: true }), 'with its worktree mark').toBeVisible({ timeout: 20_000 });
    await row.click();
    await expect(theirs.page.getByText('Entered the worktree with the tool', { exact: true }).first(), `${peer.label} opens its transcript`).toBeVisible({ timeout: 20_000 });
    expect(value(await invoke(theirs.page, 'session.start', { appSessionId: id, message: null, options: { gateway: 'direct', trust: 'accepted' } }))).toMatchObject({ status: 'starting' });
    const processOf = async () => { const st = await invoke(theirs.page, 'session.status', { appSessionId: id }); return st.ok ? st.value.process : 'released'; }; // prettier-ignore
    await expect.poll(processOf, { timeout: 60_000, message: `${peer.label} resumes it on the replay` }).toBe('ready');
    const decision = `select recorded from owner_channel_sessions where app_session_id = '${id}'`;
    await expect.poll(() => indexed(s, decision), { timeout: 30_000, message: `the launch decision ${peer.label} stored for the resume: the snapshot read at the record's directory` }).toBe('none');
    value(await invoke(theirs.page, 'session.stop', { appSessionId: id, reason: 'stop' }));
    await expect.poll(processOf, { timeout: 60_000 }).not.toBe('ready');
    appendTurn(transcript, s.engineId, worktree, 'worktree-w1', 'A row while the peer runs');
    await expect.poll(() => indexed(s, `select transcript_size from sessions where app_id = '${id}'`), { timeout: 30_000, message: `${peer.label} files the row` }).toBe(statSync(transcript).size);
    // Decision 7's own path is staged here (Decision Log 22): a session whose search text is behind its stored stamp is
    // summarised again at this build's next start, which writes the facts at once. The peer re-indexes a transcript's
    // text no sooner than 30 s after its last pass (SEARCH_REINDEX_DEBOUNCE_MS), so it quits only once its index holds
    // the text at the stamp it filed; then nothing is read again, and the record stays as the peer filed it.
    const textStamped = `select count(*) from session_text_state st join sessions s on s.app_id = st.app_id where st.app_id = '${id}' and st.status = 'ready' and st.size = s.transcript_size and st.mtime_ms = s.transcript_mtime_ms`;
    await expect.poll(() => indexed(s, textStamped), { timeout: 60_000, message: `${peer.label}'s search text for the session at the stamp it filed (its 30 s re-index debounce)` }).toBe(1);
    expect(theirs.maws.consoleErrors()).toEqual([]);
    await s.quit(theirs);
    await endProfileProcesses(s.userData);
    said.push(`  ${peer.label}: listed with its mark, resumed with the recorded state none, the next row filed (${statSync(transcript).size} bytes), its search text at that stamp before it quits`);

    // this build again: what the peer filed, then the facts after one more row
    const again = await s.launch();
    await s.ready(again.page, (st) => st.daemon !== null, 60_000);
    card = await environmentOf(again.page, id);
    await expect(card.getByTestId('card-folder'), 'the folder the peer filed').toHaveText(worktree, { timeout: 20_000 });
    await expect(card.getByTestId('moved-from'), 'no fact for a session the peer filed last').toHaveCount(0);
    appendTurn(transcript, s.engineId, worktree, 'worktree-w1', 'One more row under this build');
    await expect(card.getByTestId('moved-from'), 'the facts again after the session’s next row').toHaveText(moved, { timeout: 20_000 });
    await expect(card.getByTestId('card-folder')).toHaveText(worktree);
    expect(again.maws.consoleErrors()).toEqual([]);
    await s.quit(again);
    said.push(`  ${here.label} again: the worktree with no "moved from", then "${moved}" after one more row`);
    record(said);
  });
});

test('(build F’s app, unit mawsd) a session whose agent moved: the peer’s Source control draws its page, an act draws the away sentence and changes nothing, and Files lists the worktree; the same for a session moved the tool’s way', async () => {
  const { here, peer } = builds();
  test.skip(filesAgentFolder(peer), filesAgentFolderWhy(peer));
  test.skip(!appObeysConnectors(peer), `the peer (wire ${wireOf(peer)}) is an app from before O4, which this build's mawsd refuses`);
  test.skip(UNIT_SKIP !== null, UNIT_SKIP ?? '');
  test.setTimeout(300_000);
  await withScratch('xb-moved-unit', async (s) => {
    const worktree = movingRepo(s);
    writeFileSync(join(s.repo, 'README.md'), 'hello\nchanged in the repository\n');
    writeFileSync(join(worktree, 'notes.txt'), 'notes\nchanged in the worktree\n');
    trustIn(s, [s.repo, worktree]);
    // the session that reached the worktree by `cd`: the seeded transcript, its last row in the worktree
    appendTurn(transcriptIn(s, s.repo, s.engineId), s.engineId, worktree, 'main', 'Working in the worktree');
    // the session that entered it through the tool: its transcript under the worktree's project folder
    const toolSid = randomUUID();
    appendTurn(transcriptIn(s, s.repo, toolSid), toolSid, s.repo, 'main', 'Started in the repository');
    moveByTool(s, toolSid, s.repo, worktree, 'worktree-w1', 'Entered the worktree with the tool');
    const statuses = () => ({ repository: gitAt(s.repo, 'status', '--porcelain'), worktree: gitAt(worktree, 'status', '--porcelain') });

    await withUnit(s, here, 'xb-moved-unit', async (unit) => {
      const said = [`${peer.label}'s app (wire ${wireOf(peer)}) on ${here.label}'s unit mawsd (wire ${wireOf(here)}), pid ${unit.pid}`];
      const run = await s.launch({ MAWS_HOST_MODE: 'daemon' }, peer.root);
      await s.ready(run.page, (st) => st.daemon?.pid === unit.pid, 60_000);
      expect(run.output(), 'the peer’s build check leaves a unit of another bundle as it is').toContain('its unit runs another bundle, so it is left as it is');
      const page = run.page;
      const scm = toolBody(page, 'Source control');
      // The session selected, its Source control page drawn on `branch` with `listed` and not `other`, and a Stage on
      // `listed` answered with the sentence, both checkouts' status the same after it
      const actRefused = async (id: AppSessionId, branch: string, listed: string, other: string) => {
        await (await sidebarRow(page, { appSessionId: id })).click();
        await showTool(page, 'Source control');
        await expect(scm.locator('[data-scm-header]'), 'the page names the branch of the folder the record names').toContainText(`⎇ ${branch}`, { timeout: 20_000 });
        const row = scm.locator(`li[data-scm-row][data-path=${JSON.stringify(listed)}]`);
        await expect(row, `${listed} listed`).toBeVisible({ timeout: 20_000 });
        await expect(scm.locator(`li[data-scm-row][data-path=${JSON.stringify(other)}]`)).toHaveCount(0);
        await expect(scm.locator('[data-scm-status-failed]'), 'no error state').toHaveCount(0);
        const before = statuses();
        await row.hover();
        await row.getByRole('button', { name: `Stage ${listed}`, exact: true }).click();
        await expect(scm.locator('[data-scm-notice-text]'), 'the act answered in the notice line').toHaveText(AWAY_SENTENCE, { timeout: 20_000 });
        expect(statuses(), 'nothing changed in either checkout').toEqual(before);
      };

      const cd = await s.record(page);
      await actRefused(cd, 'main', 'README.md', 'notes.txt');
      await showTool(page, 'Files');
      await expect(toolBody(page, 'Files').locator(`[role="treeitem"][data-kind="root"][data-path=${JSON.stringify(worktree)}]`), 'Files lists the worktree among its roots').toBeVisible({ timeout: 20_000 });
      said.push(`  by cd: the page on main with README.md, Stage answered "${AWAY_SENTENCE}", nothing changed; Files lists the worktree`);

      const tool = await recordFor(page, toolSid);
      await actRefused(tool, 'worktree-w1', 'notes.txt', 'README.md');
      said.push(`  by the tool: the page on worktree-w1 with notes.txt, Stage answered the same sentence, nothing changed`);
      expect(run.maws.consoleErrors()).toEqual([]);
      await s.quit(run);
      record(said);
    });
  });
});
// ---- UX wave U4a: a take-back's stage, the one stored value build F can meet (UC-14) ---------------------------------
// U4a (docs/doperpowers/plans/2026-11-12-ux-wave-U4a-composer.md, decision 13 and Interfaces §J and §K): ↑ or Edit on a
// waiting message saves the whole message as the session's stored draft before it withdraws it, a document that carries
// `attrs.takeBack` (the stage), under the claim (`replaces: DRAFT_CLAIM`); for the seconds a take-back lasts that draft
// is what another build can find. Both scenes write that stage through the page's own `session.drafts.set` as the
// take-back saves it, and quit: the state a window lost between the save and the withdrawal leaves. The session is
// kept across the quits (its engine, the stub under a session host, outlives each app), and its turn runs. Each runs
// only with a peer older than this landing (its src/shared/ipc/schema/session.ts names no `DRAFT_CLAIM`), whose
// composer knows no stage; the run of record is the one whose peer is F (`--peer-exact f1852de3a`). Neither the peer's
// composer nor its store fences the stage (Interfaces §J: F's services open the profile here), so what F's unmount
// leaves is read on F and is what this build finds; each scene says which of its two states it met and fails on any
// third.
//   (stage, its message waiting)  the turn paced slowly enough that its request is not reached while the scene looks
//                                 (a request's card holds the box in both builds; a scene whose turn reaches it
//                                 skips, its premise gone): a message waits for after the turn and its stage is
//                                 kept. The peer shows the stage in its box as an ordinary draft and still lists the
//                                 message. This build again: where the stored draft is still the stage, the composer
//                                 carries it forward (the message withdrawn, in the box, the stage settled as an
//                                 ordinary draft); where the peer wrote the draft on, an ordinary draft stands beside
//                                 the message still listed.
//   (stage, its message taken)    the same stage, then the request answered: the turn ends and the queue releases
//                                 the message to the engine, whose own turn is answered to its end, so the session
//                                 idles. The peer shows as a draft a message its transcript holds.
//                                 This build again: where the stage is still stored, the record says the agent has
//                                 the message, the stage is cleared and the stack's line says so; where the peer wrote
//                                 the draft on, that draft stands, a message that sending the box would send again.
const knowsStages = (build: Build) => readFileSync(join(build.root ?? REPO_ROOT, 'src/shared/ipc/schema/session.ts'), 'utf8').includes('DRAFT_CLAIM');
const knowsStagesWhy = (peer: Build) => `the peer (wire ${wireOf(peer)}) names DRAFT_CLAIM in its src/shared/ipc/schema/session.ts: a build from U4a on, whose composer carries a stage as this one does; UC-14's round trip is with build F, --peer-exact f1852de3a`;
// the waiting scene's pace: the fixture's request is its 45th row after the prompt, so about 270 s at this pace, past
// what the scene's three launches and two crossings take; the taken scene keeps the crossing's pace (ROW_MS)
const STAGE_ROW_MS = 6_000;
const STAGE_PREMISE = 'the turn reached its request, whose card holds the box, before the scene had looked: the premise of a turn that runs with a message waiting is gone';
// UX wave U1b: whether a build's request takes its composer's place (its `swapOf`, the docked swap). Both peers, build F
// and the master build, dock a session's oldest request over the box; from U1b a request is drawn in the transcript and
// the box is shown beside it, so on such a build a request ahead holds no box and the premise above stands.
const docksRequests = (build: Build) => {
  const swap = join(build.root ?? REPO_ROOT, 'src/renderer/src/composer/docked/swap.ts');
  return existsSync(swap) && readFileSync(swap, 'utf8').includes('export function swapOf');
};
const boxHeld = async (build: Build, page: Page, id: AppSessionId) => docksRequests(build) && (await hasRequest(page, id));
const STAGE_WAITING = 'Add a heading to the release checklist after this turn';
const STAGE_TAKEN = 'Rename the second fixture once the review is done';
const READ_ALREADY = 'The agent has already read this message'; // composer/queue/stack.ts, STACK_WORDS.readAlready
const storedDraft = async (page: Page, id: AppSessionId): Promise<Draft | null> => value(await invoke(page, 'session.drafts.get', { appSessionId: id }));
const stageOf = (draft: Draft | null): TakeBackMark | null => (draft?.doc as { attrs?: { takeBack?: TakeBackMark } } | null | undefined)?.attrs?.takeBack ?? null;
const holdsText = (draft: Draft | null, text: string) => draft !== null && JSON.stringify(draft.doc).includes(text);
const queuedIn = async (page: Page, id: AppSessionId, queueId: string) =>
  value(await invoke(page, 'session.queue.list', { appSessionId: id })).entries.some((entry) => entry.queueId === queueId && entry.state === 'queued');
const composerBox = (page: Page) => page.locator('[data-region="main"] [data-composer] [contenteditable="true"]');
const transcriptHolds = (page: Page, text: string) => page.locator('[data-region="main"] [data-transcript-scroller]').getByText(text).first();
const hasRequest = async (page: Page, id: AppSessionId) => (await pendingPermissions(page, id)).length > 0;

// The kept session's turn, open: the stub plays the permission round trip, its request ahead
async function openStageTurn(page: Page, s: Scratch, id: AppSessionId): Promise<number> {
  await s.launchSession(page, id, PERMISSION, { cwd: s.repo });
  value(await invoke(page, 'session.send', { appSessionId: id, content: PROMPT }));
  await expect.poll(async () => (await statusOf(page, id)).turn !== null, { timeout: 60_000, message: 'the turn is open' }).toBe(true);
  const engine = (await statusOf(page, id)).pid;
  expect(engine, 'the session runs a process (the stub, under a session host)').not.toBeNull();
  return engine!;
}

// A message sent while the turn runs, which the queue holds for after it, and its stage saved under the claim as the
// take-back saves it (composer/queue/take-back.ts: the entry's document with `attrs.takeBack`, every byte kept)
async function stageWaiting(page: Page, id: AppSessionId, text: string): Promise<{ queueId: string; mark: TakeBackMark }> {
  const sent = value(await invoke(page, 'session.send', { appSessionId: id, content: text }));
  expect(sent.disposition, 'the message waits for after the turn: the queue holds it').toBe('queued');
  let createdAt: string | undefined;
  await expect
    .poll(async () => (createdAt = value(await invoke(page, 'session.queue.list', { appSessionId: id })).entries.find((entry) => entry.queueId === sent.queueId && entry.state === 'queued')?.createdAt), { message: 'the queue lists the message' })
    .toBeDefined();
  const mark: TakeBackMark = { ref: sent.queueId, kind: 'entry', since: createdAt! };
  const doc = { type: 'doc', attrs: { attachments: [], takeBack: mark }, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] };
  value(await invoke(page, 'session.drafts.set', { appSessionId: id, draft: { doc, attachments: [], updatedAt: new Date().toISOString() }, replaces: DRAFT_CLAIM }));
  expect(stageOf(await storedDraft(page, id)), 'the stage is kept, taken under the claim').toEqual(mark);
  return { queueId: sent.queueId, mark };
}

// A launch of either build on the profile, served, with the kept session's process ready in it (adopted at a handover,
// or served by the kept engine host of the other build)
async function launchServed(s: Scratch, id: AppSessionId, root?: string, env: Record<string, string> = {}): Promise<Run> {
  const run = await s.launch({ MAWS_E2E_QUIT_ANSWER: 'keep', ...env }, root);
  await s.ready(run.page, () => true, 90_000);
  await expect
    .poll(async () => {
      const answer = await invoke(run.page, 'session.status', { appSessionId: id });
      return answer.ok ? answer.value.process : null;
    }, { timeout: 90_000, message: 'the kept session is served' })
    .toBe('ready');
  return run;
}

// The peer's look: the session's tab from its sidebar row, the message in its box as a draft; then the tab closed (its
// composer's unmount writes a pending change), and what is stored read on the peer and the peer quit
async function peerShowsDraft(s: Scratch, old: Run, id: AppSessionId, text: string): Promise<Draft | null> {
  const session = `session:${await addressed(old.page, id)}`;
  await showSession(old.page, id, session);
  await expect(composerBox(old.page), 'the peer’s box holds the message as an ordinary draft').toContainText(text, { timeout: 20_000 });
  await mainTabById(old.page, session).getByRole('button', { name: /^Close / }).click();
  await expect(mainTabById(old.page, session), 'the session’s tab closed').toHaveCount(0);
  await old.page.waitForTimeout(1_000); // past the draft writer's 750 ms: whatever the unmount writes is written
  const left = await storedDraft(old.page, id);
  expect(old.maws.consoleErrors()).toEqual([]);
  await s.quit(old);
  return left;
}

test('(stage, its message waiting) a take-back’s stage this build kept for a message that waits after the turn shows in the peer’s box as an ordinary draft beside the message still listed; back here the stage is carried forward, or the peer’s draft stands beside the message, and which is said', async () => {
  test.setTimeout(480_000);
  const { here, peer } = builds();
  test.skip(knowsStages(peer), knowsStagesWhy(peer));
  await withScratch('xb-stage-waiting', async (s) => {
    const said: string[] = [`${here.label} (wire ${wireOf(here)}) keeps a take-back's stage for a waiting message and its window is lost; ${peer.label} (wire ${wireOf(peer)}) opens the session; ${here.label} opens it again`];
    s.useStub({ rowMs: STAGE_ROW_MS });
    // this build: the turn open, a message waiting for after it, its stage kept; the app quits, the session kept
    const run = await s.launch({ MAWS_E2E_QUIT_ANSWER: 'keep' });
    await s.ready(run.page);
    const id = await s.record(run.page);
    const engine = await openStageTurn(run.page, s, id);
    const { queueId, mark } = await stageWaiting(run.page, id, STAGE_WAITING);
    expect(await hasRequest(run.page, id), 'the turn runs, its request ahead').toBe(false);
    expect(run.maws.consoleErrors()).toEqual([]);
    await s.quit(run);
    expect(isAlive(engine), 'the session’s engine outlives the app, mid-turn').toBe(true);
    said.push(`  ${here.label}: entry ${queueId} waits after the turn; the stage kept (since ${mark.since})`);

    // the peer: the stage in its box as an ordinary draft, the message still listed
    const old = await launchServed(s, id, peer.root);
    test.skip(await boxHeld(peer, old.page, id), STAGE_PREMISE);
    expect(await queuedIn(old.page, id, queueId), 'the peer’s queue still lists the message').toBe(true);
    const left = await peerShowsDraft(s, old, id, STAGE_WAITING);
    said.push(`  ${peer.label}: the box showed the message as a draft, the queue listed it; it left ${left === null ? 'no draft' : stageOf(left) !== null ? 'the stage as it was' : 'an ordinary draft'}`);

    // this build again: the state the peer left, carried forward or standing
    const back = await launchServed(s, id);
    const found = await storedDraft(back.page, id);
    expect(found, 'this build finds what the peer left').toEqual(left);
    const outcome = stageOf(found) !== null ? 'the stage carried forward' : holdsText(found, STAGE_WAITING) ? 'the peer’s draft beside the message still listed' : null;
    expect(outcome, `a third state: what is kept is ${JSON.stringify(found)}`).not.toBeNull();
    test.skip(await boxHeld(here, back.page, id), STAGE_PREMISE);
    await showSession(back.page, id, `session:${await addressed(back.page, id)}`);
    if (stageOf(found) !== null) {
      await expect.poll(() => queuedIn(back.page, id, queueId), { timeout: 30_000, message: 'carried forward: the message withdrawn' }).toBe(false);
      await expect(composerBox(back.page), 'and in the box').toContainText(STAGE_WAITING, { timeout: 20_000 });
      await expect
        .poll(async () => {
          const kept = await storedDraft(back.page, id);
          return [stageOf(kept), holdsText(kept, STAGE_WAITING)];
        }, { timeout: 30_000, message: 'the stage settled as the box’s ordinary draft' })
        .toEqual([null, true]);
    } else {
      await expect(composerBox(back.page), 'the peer’s draft in the box').toContainText(STAGE_WAITING, { timeout: 20_000 });
      expect(await queuedIn(back.page, id, queueId), 'beside the message, still listed').toBe(true);
      expect(stageOf(await storedDraft(back.page, id)), 'no stage to carry').toBeNull();
    }
    expect(back.maws.consoleErrors()).toEqual([]);
    await s.quit(back);
    said.push(`  ${here.label} again: ${outcome}`);
    record(said);
  });
});

test('(stage, its message taken) a take-back’s stage this build kept for a message the queue then released shows in the peer’s box as a draft while its transcript holds the message; back here the record says the agent has it and the stage is cleared, or the peer’s draft stands, and which is said', async () => {
  test.setTimeout(480_000);
  const { here, peer } = builds();
  test.skip(knowsStages(peer), knowsStagesWhy(peer));
  await withScratch('xb-stage-taken', async (s) => {
    const said: string[] = [`${here.label} (wire ${wireOf(here)}) keeps a take-back's stage and the queue then releases the message; ${peer.label} (wire ${wireOf(peer)}) opens the session; ${here.label} opens it again`];
    s.useStub({ rowMs: Number(ROW_MS) });
    // this build: the stage kept for a waiting message; then the request answered, the turn's end, the release
    const run = await s.launch({ MAWS_E2E_QUIT_ANSWER: 'keep' });
    await s.ready(run.page);
    const id = await s.record(run.page);
    const engine = await openStageTurn(run.page, s, id);
    const { queueId, mark } = await stageWaiting(run.page, id, STAGE_TAKEN);
    const requested = await untilRequested(run.page, id);
    value(await invoke(run.page, 'session.answer', { appSessionId: id, requestId: requested.requestId, answer: { kind: 'permission', decision: 'allow', scope: 'once' } }));
    await expect
      .poll(() => s.journal(id).some((r) => r.direction === 'out' && r.frame.type === 'user' && JSON.stringify(r.frame).includes(STAGE_TAKEN)), { timeout: 60_000, message: 'the turn ended and the queue released the message to the engine' })
      .toBe(true);
    expect(await queuedIn(run.page, id, queueId), 'the queue no longer lists it').toBe(false);
    // the message's own turn plays the fixture's second round trip: its request answered as the recording answered it
    // (deny, `permission-roundtrip.jsonl` seq 144; the replay compares the answer's behaviour), so the session idles at
    // the next prompt and no request's card holds the box of a build that docks one (`docksRequests`: both peers; this
    // build, from UX wave U1b, never covers it)
    type Requested = Extract<SessionEvent, { kind: 'permission.requested' }>;
    let next: Requested | undefined;
    await expect
      .poll(async () => (next = (await eventsOf(run.page, id)).find((e): e is Requested => e.kind === 'permission.requested' && e.requestId !== requested.requestId)), { timeout: 60_000, message: 'the message’s own turn reaches its request' })
      .toBeDefined();
    value(await invoke(run.page, 'session.answer', { appSessionId: id, requestId: next!.requestId, answer: { kind: 'permission', decision: 'deny' } }));
    await expect.poll(async () => (await statusOf(run.page, id)).turn === null, { timeout: 60_000, message: 'the message’s own turn ended' }).toBe(true);
    expect(stageOf(await storedDraft(run.page, id)), 'the stage still kept: nothing settled it').toEqual(mark);
    expect(run.maws.consoleErrors()).toEqual([]);
    await s.quit(run);
    expect(isAlive(engine), 'the session’s engine outlives the app').toBe(true);
    said.push(`  ${here.label}: entry ${queueId} released to the engine after its stage was kept (since ${mark.since})`);

    // the peer: the message in its transcript, and as a draft in its box
    const old = await launchServed(s, id, peer.root);
    await showSession(old.page, id, `session:${await addressed(old.page, id)}`);
    await expect(transcriptHolds(old.page, STAGE_TAKEN), 'the peer’s transcript holds the message').toBeVisible({ timeout: 20_000 });
    const left = await peerShowsDraft(s, old, id, STAGE_TAKEN);
    said.push(`  ${peer.label}: the transcript and the box both showed the message; it left ${left === null ? 'no draft' : stageOf(left) !== null ? 'the stage as it was' : 'an ordinary draft'}`);

    // this build again: the record read, or the peer's draft standing
    const back = await launchServed(s, id);
    const found = await storedDraft(back.page, id);
    expect(found, 'this build finds what the peer left').toEqual(left);
    const outcome = stageOf(found) !== null ? 'the record said the agent has it; the stage cleared' : holdsText(found, STAGE_TAKEN) ? 'the peer’s draft stands, a message the agent already has' : null;
    expect(outcome, `a third state: what is kept is ${JSON.stringify(found)}`).not.toBeNull();
    await showSession(back.page, id, `session:${await addressed(back.page, id)}`);
    if (stageOf(found) !== null) {
      await expect(back.page.locator('[data-region="main"]').getByRole('status', { name: 'Stack notice' }), 'the stack’s line').toHaveText(READ_ALREADY, { timeout: 30_000 });
      await expect.poll(() => storedDraft(back.page, id), { timeout: 30_000, message: 'the stage cleared' }).toBeNull();
      await expect(composerBox(back.page), 'nothing loaded into the box').not.toContainText(STAGE_TAKEN);
    } else {
      await expect(composerBox(back.page), 'the peer’s draft in the box').toContainText(STAGE_TAKEN, { timeout: 20_000 });
      expect(stageOf(await storedDraft(back.page, id)), 'no stage to carry').toBeNull();
    }
    await expect(transcriptHolds(back.page, STAGE_TAKEN), 'the transcript holds the message').toBeVisible({ timeout: 20_000 });
    expect(back.maws.consoleErrors()).toEqual([]);
    await s.quit(back);
    said.push(`  ${here.label} again: ${outcome}`);
    record(said);
  });
});

// ---- Board ticket 711: an async ask's answer envelope, read across the two builds -----------------------------------
// The answer to an asynchronous `mcp__maws__ask` reaches the engine as a user-role message, its envelope
// (src/shared/maws/ask.ts, askSteerText), which the session's journal and the engine's transcript keep and every build
// that opens the session reads (parseAskSteer: the transcript's capsule and bubbles, the queue's row, the arrivals
// reader). From this landing it holds no text the model wrote: each question by its number (in the block, `q<n>`), a
// picked option by its place (`option <k>`), the other answers as JSON strings, the block's `question` empty and each
// answer's question named by its place, which this build's reader joins back to the question's own id. The builds
// before it write the question's words and the label on its line and in its block. Both scenes play the recorded async
// ask (pass3/p1-maws-ask-async) on the stub engine under a session host, answer it through `maws.ask.answer` as the
// Question sheet does, and quit with the session kept; the other build opens the session.
//   (envelope, to the peer)   this build's host writes the new form for the recorded ask with its question's id chosen
//                             by the model (askFixture); the peer draws the capsule on the question's row, whole, with
//                             no console error and no "[MAWS ask" text in the session's transcript. Its row reads the
//                             label ("Yes") where it holds the host's `maws.ask.answered` event, which wins over the
//                             steer; on the steer alone, `option 1`, or "Not answered" where its reader joins the
//                             block's place `q1` to no question (the stated residue of the ids by place, measured
//                             here). The scene records which it met and fails on any other.
//   (envelope, from the peer) the peer's host writes its form; this build draws the label ("Yes") the same. Run only
//                             with a peer that writes the earlier form (its ask.ts keeps the question's words in the
//                             block); skipped otherwise, saying so.
// This build's window draws "Yes" either way: from the event, or from the steer read back with the call
// (askAnswersFromSteer). The envelope is read all the same, since only a reader that parsed it draws it as no bubble.
// The steer as the answers' only source (a session read from the engine's transcript alone) is held by the unit tests
// (src/renderer/src/transcript/model/maws.test.ts and disk.test.ts). Its row is in UC-14's coverage table (U13a's
// block).
const ASK_ASYNC_FIXTURE = 'spikes/protocol-probe/fixtures/pass3/p1-maws-ask-async.jsonl';
const ENVELOPE_ANSWERS = [{ id: 'q1', question: 'Proceed?', status: 'answered' as const, value: ['Yes'] }]; // as the sheet sends them
// (envelope, to the peer): the recorded ask with its question named by the model (askFixture rewrites the call's
// arguments in each frame that carries them), so the block's place `q1` is not the question's id
const CHOSEN_ID = 'proceed-or-stop';
const CHOSEN_ASK = { blocking: false, questions: [{ id: CHOSEN_ID, question: 'Proceed?', modality: 'choice', options: [{ label: 'Yes' }, { label: 'No' }] }] };
const CHOSEN_ANSWERS = [{ ...ENVELOPE_ANSWERS[0]!, id: CHOSEN_ID }];
const NOT_ANSWERED = 'Not answered'; // transcript/model/copy.ts ASK.notAnswered, in this build and in build F
// a peer whose writer is this landing's or later: its ask.ts reads the new form back (askAnswersFromSteer, which no
// build before this landing has: 0 at f1852de3a and at 2c7044231)
const writesNewEnvelope = (build: Build) => readFileSync(join(build.root ?? REPO_ROOT, 'src/shared/maws/ask.ts'), 'utf8').includes('export function askAnswersFromSteer');
const writesNewEnvelopeWhy = (peer: Build) => `the peer (wire ${wireOf(peer)}) writes the envelope this build writes (its src/shared/maws/ask.ts has askAnswersFromSteer): no earlier form to read; the run of record is the merge-base peer's or build F's, --peer-exact f1852de3a`;

// The envelope the session's host wrote for the ask: the `user` frame it sent opening with the ask's tag
function envelopeIn(s: Scratch, id: AppSessionId, askId: string): string | null {
  for (const row of s.journal(id)) {
    const content = row.direction === 'out' && row.frame.type === 'user' ? (row.frame.message as { content?: unknown } | undefined)?.content : undefined;
    if (typeof content === 'string' && content.startsWith(`[MAWS ask ${askId}] `)) return content;
  }
  return null;
}

// The recorded async ask played and answered on `page`'s build: the prompt, the ask's call allowed, the ask answered as
// the Question sheet answers it, the envelope that build's host wrote, and both main turns ended (the reply the
// second's)
async function answerAsyncAsk(page: Page, s: Scratch, id: AppSessionId, answers: readonly { id: string }[] = ENVELOPE_ANSWERS): Promise<{ askId: string; envelope: string }> {
  value(await invoke(page, 'session.send', { appSessionId: id, content: firstPrompt(ASK_ASYNC_FIXTURE) }));
  const requested = await untilRequested(page, id);
  value(await invoke(page, 'session.answer', { appSessionId: id, requestId: requested.requestId, answer: { kind: 'permission', decision: 'allow', scope: 'once' } }));
  type Opened = Extract<SessionEvent, { kind: 'maws.ask.opened' }>;
  let opened: Opened | undefined;
  await expect.poll(async () => (opened = (await eventsOf(page, id)).find((e): e is Opened => e.kind === 'maws.ask.opened')), { timeout: 60_000, message: 'the ask opened' }).toBeDefined();
  expect(opened!.blocking, 'the recorded ask does not wait').toBe(false);
  value(await invoke(page, 'maws.ask.answer', { appSessionId: id, askId: opened!.askId, answers: answers as typeof ENVELOPE_ANSWERS }));
  let envelope: string | null = null;
  await expect.poll(() => (envelope = envelopeIn(s, id, opened!.askId)), { timeout: 60_000, message: 'the host wrote the answer’s envelope' }).not.toBeNull();
  type Ended = Extract<SessionEvent, { kind: 'turn.ended' }>;
  await expect
    .poll(async () => (await statusOf(page, id)).turn === null && (await eventsOf(page, id)).filter((e): e is Ended => e.kind === 'turn.ended' && e.parentToolUseId === null && !e.isEchoReceipt).length >= 2, { timeout: 90_000, message: 'both main turns ended, the reply the second’s' })
    .toBe(true);
  return { askId: opened!.askId, envelope: envelope! };
}

// The session as `run`'s window draws it: its tab shown, the ask's capsule answered on its one question's row,
// "Proceed?" → one of `answers` (the label, the pick by its place, or "Not answered" where an older window joins no
// answer to a question whose id the model chose), and no "[MAWS ask" text in its transcript (an envelope no reader
// parsed would be a bubble of it), with no console error. Returns what the row read.
async function drawsAnswered(run: Run, id: AppSessionId, askId: string, answers: readonly string[] = ['Yes']): Promise<string> {
  await showSession(run.page, id, `session:${await addressed(run.page, id)}`);
  const main = run.page.locator('[data-region="main"]');
  const capsule = main.locator(`section.transcript-ask[data-ask-id="${askId}"]`);
  await expect(capsule, 'the ask’s capsule reads answered').toHaveAttribute('data-ask-state', 'answered', { timeout: 30_000 });
  const line = capsule.locator('[data-ask-answer]');
  await expect(line, 'one row, the question’s').toHaveCount(1);
  await expect(line.locator('.transcript-question-label'), 'the question’s words, from the call').toHaveText('Proceed?');
  const answer = line.locator('.transcript-question-answer');
  await expect.poll(async () => answers.includes((await answer.textContent()) ?? ''), { message: `the answer on its question’s row, whole: one of ${answers.join(', ')}` }).toBe(true);
  await expect(main.locator('[data-transcript-scroller]').getByText('[MAWS ask', { exact: false }), 'the envelope is drawn as no text').toHaveCount(0);
  expect(run.maws.consoleErrors()).toEqual([]);
  return (await answer.textContent()) ?? '';
}

test('(envelope, to the peer) this build’s host delivers an async ask’s answer by the question’s number alone; the peer draws it on the question’s row, whole, and never the envelope as raw text', async () => {
  test.setTimeout(480_000);
  const { here, peer } = builds();
  await withScratch('xb-envelope-to', async (s) => {
    const said: string[] = [`${here.label} (wire ${wireOf(here)}) answers an async ask; ${peer.label} (wire ${wireOf(peer)}) opens the session`];
    s.useStub();
    const run = await s.launch({ MAWS_E2E_QUIT_ANSWER: 'keep' });
    await s.ready(run.page);
    const id = await s.record(run.page);
    await s.launchSession(run.page, id, askFixture(s.root, ASK_ASYNC_FIXTURE, CHOSEN_ASK), { cwd: s.repo });
    const { askId, envelope } = await answerAsyncAsk(run.page, s, id, CHOSEN_ANSWERS);
    expect(envelope.split('\n').slice(0, 3), 'this build’s host wrote the new form').toEqual([`[MAWS ask ${askId}] The user answered the questions you asked:`, '1. option 1', '```json']);
    for (const words of ['Proceed?', 'Yes', CHOSEN_ID]) expect(envelope, 'with no words of the model’s').not.toContain(words);
    expect(envelope, 'the block names the question by its place').toContain('"id": "q1"');
    await drawsAnswered(run, id, askId);
    await s.quit(run);
    said.push(`  ${here.label}: the envelope's line ${JSON.stringify(envelope.split('\n')[1])}; drawn here answered`);

    const old = await launchServed(s, id, peer.root);
    const read = await drawsAnswered(old, id, askId, ['Yes', 'option 1', NOT_ANSWERED]);
    await s.quit(old);
    const how = read === 'Yes' ? 'the label, from the host’s event' : read === 'option 1' ? 'the pick by its place, from the steer' : 'no answer joined: the block’s q1 is not the id the model chose (the stated residue)';
    said.push(`  ${peer.label}: the capsule answered, "Proceed?" → ${JSON.stringify(read)} on its row (${how}), no envelope drawn, no console error`);
    record(said);
  });
});

test('(envelope, from the peer) the peer’s host delivers an async ask’s answer in the form the earlier builds write; this build draws it on the question’s row, whole, and never the envelope as raw text', async () => {
  test.setTimeout(480_000);
  const { here, peer } = builds();
  test.skip(writesNewEnvelope(peer), writesNewEnvelopeWhy(peer));
  await withScratch('xb-envelope-from', async (s) => {
    const said: string[] = [`${peer.label} (wire ${wireOf(peer)}) answers an async ask; ${here.label} (wire ${wireOf(here)}) opens the session`];
    s.useStub();
    const old = await s.launch({ MAWS_E2E_QUIT_ANSWER: 'keep' }, peer.root);
    await s.ready(old.page);
    const id = await s.record(old.page);
    const input = fitTo(commandOf(peer, 'session.launch')!.input, { spec: stubSpec(s.stub!, id, ASK_ASYNC_FIXTURE, { cwd: s.repo }) });
    expect(value(await invoke(old.page, 'session.launch', input as CommandInput<'session.launch'>))).toMatchObject({ status: 'launching' });
    await expect.poll(async () => value(await invoke(old.page, 'session.status', { appSessionId: id })).process, { timeout: 30_000 }).toBe('ready');
    const { askId, envelope } = await answerAsyncAsk(old.page, s, id);
    expect(envelope.split('\n')[1], 'the peer’s host wrote the earlier form, the question’s words and the label on its line').toBe('1. Proceed? — Yes');
    await drawsAnswered(old, id, askId);
    await s.quit(old);
    said.push(`  ${peer.label}: the envelope's line ${JSON.stringify(envelope.split('\n')[1])}; drawn there answered`);

    const back = await launchServed(s, id);
    await drawsAnswered(back, id, askId);
    await s.quit(back);
    said.push(`  ${here.label}: the capsule answered, "Proceed?" → "Yes" on its row, no envelope drawn`);
    record(said);
  });
});

// ---- UX wave U10b-1: a document's page, read across the two builds -------------------------------------------------------

// UX wave U10b-1 (docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md, §G and M3; the wave's root, UC-14): a
// document's page setting is an attribute `page` on its settings node, beside `dsOverrides`, which build F and build 2c
// read and keep without knowing it (every reader there asks for `dsOverrides` alone, and an accepted suggestion pairs
// every root's attributes). Its row is in UC-14's coverage table above (U13a's block).
//   (document page, both ways) this build's agent makes a document with a suggestion pending and sets its page to A4 at
//                        compact density. The peer opens the profile: its store is `ok`, its agent's read has no page,
//                        its PDF of the document prints on its own size (Letter, the system's), the person accepts the
//                        suggestion in its editor, a version is saved there, and its agent makes a document of its own.
//                        This build opens the profile again: the document reads the accepted text and its page, A4 and
//                        compact, live and in the peer's version, and prints on A4; the peer's document reads the
//                        system's page and prints on Letter. Skipped only for a peer whose settings node already holds
//                        the page (its src/artifacts/document/meta.ts reads `docPage`), never for an equal wire.
const knowsDocumentPage = (build: Build) => readFileSync(join(build.root ?? REPO_ROOT, 'src/artifacts/document/meta.ts'), 'utf8').includes('docPage');
// A PDF's first page's size in points, rounded (Chromium writes its page objects uncompressed).
const pdfPageSize = (path: string): { width: number; height: number } => {
  const box = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(readFileSync(path).toString('latin1'));
  return { width: Math.round(Number(box?.[1])), height: Math.round(Number(box?.[2])) };
};
const LETTER = { width: 612, height: 792 };
const A4 = { width: 595, height: 842 };
const PAGE_DOC = 'Cross-build page memo';
const PEER_DOC = 'Cross-build peer memo';
const PROPOSED = 'Proposed by the agent before the page was set.';
type PageRead = { artifactId: string; markdown: string; page?: { size: string; density: string }; version?: { id: number } };

test('(document page, both ways) this build sets a document’s page and leaves a suggestion; the peer, which knows no page, reads it, prints on its own size, accepts the suggestion and saves a version; this build reads the page back in force, live and in that version', async () => {
  test.setTimeout(300_000);
  const { here, peer } = builds();
  test.skip(knowsDocumentPage(peer), `the peer (wire ${wireOf(peer)}) reads a document's page (its meta.ts names docPage): a build from U10b-1 on, not one that has never heard of the setting`);
  await withScratch('xb-document-page', async (s) => {
    const said: string[] = [`${here.label} (wire ${wireOf(here)}) sets a document's page; ${peer.label} (wire ${wireOf(peer)}) opens the profile; ${here.label} opens it again`];
    const env = { MAWS_DASHBOARD_E2E: '1' }; // the host's agent seam (e2e/support/dashboards.ts), at both builds
    const agent = new AgentSeam(join(s.userData, 'dashboard-e2e'));
    const AGENT = 'xb-page-agent';
    const read = (artifact: string, more: Record<string, unknown> = {}) => agent.ok<PageRead>(AGENT, 'artifact_read', { artifact, ...more });
    const pdfOf = async (page: Page, artifactId: string) => pdfPageSize(value(await invoke(page, 'artifacts.export', { artifactId, format: 'pdf' })).path);
    const storeOk = async (page: Page, build: Build) => expect(value(await invoke(page, 'artifacts.status', undefined)), `${build.label}'s store opens the profile writable`).toMatchObject({ status: 'ok' });

    // this build: the agent's document, a suggestion pending on it, then its page
    const ours = await s.launch(env);
    await s.ready(ours.page, (st) => st.daemon !== null, 60_000);
    const created = await agent.ok<{ artifactId: string }>(AGENT, 'artifact_create', { kind: 'document', title: PAGE_DOC, content: '# Page memo\n\nThe first paragraph of the memo.\n' });
    const id = created.artifactId;
    const first = /\^([A-Za-z0-9_-]+)\s*$/m.exec((await read(id)).markdown)![1]!;
    await agent.ok(AGENT, 'artifact_edit', { artifact: id, baseRevision: 'last', mode: 'suggest', ops: [{ op: 'insert', after: first, markdown: PROPOSED }] });
    const set = await agent.ok<{ results: unknown[] }>(AGENT, 'artifact_edit', { artifact: id, baseRevision: 'last', ops: [{ op: 'set_page', size: 'a4', density: 'compact' }] });
    expect(set.results).toEqual([{ op: 'set_page', size: 'a4', density: 'compact' }]);
    expect((await read(id)).page, 'this build reads the page it wrote').toEqual({ size: 'a4', density: 'compact' });
    expect(await pdfOf(ours.page, id), 'and prints on it').toEqual(A4);
    expect(ours.maws.consoleErrors()).toEqual([]);
    await s.quit(ours);
    await endProfileProcesses(s.userData); // the peer's app starts its own mawsd and engine host
    said.push(`  ${here.label}: ${id} set to A4, compact, a suggestion pending`);

    // the peer: its store writable, the page unknown to its read and its export, the suggestion accepted, a version saved
    const theirs = await s.launch(env, peer.root);
    await s.ready(theirs.page, () => true, 60_000);
    await storeOk(theirs.page, peer);
    const peerRead = await read(id);
    expect(peerRead.page, `${peer.label}'s agent reads no page`).toBeUndefined();
    expect(peerRead.markdown).toContain('The first paragraph of the memo.');
    expect(await pdfOf(theirs.page, id), `${peer.label} prints on its own size, the system's Letter`).toEqual(LETTER);
    await theirs.page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click({ timeout: 15_000 });
    await theirs.page.locator('[data-library]').getByRole('article', { name: PAGE_DOC, exact: true }).click({ timeout: 20_000 });
    const tab = theirs.page.locator(`[data-region="main"] [data-artifact-tab="${id}"]`);
    await expect(tab.getByLabel('Suggested document'), `${peer.label} shows the suggestion`).toContainText(PROPOSED, { timeout: 20_000 });
    await tab.getByRole('button', { name: 'Accept suggestion 1', exact: true }).click();
    await expect.poll(async () => (await read(id)).markdown, { timeout: 20_000, message: `the suggestion accepted in ${peer.label}'s editor` }).toContain(PROPOSED);
    const { versionId } = value(await invoke(theirs.page, 'artifacts.saveVersion', { artifactId: id, label: 'Accepted on the peer' }));
    const own = await agent.ok<{ artifactId: string }>(AGENT, 'artifact_create', { kind: 'document', title: PEER_DOC, content: '# Peer memo\n\nWritten by the older build.\n' });
    await storeOk(theirs.page, peer);
    expect(theirs.maws.consoleErrors()).toEqual([]);
    await s.quit(theirs);
    await endProfileProcesses(s.userData);
    said.push(`  ${peer.label}: store ok, no page read, a Letter PDF, the suggestion accepted, version ${versionId}, its own ${own.artifactId}`);

    // this build again: the page in force, live and in the peer's version, and the peer's document on the system's page
    const again = await s.launch(env);
    await s.ready(again.page, (st) => st.daemon !== null, 60_000);
    await storeOk(again.page, here);
    const live = await read(id);
    expect([live.page, live.markdown.includes(PROPOSED)], 'the page kept through the peer’s accept, with the accepted text').toEqual([{ size: 'a4', density: 'compact' }, true]);
    const version = await read(id, { version: versionId });
    expect([version.version?.id, version.page], 'the peer’s version pins the page as any content').toEqual([versionId, { size: 'a4', density: 'compact' }]);
    expect(await pdfOf(again.page, id), 'the document prints on its page again').toEqual(A4);
    expect((await read(own.artifactId)).page, 'the peer’s document: the system’s page at standard density').toEqual({ size: 'system', density: 'standard' });
    expect(await pdfOf(again.page, own.artifactId)).toEqual(LETTER);
    expect(again.maws.consoleErrors()).toEqual([]);
    await s.quit(again);
    said.push(`  ${here.label} again: A4 and compact live and in version ${versionId}, an A4 PDF; ${peer.label}'s document on Letter`);
    record(said);
  });
});

// ---- UX wave U6b-1: the files beside the chat, build F reads (UC-14) ---------------------------------------------------
// U6b-1 (docs/doperpowers/plans/2026-11-14-ux-wave-U6b-1-file-beside-chat.md, Interfaces §A, R1 and R9) opens a file as a
// tab of the Files tool in the session's side column: `panel.<session>` holds several Files refs, of F's own shape, the
// tree-only one before those that hold a file, and `panelTools.params[<tab>]` holds `{ file, line, preview? }`, a key F's
// Files tool does not read (it reads `path`). F shows one surface per tool, the first Files ref, as its tree; its "Keep
// open for every session" pins the first Files ref of the session, which can hold a file. One scene, both ways, runs
// only with a peer from before this landing (no src/renderer/src/tools/code/files/tabs.ts); a skipped scene is not
// evidence, and the run of record is the one whose peer is F (`--peer-exact f1852de3a`), on M1's head before M2 starts.
// M3 adds Files' tree at the right of every Files tab, its state the session's, stored under a key of its own,
// `files.tree`, which F's renderer never names and its main keeps through its own writes.
//   (files beside the chat, both ways)  this build opens three files beside the first session's chat from Files' tree
//                                       (the first two kept by a double-click on their tab, the third the preview),
//                                       opens a folder in the tree at the third's right and widens that tree, and opens
//                                       one file beside the second session's chat, the only Files tab there; the peer
//                                       draws its Files surface with its tree, refuses no layout value, pins Files from
//                                       its icon's menu under the second session, and then opens the first file from
//                                       its tree as a main tab, `files.tree` kept whole in what it wrote; this build
//                                       shows the two files left beside the first chat, the third still the preview,
//                                       the first as a main tab only, in that session's space and in front as the peer
//                                       left it, the tree at the file's right with the width and the open folder as
//                                       stored; the tab the peer pinned is still the second session's own, with its file,
//                                       and under no other session (session tabs, Binding 7: the older build's keys add
//                                       the tabs opened there, and change none of this build's own); `files.tree` read
//                                       back whole.
const opensFilesBeside = (build: Build) => existsSync(join(build.root ?? REPO_ROOT, 'src/renderer/src/tools/code/files/tabs.ts'));
const opensFilesBesideWhy = (peer: Build) => `the peer (wire ${wireOf(peer)}) has src/renderer/src/tools/code/files/tabs.ts: it opens files beside the chat as this build does; UC-14's round trip is with build F, --peer-exact f1852de3a`;
const FILE_TEXT = (name: string) => `An invented file, ${name}, for the cross-build scene.\n`;
const TREE_WIDTH_DEFAULT = 220; // this build's width of Files' tree at a file's right, while none is stored (tools/code/files/tree-state.ts)
type StoredTree = { version: number; sessions: Record<string, { width: number | null; folded: boolean; expanded: string[] }> };
// Files' tree beside the file in view, and its divider (this build's words, tools/code/copy.ts)
const treeBeside = (page: Page) => sideColumn(page).locator('[data-files-tree][data-place="beside"]');
const treeDivider = (page: Page) => sideColumn(page).getByRole('separator', { name: 'Resize files', exact: true });
// layout.json as main last wrote it, whole
function layoutJson(s: Scratch): Record<string, unknown> {
  const path = join(s.userData, 'layout.json');
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>) : {};
}
// The files the session's side tabs hold, by name (the tree's root may be the scratch folder's real path), in strip order,
// as layout.json holds them
function filesBeside(s: Scratch, address: string): { id: string; file: string | null; preview: boolean }[] {
  const side = sideOf(s, address);
  const own = ((layoutJson(s)[`panel.${address}`] as { tabs?: PanelRef[] } | undefined)?.tabs ?? []).filter((tab) => tab.toolId === 'files');
  return own.map((tab) => {
    const params = side.params[tab.id] as { file?: unknown; preview?: unknown } | undefined;
    return { id: tab.id, file: typeof params?.file === 'string' ? basename(params.file) : null, preview: params?.preview === true };
  });
}
// Files' tree in this build's side column, a row of it clicked as a person clicks it
// UX wave U6b-3a (Decision Log 14, ruling 1): a Files tree row by its name, which ends with the row's state in this build
// when the row carries a mark (a letter's word, "Contains changes", "Ignored by git"), and by its `data-kind`, which the
// tree rows of every build carry and a row of this build's Changed group (a `treeitem` whose name also begins with the
// file's) does not
const ROW_STATES = ['Modified', 'Added', 'Untracked', 'Deleted', 'Renamed', 'Conflict', 'Contains changes', 'Ignored by git'];
const namedRow = (scope: Locator, name: string) =>
  scope.getByRole('treeitem', { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?: (?:${ROW_STATES.join('|')}))*$`) }).and(scope.locator('[data-kind]'));
const treeRow = (page: Page, name: string) => namedRow(sideColumn(page), name);
async function addFilesTab(page: Page): Promise<void> {
  await sideGroup(page, 'upper').getByRole('button', { name: 'Add a tool', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Files', exact: true }).click();
  await expect(sideColumn(page).locator('[data-files-tab][data-file=""]'), 'the tree-only tab in view').toBeVisible({ timeout: 20_000 });
}
async function openBeside(page: Page, name: string, keep: boolean): Promise<void> {
  await treeRow(page, name).click({ timeout: 20_000 });
  await expect(sideColumn(page).locator('[data-files-tab]'), `${name} beside the chat`).toHaveAttribute('data-file', new RegExp(`/${name.replace('.', '\\.')}$`), { timeout: 20_000 });
  if (!keep) return;
  await sideTab(sideColumn(page), name).dblclick();
  await expect(sideColumn(page).locator('[data-side-strip] [data-tab-id][data-preview="true"]'), `${name} kept`).toHaveCount(0);
}

test('(files beside the chat, both ways) three files beside one chat and one beside another, as this build stores them, are drawn by the peer as its Files tree; the one it opens as a main tab is a main tab alone here, in its session, and the other, which it pinned, is still beside its own session\u2019s chat', async () => {
  const { here, peer } = builds();
  test.skip(opensFilesBeside(peer), opensFilesBesideWhy(peer));
  test.setTimeout(300_000);
  await withScratch('xb-files-beside', async (s) => {
    const said: string[] = [`${here.label} (wire ${wireOf(here)}) opens files beside the chat; ${peer.label} (wire ${wireOf(peer)}) reads them, opens one in its main area and pins Files`];
    for (const name of ['first.txt', 'second.txt', 'third.txt', 'other.txt']) writeFileSync(join(s.repo, name), FILE_TEXT(name));
    const folder = 'folder'; // M3: a folder opened in the tree, as the tree's state stores it
    mkdirSync(join(s.repo, folder));
    writeFileSync(join(s.repo, folder, 'inside.txt'), FILE_TEXT('inside.txt'));
    const second = randomUUID();
    appendTurn(transcriptIn(s, s.repo, second), second, s.repo, 'main', 'A second invented session for the cross-build scene');
    const [first, other, third, alone] = ['first.txt', 'second.txt', 'third.txt', 'other.txt'];

    // this build: three files beside the first session's chat, the first two kept, the third the preview; one beside the
    // second session's, the only Files tab there
    const run = await s.launch();
    await s.ready(run.page);
    const id = await s.record(run.page);
    const id2 = await recordFor(run.page, second);
    const [address, address2] = [await addressed(run.page, id), await addressed(run.page, id2)];
    await showSession(run.page, id, `session:${address}`);
    await openSurface(run.page, 'Files');
    await openBeside(run.page, 'first.txt', true);
    await addFilesTab(run.page);
    await openBeside(run.page, 'second.txt', true);
    await addFilesTab(run.page);
    await openBeside(run.page, 'third.txt', false);
    await expect
      .poll(() => filesBeside(s, address).map((tab) => [tab.file, tab.preview]), { timeout: 20_000, message: `${here.label} wrote three Files tabs beside the first chat` })
      .toEqual([[third, true], [other, false], [first, false]]);
    // M3: the tree at the third file's right; a folder opened in it, and the tree widened from its divider
    await expect(treeBeside(run.page), 'the tree at the file\u2019s right (a column wide enough for both)').toBeVisible({ timeout: 20_000 });
    await treeRow(run.page, folder).click();
    await expect(treeRow(run.page, folder), 'the folder open').toHaveAttribute('aria-expanded', 'true');
    await treeDivider(run.page).focus();
    await treeDivider(run.page).press('Shift+ArrowLeft');
    const width = TREE_WIDTH_DEFAULT + 32; // the divider's large step (app/Resizer.tsx)
    await expect(treeDivider(run.page), 'the tree widened').toHaveAttribute('aria-valuenow', String(width));
    const treeAt = () => (layoutJson(s)['files.tree'] as StoredTree | undefined)?.sessions[address] ?? null;
    await expect
      .poll(() => { const tree = treeAt(); return tree && [tree.width, tree.folded, tree.expanded.some((path) => basename(path) === folder)]; }, { timeout: 20_000, message: `${here.label} stored the first session's tree` })
      .toEqual([width, false, true]);
    await showSession(run.page, id2, `session:${address2}`);
    await openSurface(run.page, 'Files');
    await openBeside(run.page, 'other.txt', false);
    await expect.poll(() => filesBeside(s, address2).map((tab) => tab.file), { timeout: 20_000, message: `${here.label} wrote the second session's one Files tab` }).toEqual([alone]);
    expect(mainFileIds(await stripIds(run.page)), 'the main strip holds no file').toEqual([]);
    expect(run.maws.consoleErrors()).toEqual([]);
    await s.quit(run);
    await endProfileProcesses(s.userData);
    const storedTree = layoutJson(s)['files.tree'];
    said.push(`  ${here.label}: beside the first chat ${filesBeside(s, address).map((tab) => `${tab.file}${tab.preview ? ' (preview)' : ''}`).join(', ')}; beside the second, ${alone}; the first's tree ${width} px wide, ${folder} open`);

    // the peer: Files kept for every session from its icon's menu under the second session, which pins that session's
    // first Files ref; then, under the first, its one Files surface (the pin, which follows the session shown: both work in
    // s.repo), the tree, and the first file from it as a main tab, which it writes. The open is F's last act: F, as this
    // build, opens a session from the sidebar in the place of what the pane shows when its tab is not open and that tab is
    // not pinned (`replaceActive`, f1852de3a's stores/layout-model.ts, "I2"), so the file's clean main tab, opened before
    // the second session was shown, would give its place to that session's tab and F's last write would hold no file.
    const old = await s.launch({}, peer.root);
    await s.ready(old.page);
    await showSession(old.page, id2, `session:${address2}`);
    await openToolMenu(old.page, 'Files', 'Keep open for every session');
    await old.page.getByRole('menuitem', { name: 'Keep open for every session', exact: true }).click();
    await closeMenus(old.page);
    await expect.poll(() => sideOf(s, address2).pinned, { timeout: 20_000, message: `${peer.label} pins the second session's Files tab` }).toEqual(['files']);
    const pinned = sideOf(s, address2).pinnedIds[0];
    await showSession(old.page, id, `session:${address}`);
    await showTool(old.page, 'Files');
    await namedRow(toolBody(old.page, 'Files'), 'first.txt').click({ timeout: 20_000 }); // UX wave U6b-3a: a name with its state allowed
    await expect.poll(async () => mainFileIds(await stripIds(old.page)).some((tabId) => tabId.endsWith(`/${first}`)), { timeout: 20_000, message: `${peer.label} opens the first file as a main tab` }).toBe(true);
    await expect.poll(() => JSON.stringify(layoutJson(s)['main.tabs'] ?? null).includes(`/${first}`), { timeout: 20_000, message: `${peer.label} writes its main tab` }).toBe(true);
    expect(filesBeside(s, address).map((tab) => tab.file), `${peer.label} kept the first session's three tabs`).toEqual([third, other, first]);
    expect(layoutJson(s)['files.tree'], `${peer.label} kept files.tree whole through its write`).toEqual(storedTree);
    expect((await consoleSaid(old.page)).filter((line) => INVALID_LAYOUT.test(line)), `${peer.label} took every layout value as valid`).toEqual([]);
    expect(old.maws.consoleErrors()).toEqual([]);
    await s.quit(old);
    await endProfileProcesses(s.userData);
    said.push(`  ${peer.label}: its Files tree, ${first} as a main tab, Files pinned under the second session (${pinned}, which held ${alone})`);

    // this build: the first session shown, the file opened there in front; the two files left beside its chat, the third
    // still the preview, the first a main tab alone; the second session's file beside its own chat as it was, its tab the
    // session's own and no other's
    const back = await s.launch();
    await s.ready(back.page);
    await expect(mainTabById(back.page, `session:${address}`), 'the first session\u2019s space, which the peer had in front').toBeVisible({ timeout: 20_000 });
    await expect(activeMainTab(back.page), 'the file the peer opened, in front').toHaveAttribute('data-tab-id', new RegExp(`^file:.*/${first.replace('.', '\\.')}$`));
    expect(mainFileIds(await stripIds(back.page)), 'once').toHaveLength(1);
    await expect.poll(() => filesBeside(s, address).map((tab) => [tab.file, tab.preview]), { timeout: 20_000, message: 'and no longer beside the chat; the preview still the preview' }).toEqual([[third, true], [other, false]]);
    await expect.poll(() => titlesIn(back.page, 'upper'), { timeout: 20_000, message: 'the two files, and no tab of the other session' }).toEqual(['third.txt', 'second.txt']);
    await expect(sideColumn(back.page).locator('[data-side-strip] [data-tab-id][data-preview="true"]'), 'the third the preview').toHaveText(/^third\.txt/);
    await sideTab(sideColumn(back.page), 'second.txt').click();
    await expect(treeBeside(back.page), 'the tree at the file\u2019s right').toBeVisible({ timeout: 20_000 });
    await expect(treeDivider(back.page), 'the tree\u2019s width as stored').toHaveAttribute('aria-valuenow', String(width));
    await expect(treeRow(back.page, folder), 'the folder open as stored').toHaveAttribute('aria-expanded', 'true', { timeout: 20_000 });
    await showSession(back.page, id2, `session:${address2}`);
    await expect.poll(() => titlesIn(back.page, 'upper'), { timeout: 20_000, message: 'the second session\u2019s own tab, with its file' }).toEqual([alone]);
    await expect(sideColumn(back.page).locator('[data-files-tab]')).toHaveAttribute('data-file', new RegExp(`/${alone.replace('.', '\\.')}$`), { timeout: 20_000 });
    expect(mainFileIds(await stripIds(back.page)), 'and nothing of the first session').toEqual([]);
    await expect.poll(() => [sideOf(s, address2).pinnedIds, filesBeside(s, address2).map((tab) => [tab.id, tab.file])], { timeout: 20_000, message: 'one tab, the session\u2019s own' }).toEqual([[], [[pinned, alone]]]);
    expect(back.maws.consoleErrors()).toEqual([]);
    await s.quit(back);
    expect(layoutJson(s)['files.tree'], 'files.tree read back whole').toEqual(storedTree);
    said.push(`  ${here.label} again: ${filesBeside(s, address).map((tab) => `${tab.file}${tab.preview ? ' (preview)' : ''}`).join(', ')} beside the first chat, ${first} a main tab, the tree ${width} px wide with ${folder} open; ${alone} beside the second session's chat alone`);
    record(said);
  });
});
// The main strip's file tabs among its tab ids (`file:<machine>:<path>`)
const mainFileIds = (ids: string[]) => ids.filter((tabId) => tabId.startsWith('file:'));

// ---- session tabs: a space of tabs per session, kept beside what the older build is given (Binding 7 and 8; UC-14) -------
// docs/doperpowers/specs/2026-12-22-session-tabs-design.md. Each session has tabs of its own in two places, the main space
// and the right sidebar, stored whole under `space.<session>`; `spaces` holds the one shown, the ones shown before it and
// the tools shown in every session, and `spaces.projected` what this build last wrote for the older one. Every build
// before it reads one strip (`main.tabs`) and each session's side list (`panel.<session>`). The owner goes back and forth
// between the two over one profile, so: the older build has usable tabs and leaves the spaces alone; what the person opens
// there joins its session's space; nothing else changes, nothing is there twice, nothing closed here comes back. Its rows
// are in UC-14's coverage table above (U13a's block). Both scenes run with any peer from before spaces (its layout schema
// names no `spaces`): the gate's ordinary peer, and build F.
//   (spaces, from the peer)  the peer has two sessions' tabs, an artifact's, and a file of the first session's, in one
//                            strip (F: in its sets), split, and Review beside the first; this build shows the first
//                            session's space with its own tabs, the artifact and the file in it, in order and with the
//                            same one in front, and the second session's with its chat alone, after a relaunch too.
//   (spaces, both ways)      this build leaves the first session with a terminal in the main space, in front, and a file
//                            and Review in the right sidebar; the second with a file in the main space and its chat in the
//                            right sidebar; Session info shown in every session; and a tab closed. Twice over: the peer draws
//                            the first session's tools and the second's, refuses no value, opens a file as a main tab and
//                            another tool or file beside, and quits with the spaces' keys as they were; this build comes
//                            back with every space, param, order and pin as left and those two tabs in their session, each
//                            once. Then a write cut short: half a file under a temporary name beside `layout.json`, as a
//                            process ended in the middle of it leaves, is not read; and an app killed right after a move
//                            opens with the tab in one place.
const storesSpaces = (build: Build) => layoutSchemaNames(build, 'spaces');
const storesSpacesWhy = (peer: Build) => `the peer (wire ${wireOf(peer)}) names spaces in its layout schema: it keeps tabs by session as this build does, and has no one strip to cross`;
const spaceIn = (s: Scratch, address: string) => (layoutJson(s)[`space.${address}`] ?? null) as StoredSpace | null;
const spacesKeys = (s: Scratch) => Object.fromEntries(Object.entries(layoutJson(s)).filter(([key]) => key.startsWith('space')));
// The ids a stored space holds, by place, in order, and the one in front of the main space
const placesOf = (space: StoredSpace | null) => ({
  main: space?.main.panes.map((pane) => pane.tabs.map((tab) => tab.id)) ?? [],
  mainFront: space?.main.panes[space.main.focusedPane]?.activeTabId ?? null,
  side: space?.side.tabs.map((tab) => tab.id) ?? [],
});
// A stored value without the titles its chats' tabs keep, which are learnt anew at a start
const untitled = <T>(stored: T): T => JSON.parse(JSON.stringify(stored, (key, held: unknown) => (key === 'title' ? undefined : held))) as T;
const allIn = (space: StoredSpace | null) => [...placesOf(space).main.flat(), ...placesOf(space).side];
// The ids of a session's side list as the older builds keep it
const sideListOf = (s: Scratch, address: string) => ((layoutJson(s)[`panel.${address}`] as { tabs?: PanelRef[] } | undefined)?.tabs ?? []).map((tab) => tab.id);
// The tab a tool or a file has in the right sidebar, by its name; and a tab's menu item, as a person presses it
const sideIdOf = async (page: Page, name: string | RegExp) => (await sideTab(sideColumn(page), name).locator('xpath=ancestor::*[@data-tab-id][1]').getAttribute('data-tab-id'))!;
async function tabItem(page: Page, tab: Locator, item: string): Promise<void> {
  await tab.click({ button: 'right' });
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}
// The peer opens a file of the shown session's as a main tab, from its Files tree: a plain press in build F, ⌘ where a file
// opens beside the chat
async function peerOpensInMain(peer: Build, page: Page, name: string): Promise<void> {
  await showTool(page, 'Files');
  await namedRow(toolBody(page, 'Files'), name).click({ timeout: 20_000, modifiers: opensFilesBeside(peer) ? ['Meta'] : [] });
  await expect.poll(async () => mainFileIds(await stripIds(page)).some((id) => id.endsWith(`/${name}`)), { timeout: 20_000, message: `${peer.label} opens ${name} as a main tab` }).toBe(true);
}

test('(spaces, from the peer) two sessions’ tabs, an artifact’s and a file’s in the peer’s one split strip are each in their session’s space here, in order, the one in front in front, after a relaunch too', async () => {
  const { here, peer } = builds();
  test.skip(storesSpaces(peer), storesSpacesWhy(peer));
  test.setTimeout(300_000);
  await withScratch('xb-spaces-from', async (s) => {
    const said: string[] = [`${peer.label} (wire ${wireOf(peer)}) holds two sessions' tabs in one strip; ${here.label} (wire ${wireOf(here)}) divides them among their spaces`];
    writeFileSync(join(s.repo, 'plan.txt'), FILE_TEXT('plan.txt'));
    const second = randomUUID();
    appendTurn(transcriptIn(s, s.repo, second), second, s.repo, 'main', 'A second invented session for the cross-build scene');

    // the peer: the first session, a file of it and an artifact's page as main tabs, Review beside its chat; the second
    // session in a tab of its own, in the other half of a split; the first session's chat in front again
    const old = await s.launch({}, peer.root);
    await s.ready(old.page);
    const [id, id2] = [await s.record(old.page), await recordFor(old.page, second)];
    const [address, address2] = [await addressed(old.page, id), await addressed(old.page, id2)];
    const [chat, chat2] = [`session:${address}`, `session:${address2}`];
    await showSession(old.page, id, chat);
    await peerOpensInMain(peer, old.page, 'plan.txt');
    await showSession(old.page, id, chat);
    const artifact = await openLibraryAndPage(old.page, await createHtmlArtifact(old.page, LAYOUT_PAGE, 'XB_SPACES_PAGE'));
    await (await sidebarRow(old.page, { appSessionId: id2 })).click({ modifiers: ['Meta'] });
    await expect(activeMainTab(old.page), `${peer.label} opens the second session in a tab of its own`).toHaveAttribute('data-tab-id', chat2, { timeout: 20_000 });
    await menu(old.maws.app, 'pane.split');
    await expect.poll(() => paneIds(old.page, 'Right pane tabs'), { message: 'the split' }).toEqual([chat2]);
    await mainTabById(old.page, chat).click();
    await expect(mainTabById(old.page, chat)).toHaveAttribute('aria-selected', 'true');
    await showTool(old.page, 'Review');
    const strip = (await paneIds(old.page, 'Left pane tabs')).filter((tab) => tab !== 'artifacts') as string[]; // F's library tab, a retired kind
    expect([...strip].sort(), 'the first session, its file and the artifact').toEqual([chat, artifact, ...mainFileIds(strip)].sort());
    expect(mainFileIds(strip)).toHaveLength(1);
    await expect.poll(() => [strip.every((tab) => tabIdsOf(layoutJson(s)['main.tabs']).includes(tab)), sideOf(s, address).own.includes('review')], { timeout: 20_000, message: `${peer.label} wrote its strip and its side column` }).toEqual([true, true]);
    expect(old.maws.consoleErrors()).toEqual([]);
    await s.quit(old);
    await endProfileProcesses(s.userData);
    said.push(`  ${peer.label}: ${strip.length} tabs and the second session's in a split, Review beside the first`);

    // this build, twice: the first session's space with its chat in front, its file and the artifact, which is of no
    // session, in the order they had, no split (the other half was the second session's), and Review beside; the second's
    // with its chat alone
    for (const launch of ['the first start', 'a relaunch'] as const) {
      const run = await s.launch();
      await s.ready(run.page);
      await expect.poll(() => stripIds(run.page), { timeout: 20_000, message: `${launch}: the first session's tabs, in order` }).toEqual(strip);
      await expect(run.page.getByRole('tablist', { name: 'Main space tabs', exact: true }), 'in one row').toHaveCount(1);
      await expect(activeMainTab(run.page), 'its chat in front as it was').toHaveAttribute('data-tab-id', chat);
      await expect(sideGroup(run.page, 'upper').or(sideGroup(run.page, 'lower')).and(run.page.locator('[aria-label="Review"]')), 'Review beside it').toBeVisible({ timeout: 20_000 });
      await (await sidebarRow(run.page, { appSessionId: id2 })).click();
      await expect.poll(() => stripIds(run.page), { timeout: 20_000, message: `${launch}: the second session's chat alone` }).toEqual([chat2]);
      await expect(sideTab(run.page, 'Review'), 'and no tab of the first').toHaveCount(0);
      await (await sidebarRow(run.page, { appSessionId: id })).click();
      await expect.poll(() => stripIds(run.page), { timeout: 20_000, message: 'the first again as it was' }).toEqual(strip);
      await expect.poll(() => placesOf(spaceIn(s, address)).main, { timeout: 20_000, message: 'its space stored whole' }).toEqual([strip]);
      expect(run.maws.consoleErrors()).toEqual([]);
      await s.quit(run);
    }
    said.push(`  ${here.label}, and again after a relaunch: ${strip.join(', ')} in the first session's space, its chat in front, Review beside; the second session's chat alone in its own`);
    record(said);
  });
});

test('(spaces, both ways) every session’s space this build leaves is kept by the peer, which has usable tabs and opens two more; back here each space is as it was with those two in their session, nothing twice and nothing closed come back; so a second time, and after a write cut short', async () => {
  const { here, peer } = builds();
  test.skip(storesSpaces(peer), storesSpacesWhy(peer));
  test.setTimeout(600_000);
  await withScratch('xb-spaces-both', async (s) => {
    const said: string[] = [`${here.label} (wire ${wireOf(here)}) keeps a space per session; ${peer.label} (wire ${wireOf(peer)}) reads one strip and writes on`];
    const rounds = [{ main: 'opened-1.txt', beside: 'beside-1.txt' }, { main: 'opened-2.txt', beside: 'beside-2.txt' }];
    const [notes, plan] = ['notes.txt', 'plan.txt'];
    for (const name of [notes, plan, ...rounds.flatMap(({ main, beside }) => [main, beside])]) writeFileSync(join(s.repo, name), FILE_TEXT(name));
    const second = randomUUID();
    appendTurn(transcriptIn(s, s.repo, second), second, s.repo, 'main', 'A second invented session for the cross-build scene');

    // this build. The second session first: a tab opened and closed; Session info, shown in every session; a file moved to
    // the main space, then the chat to the right sidebar
    const run = await s.launch();
    await s.ready(run.page);
    const [id, id2] = [await s.record(run.page), await recordFor(run.page, second)];
    const [address, address2] = [await addressed(run.page, id), await addressed(run.page, id2)];
    const [chat, chat2] = [`session:${address}`, `session:${address2}`];
    await showSession(run.page, id2, chat2);
    await openSurface(run.page, 'Review');
    const closed = await sideIdOf(run.page, 'Review');
    await expect.poll(() => allIn(spaceIn(s, address2)), { timeout: 20_000, message: 'Review stored' }).toContain(closed);
    await closeSideTab(run.page, 'Review');
    await openSurface(run.page, PINNED_TOOL);
    const everywhere = await sideIdOf(run.page, PINNED_TOOL);
    await tabItem(run.page, sideTab(sideColumn(run.page), PINNED_TOOL), 'Show in every session');
    await openSurface(run.page, 'Files');
    await openBeside(run.page, plan, true);
    const planTab = await sideIdOf(run.page, plan);
    await tabItem(run.page, sideTab(sideColumn(run.page), plan), 'Move to main space');
    await expect(activeMainTab(run.page)).toHaveAttribute('data-tab-id', planTab);
    await tabItem(run.page, mainTabById(run.page, chat2), 'Move to right sidebar');
    await expect.poll(() => stripIds(run.page), { message: 'the file alone in the main space' }).toEqual([planTab]);
    // the first session: a file and Review beside, a terminal in the main space, in front
    await (await sidebarRow(run.page, { appSessionId: id })).click();
    await expect(mainTabById(run.page, chat)).toBeVisible({ timeout: 20_000 });
    await openSurface(run.page, 'Terminal');
    const terminal = await sideIdOf(run.page, /^Terminal/);
    await tabItem(run.page, sideTab(sideColumn(run.page), /^Terminal/), 'Move to main space');
    await openSurface(run.page, 'Files');
    await openBeside(run.page, notes, true);
    const notesTab = await sideIdOf(run.page, notes);
    await openSurface(run.page, 'Review');
    const review = await sideIdOf(run.page, 'Review');
    await mainTabById(run.page, terminal).click();
    const beside = (space: StoredSpace | null) => ({ ...placesOf(space), side: placesOf(space).side.sort() });
    await expect.poll(() => [beside(spaceIn(s, address)), beside(spaceIn(s, address2)), (layoutJson(s).spaces as StoredSpaces | undefined)?.pins.side.map((pin) => pin.id)], { timeout: 20_000, message: `${here.label} wrote both spaces and the tool shown in every session` })
      .toEqual([{ main: [[chat, terminal]], mainFront: terminal, side: [notesTab, review].sort() }, { main: [[planTab]], mainFront: planTab, side: [chat2] }, [everywhere]]);
    expect(run.maws.consoleErrors()).toEqual([]);
    await s.quit(run);
    await endProfileProcesses(s.userData);
    said.push(`  ${here.label}: the first session with a terminal in the main space, ${notes} and Review beside; the second with ${plan} in the main space and its chat beside; ${PINNED_TOOL} in both`);

    let left = spacesKeys(s);
    const came: string[] = []; // what the peer opened in the first session's space, main tabs only, over both rounds
    const cameBeside: string[] = [];
    for (const [round, names] of rounds.entries()) {
      // the peer: both sessions' tabs and tools; a file opened as a main tab, and a file (build F, whose files open in the
      // main area only: the first time, another tool) beside
      const old = await s.launch({}, peer.root);
      await s.ready(old.page);
      await showSession(old.page, id2, chat2);
      await showTool(old.page, PINNED_TOOL); // shown in every session, a pin there
      await showSession(old.page, id, chat);
      for (const tool of ['Terminal', 'Review', PINNED_TOOL]) await showTool(old.page, tool);
      const before = new Set(sideListOf(s, address));
      if (opensFilesBeside(peer)) {
        await addFilesTab(old.page);
        await openBeside(old.page, names.beside, true);
      } else if (round === 0) await showTool(old.page, 'Source control');
      const wantBeside = opensFilesBeside(peer) || round === 0 ? 1 : 0;
      await peerOpensInMain(peer, old.page, names.main);
      let opened: string[] = [];
      let added: string[] = [];
      await expect
        .poll(() => {
          opened = mainFileIds(tabIdsOf(layoutJson(s)['main.tabs'])).filter((tab) => tab.endsWith(`/${names.main}`));
          added = sideListOf(s, address).filter((tab) => !before.has(tab));
          return [opened.length, added.length];
        }, { timeout: 20_000, message: `${peer.label} wrote its two tabs` })
        .toEqual([1, wantBeside]);
      expect(tabIdsOf(layoutJson(s)['main.tabs']), `${peer.label} has a tab of each session`).toEqual(expect.arrayContaining([chat, chat2]));
      expect((await consoleSaid(old.page)).filter((line) => INVALID_LAYOUT.test(line)), `${peer.label} took every layout value as valid`).toEqual([]);
      expect(old.maws.consoleErrors()).toEqual([]);
      await s.quit(old);
      await endProfileProcesses(s.userData);
      expect(spacesKeys(s), `${peer.label} left the spaces as they were`).toEqual(left);
      came.push(opened[0]!);
      cameBeside.push(...added);

      // this build: the first session in front with the file the peer had in front, and both spaces otherwise as left
      const back = await s.launch();
      await s.ready(back.page);
      await expect.poll(() => stripIds(back.page), { timeout: 20_000, message: 'the first session’s main space, the peer’s file after its own' }).toEqual([chat, terminal, ...came]);
      await expect(activeMainTab(back.page), 'the peer’s file in front, as it was there').toHaveAttribute('data-tab-id', came.at(-1)!);
      const was = left[`space.${address}`] as StoredSpace;
      await expect
        .poll(() => {
          const [now, now2] = [spaceIn(s, address), spaceIn(s, address2)];
          return [placesOf(now).main, beside(now).side, untitled(now2), (layoutJson(s).spaces as StoredSpaces).pins];
        }, { timeout: 20_000, message: 'every tab in its space and place, once; the second session’s space and the tools in every session untouched' })
        .toEqual([[[chat, terminal, ...came]], [notesTab, review, ...cameBeside].sort(), untitled(left[`space.${address2}`]), (left.spaces as StoredSpaces).pins]);
      expect(placesOf(spaceIn(s, address)).side.slice(0, was.side.tabs.length), 'its own tabs in their order').toEqual(was.side.tabs.map((tab) => tab.id));
      expect(spaceIn(s, address)!.params[notesTab], 'the file beside it as left').toEqual(was.params[notesTab]);
      expect([...allIn(spaceIn(s, address)), ...allIn(spaceIn(s, address2))], 'the tab closed here did not come back').not.toContain(closed);
      if (opensFilesBeside(peer)) await expect(sideTab(sideColumn(back.page), names.beside), 'the file opened beside, there').toHaveCount(1);
      // and drawn: the second session's file in the main space, its chat beside, Session info in both
      await expect(sideTab(sideColumn(back.page), PINNED_TOOL)).toHaveCount(1);
      await (await sidebarRow(back.page, { appSessionId: id2 })).click();
      await expect.poll(() => stripIds(back.page), { timeout: 20_000, message: 'the second session’s main space' }).toEqual([planTab]);
      await expect(back.page.locator('[data-region="main"] [data-files-tab]')).toHaveAttribute('data-file', new RegExp(`/${plan.replace('.', '\\.')}$`), { timeout: 20_000 });
      await expect(sideColumn(back.page).locator(`[data-side-strip] [data-tab-id="${chat2}"]`), 'its chat in the right sidebar').toHaveCount(1);
      await expect(sideTab(sideColumn(back.page), PINNED_TOOL)).toHaveCount(1);
      await (await sidebarRow(back.page, { appSessionId: id })).click();
      await expect.poll(() => stripIds(back.page), { timeout: 20_000, message: 'and the first again' }).toEqual([chat, terminal, ...came]);
      expect(back.maws.consoleErrors()).toEqual([]);
      await s.quit(back);
      await endProfileProcesses(s.userData);
      left = spacesKeys(s);
      said.push(`  round ${round + 1}: ${peer.label} drew both sessions' tools, opened ${names.main}${added.length > 0 ? ' and one tab beside' : ''}, and kept the spaces' keys; ${here.label} came back with both spaces as left and ${added.length + 1} more in the first`);
    }

    // a write that ended in the middle: its half is under a temporary name, and the last whole file is what is read
    const whole = readFileSync(join(s.userData, 'layout.json'), 'utf8');
    writeFileSync(join(s.userData, `.${randomUUID()}.tmp`), whole.slice(0, Math.floor(whole.length / 2)));
    const last = await s.launch();
    await s.ready(last.page);
    await expect.poll(() => stripIds(last.page), { timeout: 20_000, message: 'the last complete state' }).toEqual([chat, terminal, ...came]);
    // the app killed right after a move: the tab is in one place, whichever of the two states was written last
    await tabItem(last.page, mainTabById(last.page, terminal), 'Move to right sidebar');
    await expect(sideColumn(last.page).locator(`[data-side-strip] [data-tab-id="${terminal}"]`)).toHaveCount(1);
    await s.killApp(last);
    await endProfileProcesses(s.userData);
    const after = await s.launch();
    await s.ready(after.page);
    await expect(mainTabById(after.page, chat)).toBeVisible({ timeout: 20_000 });
    const drawn = [...await stripIds(after.page), ...await sideColumn(after.page).locator('[data-side-strip] [data-tab-id]').evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('data-tab-id')!))];
    expect(drawn.sort(), 'every tab once').toEqual([chat, terminal, ...came, notesTab, review, ...cameBeside, everywhere].sort());
    expect(untitled(spaceIn(s, address2)), 'the second session’s space as it was').toEqual(untitled(left[`space.${address2}`]));
    expect(after.maws.consoleErrors()).toEqual([]);
    await s.quit(after);
    said.push('  half a file beside layout.json: the last whole state read; killed right after a move: every tab once');
    record(said);
  });
});

// ---- UX wave U10b-4: a Space's instructions, a key of the artifact store's meta (UC-14) -------------------------------
// UX wave U10b (docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md, M9, §E.1 and §G; the wave's root, UC-14):
// a Space's instructions are held in the artifact store's `meta` table under one key, `spaceInstructions`
// (`{ [spaceId]: { text, at } }`), with no migration and no change to the `spaces` table, so a build from before them
// opens the store writable (its STORE_MIGRATIONS are the same four, `user_version` 4) and never reads the key, which its
// `meta` reads by key only (`storage.ts`, the same at both older builds). A chat a card starts from such a Space keeps
// them in its draft as a pasted chip named `Instructions for “<name>”`; a pasted atom's `name` is any string in both
// older builds (a dropped text file already stores one), and their chip shows a name that is not a numbered one as it is
// stored (`chipName`). The draft is written as the composer writes it (`prefillToDoc`'s atom, `pastedNode`'s attributes)
// through the page's own `session.drafts.set`, onto the seeded session both builds file, as the take-back scenes write
// their stage. Its rows are in UC-14's coverage table above (U13a's block).
//   (space instructions, both ways) this build makes two Spaces and gives each instructions, keeps the chip's draft on
//                        the seeded session and draws it, and quits; the stored form is read: the key holds both texts,
//                        `user_version` is 4. The peer opens the profile: its store is `ok`, not `readOnly`; it renames
//                        the first Space, deletes the second, makes a third, and draws the chip by the name stored, and
//                        the key is as this build left it. This build opens the profile again: its store is `ok`, the
//                        renamed Space's text is answered and marked, the deleted Space's entry is answered for nothing
//                        and the third Space has none; its next write drops the deleted Space's entry; the chip is
//                        still named as stored, in the box and in the draft the peer left. Skipped only for a peer whose
//                        store holds Space instructions itself (its src/engine-host/documents/space-instructions.ts).
const knowsSpaceInstructions = (build: Build) => existsSync(join(build.root ?? REPO_ROOT, 'src/engine-host/documents/space-instructions.ts'));
const knowsSpaceInstructionsWhy = (peer: Build) => `the peer (wire ${wireOf(peer)}) holds Space instructions itself (its src/engine-host/documents/space-instructions.ts): a build from U10b-4 on, not one that never reads the key`;
// One value of the profile's artifact store as the build that wrote it left it, read as `indexed` reads the index
function storedValue(s: Scratch, sql: string): unknown {
  const out = execFileSync('/usr/bin/sqlite3', ['-readonly', '-json', join(s.userData, 'artifacts', 'store.sqlite'), sql], { encoding: 'utf8' }).trim();
  const rows = (out === '' ? [] : JSON.parse(out)) as Record<string, unknown>[];
  return rows.length === 0 ? null : Object.values(rows[0]!)[0] ?? null;
}
type StoredInstructions = Record<string, { text: string; at: number }>;
const storedInstructions = (s: Scratch): StoredInstructions | null => {
  const raw = storedValue(s, "SELECT value FROM meta WHERE key = 'spaceInstructions'");
  return raw === null ? null : (JSON.parse(String(raw)) as StoredInstructions);
};
const storeVersion = (s: Scratch) => storedValue(s, 'PRAGMA user_version');
const storedSpaces = (s: Scratch): Record<string, string> => {
  const out = execFileSync('/usr/bin/sqlite3', ['-readonly', '-json', join(s.userData, 'artifacts', 'store.sqlite'), 'SELECT id, name FROM spaces ORDER BY name'], { encoding: 'utf8' }).trim();
  return Object.fromEntries(((out === '' ? [] : JSON.parse(out)) as { id: string; name: string }[]).map((row) => [row.id, row.name]));
};
// The store's status as the window's engine host reports it; null while the host does not answer
const storeStatus = async (page: Page) => {
  const answer = await invoke(page, 'artifacts.status', undefined);
  return answer.ok ? answer.value.status : null;
};
const XB_FIRST = 'Field notes';
const XB_RENAMED = 'Field notes, autumn';
const XB_SECOND = 'Old trips';
const XB_THIRD = 'Made there';
const XB_TEXT = 'Write for ninth graders in plain English.\nName each source by its title.';
const XB_CHIP = `Instructions for “${XB_FIRST}”`;
// The draft a card from the first Space leaves: the opening words, then the chip (MakeSomethingNew.tsx's prefill read by
// recall.ts's `prefillToDoc`: one paragraph, the atom with the prefill's name and its body's lines)
function chipDraft(): Draft {
  const body = `Instructions of the Space “${XB_FIRST}”, set by the user in MAWS:\n${XB_TEXT}`;
  const chip = { type: 'pasted', attrs: { id: 'pasted-xb-instructions', kind: 'text', name: XB_CHIP, lines: body.split('\n').length, text: body } };
  const doc = { type: 'doc', attrs: { attachments: [] }, content: [{ type: 'paragraph', content: [{ type: 'text', text: `Make a document in the Space “${XB_FIRST}”: ` }, chip] }] };
  return { doc, attachments: [], updatedAt: new Date().toISOString() };
}
// The names of the pasted chips a stored draft holds
const chipNames = (draft: Draft | null): string[] => {
  const names: string[] = [];
  const walk = (node: unknown) => {
    if (node === null || typeof node !== 'object') return;
    const { type, attrs, content } = node as { type?: string; attrs?: { name?: unknown }; content?: unknown[] };
    if (type === 'pasted' && typeof attrs?.name === 'string') names.push(attrs.name);
    for (const child of content ?? []) walk(child);
  };
  walk(draft?.doc);
  return names;
};
const chipIn = (page: Page) => composerBox(page).locator('[data-pasted="text"]');
// A Space's heading line on the library's By Space list (Rows.tsx's GroupHeading, the same markup at both older builds)
const spaceLine = (page: Page, name: string) => page.locator('[data-library]').getByRole('heading', { level: 2, name, exact: true }).locator('xpath=..');

test('(space instructions, both ways) the instructions this build keeps in the artifact store’s meta are kept by the peer, whose store stays writable, through its rename and delete; back here every Space that still exists has its text, and a chip named for them is drawn by its name on both builds', async () => {
  test.setTimeout(360_000);
  const { here, peer } = builds();
  test.skip(knowsSpaceInstructions(peer), knowsSpaceInstructionsWhy(peer));
  await withScratch('xb-space-instructions', async (s) => {
    const said: string[] = [`${here.label} (wire ${wireOf(here)}) gives two Spaces instructions; ${peer.label} (wire ${wireOf(peer)}) renames one, deletes the other and makes a third; ${here.label} opens the profile again`];

    // this build: two Spaces with instructions, the chip's draft on the seeded session, drawn
    const ours = await s.launch();
    await s.ready(ours.page, (st) => st.daemon !== null, 60_000);
    const id = await s.record(ours.page);
    const session = `session:${await addressed(ours.page, id)}`;
    expect(await storeStatus(ours.page), `${here.label}'s store is writable`).toBe('ok');
    const first = value(await invoke(ours.page, 'spaces.create', { name: XB_FIRST })).space.id;
    const second = value(await invoke(ours.page, 'spaces.create', { name: XB_SECOND })).space.id;
    value(await invoke(ours.page, 'spaces.setInstructions', { spaceId: first, text: XB_TEXT }));
    value(await invoke(ours.page, 'spaces.setInstructions', { spaceId: second, text: 'Keep each trip note to one page.' }));
    const given = value(await invoke(ours.page, 'spaces.instructions', {})).instructions;
    expect(given.map((entry) => entry.spaceId).sort(), 'both Spaces have instructions here').toEqual([first, second].sort());
    value(await invoke(ours.page, 'session.drafts.set', { appSessionId: id, draft: chipDraft() }));
    await showSession(ours.page, id, session);
    await expect(chipIn(ours.page), `${here.label} draws the chip by its name`).toHaveText(`${XB_CHIP} +3 lines`, { timeout: 20_000, useInnerText: true });
    const wrote = storedInstructions(s);
    expect(ours.maws.consoleErrors()).toEqual([]);
    await s.quit(ours);
    await endProfileProcesses(s.userData); // the peer's app starts a mawsd and an engine host of its own build

    // the stored form as this build left it: the key holds both texts, the store's version is still 4
    expect(storedInstructions(s), 'the key as this build quit').toEqual(wrote);
    expect(Object.keys(wrote ?? {}).sort(), 'the key holds both Spaces’ instructions').toEqual([first, second].sort());
    expect(wrote![first]!.text).toBe(XB_TEXT);
    expect(storeVersion(s), 'no migration: the store’s user_version is 4').toBe(4);
    said.push(`  ${here.label}: spaceInstructions holds ${JSON.stringify(Object.keys(wrote!))}; user_version 4; the chip drawn as “${XB_CHIP}”`);

    // the peer: its store writable, the Spaces renamed, deleted and made there, the key kept, the chip drawn by its name
    const theirs = await s.launch({}, peer.root);
    await s.ready(theirs.page, () => true, 60_000);
    await expect.poll(() => storeStatus(theirs.page), { timeout: 30_000, message: `${peer.label} opens the store this build wrote as ok, not readOnly: no migration was added` }).toBe('ok');
    value(await invoke(theirs.page, 'spaces.update', { spaceId: first, name: XB_RENAMED }));
    value(await invoke(theirs.page, 'spaces.delete', { spaceId: second }));
    const third = value(await invoke(theirs.page, 'spaces.create', { name: XB_THIRD })).space.id;
    await expect.poll(() => storedSpaces(s), { message: `${peer.label} wrote its acts on the Spaces` }).toEqual({ [first]: XB_RENAMED, [third]: XB_THIRD });
    expect(storedInstructions(s), `${peer.label} neither read nor changed the key`).toEqual(wrote);
    await showSession(theirs.page, id, session);
    await expect(chipIn(theirs.page), `${peer.label} draws the chip by the name stored`).toContainText(XB_CHIP, { timeout: 20_000 });
    await mainTabById(theirs.page, session).getByRole('button', { name: /^Close / }).click();
    await expect(mainTabById(theirs.page, session), 'the session’s tab closed').toHaveCount(0);
    await theirs.page.waitForTimeout(1_000); // past the draft writer's 750 ms: whatever the unmount writes is written
    const left = await storedDraft(theirs.page, id);
    expect(chipNames(left), `the draft ${peer.label} left names the chip as stored`).toEqual([XB_CHIP]);
    expect(theirs.maws.consoleErrors()).toEqual([]);
    await s.quit(theirs);
    await endProfileProcesses(s.userData);
    expect(storedInstructions(s), `the key as ${peer.label} quit`).toEqual(wrote);
    expect(storeVersion(s), `user_version after ${peer.label}'s writes`).toBe(4);
    said.push(`  ${peer.label}: the store ok; ${XB_FIRST} renamed, ${XB_SECOND} deleted, ${XB_THIRD} made; the key kept; the chip drawn as stored`);

    // this build again: the text of every Space that still exists, marked; the deleted Space's entry dropped at the next
    // write; the chip still named as stored
    const back = await s.launch();
    await s.ready(back.page, (st) => st.daemon !== null, 60_000);
    expect(await storeStatus(back.page), `${here.label}'s store is writable after ${peer.label}'s stay`).toBe('ok');
    expect(value(await invoke(back.page, 'spaces.instructions', {})).instructions, 'the renamed Space’s text, with its stamp; nothing for the deleted Space or the one made there').toEqual([
      { spaceId: first, text: XB_TEXT, at: wrote![first]!.at },
    ]);
    await openAppDestination(back.page, 'Artifacts');
    await back.page.locator('[data-library]').getByRole('radio', { name: 'By Space' }).click();
    await expect(spaceLine(back.page, XB_RENAMED).getByRole('button', { name: 'Instructions', exact: true }), 'the renamed Space is marked').toBeVisible({ timeout: 20_000 });
    await expect(spaceLine(back.page, XB_THIRD), 'the Space the peer made is listed').toBeVisible();
    await expect(spaceLine(back.page, XB_THIRD).getByRole('button', { name: 'Instructions', exact: true }), 'and has no instructions').toHaveCount(0);
    value(await invoke(back.page, 'spaces.setInstructions', { spaceId: first, text: `${XB_TEXT}\nEnd with one question.` }));
    await expect.poll(() => Object.keys(storedInstructions(s) ?? {}), { message: 'this build’s write dropped the deleted Space’s entry' }).toEqual([first]);
    expect(storeVersion(s)).toBe(4);
    await showSession(back.page, id, session);
    await expect(chipIn(back.page), `${here.label} draws the chip by the name stored, in the draft the peer left`).toHaveText(`${XB_CHIP} +3 lines`, { timeout: 20_000, useInnerText: true });
    expect(chipNames(await storedDraft(back.page, id))).toEqual([XB_CHIP]);
    expect(back.maws.consoleErrors()).toEqual([]);
    await s.quit(back);
    said.push(`  ${here.label} again: the store ok; ${XB_RENAMED}'s text answered and marked, nothing for ${XB_SECOND} or ${XB_THIRD}; the next write kept ${XB_RENAMED}'s entry alone; the chip drawn as stored`);
    record(said);
  });
});

// ---- UX wave U6e: a file from outside the session's folders, the two older builds (UC-14) ------------------------------
// U6e (docs/doperpowers/plans/2026-11-14-ux-wave-U6e-outside-file-editable.md, §A) stores one profile file neither older
// build names, `sessions/file-grants.json` (the files the person chose with Open File…, per session), and one key in a
// Files tab's params, `agent` (the mark of an open the agent asked for); the tab of a chosen file is a Files tab or a main
// `file` tab of U6b-1's shape. Its peers are the builds from before it, read from marks in the peer's source as the file's
// other scenes read theirs (`u6ePeer`): a peer whose source names `files.grant` has U6e, and each scene skips, saying so;
// any other is told by whether its files service answers `named`. One that does not is build F's behaviour (`f1852de3a`);
// one that does, with no `outside`, is a master from before U6e (its parent pin `2c7044231`, or a later one such as
// `b89d6d1d7`).
//   (an outside file, both ways)          this build chooses two text files outside the session's folders with Open
//                                         File… (the pick seam), saves one beside the chat and moves the other to the
//                                         main space (the same tab of Files, moved: session tabs, Binding 1), and quits;
//                                         the peer, on its own daemon, shows nothing of them it could not show before (its
//                                         Files surface with its tree, and no viewer of either, for a tab of Files is given
//                                         to it in its side list wherever it stands here), refuses no layout value, pins
//                                         the session's tab so that it writes, and quits; the grants file's bytes are what
//                                         they were; this build reads both files again, each where it was, and the one
//                                         beside the chat saves once more. What an older daemon answers for a main tab of a
//                                         file it may not read is (a followed link, both ways)'s.
//   (outside file, on the peer's daemon)  the peer's `mawsd` runs as the profile's unit, so this build's app is held on
//                                         it (a private daemon of another build is restarted at the first status read);
//                                         a file outside the folders the transcript links shows the peer's answer: F's
//                                         daemon drops `named` and refuses it, master's answers `named` with no `outside`
//                                         and the page holds it read-only; Open File… says it could not open the file and
//                                         opens nothing, since neither knows `files.grant`; `files.writeOutside` through
//                                         the page's bridge answers `unknown_command` and both files' bytes are unchanged.
// The two pairings no scene stages (a page of an older build on this build's daemon) are proved at the schema
// (test/cross-build/files-schema.test.ts), as §A says.
const U6E_PEERS = { dropsNamed: 'build F’s files service, which drops `named`', answersNamed: 'a master from before U6e, whose files service answers `named` with no `outside`' } as const;
type U6ePeer = keyof typeof U6E_PEERS;
const peerSource = (build: Build, path: string) => readFileSync(join(build.root ?? REPO_ROOT, path), 'utf8');
function u6ePeer(peer: Build): { which: U6ePeer | null; why: string } {
  if (peerSource(peer, 'src/shared/ipc/names/files.ts').includes("'files.grant'")) {
    return { which: null, why: `the peer (wire ${wireOf(peer)}) names files.grant (its src/shared/ipc/names/files.ts): a build from U6e on, which knows a grant` };
  }
  // the files service's answer to a read asked with `named` (`{ ...answer, named: true }` in a master before U6e; F's has none)
  const which = peerSource(peer, 'src/services/files/service.ts').includes('named: true') ? 'answersNamed' : 'dropsNamed';
  return { which, why: '' };
}
const OUTSIDE_TEXT = (name: string) => `An invented file outside the session’s folders, ${name}.\n`;
const FILES_REFUSED = "Refused: path outside the session's directories"; // each older build's files service and viewer copy
// UX wave U6b-4b (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4b-links.md, §G; acceptance L7): this build's viewer reads
// the same refusal as the first notice, its headline first; the service's words stay in its small line
const NOTICE_OUTSIDE = 'This file is outside the folders this session works in.';
// An agent's row that links `text`'s paths, appended to the session's transcript (U6c's form: the agent's own text)
function appendReply(path: string, sid: string, cwd: string, text: string): void {
  const rows = readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as { uuid?: unknown });
  const parentUuid = rows.filter((row) => typeof row.uuid === 'string').at(-1)?.uuid ?? null;
  const message = { id: `msg_${randomUUID().slice(0, 8)}`, type: 'message', role: 'assistant', model: 'claude-opus-4-5', content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 20 } };
  appendFileSync(path, `${JSON.stringify({ parentUuid, isSidechain: false, type: 'assistant', message, uuid: randomUUID(), timestamp: new Date().toISOString(), cwd, sessionId: sid, version: '2.1.283' })}\n`);
}
// File › Open File… with the pick seam set to `path` (read at each pick); answers the file's viewer beside the chat
async function chooseFile(run: Run, path: string): Promise<Locator> {
  await run.maws.app.evaluate((_electron, p) => void (process.env.MAWS_E2E_PICK_PATHS = p), path);
  await menu(run.maws.app, 'file.open');
  const viewer = sideColumn(run.page).locator(`[data-file-viewer][data-path="${path}"]`);
  await expect(viewer, `${basename(path)} chosen and beside the chat`).toHaveAttribute('data-editable', 'true', { timeout: 20_000 });
  return viewer;
}
// The person types `text` at the document's end and saves with File › Save file; the file on disk then holds it
async function typeAndSave(run: Run, viewer: Locator, path: string, text: string): Promise<void> {
  const before = readFileSync(path, 'utf8');
  await viewer.locator('.cm-content').click();
  await run.page.keyboard.press('Meta+End');
  await run.page.keyboard.type(text);
  await expect(viewer).toHaveAttribute('data-dirty', 'true');
  expect(readFileSync(path, 'utf8'), 'nothing written before Save').toBe(before);
  await menu(run.maws.app, 'file.save');
  await expect.poll(() => readFileSync(path, 'utf8'), { timeout: 20_000, message: `${basename(path)} saved` }).toBe(`${before}${text}`);
  await expect(viewer).toHaveAttribute('data-dirty', 'false');
}
const grantsOf = (s: Scratch) => join(s.userData, 'sessions', 'file-grants.json');
// UX wave U6b-4c: the daemon's records of followed links, a profile file neither older build names; a Markdown file's
// text whose inline links name each of `paths`, as written
const linksOf = (s: Scratch) => join(s.userData, 'sessions', 'file-links.json');
const followedGuide = (...paths: string[]) => `# An invented guide\n\n${paths.map((path, n) => `- [link ${n + 1}](${path})`).join('\n')}\n`;

test('(an outside file, both ways) two files this build chose with Open File…, one saved beside the chat and one moved to the main space, are shown by the peer only as it could before, its layout write keeping the grants file as it was; this build reads both again and saves', async () => {
  const { here, peer } = builds();
  const known = u6ePeer(peer);
  test.skip(known.which === null, known.why);
  test.setTimeout(300_000);
  await withScratch('xb-u6e-both', async (s) => {
    const said: string[] = [`${here.label} (wire ${wireOf(here)}) chooses two files outside the session's folders; ${peer.label} (${U6E_PEERS[known.which!]}, wire ${wireOf(peer)}) reads the profile`];
    const outside = join(s.root, 'outside'); // beside the repository and the profile, under neither
    mkdirSync(outside);
    const [beside, inMain] = [join(outside, 'beside.txt'), join(outside, 'in-main.txt')];
    for (const path of [beside, inMain]) writeFileSync(path, OUTSIDE_TEXT(basename(path)));

    // this build: both chosen; the first edited and saved beside the chat, the second moved to the main space
    const run = await s.launch();
    await s.ready(run.page);
    const id = await s.record(run.page);
    const address = await addressed(run.page, id);
    await showSession(run.page, id, `session:${address}`);
    const besideViewer = await chooseFile(run, beside);
    await typeAndSave(run, besideViewer, beside, 'Saved by this build.');
    const movedViewer = await chooseFile(run, inMain);
    await movedViewer.locator('[data-move-to-main]').click();
    await expect(activeMainTab(run.page), 'the second chosen file in the main space, in front').toHaveAccessibleName(basename(inMain), { timeout: 20_000 });
    const mainTabId = (await activeMainTab(run.page).getAttribute('data-tab-id'))!;
    await expect.poll(() => (existsSync(grantsOf(s)) ? Object.values((JSON.parse(readFileSync(grantsOf(s), 'utf8')) as { sessions: Record<string, { real: string }[]> }).sessions).flat().map((grant) => grant.real).sort() : []), { timeout: 20_000, message: 'the two choices recorded in the profile' }).toEqual([beside, inMain].sort());
    expect(run.maws.consoleErrors()).toEqual([]);
    await s.quit(run);
    await endProfileProcesses(s.userData);
    const grants = readFileSync(grantsOf(s));
    const saved = readFileSync(beside, 'utf8');
    said.push(`  ${here.label}: ${basename(beside)} saved beside the chat, ${basename(inMain)} in the main space; ${grants.length} bytes of grants`);

    // the peer: under the session, whose tab is pinned so that it writes, its Files surface with its tree and no viewer of
    // either file
    const old = await s.launch({}, peer.root);
    await s.ready(old.page);
    await showSession(old.page, id, `session:${address}`);
    await pinTab(old.page, `session:${address}`);
    await expect.poll(() => pinnedIn((layoutJson(s)['main.tabs'] ?? null) as StoredSets | null), { timeout: 20_000, message: `${peer.label} writes main.tabs with its pin` }).toContain(`session:${address}`);
    await showTool(old.page, 'Files');
    await expect(toolBody(old.page, 'Files').getByRole('treeitem').first(), `${peer.label}'s Files surface draws its tree`).toBeVisible({ timeout: 20_000 });
    for (const path of [beside, inMain]) await expect(old.page.locator(`[data-file-viewer][data-path="${path}"]`), `${peer.label} draws no viewer of ${basename(path)}`).toHaveCount(0);
    expect((await consoleSaid(old.page)).filter((line) => INVALID_LAYOUT.test(line)), `${peer.label} took every layout value as valid`).toEqual([]);
    expect(old.maws.consoleErrors()).toEqual([]);
    await s.quit(old);
    await endProfileProcesses(s.userData);
    expect(readFileSync(grantsOf(s)), `${peer.label} left the grants file as it was`).toEqual(grants);
    expect([readFileSync(beside, 'utf8'), readFileSync(inMain, 'utf8')], `${peer.label} wrote neither file`).toEqual([saved, OUTSIDE_TEXT(basename(inMain))]);
    said.push(`  ${peer.label}: its Files tree under the session, whose tab it pinned, and no viewer of either file, nothing refused; the grants file untouched`);

    // this build again: each file where it was; the one in the main space reads the file, savable; the one beside the chat
    // shows the saved text and saves again
    const back = await s.launch();
    await s.ready(back.page);
    await mainTabById(back.page, mainTabId).click({ timeout: 20_000 });
    const backMain = back.page.locator(`[data-region="main"] [data-file-viewer][data-path="${inMain}"]`);
    await expect(backMain, 'the chosen file in the main space savable again').toHaveAttribute('data-editable', 'true', { timeout: 20_000 });
    await expect(backMain.locator('[data-path-lead]')).toHaveAccessibleDescription(`Save writes to ${inMain}`);
    await showSession(back.page, id, `session:${address}`);
    await sideTab(sideColumn(back.page), basename(beside)).click({ timeout: 20_000 });
    const backBeside = sideColumn(back.page).locator(`[data-file-viewer][data-path="${beside}"]`);
    await expect(backBeside.locator('.cm-content'), 'the saved text, beside the chat').toContainText('Saved by this build.', { timeout: 20_000 });
    await typeAndSave(back, backBeside, beside, ' And once more after the peer.');
    expect(back.maws.consoleErrors()).toEqual([]);
    await s.quit(back);
    said.push(`  ${here.label} again: ${basename(inMain)} savable in the main space; ${basename(beside)} saved once more`);
    record(said);
  });
});

test('(outside file, on the peer’s daemon) this build’s app on the peer’s unit mawsd: a linked file outside the folders shows that daemon’s answer, Open File… says it could not open the file and opens nothing, and files.writeOutside answers unknown_command with the bytes unchanged', async () => {
  const { here, peer } = builds();
  const known = u6ePeer(peer);
  test.skip(known.which === null, known.why);
  test.skip(UNIT_SKIP !== null, UNIT_SKIP ?? '');
  test.setTimeout(240_000);
  await withScratch('xb-u6e-unit', async (s) => {
    const outside = join(s.root, 'outside');
    mkdirSync(outside);
    const [linked, chosen] = [join(outside, 'linked.txt'), join(outside, 'chosen.txt')];
    for (const path of [linked, chosen]) writeFileSync(path, OUTSIDE_TEXT(basename(path)));
    // UX wave U6b-4c: a Markdown file of the session's folder linking a file outside it and one beside it
    const followed = join(outside, 'followed.txt');
    writeFileSync(followed, OUTSIDE_TEXT('followed.txt'));
    const [guide, inside] = [join(s.repo, 'guide.md'), join(s.repo, 'inside.txt')];
    writeFileSync(guide, followedGuide(followed, 'inside.txt'));
    writeFileSync(inside, 'An invented file inside the session’s folder.\n');
    appendReply(transcriptIn(s, s.repo, s.engineId), s.engineId, s.repo, `Here are [the linked notes](${linked}) and [the guide](${guide}).`);
    await withUnit(s, peer, 'xb-u6e-unit', async (unit) => {
      const said = [`${here.label} (wire ${wireOf(here)}) on ${peer.label}'s unit mawsd (${U6E_PEERS[known.which!]}, wire ${wireOf(peer)}), pid ${unit.pid}`];
      const run = await s.launch({ MAWS_HOST_MODE: 'daemon' });
      await s.ready(run.page, (st) => st.daemon?.pid === unit.pid, 60_000);
      expect(run.output(), 'the build check leaves a unit of another bundle as it is').toContain('its unit runs another bundle, so it is left as it is');
      const id = await s.record(run.page);
      await showSession(run.page, id, `session:${await addressed(run.page, id)}`);

      // the link, clicked: the peer's daemon decides what the page may show
      const chip = run.page.locator(`[data-region="main"] [data-chip="path"][data-path="${linked}"]`);
      await expect(chip, 'the agent’s link to the outside file').toBeVisible({ timeout: 20_000 });
      await chip.click();
      const viewer = sideColumn(run.page).locator(`[data-file-viewer][data-path="${linked}"]`);
      if (known.which === 'dropsNamed') {
        const refusal = viewer.locator('[data-refusal]');
        await expect(refusal.locator('p').first(), 'F’s daemon drops `named`: the file is refused, as F refuses it, and this build’s notice says why').toHaveText(NOTICE_OUTSIDE, { timeout: 20_000 });
        await expect(refusal).toHaveAttribute('data-notice-cause', 'outside');
        await expect(refusal.locator('[data-notice-detail]'), 'the word cut (N11): no service words under a notice that names its cause').toHaveCount(0);
      } else {
        await expect(viewer.locator('.cm-content'), 'master’s daemon answers `named`: the file is read').toContainText('linked.txt', { timeout: 20_000 });
        await expect(viewer.locator('[data-read-only="outside"]'), 'with no `outside`, held read-only (W6)').toBeVisible();
        await expect(viewer).toHaveAttribute('data-editable', 'false');
        await expect(viewer.locator('.cm-content')).toHaveAttribute('title', 'Read-only: the file is outside the folders this session works in');
      }

      // Open File…: the grant is a command neither older daemon knows, so main answers refused and the page says so
      await run.maws.app.evaluate((_electron, p) => void (process.env.MAWS_E2E_PICK_PATHS = p), chosen);
      await menu(run.maws.app, 'file.open');
      await expect(run.page.locator('[data-toast-viewport]').getByText('Could not open the file. Try again in a moment.') /* the word cut (N26) */, 'Open File… says it could not open the file').toBeVisible({ timeout: 20_000 });
      await expect(run.page.locator(`[data-file-viewer][data-path="${chosen}"]`), 'and opens nothing').toHaveCount(0);
      expect(existsSync(grantsOf(s)), 'nothing granted').toBe(false);

      // the outside save through the page's bridge: a command the peer's daemon does not know, so nothing is written
      const answer = await invoke(run.page, 'files.writeOutside', { appSessionId: id, path: linked, real: linked, content: 'overwritten', expectedHash: createHash('sha256').update(readFileSync(linked)).digest('hex') });
      expect(answer, 'the peer’s daemon answers unknown_command').toMatchObject({ ok: false, error: { code: 'unknown_command' } });
      expect([readFileSync(linked, 'utf8'), readFileSync(chosen, 'utf8')], 'both files unchanged').toEqual([OUTSIDE_TEXT('linked.txt'), OUTSIDE_TEXT('chosen.txt')]);

      // UX wave U6b-4c (§H): a link in a shown Markdown file is followed first (`files.follow`), which the peer's daemon
      // does not know: the follow settles as one that found nothing, the read is sent, and the peer's refusal shows
      // U6b-4b's first notice (master's daemon too: its transcript links the guide, not the file the guide links). The proof
      // is split: the page cannot observe what its own click sends (its bridge is contextBridge's and cannot be wrapped,
      // and neither main nor either peer's mawsd logs an unknown command), so that the click sends the follow before its
      // read is held by the unit (viewer.test.tsx, W1 (b) and K11, over the fake disk's older daemon), and the peer's
      // answer to the follow by the direct call through the page's bridge below. A link to a file inside the folders opens.
      const guideViewer = sideColumn(run.page).locator(`[data-file-viewer][data-path="${guide}"]`);
      const openGuide = async () => {
        await run.page.locator(`[data-region="main"] [data-chip="path"][data-path="${guide}"]`).click();
        await expect(guideViewer.locator('[data-markdown-view]'), 'the guide drawn as Markdown beside the chat').toBeVisible({ timeout: 20_000 });
      };
      await openGuide();
      await guideViewer.locator(`[data-markdown-view] [data-chip="path"][data-path="${followed}"]`).click();
      const followedNotice = sideColumn(run.page).locator(`[data-file-viewer][data-path="${followed}"] [data-refusal]`);
      await expect(followedNotice.locator('p').first(), 'the peer refuses the file the guide links: the first notice').toHaveText(NOTICE_OUTSIDE, { timeout: 20_000 });
      await expect(followedNotice).toHaveAttribute('data-notice-cause', 'outside');
      expect(await invoke(run.page, 'files.follow', { appSessionId: id, path: followed, from: { file: guide } }), 'the peer’s daemon answers the follow unknown_command').toMatchObject({ ok: false, error: { code: 'unknown_command' } });
      await openGuide();
      await guideViewer.locator('[data-markdown-view] [data-chip="path"][data-path="inside.txt"]').click();
      await expect(sideColumn(run.page).locator(`[data-file-viewer][data-path="${inside}"] .cm-content`), 'a link to a file inside the folders opens').toContainText('inside the session’s folder', { timeout: 20_000 });
      expect(existsSync(linksOf(s)), 'nothing recorded').toBe(false);
      expect(run.maws.consoleErrors()).toEqual([]);
      said.push(`  the link: ${known.which === 'dropsNamed' ? 'refused' : 'read-only'}; Open File…: could not open; files.writeOutside: unknown_command, nothing written; a Markdown file's link: files.follow unknown_command, the first notice; its link inside the folders opens`);
      await s.quit(run);
      record(said);
    });
  });
});

// ---- UX wave U6b-4c: a followed link, the two older builds (UC-14) ----------------------------------------------------
// U6b-4c (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4c-markdown-links.md, "What is stored and sent"; §H) stores one
// profile file neither older build names, `sessions/file-links.json` (the links the daemon found by `files.follow`, per
// session), and nothing new in a tab: the tab of a followed file is a Files tab or a main `file` tab of U6b-1's shape.
// Its peers are U6e's, told by the same marks (`u6ePeer`): build F and a master from before U6e, neither of which knows a
// grant or a link record.
//   (a followed link, both ways)  this build follows a link in a Markdown file of the session's folder to two text files
//                                 outside it, saves the first beside the chat and moves the second to the main area, and
//                                 quits; the peer, on its own daemon, draws its Files tree beside the chat and no viewer,
//                                 in the main tab the refusal it could always give (its transcript links the guide, not
//                                 the files the guide links), refuses no layout value, pins that tab so that it writes,
//                                 and quits; the links file's bytes are what they were; this build reads both files
//                                 again, savable, and the one beside the chat saves once more.
test('(a followed link, both ways) two files a Markdown file links, followed by this build, one saved beside the chat and one a main tab, are shown by the peer only as it could before, its layout write keeping the links file as it was; this build reads both again and saves', async () => {
  const { here, peer } = builds();
  const known = u6ePeer(peer);
  test.skip(known.which === null, known.why);
  test.setTimeout(300_000);
  await withScratch('xb-u6b4c-both', async (s) => {
    const said: string[] = [`${here.label} (wire ${wireOf(here)}) follows two links of a Markdown file to files outside the session's folders; ${peer.label} (${U6E_PEERS[known.which!]}, wire ${wireOf(peer)}) reads the profile`];
    const outside = join(s.root, 'outside'); // beside the repository and the profile, under neither
    mkdirSync(outside);
    const [beside, inMain] = [join(outside, 'beside.txt'), join(outside, 'in-main.txt')];
    for (const path of [beside, inMain]) writeFileSync(path, OUTSIDE_TEXT(basename(path)));
    const guide = join(s.repo, 'guide.md');
    writeFileSync(guide, followedGuide(beside, inMain));
    appendReply(transcriptIn(s, s.repo, s.engineId), s.engineId, s.repo, `Start with [the guide](${guide}).`);

    // this build: the guide opened from the transcript's link; each of its links followed, the first edited and saved
    // beside the chat, the second with ⌘, which opens it as a main tab of its own
    const run = await s.launch();
    await s.ready(run.page);
    const id = await s.record(run.page);
    const address = await addressed(run.page, id);
    const machine = await localRef(run.page);
    const mainTabId = `file:${machine}:${inMain}`;
    await showSession(run.page, id, `session:${address}`);
    const guideViewer = sideColumn(run.page).locator(`[data-file-viewer][data-path="${guide}"]`);
    const follow = async (path: string, place: 'beside' | 'main'): Promise<Locator> => {
      await run.page.locator(`[data-region="main"] [data-chip="path"][data-path="${guide}"]`).click();
      await guideViewer.locator(`[data-markdown-view] [data-chip="path"][data-path="${path}"]`).click({ timeout: 20_000, modifiers: place === 'main' ? ['Meta'] : [] });
      const viewer = (place === 'main' ? run.page.locator('[data-region="main"]') : sideColumn(run.page)).locator(`[data-file-viewer][data-path="${path}"]`);
      await expect(viewer, `${basename(path)} followed, savable`).toHaveAttribute('data-editable', 'true', { timeout: 20_000 });
      return viewer;
    };
    await typeAndSave(run, await follow(beside, 'beside'), beside, 'Saved by this build.');
    await follow(inMain, 'main');
    await expect(mainTabById(run.page, mainTabId), 'the second followed file a main tab, in front').toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
    await expect.poll(() => (existsSync(linksOf(s)) ? Object.values((JSON.parse(readFileSync(linksOf(s), 'utf8')) as { sessions: Record<string, { real: string }[]> }).sessions).flat().map((entry) => entry.real).sort() : []), { timeout: 20_000, message: 'the two links recorded in the profile' }).toEqual([beside, inMain].sort());
    expect(run.maws.consoleErrors()).toEqual([]);
    await s.quit(run);
    await endProfileProcesses(s.userData);
    const links = readFileSync(linksOf(s));
    const saved = readFileSync(beside, 'utf8');
    said.push(`  ${here.label}: ${basename(beside)} followed and saved beside the chat, ${basename(inMain)} followed and a main tab; ${links.length} bytes of link records`);

    // the peer: the main tab its refusal (no older daemon knows a link record), pinned so that it writes; under the
    // session, its Files surface with its tree and no viewer of the file beside the chat
    const old = await s.launch({}, peer.root);
    await s.ready(old.page);
    await mainTabById(old.page, mainTabId).click({ timeout: 20_000 });
    await expect(old.page.locator(`[data-region="main"] [data-file-viewer][data-path="${inMain}"] [data-refusal]`), `${peer.label} refuses the followed file it cannot know`).toContainText(FILES_REFUSED, { timeout: 20_000 });
    await pinTab(old.page, mainTabId);
    await expect.poll(() => pinnedIn((layoutJson(s)['main.tabs'] ?? null) as StoredSets | null), { timeout: 20_000, message: `${peer.label} writes main.tabs with its pin` }).toContain(mainTabId);
    await showSession(old.page, id, `session:${address}`);
    await showTool(old.page, 'Files');
    await expect(toolBody(old.page, 'Files').getByRole('treeitem').first(), `${peer.label}'s Files surface draws its tree`).toBeVisible({ timeout: 20_000 });
    await expect(old.page.locator(`[data-file-viewer][data-path="${beside}"]`), `${peer.label} draws no file beside the chat`).toHaveCount(0);
    expect((await consoleSaid(old.page)).filter((line) => INVALID_LAYOUT.test(line)), `${peer.label} took every layout value as valid`).toEqual([]);
    expect(old.maws.consoleErrors()).toEqual([]);
    await s.quit(old);
    await endProfileProcesses(s.userData);
    expect(readFileSync(linksOf(s)), `${peer.label} left the links file as it was`).toEqual(links);
    expect([readFileSync(beside, 'utf8'), readFileSync(inMain, 'utf8')], `${peer.label} wrote neither file`).toEqual([saved, OUTSIDE_TEXT(basename(inMain))]);
    said.push(`  ${peer.label}: ${basename(inMain)} refused in its main tab and pinned, its Files tree under the session, nothing refused; the links file untouched`);

    // this build again: the main tab reads the file, savable; the one beside the chat shows the saved text and saves again
    const back = await s.launch();
    await s.ready(back.page);
    await mainTabById(back.page, mainTabId).click({ timeout: 20_000 });
    const backMain = back.page.locator(`[data-region="main"] [data-file-viewer][data-path="${inMain}"]`);
    await expect(backMain, 'the main tab of the followed file savable again').toHaveAttribute('data-editable', 'true', { timeout: 20_000 });
    await expect(backMain.locator('[data-path-lead]')).toHaveAccessibleDescription(`Save writes to ${inMain}`);
    await showSession(back.page, id, `session:${address}`);
    await sideTab(sideColumn(back.page), basename(beside)).click({ timeout: 20_000 });
    const backBeside = sideColumn(back.page).locator(`[data-file-viewer][data-path="${beside}"]`);
    await expect(backBeside.locator('.cm-content'), 'the saved text, beside the chat').toContainText('Saved by this build.', { timeout: 20_000 });
    await typeAndSave(back, backBeside, beside, ' And once more after the peer.');
    expect(back.maws.consoleErrors()).toEqual([]);
    await s.quit(back);
    said.push(`  ${here.label} again: ${basename(inMain)} savable in its main tab; ${basename(beside)} saved once more`);
    record(said);
  });
});

// ---- UX wave U6f: another machine's outside file, the peer as that machine (UC-14; condition (g)) ----------------------
// U6f (docs/doperpowers/plans/2026-11-15-ux-wave-U6f-outside-file-another-machine.md, §A, §G) stores nothing on this Mac;
// on the other machine its daemon keeps U6e's grants file, ledger records of the four acts and its log lines, and this
// build's device sends the four acts only to an endpoint that lists `rl2.outside-files`. Its peers are the builds from
// before it, told by a mark in the peer's source (`u6fPeer`: a peer whose src/endpoint/capabilities.ts names
// `rl2.outside-files` has this landing, and the scene skips, saying so): build F (`f1852de3a`), the master every machine
// runs (`2c7044231`), and the gate's ordinary peer.
//   (another machine's outside file, the peer as that machine)  machine B is a private `mawsd` of the peer's build,
//        enrolled in a local org (e2e/support/remote-scene.ts with `b.buildRoot`: the peer's out/ under its own
//        Electron), its session on a replay journal whose reply links a file outside the session's folders; this
//        build's app as A reaches it over RL2. A's entry for B lists no `rl2.outside-files`; File ▸ Open File… is
//        disabled and the Files list's row says to update B; the link opens a tab that says so; B's ledger and log hold
//        no record of any of the four acts; the editor's save of a file inside B's checkout still lands. Nothing in it
//        depends on the two wires differing, so it runs for an equal wire too (`--peer-exact 2c7044231`). It skips,
//        saying so, only for a peer with this landing, or where the rig cannot start the peer's daemon as B.
function u6fPeer(peer: Build): string | null {
  return peerSource(peer, 'src/endpoint/capabilities.ts').includes(`'${OUTSIDE_FILES_CAPABILITY}'`) ? `the peer (wire ${wireOf(peer)}) lists ${OUTSIDE_FILES_CAPABILITY} (its src/endpoint/capabilities.ts): a build from U6f on, which offers the four acts` : null;
}
// A command of B's session through this build's page, addressed to B, whatever it answers
const onMachine = (page: Page, name: string, input: unknown, machine: MachineRef) =>
  page.evaluate(([n, i, m]) => window.maws.invoke(n as never, i as never, m as never), [name, input, machine] as const) as Promise<{ ok: boolean; value?: unknown; error?: { code: string; message: string } }>;
// The names of every act B's services claimed, from B's ledger (`<profile>/spine-ops.jsonl`), and B's log's lines that
// name one of the four acts or record one (decision 10's `[files] outside write:` and `outside choice:`)
function outsideOnPeer(b: { userData: string; log(): string }): { claimed: string[]; lines: string[] } {
  const ledger = join(b.userData, 'spine-ops.jsonl');
  const names = existsSync(ledger)
    ? readFileSync(ledger, 'utf8').split('\n').filter(Boolean).flatMap((line) => {
        try {
          const name = (JSON.parse(line) as { claim?: { name?: unknown } }).claim?.name;
          return typeof name === 'string' ? [name] : [];
        } catch {
          return []; // a torn last line
        }
      })
    : [];
  const four = OUTSIDE_ACTS as readonly string[];
  return { claimed: names, lines: b.log().split('\n').filter((line) => four.some((name) => line.includes(name)) || /\[files\] outside (?:write|choice): /.test(line)) };
}

test('(another machine’s outside file, the peer as that machine) this build’s app reaches a mawsd of the peer’s build as B: Open File… is disabled and says to update B, so does a link outside the folders, nothing of the four acts reaches B, and a save inside B’s checkout lands', async () => {
  const { here, peer } = builds();
  const landed = u6fPeer(peer);
  test.skip(landed !== null, landed ?? '');
  test.setTimeout(480_000);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-xb-u6f-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-xb-u6f-a-'));
  const [checkout, outside, journals, bHome] = ['b-checkout', 'outside', 'journals', 'b-home'].map((name) => join(root, name)) as [string, string, string, string];
  for (const dir of [checkout, outside, journals, bHome]) mkdirSync(dir);
  const notes = join(outside, 'notes.txt');
  const inside = join(checkout, 'inside.txt');
  const NOTES_TEXT = 'An invented note outside the session’s folders.\n';
  const INSIDE_TEXT = 'An invented file inside B’s checkout.\n';
  writeFileSync(notes, NOTES_TEXT);
  writeFileSync(inside, INSIDE_TEXT);
  const journal = new SideJournal('b0c0d0e0-0000-4000-8000-0000000000f8', checkout);
  journal.turn(`They are [the notes outside](${notes}).`);
  const fixture = journal.write(journals, 'b-session');
  const said = [`${here.label} (wire ${wireOf(here)}) as A; ${peer.label} (wire ${wireOf(peer)}) as machine B`];
  let scene: RemoteScene | null = null;
  let a: MawsLaunch | null = null;
  try {
    try {
      scene = await startRemoteScene({
        scratch: join(root, 'scene'),
        aUserData,
        b: {
          root: '/tmp', // the replay writes the session's transcript only into a config home that is its own real path
          buildRoot: peer.root!,
          env: { MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: fixture, DISABLE_AUTOUPDATER: '1', HOME: bHome },
          prepare: ({ claudeConfigDir }) => {
            writeFileSync(join(claudeConfigDir, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [checkout]: { hasTrustDialogAccepted: true } } }));
            writeFileSync(join(claudeConfigDir, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'default' } }));
          },
        },
      });
    } catch (error) {
      test.skip(true, `the rig cannot start ${peer.label}'s mawsd as machine B: ${(error as Error).message.split('\n')[0]}`);
    }
    const { b } = scene!;
    // B's session, started over its machine.sock as its own app's composer starts one (e2e:remote's laneBOpened)
    await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
    const project = await b.request<{ id: string }>('session.projects.add', { directory: checkout });
    const app = (await b.request<{ appSessionId: string }>('session.create', { projectId: project.id, location: null })).appSessionId;
    await b.request('session.intent.patch', { appSessionId: app, patch: { gateway: 'direct' } });
    const started = await b.request<{ status: string }>('session.start', { appSessionId: app, message: { content: 'Where are the notes?', display: 'Where are the notes?' }, options: {} });
    expect(started.status, `B's session starts: ${JSON.stringify(started)}`).not.toBe('needs_trust');
    type Status = { process: string; turn: unknown; engineSessionId: string | null };
    await expect
      .poll(async () => { const st = await b.request<Status>('session.status', { appSessionId: app }).catch(() => null); return st !== null && st.process === 'ready' && st.turn === null; }, { timeout: 60_000, message: `B's session ends its first turn\n${b.log().slice(-4000)}` }) // prettier-ignore
      .toBe(true);
    const engine = (await b.request<Status>('session.status', { appSessionId: app })).engineSessionId ?? journal.sessionId;

    a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene!.devOrgDir(false), MAWS_MACHINE_NAME: 'A' } });
    const { page } = a;
    type Machine = { ref: string; state: string; capabilities?: string[] };
    const machineB = async () => (value(await invoke(page, 'machines.list', undefined)).machines as Machine[]).find((m) => m.ref === b.ref);
    await expect.poll(async () => (await machineB())?.state ?? null, { timeout: 60_000, message: 'A’s link to B comes up over the relay' }).toBe('up');
    await scene!.sminos.list({ engine, app, owners: [scene!.member], project: machineProjectId((await scene!.org.chain()).org, B_NAME), title: 'B’s session of the peer’s build', cwd: checkout });
    type Row = { machine: string; session: string };
    await expect.poll(async () => (value(await invoke(page, 'org.rows', undefined)).rows as Row[]).some((row) => row.machine === b.ref && row.session === app), { timeout: 60_000, message: 'B’s session is a row of A’s' }).toBe(true);
    // its row under B's machine row, opened as a person opens it
    await showProjectList(page);
    const machineRow = sidebarOf(page).locator(`[data-kind="project"][data-tree-id="p:machine:${b.ref}"]`);
    await expect(async () => {
      if ((await machineRow.getAttribute('aria-expanded')) !== 'true') await machineRow.locator('[data-project-line]').click();
      await expect(machineRow).toHaveAttribute('aria-expanded', 'true', { timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    await sidebarOf(page).locator(`[role="treeitem"][data-tree-id="s:${addressOf(b.ref, app)}"]`).click({ timeout: 30_000 });
    const chip = page.locator(`[data-region="main"] [data-chip="path"][data-path="${notes}"]`).first();
    await expect(chip, 'the reply’s link to the file outside, in A’s pane').toBeVisible({ timeout: 60_000 });

    // what A knows of B, and what it offers: nothing of this landing
    const capabilities = (await machineB())?.capabilities ?? null;
    expect(capabilities, 'A knows what B’s endpoint lists').not.toBeNull();
    expect(capabilities, `A’s entry for B lists no ${OUTSIDE_FILES_CAPABILITY}`).not.toContain(OUTSIDE_FILES_CAPABILITY);
    await expect.poll(() => a!.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('file.open')?.enabled ?? null), { message: 'File ▸ Open File… disabled with B’s chat in front' }).toBe(false);
    await openSurface(page, 'Files');
    const files = surface(page, 'files');
    const checkoutRow = files.locator(`[role="treeitem"][data-path="${checkout}"]`);
    await expect(checkoutRow, 'B’s checkout in A’s Files tool').toBeVisible({ timeout: 60_000 });
    await checkoutRow.click({ button: 'right' });
    const openRow = page.locator('[data-files-menu] [data-open-file]');
    // the word cut (N29): the greyed row keeps the menu's keyboard, drawn aria-disabled; its sentence is its description
    // (and its row note on pointing or focus), no longer a system title
    await expect(openRow).toHaveAttribute('aria-disabled', 'true');
    await expect(openRow).not.toHaveAttribute('data-disabled', /.*/);
    await expect(openRow, 'the Files list’s row says to update B').toHaveAccessibleDescription(`Can’t open a file on ${B_NAME} yet. Update MAWS on ${B_NAME} and try again.`);
    await expect(openRow).not.toHaveAttribute('title', /.*/);
    await page.keyboard.press('Escape');
    await chip.click();
    const refusal = sideColumn(page).locator(`[data-file-viewer][data-path="${notes}"] [data-refusal]`);
    await expect(refusal.locator('p').first(), 'the link’s tab says to update B, as it is').toHaveText(`Not opened: update MAWS on ${B_NAME} and try again`, { timeout: 60_000 });
    said.push(`  A: no ${OUTSIDE_FILES_CAPABILITY} for B; Open File… disabled, its row and the link's tab say to update B`);

    // a file inside B's checkout: read and saved as before, the save landing on B's disk
    await expect(async () => {
      if ((await checkoutRow.getAttribute('aria-expanded')) !== 'true') await checkoutRow.click();
      await expect(checkoutRow).toHaveAttribute('aria-expanded', 'true', { timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    await files.locator(`[role="treeitem"][data-path="${inside}"]`).click({ timeout: 60_000 });
    const viewer = sideColumn(page).locator(`[data-file-viewer][data-path="${inside}"]`);
    await expect(viewer, 'the file inside B’s checkout, editable').toHaveAttribute('data-editable', 'true', { timeout: 60_000 });
    await viewer.locator('.cm-content').click();
    await page.keyboard.press('Meta+End');
    await page.keyboard.type('Saved from A.');
    await expect(viewer).toHaveAttribute('data-dirty', 'true');
    await viewer.locator('[data-editor-controls]').getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => readFileSync(inside, 'utf8'), { timeout: 60_000, message: 'the save landed on B' }).toBe(`${INSIDE_TEXT}Saved from A.`);
    await expect(viewer).toHaveAttribute('data-dirty', 'false');
    // and the page's own outside save of the linked file, asked by hand: refused on this Mac, nothing sent
    const asked = await onMachine(page, 'files.writeOutside', { appSessionId: app, path: notes, real: notes, content: 'overwritten', expectedHash: createHash('sha256').update(readFileSync(notes)).digest('hex') }, b.ref);
    expect(asked.ok, `files.writeOutside to B is refused: ${JSON.stringify(asked)}`).toBe(false);
    expect(readFileSync(notes, 'utf8'), 'the file outside is unchanged').toBe(NOTES_TEXT);
    // the ledger read is B's: it holds the save's claim (so a missing or unread file fails here), and none of the four acts
    const there = outsideOnPeer(b);
    expect(there.claimed, 'the save is files.write, claimed by B’s services').toContain('files.write');
    expect(there.claimed.filter((name) => (OUTSIDE_ACTS as readonly string[]).includes(name)), 'B’s ledger holds no claim of the four acts').toEqual([]);
    expect(there.lines, 'and B’s log no line of them').toEqual([]);
    expect(a.consoleErrors()).toEqual([]);
    said.push('  a save inside B’s checkout landed; B’s ledger and log hold nothing of the four acts');
    record(said);
  } finally {
    await a?.cleanup();
    await scene?.stop();
    rmSync(aUserData, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- The question sheet's C6.2 M1: an endpoint older than the `sheet` feed, the peer as that machine -----------------
// C6.2 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md, M1's "the older machine has a case of its
// own") makes this build's device list `rl2.sheet`, with its reader of the attention feed's bodies, and asks nothing of
// the sheet of an endpoint that did not list it: a build from before the `sheet` feed's name closes a channel that names
// it. U6f's case above skips for the peers this needs, so this one is the evidence that the app holds its link to such
// an endpoint. Its peers are the builds whose apps/org-protocol/src/messages.ts names no `sheet` machine feed
// (`sheetFeedPeer`); for one that names it the case skips, saying so. A B the rig cannot start fails it.
//   (the sheet's capability, the peer as that machine)  machine B is a private `mawsd` of the peer's build (e2e/support/
//        remote-scene.ts with `b.buildRoot`), its session holding a pending permission on a replay journal; this build's
//        app as A reaches it over RL2. B's entry in A's roster is `up`, A's Needs attention draws B's permission (the attention
//        feed opened and was read in today's shape), and for 20 s after that the entry's generation does not move, A's
//        main log says no channel was lost or closed by the machine, and B's log gains no line of a refused or failed
//        channel. At M1 it holds the handshake and the reader; from M2 on, that the app asks such an endpoint for no feed
//        it does not know.
function sheetFeedPeer(peer: Build): string | null {
  return /const MACHINE_FEEDS[^\n]*'sheet'/.test(peerSource(peer, 'apps/org-protocol/src/messages.ts')) ? `the peer (wire ${wireOf(peer)}) names the \`sheet\` machine feed (its apps/org-protocol/src/messages.ts): a build from the question sheet's C6.1 on` : null;
}
const SHEET_PEER_SESSION = 'b0c0d0e0-0000-4000-8000-0000000000c6';
const SHEET_PEER_TITLE = 'B’s waiting session of the peer’s build';
const SHEET_PEER_ASK = 'Check the build on B.';
const SHEET_PEER_WORD = 'sheet-peer-asked';

test('(the sheet’s capability, the peer as that machine) this build’s app, which lists rl2.sheet, holds its link to a mawsd of a peer that knows no `sheet` feed: B’s permission is under A’s Needs attention, and for 20 s B’s entry stays up at one generation with no channel lost', async () => {
  const { here, peer } = builds();
  const knows = sheetFeedPeer(peer);
  test.skip(knows !== null, knows ?? '');
  test.setTimeout(480_000);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-xb-c62-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-xb-c62-a-'));
  const [checkout, journals, bHome] = ['b-checkout', 'journals', 'b-home'].map((name) => join(root, name)) as [string, string, string];
  for (const dir of [checkout, journals, bHome]) mkdirSync(dir);
  const journal = new SideJournal(SHEET_PEER_SESSION, checkout);
  journal.permission(journal.prompt(), 'Bash', { command: `echo ${SHEET_PEER_WORD}`, description: 'Print a word' }, SHEET_PEER_WORD); // the replay holds at its `allow`
  const fixture = journal.write(journals, 'b-waiting');
  const said = [`${here.label} (wire ${wireOf(here)}) as A, listing rl2.sheet; ${peer.label} (wire ${wireOf(peer)}) as machine B, whose feeds name no sheet`];
  let scene: RemoteScene | null = null;
  let a: MawsLaunch | null = null;
  try {
    const sc = (scene = await startRemoteScene({
      scratch: join(root, 'scene'),
      aUserData,
      b: {
        root: '/tmp', // the replay writes the session's transcript only into a config home that is its own real path
        buildRoot: peer.root!,
        env: { MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: fixture, DISABLE_AUTOUPDATER: '1', HOME: bHome },
        prepare: ({ claudeConfigDir }) => {
          writeFileSync(join(claudeConfigDir, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [checkout]: { hasTrustDialogAccepted: true } } }));
          writeFileSync(join(claudeConfigDir, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'default' } }));
        },
      },
    }));
    const { b } = sc;
    // B's session, started over its machine.sock as its own app's composer starts one: its first turn asks a permission
    await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
    const project = await b.request<{ id: string }>('session.projects.add', { directory: checkout });
    const app = (await b.request<{ appSessionId: string }>('session.create', { projectId: project.id, location: null })).appSessionId;
    await b.request('session.intent.patch', { appSessionId: app, patch: { gateway: 'direct' } });
    const started = await b.request<{ status: string }>('session.start', { appSessionId: app, message: { content: SHEET_PEER_ASK, display: SHEET_PEER_ASK }, options: {} });
    expect(started.status, `B's session starts: ${JSON.stringify(started)}`).not.toBe('needs_trust');

    const launched = (a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: sc.devOrgDir(false), MAWS_MACHINE_NAME: 'A' } }));
    const { page } = launched;
    type Machine = { ref: string; state: string; generation: number; capabilities?: string[] };
    const machineB = async () => (value(await invoke(page, 'machines.list', undefined)).machines as Machine[]).find((m) => m.ref === b.ref);
    await expect.poll(async () => (await machineB())?.state ?? null, { timeout: 60_000, message: 'A’s link to B comes up over the relay' }).toBe('up');
    expect((await machineB())?.capabilities ?? [], 'B’s endpoint lists no rl2.sheet').not.toContain('rl2.sheet');
    await sc.sminos.list({ engine: SHEET_PEER_SESSION, app, owners: [sc.member], project: machineProjectId((await sc.org.chain()).org, B_NAME), title: SHEET_PEER_TITLE, cwd: checkout });
    // B's permission, under its listed row: the attention feed opened on this channel and its snapshot read
    await showView(page, 'Attention');
    const row = waitingRow(page, addressOf(b.ref, app), 'Needs approval');
    await expect(row, `B’s permission under A’s Needs attention\n${b.log().slice(-3000)}`).toHaveAccessibleName(SHEET_PEER_TITLE, { timeout: 90_000 });
    await expect(row.locator('[data-machine-chip]')).toHaveText(`@${B_NAME}`);
    said.push('  A: B up; B’s permission under Needs attention (the attention feed read in today’s shape)');

    // 20 s on one channel: the generation does not move, the link stays up, and neither side says a channel ended
    const generation = (await machineB())!.generation;
    const aLog = () => ['main.log.1', 'main.log'].map((name) => join(aUserData, 'logs', name)).filter((file) => existsSync(file)).map((file) => readFileSync(file, 'utf8')).join('');
    const [aMark, bMark] = [aLog().length, b.log().length];
    const until = Date.now() + 20_000;
    while (Date.now() < until) {
      const now = await machineB();
      expect(now?.state, 'B’s entry stays up').toBe('up');
      expect(now?.generation, 'B’s entry keeps its generation: no channel was lost and made again').toBe(generation);
      await page.waitForTimeout(2_000);
    }
    const aSaid = aLog().slice(aMark).split('\n').filter((line) => line.includes(b.ref) && /channel was lost|closed the channel|a malformed /.test(line));
    expect(aSaid, 'A’s log: no channel to B lost, closed by B or malformed').toEqual([]);
    const bSaid = b.log().slice(bMark).split('\n').filter((line) => /channel was refused|could not be sent on channel|route failed|malformed/.test(line));
    expect(bSaid, 'B’s log: no channel refused or failed').toEqual([]);
    await expect(row, 'B’s permission still under Needs attention').toBeVisible();
    expect(launched.consoleErrors()).toEqual([]);
    said.push(`  20 s at generation ${generation}: up, no channel lost on either side`);
    record(said);
  } finally {
    await a?.cleanup();
    await scene?.stop();
    rmSync(aUserData, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- The question sheet's C9, Track V, M7: a question's recordings beside a build before them ------------------------
// C9's Track V (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, M7's decisions and Proves; E1, E8, E18, §I6 rows 22
// and 23) adds a question's `videos` to the sheet's model, read through one adapter, and `sheet.file`, which reads a
// recording's bytes for a window of this Mac alone. A build before it copies `videos` through as the record stores them,
// with no `changed`, and serves no `sheet.file`. Its peer is a master commit from before the track's first landing, a
// minor behind (--peer e2fcc4202, wire 3.81); a scene runs only where the peer's wire manifest names no `sheet.file`, and
// is skipped, saying so, where it does: beside such a peer there is no earlier daemon to cross. The record is the pin's
// `two-surfaces` with one question (test/support/sheet-files.ts): a picture and a recording placed in its context, a
// second recording in its list, and their bytes under the record. Every word and path is invented.
//   (a video, on the peer's daemon)        row 22. This build's app on the peer's unit mawsd: the model the peer's
//                                          `sheet.read` answers holds the question's recordings as stored, none with
//                                          `changed`; the card draws the placed picture in its text from the peer's
//                                          `sheet.body`, and the placed recording as its tile, which pressed asks
//                                          `sheet.file` of a service that does not know it and then stands as its name
//                                          and the sentence; the listed one does the same in its row. Nothing refused.
//   (a video, the peer as that machine)    row 23. Machine B is a private `mawsd` of the peer's build holding a session
//                                          MAWS runs on a replay, with the record; this build's app as A reaches it over
//                                          RL2. B's view holds the recordings with no `changed`; A's card, whose host for
//                                          B reads no file, draws each as its name and the sentence and the picture as
//                                          its chip, whose opened row draws its body from B.
// Board ticket 1136 adds the two directions a release also meets, an earlier app and an earlier phone page each reading
// this build, with §I6's rows 24 and 25 as their first scenes. Each runs beside any peer that has the surface it drives,
// and expects the recordings drawn as the peer's own components draw one: as a build before Track V's M6 does (the
// sminos side's rows 9 and 10: no recording drawn, a Markdown image naming one a path link), which a peer carrying
// `sheet.file` on its wire alone (M5) still is, else as M6's components do on a surface that reads no file (its name
// and the sentence).
//   (a video, the peer's app for this build's machine)  row 24. Row 23's two machines the other way round: B is a
//                                          private `mawsd` of this build, A the peer's app. A's reader takes B's view
//                                          whole, `videos` and all; its card draws the question and the picture's chip
//                                          whose row draws its body from B, and a Send from it reaches B's door.
//   (a video, the peer's phone page)       row 25. desk-web built at the peer (its own `build` script, in the peer's
//                                          checkout) is the page the hub serves, which with the machine is this build's
//                                          (apps/desk-web/test/local/endpoint.ts). The session's cards carry both
//                                          recordings; the page draws the question from them, asks the machine for no
//                                          body, and a Send under the passkey reaches the door.
const servesSheetFile = (build: Build) => commandOf(build, 'sheet.file') !== undefined;
const servesSheetFileWhy = (peer: Build) => `the peer (wire ${wireOf(peer)}) names sheet.file in its wire manifest: a build of C9's Track V or later, so no daemon before the question's recordings is crossed; the run of record is --peer e2fcc4202`;
const servesSheetView = (build: Build) => commandOf(build, 'sheet.view') !== undefined;
const servesSheetViewWhy = (peer: Build) => `the peer (wire ${wireOf(peer)}) names no sheet.view in its wire manifest: a build before the question sheet's C6.1 serves no sheet this scene can read`;
const C9_SESSION_TITLE = 'Recordings of a build before';
const CANNOT_SHOW = (name: string) => `${name}${SHEET_WORDS.files.cannotShow}`;
// What either end would log had it refused the other's sheet: the validation's own words (src/shared/ipc/validate.ts)
const SHEET_REFUSED = /invalid (?:input for|output of) sheet\./;
// The recordings of an open question of a model or a view page, as sent
const videosOf = (open: { videos?: Record<string, unknown>[] }[]) => open.flatMap((question) => question.videos ?? []);

test('(a video, on the peer’s daemon) this build’s window on the peer’s unit mawsd: the peer’s model holds the question’s recordings with no `changed`; the card draws the placed picture in its text, and each recording, pressed, as its name and the sentence, sheet.file known to no one there; nothing refused', async () => {
  const { here, peer } = builds();
  test.skip(servesSheetFile(peer), servesSheetFileWhy(peer));
  test.skip(!servesSheetView(peer), servesSheetViewWhy(peer));
  test.skip(UNIT_SKIP !== null, UNIT_SKIP ?? '');
  test.setTimeout(300_000);
  await withScratch('xb-c9-video', async (s) => {
    const said = [`${here.label} (wire ${wireOf(here)}) reads a question's recordings with sheet.file; ${peer.label} (wire ${wireOf(peer)}) names no sheet.file`];
    const home = join(s.root, 'sminos');
    mkdirSync(home);
    seedRecord(home, 'two-surfaces', 'before', s.engineId, (state) => ({ ...state, questions: [placedQuestion(1, 'run.mp4')], nextId: 2 }), placedFiles());
    await withUnit(s, peer, 'xb-c9-video', async (unit) => {
      said.push(`  ${here.label}'s app on ${peer.label}'s unit mawsd, pid ${unit.pid}`);
      const run = await s.launch({ MAWS_HOST_MODE: 'daemon', SMINOS_HOME: home });
      const status = await s.ready(run.page, (st) => st.daemon?.pid === unit.pid, 60_000);
      expect(status.daemon!.build.buildId, `served by ${peer.label}'s mawsd`).toBe(mawsdBuildOf(peer));
      const page = run.page;
      const id = await s.record(page);

      // the peer's model: the question's recordings as the record stores them, with no `changed`; this build's schema took it
      const read = value(await invoke(page, 'sheet.read', { session: s.engineId }));
      const sent = videosOf(read.model?.open ?? []);
      expect(sent.map((video) => video.sha256), 'the peer’s model holds both recordings').toEqual([SHEET_MEDIA.mp4.id, SHEET_MEDIA.webm.id]);
      expect(sent.filter((video) => 'changed' in video), 'none with `changed`').toEqual([]);
      const asked = await invoke(page, 'sheet.file', { session: s.engineId, video: SHEET_MEDIA.mp4.id, offset: 0, length: ATTACHED_PAGE_BYTES });
      expect(asked.ok, `sheet.file of ${peer.label}'s mawsd: ${JSON.stringify(asked)}`).toBe(false);
      said.push(`  sheet.read: ${sent.length} recordings, none with changed; sheet.file answered ${asked.ok ? 'ok' : asked.error.code}`);

      // the card, from the session's waiting row
      await showView(page, 'Attention');
      const row = waitingRow(page, await addressed(page, id));
      await expect(row, `the session's questions wait under Needs attention\n${s.daemonLog().slice(-3000)}`).toBeVisible({ timeout: 60_000 });
      await row.click();
      const card = page.locator('[data-sheet-tool] [data-sheet-question="q1"]');
      await expect(card).toBeVisible({ timeout: 30_000 });
      const context = card.locator('[data-sheet-markdown]');
      const picture = context.locator('[data-attached-as="placed"] img');
      await expect(picture, 'the placed picture, from an address the app made of the peer’s body').toHaveAttribute('src', /^blob:/, { timeout: 20_000 });
      await expect.poll(() => picture.evaluate((image: HTMLImageElement) => [image.complete, image.naturalWidth]), { timeout: 10_000 }).toEqual([true, 160]);
      const tile = context.getByRole('button', { name: SHEET_WORDS.files.play(PLACED.recording) });
      await tile.click();
      await expect(context.locator(`[data-attached-file="${SHEET_MEDIA.mp4.id}"] [data-attached-cannot]`), 'the placed recording, pressed: its name and the sentence').toHaveText(CANNOT_SHOW('run.mp4'), { timeout: 20_000 });
      const listed = card.locator(`[data-sheet-reference="${SHEET_MEDIA.webm.id}"]`);
      await expect(listed.getByRole('button').first()).toContainText(PATHS.recording('run.webm'));
      await listed.getByRole('button').first().click();
      await listed.getByRole('button', { name: SHEET_WORDS.files.play('run.webm') }).click();
      await expect(listed.locator('[data-attached-cannot]'), 'the listed recording, pressed').toHaveText(CANNOT_SHOW('run.webm'), { timeout: 20_000 });
      await expect(card.locator('video'), 'nothing played').toHaveCount(0);

      expect(run.output().split('\n').filter((line) => MAIN_REFUSES.test(line) || SHEET_REFUSED.test(line)), `${here.label}'s main refuses nothing ${peer.label}'s mawsd answered`).toEqual([]);
      expect(s.daemonLog().split('\n').filter((line) => SHEET_REFUSED.test(line)), `${peer.label}'s mawsd refuses nothing ${here.label} sent`).toEqual([]);
      expect(run.maws.consoleErrors()).toEqual([]);
      said.push('  the card: the picture drawn in its text; each recording, pressed, its name and the sentence; nothing refused');
      await s.quit(run);
      record(said);
    }, { SMINOS_HOME: home });
  });
});

const C9_PEER_SESSION = 'b0c0d0e0-0000-4000-8000-0000000000c9';
const C9_PEER_ASK = 'Show me the recordings on B.';
const sheetFeedWhy = (peer: Build) => `the peer (wire ${wireOf(peer)}) names no \`sheet\` machine feed: a build before the question sheet's C6.1 serves no sheet to another Mac`;
// Whether the peer's app reads another Mac's sheet: its device lists `rl2.sheet` among the capabilities it advertises
// (DEVICE_CAPABILITIES, C6.2's M1; C6.1 named the capability there without listing it), or why not
const remoteSheetAppWhy = (peer: Build): string | null => {
  const file = join(peer.root ?? REPO_ROOT, 'src/main/machines/remote/capabilities.ts');
  const listed = existsSync(file) ? /DEVICE_CAPABILITIES\s*=\s*\[([\s\S]*?)\]\s*as const/.exec(readFileSync(file, 'utf8'))?.[1] : undefined;
  return listed?.replace(/\/\/.*$/gm, '').includes("'rl2.sheet'") === true ? null : `the peer's app advertises no rl2.sheet to a machine (DEVICE_CAPABILITIES in its src/main/machines/remote/capabilities.ts): a build before the question sheet's C6.2 draws no other Mac's sheet`;
};
// Whether the peer's sheet components draw a placed file and a recording (C9's M6: src/shared/sheet/placed.ts), which a
// build that only carries a question's recordings on its wire (M5, c73399eb0) does not: it draws them as one before Track V
const drawsRecordings = (peer: Build) => existsSync(join(peer.root ?? REPO_ROOT, 'src/shared/sheet/placed.ts'));
// A word for a shell's single quotes
const shellQuoted = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;

/** Rows 23 and 24's two machines, once A's link to B is up and B's session's question waits. */
interface RecordingsOnB {
  sc: RemoteScene;
  b: RemoteScene['b'];
  app: string; // B's app session, whose engine session is C9_PEER_SESSION
  a: MawsLaunch;
  /** B's door's lines in the session's record (its inbox), as the stand-in appended them. */
  inbox(): { kind: string; id?: string; by: string; picks?: string[] }[];
  /** A's main log, as it stands. */
  aLog(): string;
}

// Machine B, a private `mawsd` of `bBuild` holding a session MAWS runs on a replay, its door the stand-in and its record
// the placed question's, seeded once the session is B's (as remote.spec.ts's case 7 seeds one); A, `aBuild`'s app,
// reaches it over RL2. B's log is attached for a failure; both machines' processes end on every way out.
async function recordingsOnB(bBuild: Build, aBuild: Build, body: (scene: RecordingsOnB) => Promise<void>): Promise<void> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-xb-c9-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-xb-c9-a-'));
  const [checkout, journals, bHome] = ['b-checkout', 'journals', 'b-home'].map((name) => join(root, name)) as [string, string, string];
  for (const dir of [checkout, journals, bHome]) mkdirSync(dir);
  const door = join(root, 'sminos');
  writeFileSync(door, `#!/bin/sh\nexec ${shellQuoted(process.execPath)} ${shellQuoted(FAKE_SMINOS)} "$@"\n`, { mode: 0o755 });
  const journal = new SideJournal(C9_PEER_SESSION, checkout);
  const prompt = journal.prompt();
  journal.reply(prompt, 'The recordings are on your sheet.');
  journal.completed(prompt);
  const fixture = journal.write(journals, 'b-recordings');
  let scene: RemoteScene | null = null;
  let passed = false;
  let a: MawsLaunch | null = null;
  try {
    const sc = (scene = await startRemoteScene({
      scratch: join(root, 'scene'),
      aUserData,
      b: {
        root: '/tmp', // the replay writes the session's transcript only into a config home that is its own real path
        ...(bBuild.root !== undefined && { buildRoot: bBuild.root }),
        env: { MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: fixture, DISABLE_AUTOUPDATER: '1', HOME: bHome, MAWS_SMINOS_CLI: door },
        prepare: ({ claudeConfigDir }) => {
          writeFileSync(join(claudeConfigDir, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [checkout]: { hasTrustDialogAccepted: true } } }));
          writeFileSync(join(claudeConfigDir, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'default' } }));
        },
      },
    }));
    const { b } = sc;
    // B's session, started over its machine.sock as its own app's composer starts one; its first turn ends at once
    await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
    const project = await b.request<{ id: string }>('session.projects.add', { directory: checkout });
    const app = (await b.request<{ appSessionId: string }>('session.create', { projectId: project.id, location: null })).appSessionId;
    await b.request('session.intent.patch', { appSessionId: app, patch: { gateway: 'direct' } });
    const started = await b.request<{ status: string }>('session.start', { appSessionId: app, message: { content: C9_PEER_ASK, display: C9_PEER_ASK }, options: {} });
    expect(started.status, `B's session starts: ${JSON.stringify(started)}`).not.toBe('needs_trust');
    // B's own word: the session's first turn ended under the replay's engine session, and B's index binds it
    type Status = { process: string; turn: unknown; engineSessionId: string | null };
    await expect
      .poll(async () => {
        const status = await b.request<Status>('session.status', { appSessionId: app }).catch(() => null);
        return status !== null && status.process === 'ready' && status.turn === null ? status.engineSessionId : null;
      }, { timeout: 60_000, message: 'B’s session ends its first turn' })
      .toBe(C9_PEER_SESSION);
    await expect.poll(async () => (await b.request<{ sessions: { engineSessionId: string | null }[] }>('session.list', {})).sessions.some((x) => x.engineSessionId === C9_PEER_SESSION), { timeout: 60_000, message: 'B’s index binds the session' }).toBe(true);
    // the record, once the session it is of is B's (as remote.spec.ts's case 7 seeds one), its files' bytes in it
    seedRecord(b.sminosHome, 'two-surfaces', 'before', C9_PEER_SESSION, (state) => ({ ...state, questions: [placedQuestion(1, 'run.mp4')], nextId: 2 }), placedFiles());
    await expect.poll(async () => (await b.request<{ id: string }[]>('attention.list')).map((item) => item.id), { timeout: 60_000, message: 'B’s attention holds the question' }).toContain(`sheet:${C9_PEER_SESSION}:q1`);

    // listed before A starts, so A's first snapshot of B finds the row
    await sc.sminos.list({ engine: C9_PEER_SESSION, app, owners: [sc.member], project: machineProjectId((await sc.org.chain()).org, B_NAME), title: C9_SESSION_TITLE, cwd: checkout });
    const launched = (a = await launchMaws({ userData: aUserData, ...(aBuild.root !== undefined && { root: aBuild.root }), env: { MAWS_DEV_ORG: sc.devOrgDir(false), MAWS_MACHINE_NAME: 'A' } }));
    const { page } = launched;
    type Machine = { ref: string; state: string; capabilities?: string[] };
    const machineB = async () => (value(await invoke(page, 'machines.list', undefined)).machines as Machine[]).find((m) => m.ref === b.ref);
    await expect.poll(async () => (await machineB())?.state ?? null, { timeout: 60_000, message: 'A’s link to B comes up over the relay' }).toBe('up');
    expect((await machineB())?.capabilities ?? [], 'B’s endpoint lists rl2.sheet').toContain('rl2.sheet');
    const inboxFile = join(b.sminosHome, 'sheet', C9_PEER_SESSION, 'inbox.jsonl');
    await body({
      sc,
      b,
      app,
      a: launched,
      inbox: () => (existsSync(inboxFile) ? readFileSync(inboxFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as ReturnType<RecordingsOnB['inbox']>[number]) : []),
      aLog: () => ['main.log.1', 'main.log'].map((name) => join(aUserData, 'logs', name)).filter((file) => existsSync(file)).map((file) => readFileSync(file, 'utf8')).join(''),
    });
    passed = true;
  } finally {
    // each step on its own, so a failed one stops none after it: both machines' processes end whatever came before
    await settle([
      () => (scene !== null && !passed ? test.info().attach('b.log', { body: scene.b.log(), contentType: 'text/plain' }) : undefined), // B's own words, for a failure
      () => a?.cleanup(),
      () => scene?.stop(),
      () => rmSync(aUserData, { recursive: true, force: true }),
      () => rmSync(root, { recursive: true, force: true }),
    ], passed);
  }
}

/**
 * A scene's teardown: every step runs, whatever an earlier one threw. The first step's error is thrown where the scene
 * itself passed (`passed`), and otherwise logged, so the scene's own failure is the one reported.
 */
async function settle(steps: (() => unknown)[], passed: boolean): Promise<void> {
  const errors: unknown[] = [];
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length === 0) return;
  if (passed) throw errors[0];
  for (const error of errors) console.error('[cross-build] a teardown step failed after the scene did:', error);
}

/** The open questions of a sheet.view page, as the reader that took it passed them. */
const viewedQuestions = (viewed: unknown) =>
  (viewed as { value: { items: { part: string; question?: { videos?: Record<string, unknown>[] } }[] } }).value.items.flatMap((item) => (item.part === 'open' && item.question !== undefined ? [item.question] : []));
const viewOf = (page: Page, b: RemoteScene['b']) => page.evaluate(([session, machine]) => window.maws.invoke('sheet.view' as never, { session, page: 0 } as never, machine as never), [C9_PEER_SESSION, b.ref] as const);

test('(a video, the peer as that machine) this build’s app reaches a mawsd of the peer’s build as B: B’s view holds the recordings with no `changed`; A’s card draws each as its name and the sentence and the placed picture as its chip, whose row draws its body from B', async () => {
  const { here, peer } = builds();
  test.skip(servesSheetFile(peer), servesSheetFileWhy(peer));
  test.skip(sheetFeedPeer(peer) === null, sheetFeedWhy(peer));
  test.setTimeout(480_000);
  const said = [`${here.label} (wire ${wireOf(here)}) as A; ${peer.label} (wire ${wireOf(peer)}) as machine B, which names no sheet.file`];
  await recordingsOnB(peer, here, async ({ b, app, a }) => {
    const { page } = a;
    // B's view, as A reads it: the recordings as B's reader copied them, with no `changed`
    const viewed = await viewOf(page, b);
    expect((viewed as { ok: boolean }).ok, `B's sheet.view: ${JSON.stringify(viewed)}`).toBe(true);
    const sent = videosOf(viewedQuestions(viewed));
    expect(sent.map((video) => video.sha256), 'B’s view holds both recordings').toEqual([SHEET_MEDIA.mp4.id, SHEET_MEDIA.webm.id]);
    expect(sent.filter((video) => 'changed' in video), 'none with `changed`').toEqual([]);
    said.push(`  B's view: ${sent.length} recordings, none with changed`);

    // A's card, from B's session's waiting row
    const row = await waitingRowInEither(page, addressOf(b.ref, app));
    await expect(row, `B's question under A's Needs attention\n${b.log().slice(-3000)}`).toBeVisible({ timeout: 90_000 });
    await row.click();
    const card = page.locator('[data-sheet-tool] [data-sheet-question="q1"]');
    await expect(card).toBeVisible({ timeout: 60_000 });
    const context = card.locator('[data-sheet-markdown]');
    await expect(context.locator(`[data-attached-file="${SHEET_MEDIA.mp4.id}"] [data-attached-cannot]`), 'the placed recording: its name and the sentence').toHaveText(CANNOT_SHOW('run.mp4'));
    const chip = context.locator('[data-chip="path"]', { hasText: PLACED.picture });
    await expect(chip, 'the placed picture: its chip').toBeVisible();
    await expect(card.locator('img, video, button[aria-label^="Play"]'), 'nothing drawn from bytes').toHaveCount(0);
    const listed = card.locator(`[data-sheet-reference="${SHEET_MEDIA.webm.id}"]`);
    await listed.getByRole('button').first().click();
    await expect(listed.locator('[data-attached-cannot]'), 'the listed recording, opened').toHaveText(CANNOT_SHOW('run.webm'));
    await chip.click();
    const picture = card.locator(`[data-sheet-reference="${SHEET_MEDIA.picture.id}"] img[data-reference-body="image"]`);
    await expect(picture, `the picture's row, its body from B\n${b.log().slice(-3000)}`).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => picture.evaluate((image: HTMLImageElement) => [image.complete, image.naturalWidth]), { timeout: 10_000 }).toEqual([true, 160]);
    await expect(card.locator('video')).toHaveCount(0);
    expect(b.log().split('\n').filter((line) => SHEET_REFUSED.test(line)), 'B refuses nothing A sent').toEqual([]);
    expect(a.consoleErrors()).toEqual([]);
    said.push('  A: each recording its name and the sentence; the picture its chip, whose row drew its body from B');
  });
  record(said);
});

test('(a video, the peer’s app for this build’s machine) the peer’s app reaches a mawsd of this build as B: it takes B’s view with the recordings, draws the question with each recording as its own build draws one and the picture, whose row draws its body from B, and a Send of it reaches B’s door; nothing refused', async () => {
  const { here, peer } = builds();
  const why = remoteSheetAppWhy(peer);
  test.skip(why !== null, why ?? '');
  test.setTimeout(480_000);
  const knowsRecordings = drawsRecordings(peer);
  const said = [`${peer.label} (wire ${wireOf(peer)}) as A, ${knowsRecordings ? 'a build that knows a recording' : 'a build before the question’s recordings'}; ${here.label} (wire ${wireOf(here)}) as machine B`];
  await recordingsOnB(here, peer, async ({ b, app, a, inbox, aLog }) => {
    const { page } = a;
    // B's view, as the peer's app reads it: taken whole, the recordings in it (the open question is a loose object there)
    const viewed = await viewOf(page, b);
    expect((viewed as { ok: boolean }).ok, `B's sheet.view, read by ${peer.label}'s app: ${JSON.stringify(viewed)}`).toBe(true);
    const sent = videosOf(viewedQuestions(viewed));
    expect(sent.map((video) => video.sha256), 'the view the peer’s app took holds both recordings').toEqual([SHEET_MEDIA.mp4.id, SHEET_MEDIA.webm.id]);
    said.push(`  B's view, taken by ${peer.label}'s app: ${sent.length} recordings`);

    // the peer's card, from B's session's waiting row
    const row = await waitingRowInEither(page, addressOf(b.ref, app));
    await expect(row, `B's question among what waits in the peer's sidebar\n${b.log().slice(-3000)}`).toBeVisible({ timeout: 90_000 });
    await row.click();
    const card = page.locator('[data-sheet-tool] [data-sheet-question="q1"]');
    await expect(card).toBeVisible({ timeout: 60_000 });
    const context = card.locator('[data-sheet-markdown]');
    // the picture in the text: its chip, or a refused link in a build before MAWS issue 1073 (#1076)
    const pictureLink = context.locator('[data-chip="path"], [data-link-refused]', { hasText: PLACED.picture });
    await expect(pictureLink, 'the placed picture: its path link').toBeVisible();
    await expect(card.locator('img, video, button[aria-label^="Play"]'), 'nothing drawn from bytes').toHaveCount(0);
    if (knowsRecordings) {
      // a build from Track V's M6, whose host for another Mac reads no file: each recording its name and the sentence (row 23's)
      await expect(context.locator(`[data-attached-file="${SHEET_MEDIA.mp4.id}"] [data-attached-cannot]`), 'the placed recording: its name and the sentence').toContainText('run.mp4');
      const listed = card.locator(`[data-sheet-reference="${SHEET_MEDIA.webm.id}"]`);
      await listed.getByRole('button').first().click();
      await expect(listed.locator('[data-attached-cannot]'), 'the listed recording, opened').toContainText('run.webm');
      said.push('  the peer: each recording its name and the sentence');
    } else {
      // a build before Track V (the sminos side's rows 9 and 10): no recording drawn; the Markdown image naming the placed
      // one is a path link, its alt text, as that build draws one (a chip, or refused where the window holds no session)
      const link = context.locator('[data-chip="image"], [data-link-refused]', { hasText: PLACED.recording });
      await expect(link, 'the placed recording: its alt text, a path link').toBeVisible();
      await expect(context.locator('[data-attached-file]'), 'nothing of the file part').toHaveCount(0);
      await expect(card.locator(`[data-sheet-reference="${SHEET_MEDIA.mp4.id}"], [data-sheet-reference="${SHEET_MEDIA.webm.id}"]`), 'no recording listed').toHaveCount(0);
      said.push(`  the peer: the placed recording its alt text in a path link (${(await link.getAttribute('data-chip')) === null ? 'refused' : 'a chip'}), the listed one not drawn`);
    }
    // the picture's body from B, through its row: listed in a build before M6, which lists every reference, brought into
    // view by the chip in one from M6 on, which lists no placed file
    const pictureRow = card.locator(`[data-sheet-reference="${SHEET_MEDIA.picture.id}"]`);
    if ((await pictureRow.count()) > 0) await pictureRow.getByRole('button').first().click();
    else await pictureLink.click();
    const picture = pictureRow.locator('img[data-reference-body="image"]');
    await expect(picture, `the picture's row, its body from B\n${b.log().slice(-3000)}`).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => picture.evaluate((image: HTMLImageElement) => [image.complete, image.naturalWidth]), { timeout: 10_000 }).toEqual([true, 160]);
    await expect(card.locator('video')).toHaveCount(0);

    // answered as any question: a Send of it reaches B's door
    const before = inbox().length;
    await card.getByRole('radio', { name: /^Something is off/ }).click();
    await page.locator('[data-sheet-tool]').getByRole('button', { name: SHEET_WORDS.send(1), exact: true }).click();
    await expect.poll(() => inbox().length, { timeout: 60_000, message: `B's inbox holds the answer\n${b.log().slice(-3000)}` }).toBe(before + 1);
    expect(inbox().slice(before).map((line) => [line.kind, line.id, line.by, line.picks])).toEqual([['answer', 'q1', 'maws', ['Something is off']]]);
    await expect(card.getByText(SHEET_WORDS.queued).or(card.getByText(SHEET_WORDS.queuedStopped)), 'the card reads its answer queued').toBeVisible({ timeout: 60_000 });

    expect(aLog().split('\n').filter((line) => MAIN_REFUSES.test(line) || SHEET_REFUSED.test(line)), `${peer.label}'s main refuses nothing B answered`).toEqual([]);
    expect(b.log().split('\n').filter((line) => SHEET_REFUSED.test(line)), `B refuses nothing ${peer.label}'s app sent`).toEqual([]);
    expect(a.consoleErrors()).toEqual([]);
    said.push('  the picture’s row drew its body from B; a Send reached B’s door; nothing refused');
  });
  record(said);
});

// The earlier phone page (board ticket 1136, §I6 row 25): desk-web as the peer built it, its own `build` script run in
// the peer's checkout once a run (gate-peer.sh builds out/ alone there), served as the hub's static assets as the deployed
// hub serves the page (the local runner's DESK_HUB_ASSETS), and paired as cards-sheet.spec.ts pairs it. The hub and the
// machine are this build's: desk-web's harness (apps/desk-web/test/local/endpoint.ts, loaded through Vite's module runner
// as the desk's suites load it). The browser is the desk's: Chrome on a Mac (ci-kit.yml). Served by the hub, not answered
// from disk by the browser's own routing: a page so answered never opened its socket to the hub (run 48034375505).
const sheetCardsPageWhy = (peer: Build): string | null => {
  const client = join(peer.root ?? REPO_ROOT, 'apps/desk-web/src/cards/client.ts');
  return existsSync(client) && readFileSync(client, 'utf8').includes("'rl2.sheet-cards'") ? null : `the peer's phone page lists no rl2.sheet-cards (its apps/desk-web/src/cards/client.ts): a build before the question sheet's C6.3 draws no sheet on its cards`;
};
let peerPageBuilt: { root: string; ms: Promise<number> } | null = null;
/** The peer's desk-web built in its checkout, once a worker: how long it took. Its process group ends on a timeout and with the worker. */
function peerPage(peer: Build): Promise<number> {
  const root = peer.root!;
  if (peerPageBuilt?.root !== root) {
    const started = Date.now();
    const ms = new Promise<number>((done, fail) => {
      const child = spawnChild('pnpm', ['--filter', 'desk-web', 'build'], { cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
      // the whole group, whatever its leader did: a descendant can outlive pnpm
      const stop = () => {
        try {
          process.kill(-child.pid!, 'SIGKILL');
        } catch {
          // the group is gone
        }
      };
      let output = '';
      for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk: Buffer) => (output = (output + String(chunk)).slice(-6000)));
      const timer = setTimeout(stop, 300_000);
      process.once('exit', stop);
      child.once('error', (error) => {
        clearTimeout(timer);
        fail(error);
      });
      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        stop(); // anything of the build still running once pnpm has ended
        process.off('exit', stop);
        if (code === 0) done(Date.now() - started);
        else fail(new Error(`the peer's desk-web build ended ${signal ?? `with ${code}`}:\n${output}`));
      });
    });
    peerPageBuilt = { root, ms };
  }
  return peerPageBuilt.ms;
}
// What the scene asks of the harness's world (apps/desk-web/test/local/endpoint.ts's World), which the e2e project does not compile
interface DeskWorld {
  url: string;
  ref: string;
  sheet: { home: string; asked: string[] };
  sminos: { s: { send(frame: Record<string, unknown>): void } };
  pairing(): Promise<{ code: string; approve(): Promise<void> }>;
  /** The harness's own `web-cards` device, this build's client: a channel to the machine through the hub. */
  phone: { open(): Promise<{ close(reason: string): void }> };
  stop(): Promise<void>;
}
/** A module of desk-web's, through Vite's module runner as the desk's suites load one. */
async function deskModule<T>(path: string): Promise<T> {
  const { runnerImport } = await import('vite');
  return (await runnerImport<T>(join(REPO_ROOT, path), { configFile: false, logLevel: 'error', resolve: { alias: { '@shared': join(REPO_ROOT, 'src/shared'), '@artifacts': join(REPO_ROOT, 'src/artifacts') } } })).module;
}
/** desk-web's harness, its hub serving `assets` (a built desk-web) as the page. */
async function startDeskWorld(assets: string): Promise<DeskWorld> {
  const module = await deskModule<{ startWorld(options: { localhost: boolean }): Promise<DeskWorld> }>('apps/desk-web/test/local/endpoint.ts');
  const was = process.env.DESK_HUB_ASSETS;
  process.env.DESK_HUB_ASSETS = assets; // read by the local runner the world spawns, at its start
  try {
    return await module.startWorld({ localhost: true }); // a passkey's relying party is `localhost`, never an address
  } finally {
    if (was === undefined) delete process.env.DESK_HUB_ASSETS;
    else process.env.DESK_HUB_ASSETS = was;
  }
}
/** A browser on the hub's origin, its page the one the hub serves, paired as the owner's phone. */
async function pairedPage(browser: Browser, world: DeskWorld): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const said: string[] = []; // the page's own words and its sockets, for a link that does not come up
  page.on('console', (message) => said.push(`${message.type()}: ${message.text()}`));
  page.on('websocket', (socket) => {
    said.push(`socket ${socket.url()}`);
    socket.on('close', () => said.push(`closed ${socket.url()}`));
  });
  page.on('requestfailed', (request) => said.push(`failed ${request.url()}: ${request.failure()?.errorText ?? ''}`));
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await page.goto(world.url);
  await expect(page.getByTestId('grid-status'))
    .toContainText('Live', { timeout: 30_000 })
    .catch((error: Error) => {
      throw new Error(`${error.message}\nthe page's last words:\n${said.slice(-30).join('\n')}`);
    });
  const pairing = await world.pairing();
  await page.getByRole('button', { name: 'Device', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Device' });
  await panel.getByLabel('Pairing code').fill(pairing.code);
  await panel.getByRole('button', { name: 'Pair this device' }).click();
  await expect(panel.getByTestId('device-state')).toContainText(/waiting for approval/i, { timeout: 10_000 });
  await pairing.approve();
  await expect(panel.getByTestId('device-state')).toHaveText(/Listed, version \d+/, { timeout: 10_000 });
  await page.keyboard.press('Escape');
  return page;
}
const C9_PAGE_SESSION = '5eed0000-0000-4000-8000-0000000000c9';
const C9_PAGE_PROJECT = 'proj-m8'; // the harness's sminos project (test/endpoint/sub-harness.ts)

test('(a video, the peer’s phone page) the peer’s desk-web, paired to a machine of this build whose cards carry both recordings, draws the question with each recording as its own build draws one and the picture, asks the machine for no body, and a Send under the passkey reaches the door', async () => {
  const { here, peer } = builds();
  const why = sheetCardsPageWhy(peer);
  test.skip(why !== null, why ?? '');
  test.setTimeout(480_000);
  const knowsRecordings = drawsRecordings(peer);
  const said = [`${peer.label}'s phone page (wire ${wireOf(peer)}), ${knowsRecordings ? 'a build that knows a recording' : 'a build before the question’s recordings'}; ${here.label}'s hub and machine (wire ${wireOf(here)})`];
  const built = await peerPage(peer);
  said.push(`  ${peer.label}'s desk-web built in its checkout in ${Math.round(built / 1000)} s`);
  let world: DeskWorld | null = null;
  let browser: Browser | null = null;
  let passed = false;
  try {
    world = await startDeskWorld(join(peer.root!, 'apps/desk-web/dist'));
    seedRecord(world.sheet.home, 'two-surfaces', 'before', C9_PAGE_SESSION, (state) => ({ ...state, questions: [placedQuestion(1, 'run.webm')], nextId: 2 }), placedFiles());
    world.sminos.s.send({ t: 'hello', project: C9_PAGE_PROJECT, name: 'cards', have: {} });
    world.sminos.s.send({ t: 'member', session: C9_PAGE_SESSION, alias: 'recordings', project: C9_PAGE_PROJECT, lane: 'A', state: 'idle', title: C9_SESSION_TITLE, cwd: '/work/m8', launch: 'L-c9', owners: ['@machine'], ownersProof: [], origin: { kind: 'terminal' } });

    // row 25's premise, which a page before Track V draws nothing of: the session's cards, as this build's machine sends
    // them to a subscriber listing what the earlier page lists, carry both recordings. Read by the harness's own device,
    // this build's client, on a channel of its own; where the peer's page lists other sheet capabilities than that
    // device, the endpoint would project the sheet otherwise for it, so the probe is skipped, saying so.
    const lists = (root: string) => /capabilities:\s*(\[[^\]]*\])/.exec(readFileSync(join(root, 'apps/desk-web/src/cards/client.ts'), 'utf8'))?.[1]?.replace(/\s+/g, '') ?? null;
    const [pageLists, deviceLists] = [lists(peer.root!), lists(REPO_ROOT)];
    if (pageLists !== null && pageLists === deviceLists) {
      type SheetBody = { sheet?: { state?: string; page?: { items?: { part: string; question?: { videos?: Record<string, unknown>[] } }[] } } };
      const { subscribeCards } = await deskModule<{ subscribeCards(channel: unknown, session: { lane: 'A'; id: string }, listener: { cards(set: unknown[]): void; ended(reason: string): void; sheet(body: unknown): void }): { close(): void } }>('apps/desk-web/src/cards/client.ts');
      const channel = await world.phone.open();
      try {
        const bodies: SheetBody[] = [];
        const subscription = subscribeCards(channel, { lane: 'A', id: C9_PAGE_SESSION }, { cards: () => {}, ended: () => {}, sheet: (body) => bodies.push(body as SheetBody) });
        const shown = () => bodies.findLast((body) => body.sheet?.state === 'page')?.sheet?.page?.items ?? [];
        const carried = () => videosOf(shown().flatMap((item) => (item.part === 'open' && item.question !== undefined ? [item.question] : []))).map((video) => video.sha256);
        await expect.poll(carried, { timeout: 30_000, message: `the cards this build sends carry both recordings (the last sheet part: ${JSON.stringify(bodies.at(-1) ?? null).slice(0, 2000)})` }).toEqual([SHEET_MEDIA.webm.id, SHEET_MEDIA.mp4.id]);
        subscription.close();
      } finally {
        channel.close('done');
      }
      said.push('  this build’s cards for the session: both recordings');
    } else {
      test.info().annotations.push({ type: 'skipped check', description: `the cards' recordings: the peer's page lists ${pageLists ?? 'nothing readable'} and the harness's device ${deviceLists ?? 'nothing readable'}, so the endpoint would project the sheet otherwise for it` });
      said.push('  this build’s cards for the session: not probed (the peer’s page lists other capabilities)');
    }

    browser = await chromium.launch({ channel: process.env.DESK_E2E_CHANNEL ?? (process.platform === 'darwin' ? 'chrome' : undefined), headless: true });
    const page = await pairedPage(browser, world);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const w = world;
    // a body asked of the machine (`sheet.cardsBody`, a picture's or a recording's hash alike; `sheet.file`, which the
    // endpoint offers no phone and so refuses before the machine, would not be seen here)
    const bodiesAsked = () => w.sheet.asked.filter((name) => name === 'machine sheet.cardsBody' || name === 'machine sheet.file');

    await page.goto(`${world.url}/cards/${encodeURIComponent(world.ref)}/${encodeURIComponent(C9_PAGE_SESSION)}`);
    await expect(page.getByTestId('channel-cards-list')).toHaveAttribute('data-connected', 'true', { timeout: 20_000 });
    const sheet = page.getByTestId('channel-sheet');
    const card = sheet.locator('[data-sheet-question="q1"]');
    await expect(card, 'the question, from this build’s cards').toBeVisible({ timeout: 20_000 });
    const context = card.locator('[data-sheet-markdown]');
    // the picture in the text: its chip, or a refused link in a build before MAWS issue 1073 (#1076)
    await expect(context.locator('[data-chip="path"], [data-link-refused]', { hasText: PLACED.picture }), 'the placed picture: its path link').toBeVisible();
    await expect(card.locator('img, video, iframe, button[aria-label^="Play"]'), 'nothing drawn from bytes').toHaveCount(0);
    if (knowsRecordings) {
      // a page from Track V's M6, whose host reads no file: each recording its name and the sentence (M7's E8)
      await expect(context.locator(`[data-attached-file="${SHEET_MEDIA.webm.id}"] [data-attached-cannot]`), 'the placed recording: its name and the sentence').toContainText('run.webm');
      const listed = card.locator(`[data-sheet-reference="${SHEET_MEDIA.mp4.id}"]`);
      await listed.getByRole('button').first().click();
      await expect(listed.locator('[data-attached-cannot]'), 'the listed recording, opened').toContainText('run.mp4');
      said.push('  the page: each recording its name and the sentence');
    } else {
      // a page before Track V (the sminos side's rows 9 and 10): the placed recording its alt text in a link it refuses, with
      // no destination; the listed one not drawn at all
      const refused = context.locator('[data-link-refused]', { hasText: PLACED.recording });
      await expect(refused, 'the placed recording: its alt text in a refused link').toBeVisible();
      await expect(refused, 'a refused link carries no destination').not.toHaveAttribute('href');
      await expect(context.locator('[data-attached-file]'), 'nothing of the file part').toHaveCount(0);
      await expect(card.locator(`[data-sheet-reference="${SHEET_MEDIA.mp4.id}"], [data-sheet-reference="${SHEET_MEDIA.webm.id}"]`), 'no recording listed').toHaveCount(0);
      said.push('  the page: the placed recording its alt text in a refused link, the listed one not drawn');
    }
    expect(bodiesAsked(), 'no body asked of the machine: nothing opened, and no recording read').toEqual([]);

    // answered as any question: a Send under the passkey reaches the door
    const inboxFile = join(world.sheet.home, 'sheet', C9_PAGE_SESSION, 'inbox.jsonl');
    const inbox = () => (existsSync(inboxFile) ? readFileSync(inboxFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as { kind: string; id?: string; by: string; picks?: string[] }) : []);
    const before = inbox().length;
    await card.getByRole('radio', { name: /^Something is off/ }).click();
    await sheet.locator('[data-sheet-foot]').getByRole('button', { name: SHEET_WORDS.send(1), exact: true }).click();
    await expect.poll(() => inbox().length, { timeout: 30_000, message: 'the door holds the answer' }).toBe(before + 1);
    expect(inbox().slice(before).map((line) => [line.kind, line.id, line.by, line.picks])).toEqual([['answer', 'q1', 'desk', ['Something is off']]]);
    await expect(card.getByText(SHEET_WORDS.queued), 'the card reads its answer queued').toBeVisible({ timeout: 20_000 });
    expect(errors, 'the page threw nothing').toEqual([]);
    said.push('  a Send under the passkey reached the door; nothing thrown');
    record(said);
    passed = true;
  } finally {
    await settle([() => browser?.close(), () => world?.stop()], passed); // the browser, the hub's process group and the machine
  }
});

// ---- UX wave U3b (docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, M6): a command's output -----
// The engine writes a slash command's output as an assistant frame with `local_command_source` and, from 2.1.322, the
// run it made (`local_command_run`); a build from U3 on maps it to the person's line of class `command` (its
// normalizer's `commandOutput`), and U3b's event carries the run in a `command` entry. A build before U3 (build F) draws
// it as the model's answer. Whichever build's engine host reads the frames makes the window's events: at a handover (both
// builds list `host.holder`) the attacher's host adopts the session and folds the whole journal itself, so the entry is
// never sent across the builds on one profile; without one the keeper's host serves the other build's app. The scene
// keeps a session whose journal holds a `/rename` and its output (u3-commands-r1, seq 198 to 208, inside C3's permission
// round trip), crosses each way and reads the row the attacher's window draws: one row of the output, of the kind that
// host's build makes, drawn by the attacher's build (U3b's light line, or the earlier "Command output" card), nothing
// refused and no gap. Where both builds hand over (this tree, build G and build F all list `host.holder`), the window's
// build is the reading build, so this build's entry never reaches an older window here: what an older reader does with it
// is held by acceptance 14's unit cases (src/shared/graph/arrival-builds.test.ts). The recorded rows are the probe's own,
// with the scene's name for the session in place of the recorded one.
const COMMAND_ROWS = { fixture: 'spikes/protocol-probe/fixtures/uxwave/u3-commands-r1.jsonl', from: 198, to: 208, named: 'uxw renamed' };
const COMMAND = '/rename crossing check';
const COMMAND_OUTPUT = 'Session renamed to: crossing check';
const sourceHas = (build: Build, file: string, text: string) => {
  const path = join(build.root ?? REPO_ROOT, file);
  return existsSync(path) && readFileSync(path, 'utf8').includes(text);
};
// What the peer knows, read from its source; this build's side is pinned, not read: its host reads the frame as a
// command's output and its window draws U3b's light line, so losing either fails the scene rather than changing it
const readsCommandOutput = (build: Build) => build.root === undefined || sourceHas(build, 'src/engine-host/normalizer.ts', 'commandOutput('); // UX wave U3's class `command`
const drawsLightLine = (build: Build) => build.root === undefined || sourceHas(build, 'src/renderer/src/transcript/view/rows/LocalCommand.tsx', 'transcript-command-output'); // U3b's line
const takesStubEngine = (build: Build) => sourceHas(build, 'src/engine-host/binary-info.ts', 'MAWS_E2E_ENGINE_BIN');

// C3's permission round trip with the recorded `/rename` turn ahead of its prompt, written into the scratch: the rows
// carry the round trip's session id and its init (the recorded turn's own init names the probe's folder), the name is
// the scene's, and the seqs run on. The stub holds at the command's `out` row until the app sends a user frame, plays the
// command's rows, then holds at the prompt.
function commandJournal(dir: string): string {
  const read = (fixture: string) => readFileSync(join(REPO_ROOT, fixture), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as JournalRow);
  const rows = read(PERMISSION);
  const init = rows.find((r) => r.direction === 'in' && r.frame.type === 'system' && r.frame.subtype === 'init')!;
  const sessionId = init.frame.session_id as string;
  const recorded = read(COMMAND_ROWS.fixture).filter((r) => r.seq >= COMMAND_ROWS.from && r.seq <= COMMAND_ROWS.to && r.direction !== 'meta');
  const recordedId = recorded.find((r) => typeof r.frame.session_id === 'string')!.frame.session_id as string;
  const prompt = rows.findIndex((r) => r.direction === 'out' && r.frame.type === 'user');
  const command = recorded.map((r) =>
    r.direction === 'in' && r.frame.type === 'system' && r.frame.subtype === 'init'
      ? { ...init, at: rows[prompt]!.at }
      : ({ ...JSON.parse(JSON.stringify(r).replaceAll(recordedId, sessionId).replaceAll(COMMAND_ROWS.named, COMMAND.slice('/rename '.length))), at: rows[prompt]!.at } as JournalRow),
  );
  const path = join(dir, 'command-output.jsonl');
  writeFileSync(path, [...rows.slice(0, prompt), ...command, ...rows.slice(prompt)].map((r, i) => JSON.stringify({ ...r, seq: i + 1 })).join('\n') + '\n');
  return path;
}

test('(a command’s output, both ways) a session kept with a slash command’s output in its journal shows the output once in the other build’s window, as the row the reading build makes', async () => {
  test.setTimeout(480_000);
  const { here, peer } = builds();
  test.skip(!takesStubEngine(peer), `the peer (wire ${wireOf(peer)}) names no MAWS_E2E_ENGINE_BIN in its src/engine-host/binary-info.ts: a session it keeps cannot run on the stub engine`);
  for (const [keeper, attacher] of [[here, peer], [peer, here]] as const) {
    await withScratch(`xb-command-${keeper === here ? 'here' : 'peer'}`, async (s) => {
      const handover = holds(keeper) && holds(attacher);
      const reader = handover ? attacher : keeper; // the build whose engine host reads the frames
      const said: string[] = [`${keeper.label} (wire ${wireOf(keeper)}) keeps a session whose turn ran ${COMMAND}; ${attacher.label} (wire ${wireOf(attacher)}) shows it; ${reader.label}'s engine host reads the frames${handover ? ' (the handover)' : ''}`];
      const stub = s.useStub({ rowMs: Number(ROW_MS) });

      // the keeper: the command's turn played to its end, then the app quits and the session is kept
      const first = await s.launch({ MAWS_E2E_QUIT_ANSWER: 'keep' }, keeper.root);
      await s.ready(first.page);
      const id = await s.record(first.page);
      const input = fitTo(commandOf(keeper, 'session.launch')!.input, { spec: stubSpec(stub, id, commandJournal(s.root), { cwd: s.repo }) });
      expect(value(await invoke(first.page, 'session.launch', input as CommandInput<'session.launch'>))).toMatchObject({ status: 'launching' });
      await expect.poll(async () => (await statusOf(first.page, id)).process, { timeout: 30_000 }).toBe('ready');
      value(await invoke(first.page, 'session.send', { appSessionId: id, content: COMMAND }));
      await expect.poll(async () => JSON.stringify(await eventsOf(first.page, id)).includes(COMMAND_OUTPUT), { timeout: 60_000, message: 'the output reached the keeper’s events' }).toBe(true);
      await turnEnded(first.page, id);
      expect(first.maws.consoleErrors()).toEqual([]);
      await s.quit(first);

      // the attacher: served the kept session, its window shows the output once
      const second = await launchServed(s, id, attacher.root);
      await showSession(second.page, id, `session:${await addressed(second.page, id)}`);
      const transcript = second.page.locator('[data-region="main"] [data-transcript-scroller]');
      const row = transcript.locator('.transcript-row[data-kind]').filter({ hasText: COMMAND_OUTPUT });
      await expect(row, 'one row of the output').toHaveCount(1, { timeout: 20_000 });
      const kind = await row.getAttribute('data-kind');
      if (readsCommandOutput(reader)) {
        expect(kind, `${reader.label} reads the frame as a command’s output`).toBe('local_command');
        if (drawsLightLine(attacher)) await expect(row.locator('.transcript-command-output'), `${attacher.label} draws the light line`).toHaveText(COMMAND_OUTPUT);
        else await expect(row, `${attacher.label} draws its card`).toContainText('Command output');
      } else expect(kind, `${reader.label} reads the frame as the model’s answer`).toBe('assistant_text');
      await expect(transcript.locator('.transcript-row[data-kind="gap"]'), 'no gap').toHaveCount(0);
      expect(second.output().split('\n').filter((l) => MAIN_REFUSES.test(l)), `${attacher.label}'s main refuses nothing`).toEqual([]);
      expect(s.log().split('\n').filter((l) => HOST_REFUSES.test(l)), 'no engine host refuses what the other build sent').toEqual([]);
      const dropped = [...first.output().split('\n'), ...second.output().split('\n'), ...s.log().split('\n'), ...s.daemonLog().split('\n')].filter((l) => DROPPED.test(l));
      said.push(`  ${attacher.label}'s window: one ${kind} row${kind === 'local_command' ? (drawsLightLine(attacher) ? ', the light line' : ', the "Command output" card') : ''}`, dropped.length === 0 ? '  dropped: nothing, at either end' : `  dropped (the tolerant reader): ${dropped.map((l) => l.trim()).join(' | ')}`);
      expect(second.maws.consoleErrors()).toEqual([]);
      await s.quit(second);
      record(said);
    });
  }
});

// ---- UX wave U6b-2: a file frame across builds (UC-14; B13) -----------------------------------------------------------
// U6b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md, Interfaces §B, M6 decision 3) stores nothing and
// adds `raw` to `files.read`'s input and `identity` to its answer. This build's main draws a PDF, an HTML page, a video or
// a sound in its frame from raw reads of this Mac's daemon; a daemon of an older build drops the key it does not know and
// answers the plain read, with no identity, so main serves nothing and the tab shows the row with the sentence for a
// service that cannot serve it. Each build's mawsd runs as the profile's unit (a LaunchAgent, which the other build's app
// leaves as it is), as in (update, render). One scene, both ways, with a peer from before this landing (its `files.read`
// knows no `raw`); a direction that cannot run against a peer is not counted (C2), and a run in which the first half was
// skipped is not a run of record:
//   (file frame, both ways)  this build's app on the peer's unit mawsd opens a PDF of the session's folder from Files'
//                            tree: its row, the sentence for a service that cannot serve it and Open externally, no
//                            frame; Open externally reaches the open seam through the peer's mawsd; neither main's log nor
//                            the peer's mawsd's holds a refusal of the read. This build again, on its own mawsd: the tab
//                            shown again draws the PDF. Then the peer's app on this build's unit mawsd opens the same PDF:
//                            its row, as it always drew it, Open externally reaching the seam, and no refusal. Where this
//                            build's mawsd refuses the peer's app (one from before O4), that half says it is not run.
const knowsRaw = (build: Build) => (commandOf(build, 'files.read')?.input as { properties?: Record<string, unknown> } | undefined)?.properties?.raw !== undefined;
const knowsRawWhy = (peer: Build) => `the peer (wire ${wireOf(peer)}) knows files.read's raw: a daemon of this landing or later serves a frame; the runs of record have build F and build M as the peer, --peer-exact f1852de3a and 2c7044231`;
const OLDER_SERVICE = 'This file can’t be shown here yet.'; // this build's row (tools/code/copy.ts; the word cut, N15)
const PEER_ROW = 'PDF files open outside MAWS'; // the row of both peers (tools/code/copy.ts at f1852de3a and at 2c7044231)
// What either end would log had it refused the other's read: the validation's own words (src/shared/ipc/validate.ts)
const READ_REFUSED = /invalid (?:input for|output of) files\.read/;

test('(file frame, both ways) this build’s window on the peer’s unit mawsd draws a PDF’s row with the sentence for a service that cannot serve it, no frame, and nothing refused; on its own mawsd the PDF is drawn; the peer’s app on this build’s unit mawsd draws its row as it always did', async () => {
  const { here, peer } = builds();
  test.skip(knowsRaw(peer), knowsRawWhy(peer));
  test.skip(UNIT_SKIP !== null, UNIT_SKIP ?? '');
  test.setTimeout(360_000);
  await withScratch('xb-file-frame', async (s) => {
    const said = [`${here.label} (wire ${wireOf(here)}) asks files.read with raw to draw a framed file; ${peer.label} (wire ${wireOf(peer)}) knows no raw`];
    const pdf = join(s.repo, 'report.pdf');
    writeFileSync(pdf, minimalPdf());
    const openLog = join(s.root, 'open.log');
    // the open seam's lines, less the file frames' own (`frame-decision`, `frame-entry`), which share its log
    const opened = () => (existsSync(openLog) ? readFileSync(openLog, 'utf8').split('\n') : []).filter((line) => line !== '' && !line.startsWith('frame-'));
    const refusals = (text: string) => text.split('\n').filter((line) => READ_REFUSED.test(line) || MAIN_REFUSES.test(line));
    let id = '' as AppSessionId;
    let address = '';

    // the first half: this build's app on the peer's unit mawsd
    await withUnit(s, peer, 'xb-file-frame-peer', async (unit) => {
      said.push(`  ${here.label}'s app on ${peer.label}'s unit mawsd (wire ${wireOf(peer)}), pid ${unit.pid}`);
      const run = await s.launch({ MAWS_HOST_MODE: 'daemon', MAWS_E2E_OPEN_LOG: openLog });
      await s.ready(run.page, (st) => st.daemon?.pid === unit.pid, 60_000);
      expect(run.output(), 'the build check leaves a unit of another bundle as it is').toContain('its unit runs another bundle, so it is left as it is');
      id = await s.record(run.page);
      address = await addressed(run.page, id);
      await showSession(run.page, id, `session:${address}`);
      await openSurface(run.page, 'Files');
      await treeRow(run.page, 'report.pdf').click({ timeout: 20_000 });
      const viewer = sideColumn(run.page).locator(`[data-file-viewer][data-path="${pdf}"]`);
      await expect(viewer, 'a framed file, beside the chat').toHaveAttribute('data-kind', 'frame', { timeout: 20_000 });
      await expect(viewer, 'its row, no frame').toHaveAttribute('data-frame', 'row', { timeout: 20_000 });
      const row = viewer.locator('[data-external-row]');
      await expect(row.getByText(OLDER_SERVICE, { exact: true })).toBeVisible();
      await expect(viewer.locator('iframe, video, audio'), 'nothing drawn in a frame').toHaveCount(0);
      await row.getByRole('button', { name: 'Open externally', exact: true }).click();
      await expect.poll(opened, { timeout: 20_000, message: `${peer.label}'s mawsd hands the PDF to the open seam` }).toEqual([pdf]);
      expect(refusals(run.output()), `${here.label}'s main refuses nothing ${peer.label}'s mawsd answered`).toEqual([]);
      expect(s.daemonLog().split('\n').filter((line) => READ_REFUSED.test(line)), `${peer.label}'s mawsd refuses no read ${here.label} sent`).toEqual([]);
      expect(run.maws.consoleErrors()).toEqual([]);
      said.push(`  the row: "${OLDER_SERVICE}" with Open externally, which reached the seam; no refusal in either log; ${s.daemonLog().split('\n').filter((line) => DROPPED.test(line)).length} dropped-field lines in the mawsd log`);
      await s.quit(run);
    }, { MAWS_E2E_OPEN_LOG: openLog });
    await endProfileProcesses(s.userData);

    // this build again, on its own mawsd: the tab, shown again, draws the PDF
    const back = await s.launch({ MAWS_HOST_MODE: 'daemon', MAWS_E2E_OPEN_LOG: openLog });
    await s.ready(back.page, (st) => st.daemon !== null, 60_000);
    await showSession(back.page, id, `session:${address}`); // the column as it was left, the PDF's tab in it
    await sideTab(sideColumn(back.page), 'report.pdf').click({ timeout: 20_000 });
    const drawn = sideColumn(back.page).locator(`[data-file-viewer][data-path="${pdf}"]`);
    await expect(drawn, 'drawn once a daemon of this build serves').toHaveAttribute('data-frame', 'pdf', { timeout: 30_000 });
    await expect(drawn.locator('[data-artifact-frame="pdf"]')).toHaveAttribute('src', /^maws-artifact:\/\/[0-9a-f]{32}\/report\.pdf#toolbar=0&navpanes=0$/);
    await expect.poll(() => markPixels(back.maws.app, back.page, drawn.locator('[data-artifact-frame="pdf"]')), { timeout: 15_000, message: 'the page drawn: its black square' }).toBeGreaterThan(2_000);
    expect(back.maws.consoleErrors()).toEqual([]);
    await s.quit(back);
    await endProfileProcesses(s.userData);
    said.push(`  ${here.label} again, on its own mawsd: the tab shown again draws the PDF`);

    // the second half: the peer's app on this build's unit mawsd
    if (!appObeysConnectors(peer)) {
      const why = `not run: ${here.label}'s mawsd refuses an app from before O4 (${peer.label}, wire ${wireOf(peer)}); held by service.test.ts "a plain read's answer is what it was" and files.test.ts "an answer with identity is read by a reader that does not know it as the answer without it"`;
      test.info().annotations.push({ type: 'skipped check', description: `the second half, ${why}` });
      said.push(`  the second half ${why}`);
      record(said);
      return;
    }
    await withUnit(s, here, 'xb-file-frame-here', async (unit) => {
      said.push(`  ${peer.label}'s app on ${here.label}'s unit mawsd (wire ${wireOf(here)}), pid ${unit.pid}`);
      const old = await s.launch({ MAWS_HOST_MODE: 'daemon', MAWS_E2E_OPEN_LOG: openLog }, peer.root);
      await s.ready(old.page, (st) => st.daemon?.pid === unit.pid, 60_000);
      expect(old.output(), 'the peer’s build check leaves a unit of another bundle as it is').toContain('its unit runs another bundle, so it is left as it is');
      await showSession(old.page, id, `session:${address}`);
      await showTool(old.page, 'Files');
      await namedRow(toolBody(old.page, 'Files'), 'report.pdf').click({ timeout: 20_000 }); // UX wave U6b-3a: a name with its state allowed
      const row = old.page.locator(`[data-file-viewer][data-path="${pdf}"] [data-external-row]`);
      await expect(row, `${peer.label}'s row, as it always drew it`).toContainText(PEER_ROW, { timeout: 20_000 });
      await expect(old.page.locator('iframe[src^="maws-artifact:"]'), `${peer.label} frames no file`).toHaveCount(0);
      const before = opened().length;
      await row.getByRole('button', { name: 'Open externally', exact: true }).click();
      await expect.poll(() => opened().slice(before), { timeout: 20_000, message: `${here.label}'s mawsd hands the PDF to the open seam` }).toEqual([pdf]);
      expect(refusals(old.output()), `${peer.label}'s main refuses nothing ${here.label}'s mawsd answered`).toEqual([]);
      expect(s.daemonLog().split('\n').filter((line) => READ_REFUSED.test(line)), `${here.label}'s mawsd refuses no read ${peer.label} sent`).toEqual([]);
      expect(old.maws.consoleErrors()).toEqual([]);
      said.push(`  ${peer.label}'s row: "${PEER_ROW}" with Open externally, which reached the seam; no refusal in either log`);
      await s.quit(old);
    }, { MAWS_E2E_OPEN_LOG: openLog });
    record(said);
  });
});

// ---- UX wave U5b: the git reads, the acting pane and a commit's comment, the two older builds (UC-14) -----------------
// U5b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U5b-review-source-control.md, §K and M11) stores no new form: Review's
// and Source control's view state stays in the window's memory. What crosses is what it sends: the three git reads
// (`git.branchCommits`, `git.commitDiff`, `git.changesSince`), which a daemon before them does not serve; the ten
// `scm.*` commands, which this build's window no longer sends and its daemon still serves; and a comment on a commit's
// line, whose anchor carries `commit`, a key the older builds' strict anchor schema refuses: whole in a message's words
// and tag, which every build reads as text, and without `commit` and `path` in a side thread's lineage (`lineageAnchor`),
// which their daemons hold to that schema. Its peers are build F (`f1852de3a`) and master at its parent pin
// (`2c7044231`), the runs of record `--peer-exact f1852de3a` and `--peer-exact 2c7044231`; every scene holds against
// both. Each is guarded by a probe of the peer's source alone, never by its wire, so it runs in the equal-wire mode as
// well. A scene that puts one build's app on the other's daemon runs that daemon as the profile's unit (`withUnit`: a
// private daemon of another build is restarted at the app's first status read) and asserts which build serves, by
// `daemon.status`'s `build.buildId` against that build's out/main/mawsd.js, before anything else.
//   (reads, on the peer's daemon)          run while the peer's src/shared/ipc/names/git.ts names no
//                                          `git.branchCommits`. This build's app on the peer's unit: Source control draws
//                                          Where, Uncommitted and the Pull request part (the folder is not trusted, so the
//                                          part's sentence stands whatever GitHub CLI the Mac has), and Commits reads
//                                          "Commits unavailable: this Mac’s MAWS service is older than this window" with
//                                          no refresh control and no row; Review's Uncommitted lists the repository's two
//                                          files, the new one "Untracked" with no count, and "This branch" is disabled
//                                          with its title.
//   (source control, from the peer)        run while the peer has src/renderer/src/tools/scm/CommitForm.tsx. The peer's
//                                          app on this build's unit: its acting pane, by its own locators (a group's
//                                          `data-scm-row`, the row's Stage, the commit form), stages one file and commits
//                                          it, and the repository's HEAD moved: the commands stay served. The scene that
//                                          drives build F's pane against this build's daemon, (build F's app, unit
//                                          mawsd), stays as it is.
//   (a commit's comment, to the peer)      run while the peer's src/shared/anchor/anchor.ts names no `commit` in its
//                                          anchor schema: the key its tag reader and its lineage refuse. A session's
//                                          transcript holds a comment on a commit's line, its text written by this build's
//                                          `commentsMessage`; the peer, on its own daemon, draws the message's words with
//                                          the full hash and no anchor chip. From ticket 733a the quoted line stands in a
//                                          pasted segment, which the peer draws as a paste's chip that opens to the line.
//   (a commit's side thread, to the peer)  the same probe. This build, on its own daemon, opens a commit from Source
//                                          control in Review, comments on a line with "Send to main" unticked, and the
//                                          side thread starts on the replay, its first message the tag with the hash.
//                                          Then the peer's daemon, the profile's unit, answers `session.list` (the list
//                                          loads and holds the child) and `session.get` for the child (its lineage as this
//                                          build stored it, with no `commit` and no `path`), and the peer's app over it
//                                          opens the parent and draws its side-thread row: the case a transcript alone
//                                          does not prove.
const sourceOf = (build: Build, path: string) => {
  const file = join(build.root ?? REPO_ROOT, path);
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
};
const servesGitReads = (build: Build) => sourceOf(build, 'src/shared/ipc/names/git.ts')?.includes("'git.branchCommits'") ?? false;
const servesGitReadsWhy = (peer: Build) => `the peer (wire ${wireOf(peer)}) names git.branchCommits in its src/shared/ipc/names/git.ts: its daemon serves the reads; U5b-2's runs of record are --peer-exact f1852de3a and 2c7044231`;
const hasActingPane = (build: Build) => existsSync(join(build.root ?? REPO_ROOT, 'src/renderer/src/tools/scm/CommitForm.tsx'));
const hasActingPaneWhy = (peer: Build) => `the peer (wire ${wireOf(peer)}) has no src/renderer/src/tools/scm/CommitForm.tsx: its window sends no scm.* command; U5b-2's runs of record are --peer-exact f1852de3a and 2c7044231`;
const knowsCommitAnchor = (build: Build) => /^\s*commit:/m.test(sourceOf(build, 'src/shared/anchor/anchor.ts') ?? '');
const knowsCommitAnchorWhy = (peer: Build) => `the peer (wire ${wireOf(peer)}) names commit in its src/shared/anchor/anchor.ts: it reads a commit's anchor as this build does; U5b-2's runs of record are --peer-exact f1852de3a and 2c7044231`;
// A build's `mawsd` as `daemon.status` names it: 16 hex of the SHA-1 of its out/main/mawsd.js (src/shared/ipc/schema/daemon.ts)
const mawsdBuildOf = (build: Build) => createHash('sha1').update(readFileSync(join(build.root ?? REPO_ROOT, 'out', 'main', 'mawsd.js'))).digest('hex').slice(0, 16);
const U5B_APP = 'src/app.ts';
const U5B_LINES = Array.from({ length: 8 }, (_, i) => `export const v${i + 1} = ${i + 1};`);
const U5B_CHANGED = 'export const v3 = sumOf([1, 2]);'; // line 3 as the second commit has it
const U5B_SUBJECT = 'An invented change to v3';
const U5B_COMMENT = 'Why does v3 call sumOf here?';
const U5B_PEER_COMMIT = 'An invented commit made by the peer’s pane';
const U5B_PARENT = 'e5b20000-0000-4000-8000-000000000001'; // the engine ids the replay pins: the parent, its side thread
const U5B_CHILD = 'e5b20000-0000-4000-8000-000000000002';
const U5B_FIRST_PROMPT = 'Read src/app.ts and say what v3 holds.';
const U5B_FIRST_REPLY = 'v3 holds the sum of a short list.';
const U5B_THREAD_REPLY = 'sumOf keeps v3 in step with the list it names.';
const COMMITS_OLDER = 'Unavailable: this Mac’s MAWS service is older than this window'; // tools/scm/copy.ts, commitsOlder(null) (the word cut, N68)
const BRANCH_NEEDS_READS = 'This branch needs a newer MAWS on this Mac'; // tools/code/copy.ts, branchNeedsReads(null) (the word cut)
const PR_UNTRUSTED = 'Trust this folder to see PR state'; // panel/copy.ts, SUMMARY_COPY.prUntrusted

// The scratch's repository made a git repository on `main` with its own identity, no signing and no hooks: src/app.ts
// and notes.txt in a first commit, line 3 of src/app.ts changed in a second; answers the second's full hash
function u5bRepo(s: Scratch): string {
  mkdirSync(join(s.repo, 'src'), { recursive: true });
  mkdirSync(join(s.root, 'no-hooks'));
  writeFileSync(join(s.repo, U5B_APP), `${U5B_LINES.join('\n')}\n`);
  writeFileSync(join(s.repo, 'notes.txt'), 'notes\n');
  gitAt(s.repo, 'init', '-q');
  const config: [string, string][] = [['user.name', 'MAWS Fixture'], ['user.email', 'fixture@maws.invalid'], ['commit.gpgsign', 'false'], ['core.hooksPath', join(s.root, 'no-hooks')]];
  for (const [key, value] of config) gitAt(s.repo, 'config', key, value);
  gitAt(s.repo, 'add', '-A');
  gitAt(s.repo, 'commit', '-q', '-m', 'An invented first commit');
  writeFileSync(join(s.repo, U5B_APP), `${U5B_LINES.map((line, i) => (i === 2 ? U5B_CHANGED : line)).join('\n')}\n`);
  gitAt(s.repo, 'commit', '-q', '-am', U5B_SUBJECT);
  return gitAt(s.repo, 'rev-parse', 'HEAD').trim();
}
// The anchor Review makes for a new line of a commit's diff (`commitLineAnchor`, src/renderer/src/tools/code/anchor/anchor.ts)
const commitAnchor = (path: string, line: number, commit: string): Anchor => ({ kind: 'file-line', locator: `${path}#L${line}@${commit}`, label: `${basename(path)}:${line} · ${commit.slice(0, 7)}`, path, line, side: 'new', commit });
// The add control the diff library draws on a new line of Review while the line is hovered, pressed; answers the card
async function commentOnCommitLine(review: Locator, path: string, line: number, label: string): Promise<Locator> {
  const body = review.locator(`[data-review-file="${path}"] [data-review-body]`);
  const numbered = `[data-line-new-num="${line}"]`;
  const row = body.locator('tr').filter({ has: review.page().locator(numbered) }).first();
  await clickRevealed(body.locator(numbered).first(), row.locator('[data-add-widget="new"] button'));
  const card = review.getByRole('dialog', { name: `Comment on ${label}` });
  await expect(card).toBeVisible();
  return card;
}
// A new chat in the repository's project, its route direct (the replay's `get_status` answers a direct session, so its
// side thread is direct too), started with its first prompt; answers once its first turn has ended (e2e/side.spec.ts)
async function startCommentParent(page: Page, repo: string): Promise<AppSessionId> {
  const project = value(await invoke(page, 'session.projects.add', { directory: repo }));
  await openProject(page, project.name);
  await newChatIn(page, project.name);
  await expectNewChatInFront(page, project.name, { timeout: 20_000 }); // the word cut (W86): a screen reader's heading
  const id = value(await invoke(page, 'session.intent.list', undefined)).intents.at(-1)!.appSessionId;
  value(await invoke(page, 'session.intent.patch', { appSessionId: id, patch: { gateway: 'direct' } }));
  value(await invoke(page, 'session.start', { appSessionId: id, message: { content: U5B_FIRST_PROMPT, display: U5B_FIRST_PROMPT }, options: {} }));
  await expect(page.locator('[data-region="main"] [data-transcript-scroller]').getByText(U5B_FIRST_REPLY)).toBeVisible({ timeout: 20_000 });
  await expect.poll(async () => (await statusOf(page, id)).turn, { timeout: 20_000 }).toBeNull();
  return id;
}
// The side thread of `parent`, once its record exists (its setup creates it before the engine runs)
async function sideThreadOf(page: Page, parent: AppSessionId): Promise<AppSessionId> {
  let child = '';
  await expect
    .poll(async () => (child = value(await invoke(page, 'session.list', {})).sessions.find((r) => r.lineage?.kind === 'side-thread' && r.lineage.parentAppSessionId === parent)?.appId ?? ''), { timeout: 20_000, message: 'the side thread has a record' })
    .not.toBe('');
  return child as AppSessionId;
}

test('(reads, on the peer’s daemon) this build’s app on the peer’s unit mawsd: Source control draws Where, Uncommitted and the Pull request part, and Commits says this Mac’s service is older; Review lists Uncommitted with the new file uncounted, and This branch is disabled with its title', async () => {
  const { here, peer } = builds();
  test.skip(servesGitReads(peer), servesGitReadsWhy(peer));
  test.skip(UNIT_SKIP !== null, UNIT_SKIP ?? '');
  test.setTimeout(240_000);
  await withScratch('xb-u5b-reads', async (s) => {
    u5bRepo(s);
    writeFileSync(join(s.repo, 'notes.txt'), 'notes\nchanged in the working tree\n');
    writeFileSync(join(s.repo, 'added.txt'), 'a new file\nof two lines\n');
    await withUnit(s, peer, 'xb-u5b-reads', async (unit) => {
      const said = [`${here.label} (wire ${wireOf(here)}) on ${peer.label}'s unit mawsd (wire ${wireOf(peer)}), pid ${unit.pid}`];
      const run = await s.launch({ MAWS_HOST_MODE: 'daemon' });
      const status = await s.ready(run.page, (st) => st.daemon?.pid === unit.pid, 60_000);
      expect(status.daemon!.build.buildId, `served by ${peer.label}'s mawsd`).toBe(mawsdBuildOf(peer));
      const page = run.page;
      const id = await s.record(page);
      await showSession(page, id, `session:${await addressed(page, id)}`);

      // Source control: three parts drawn; Commits the older service's sentence, with nothing asked and nothing to ask again
      await showTool(page, 'Source control');
      const scm = toolBody(page, 'Source control');
      await expect(scm.locator('[data-scm-where]'), 'Where').toContainText('⎇ main', { timeout: 20_000 });
      await expect(scm.locator('[data-scm-part="uncommitted"] [data-scm-count]'), 'Uncommitted, its two files').toHaveText('2', { timeout: 20_000 });
      await expect(scm.locator('[data-scm-part="pr"]'), 'the Pull request part, its sentence for a folder not trusted').toContainText(PR_UNTRUSTED, { timeout: 20_000 });
      const commits = scm.locator('[data-scm-part="commits"]');
      await expect(commits.locator('[data-scm-failure]'), 'Commits: the older service').toHaveText(COMMITS_OLDER, { timeout: 20_000 });
      await expect(commits.locator('[data-scm-refresh]'), 'no refresh control').toHaveCount(0);
      await expect(commits.locator('[data-scm-commit]'), 'no row').toHaveCount(0);
      said.push(`  Source control: Where, Uncommitted 2 and the Pull request part drawn; Commits "${COMMITS_OLDER}"`);

      // Review: Uncommitted read as before the reads, the new file uncounted; This branch disabled with its reason
      await showTool(page, 'Review');
      const review = toolBody(page, 'Review');
      await expect(review.locator('[data-chip="uncommitted"]'), 'Review on Uncommitted').toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 });
      const listed = () => review.locator('[data-review-file]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-review-file') ?? '').sort());
      await expect.poll(listed, { timeout: 20_000, message: 'the repository’s two changed files' }).toEqual(['added.txt', 'notes.txt']);
      const added = review.locator('[data-review-file="added.txt"]');
      await expect(added.locator('[data-review-badge]'), 'the new file’s badge').toHaveText('Untracked');
      await expect(added.locator('[data-review-counts]'), 'and no count').toHaveCount(0);
      const branch = review.locator('[data-chip="branch"]');
      // the word cut ("What the cut builds"): a greyed chip with a reason keeps the keyboard, drawn aria-disabled, its reason
      // its tooltip and description rather than a system title
      await expect(branch, 'This branch disabled').toBeDisabled();
      await expect(branch).toHaveAttribute('aria-disabled', 'true');
      await expect(branch, 'with its reason').toHaveAccessibleDescription(BRANCH_NEEDS_READS);
      await expect(branch).not.toHaveAttribute('title', /.*/);
      expect(run.maws.consoleErrors()).toEqual([]);
      said.push(`  Review: added.txt Untracked with no count beside notes.txt; This branch disabled, "${BRANCH_NEEDS_READS}"`);
      await s.quit(run);
      record(said);
    });
  });
});

test('(source control, from the peer) the peer’s app on this build’s unit mawsd: its acting pane stages one file and commits it by its own locators, and the repository’s HEAD moved', async () => {
  const { here, peer } = builds();
  test.skip(!hasActingPane(peer), hasActingPaneWhy(peer));
  test.skip(!appObeysConnectors(peer), `the peer (wire ${wireOf(peer)}) is an app from before O4, which this build's mawsd refuses`);
  test.skip(UNIT_SKIP !== null, UNIT_SKIP ?? '');
  test.setTimeout(240_000);
  await withScratch('xb-u5b-acts', async (s) => {
    const before = u5bRepo(s);
    writeFileSync(join(s.repo, 'notes.txt'), 'notes\nchanged in the working tree\n');
    trustIn(s, [s.repo]); // the pane commits only in a trusted folder
    await withUnit(s, here, 'xb-u5b-acts', async (unit) => {
      const said = [`${peer.label}'s app (wire ${wireOf(peer)}) on ${here.label}'s unit mawsd (wire ${wireOf(here)}), pid ${unit.pid}`];
      const run = await s.launch({ MAWS_HOST_MODE: 'daemon' }, peer.root);
      const status = await s.ready(run.page, (st) => st.daemon?.pid === unit.pid, 60_000);
      expect(status.daemon!.build.buildId, `served by ${here.label}'s mawsd`).toBe(mawsdBuildOf(here));
      const page = run.page;
      const id = await s.record(page);
      await (await sidebarRow(page, { appSessionId: id })).click();
      await showTool(page, 'Source control');
      const scm = toolBody(page, 'Source control');
      await expect(scm.locator('[data-scm-header]'), 'the peer’s pane on main').toContainText('⎇ main', { timeout: 20_000 });
      const row = (group: string) => scm.locator(`section[data-scm-group="${group}"] li[data-scm-row][data-path="notes.txt"]`);
      await expect(row('unstaged'), 'notes.txt unstaged').toBeVisible({ timeout: 20_000 });
      await row('unstaged').hover();
      await row('unstaged').getByRole('button', { name: 'Stage notes.txt', exact: true }).click();
      await expect(row('staged'), 'notes.txt staged').toBeVisible({ timeout: 20_000 });
      await expect.poll(() => gitAt(s.repo, 'diff', '--cached', '--name-only').trim(), { timeout: 20_000, message: 'the index holds notes.txt' }).toBe('notes.txt');
      const form = scm.locator('[data-scm-commit]');
      await form.getByRole('textbox', { name: 'Commit message', exact: true }).fill(U5B_PEER_COMMIT);
      await form.getByRole('button', { name: 'Commit', exact: true }).click();
      await expect.poll(() => gitAt(s.repo, 'rev-parse', 'HEAD').trim(), { timeout: 20_000, message: 'HEAD moved' }).not.toBe(before);
      expect(gitAt(s.repo, 'log', '-1', '--format=%s%n%P').trim().split('\n'), 'the peer’s commit, on the last').toEqual([U5B_PEER_COMMIT, before]);
      expect(gitAt(s.repo, 'show', '--name-only', '--format=', 'HEAD').trim(), 'holding the staged file').toBe('notes.txt');
      expect(gitAt(s.repo, 'status', '--porcelain'), 'nothing left uncommitted').toBe('');
      expect(run.maws.consoleErrors()).toEqual([]);
      said.push(`  the peer's pane staged notes.txt and committed it: HEAD ${before.slice(0, 7)} → ${gitAt(s.repo, 'rev-parse', '--short', 'HEAD').trim()}`);
      await s.quit(run);
      record(said);
    });
  });
});

test('(a commit’s comment, to the peer) a comment this build wrote on a commit’s line, in a session’s transcript, is drawn by the peer as the message’s words with the quoted line behind its pasted chip, and no anchor chip', async () => {
  const { here, peer } = builds();
  test.skip(knowsCommitAnchor(peer), knowsCommitAnchorWhy(peer));
  test.setTimeout(180_000);
  await withScratch('xb-u5b-comment', async (s) => {
    const sha = u5bRepo(s);
    const anchor = commitAnchor(U5B_APP, 3, sha);
    // ticket 733a: a comment to the main conversation goes with the session's own segment id (Design 3, "The tag id")
    const tag = pastedTagId(s.engineId);
    const text = commentsMessage([{ anchor, text: quotedComment(anchor, U5B_CHANGED, U5B_COMMENT, tag), screenshot: false }], 'main');
    expect(segmentIds(text), 'this build wrote the quoted line in one segment').toEqual([tag]);
    appendTurn(transcriptIn(s, s.repo, s.engineId), s.engineId, s.repo, 'main', text);
    const said = [`${here.label} (wire ${wireOf(here)}) wrote a comment on ${anchor.label}; ${peer.label} (wire ${wireOf(peer)}) draws the session`];

    const run = await s.launch({}, peer.root);
    await s.ready(run.page, () => true, 60_000);
    const id = await s.record(run.page);
    await (await sidebarRow(run.page, { appSessionId: id })).click();
    const bubble = run.page.locator('[data-region="main"] [data-bubble]').filter({ hasText: U5B_COMMENT });
    await expect(bubble, 'the message drawn once').toHaveCount(1, { timeout: 20_000 });
    await expect(bubble, 'its words name the commit by its full hash').toContainText(`commit ${sha}`);
    // ticket 733a (Design 8): the peer reads no anchor whose tag carries `commit`, so to it the message is a person's text,
    // and the quoted line's segment is the chip a paste gets, which opens to the line as it was sent (its code span)
    const quoted = bubble.locator('.transcript-pasted');
    await expect(quoted.locator('button'), 'the quoted line behind its pasted chip').toHaveText('Pasted text #1 · 1 lines');
    await quoted.locator('button').click();
    await expect(quoted.locator('pre'), 'opened: the line as sent').toHaveText(`\`${U5B_CHANGED}\``);
    await expect(bubble, 'never the tags').not.toContainText('pasted_content');
    await expect(bubble.locator('[data-chip="anchor"]'), 'no anchor chip').toHaveCount(0);
    expect(run.maws.consoleErrors()).toEqual([]);
    said.push(`  ${peer.label}: the words with commit ${sha.slice(0, 7)}…, the quoted line behind "Pasted text #1 · 1 lines", which opens to it, no anchor chip`);
    await s.quit(run);
    record(said);
  });
});

test('(a commit’s side thread, to the peer) a side thread this build opened from a comment on a commit’s line is listed and read by the peer’s unit mawsd, its lineage with no commit, and the peer draws the parent’s side-thread row', async () => {
  const { here, peer } = builds();
  test.skip(knowsCommitAnchor(peer), knowsCommitAnchorWhy(peer));
  test.skip(UNIT_SKIP !== null, UNIT_SKIP ?? '');
  test.setTimeout(360_000);
  await withScratch('xb-u5b-thread', async (s) => {
    const sha = u5bRepo(s);
    trustIn(s, [s.repo]);
    writeFileSync(join(s.userData, 'claude-config', 'settings.json'), `${JSON.stringify({ permissions: { defaultMode: 'default' } })}\n`); // the journals' mode, so the host corrects none
    const anchor = commitAnchor(U5B_APP, 3, sha);
    const journals = join(s.root, 'journals');
    mkdirSync(journals);
    const parentJournal = new SideJournal(U5B_PARENT, s.repo);
    parentJournal.turn(U5B_FIRST_REPLY);
    const threadJournal = new SideJournal(U5B_CHILD, s.repo);
    const first = threadJournal.prompt();
    threadJournal.rename(anchor.label); // `finishBinding`'s title: the lineage's label, which keeps the short hash
    threadJournal.reply(first, U5B_THREAD_REPLY);
    threadJournal.completed(first);
    const fixtures = [parentJournal.write(journals, 'parent'), threadJournal.write(journals, 'thread')].join(',');
    const said = [`${here.label} (wire ${wireOf(here)}) opens a side thread from a comment on ${anchor.label}; ${peer.label} (wire ${wireOf(peer)}) reads the profile`];

    // this build, on its own daemon: the commit opened from Source control, a comment on its line 3 sent to a side thread
    const ours = await s.launch({ MAWS_E2E_REPLAY_FIXTURES: fixtures });
    const own = await s.ready(ours.page, (st) => st.daemon !== null, 60_000);
    expect(own.daemon!.build.buildId, `${here.label} on its own mawsd`).toBe(mawsdBuildOf(here));
    const page = ours.page;
    const parent = await startCommentParent(page, s.repo);
    await showTool(page, 'Source control');
    await toolBody(page, 'Source control').getByRole('button', { name: `Open commit ${sha.slice(0, 7)} in Review`, exact: true }).click({ timeout: 20_000 });
    const review = toolBody(page, 'Review');
    await expect(review.locator('[data-chip="commit"]'), 'Review on the commit').toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 });
    await expect(review.locator('[data-chip="commit"]')).toHaveText(`Commit ${sha.slice(0, 7)}`);
    await expect(review.locator(`[data-review-file="${U5B_APP}"] [data-review-body] table`).first(), 'the commit’s diff').toBeVisible({ timeout: 20_000 });
    const card = await commentOnCommitLine(review, U5B_APP, 3, anchor.label);
    const toMain = card.getByRole('checkbox', { name: 'Send to main' });
    await expect(toMain, 'Review asks for main').toBeChecked();
    await toMain.uncheck();
    await card.getByRole('textbox', { name: 'Comment' }).fill(U5B_COMMENT);
    await card.getByRole('button', { name: 'Send', exact: true }).click();
    const child = await sideThreadOf(page, parent);
    const pane = page.locator('[data-region="panel"]').locator(`[data-side-thread-view="${await addressed(page, child)}"]`);
    await expect(pane.getByText(U5B_THREAD_REPLY), 'the side thread answered on the replay').toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => (await statusOf(page, child)).turn, { timeout: 20_000, message: 'its turn ended' }).toBeNull();
    const written = s.journal(child).filter((r) => r.direction === 'out' && r.frame.type === 'user').map((r) => (r.frame.message as { content: unknown }).content);
    // ticket 733a: the quoted line in one segment of a random id, since main composed the message before the thread's
    // session existed (Design 3, "The tag id"); the bytes compared at the id that was sent
    const ids = segmentIds(written.length === 1 ? String((written[0] as { text?: unknown }[])[0]?.text ?? '') : '');
    expect(ids, 'its first message: the quoted line in one segment').toHaveLength(1);
    expect(written, 'its first message: the quoted line, the words and the tag with the full hash').toEqual([[{ type: 'text', text: commentsMessage([{ anchor, text: quotedComment(anchor, U5B_CHANGED, U5B_COMMENT, ids[0]!), screenshot: false }], 'thread') }]]);
    const lineage = value(await invoke(page, 'session.get', { appSessionId: child }))?.lineage;
    expect(lineage, 'stored without commit and path').toEqual({ kind: 'side-thread', parentAppSessionId: parent, parentEngineSessionId: U5B_PARENT, anchor: { kind: 'file-line', locator: anchor.locator, label: anchor.label, line: 3, side: 'new' }, openedBy: 'comment' });
    // what the engine left in its store for the parent's first turn (the replay writes none), for the peer to open
    const parentTranscript = transcriptRecords({ sessionId: U5B_PARENT, cwd: s.repo, start: Date.UTC(2026, 10, 15, 12, 0, 0) });
    parentTranscript.user('e5b2e000-0000-4000-8000-000000000001', U5B_FIRST_PROMPT);
    parentTranscript.text('e5b2e000-0000-4000-8000-000000000002', U5B_FIRST_REPLY);
    parentTranscript.turnEnd('e5b2e000-0000-4000-8000-000000000003');
    seedTranscript(join(s.userData, 'claude-config'), s.repo, U5B_PARENT, parentTranscript.records);
    expect(ours.maws.consoleErrors()).toEqual([]);
    await s.quit(ours);
    await endProfileProcesses(s.userData); // the peer's daemon runs next, as the profile's unit
    said.push(`  ${here.label}: thread ${child} from ${anchor.label}, its first message's tag with the full hash, its lineage with no commit and no path`);

    // the peer's daemon as the profile's unit: the list and the record load; the peer's app draws the parent's row
    await withUnit(s, peer, 'xb-u5b-thread', async (unit) => {
      expect((await unit.status()).build.buildId, `${peer.label}'s mawsd serves`).toBe(mawsdBuildOf(peer));
      type Listed = { sessions: { appId: string; lineage: unknown }[] };
      const listed = await unit.request<Listed>('session.list', {});
      expect(listed.sessions.map((r) => r.appId), 'session.list loads and holds the parent and the child').toEqual(expect.arrayContaining([parent, child]));
      expect(listed.sessions.find((r) => r.appId === child)?.lineage, 'the child listed with its lineage').toEqual(lineage);
      const got = await unit.request<{ lineage: unknown } | null>('session.get', { appSessionId: child });
      expect(got?.lineage, 'session.get: the lineage parses, with no commit').toEqual(lineage);
      const run = await s.launch({ MAWS_HOST_MODE: 'daemon' }, peer.root);
      const status = await s.ready(run.page, (st) => st.daemon?.pid === unit.pid, 60_000);
      expect(status.daemon!.build.buildId, `${peer.label}'s app on its unit`).toBe(mawsdBuildOf(peer));
      await (await sidebarRow(run.page, { appSessionId: parent })).click();
      const row = run.page.locator(`[data-region="main"] [data-side-thread$=${JSON.stringify(child)}]`);
      await expect(row, 'the parent’s side-thread row').toBeVisible({ timeout: 20_000 });
      await expect(row.locator('.transcript-side-thread-label'), 'named by the lineage’s label').toHaveText(anchor.label);
      expect(run.maws.consoleErrors()).toEqual([]);
      said.push(`  ${peer.label}'s unit mawsd (pid ${unit.pid}): session.list holds ${listed.sessions.length} records with the child, session.get its lineage; its app draws the parent's row`);
      await s.quit(run);
      record(said);
    });
  });
});

// ---- Ticket 733a: what MAWS composes, framed, read by the three older builds (UC-14) ---------------------------------
// Ticket 733a (docs/doperpowers/plans/2026-11-17-ticket-733a-composed-forms.md, §F S3 and Design 8) stores nothing new,
// but what it sends is kept in the engine's transcript and the host's journal, which an older build opens. The content
// a model, a command or a page wrote now stands inside a pasted segment in MAWS's own forms (a promoted side question's
// exchange, a plan, a comment's quoted line), and an attached read's JSON stands inside one in its block. This build
// draws a form's segment in place. The older builds read the forms by the same constants and tag and draw the segment as
// a person's paste, a chip that opens to it; they recognise no read whose JSON stands in a segment, so the read's block
// is drawn in the person's bubble, after their words. The scene seeds a session's transcript with this build's writers'
// bytes (a promotion, and a message that links an artifact with its read attached, as the host sends it), opens it in the
// peer and then here, and records what each draws, whole. Its peers are master at b89d6d1d7, build F (f1852de3a) and the
// build in use (2c7044231), every one before this landing, the runs of record one with each; a peer that draws the forms
// in place (its src/shared/engine/composed-content.ts exists) skips, saying so.
//   (composed forms, to the peer)  the peer draws the promotion's row as a side question (its "Side question" chip),
//                                  its exchange behind a pasted chip that opens to the exchange, never the tags; and the
//                                  message with the read: its bubble's text, whole, recorded and asserted, with no file
//                                  chip, the pasted chip opening to the read's JSON. Then this build draws both from the
//                                  same transcript, the control: the exchange as text, and the words with the read's
//                                  file chip. Each waits on its row by the bubble's words, as the comment's scene does.
const drawsFormsInPlace = (build: Build) => existsSync(join(build.root ?? REPO_ROOT, 'src/shared/engine/composed-content.ts'));
const drawsFormsInPlaceWhy = (peer: Build) => `the peer (wire ${wireOf(peer)}) has src/shared/engine/composed-content.ts: it draws ticket 733a's forms as this build does; the runs of record are master at b89d6d1d7, --peer-exact f1852de3a and --peer-exact 2c7044231`;
const XB_EXCHANGES = [
  { question: 'Which colour are the invented harbour’s lamps?', response: 'Amber, on every pier.' },
  { question: 'And on the breakwater?', response: 'Green.' },
];
const XB_EXCHANGE = XB_EXCHANGES.map(({ question, response }) => `Q: ${question}\nA: ${response}`).join('\n\n'); // the segment's body
const XB_ARTIFACT = 'a7c3e9d1-5b2f-4e8a-9c6d-1f0e2d3c4b5a'; // an invented store id
const XB_TITLE = 'Harbour notes';
const XB_READ = { status: 'read', artifactId: XB_ARTIFACT, kind: 'document', title: XB_TITLE, revision: 3, markdown: '# Harbour notes\n\nThe lamps are amber.\n' };
const XB_WORDS = `Tighten the opening of [${XB_TITLE}](maws-artifact:${XB_ARTIFACT}).`;
const XB_WORDS_DRAWN = `Tighten the opening of ${XB_TITLE}.`; // the link drawn as its words
const XB_READ_CHIP = `${XB_TITLE} · rev 3`; // the file chip this build draws for the read (transcript/model/user-text.ts; the word cut, T45)

test('(composed forms, to the peer) a promotion and a message with an attached read, written by this build into a session’s transcript, are drawn by the peer with each segment as a pasted chip that opens to it, never the tags, its bubble’s text recorded whole; this build draws them in place and as the read’s chip', async () => {
  const { here, peer } = builds();
  test.skip(drawsFormsInPlace(peer), drawsFormsInPlaceWhy(peer));
  test.setTimeout(300_000);
  await withScratch('xb-733a-forms', async (s) => {
    // what this build sends: a thread's first message with a random segment id, a read with the session's own
    const promotion = promotionMessage(XB_EXCHANGES, null, pastedTagId(null));
    const block = linkedReadBlock(JSON.stringify(XB_READ, null, 2), pastedTagId(s.engineId));
    expect(block, 'this build attaches the read').not.toBeNull();
    expect(segmentIds(promotion), 'the exchange in one segment').toHaveLength(1);
    expect(segmentIds(block!), 'the read in one segment').toEqual([pastedTagId(s.engineId)]);
    expect(block!, 'the segment holds the read as one line of JSON').toContain(`\n${JSON.stringify(XB_READ)}\n`);
    const transcript = transcriptIn(s, s.repo, s.engineId);
    appendTurn(transcript, s.engineId, s.repo, 'main', promotion);
    appendTurn(transcript, s.engineId, s.repo, 'main', [{ type: 'text', text: XB_WORDS }, { type: 'text', text: block! }]);
    const said = [`${here.label} (wire ${wireOf(here)}) wrote a promotion and a message with an attached read; ${peer.label} (wire ${wireOf(peer)}) draws the session, then ${here.label}`];

    // The rows of `page`'s session: the promotion by its head, the message by its words
    const rowsOf = (page: Page) => {
      const main = page.locator('[data-region="main"]');
      return { promoted: main.locator('[data-bubble]').filter({ hasText: PROMOTION_HEAD }), read: main.locator('[data-bubble]').filter({ hasText: 'Tighten the opening of' }) };
    };

    // the peer: the segments as pasted chips, the read not recognised
    const run = await s.launch({}, peer.root);
    await s.ready(run.page, () => true, 60_000);
    const id = await s.record(run.page);
    await (await sidebarRow(run.page, { appSessionId: id })).click();
    const theirs = rowsOf(run.page);
    await expect(theirs.promoted, 'the promotion drawn once').toHaveCount(1, { timeout: 20_000 });
    await expect(theirs.read, 'the message drawn once').toHaveCount(1, { timeout: 20_000 });
    const drawn = { promotion: await theirs.promoted.locator('[data-user-content]').innerText(), read: await theirs.read.locator('[data-user-content]').innerText() };
    record([`  ${peer.label}: the promotion's bubble reads ${JSON.stringify(drawn.promotion)}`, `  ${peer.label}: the message's bubble reads ${JSON.stringify(drawn.read)}`]); // before any assertion, so a failing run keeps it
    await expect(theirs.promoted.locator('[data-chip="anchor"][data-anchor-kind="none"]'), 'read as a side question').toHaveText('Side question');
    const exchange = theirs.promoted.locator('.transcript-pasted');
    await expect(theirs.promoted.locator('[data-user-content]'), 'the head, the exchange behind its chip, the typed words').toHaveText(`Side question ${PROMOTION_HEAD} Pasted text #1 · ${XB_EXCHANGE.split('\n').length} lines Continue from here.`, { useInnerText: true });
    await exchange.locator('button').click();
    await expect(exchange.locator('pre'), 'opened: the exchange as sent').toHaveText(XB_EXCHANGE);
    await expect(theirs.promoted, 'never the tags').not.toContainText('pasted_content');
    const json = theirs.read.locator('.transcript-pasted');
    await expect(
      theirs.read.locator('[data-user-content]'),
      'the words, then the read’s block as text: the reminder’s tags and its lead, the JSON behind a pasted chip',
    ).toHaveText(`${XB_WORDS_DRAWN} <system-reminder> The user's message links the MAWS artifact ${XB_TITLE}. Its content as mcp__maws__artifact_read returns it, read when the message was sent: Pasted text #1 · 1 lines </system-reminder>`, { useInnerText: true });
    await expect(theirs.read.locator('[data-chip="file"]'), 'no read recognised').toHaveCount(0);
    await json.locator('button').click();
    await expect(json.locator('pre'), 'opened: the read as sent').toHaveText(JSON.stringify(XB_READ));
    await expect(theirs.read, 'never the tags').not.toContainText('pasted_content');
    expect(run.maws.consoleErrors()).toEqual([]);
    said.push(`  ${peer.label}: the promotion read as a side question, its exchange behind "Pasted text #1", which opens to it; the read not recognised, its block drawn after the words with its JSON behind "Pasted text #1", which opens to it; no tag drawn`);
    await s.quit(run);
    await endProfileProcesses(s.userData); // this build's app starts a mawsd and an engine host of its own build

    // this build, the control: the exchange in place and the read as its chip
    const back = await s.launch();
    await s.ready(back.page, (st) => st.daemon !== null, 60_000);
    await (await sidebarRow(back.page, { appSessionId: id })).click();
    const ours = rowsOf(back.page);
    await expect(ours.promoted, 'the promotion drawn once').toHaveCount(1, { timeout: 20_000 });
    await expect(ours.promoted.locator('[data-user-content]'), 'the exchange read as text').toHaveText(`Side question ${PROMOTION_HEAD} ${XB_EXCHANGE} Continue from here.`, { useInnerText: true });
    await expect(ours.promoted.locator('.transcript-pasted'), 'no chip: the segment drawn in place').toHaveCount(0);
    await expect(ours.read, 'the message drawn once').toHaveCount(1, { timeout: 20_000 });
    await expect(ours.read.locator('[data-chip="file"]'), 'the read, as its chip').toHaveText(XB_READ_CHIP);
    await expect(ours.read.locator('[data-user-content]'), 'the words and the read’s chip, nothing of the block').toHaveText(`${XB_WORDS_DRAWN} ${XB_READ_CHIP}`, { useInnerText: true });
    expect(back.maws.consoleErrors()).toEqual([]);
    said.push(`  ${here.label}: the exchange drawn in place under the "Side question" chip; the words with the chip "${XB_READ_CHIP}"`);
    await s.quit(back);
    record(said);
  });
});

// ---- UX wave U2b (docs/doperpowers/plans/2026-11-15-ux-wave-U2b-to-human-view.md, §F and §H): the to-human view -------
// From this build MAWS advertises 9 at a launch whose view the to-human mod draws (every applicable installation of the
// mod declares it, `maws-surface.json`) and 8 where MAWS draws it, the mirror; the lane's published state says who
// draws (`drawnBy`, an optional key an earlier build's tolerant reader drops); the launch's reservation is a column the
// earlier builds read past (`owner_channel_sessions.advertised`), and the summaries' switch a key of the index's own
// facts they never read (`index_meta`, `toHuman.foldSummaries`). Four scenes, each over a session whose transcript holds
// a message and work, its lane on under the to-human plugin's style (test/support/to-human-plugin.ts), and a fifth with
// no session, (to-human, the switch said to the peer), below them. An engine host of before ticket 777 answers a running
// session's history from its stream alone (the launch's journal, with no `earlier` cursor into the transcript), so where
// a scene draws the session while such a host runs a launch of it, that launch plays the turn (`exchangeJournal`): the
// prompt the scene sends, the work and the message; this build's host pages the window into the transcript before the
// launch, so where it serves the launch (on its daemon, or once the peer's supervisor hands the launch over to it) the
// launch plays nothing. What the peer draws follows its source (`drawsOwnReport`): a build of
// before U2b's first landing (f1852de3a, 2c7044231) draws its own report, its bar and record row; a later one (master
// since that landing) draws MAWS's mirror, the record line, and no bar:
//   (to-human, from the peer) the peer starts the session (its launch decided at 8) and quits with keep; this build's
//                             window attaches and draws the mirror: the record line and the switch, no bar, and no
//                             refusal in either log (§H, row 1);
//   (to-human, to the peer)   this build starts it with a declaring installation (the spawn carries 9, the index holds
//                             the bound reservation), turns new summaries off, and quits; the peer opens the profile,
//                             draws its view of it, starts the session again (8, no summaries value) and
//                             quits keeping it; this build attaches while the peer's launch runs and reads it as MAWS's
//                             to draw (the reservation bound to the earlier launch counts for nothing under a live
//                             one), the switch still off; it resumes the session, whose launch carries the value and
//                             binds the reservation anew (§F's two rows in U13a's coverage table above).
//   (to-human, on the peer's daemon) this build's window on the peer's unit mawsd: the owner channel is that daemon's,
//                             so the lane's state has no `drawnBy`, its lane-on launch advertises 8, and the window draws
//                             the mirror (§H, row 3).
//   (to-human, the peer on this daemon) the peer's window on this build's unit mawsd, a session launched at 8: the
//                             peer's reader drops `drawnBy` and the peer draws its view, once (§H, row 4).
// Every session runs on the stub engine (test/support/stub-engine-bin.ts), as both peers take MAWS_E2E_ENGINE_BIN.
// §H's row 5 (an earlier window on a session this build launched at 9) cannot be staged with a replayed engine: one look
// on the trial's Mac.
// Board ticket 850 (2026-11-23): this build's launches advertise 8 and MAWS draws every view; the mod's route stays built
// behind its switch, and (to-human, to the peer) turns it on for this build's own launches through the e2e seam
// (MAWS_E2E_TO_HUMAN_MOD_ROUTE, read in src/services/spine-root.ts only under MAWS_E2E), so it still proves the
// reservation and the 9 a later change may turn back on. A peer never reads the seam.
const MOD_ROUTE = { MAWS_E2E_TO_HUMAN_MOD_ROUTE: '1' };
const TO_HUMAN_ROWS = { prompt: 'Check the tree and tell me what you found.', call: 'toolu_01U2bXbTree', said: 'The tree is clean; nothing to commit.' };
// The session's transcript as the engine left it: a prompt, a Bash call and its result, then a message to the person
function seedToHumanSession(s: Scratch): void {
  const t = transcriptSeed({ repo: s.repo, engineId: s.engineId });
  t.user(randomUUID(), TO_HUMAN_ROWS.prompt);
  t.tool(TO_HUMAN_ROWS.call, 'Bash', { command: 'git status --short', description: 'Check the tree' }, { stdout: '', stderr: '', interrupted: false });
  t.text(randomUUID(), `<message>\n${TO_HUMAN_ROWS.said}\n</message>`);
  writeFileSync(transcriptIn(s, s.repo, s.engineId), t.finish(true).map((record) => JSON.stringify(record)).join('\n') + '\n');
}
// A session's spawn rows in the order they were written, with the settings env each launch carried
const spawnEnvs = (s: Scratch, id: AppSessionId) =>
  s.journal(id).filter((r) => r.direction === 'meta' && r.frame.event === 'spawn').sort((a, b) => a.at.localeCompare(b.at)).map((r) => {
    const args = r.frame.args as string[];
    const settings = JSON.parse(args.includes('--settings') ? args[args.indexOf('--settings') + 1]! : '{}') as { env?: Record<string, string> };
    return { launchId: r.frame.launchId as string, env: settings.env ?? {} };
  });
// A decided resume, through main's own launch path (where the to-human decision lives), in the build's own input shape
async function startResume(run: Run, build: Build, id: AppSessionId): Promise<void> {
  const input = fitTo(commandOf(build, 'session.start')!.input, { appSessionId: id, message: null, options: { gateway: 'direct', trust: 'accepted' } });
  expect(value(await invoke(run.page, 'session.start', input as CommandInput<'session.start'>))).toMatchObject({ status: 'starting' });
  const processOf = async () => { const st = await invoke(run.page, 'session.status', { appSessionId: id }); return st.ok ? st.value.process : 'released'; }; // prettier-ignore
  await expect.poll(processOf, { timeout: 60_000, message: `${build.label} resumes the session` }).toBe('ready');
}
const peerBar = (page: Page) => page.locator('[data-region="main"]').getByRole('group', { name: 'Session view', exact: true }); // the peer build's report bar, its toggle group (f1852de3a, the owner report's bar)
const peerRecordRow = (page: Page) => page.locator('[data-region="main"] .owner-record > button.transcript-disclosure'); // the peer build's record row (f1852de3a)
// A peer of before U2b's first landing draws its own report (the bar's component is in its source); a later peer draws
// MAWS's mirror, whose record line is the stretch's fold row, closed
const drawsOwnReport = (build: Build) => existsSync(join(build.root ?? REPO_ROOT, 'src/renderer/src/owner/report/ReportBar.tsx'));
// A peer that knows `drawnBy` (its src/shared/owner/state.ts names it) is of U2b: it decides a launch at 9 and carries
// the summaries' value itself, so a scene about a peer that launches at 8 is not about it
const knowsDrawnBy = (build: Build) => sourceHas(build, 'src/shared/owner/state.ts', 'drawnBy');
const recordLine = (page: Page) => page.locator(`[data-region="main"] [data-row-id="record-fold:closed:${TO_HUMAN_ROWS.call}"]`).getByRole('button');
// The resume journal of the scene's stub: the handshake, the scene's turn once its prompt is sent, then held at a prompt
// no one sends (e2e/support/to-human-replay.ts)
const exchangeOf = (s: Scratch) => readFileSync(ownJournal(s, exchangeJournal(s.root, Date.now(), { cwd: s.repo, prompt: TO_HUMAN_ROWS.prompt, call: TO_HUMAN_ROWS.call, line: 'Check the tree', said: TO_HUMAN_ROWS.said })), 'utf8');
// The scene's turn on the running launch: its prompt sent from `run`'s window, until its message has streamed and the
// turn has ended
async function playExchange(run: Run, id: AppSessionId): Promise<void> {
  value(await invoke(run.page, 'session.send', { appSessionId: id, content: TO_HUMAN_ROWS.prompt }));
  await expect.poll(async () => JSON.stringify(await eventsOf(run.page, id)).includes(TO_HUMAN_ROWS.said), { timeout: 60_000, message: 'the running launch played the turn: its message streamed' }).toBe(true);
  await expect.poll(async () => (await statusOf(run.page, id)).turn, { timeout: 60_000, message: 'the turn has ended' }).toBeNull();
}

test('(to-human, from the peer) a lane-on session the peer started and kept is drawn by this build’s window as the mirror: its record line and the switch, no bar, nothing refused', async () => {
  test.setTimeout(300_000);
  const { here, peer } = builds();
  test.skip(!takesStubEngine(peer), `the peer (wire ${wireOf(peer)}) names no MAWS_E2E_ENGINE_BIN in its src/engine-host/binary-info.ts: a session it keeps cannot run on the stub engine`);
  await withScratch('xb-to-human-from', async (s) => {
    const said: string[] = [`${peer.label} (wire ${wireOf(peer)}) starts and keeps a lane-on session with a message and work; ${here.label} (wire ${wireOf(here)}) attaches`];
    trustIn(s, [s.repo]);
    installToHumanPlugin(join(s.userData, 'claude-config')); // the plugin's style (6) and the plugin, as both builds read them
    seedToHumanSession(s);
    const stub = s.useStub({ rowMs: Number(ROW_MS) });
    writeFileSync(join(stub.fixtures, `${s.engineId}.jsonl`), exchangeOf(s)); // its resume: the handshake, the turn the peer sends, then held

    // the peer: the session resumed by its own decided launch, then kept
    const first = await s.launch({ MAWS_E2E_QUIT_ANSWER: 'keep' }, peer.root);
    await s.ready(first.page, () => true, 60_000);
    const id = await s.record(first.page);
    await startResume(first, peer, id);
    const peerLaunch = spawnEnvs(s, id).at(-1)!;
    expect(peerLaunch.env[NATIVE_TO_HUMAN_ENV], `${peer.label}'s launch advertises 8, the lane on`).toBe('8');
    // ticket 777: the peer's supervisor hands its launch over to this build's, which answers the launch's history with a
    // cursor into the transcript before it, so the window draws the seeded turn and the launch plays nothing. (A turn
    // the stub played would be a second turn of the same words and the same call id, which a real engine also writes to
    // the transcript: two turns drawn, as the Mac run of 33c31a734 drew them.)
    expect(first.maws.consoleErrors()).toEqual([]);
    await s.quit(first);

    // this build: served the kept session; MAWS draws its view, by the mirror
    const second = await launchServed(s, id);
    const state = value(await invoke(second.page, 'ownerChannel.state', { appSessionId: id }));
    expect([state.lane.on, state.lane.drawnBy], 'the lane on, MAWS to draw: the row holds no reservation, its launch decided at 8').toEqual([true, 'maws']);
    await showSession(second.page, id, `session:${await addressed(second.page, id)}`);
    const main = second.page.locator('[data-region="main"]');
    await expect(main.getByText(TO_HUMAN_ROWS.said, { exact: true }), 'the message').toBeVisible({ timeout: 20_000 });
    await expect(main.locator(`[data-row-id="record-fold:closed:${TO_HUMAN_ROWS.call}"]`).getByRole('button'), 'the work’s record line').toHaveText('› working record');
    await expect(main.locator('[data-view-switch]'), 'the switch above the composer').toHaveText('to-human view · full transcript ›');
    await expect(main.getByRole('group', { name: 'Session view', exact: true }), 'no bar').toHaveCount(0);
    await expect(main.locator('[data-owner-bar]')).toHaveCount(0);
    expect(first.output().split('\n').filter((l) => MAIN_REFUSES.test(l)), `${peer.label}'s main refuses nothing`).toEqual([]);
    expect(second.output().split('\n').filter((l) => MAIN_REFUSES.test(l)), `${here.label}'s main refuses nothing`).toEqual([]);
    expect(s.log().split('\n').filter((l) => HOST_REFUSES.test(l)), 'no engine host refuses what the other build sent').toEqual([]);
    const dropped = [...first.output().split('\n'), ...second.output().split('\n'), ...s.log().split('\n'), ...s.daemonLog().split('\n')].filter((l) => DROPPED.test(l));
    said.push(`  ${peer.label}'s launch: ${NATIVE_TO_HUMAN_ENV}=${peerLaunch.env[NATIVE_TO_HUMAN_ENV]}`, `  ${here.label}'s window: drawnBy ${state.lane.drawnBy}, the record line and the switch, no bar`, dropped.length === 0 ? '  dropped: nothing, at either end' : `  dropped (the tolerant reader): ${dropped.map((l) => l.trim()).join(' | ')}`);
    expect(second.maws.consoleErrors()).toEqual([]);
    await s.quit(second);
    record(said);
  });
});

test('(to-human, to the peer) a session this build launched at 9, with new summaries off, is drawn by the peer as its own report and launched again at 8, kept running; here, while that launch runs, it is MAWS’s to draw, the switch still off, and the next launch carries it and binds the reservation anew', async () => {
  test.setTimeout(420_000);
  const { here, peer } = builds();
  test.skip(!takesStubEngine(peer), `the peer (wire ${wireOf(peer)}) names no MAWS_E2E_ENGINE_BIN in its src/engine-host/binary-info.ts: a session it keeps cannot run on the stub engine`);
  test.skip(knowsDrawnBy(peer), `the peer (wire ${wireOf(peer)}) names drawnBy in its src/shared/owner/state.ts: it is of U2b, so its own launch advertises 9 and carries the summaries' value, and the scene is about a peer that launches at 8`);
  await withScratch('xb-to-human-to', async (s) => {
    const said: string[] = [`${here.label} (wire ${wireOf(here)}) launches a session at 9 and turns new summaries off; ${peer.label} (wire ${wireOf(peer)}) opens the profile, draws its report and launches it again; ${here.label} reads it back`];
    trustIn(s, [s.repo]);
    installToHumanPlugin(join(s.userData, 'claude-config'), { declares: true, version: '0.9.0' }); // an installation that declares it draws from 9
    seedToHumanSession(s);
    const stub = s.useStub({ rowMs: Number(ROW_MS) });
    // every resume: the handshake, then held at a prompt no one sends (so no init is played: the launch's plugins are not
    // yet reported)
    writeFileSync(join(stub.fixtures, `${s.engineId}.jsonl`), readFileSync(ownJournal(s, turnsJournal(s.root, 'xb-to-human-to', 1)), 'utf8'));
    let id = '' as AppSessionId;
    const reservation = () => indexed(s, `select advertised from owner_channel_sessions where app_session_id = '${id}'`);
    const launchOf = () => indexed(s, `select launch_id from owner_channel_sessions where app_session_id = '${id}'`);
    const foldSummariesFact = () => indexed(s, "select value from index_meta where key = 'toHuman.foldSummaries'");

    // this build: a decided resume at 9, its reservation bound to the launch; then the switch off, and a quit
    const ours = await s.launch(MOD_ROUTE);
    await s.ready(ours.page, (st) => st.daemon !== null, 60_000);
    id = await s.record(ours.page);
    await startResume(ours, here, id);
    const nine = spawnEnvs(s, id).at(-1)!;
    expect(nine.env[NATIVE_TO_HUMAN_ENV], 'the launch advertises 9: the mod draws').toBe('9');
    expect(nine.env[FOLD_SUMMARIES_ENV], 'summaries on: no value').toBeUndefined();
    await expect.poll(() => JSON.parse(String(reservation() ?? 'null')) as { launchId?: string; number?: number } | null, { timeout: 30_000, message: 'the reservation bound to the launch' }).toMatchObject({ launchId: nine.launchId, number: 9 });
    // the contrast for the return's read below, on the same stub: under its own bound launch at 9, its plugins not yet
    // reported, the mod draws (table B's arm for plugins not yet reported, @shared/owner/draws)
    await expect.poll(async () => value(await invoke(ours.page, 'ownerChannel.state', { appSessionId: id })).lane.drawnBy, { timeout: 30_000, message: 'under this build’s own bound launch at 9, its plugins not yet reported, the mod draws' }).toBe('mod');
    value(await invoke(ours.page, 'mods.setFoldSummaries', { on: false }));
    expect(value(await invoke(ours.page, 'mods.list', { appSessionId: id }))[0]!.summaries).toBe(false);
    expect(foldSummariesFact()).toBe('off');
    expect(ours.maws.consoleErrors()).toEqual([]);
    await s.quit(ours);
    await endProfileProcesses(s.userData); // the peer's app starts a mawsd of its own build
    said.push(`  ${here.label}: ${NATIVE_TO_HUMAN_ENV}=9 at launch ${nine.launchId}, the reservation bound to it; ${FOLD_SUMMARIES_ENV} unset; then the switch off (index_meta toHuman.foldSummaries = off)`);

    // the peer: opens the index, lists the session and draws its own report; launches it again, records that launch,
    // and quits keeping it running
    const theirs = await s.launch({ MAWS_E2E_QUIT_ANSWER: 'keep' }, peer.root);
    await s.ready(theirs.page, () => true, 60_000);
    await showSession(theirs.page, id, `session:${await addressed(theirs.page, id)}`);
    await expect(theirs.page.locator('[data-region="main"]').getByText(TO_HUMAN_ROWS.said, { exact: false }).first(), `${peer.label} draws the message`).toBeVisible({ timeout: 20_000 });
    if (drawsOwnReport(peer)) {
      await expect(peerBar(theirs.page), `${peer.label} draws its bar`).toBeVisible({ timeout: 20_000 });
      await expect(peerRecordRow(theirs.page).first(), `${peer.label} draws its record row`).toContainText('Working record');
    } else {
      await expect(recordLine(theirs.page), `${peer.label} draws MAWS's mirror: the record line`).toHaveText('› working record', { timeout: 20_000 });
      await expect(peerBar(theirs.page), `${peer.label} draws no bar`).toHaveCount(0);
    }
    await startResume(theirs, peer, id);
    const eight = spawnEnvs(s, id).at(-1)!;
    expect(eight.launchId, `${peer.label}'s own launch`).not.toBe(nine.launchId);
    expect([eight.env[NATIVE_TO_HUMAN_ENV], eight.env[FOLD_SUMMARIES_ENV] ?? null], `${peer.label}'s launch advertises 8 and carries no summaries value`).toEqual(['8', null]);
    await expect.poll(launchOf, { timeout: 30_000, message: `${peer.label} records its launch` }).toBe(eight.launchId);
    expect(JSON.parse(String(reservation() ?? 'null')), `${peer.label} leaves the column as it was`).toMatchObject({ launchId: nine.launchId, number: 9 });
    expect(foldSummariesFact(), `${peer.label} leaves the index's own fact`).toBe('off');
    expect(theirs.output().split('\n').filter((l) => MAIN_REFUSES.test(l)), `${peer.label}'s main refuses nothing`).toEqual([]);
    expect(theirs.maws.consoleErrors()).toEqual([]);
    await s.quit(theirs);
    said.push(`  ${peer.label}: ${drawsOwnReport(peer) ? 'its bar and record row' : "MAWS's mirror, its record line"} drawn; ${NATIVE_TO_HUMAN_ENV}=8 at launch ${eight.launchId}, no summaries value, kept running; the reservation column and the fact left as they were`);

    // this build again, served the peer's launch while it runs: the row's reservation is bound to this build's earlier
    // launch, not to the live one, so the advertisement is read from the row's desired state, 8, and MAWS draws
    const again = await launchServed(s, id, undefined, MOD_ROUTE);
    expect(spawnEnvs(s, id).at(-1)!.launchId, 'no launch since the peer’s: the peer’s launch at 8 is the one that runs').toBe(eight.launchId);
    expect(launchOf(), 'the row names the peer’s running launch').toBe(eight.launchId);
    expect(JSON.parse(String(reservation() ?? 'null')), 'the reservation still bound to this build’s earlier launch').toMatchObject({ launchId: nine.launchId, number: 9 });
    const back = value(await invoke(again.page, 'ownerChannel.state', { appSessionId: id }));
    expect(back.lane.drawnBy, 'read under the peer’s live launch at 8: the reservation, bound to an earlier launch, counts for nothing, so MAWS draws').toBe('maws');
    expect(value(await invoke(again.page, 'mods.list', { appSessionId: id }))[0]!.summaries, 'the switch as this build left it').toBe(false);
    // the last resume: this build stops the peer's launch and decides again
    value(await invoke(again.page, 'session.stop', { appSessionId: id, reason: 'stop' }));
    await expect.poll(async () => { const st = await invoke(again.page, 'session.status', { appSessionId: id }); return st.ok ? st.value.process : 'released'; }, { timeout: 60_000, message: 'the peer’s launch stopped' }).not.toBe('ready'); // prettier-ignore
    await startResume(again, here, id);
    const next = spawnEnvs(s, id).at(-1)!;
    expect(next.launchId).not.toBe(eight.launchId);
    expect([next.env[NATIVE_TO_HUMAN_ENV], next.env[FOLD_SUMMARIES_ENV]], 'this build decides again: 9, and the summaries value').toEqual(['9', FOLD_SUMMARIES_OFF]);
    await expect.poll(() => JSON.parse(String(reservation() ?? 'null')) as { launchId?: string; number?: number } | null, { timeout: 30_000, message: 'after the last resume the reservation is bound to the new launch' }).toMatchObject({ launchId: next.launchId, number: 9 });
    expect(again.output().split('\n').filter((l) => MAIN_REFUSES.test(l)), `${here.label}'s main refuses nothing`).toEqual([]);
    expect(again.maws.consoleErrors()).toEqual([]);
    await s.quit(again);
    said.push(`  ${here.label} again, the peer's launch running: drawnBy ${back.lane.drawnBy}, summaries false; its resume ${NATIVE_TO_HUMAN_ENV}=${next.env[NATIVE_TO_HUMAN_ENV]}, ${FOLD_SUMMARIES_ENV}=${next.env[FOLD_SUMMARIES_ENV]}, the reservation bound to ${next.launchId}`);
    record(said);
  });
});

// §H, rows 3 and 4, on a unit mawsd of the other build (as (update, render) and (pre-O17 app, unit mawsd) do: a private
// mawsd of another build would be restarted by the app's build check). The owner channel's commands are the machine's
// (`owner: 'machine'`), so the daemon answers them and its own build decides the lane. A peer that knows `drawnBy`
// (its src/shared/owner/state.ts names it, knowsDrawnBy above) is of this landing, and neither row is about it.
const unitPeer = (peer: Build): string | null =>
  !takesStubEngine(peer) ? `the peer (wire ${wireOf(peer)}) names no MAWS_E2E_ENGINE_BIN in its src/engine-host/binary-info.ts: its engine host cannot run the stub`
  : knowsDrawnBy(peer) ? `the peer (wire ${wireOf(peer)}) names drawnBy in its src/shared/owner/state.ts: it is of this landing, so §H's rows 3 and 4 are not about it`
  : !peer.manifest.capabilities.includes('machine.spine') ? `the peer (wire ${wireOf(peer)}) lists no machine.spine: it runs no owner channel on a daemon`
  : null;
// The scene's session on the stub: a decided resume of the seeded session, which plays the turn the scene sends, then holds
function stubbedSession(s: Scratch): StubEngine {
  trustIn(s, [s.repo]);
  installToHumanPlugin(join(s.userData, 'claude-config')); // the style and an installation that declares nothing: a lane-on launch at 8
  seedToHumanSession(s);
  const stub = s.useStub({ rowMs: Number(ROW_MS) });
  writeFileSync(join(stub.fixtures, `${s.engineId}.jsonl`), exchangeOf(s)); // the handshake, the turn the scene sends, then held
  return stub;
}

test('(to-human, on the peer’s daemon) this build’s window on the peer’s unit mawsd: the lane’s state has no drawnBy, its launch advertises 8, and the window draws the mirror, the record line and the switch, nothing refused', async () => {
  const { here, peer } = builds();
  const why = unitPeer(peer);
  test.skip(why !== null, why ?? '');
  test.skip(UNIT_SKIP !== null, UNIT_SKIP ?? '');
  test.setTimeout(300_000);
  await withScratch('xb-to-human-unit-peer', async (s) => {
    const stub = stubbedSession(s);
    await withUnit(s, peer, 'xb-to-human-unit-peer', async (unit) => {
      const said = [`${here.label} (wire ${wireOf(here)}) on ${peer.label}'s unit mawsd (wire ${wireOf(peer)}), pid ${unit.pid}`];
      const run = await s.launch({ MAWS_HOST_MODE: 'daemon' });
      await s.ready(run.page, (st) => st.daemon?.pid === unit.pid, 60_000);
      expect(run.output(), 'the build check leaves a unit of another bundle as it is').toContain('its unit runs another bundle, so it is left as it is');
      const id = await s.record(run.page);
      await startResume(run, peer, id);
      const launched = spawnEnvs(s, id).at(-1)!;
      expect(launched.env[NATIVE_TO_HUMAN_ENV], `${peer.label}'s daemon decides the lane-on launch at 8`).toBe('8');
      const state = value(await invoke(run.page, 'ownerChannel.state', { appSessionId: id }));
      expect([state.lane.on, 'drawnBy' in state.lane], `${peer.label}'s daemon publishes the lane with no drawnBy`).toEqual([true, false]);
      await playExchange(run, id); // the running launch carries what the window draws
      await showSession(run.page, id, `session:${await addressed(run.page, id)}`);
      const main = run.page.locator('[data-region="main"]');
      await expect(main.getByText(TO_HUMAN_ROWS.said, { exact: true }), 'the message').toBeVisible({ timeout: 20_000 });
      await expect(main.locator(`[data-row-id="record-fold:closed:${TO_HUMAN_ROWS.call}"]`).getByRole('button'), 'the mirror’s record line').toHaveText('› working record');
      await expect(main.locator('[data-view-switch]'), 'the mirror’s switch').toHaveText('to-human view · full transcript ›');
      await expect(main.getByRole('group', { name: 'Session view', exact: true }), 'no bar').toHaveCount(0);
      expect(run.output().split('\n').filter((l) => MAIN_REFUSES.test(l)), `${here.label}'s main refuses nothing`).toEqual([]);
      expect([...s.log().split('\n'), ...s.daemonLog().split('\n')].filter((l) => HOST_REFUSES.test(l)), `${peer.label}'s daemon and engine host refuse nothing`).toEqual([]);
      expect(run.maws.consoleErrors()).toEqual([]);
      said.push(`  the launch ${NATIVE_TO_HUMAN_ENV}=${launched.env[NATIVE_TO_HUMAN_ENV]} (stub ${stub.bin}); the lane on, no drawnBy; the mirror's record line and switch, no bar; nothing refused`);
      value(await invoke(run.page, 'session.stop', { appSessionId: id, reason: 'stop' }));
      await s.quit(run);
      record(said);
    }, { MAWS_E2E_ENGINE_BIN: stub.bin }); // the unit's engine hosts run the scene's stub
  });
});

test('(to-human, the peer on this daemon) the peer’s window on this build’s unit mawsd, a session launched at 8: the peer drops drawnBy and draws its own report once, its bar and record row, nothing refused', async () => {
  const { here, peer } = builds();
  const why = unitPeer(peer) ?? (crossesOnMawsd(peer)[0] ? null : crossesOnMawsd(peer)[1]);
  test.skip(why !== null, why ?? '');
  test.skip(UNIT_SKIP !== null, UNIT_SKIP ?? '');
  test.setTimeout(300_000);
  await withScratch('xb-to-human-unit-here', async (s) => {
    const stub = stubbedSession(s);
    await withUnit(s, here, 'xb-to-human-unit-here', async (unit) => {
      const said = [`${peer.label}'s app (wire ${wireOf(peer)}) on ${here.label}'s unit mawsd (wire ${wireOf(here)}), pid ${unit.pid}`];
      const run = await s.launch({ MAWS_HOST_MODE: 'daemon' }, peer.root);
      await s.ready(run.page, (st) => st.daemon?.pid === unit.pid, 60_000);
      expect(run.output(), 'the peer’s build check leaves a unit of another bundle as it is').toContain('its unit runs another bundle, so it is left as it is');
      const id = await s.record(run.page);
      await startResume(run, peer, id);
      const launched = spawnEnvs(s, id).at(-1)!;
      expect(launched.env[NATIVE_TO_HUMAN_ENV], `${here.label}'s daemon decides the launch at 8: the installation declares nothing`).toBe('8');
      // ticket 777: this build's engine host answers the running launch's history with a cursor into the transcript
      // before the launch, so the window pages the seeded turn in above the launch, which plays nothing
      const live = value(await invoke(run.page, 'session.events', { appSessionId: id, afterSeq: null, limit: null }));
      expect(live.earlier, `${here.label}'s engine host answers the live launch with a cursor into the transcript`).toBeDefined();
      await showSession(run.page, id, `session:${await addressed(run.page, id)}`);
      const main = run.page.locator('[data-region="main"]');
      await expect(main.getByText(TO_HUMAN_ROWS.said, { exact: false }).first(), `${peer.label} draws the message, from the transcript`).toBeVisible({ timeout: 20_000 });
      if (drawsOwnReport(peer)) {
        await expect(peerBar(run.page), `${peer.label} draws its bar, once`).toHaveCount(1, { timeout: 20_000 });
        await expect(peerRecordRow(run.page), `${peer.label} draws its record row, once`).toHaveCount(1);
        await expect(main.locator('[data-view-switch]'), 'no switch of this build’s').toHaveCount(0);
      } else {
        await expect(recordLine(run.page), `${peer.label} draws MAWS's mirror: its record line, once`).toHaveCount(1, { timeout: 20_000 });
        await expect(peerBar(run.page), `${peer.label} draws no bar`).toHaveCount(0);
      }
      // the key among the dropped: the peer's reader logs each field it does not know, once per message and path
      await expect.poll(() => [...run.output().split('\n')].filter((l) => DROPPED.test(l) && l.includes('drawnBy')).length, { timeout: 20_000, message: `${peer.label}'s reader drops drawnBy` }).toBeGreaterThan(0);
      const lines = [...run.output().split('\n'), ...s.log().split('\n'), ...s.daemonLog().split('\n')]; // read after the poll, so they cover its wait
      expect(run.output().split('\n').filter((l) => MAIN_REFUSES.test(l)), `${peer.label}'s main refuses nothing`).toEqual([]);
      expect(lines.filter((l) => HOST_REFUSES.test(l)), `${here.label}'s daemon and engine host refuse nothing`).toEqual([]);
      expect(run.maws.consoleErrors()).toEqual([]);
      const dropped = run.output().split('\n').filter((l) => DROPPED.test(l) && l.includes('drawnBy')).map((l) => l.trim());
      said.push(`  the launch ${NATIVE_TO_HUMAN_ENV}=${launched.env[NATIVE_TO_HUMAN_ENV]}; ${peer.label}'s ${drawsOwnReport(peer) ? 'bar and record row' : 'mirror record line'}, once each; dropped: ${dropped.join(' | ')}`);
      value(await invoke(run.page, 'session.stop', { appSessionId: id, reason: 'stop' }));
      await s.quit(run);
      record(said);
    }, { MAWS_E2E_ENGINE_BIN: stub.bin }); // the unit's engine hosts run the scene's stub
  });
});

// UX wave U2b (panel finding 3, the coordinator's ruling): this build's owner channel says each write of the summaries'
// switch to every client of its daemon (`mods.foldSummariesChanged`, a machine event, empty). A peer whose wire has no
// such event is told it too: its main drops an event it does not know, says so once per name, and goes on
// (src/shared/host/host-supervisor.ts, `isEventName`, in both peers). The peer's window on this build's unit mawsd while
// the switch is written twice by a bare client of that daemon (the CLI's way in): the peer keeps working (its own
// `mods.list` answers after each write) and neither end logs a refusal.
const knowsSummariesSaid = (build: Build) => 'events.mods.foldSummariesChanged' in build.manifest.entries;
test('(to-human, the switch said to the peer) the peer’s window on this build’s unit mawsd while the summaries’ switch is written twice: the peer drops the event it does not know, once, keeps answering, and nothing is refused', async () => {
  const { here, peer } = builds();
  test.skip(knowsSummariesSaid(peer), `the peer (wire ${wireOf(peer)}) knows mods.foldSummariesChanged: it is of this landing, and the scene is about a peer that does not`);
  test.skip(!peer.manifest.capabilities.includes('machine.spine'), `the peer (wire ${wireOf(peer)}) lists no machine.spine: it runs no owner channel on a daemon`);
  const [crosses, why] = crossesOnMawsd(peer);
  test.skip(!crosses, why);
  test.skip(UNIT_SKIP !== null, UNIT_SKIP ?? '');
  test.setTimeout(240_000);
  await withScratch('xb-to-human-said', async (s) => {
    await withUnit(s, here, 'xb-to-human-said', async (unit) => {
      const said = [`${peer.label}'s app (wire ${wireOf(peer)}) on ${here.label}'s unit mawsd (wire ${wireOf(here)}), pid ${unit.pid}; the switch written twice by a bare client of the daemon`];
      const run = await s.launch({ MAWS_HOST_MODE: 'daemon' }, peer.root);
      await s.ready(run.page, (st) => st.daemon?.pid === unit.pid, 60_000);
      expect(value(await invoke(run.page, 'mods.list', {})).length, `${peer.label} reads the mods before`).toBeGreaterThan(0);
      const drops = () => run.output().split('\n').filter((l) => /dropped \S+'s event mods\.foldSummariesChanged: not in this build's event registry/.test(l));
      for (const on of [false, true]) {
        await unit.request('mods.setFoldSummaries', { on });
        // the peer's own read after the write, over the connection the event came down first: it still answers
        expect(value(await invoke(run.page, 'mods.list', {})).length, `${peer.label} reads the mods after the write (on: ${on})`).toBeGreaterThan(0);
        // the first event's drop reached the output (a later one would only add a line, so its count waits for the drain)
        if (!on) await expect.poll(() => drops().length, { timeout: 20_000, message: `${peer.label}'s main drops the event it does not know` }).toBeGreaterThan(0);
      }
      expect((await unit.status()).pid, 'the same daemon still serves').toBe(unit.pid);
      await s.quit(run);
      // The barrier: the quit waits for the process's `exit`, which can come before its pipes have handed over their last
      // bytes; `close` comes once both have ended, so every line the peer's main wrote is in its output from here on
      await new Promise<void>((resolve) => {
        if ([run.child.stdout, run.child.stderr].every((pipe) => pipe === null || pipe.readableEnded || pipe.destroyed)) resolve();
        else run.child.once('close', () => resolve());
      });
      expect(drops(), `${peer.label}'s main drops the event it does not know once, for both writes (logged once per name)`).toHaveLength(1);
      expect(run.output().split('\n').filter((l) => MAIN_REFUSES.test(l)), `${peer.label}'s main refuses nothing`).toEqual([]);
      expect([...s.log().split('\n'), ...s.daemonLog().split('\n')].filter((l) => HOST_REFUSES.test(l)), `${here.label}'s daemon refuses nothing`).toEqual([]);
      expect(run.maws.consoleErrors()).toEqual([]);
      said.push(`  dropped by ${peer.label}: ${drops().map((l) => l.trim()).join(' | ')}; its mods.list answered after each write; nothing refused`);
      record(said);
    });
  });
});

// ---- UX wave U6b-3a: what changed, both ways (UC-14; B6) ---------------------------------------------------------------
// U6b-3a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-3a-what-changed.md, Interfaces §B and §F, scene G4; M3 decision 4)
// stores nothing and adds three optional keys to what a daemon sends: `ignored: true` on an entry of `files.list`'s
// answer that git ignores; `submodule: true` on a status entry that is a submodule; and `worktreeKind` on a status
// entry whose path the work tree holds a link or nothing at (the ruling on the branch panel's findings); the last two in
// `git.watch`'s and `git.status`'s answers and in the event `git.changed`. A daemon of an older build sends none, so
// this build's window dims nothing and draws a dirty submodule as a file's row; an older app's main drops each key with
// its tolerant reader and logs it once. This scene's repository holds no link and no path its work tree lost, so it
// sends no `worktreeKind`: test/cross-build/git-status-schema.test.ts holds that key's drop against both peers'
// schemas. The scene's repository holds an ignored folder with a file in it and a submodule (a second scratch repository
// added from its path) whose working tree has a tracked file modified, dirty through all three steps; and three tracked
// files committed clean, one per step, each the witness of that step's `git.changed`: its row is read as absent in the
// surface already open, the file is written, and its row is waited on, with nothing shown, reopened or reloaded between,
// so the row can only come by an event on the watch already held. Each daemon runs as the profile's unit (`withUnit`),
// pinned by its pid and by `daemon.status`'s build against that build's out/main/mawsd.js before anything is read.
//   (what changed, both ways)  the control: this build's app on this build's unit mawsd draws the submodule's Changed row
//                              as a folder's and the ignored folder muted, and witness-control.txt's row comes. The first
//                              half: on the peer's unit mawsd the same window draws the submodule's row as a file's and the
//                              ignored folder plain, and witness-first.txt's row comes by the peer's `git.changed`; neither
//                              main's log nor the peer's mawsd's refuses an answer or an event. The second half: the peer's
//                              app on this build's unit mawsd lists the ignored folder in its tree, and its Review on
//                              Uncommitted lists the submodule and then witness-second.txt with Review left as it was; its
//                              logs refuse nothing, and its main names `ignored` dropped from files.list's output and
//                              `submodule` dropped from the status, in an answer and in the event. Every peer the gate
//                              crosses (build F, build M, master at b89d6d1d7 and the master this landing merges into)
//                              lacks both keys and is an app this build's mawsd admits: no half has a reason not to run,
//                              and the scene asserts that rather than annotating a half as not run.
const knowsWhatChanged = (build: Build) => /\bignored: z\.literal\(true\)/.test(sourceOf(build, 'src/shared/ipc/schema/files.ts') ?? '') || /\bsubmodule: z\.literal\(true\)/.test(sourceOf(build, 'src/shared/ipc/schema/git.ts') ?? '');
const knowsWhatChangedWhy = (peer: Build) => `the peer (wire ${wireOf(peer)}) knows files.list's ignored or a status entry's submodule: a build of U6b-3a or later; the runs of record cross build F, build M and the two masters the gate crosses, none of which knows them`;
const XB_WITNESS = { control: 'witness-control.txt', first: 'witness-first.txt', second: 'witness-second.txt' } as const;
// A refusal of what these commands and this event carry: the validation's words for an input or an answer
// (src/shared/ipc/validate.ts) and a daemon's refusal to emit the event; main's own refusals are MAIN_REFUSES
const CHANGED_REFUSED = /invalid (?:input for|output of) (?:files\.list|git\.(?:status|watch|unwatch))\b|refused to emit git\.changed/;
// An older app's main's own lines for the two keys (`tolerantLog` in src/shared/ipc/tolerant.ts, written by
// src/shared/host/host-supervisor.ts as `[hosts] dropped <path> from <what was read>, …`, the same in every peer)
const DROPPED_IGNORED = /dropped \S*\bignored from the output of files\.list, a field this build does not know/;
const DROPPED_SUBMODULE_ANSWER = /dropped \S*\bsubmodule from the output of git\.(?:watch|status), a field this build does not know/;
const DROPPED_SUBMODULE_EVENT = /dropped \S*\bsubmodule from event git\.changed, a field this build does not know/;

// The scene's repository, in the scratch's session folder: README.md, a .gitignore naming build/, the three witnesses and
// the submodule `lib`, added from a second scratch repository's path (the file protocol allowed for that one command), all
// committed; then build/out.txt written under the ignored folder and lib's tracked file modified, so that the outer status
// lists `lib` alone, as a submodule whose working tree changed (porcelain v2's `sub` S.M.)
function whatChangedRepo(s: Scratch): void {
  // every git command of the fixture under a home of its own, empty, so no ignore file or configuration of the runner's
  // home decides what it tracks or ignores (gitAt's flags, this environment); and the outer repository's and the
  // submodule's core.excludesFile an empty file of the scene's, so each build's mawsd, which keeps the runner's HOME,
  // reads what git ignores from the scene's .gitignore alone
  const home = join(s.root, 'git-home');
  mkdirSync(home);
  const noGlobalIgnores = join(home, 'excludes');
  writeFileSync(noGlobalIgnores, '');
  const env = { ...isolatedGitEnv(), HOME: home, XDG_CONFIG_HOME: join(home, '.config') };
  const git = (cwd: string, ...args: string[]) => execFileSync('/usr/bin/git', ['-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args], { cwd, env, encoding: 'utf8' });
  const origin = join(s.root, 'lib-origin');
  mkdirSync(origin);
  writeFileSync(join(origin, 'lib.txt'), 'An invented library line.\n');
  git(origin, 'init', '-q');
  git(origin, 'add', '-A');
  git(origin, 'commit', '-q', '-m', 'An invented library');
  writeFileSync(join(s.repo, 'README.md'), '# An invented project\n');
  writeFileSync(join(s.repo, '.gitignore'), 'build/\n');
  for (const name of Object.values(XB_WITNESS)) writeFileSync(join(s.repo, name), 'An invented witness, as committed.\n');
  git(s.repo, 'init', '-q');
  git(s.repo, 'config', 'core.excludesFile', noGlobalIgnores);
  git(s.repo, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', origin, 'lib');
  git(join(s.repo, 'lib'), 'config', 'core.excludesFile', noGlobalIgnores);
  git(s.repo, 'add', '-A');
  git(s.repo, 'commit', '-q', '-m', 'An invented first commit');
  mkdirSync(join(s.repo, 'build'));
  writeFileSync(join(s.repo, 'build', 'out.txt'), 'An invented build output.\n');
  writeFileSync(join(s.repo, 'lib', 'lib.txt'), 'An invented library line, changed in the working tree.\n');
  expect(git(s.repo, 'status', '--porcelain=v2').trim(), 'the outer status lists the dirty submodule alone').toMatch(/^1 \.M S\.M\. 160000 160000 160000 [0-9a-f]+ [0-9a-f]+ lib$/);
}

test('(what changed, both ways) after a same-build control, this build’s window on the peer’s unit mawsd lists the folder with nothing dimmed, draws the dirty submodule as a file’s row, and a second change reaches the Changed group; the peer’s app on this build’s unit mawsd lists the folder, shows the submodule and then a second change in its Review, refuses nothing, and its log names both keys dropped', async () => {
  const { here, peer } = builds();
  test.skip(knowsWhatChanged(peer), knowsWhatChangedWhy(peer));
  test.skip(UNIT_SKIP !== null, UNIT_SKIP ?? '');
  test.setTimeout(420_000);
  await withScratch('xb-what-changed', async (s) => {
    whatChangedRepo(s);
    const said = [`${here.label} (wire ${wireOf(here)}) sends files.list's ignored and a status entry's submodule; ${peer.label} (wire ${wireOf(peer)}) knows neither`];
    const lib = join(s.repo, 'lib');
    const ignoredDir = join(s.repo, 'build');
    const changedRowOf = (page: Page, path: string) => surface(page, 'files').locator(`[data-changed-row][data-path="${path}"]`);
    const treeDirOf = (page: Page, path: string) => surface(page, 'files').locator(`[role="treeitem"][data-kind="dir"][data-path="${path}"]`);
    const refusals = (text: string) => text.split('\n').filter((line) => CHANGED_REFUSED.test(line) || MAIN_REFUSES.test(line));
    // A step's witness in this build's Files, open since the submodule's row was read: its Changed row absent, the file
    // written, then its row
    const witnessed = async (page: Page, name: string, step: string) => {
      const row = changedRowOf(page, join(s.repo, name));
      await expect(row, `${step}: ${name} clean, no row`).toHaveCount(0);
      writeFileSync(join(s.repo, name), `An invented witness, changed in ${step}.\n`);
      await expect(row, `${step}: ${name}'s row, by a git.changed on the watch already held`).toHaveAttribute('data-letter', 'M', { timeout: 30_000 });
    };
    let id = '' as AppSessionId;
    let address = '';

    // the control: this build's app on this build's unit mawsd
    await withUnit(s, here, 'xb-what-changed-control', async (unit) => {
      said.push(`  the control: ${here.label}'s app on its own unit mawsd, pid ${unit.pid}`);
      const run = await s.launch({ MAWS_HOST_MODE: 'daemon' });
      const status = await s.ready(run.page, (st) => st.daemon?.pid === unit.pid, 60_000);
      expect(status.daemon!.build.buildId, `served by ${here.label}'s mawsd`).toBe(mawsdBuildOf(here));
      id = await s.record(run.page);
      address = await addressed(run.page, id);
      await showSession(run.page, id, `session:${address}`);
      await openSurface(run.page, 'Files');
      const sub = changedRowOf(run.page, lib);
      await expect(sub, 'the dirty submodule, a folder’s row: the status carries submodule and the window reads it').toHaveAttribute('data-folder', '', { timeout: 20_000 });
      await expect(sub).toHaveAttribute('data-letter', 'M');
      await expect(treeDirOf(run.page, ignoredDir), 'the ignored folder muted: the listing carries ignored').toHaveAttribute('data-ignored', '', { timeout: 20_000 });
      await witnessed(run.page, XB_WITNESS.control, 'the control');
      expect(refusals(run.output()), `${here.label}'s main refuses nothing its mawsd sent`).toEqual([]);
      expect(run.maws.consoleErrors()).toEqual([]);
      said.push(`  the control: lib a folder's row, build/ muted, ${XB_WITNESS.control}'s row by git.changed`);
      await s.quit(run);
    });
    await endProfileProcesses(s.userData);

    // the first half: this build's app on the peer's unit mawsd
    await withUnit(s, peer, 'xb-what-changed-peer', async (unit) => {
      said.push(`  the first half: ${here.label}'s app on ${peer.label}'s unit mawsd (wire ${wireOf(peer)}), pid ${unit.pid}`);
      const run = await s.launch({ MAWS_HOST_MODE: 'daemon' });
      const status = await s.ready(run.page, (st) => st.daemon?.pid === unit.pid, 60_000);
      expect(status.daemon!.build.buildId, `served by ${peer.label}'s mawsd`).toBe(mawsdBuildOf(peer));
      expect(run.output(), 'the build check leaves a unit of another bundle as it is').toContain('its unit runs another bundle, so it is left as it is');
      await showSession(run.page, id, `session:${address}`);
      await openSurface(run.page, 'Files');
      const sub = changedRowOf(run.page, lib);
      await expect(sub, 'the dirty submodule listed').toHaveAttribute('data-letter', 'M', { timeout: 20_000 });
      await expect(sub, 'as a file’s row: the peer’s status carries no submodule').not.toHaveAttribute('data-folder');
      const ignored = treeDirOf(run.page, ignoredDir);
      await expect(ignored, 'the ignored folder listed').toBeVisible({ timeout: 20_000 });
      await expect(ignored, 'and plain: the peer’s listing carries no ignored').not.toHaveAttribute('data-ignored');
      await witnessed(run.page, XB_WITNESS.first, 'the first half');
      expect(refusals(run.output()), `${here.label}'s main refuses nothing ${peer.label}'s mawsd sent`).toEqual([]);
      expect(refusals(s.daemonLog()), `${peer.label}'s mawsd refuses nothing ${here.label} asked`).toEqual([]);
      expect(run.maws.consoleErrors()).toEqual([]);
      said.push(`  the first half: lib a file's row, build/ plain, ${XB_WITNESS.first}'s row by the peer's git.changed; no refusal in either log`);
      await s.quit(run);
    });
    await endProfileProcesses(s.userData);

    // the second half: the peer's app on this build's unit mawsd, which admits it (M3 decision 4)
    expect(appObeysConnectors(peer), `${peer.label} (wire ${wireOf(peer)}) is an app ${here.label}'s mawsd admits: it lists ${CONNECTORS_CLIENT_CAPABILITY}`).toBe(true);
    await withUnit(s, here, 'xb-what-changed-here', async (unit) => {
      said.push(`  the second half: ${peer.label}'s app on ${here.label}'s unit mawsd (wire ${wireOf(here)}), pid ${unit.pid}`);
      const old = await s.launch({ MAWS_HOST_MODE: 'daemon' }, peer.root);
      const status = await s.ready(old.page, (st) => st.daemon?.pid === unit.pid, 60_000);
      expect(status.daemon!.build.buildId, `served by ${here.label}'s mawsd`).toBe(mawsdBuildOf(here));
      expect(old.output(), 'the peer’s build check leaves a unit of another bundle as it is').toContain('its unit runs another bundle, so it is left as it is');
      await showSession(old.page, id, `session:${address}`);
      await showTool(old.page, 'Files');
      await expect(namedRow(toolBody(old.page, 'Files'), 'build'), `${peer.label}'s tree lists the ignored folder: the listing passed its reader`).toBeVisible({ timeout: 20_000 });
      await showTool(old.page, 'Review');
      const review = toolBody(old.page, 'Review');
      const uncommitted = review.locator('[data-chip="uncommitted"]');
      await expect(uncommitted).toBeVisible({ timeout: 20_000 });
      if ((await uncommitted.getAttribute('aria-pressed')) !== 'true') await uncommitted.click();
      await expect(uncommitted, `${peer.label}'s Review on Uncommitted`).toHaveAttribute('aria-pressed', 'true');
      // the paths Review lists: the peer's list of files (an option's `data-path`), or a stack's sections in a later build
      const listed = () => review.evaluate((root) => Array.from(root.querySelectorAll('[role="option"] [data-path], [data-review-stack] > [data-review-file]')).map((el) => el.getAttribute('data-path') ?? el.getAttribute('data-review-file') ?? ''));
      await expect.poll(listed, { timeout: 20_000, message: `${peer.label}'s Review lists the submodule: the watch's answer passed its reader` }).toContain('lib');
      expect(await listed(), `${XB_WITNESS.second} clean: not listed`).not.toContain(XB_WITNESS.second);
      writeFileSync(join(s.repo, XB_WITNESS.second), 'An invented witness, changed in the second half.\n');
      await expect.poll(listed, { timeout: 30_000, message: `${XB_WITNESS.second} listed with Review left as it was: a git.changed carrying submodule passed ${peer.label}'s event reader` }).toContain(XB_WITNESS.second);
      // the logs: no refusal; the peer's main names both keys dropped, on both paths
      const dropped = (line: RegExp) => old.output().split('\n').some((each) => line.test(each));
      for (const [line, what] of [[DROPPED_IGNORED, 'ignored dropped from files.list’s output'], [DROPPED_SUBMODULE_ANSWER, 'submodule dropped from the status in an answer'], [DROPPED_SUBMODULE_EVENT, 'submodule dropped from the status in the event git.changed']] as const) {
        await expect.poll(() => dropped(line), { timeout: 20_000, message: `${peer.label}'s main names ${what}` }).toBe(true);
      }
      expect(refusals(old.output()), `${peer.label}'s main refuses nothing ${here.label}'s mawsd sent`).toEqual([]);
      expect(refusals(s.daemonLog()), `${here.label}'s mawsd refuses nothing ${peer.label} asked`).toEqual([]);
      expect(old.maws.consoleErrors()).toEqual([]);
      said.push(`  the second half: build/ in ${peer.label}'s tree; lib, then ${XB_WITNESS.second}, in its Review; its main dropped ignored and submodule (answer and event), refused nothing`);
      await s.quit(old);
    });
    record(said);
  });
});
