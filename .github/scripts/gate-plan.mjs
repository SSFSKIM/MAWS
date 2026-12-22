// The gate set of one run of .github/workflows/gate.yml (docs/doperpowers/plans/2026-10-14-gate-offload.md §3.1, §3.2,
// §3.6) and the runners its jobs take. The set: a manual run's `gates` input, else the pushed commit's `Gates:` trailer
// (scripts/ci-gate.sh writes it when its caller narrows the set), else class 1a, with unit:darwin and class 1's e2e
// groups added when the e2e lane is a macOS runner. Explicit unit:darwin runs on macOS regardless of the e2e lane, and so
// does `packaged` (the unsigned app built per job, then its checks; Decision Log 35). The default set holds packaged
// only where it would take GitHub's hosted Macs (packagedHosted, below): the packaged app is what the owner runs, and
// there it costs the mini nothing. Where it would build on the mini (mirror, a reserved final ref) it stays explicit.
// Class 1a's runner (static, unit, probes): the `class1a` input or the `Class1a:` trailer (`linux`, `macos` or `pool`),
// else the repository variable GATE_RUNNER, else `linux`. `pool` is ci-kit's pool, each job in a container of its own
// size (Decision Log 35; on GCE spot VMs since Decision Log 52); `pool=true` when a job runs there (ci-kit's launcher
// starts pool VMs from the queued jobs themselves; the plan job's pool-ensure went with ci-kit's Hetzner pool).
// The e2e lane: the `runner` input or the `Runner:` trailer (`linux` or `macos`), else the repository variable
// GATE_E2E_RUNNER, else GATE_RUNNER unless it is `pool` (Electron would lose its sandbox in the pool's containers), else
// `linux`; a Linux lane takes only the groups that run green there (LINUX_E2E). The groups that drive no Electron
// (POOL_E2E) never take the Mac, whatever the lane: they run on the pool when class 1a does, else on the hosted Linux
// runner, so `Class1a:` and GATE_RUNNER place them (Decision Log 68; on a Mac desk-web's suite drives the system Google
// Chrome, whose TCC prompts held the mini, Decision Log 72); every other e2e job takes the lane's runner.
// `DefaultBeside:` (a push only): e2e groups that `default` treats as if they ran beside it, so a relaunch of part of a
// set narrows `default` to the specs the whole set's `default` ran (Decision Log 66). Passed through unchecked: a name
// the derivation cannot use makes `default` the bare set, never smaller (e2e-default-specs.mjs).
// `live`: the `live` input or a `Live: yes` trailer (ci-gate.sh --live), a paid run asked for on purpose. The e2e job
// then runs with every run flag the LIVE_E2E groups' specs skip without at `1` (gate.yml's e2e env: MAWS_LIVE,
// MAWS_LIBRARY_LIVE and MAWS_LIVE_DOCUMENT, and the core specs' own), and each spec caps its own spend. The plan
// refuses it unless every gate asked for is a LIVE_E2E group: `default`'s bare `pnpm e2e` collects every live spec and
// would run them all under those flags, and that no other group's spec reads them is only today's convention, MAWS_LIVE
// being the name a new live case most likely gates on.
// It refuses a LIVE_E2E group in a run that is not live too: design-live and dashboard-live set MAWS_LIVE in their own
// scripts and would spend, the others would build and skip (Decision Log 75); a DRY_E2E group is the exception, a live
// group whose run with no run flag spends nothing and does something (board-live's dry run, BOARD_LIVE_DRY=1). Every live
// run also takes the LIVE_GUARD_E2E groups (P4-A2, X34: the tool-time guard's heavy-case fixture), whichever live groups
// it names.
// `Selection: affected` (a push only; ci-gate.sh --affected): an iteration run whose unit and unit:darwin test only what
// its change, listed in the commit's `Affected:` trailers, can reach (gate-affected.mjs; ci-kit's test-history spec, M4).
// It adds `selection` and `related` (the paths for vitest related as JSON, or empty for the full suite) to the outputs
// and one line saying which to the summary; a run without the trailer writes neither. Such a run is never landing
// evidence.
// `MiniCopy:` (a push only; ci-gate.sh): the run's e2e groups whose specs reach a changed path under e2e/, each run once
// more on the mini when this run puts it off it (hosted or on EC2), or `none (<reason>)` (--no-mini-copy). The copies
// join `e2e` and e2e_host (host copies) or `e2e_copy`, the e2e-copy job's matrix (guest copies, several to a job), and the
// summary names each with its runner and paths, and each candidate kept off with why (see the copies' placement below).
// The Mac runners (ci-kit's mac-lane concurrency spec, M2): on the macOS lane a MEASURED_E2E group, a MAC_HOME_E2E group and
// every group of a live run (LIVE_E2E and LIVE_GUARD_E2E) ask for [self-hosted, macOS, ARM64, ci-kit-mac-home], the mini's
// exclusive instance alone: measured bounds were calibrated there, and only it holds the engine login and ClaudeUsage's
// relay (the EC2 Mac carries today's labels too, but neither). These stay home whatever the shared
// and VM lists or Lane: say. Other Mac jobs keep today's labels, carried by the exclusive instances, unless on MAC_SHARED_E2E,
// the e2e groups (and `unit:darwin`) a trial showed giving beside a neighbour the results they give alone; those ask for
// [ci-kit-mac-shared] alone, the label only the instances that run two jobs at a time carry. A foreground group (its script
// sets MAWS_E2E_FOREGROUND=1) stays exclusive whatever the shared list says. Each kind's start may
// wait in ci-kit's job-started hook, counted against the job's timeout, which carries that bound on top of its own
// minutes (`timeouts`, and each e2e entry's `timeout`): an exclusive job MAC_EXCLUSIVE_WAIT_MINUTES for the shared
// instances to stop, a shared one MAC_SHARED_WAIT_MINUTES while an exclusive job holds the desktop.
// ci-kit's VM lane (the same spec, "The VM lane", V3): a group on MAC_VM_E2E asks for [ci-kit-mac-solo], which the
// exclusive instance and ci-kit's macOS guest, a second desktop on the Mac, both carry, so it runs on whichever is free;
// on the exclusive instance its start waits MAC_EXCLUSIVE_WAIT_MINUTES as any exclusive job's does, in the guest nowhere.
// Measured and live groups stay on the home labels whatever the list says. The guest runs 1.3-1.7x the host's time on other
// hardware, and the measured bounds are the home Mac's. A group on both lists runs shared: beside a neighbour it leaves the
// exclusive instance alone, the scarcer of the two. `Lane:` (a push; the `lane` input on a dispatch; ci-gate.sh --lane)
// moves the run's MAC_VM_E2E groups, shared or not, to the guest alone: `vm`, [ci-kit-mac-vm], for a group's trial, a
// re-measurement, or a session that knows the host is held; `vm-trial`, [ci-kit-mac-vm-trial], the label only a candidate
// image's trial clone carries, for the commit of an image trial and nothing else.
// A job on the guest's labels (solo, vm or vm-trial) is guest-eligible, and never builds out/: the guest's 4 GB cannot run
// `electron-vite build` (the same spec, Decision Log "out/ is built on the pool"). The pool's e2e-build job builds the
// variants those jobs need at the tested sha, and each restores its own under MAWS_E2E_BUILD_REQUIRE=1
// (scripts/e2e-build.sh). So only a group whose script starts with `scripts/e2e-build.sh <harness|plain> &&` takes those
// labels, and `default`, whose out/ is the plain variant: on the host its job runs the whole `pnpm build`, whose
// electron-vite build is that variant, and in the guest it restores e2e-build's plain out/ in a step of its own (gate.yml)
// and builds nothing. Alone in a run, default is the bare set, every spec, which no guest job holds, so it keeps the
// host unless the run asks for the guest (a `Lane:` to it, or the mini holding the host lane and not the VM lane at
// plan time; ticket 1184): then it runs its own specs as beside the whole class 1 set. Any other MAC_VM_E2E group (a
// group that builds nothing, or elsewhere) stays off them, as a measured one does. The outputs: `e2e`, every e2e job of
// the run (what ci-gate-alerts.mjs
// and e2e-default-specs.mjs read), each guest-eligible entry carrying its `variant`; `e2e_host` and `e2e_vm`, the e2e job's
// and the e2e-vm job's matrices, without and with a variant; `e2e_build`, the variants e2e-build builds (`[]` for none, so
// the job does not run), on `e2e_build_runner`, a pool box, for which the pool flag is set too.
// GitHub's hosted Macs (ci-kit's hosted-Mac spec, docs/doperpowers/specs/2026-10-26-maws-hosted-mac-design.md, Placement):
// on a macOS lane an eligible e2e group on HOSTED_MAC_E2E is hosted: its job is a waiter on the pool's cpus-2 box
// (.github/scripts/hosted-mac.sh), which pushes the filtered tree to SSFSKIM/maws-app, waits for that group's run on a
// hosted Mac there and ends with its verdict. Eligible is none of `default` (its selection is derived from the whole run,
// which does not cross), MEASURED_E2E, LIVE_E2E or LIVE_GUARD_E2E, MAC_SECRET_E2E (a credential stays on the mini),
// MAC_HOME_E2E, POOL_E2E; a live run hosts none, nor does a Linux lane, nor a run on a reserved final ref (FINAL_LABELS). A list naming
// an ineligible group is refused. `Lane: hosted`
// hosts every eligible group of the run and names the rest in the summary; `Lane: no-hosted` hosts none; under
// `Lane: vm` or `vm-trial` a group on both lists goes to the guest. A hosted entry carries `hosted: true`, the waiter's
// box and timeout and no variant; it stays in `e2e` (default's derivation, the pool-demand hint) and makes `e2e_hosted`,
// the e2e-hosted job's matrix, and the pool flag; never `e2e_host`, `e2e_vm` or `e2e_build`.
// HOSTED_MAC_ROUTE defaults to mirror. Hosted-Route: (the dispatch's hosted_route input) overrides it per run.
// Under direct the same eligible groups instead enter e2e_host on macos-26, with no pool demand. Each starts on an empty
// Mac, so a direct entry whose script builds out/ carries that variant as `cached`: the first job of the run to build it
// saves it to the Actions cache under the commit and the variant, and every later one restores it (gate.yml). The peer
// exclusion is mirror-only: MAWS's own checkout can fetch its peer. HOSTED_MAC_E2E serves both routes and mirror refuses
// a peer group, so the list cannot name one; under direct a peer group is hosted as if listed, on either lane (it takes a
// Mac on both), `Lane: no-hosted` keeping it on the Mac. Unsigned packaged can also take the direct Mac on a macOS lane when HOSTED_MAC_JOBS admits it, except
// on reserved final refs. Hosted packaged runs PACKAGED_HOSTED_SHARDS bare-suite shards, each building its app;
// self-hosted stays one unsharded job. Lane moves e2e groups only, not packaged.
// A fresh Mac-Backlog: trailer from ci-gate's account-wide count can overflow direct hosted e2e onto EC2 or the mini when
// its speed-weighted queue starts sooner than the hosted queue (fractional rounds at HOSTED_MAC_CAP slots, default five); ties stay hosted.
// HOSTED_MAC_ONLY_E2E excludes parity failures. Overflow retains the hosted retry policy and uses its target
// placement's timeout and self-hosted setup, and carries overflow: 'ec2' or 'mini' (the job name and ci-gate tail identify it). No sample: no change.
// MAC_MINI_OVERFLOW=off disables mini moves. Its normal placement's lanes must be free in MAC_MINI_LANES,
// published by the mini: absent, unreadable or stale publication holds both lanes, so no mini overflow before deployment.
// The variable itself (the plan step's env, read at plan time) carries `windows`, the mini's scheduled holds: one in force
// or starting within three hours that holds a lane this run's jobs take adds one advisory line (`mini_window`), never a move;
// the verdict and the windows in force move a bare default alone (above).
// The old full-round rule runs in shadow with independent queues. The entry point emits its count as the plan check's
// `EC2 overflow shadow` notice, `old_rule_count=<n>`, readable through the Checks annotations API for EC2 release accounting.
// The peer groups (PEER_E2E; the two-build check, e2e/cross-build.spec.ts): each runs this tree's app against another
// build's supervisor on one profile, and the reverse. The other build is the commit of the `Peer:` trailer (a push only),
// which scripts/ci-gate.sh resolves (the merge base with master, unless its --peer names another) beside each tree's
// wire as its manifest records it, `Peer-Wire:` and `Wire:` (major.minor). Whenever the two are a minor apart within one
// major the plan adds the peer groups itself to a run that tests code, one whose gates hold unit (or unit:darwin) or an
// e2e group, so every WIRE_MINOR bump is checked without anyone asking, class 1a and the default set included, while a
// static or probes check stays quick; not to a live run (its live groups alone) nor a `Selection: affected` one (never
// landing evidence). gate-peer-held supplies PEER_HELD_BY when an older run holds this tree and peer's check,
// suppressing the automatic join but never an explicit request. A peer group's job fetches the
// peer's one commit and builds it beside this tree (gate.yml): never a mirror job (maws-app has no history to
// fetch a peer from), the shared instances or the guest (it cannot build the peer there). A LAUNCHD_E2E peer
// group off direct hosting takes EC2 alone, never the home account. Its entry carries the `peer` sha; asked for
// without a Peer: trailer it has none, and its spec runs nothing.
// The named-peer groups (PEER_NAMED_E2E; the load scene's A/B/A, e2e/load.spec.ts) take that peer only when the run's
// gates name them: the plan never adds one, so no older run holds one either, and for every other purpose each is the
// MEASURED_E2E group it also is (its runner, its minutes, never hosted). Its entry carries `peer` and `peer_variant`, the
// variant its own script builds this tree with (variantOf), which gate.yml's peer step builds the peer as; a PEER_E2E
// group's entry names none, and its peer is built plain.
// Writes the switches, the runners and the e2e matrix to the job's outputs and the set to its summary. Run from the
// checkout's root.
import { appendFileSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { affected } from './gate-affected.mjs';
import { backlogOf, utcTimestampOf } from './gate-backlog.mjs';

const words = (text = '') => text.split(/[\s,]+/).filter(Boolean);
// `default` is the bare `pnpm e2e` set (after `pnpm build`, as `verify` orders them), which the e2e job narrows to the specs
// no other e2e group of the run collects (e2e-default-specs.mjs, Decision Log 60(2)); every other group is `e2e:<group>`.
const scriptOf = (group) => (group === 'default' ? 'e2e' : `e2e:${group}`);
// The reserved final refs' labels: a run whose ref starts `ci/<label>-` is that label's final run, where a final-bundle group
// writes the build it ran into the run's evidence (e2e/support/final-bundle.ts, which reads the ref the same way:
// GITHUB_REF or GITHUB_REF_NAME, less `refs/heads/`). The labels are the reporters' own (design's e1-final, dashboard's
// e2-final and p3f-final, connectors' h-final through MAWS_E2E_FINAL_BUNDLE), which gate-plan.test.mjs keeps equal.
// A hosted group would run on maws-app's ref and runner, so no bundle could reach the run: a final run hosts no group.
export const FINAL_LABELS = ['e1-final', 'e2-final', 'h-final', 'p3f-final'];
const refuse = (message) => {
  throw new Error(message);
};

const trailerOf = (env, key) =>
  (env.HEAD_MESSAGE ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.toLowerCase().startsWith(`${key.toLowerCase()}:`))
    .at(-1)
    ?.slice(key.length + 1)
    .trim();

// Peer eligibility precedes placement: a reusable holder can remove the only EC2 job before final planning.
// The default gate set always includes unit; explicit gates join the check only when they test code.
function peerOf(env, scripts) {
  const dispatched = env.EVENT === 'workflow_dispatch';
  const trailer = (key) => trailerOf(env, key);
  const live = dispatched ? env.INPUT_LIVE === 'true' : trailer('Live')?.toLowerCase() === 'yes';
  const gates = words(dispatched ? env.INPUT_GATES : trailer('Gates'));
  const peerGroups = new Set(words(env.PEER_E2E));
  const peer = (dispatched ? '' : trailer('Peer')) || '';
  if (peer && !/^[0-9a-f]{40}$/.test(peer)) refuse(`no such peer: ${peer} (a commit's full sha, as ci-gate.sh writes it)`);
  const wireOf = (key) => {
    const value = dispatched ? undefined : trailer(key);
    if (!value) return null;
    const [, major, minor] = /^(\d+)\.(\d+)$/.exec(value) ?? refuse(`no such wire: ${key}: ${value} (major.minor, as ci-gate.sh writes it)`);
    return { major: Number(major), minor: Number(minor), text: value };
  };
  const [treeWire, peerWire] = [wireOf('Wire'), wireOf('Peer-Wire')];
  const minorApart = peer !== '' && treeWire !== null && peerWire !== null && treeWire.major === peerWire.major && treeWire.minor !== peerWire.minor;
  const testsCode = gates.length === 0 || gates.some((gate) => gate === 'unit' || gate === 'unit:darwin' || gate.startsWith('e2e:'));
  // Expose eligibility before deduplication to gate-peer-held: a candidate uses this same rule, including when it
  // explicitly requested a peer group. PEER_HELD_BY suppresses only additions, never a group already in Gates.
  const peerCheck = { peer, minorApart, groups: minorApart && testsCode && !live && !trailer('Selection') ? [...peerGroups].filter((group) => scriptOf(group) in scripts) : [] };
  return { peerGroups, peer, treeWire, peerWire, minorApart, testsCode, peerCheck };
}

export const peerCheckOf = (env, scripts) => peerOf(env, scripts).peerCheck;

// Pure planning boundary: all workflow inputs (including its env lists and repository variables), and package scripts.
// The caller supplies now (epoch milliseconds) for snapshot freshness; absent time makes the advisory fail open.
// Output values are the exact strings GitHub receives; property order preserves GITHUB_OUTPUT byte for byte.
export function planOf(env, scripts, now, { docsOnly = false } = {}) {
  const cap = env.HOSTED_MAC_CAP || '5';
  if (!/^[0-9]+$/.test(cap) || !Number.isSafeInteger(Number(cap)) || Number(cap) <= 0) refuse('HOSTED_MAC_CAP must be a positive whole number');
  const hostedCap = Number(cap);
  const dispatched = env.EVENT === 'workflow_dispatch';
  const trailer = (key) => trailerOf(env, key);

  // The shared label alone: ci-kit registers the shared instances with nothing else, so no job asking for `self-hosted`
  // (today's, an old commit's) can reach one.
  const RUNNERS = {
    linux: 'ubuntu-24.04',
    macos: ['self-hosted', 'macOS', 'ARM64'],
    macHosted: 'macos-26',
    macEc2: ['self-hosted', 'macOS', 'ARM64', 'ci-kit-mac-ec2'],
    macHome: ['self-hosted', 'macOS', 'ARM64', 'ci-kit-mac-home'],
    macShared: ['ci-kit-mac-shared'],
    // ci-kit's VM lane: the exclusive instance or the guest; the guest alone; the guest under the trial slot's identity.
    macSolo: ['ci-kit-mac-solo'],
    macVm: ['ci-kit-mac-vm'],
    macVmTrial: ['ci-kit-mac-vm-trial'],
  };
  // ci-kit's bounds on the waits in its job-started hook; past one, the hook refuses the job with the `ci-kit: … rerun`
  // line ci-gate.sh relaunches. Added to the job's own minutes, so the refusal comes before GitHub's timeout.
  const MAC_EXCLUSIVE_WAIT_MINUTES = 10;
  const MAC_SHARED_WAIT_MINUTES = 60;
  // A solo job may land on the exclusive instance, so it carries that wait; a job that asks for the guest alone waits nowhere.
  const timeoutOn = (runner, minutes) =>
    minutes + (runner === RUNNERS.macos || runner === RUNNERS.macHome || runner === RUNNERS.macSolo || runner === RUNNERS.macEc2 ? MAC_EXCLUSIVE_WAIT_MINUTES : runner === RUNNERS.macShared ? MAC_SHARED_WAIT_MINUTES : 0);
  const poolBox = (cpus) => ['self-hosted', 'ci-kit-pool', `cpus-${cpus}`];
  // The guest's labels: a job asking for one of these may run in the guest.
  const GUEST = [RUNNERS.macSolo, RUNNERS.macVm, RUNNERS.macVmTrial];
  // A guest-eligible e2e job's transfers ride the Mac's uplink, Wi-Fi while its Ethernet passes no traffic: on
  // 2026-11-08 a job spent 29 minutes in checkout, setup-node and download-artifact before its first test and was cut at
  // its 40 (run 42453368238, e2e:connectors-oauth). The job carries this margin on top; its test step keeps the job's
  // former limit (`test_timeout`), so a hung test is caught as soon as before. Back to 0 once the Mac's uplink is fixed
  // (CI-opt's lesson 130, the uplink's friction entry).
  const UPLINK_MARGIN_MINUTES = 35;
  // On the pool the whole unit suite runs as UNIT_SHARDS jobs, `unit <k>/<n>`, each vitest's --shard=<k>/<n> on a box of
  // UNIT_CPUS. One vitest process keeps its box's cores only 55-70% busy (its main process transforms for every worker),
  // so more processes on more boxes end the suite sooner than more cores on one. Five or more shards, or 16-core shards,
  // turned suites red that wait on those transforms cold (TranscriptSlot's hooks under renderer-compiled); four shards of
  // eight cores did not (CI-opt's critical-path arms, 2026-10-21). The hosted Linux lane shards the same way, each shard
  // on its own 4-vCPU runner: the whole suite as one job there took 24 min and once ran past its 30 (runs 42454401786 and
  // 42454693155, 2026-11-08). A selected run that tests only the related suites, and a run on macOS, is the one job `unit`.
  const UNIT_SHARDS = 4;
  const UNIT_CPUS = 8;
  const CLASS1A_RUNNERS = {
    linux: { static: RUNNERS.linux, unit: RUNNERS.linux, probes: RUNNERS.linux },
    macos: { static: RUNNERS.macos, unit: RUNNERS.macos, probes: RUNNERS.macos },
    // Each pool job is a GCE VM of its own (Decision Log 52). static runs its checks at once and needs the 16-core box's
    // 32 GB (about 15 GB at its peak); unit's box is each shard's (UNIT_SHARDS).
    pool: { static: poolBox(16), unit: poolBox(UNIT_CPUS), probes: poolBox(2) },
  };
  const gateRunner = (env.GATE_RUNNER ?? '').toLowerCase();
  const class1a = ((dispatched ? env.INPUT_CLASS1A : trailer('Class1a')) || gateRunner || 'linux').toLowerCase();
  if (!Object.hasOwn(CLASS1A_RUNNERS, class1a)) refuse(`no such class-1a runner: ${class1a} (linux, macos or pool)`);
  // e2e-build's box: one `electron-vite build`, which exhausted V8's default heap (about 1 GB) in the 4 GB guest (widgets);
  // the workflow's NODE_OPTIONS lifts that limit to 5 GB. It follows class 1a onto the pool, where cpus-4's
  // c3d-highcpu-4, with 8 GB, holds that heap; off the pool it takes hosted Linux, whose 4 vCPU and 16 GB hold it too, so
  // a run routed off a pool that is down (ci-gate.sh --class1a linux) does not wait on e2e-build's box (run 46339693096
  // waited 8 h). The mirror route's hosted-Mac waiters still take the pool: such a run also needs --lane no-hosted, or the
  // direct route (HOSTED_MAC_ROUTE). Class 1a on macos builds there as well: out/ is a Linux-built artifact either way.
  const E2E_BUILD_BOX = class1a === 'pool' ? poolBox(4) : RUNNERS.linux;

  const lane = ((dispatched ? env.INPUT_RUNNER : trailer('Runner')) || env.GATE_E2E_RUNNER || (gateRunner === 'pool' ? '' : gateRunner) || 'linux').toLowerCase();
  if (lane !== 'linux' && lane !== 'macos') refuse(`no such runner: ${lane} (linux or macos; the pool takes class 1a and the POOL_E2E groups, through Class1a: pool)`);

  // Where `Lane:` sends the run's MAC_VM_E2E groups; none keeps them on [ci-kit-mac-solo]. `hosted` and `no-hosted` move
  // the run's e2e groups onto GitHub's hosted Macs or off them, and leave the guest's routing as with no lane.
  const LANES = { vm: RUNNERS.macVm, 'vm-trial': RUNNERS.macVmTrial };
  const laneAsked = ((dispatched ? env.INPUT_LANE : trailer('Lane')) || '').toLowerCase();
  if (laneAsked && !Object.hasOwn(LANES, laneAsked) && laneAsked !== 'hosted' && laneAsked !== 'no-hosted') refuse(`no such lane: ${laneAsked} (vm, vm-trial, hosted or no-hosted, through ci-gate.sh --lane; none for the default routing)`);
  const vmLane = Object.hasOwn(LANES, laneAsked) ? laneAsked : '';
  const hostedRoute = ((dispatched ? env.INPUT_HOSTED_ROUTE : trailer('Hosted-Route')) || env.HOSTED_MAC_ROUTE || 'mirror').toLowerCase();
  if (!['mirror', 'direct'].includes(hostedRoute)) refuse(`no such hosted route: ${hostedRoute} (mirror or direct)`);
  const direct = hostedRoute === 'direct';
  const ec2Off = env.MAC_EC2?.toLowerCase() === 'off';
  const finalRef = [env.GITHUB_REF, env.GITHUB_REF_NAME]
    .map((value) => value?.replace(/^refs\/heads\//, ''))
    .find((ref) => ref !== undefined && FINAL_LABELS.some((label) => ref.startsWith(`ci/${label}-`)));
  // No signing credentials: build:app disables identity discovery, mac.identity is null, and the helper
  // only invokes swiftc. HOSTED_MAC_JOBS admits packaged; Lane is an e2e override, not a packaged trial.
  const packagedHosted = direct && words(env.HOSTED_MAC_JOBS).includes('packaged') && lane === 'macos' && finalRef === undefined;
  // unit:darwin likewise: its guarded files read no keychain, launchd or TCC state, so a hosted Mac's fresh account tests
  // what the mini's does. Admitted, it leaves the mini's one exclusive desktop for macos-26 on any lane but a reserved
  // final ref's.
  const unitDarwinHosted = direct && words(env.HOSTED_MAC_JOBS).includes('unit:darwin') && lane === 'macos' && finalRef === undefined;

  const evidence = dispatched ? env.INPUT_EVIDENCE === 'true' : trailer('Evidence')?.toLowerCase() === 'yes';
  const live = dispatched ? env.INPUT_LIVE === 'true' : trailer('Live')?.toLowerCase() === 'yes';
  const asked = dispatched ? env.INPUT_GATES : trailer('Gates');
  const defaults = ['static', 'unit', 'probes', ...(lane === 'macos' ? ['unit:darwin', ...words(env.CLASS1_E2E).filter((group) => scriptOf(group) in scripts).map((group) => `e2e:${group}`)] : []), ...(packagedHosted ? ['packaged'] : [])];
  const gates = new Set(words(asked).length > 0 ? words(asked) : defaults);
  // P4-A2 (X34): a live run takes the tool-time guard's heavy-case fixture beside the live groups it names (LIVE_GUARD_E2E,
  // LIVE_E2E groups that spend nothing), so every gate that runs live specs holds the heaviest known cases under the bound.
  if (live) for (const group of words(env.LIVE_GUARD_E2E)) gates.add(`e2e:${group}`);
  // The peer groups, and the trailers that name their peer: a full sha (it reaches the job's `git fetch`) and two wires.
  const { peerGroups, peer, treeWire, peerWire, minorApart, testsCode, peerCheck } = peerOf(env, scripts);
  const namedPeerGroups = new Set(words(env.PEER_NAMED_E2E));
  const peerAdditions = peerCheck.groups.filter((group) => !gates.has(`e2e:${group}`));
  const heldBy = /^(\d+) (queued|in_progress|waiting|succeeded|plan (?:queued|in_progress|waiting|pending|requested))$/.exec(env.PEER_HELD_BY ?? '');
  const peerJoined = heldBy ? [] : peerAdditions;
  for (const group of peerJoined) gates.add(`e2e:${group}`);
  // The missing Mac job is replaced by a hosted-Linux verdict waiter, never by an unobserved dependency. The mini's
  // queue has reached 71 minutes before the peer job's 25-minute bound; leave both room within the hosted job's limit.
  const peerWait = heldBy ? peerAdditions.map((group) => ({ group, run: heldBy[1], timeout: 180, wait: 175 })) : [];

  const unknown = [...gates].filter((gate) => !['static', 'unit', 'unit:darwin', 'probes', 'packaged'].includes(gate) && !(gate.startsWith('e2e:') && scriptOf(gate.slice(4)) in scripts));
  if (unknown.length > 0) refuse(`no such gate: ${unknown.join(', ')} (static, unit, unit:darwin, probes, packaged, e2e:default or e2e:<group> with a package.json script)`);
  // The packaged app's e2e scripts read dist/, which only the packaged job builds.
  const packagedOnly = [...gates].filter((gate) => gate.startsWith('e2e:') && /(^|:)packaged$/.test(gate.slice(4)));
  if (packagedOnly.length > 0) refuse(`${packagedOnly.join(', ')} run inside the packaged gate, after its build: ask with Gates: packaged`);

  // A live run takes the live groups and nothing else: beside them `default` would run every live spec its bare set
  // collects. A live group runs only in a live run: two of them spend under their own scripts' flag (Decision Log 75).
  const launchd = new Set(words(env.LAUNCHD_E2E));
  const liveLaunchd = live ? [...launchd].filter((group) => gates.has(`e2e:${group}`)) : [];
  if (liveLaunchd.length > 0) refuse(`LAUNCHD_E2E groups never run in the home account, including a live run: ${liveLaunchd.join(', ')}`);
  const liveGroups = words(env.LIVE_E2E).map((group) => `e2e:${group}`);
  const notLive = live ? [...gates].filter((gate) => !liveGroups.includes(gate)) : [];
  if (notLive.length > 0) refuse(`a live run takes only the live e2e groups (${liveGroups.join(', ')}), not ${words(asked).length > 0 ? notLive.join(', ') : 'the default set'}: ask with Gates: naming those alone (ci-gate.sh --live --gates e2e:<group>,…)`);
  const dryGroups = words(env.DRY_E2E).map((group) => `e2e:${group}`);
  const paid = live ? [] : [...gates].filter((gate) => liveGroups.includes(gate) && !dryGroups.includes(gate));
  if (paid.length > 0) refuse(`${paid.join(', ')} run only in a live run, a paid one: ask with Live: yes (ci-gate.sh --live)`);

  // A Linux lane runs only the groups §3.1's table found green there; the rest are macOS work, refused here rather than
  // scheduled to fail.
  const linux = new Set(words(env.LINUX_E2E));
  const macOnly = lane === 'linux' ? [...gates].filter((gate) => gate.startsWith('e2e:') && !linux.has(gate.slice(4)) && !peerGroups.has(gate.slice(4))) : [];
  if (macOnly.length > 0) refuse(`${macOnly.join(', ')} run on the macOS runner (§3.1): ask with Runner: macos (ci-gate.sh --runner macos)`);

  const libreoffice = new Set(words(env.LIBREOFFICE_E2E));
  const poppler = new Set(words(env.POPPLER_E2E));
  // The timing-measured groups: on a Mac their job waits first for the desktop to settle, with a longer timeout.
  const measured = new Set(words(env.MEASURED_E2E));
  // E2E_MINUTES: a group whose own run needs more than its class's minutes, `name=minutes`, before its runner's start wait
  // is added. Refused, whatever the run, when an entry is not that form, its minutes not a positive whole number, or its
  // name no group with a package script. At most 300: GitHub-hosted jobs stop at 360 minutes (docs.github.com/en/actions/
  // reference/limits; self-hosted allow 5 days), and the longest wait added on top is MAC_SHARED_WAIT_MINUTES, 60.
  const MAX_OWN_MINUTES = 300;
  const ownMinutes = new Map(words(env.E2E_MINUTES).map((entry) => {
    const [, group, minutes] = /^([^=]+)=([1-9]\d*)$/.exec(entry) ?? refuse(`E2E_MINUTES: ${entry} is not <group>=<minutes>, a positive whole number of minutes`);
    // A huge decimal passes the pattern and becomes Infinity, which JSON writes as null: refuse past the cap, as for a malformed entry.
    if (!(Number.isSafeInteger(Number(minutes)) && Number(minutes) <= MAX_OWN_MINUTES)) refuse(`E2E_MINUTES: ${entry} is not <group>=<minutes>, a positive whole number of minutes, at most ${MAX_OWN_MINUTES}`);
    if (!(scriptOf(group) in scripts)) refuse(`E2E_MINUTES names ${group}, which has no ${scriptOf(group)} script`);
    return [group, Number(minutes)];
  }));
  // The groups that need what only the mini's exclusive instance has (ClaudeUsage's relay): the home Mac on a macOS lane.
  const home = new Set(words(env.MAC_HOME_E2E));
  // desk-web, sheet-page and fleet-web, the POOL_E2E groups, are one Playwright worker each; a cpus-4 box is a c3d-highcpu-4 with 8 GB, where cpus-2's
  // e2-highcpu-2 has 2 GB for the build, two browsers and the hub double, at about the same price (Decision Log 68).
  const offMac = new Set(words(env.POOL_E2E));
  // MAC_SHARED_E2E less what never shares the desktop (the spec's "What it must not be"): a measured group, whose bounds
  // were calibrated alone, and a foreground one, whose cases test the app in front. An unknown name matches no job.
  const foreground = (group) => /(^|\s)MAWS_E2E_FOREGROUND=1\s/.test(scripts[scriptOf(group)] ?? '');
  const listedShared = words(env.MAC_SHARED_E2E);
  const keptAlone = listedShared.filter((name) => name !== 'unit:darwin' && (measured.has(name) || foreground(name)));
  const macShared = new Set(listedShared.filter((name) => !keptAlone.includes(name)));
  // The out/ variant a group's job restores in the guest: its script's leading `scripts/e2e-build.sh <variant> &&`, read as
  // e2e-default-specs.mjs reads it, and `plain` for `default`, whose `pnpm build` builds out/ with MAWS_HARNESS unset;
  // undefined for a group that builds another way or not at all.
  const variantOf = (group) => (group === 'default' ? 'plain' : /^scripts\/e2e-build\.sh (harness|plain) && /.exec((scripts[scriptOf(group)] ?? '').trim())?.[1]);
  // MAC_VM_E2E less the measured groups, which keep the host's exclusive instance their bounds were calibrated on, and the
  // groups whose out/ e2e-build cannot make (unit:darwin builds none).
  const listedVm = words(env.MAC_VM_E2E);
  const keptOffVm = listedVm.filter((name) => measured.has(name));
  const unbuilt = listedVm.filter((name) => name !== 'unit:darwin' && !measured.has(name) && variantOf(name) === undefined);
  // The mini's scheduled holds (ci-kit's MAC_MINI_LANES `windows`: each active or starting within six hours, UTC to the
  // minute, start inclusive, end exclusive). When one in force now or starting within MINI_WINDOW_AHEAD holds a lane a
  // job of this run takes, the summary says so, once, and `mini_window` carries the line for ci-gate.sh to print at
  // launch. Advisory: an absent or unreadable value or a malformed entry says nothing and moves no job but a bare
  // default (below), and a window is an absolute time, so the value's own age does not matter. A host job takes the host
  // lane, a guest-only job the VM lane, and a solo job either (ci-kit admits a solo placement only while both are free).
  const MINI_WINDOW_AHEAD = 3 * 3600_000;
  const minuteOf = (value) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/.test(value)) return NaN;
    const time = Date.parse(value);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 16) === value.slice(0, 16) ? time : NaN;
  };
  const miniLanes = (() => {
    try {
      const lanes = JSON.parse(env.MAC_MINI_LANES ?? '');
      return lanes?.v === 1 ? lanes : null;
    } catch {
      return null;
    }
  })();
  const windows = (Array.isArray(miniLanes?.windows) ? miniLanes.windows : []).flatMap((window) => {
    const [from, until] = [minuteOf(window?.from), minuteOf(window?.until)];
    const lanes = window?.lanes;
    const ok = from < until && Array.isArray(lanes) && lanes.length > 0 && lanes.every((name) => name === 'host' || name === 'vm') && typeof window.why === 'string';
    return ok ? [{ from, until, lanes, why: window.why.replace(/\p{Cc}+/gu, ' ').trim() }] : [];
  }).filter(({ from, until }) => Number.isFinite(now) && until > now && from <= now + MINI_WINDOW_AHEAD).sort((a, b) => a.from - b.from);
  // A lane the mini holds now: its verdict (`host`, `vm`) when at most five minutes old and not ahead of this clock, as
  // ci-kit's consumers and the backlog's lanes read it, each lane `free` or `held`, or a window in force that names it.
  // Unknown is not held here: only a bare default reads it, and unknown leaves it where it was.
  const verdictAge = now - utcTimestampOf(miniLanes?.at);
  const verdictFresh = Number.isFinite(verdictAge) && verdictAge >= 0 && verdictAge <= 300_000 && ['host', 'vm'].every((name) => miniLanes[name] === 'free' || miniLanes[name] === 'held');
  const laneHeld = (name) => (verdictFresh && miniLanes[name] === 'held') || windows.some(({ from, lanes }) => from <= now && lanes.includes(name));
  // `default` alone, with no other e2e group and no DefaultBeside, runs the bare set: every spec, more than a guest job's
  // bounds hold once its transfers over the Mac's uplink are counted (run 43435030658: 18 minutes of setup, then the
  // tests past ci-kit's 50-minute job bound for the guest; on the host the bare set's tests took 37 minutes on
  // 2026-12-19, run 50541973015, against the guest's 45-minute test step at 1.3-1.7x the host's time). So the bare set
  // keeps the host; default beside others, its own specs, may take the guest. Ticket 1184: where the run asks for the
  // guest, a `Lane:` to it, or no `Lane:` at all while the mini holds the host lane and not the VM lane, a bare default would
  // otherwise wait out the hold or never reach the guest. There it runs its own specs as inside the whole class 1 set,
  // CLASS1_E2E's other groups becoming its `default_beside`, and is guest-eligible as any MAC_VM_E2E group: on the
  // lane's label, else [ci-kit-mac-solo], with e2e-build's plain out/. With no class 1 group to stand beside, its own
  // specs would be the bare set, so it keeps the host.
  const otherE2e = [...gates].some((gate) => gate.startsWith('e2e:') && gate !== 'e2e:default') || (!dispatched && words(trailer('DefaultBeside')).some((name) => name.replace(/^e2e:/, '') !== 'default'));
  const class1Beside = words(env.CLASS1_E2E).filter((group) => group !== 'default' && scriptOf(group) in scripts);
  const guestAsked = vmLane ? `under Lane: ${vmLane}` : !laneAsked && laneHeld('host') && !laneHeld('vm') ? 'with the host lane held' : '';
  const bareToGuest = listedVm.includes('default') && !otherE2e && guestAsked !== '' && class1Beside.length > 0;
  const bareDefault = listedVm.includes('default') && !otherE2e && !bareToGuest ? ['default'] : [];
  const macVm = new Set(listedVm.filter((name) => !measured.has(name) && !unbuilt.includes(name) && !bareDefault.includes(name)));
  const onMac = (name) => (macVm.has(name) && vmLane ? LANES[vmLane] : macShared.has(name) ? RUNNERS.macShared : macVm.has(name) ? RUNNERS.macSolo : RUNNERS.macos);
  const launchdConflicts = [...launchd].flatMap((group) => [
    measured.has(group) && `${group} (MEASURED_E2E)`, home.has(group) && `${group} (MAC_HOME_E2E)`,
    listedShared.includes(group) && `${group} (MAC_SHARED_E2E)`,
  ].filter(Boolean));
  if (launchdConflicts.length > 0) refuse(`LAUNCHD_E2E names what can run in the home account: ${launchdConflicts.join(', ')}`);
  // Hosted and overflow placements are chosen first. Unit daemons outside those routes must never reach the
  // home account through exclusive, solo or shared labels: only a proven guest group (never a peer), else EC2.
  const placed = (group) => {
    if (launchd.has(group)) return !peerGroups.has(group) && macVm.has(group) ? (LANES[vmLane] ?? RUNNERS.macVm) : RUNNERS.macEc2;
    return peerGroups.has(group) ? RUNNERS.macos : lane === 'macos' && (measured.has(group) || home.has(group) || live) ? RUNNERS.macHome : !offMac.has(group) ? (lane === 'macos' ? onMac(group) : RUNNERS[lane]) : class1a === 'pool' ? poolBox(4) : RUNNERS.linux;
  };
  // The hosted Macs. Why a group never goes there, if it never does: its selection is the whole run's (`default`), its
  // bounds the mini's (measured), it spends (live), it needs a credential (secret), it needs the mini (home), or it never
  // takes a Mac (pool).
  const secret = new Set(words(env.MAC_SECRET_E2E));
  const liveOnes = new Set([...words(env.LIVE_E2E), ...words(env.LIVE_GUARD_E2E)]);
  const notHosted = (group) =>
    [group === 'default' && 'default', measured.has(group) && 'measured', liveOnes.has(group) && 'live', secret.has(group) && 'secret', home.has(group) && 'home', offMac.has(group) && 'pool', !direct && peerGroups.has(group) && 'peer'].filter(Boolean);
  const named = (groups, prefix = '') => groups.map((group) => `${prefix}${group} (${notHosted(group).join(', ')})`).join(', ');
  const listedHosted = words(env.HOSTED_MAC_E2E);
  const contradictions = listedHosted.filter((group) => notHosted(group).length > 0);
  if (contradictions.length > 0) refuse(`HOSTED_MAC_E2E names what never goes to a hosted Mac: ${named(contradictions)}`);
  // A peer group takes a Mac on either lane (placed, below), so under direct it takes the hosted one on either, unlisted.
  const directPeer = (group) => direct && peerGroups.has(group);
  const hostable = (group) =>
    (lane === 'macos' || directPeer(group)) && !live && notHosted(group).length === 0 &&
    (laneAsked === 'hosted' || (laneAsked !== 'no-hosted' && (listedHosted.includes(group) || directPeer(group)) && !(vmLane && listedVm.includes(group))));
  const hostedOf = (group) => finalRef === undefined && hostable(group);
  // The waiter: the pool's smallest box, about $0.0006 a minute while it waits. Its timeout is above the waiter's own
  // 95-minute deadline and under the pool's 120-minute bound on a box's run.
  const HOSTED_WAITER = poolBox(2);
  const HOSTED_TIMEOUT_MINUTES = 100;
  // Cold hosted setup/build and the slower CPU, not queue/waiter time. Mirror runs 40631170883 (document)
  // and 40631172347 (terminal) took 2m51s and 4m11s; the original spike's slowest groups took 14m.
  // Keep each group's own budget, adding 15 minutes for that overhead, also for the peer's second build.
  const HOSTED_MARGIN_MINUTES = 15;
  // The bare suite's shards on a hosted Mac, each within 30 + HOSTED_MARGIN_MINUTES (gate-offload Decision Log 164). Two
  // outgrew it by 2026-12-07: each half ran 28-36 min serially (workers: 1), and with setup (2.5-4 min) and the app's
  // build (4.4-10 min) packaged 1/2 was cut at 45 min with no test failed (runs 47769950859, 47788614775). The job
  // splits the files by the tests the list does not skip (packaged-shard.mjs); on 12-07's suite four shards run 67 to
  // 122 tests, 12 to 24 min (the 372 took about 70 min in all), so each job about 20-38 min.
  const PACKAGED_HOSTED_SHARDS = 4;
  // A peer group's minutes: the peer's fetch, install and build, this tree's build and the spec's two crossings, which
  // took 3 min 22 s on the mini (run 40495960740: the peer 47 s, this tree's build 40 s, the crossings 1.4 min), four
  // times over for a cold store or a slow Mac.
  const PEER_MINUTES = 15;
  // The caller counts the configured quota-sharing repos; capped hosted counts are lower bounds, favoring today's placement.
  // Both self-hosted queues must be complete. Missing, failed or stale samples never move work.
  // Lane: hosted asks for the hosted Macs themselves (a trial or an admission): nothing of it moves, whatever a sample says.
  const backlog = !dispatched && direct && laneAsked !== 'hosted' ? backlogOf(trailer('Mac-Backlog'), now) : null;
  // Sampling/cache/plan startup must not renew the mini publisher's five-minute availability lease.
  if (backlog?.v === 2) {
    const lanesAge = now - utcTimestampOf(backlog.lanesAt);
    if (!Number.isFinite(lanesAge) || lanesAge < 0 || lanesAge > 300_000) {
      backlog.miniHost = 'held';
      backlog.miniVm = 'held';
    }
  }
  const hostedOnly = new Set(words(env.HOSTED_MAC_ONLY_E2E));
  // CI-opt's 2026-10-31 analysis of MAWS jobs, 2026-10-28 to 10-31: median self-hosted/hosted runtime ratio
  // over 29 groups with 3+ runs on each side (self-hosted: mini or EC2; hosted: macos-26).
  const SELF_HOSTED_RUNTIME_RATIO = 0.46;
  // Conservative shared capacity: host and guest can each run one, but measured runs and holds take the host.
  const MINI_SLOTS = 1;
  const sent = { hosted: 0, ec2: 0, mini: 0 };
  const shadowSent = { hosted: 0, ec2: 0 };
  const overflowOf = (group, queue, shadow = false) => {
    if (!backlog || hostedOnly.has(group)) return false;
    const ec2Ahead = (backlog.ec2 === 'busy' ? 1 : 0) + backlog.ec2Queued + queue.ec2;
    const hostedAhead = (backlog.hostedRunning + backlog.hostedQueued + queue.hosted - hostedCap) / hostedCap;
    // Preserve the EC2-only old predicate and its independent queue, even after EC2's release.
    if (shadow) return backlog.ec2 !== 'offline' && ec2Ahead < Math.max(0, Math.floor(hostedAhead)) ? 'ec2' : false;
    let target = false, soonest = hostedAhead;
    const ec2Start = ec2Ahead * SELF_HOSTED_RUNTIME_RATIO;
    if (!ec2Off && backlog.ec2 !== 'offline' && ec2Start < soonest) {
      target = 'ec2'; soonest = ec2Start;
    }
    const where = placed(group);
    const lanesFree = GUEST.includes(where)
      ? backlog.miniVm === 'free' && (where !== RUNNERS.macSolo || backlog.miniHost === 'free')
      : backlog.miniHost === 'free';
    // A launchd group's normal placement may be EC2 alone, which is not a mini target.
    if (backlog.v === 2 && backlog.mini !== 'offline' && env.MAC_MINI_OVERFLOW !== 'off' && where !== RUNNERS.macEc2 && lanesFree) {
      const miniStart = (backlog.miniRunning + backlog.miniQueued + queue.mini) * SELF_HOSTED_RUNTIME_RATIO / MINI_SLOTS;
      // A tie with hosted stays hosted; between self-hosted targets it favors the mini.
      if (miniStart < soonest || (target === 'ec2' && miniStart === soonest)) target = 'mini';
    }
    return target;
  };
  // A group's minutes before its runner's start wait: its own on E2E_MINUTES, else its class's.
  const minutesOf = (group) => ownMinutes.get(group) ?? (measured.has(group) ? (variantOf(group) ? 60 : 45) : peerGroups.has(group) ? PEER_MINUTES : 30);
  // One e2e matrix entry: the group on `where`, as hosting and overflow left it.
  const entryOf = (group, where, { eligible = false, hosted = false, overflow = false } = {}) => {
    const runner = JSON.stringify(where);
    const onGuest = GUEST.includes(where);
    const guest = onGuest ? { variant: variantOf(group) } : {};
    // A measured group's guard may wait 15 minutes, and a second after its build when its script builds out/ (gate.yml).
    const prebuild = measured.has(group) ? variantOf(group) : undefined;
    const minutes = minutesOf(group);
    const testTimeout = timeoutOn(where, minutes);
    const timeout = hosted ? (direct ? minutes + HOSTED_MARGIN_MINUTES : HOSTED_TIMEOUT_MINUTES) : testTimeout + (onGuest ? UPLINK_MARGIN_MINUTES : 0);
    // The build took 39% of the direct Macs' job time (23 jobs, 2026-10-28: 140 s of 368 s at the median), and a set larger
    // than the account's 5 Macs runs in rounds, whose later jobs can restore what the first ones built.
    const cached = hosted && direct ? variantOf(group) : undefined;
    return { group, script: scriptOf(group), slug: group.replace(/[^\w-]/g, '-'), build: group === 'default' && !onGuest, libreoffice: libreoffice.has(group), poppler: poppler.has(group), measured: measured.has(group), ...(launchd.has(group) && { launchd: true }), ...(prebuild && { prebuild }), ...(hosted && { hosted }), ...(overflow && { overflow }), ...(eligible && direct && notHosted(group).length === 0 && { retry: true }), ...(cached && { cached }), runner, timeout, ...(onGuest && { test_timeout: testTimeout }), ...guest, ...((peerGroups.has(group) || namedPeerGroups.has(group)) && peer && { peer }), ...(namedPeerGroups.has(group) && peer && variantOf(group) && { peer_variant: variantOf(group) }) };
  };
  const e2e = [...gates]
    .filter((gate) => gate.startsWith('e2e:'))
    .map((gate) => {
      const group = gate.slice(4);
      const eligible = hostedOf(group);
      const overflow = eligible && direct && overflowOf(group, sent);
      const hosted = eligible && !overflow;
      if (eligible && direct) {
        sent[overflow || 'hosted']++;
        shadowSent[overflowOf(group, shadowSent, true) ? 'ec2' : 'hosted']++;
      }
      const where = overflow === 'ec2' ? RUNNERS.macEc2 : hosted ? (direct ? RUNNERS.macHosted : HOSTED_WAITER) : placed(group);
      if (launchd.has(group) && where === RUNNERS.macEc2 && ec2Off) refuse(`LAUNCHD_E2E group ${group} needs EC2, but MAC_EC2 is off; it must never run in the home account`);
      return entryOf(group, where, { eligible, hosted, overflow });
    });

  // Mini copies (a push only): scripts/ci-gate.sh writes one `MiniCopy: <group> <paths>` trailer for each e2e group it
  // asked for whose specs reach a path under e2e/ the change edits (its spec-import graph, ci-gate-e2e-coverage.mjs), or
  // `MiniCopy: none (<reason>)` under --no-mini-copy. Scenes went green on GitHub's hosted Macs and red on the mini, so a
  // group this run puts off the mini, hosted or on EC2, runs once more on it: in the guest when it is guest-eligible
  // (MAC_VM_E2E, never a peer group) and its bound fits a guest job (below), else on the mini's exclusive instance,
  // `RUNNERS.macHome` (today's three labels alone also match the EC2 Mac, where a copy would prove nothing), unless it is
  // LAUNCHD_E2E, which never runs in the home account. A group already on the mini, or never on a Mac (POOL_E2E, a Linux
  // lane), gets none; a
  // reserved final ref hosts nothing, so it copies nothing. A copy is the group's entry on that runner with `copy: true`,
  // slug `<slug>-mini` (its artifacts beside the original's), no retry (as the group runs on the mini when nothing hosts
  // it) and its runner's timeout. Host copies join e2e_host, named `e2e:<group> (mini copy)`. Guest copies share guest
  // jobs, e2e_copy, since each guest job boots a VM of its own (13-18 minutes before its first test): as few as hold
  // them, each running its groups one after another in a step of their own (gate.yml's e2e-copy).
  const miniCopyLines = dispatched ? [] : (env.HEAD_MESSAGE ?? '').split('\n').map((line) => /^MiniCopy:(.*)$/i.exec(line.trim())?.[1].trim()).filter((value) => value !== undefined);
  const optOut = miniCopyLines.map((value) => /^none(?:\s+\((.*)\))?$/i.exec(value)).find(Boolean);
  const candidates = optOut ? [] : miniCopyLines.map((value) => /^([A-Za-z0-9._:-]+)\s*(.*)$/.exec(value)).filter(Boolean).map(([, group, paths]) => ({ group, paths }));
  const onTheMini = [RUNNERS.macos, RUNNERS.macHome, RUNNERS.macShared, ...GUEST].map((runner) => JSON.stringify(runner));
  // The guest copies' jobs. ci-kit's VM lane ends a guest job 100 minutes after it took it (CI_KIT_VM_JOB_BOUND on the
  // mini), and its own rule for that bound is a job's longest timeout plus 10, so a copy job's timeout stays within 90:
  // the uplink's margin once (checkout, setup and the out/ downloads), then each group's step in turn. A step is bounded
  // by its group's E2E_MINUTES, else COPY_STEP_MINUTES: the slowest hosted-eligible guest groups' test steps took 7
  // minutes on a hosted Mac and 5 in the guest (120 runs to 2026-11-13), and a group's class minutes, 30, would leave
  // one group to a job. A job holds at most COPY_STEPS groups, gate.yml's step slots. A group whose own step alone
  // would pass the 90 takes the home host instead, or no copy when it is LAUNCHD_E2E.
  const COPY_JOB_MINUTES = 90;
  const COPY_STEP_MINUTES = 15;
  const COPY_STEPS = 3;
  const copyStepMinutes = (group) => ownMinutes.get(group) ?? COPY_STEP_MINUTES;
  const copies = [];
  const copiesKept = [];
  for (const { group, paths } of candidates) {
    const original = e2e.find((entry) => entry.group === group);
    if (!original || copies.some((copy) => copy.group === group) || copiesKept.some((kept) => kept.group === group)) continue;
    const offMini = original.hosted || original.runner === JSON.stringify(RUNNERS.macEc2);
    const why = onTheMini.includes(original.runner) ? 'already on the mini' : !offMini ? 'never on a Mac' : '';
    const guestEligible = !why && macVm.has(group) && !peerGroups.has(group);
    const tooLong = guestEligible && UPLINK_MARGIN_MINUTES + copyStepMinutes(group) > COPY_JOB_MINUTES ? `its ${copyStepMinutes(group)} minutes pass a guest job's ${COPY_JOB_MINUTES}` : '';
    const guestCopy = guestEligible && !tooLong;
    if (why || (!guestCopy && launchd.has(group))) {
      copiesKept.push({ group, paths, why: why || (tooLong ? `${tooLong}, and LAUNCHD_E2E never runs in the home account` : 'LAUNCHD_E2E and not guest-eligible, so never in the home account') });
      continue;
    }
    copies.push({ ...entryOf(group, guestCopy ? RUNNERS.macVm : RUNNERS.macHome), slug: `${original.slug}-mini`, copy: true, paths, ...(tooLong && { tooLong }) });
  }
  const e2eCopy = [];
  for (const copy of copies.filter((entry) => entry.variant !== undefined)) {
    const minutes = copyStepMinutes(copy.group);
    const step = { group: copy.group, script: copy.script, slug: copy.slug, minutes, ...(copy.launchd && { launchd: true }) };
    const job = e2eCopy.find((held) => held.copies.length < COPY_STEPS && held.timeout + minutes <= COPY_JOB_MINUTES);
    if (job) {
      job.copies.push(step);
      job.timeout += minutes;
      job.variants = [...new Set([...job.variants, copy.variant])].sort();
      job.libreoffice ||= copy.libreoffice;
      job.poppler ||= copy.poppler;
      job.launchd ||= Boolean(copy.launchd);
    } else e2eCopy.push({ copies: [step], runner: copy.runner, timeout: UPLINK_MARGIN_MINUTES + minutes, variants: [copy.variant], libreoffice: copy.libreoffice, poppler: copy.poppler, launchd: Boolean(copy.launchd) });
  }
  // A guest copy's entry in `e2e` carries its job's bounds, the job's timeout and its own step's.
  for (const job of e2eCopy) {
    job.groups = job.copies.map((step) => step.group).join(', ');
    for (const step of job.copies) Object.assign(copies.find((copy) => copy.group === step.group), { timeout: job.timeout, test_timeout: step.minutes });
  }
  // The copies' matrix entries, without the paths the summary names.
  const planned = [...e2e, ...copies.map((copy) => Object.fromEntries(Object.entries(copy).filter(([key]) => key !== 'paths' && key !== 'tooLong')))];
  const e2eHosted = e2e.filter((entry) => entry.hosted && !direct);
  const e2eHost = planned.filter((entry) => entry.variant === undefined && (!entry.hosted || direct));
  const e2eVm = e2e.filter((entry) => entry.variant !== undefined);
  const e2eBuild = [...new Set([...e2eVm, ...planned.filter((entry) => entry.copy && entry.variant !== undefined)].map((entry) => entry.variant))].sort();
  const unitDarwinRunner = unitDarwinHosted ? RUNNERS.macHosted : onMac('unit:darwin');

  // Group names; an `e2e:` prefix, as --gates writes them, is read as the group.
  // A bare default the guest takes (bareToGuest, above) stands beside the class 1 set; one placed elsewhere (measured,
  // home, a Linux lane) stays the bare set.
  const ownInGuest = bareToGuest && e2e.some((entry) => entry.group === 'default' && entry.variant !== undefined);
  const defaultBeside = ownInGuest ? class1Beside : dispatched ? [] : [...new Set(words(trailer('DefaultBeside')).map((name) => name.replace(/^e2e:/, '')))].filter((group) => group !== 'default');

  const selectionAsked = dispatched ? undefined : trailer('Selection')?.toLowerCase();
  if (selectionAsked !== undefined && selectionAsked !== 'affected') refuse(`no such selection: ${selectionAsked} (affected, through ci-gate.sh --affected)`);
  const selection = selectionAsked && affected(env.HEAD_MESSAGE ?? '');

  const has = (gate) => String(gates.has(gate));
  // The docs job runs on every run that selects static: on a docs-only diff it replaces static, otherwise it runs beside
  // it, so a branch that changes code and docs together is held to the docs check too. A run without static gets none.
  // docsOnly comes from the workflow checkout, not a caller-controlled trailer or input. Other gates stay selected.
  const docsRuns = gates.has('static');
  const docsReplacesStatic = docsRuns && docsOnly;
  if (docsReplacesStatic) { gates.delete('static'); gates.add('docs'); }
  const runners = CLASS1A_RUNNERS[class1a];
  const pool = (class1a === 'pool' && (['static', 'unit', 'probes'].some((gate) => gates.has(gate)) || e2e.some((entry) => offMac.has(entry.group)) || e2eBuild.length > 0)) || e2eHosted.length > 0;
  // The unit job's matrix: its shards, each with the `--shard` value and the suffix of its JUnit artifact's name
  // (test-results-unit-<k>of<n>-<attempt>, which ci-kit's test-history collector reads as one `unit` report), or the one
  // unsharded job.
  const shards = (class1a === 'pool' || class1a === 'linux') && !selection?.related ? UNIT_SHARDS : 1;
  const unitShards = shards > 1 ? Array.from({ length: shards }, (_, i) => ({ shard: `${i + 1}/${shards}`, slug: `-${i + 1}of${shards}` })) : [{ shard: '', slug: '' }];
  // The jobs' minutes outside the e2e matrix (whose entries carry their own); packaged's hosted bound is set below.
  const timeouts = { static: timeoutOn(runners.static, 30), unit: timeoutOn(runners.unit, 30), probes: timeoutOn(runners.probes, 30), unit_darwin: unitDarwinHosted ? 30 + HOSTED_MARGIN_MINUTES : timeoutOn(unitDarwinRunner, 30) };
  const outputs = {
    static: has('static'), unit: has('unit'), unit_darwin: has('unit:darwin'), probes: has('probes'), e2e: JSON.stringify(planned),
    static_runner: JSON.stringify(runners.static), unit_runner: JSON.stringify(runners.unit), probes_runner: JSON.stringify(runners.probes), pool: String(pool),
    packaged: has('packaged'), evidence: String(evidence), live: String(live), default_beside: JSON.stringify(defaultBeside),
    unit_shards: JSON.stringify(unitShards), unit_darwin_runner: JSON.stringify(unitDarwinRunner), timeouts: JSON.stringify(timeouts),
    e2e_host: JSON.stringify(e2eHost), e2e_vm: JSON.stringify(e2eVm), e2e_build: JSON.stringify(e2eBuild), e2e_build_runner: JSON.stringify(E2E_BUILD_BOX),
    e2e_hosted: JSON.stringify(e2eHosted), peer_wait: JSON.stringify(peerWait), e2e_copy: JSON.stringify(e2eCopy),
  };
  // Each hosted shard builds once. The first owns the small checks; keeping them together preserves their order
  // and leaves the other shard bare-only. Self-hosted routes keep one build and every check on the one Mac.
  const packagedShards = packagedHosted
    ? Array.from({ length: PACKAGED_HOSTED_SHARDS }, (_, i) => ({ shard: `${i + 1}/${PACKAGED_HOSTED_SHARDS}`, slug: `-${i + 1}of${PACKAGED_HOSTED_SHARDS}`, checks: i === 0 }))
    : [{ shard: '', slug: '', checks: true }];
  outputs.packaged_shards = JSON.stringify(packagedShards);
  if (packagedHosted) {
    outputs.packaged_runner = JSON.stringify(RUNNERS.macHosted);
    outputs.timeouts = JSON.stringify({ ...timeouts, packaged: 30 + HOSTED_MARGIN_MINUTES });
  }
  const from = words(asked).length > 0 ? (dispatched ? 'the `gates` input' : 'the `Gates:` trailer') : `the default (class 1a, with unit:darwin and class 1 e2e on a macOS lane${packagedHosted ? ', and packaged where it takes a hosted Mac' : ''})`;
  const beside = defaultBeside.length > 0 ? ` Default beside: ${defaultBeside.join(', ')}.` : '';
  // The groups placed off the lane's runner: on the pool, or on the hosted Linux runner beside a macOS lane.
  const moved = e2e.filter((entry) => offMac.has(entry.group) && entry.runner !== JSON.stringify(RUNNERS[lane])).map((entry) => entry.group);
  const pooledNote = moved.length > 0 ? ` (${class1a === 'pool' ? 'on the pool' : 'on the hosted Linux runner'}: ${moved.join(', ')})` : '';
  // Said only when MAC_SHARED_E2E or MAC_VM_E2E reaches a job of this run, or names one it keeps on the exclusive instance,
  // and whenever the run has a Lane:.
  const jobsOn = (runner) => [...(gates.has('unit:darwin') && unitDarwinRunner === runner ? ['unit:darwin'] : []), ...e2e.filter((entry) => entry.runner === JSON.stringify(runner)).map((entry) => `e2e:${entry.group}`)];
  const inRun = (groups) => groups.map((group) => `e2e:${group}`).filter((gate) => gates.has(gate));
  const said = (lead, jobs) => (jobs.length > 0 ? ` ${lead}: ${jobs.join(', ')}.` : '');
  const laneJobs = vmLane ? jobsOn(LANES[vmLane]) : [];
  // The hosted groups, and what a hosted lane left where it was.
  const keptOffHosted = laneAsked === 'hosted' && lane === 'macos' && finalRef === undefined ? e2e.map((entry) => entry.group).filter((group) => notHosted(group).length > 0) : [];
  const keptForFinal = finalRef !== undefined && e2e.some((entry) => hostable(entry.group));
  const hostedNote =
    (keptForFinal ? ` On the reserved final ref ${finalRef}, so no group of this run is hosted: a group's final bundle is written only on the runner that ran it.` : '') +
    said(direct ? 'Hosted Mac (direct, macos-26)' : 'Hosted Mac (SSFSKIM/maws-app, each through a waiter on the pool)', e2e.filter((entry) => entry.hosted).map((entry) => `e2e:${entry.group}`)) +
    (packagedHosted && gates.has('packaged') ? ` Hosted Mac (direct, macos-26): ${packagedShards.map((entry) => `packaged ${entry.shard}`).join(', ')}.` : '') +
    (unitDarwinHosted && gates.has('unit:darwin') ? ' Hosted Mac (direct, macos-26): unit:darwin.' : '') +
    (keptOffHosted.length > 0 ? ` Lane: hosted, but never on a hosted Mac, so where it would be: ${named(keptOffHosted, 'e2e:')}.` : '') +
    (laneAsked === 'hosted' && !e2e.some((entry) => entry.hosted) && keptOffHosted.length === 0 && !keptForFinal ? ' Lane: hosted, but no e2e group of this run is hosted.' : '') +
    (laneAsked === 'no-hosted' ? ' Lane: no-hosted, so no group of this run is hosted.' : '');
  // A Lane: moves the MAC_VM_E2E groups alone; the run's other groups stay where they would be, which can be off the mini.
  const offMiniUnderLane = vmLane ? e2e.filter((entry) => entry.hosted || entry.runner === JSON.stringify(RUNNERS.macEc2)).map((entry) => `e2e:${entry.group} (${entry.hosted ? 'a hosted Mac' : 'EC2'})`) : [];
  const laneNote = (!vmLane ? '' : laneJobs.length > 0 ? said(`Lane: ${vmLane}, on [${LANES[vmLane]}] alone`, laneJobs) : ` Lane: ${vmLane}, but no job of this run is on MAC_VM_E2E.`) +
    said(`Lane: ${vmLane} moves only the MAC_VM_E2E groups, so off the mini`, offMiniUnderLane);
  const macNote =
    said('EC2 overflow (ci-kit-mac-ec2)', e2e.filter((entry) => entry.overflow === 'ec2').map((entry) => `e2e:${entry.group}`)) +
    said('mini overflow', e2e.filter((entry) => entry.overflow === 'mini').map((entry) => `e2e:${entry.group}`)) +
    said('EC2 (LAUNCHD_E2E, never the home account)', e2e.filter((entry) => launchd.has(entry.group) && !entry.overflow && entry.runner === JSON.stringify(RUNNERS.macEc2)).map((entry) => `e2e:${entry.group}`)) +
    (!vmLane ? said('Guest alone (LAUNCHD_E2E, never the home account)', jobsOn(RUNNERS.macVm)) : '') +
    (backlog ? ` Mac backlog at ${backlog.at}: hosted ${backlog.hostedQueued} queued + ${backlog.hostedRunning} running; EC2 ${backlog.ec2}, ${backlog.ec2Queued} queued${backlog.v === 2 ? `; mini ${backlog.mini}, ${backlog.miniQueued} queued + ${backlog.miniRunning} running (host ${backlog.miniHost}, vm ${backlog.miniVm})` : ''}${backlog.partial.length ? `; hosted lower bound (capped: ${backlog.partial.join(', ')})` : ''}.` : '') +
    said('Home Mac', jobsOn(RUNNERS.macHome)) +
    said('Shared Mac instances', jobsOn(RUNNERS.macShared)) +
    said('On MAC_SHARED_E2E but measured or foreground, so alone', inRun(keptAlone)) +
    said('Solo Mac (the exclusive instance or the guest, whichever is free)', jobsOn(RUNNERS.macSolo)) +
    laneNote +
    said('On MAC_VM_E2E but measured, so on the exclusive instance', inRun(keptOffVm)) +
    said('On MAC_VM_E2E but the bare set (no other e2e group, no DefaultBeside), so on the exclusive instance', lane === 'macos' ? inRun(bareDefault) : []) +
    (ownInGuest ? ` The bare set does not fit a guest job, so ${guestAsked} e2e:default runs its own specs, as beside the class 1 set (CLASS1_E2E).` : '') +
    said('On MAC_VM_E2E but not built through scripts/e2e-build.sh, so off the guest', lane === 'macos' ? inRun(unbuilt.filter((group) => !offMac.has(group))) : []) +
    said(`Out/ built ${class1a === 'pool' ? 'on the pool' : 'on the hosted Linux runner'} (e2e-build) for the guest-eligible jobs`, e2eBuild) +
    hostedNote;
  // The peer, when a trailer names one, and the groups its minor brought in.
  const peerLine = peer === '' ? '' : `Peer: ${peer.slice(0, 8)}${peerWire ? `, wire ${peerWire.text}` : ''}${treeWire ? `; this tree's ${treeWire.text}` : ''}${minorApart ? ', a minor apart' : ''}${heldBy && peerAdditions.length > 0 ? `; ${peerAdditions.map((group) => `e2e:${group}`).join(', ')} ${peerAdditions.length === 1 ? 'is' : 'are'} checked in run ${heldBy[1]} (${heldBy[2]}), so not here` : peerJoined.length > 0 ? `, so ${peerJoined.map((group) => `e2e:${group}`).join(', ')} joined` : minorApart && !testsCode ? ', but the peer groups join only a run with unit or an e2e group' : ''}.`;
  const peerWaitLine = peerWait.length > 0 ? 'The peer verdict is awaited on hosted Linux; this run fails if its holder does not pass the check.' : '';
  const lanesOf = (json) => (!onTheMini.includes(json) ? [] : json === JSON.stringify(RUNNERS.macSolo) ? ['host', 'vm'] : GUEST.some((runner) => JSON.stringify(runner) === json) ? ['vm'] : ['host']);
  const miniJobs = [
    ...['static', 'unit', 'probes'].filter((gate) => gates.has(gate)).map((gate) => [gate, JSON.stringify(runners[gate])]),
    ...(gates.has('unit:darwin') ? [['unit:darwin', JSON.stringify(unitDarwinRunner)]] : []),
    ...(gates.has('packaged') && !packagedHosted ? [['packaged', JSON.stringify(RUNNERS.macos)]] : []),
    ...planned.map((entry) => [`e2e:${entry.group}${entry.copy ? ' (mini copy)' : ''}`, entry.runner]),
  ].map(([name, json]) => ({ name, lanes: lanesOf(json) }));
  const held = windows.map((window) => ({ window, jobs: miniJobs.filter((job) => job.lanes.some((lane) => window.lanes.includes(lane))).map((job) => job.name) })).find(({ jobs }) => jobs.length > 0);
  const clock = (time) => `${new Date(time).toISOString().slice(time - now < 86_400_000 ? 11 : 0, 16)}Z`;
  const miniWindowLine = !held ? '' : (() => {
    const { window: { from, until, lanes, why }, jobs } = held;
    const heldLanes = lanes.includes('host') ? (lanes.includes('vm') ? 'the host and VM lanes are' : 'the host lane is') : 'the VM lane is';
    const reason = why ? ` (${why})` : '';
    return from <= now
      ? `Mac mini: ${heldLanes} held until ${clock(until)}${reason}, so this run's jobs there wait until then: ${jobs.join(', ')}.`
      : `Mac mini: ${heldLanes} held ${clock(from)}-${clock(until)}${reason}, so this run's jobs there not started by ${clock(from)} wait until ${clock(until)}: ${jobs.join(', ')}.`;
  })();
  if (miniWindowLine) outputs.mini_window = miniWindowLine;
  let summary = `### Gates\n\n${[...gates].map((gate) => `- \`${gate}\``).join('\n')}\n\nFrom: ${from}. Class 1a: ${class1a}. E2e lane: ${lane}${pooledNote}.${evidence ? ' Evidence: yes.' : ''}${live ? ' Live: yes (every live group\'s run flag at 1).' : ''}${beside}${macNote}${peerLine && ` ${peerLine}`}\n`;
  let stdout = `${[...gates].join('\n')}\nclass 1a: ${class1a}\nlane: ${lane}${pooledNote}\n${live ? 'live: yes\n' : ''}${defaultBeside.length > 0 ? `default beside: ${defaultBeside.join(' ')}\n` : ''}${macNote ? `${macNote.trim()}\n` : ''}${peerLine && `${peerLine}\n`}`;
  if (miniWindowLine) {
    summary += `\n${miniWindowLine.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}\n`;
    stdout += `${miniWindowLine}\n`;
  }
  if (peerWaitLine) {
    summary += `\n${peerWaitLine}\n`;
    stdout += `${peerWaitLine}\n`;
  }
  // The mini copies, each with its runner and the changed paths that brought it in, and the candidates kept off, with why.
  const pathsOf = ({ paths }) => (paths ? ` (${paths})` : '');
  const copyLines = optOut
    ? [`Mini copies: none (${optOut[1]?.trim() || 'no reason given'}).`]
    : [
      ...copies.map((copy) => `Mini copy: e2e:${copy.group} ${copy.variant === undefined ? `on the home host, [self-hosted, macOS, ARM64, ci-kit-mac-home]${copy.tooLong ? ` (${copy.tooLong})` : ''}` : `in the guest, [ci-kit-mac-vm], as e2e: mini copy (${e2eCopy.find((job) => job.copies.some((step) => step.group === copy.group)).groups})`}${pathsOf(copy)}.`),
      ...copiesKept.map((kept) => `Mini copy kept off: e2e:${kept.group}, ${kept.why}${pathsOf(kept)}.`),
    ];
  for (const line of copyLines) {
    summary += `\n${line.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}\n`;
    stdout += `${line}\n`;
  }
  if (selection) {
    const line = selection.related
      ? `Selection: affected — ${selection.paths} paths, unit runs vitest related`
      : `Selection: affected — full suite: ${selection.reason}`;
    outputs.selection = 'affected';
    outputs.related = selection.related ? JSON.stringify(selection.related) : '';
    summary += `\n${line}\n`;
    stdout += `${line}\n${(selection.related ?? []).map((path) => `  ${path}\n`).join('')}`;
  }
  // Pre-push coverage advice is evidence for the lander, never a gate or a change to the job matrix.
  if (!dispatched) {
    for (const line of (env.HEAD_MESSAGE ?? '').split('\n').filter((line) => /^(E2E|Unit)-Coverage:/i.test(line))) {
      summary += `\n${line.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}\n`;
      stdout += `${line}\n`;
    }
  }
  if (docsRuns) {
    outputs.docs = 'true';
    if (docsReplacesStatic) {
      summary += '\nDocs-only git diff: docs replaces static; every other selected gate is unchanged.\n';
      stdout += 'docs-only git diff: docs replaces static\n';
    } else {
      summary += '\nDocs runs beside static; every other selected gate is unchanged.\n';
      stdout += 'docs runs beside static\n';
    }
  }
  return { outputs, summary, stdout, peerCheck, overflowShadowCount: shadowSent.ec2 };
}

// Importing the planner does no I/O. The workflow entry point alone reads its checkout and appends its artifacts.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
    const docsOnly = process.argv.includes('--git-docs') && (await import('./gate-docs.mjs')).docsOnlyChange(process.cwd(), process.env.GITHUB_SHA);
    const { outputs, summary, stdout, overflowShadowCount } = planOf(process.env, scripts, Date.now(), { docsOnly });
    appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(outputs).map(([key, value]) => `${key}=${value}\n`).join(''));
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
    process.stdout.write(`::notice title=EC2 overflow shadow::old_rule_count=${overflowShadowCount}\n`);
    process.stdout.write(stdout);
  } catch (error) {
    process.stderr.write(`gate-plan: ${error.message}\n`);
    process.exitCode = 1;
  }
}
