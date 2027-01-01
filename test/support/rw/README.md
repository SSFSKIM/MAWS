# Measuring and proving a remote workstation

The harness of [the remote workstation](../../../docs/doperpowers/specs/2026-12-20-remote-workstation-design.md): two
MAWS machines, one with the app, played on one Mac or on two, and judged from what a person would have seen. Nothing here
runs in a gate but its own unit tests. What it measured is in the design's ledgers and reports.

| What | How |
|---|---|
| [One busy workstation](#rw12s-busy-workstation): two windows, a changing route, terminal, peer and transfer at once | `pnpm e2e:rw-busy` |
| [A working day](#rw10s-working-day): twenty sessions, both routes, faults, old builds, peer mail and life | `pnpm e2e:rw-day` |
| [One journey between two machines](#rw8s-journey), with faults | `pnpm e2e:rw-proof` |
| [Peers](#functional-checks-no-timing-verdict): local delivery, loopback spawn and replicated membership | `playwright test -c e2e/rw.config.ts -g 'X2:'` |
| [A peer’s lifecycle](../../../e2e/rw.life.ts): stop, wake and retire beside a held launch, recover lost answers | `scripts/rw-life.sh` |
| [Two paths across RW10's parts](../../../e2e/rw.recomposed.ts): last week's conversation taken up again (`again`); an agent, a person and an update on one session (`between`). Both routes, pictures in `test-results/pictures` | `scripts/rw-cuts.sh again`, `scripts/rw-cuts.sh between`; `build` first, its job number in `RW_CUTS_BUILD` for what comes after |
| What became of a message between two machines (RW10 G7): each step, cut links, killed daemons, an older sminos at either end | `pnpm e2e:rw-fate`, its account in `test-results/rw-fate/account.md` |
| [Two real Macs](#between-two-macs), only with the owner's yes | `scripts/rw-two-macs.sh` |

[scenarios.ts](scenarios.ts) names every cell: an action, its route, what it starts from and what has to be seen.
[evidence.ts](evidence.ts) says when an attempt counts. `exportCatalog` ([run.ts](run.ts)) is what the pinned sminos producer
is started with. It refuses a catalog that differs from its own copy, so a changed scenario takes a new `version` there and
in doperpowers' `sminos/tests/rw2/catalog.json.gz`. So it still lists cells that nothing plays any more (including the
retired peer RPC cases and `machine/*` except `upload`), and shapes that nothing reads.

## RW12's busy workstation

From a committed checkout beside doperpowers (or set `DOPERPOWERS_ROOT`), `pnpm e2e:rw-busy`
sends both plays to the Linux pool. Append `direct` or `relay` to start on just that route.
`pnpm e2e:rw-busy build` publishes a plain build; `RW_BUSY_BUILD=<job> pnpm e2e:rw-busy`
checks the product inputs before reusing it. No automatic retries. Read the `RW_BUSY` lines
and the Playwright result: a missing host observation or drawing fails the play. On failure,
`devcloud get <job>:test-results` includes A and C's window images and message lines and B's
per-session engine traces, bindings, relevant log lines and operation ledger. A hosted run
should upload `test-results/**` even on failure; the scratch profiles are removed.

[One profile](../../../e2e/rw.busy.ts) from paired relaunch through signed-out local work. C is
another Electron window with its own profile, device keys and carrier; B serves both, including
the real sminos daemon taking the peer's calls; RW-Quiet is enrolled but never answers. Both
native carriers use the impaired shape (+100 ms each way, 10 Mbit/s). During one 32 MiB
upload, A loses the initial route, then loses the other one. Each cut requires an acknowledged
part followed by bytes in flight; the sole resulting file must match on B. The permission
and stream use rendered rows, and typing prices a real shell echo drawn by xterm. Each stream
check requires one marker newer than B's sample painted in two frames and the whole rendered
prefix to match B. A slow sample can miss the very next marker. Peer RPC and mail use their
own path through the private hub, not either app's shaper. After both a person's Stop and an
idle release the play waits for A's stopped listing before opening it; only the former needs
a second explicit press to resume.

For Mac apps and a Linux B, run `bash scripts/rw-busy-mac.sh` **on a fresh GitHub-hosted
macos-15-intel runner** with this checkout, Node 22, Python 3.12 and virtualization. It sets
up a disposable Ubuntu VM without home mounts, as in RW9 F7, and builds the app. Requires
paid Mac minutes; not a gate. The VM uses the identical MAWS build with Linux dependencies.
SSH carries the loopback forwards and fixture controls. The app and host are then separate
OSes, still not a WAN. On either setup the model, terminal mod, user and enrollment are
synthetic. These are action-to-observation waits on shared machines, not a matched baseline,
a p95, actual sleep, a deployed-hub test or a human assessment.

## RW10's working day

On a clean hosted checkout with dependencies installed and Python 3.10 or newer, `pnpm e2e:rw-day` builds
the [journey](../../../scripts/rw-day.sh) and its older counterparts. No account or live engines. Two private
profiles run on **one** host, direct and via a local relay. A hosted Mac plays Mac to Mac, Linux under Xvfb plays
Linux to Linux. Neither proves the mixed-OS route, native notifications or actual sleep. The sleep step cuts the
link and advances the wake observer by an hour. The app must really quit and restart.

The [day](../../../e2e/rw.day.ts) interleaves local and remote sessions, follows requests through a cut and
host deaths, crosses two 32,768-message histories, and checks the draft after relaunch. Its older-host and
older-app runs test different refusals. The companion scenes follow requests, attachments, tools and agents
to the session that received them, including an answer with no tab and a reply after closing the card. The
agent's mail and lifecycle use real sminos daemons and their own paths, not the app's transport. The previous
lifecycle pair is **after** message fate; the baseline for rest is **before** RW10.

Allow four quiet ten-minute windows, plus the scenes. Read `RW_REST` and `RW_DAY` in the log and
`test-results/day-{before,current}/rw-day/*/cost.json` beside the pictures. CPU and wakes count the app and
both profiles' MAWS processes, not sminos, simulated engines or the hub. Linux counts voluntary context
switches on threads present at both edges, **not** Mac wakeups. Up/down count the chosen route, allBytes
includes discovery. Shared runners give observations, not latency verdicts.

To repeat one part set `RW_DAY_PART=before|old-host|old-app|current|supervision|work|peers|life`.
`scripts/rw-day.sh --built` takes this checkout's plain build. On the pool the corresponding pinned
doperpowers checkouts can also be passed as bare Git outputs in `test-results/{day,old,life}.git`;
otherwise the script fetches the exact commits.

## RW8's journey

`RW_PROOF_SETTING=relay|direct|slow|load|old pnpm e2e:rw-proof` plays one journey between two machines on one Mac: the
app, and another machine's MAWS with real sminos sessions beside its own, over a shaped link. It cuts the link at chosen
points, restarts the other MAWS, kills the app, and lets a second device answer. `RW_PROOF_ONLY=<regexp>` plays the
steps so named. A run by hand on a hosted Mac, about 20 minutes: no gate.

Read `test-results/rw-proof-<setting>/journey.md`, not the exit code: beside what came of each step it says what the
window showed on the way, frame by frame (`saw.ts`). The logs of both sides are kept next to it. On Linux the outcomes
hold and the frames don't: the window draws about once a second there.

## Between two Macs

**The owner starts the night, once, on the MacBook.** From a clean instrument checkout, prepare with
`pnpm install --frozen-lockfile` and `nice -n 15 scripts/rw-two-macs-build.sh`. The latter uses a short-lived
worktree for Staging 23 (`58c22de870089966840d58b0cf8cfd27e3575bac`); the instruments may be newer.
`scripts/rw-two-macs.sh plan` is read-only. It checks that the plain output still has the digest that build wrote.

At midnight KST, with both machines on:

```sh
scripts/rw-two-macs.sh run --approved-by-owner
```

Allow about 2½ hours plus copy and queue. The mini takes one ordinary `mini-run --alone` slot, **175 minutes maximum**;
no priority advance. The script waits at most four hours by default, and declines a start too late to finish by 08:00 KST.
The MacBook shows just the launching terminal, with a temporary idle-sleep assertion. On the mini Electron opens
and closes transparent, click-through windows without activating them. The hub is private, on the mini's loopback;
port 47960 on the MacBook's tailnet address listens during direct and both route-change exercises. No real login,
engine, profile or hub. [Network and cleanup design](../../../docs/doperpowers/specs/2026-12-29-rw8-two-macs-proposal.md).

**Stop with Ctrl-C** and let the automatic cleanup finish. After an outright crash, run `scripts/rw-two-macs.sh undo`
from this checkout. The script checks for leftovers on both Macs; if one is unreachable, retry undo when connected.
The MacBook keeps the result under `~/.local/share/rw-two-macs/results/<run-id>/`: `report.md` for reading, `report.json`
and `evidence/` for raw observations. A complete report is not a claim that latency targets passed.

**What the night measures, in order.** [The instrumented app](../../../e2e/support/rw/night.ts) reaches
[the host](two-macs-host.ts) across the real route, without artificial latency or bandwidth limits.

1. One round of the [RW8 rig](../../../e2e/support/rw/rig.ts): `cold-long`, `switch`, `send`, `stop` and `short-drop`,
   for terminal (A) and app (B) sessions, direct and relayed. Compare with
   [30 December](../../../docs/doperpowers/ledgers/2026-12-29-rw8-integrated-proof.md#between-two-real-macs);
   the old terminal polling could run late. No speedup inferred from the change in observer.
2. At least 240 real PTY echoes per route and condition on the same shell: idle, 5 MiB saves, reads, and diffs.
   Each diff is two 2.5 MiB patches because one 5 MiB message exceeds RL2's ceiling. Target: ≤100 ms extra at p95.
3. Forty relaunches per producer and route. Press to first visible latest text, away and back, then first older page.
   The profile and host survive; only the first opening is new to the profile. Fresh renderer is not fresh disk cache.
4. One three-minute SIGSTOP/SIGCONT freeze of the two private process trees per starting route, **not system sleep**.
   Then 40 alternating changes from each start, each cutting a running turn and multipart upload. Report time to
   fresh, controllable work by actual direction, verifying the unsent draft, queue, Stop and file independently.
5. One continuous eight-minute stretch on each route: opening, editing, saving and reading back in the shell,
   both kinds of chat and approval from the other Mac. Counts stalls, extra searches and blocked actions separately.
6. A second RW8 round and tie-breaks as needed. Two to four observations per cell, not percentiles:
   40 per cell would cost over six hours just in the quiet waits. The individual freezes likewise have no percentile.

**Rehearsal is functional only.** On a throwaway hosted Mac `scripts/rw-two-macs-rehearse.sh` plays both roles and
proves undo after killing the controller. Select parts with `RW_REHEARSAL_CELLS` (`A/|B/`, `night/history|night/mixed`,
`night/keys|night/recovery`); `RW_REHEARSAL_UNDO=0` omits a repeated interruption. On the Linux pool the same script
with `--pool` uses Xvfb and loopback without launchd, the queue or SSH. `RW_REHEARSAL_FULL=1` there exercises
the overnight counts; select only the exercises that fit. Neither runner speaks for the real network.

- **Load.** The app's Mac has to be quiet before an attempt and through it. The other's load is written down.
- **A route that fails** after the action is the attempt's outcome, with the `route`'s reason beside it.
- **A switch** says whether the app still held the session it came back to (`attached`) or subscribed again (`detached`).
  The app decides, not the scene, and they are different actions. For A the page and the host both have to say so.
- **Leftovers.** An attempt that is killed runs no teardown, and its daemons outlive Playwright. So it writes each scratch
  root it makes into a ledger, and before the next one starts the runner ends every process that names one of those roots
  and removes them. A process it cannot end stops the run. Other runs on the Mac use the same `/tmp` prefixes: theirs are
  never ended.

## Functional checks, no timing verdict

Opt-in, by hand, on a hosted Mac. Use a clean worktree, Node ≥22.12, Python 3.12 and git, the plain e2e build, and a clean
checkout of doperpowers at the commit `scripts/rw-two-macs.sh` pins, its absolute path in `RW_SMINOS_ROOT`:

```sh
scripts/e2e-build.sh plain
export RW_MAWS_PIN="$(git rev-parse HEAD)"
export RW_SMINOS_PIN="$(git -C "$RW_SMINOS_ROOT" rev-parse HEAD)"
pnpm exec playwright test -c e2e/rw.config.ts -g 'X2:'
```

They fail if the other source is missing, and give no latency.

- [Two endpoints](../../../e2e/rw.peer.ts) (`-g 'X2: loopback peer'`): two scratch daemons and their sminos producers
  share a local test hub. It requires a projected checkout, one remote spawn claim, the exact running seat and signed
  membership imported at the opposite endpoint in each direction; a local listing alone cannot establish replication.
- [Local delivery](../../../e2e/rw.peer-local.ts) (`-g 'X2: local peer'`): one session's message reaches another on this Mac
  and is answered, beside the app with ten tabs and twenty sessions. A separate process, the pinned tree's
  `peer_local.py`, is the peer and the only clock.

`RW_PEER` phase names mark **entry**; only `pass` after teardown and a successful exit establish a check.

For another build, point `RW_PRODUCT_ROOT` and `RW_PRODUCT_PIN` at its own clean, built MAWS checkout.

[RW10's lifecycle check](../../../scripts/rw-life.sh) runs separately on Linux. It starts two real sminos services,
holds a competing launch through stop, wake and retirement, and requires recovery by the original ID after lost replies.

## Who witnesses what

Every run has its own random 32-lowercase-hex `collection`. Each observer records
`collection + ":" + key + "#" + ordinal` (zero-based), not a joiner's retrospective label.
Exchange this barrier out of band before arming the clocks; only the designated action releases it.
The sender, executor and calibration must each return that barrier. In Python, for example, the executor returns an object equivalent to:

```python
{"barrier": collection + ":" + row["key"] + "#" + str(i), "clock": "host", "owner": "A",
 "marks": [["receive", 900], ["admit", 903], ["effect", 909]],
 "result": "entered", "reads": 0, "repeated": 0, "wireBytes": 1632,
 "hops": {"endpoint":"real", "daemon":"real", "uplink":"real", "bridge":"real", "inbox":"na"}}
```

All times are nonnegative integer ms, monotonic, rounded up. `sender` measures from the
specified initiating action (not a subscription, dispatch or handler entry) through `end`.
The Mac side owns input, callback and actual presented results; use a surviving observer across
restart. The peer side owns invocation and what the **sending peer** receives. For a host-originated
request, change or stream marker, time from the same sender-clock trigger releasing that exact
event. Include trigger transit, no remote-clock point estimate. Exclude only a required human
decision on answer, the witnessed [presented, confirmed] interval, and only from receipt.
Still report raw time through the displayed effect. No host stamp is subtracted from a client
stamp, even on one computer. When a sender milestone witnesses a nested executor action,
the nested host interval must fit within the sender interval (net of required confirmation
for receipt), allowing 1 ms for independent rounding. Include the configured minimum transit
for mandatory round trips, not the observed ping. Fresh views require the matching executor
synchronization point (`snapshot`), even if an older page fails later. Cached paints do not.
For delivery, each side records the last result it verified (submitted, entered or answered),
even when the next result was withheld. A late audit is not a sender observation.

The lane B executor is mawsd's engine owner. Remote lane A goes through the endpoint and
sminos uplink; the local driver reaches the bridge socket without a daemon hop.
Use the workspace service for checkout tools, not the session bridge. A peer's project-log
delivery uses the recipient **inbox**, not the human bridge; peer RPC targets another machine
over relay, never self. `executor` observes actual processing, admission and effect independently
of the sender. Its first mark is its own origin. For no-effect obligations, `audit → verified`
means inspection of the authoritative history and outstanding work after the race, **not** an
admission. No unobserved effect counts as verified absence. `reads` counts logical acquisitions
including repeats; `repeated` counts only re-acquisitions of the same range in this attempt
(a current window and its distinct older page are two reads, no repeat). `wireBytes` counts
total framed bidirectional traffic including replay. Hops are real / standin / skipped / failed,
or na where the roster excludes them; only applicable, completed hops can support success.

Marks are ordered [name, time] pairs. Optional sender observations: callback, partial, cached,
progress. Optional executor stages: queued, socketRead, dispatch, bridgeConnect, firstSnapshot,
build, emit, index, read, serialize. Record actual milestones once, on the observer's monotonic
axis. In particular, report uplink dispatch delay separately from bridge connection and snapshot
build; don't infer stages from an old combined duration. Diagnostics include their own sample
counts, not a claim of complete stage coverage. Required marks in catalog order can coincide
but cannot substitute for each other. Host receipt is not proof of paint, submission not proof
of entry, and a subscription not proof of currency.

## Fixed work and oracles

All text is generated ASCII; byte counts are **logical** bytes validated against the fixture,
not a quota for transmitted data. For each ordinal fill record j with its zero-padded decimal
ordinal and row number (8 digits each), then cycle A–Z and end with LF to reach the record
size. For 16 B stream additions use just the pair of numbers (stream, addition); for a key
use one ASCII letter. Use synthetic scratch profiles and isolated projects, not a copied home.

- Mac client, 10 sessions open (each in its own space, the ones shown last) among 20 split evenly between lanes, two reachable machines,
  one additional enrolled but silent machine and a second authorized responder. Small = 32
  records × 256 B; long = 32,768 × 256 B. Latest and older page = 32 consecutive records.
  First-open cases have ready service/link but no client content or active subscription.
  Switch goes aside by another open session's sidebar row, and its clock starts at the press on the subject's row.
  Switch with a viewer attached; reattach after the last viewer leaves; reopen after a full
  client restart with eligible trusted recent state. Launch and restart start at process request,
  window at the first interactive shell. Preserve the selected session, anchor, draft and panels.
- Readable, recent or warm means a stable viewport at the intended anchor with the correct
  window available, honest freshness and no jump. Current, cold and controllable require
  latest complete authorized content **and** accurate actions, pending set, continuation and
  gap-free changes through the barrier. Withhold older pages for 2 s. Latest work must not
  depend on them. Long-gap page follows the useful view. Search for the marked earlier row;
  expand the chosen child. Stream 5,360 ordered 16 B additions at 10 ms spacing. Start four
  independent streams per cell (two per block). Time ten additions in each to the latest
  visible text, in order: `marker` = zero-based index 1000, 1360, …, 4240 (`streamMarkers`).
  Verify the entire final sequence. Attribute corruption to that stream's observations and
  record unreached barriers as failed. These 40 observations are clustered, not independent
  launches; the empirical percentiles are not confidence bounds.
- Inject one 256 B request in an unopened session during focused work. Attention is its first
  actionable card, once. No pre-watch or sheet-question substitute. Missing ordinary
  approval on a supported session is a supervision failure, not an absent capability.
  Coverage after wake requires every reachable host's results and explicit
  missing coverage for the silent one. Have the second device answer; removed means no stale
  actionable prompt. A partial roster or dead socket cannot establish all-clear.
- Use a 256 B ordinary Send, steering during streaming, answer to the exact request, and Stop
  during work. Stop here interrupts the current turn (both lanes), not the process.
  Feedback = visible local response; receipt = shown host admission on a ready
  session; displayed = shown, independently verified effect on the intended target. Release
  via controlled idle expiry with no viewer interest (not a button), then send to wake once.
  For B use a checkout E2E daemon with idle release enabled; a packaged private daemon
  disables this policy (`engineHostIdleReleaseOff` in `src/mawsd/daemon.ts`).
  After intentional stop require explicit resume. Exercise peer
  discovery, spawn, open, held work, delivery through an actual reply, wake, stop and retire
  (retire uses the existing peer.stop mode, not a new RPC). Start discovery at a controlled
  presence change and read the result via the sender's projected ListEnv; the executor witness
  is the projection, not an RPC to the target. For peer/open, pin the exact spawned listing,
  then time Mac selection to a current transcript over each native carrier. A missing listing
  is a failure. For busy variants hold an unrelated spawn on the same target for 2 s. `reported` means
  confirmation at the invoking peer, not a relay ACK.
- Short loss = 2 s; long loss = 120 s with the reader outside the replay window. Wake after
  simulated one-hour sleep. Before release, precondition long gaps by advancing only the
  controlled fixture clock by 120 s and overflowing replay. Verify expiry and cursor miss.
  Time from restored reachability in real time, not from a connection callback. Validate the
  same expiry, replacement and post-restore behavior after a real 120 s interruption per
  owner, OS and carrier separately. Accelerated gaps cannot measure sleep or timer behavior;
  divergent real-wall witnesses invalidate that shortcut for the affected path.
  Cut before dispatch and prove withdrawal; separately drop the accepted operation's
  reply, restart the sender and recover the same claim. Restore 2 s after the cut. Explicit
  queue: reconnect after 2 s; in the two race trials advance the turn or expire the item using
  the fixture clock while blocked. Compete on a draft save/clear and revoke access while offline.
  For mixed versions request a new-only operation; require a precise refusal. Interrupt update
  and rollback with each side old in turn. Pair a fresh profile, repair a stopped service,
  re-enroll after revocation under a reused name, relaunch to projects and verified availability.
- From a sessionless folder and both session checkouts: list 128 files, open a 64 KiB file,
  inspect a 64 KiB Git patch (first correct 4 KiB usable), save a one-line edit against the
  original version and check the host bytes. Race a write or checkout replacement; preserve
  the conflict and editor. Observe a watched edit, create a chat in the chosen folder. Send
  one key to a real pre-opened machine PTY with explicit fixture working directory and time
  the painted host echo. Test default launch separately; the pressure control needs no new
  folder surface. For preview, open a fixture loopback link over the machine's forward
  (both lanes) or from the sessionless folder, then click it. Separately open and control
  the B agent's browser via its authorized screencast. Verify distinct 128 × 64 RGBA marker
  frames at the correct origin before and after each click. No client-side substitute or
  credit for one surface from the other.
- Quick: shape the selected carrier to 100 Mbit/s each way with 20 ms added each way.
  Impaired: 10 Mbit/s, 100 ms each way. Keep natural latency; calibrate on the actual route.
  Idle controls have no competing bulk. For bulk, keep 8 MiB upload and 8 MiB history/diff
  download in flight simultaneously with a 10 fps preview, issuing the urgent action after
  the first 64 KiB in each direction. Verify transfers and continued progress both ways.
  Supply five fresh empty application round trips on the same verified carrier before each
  attempt, outside load and loss (minimum 40 or 200 ms respectively, minus 1 ms rounding);
  for setup use an independent matched calibration pair without warming the subject.
  Local and signed-out use no network probe. Share calibration
  within one build, block, profile and verified route generation for at most 60 s (`ageMs`:
  oldest probe to initiating barrier, zero locally). Invalidate on path change, cut or load
  drift. Calibrate restores on a matched control path without delaying the release. Return
  the five samples with each barrier; repeated values are not independent RTT draws.

### Older pages

For both owners and builds, the older window is records 24544–24575,
beyond the newest 2 MiB even before framing. Navigate through the native
scrollport. Require actual post-trigger acquisition of all 32 records,
including contiguous split pages, and audit the exact painted rows. On
long-drop, an unproven page does not erase a proven current view. The
private X2 `finish` field `olderComplete` is mandatory; only remote
terminal older or long-drop can set it. Local terminal reads and lane B
have separate owner-side disk or engine-host witnesses.

For the long B fixture, the replay process writes records 0–32735 to the
same engine's on-disk ancestor chain before initialization. Its live launch
emits the last 32 via the normal pipes. Sending the entire corpus as a
single live turn would put it in the launch journal instead of behind an
older cursor. A read of the deep target during setup invalidates the page
trial. The two-second older-history hold tests whether latest-view work
depends on earlier pages (including recovery up to current); it is not a
per-page penalty on an explicit older scroll or earlier-message search.

The local A watch observer requires the same unpackaged E2E diagnostics
seam on every measured pin (including a separately pinned, instrumented
older reference). Only the scratch daemon preload tags a page's bridge GET.
Unmarked state feeds never prove a page. The Mac binds the successful watch
reply and plane to the requesting window, machine, session and optional
agent; the selected reader must match X2, including across a reset. Reader
identities stay private. Missing instrumentation blocks credit. A known
host write that fails to reach the page retains the host evidence and
charges the missing sender suffix.

## What to inspect

- [Native rig](../../../e2e/support/rw/rig.ts) and [load](../../../e2e/support/rw/journeys.ts):
  replay engines publish only their own scratch presence. The 20-session
  workload keeps ten sessions open; on browser cases background B records
  stay dormant instead of launching more browsers. The silent enrollment is
  verified before stopping its daemon. Local-only and signed-out controls
  use no hub. The offline authority exception sets up an org-bound view,
  disconnects, then tests the new signed head and continued access to owned
  work on that Mac.
- [Window](../../../e2e/support/rw/native.ts): hit-test layout across two
  renderer frames. Terminal claims check the selected address, exact marker
  and actionable editor. A virtualized page is checked by scrolling its rows
  after stamping the visible end. Send must appear **after** the last seeded
  row. Losing an LF, automatic wake, actual entry, stale acquisition and
  competing replies are independent observations.
- [Depth](../../../e2e/support/rw/depth.ts): PTY checks use the actual shell
  and a controlled raw echo process. Browser and forward checks challenge
  different origins. Local upload uses the upload service and visible file
  tree because a local drop is a path reference.

## Entry versus exact text

A terminal or app replay can witness a unique Send even when the composer
stripped the marker's final LF. Count receipt, admission and entry only from
actual host events. A match missing **only** that byte retains `text-loss`:
it fails the exact-text check. Other content mismatches are not evidence
of the intended entry. A missing result paint still fails the sender, even
when a queued Send has entered the engine.
