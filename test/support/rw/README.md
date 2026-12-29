# X1 · measuring one remote workstation

RW0 of [docs/doperpowers/specs/2026-12-20-remote-workstation-design.md](../../../docs/doperpowers/specs/2026-12-20-remote-workstation-design.md),
approved design `ced1919dd`, composite `a46a95e24eb71cbe39f77f18e5362ad7a5c0f833`.
`rw-x1.1` is the benchmark contract, not a product protocol. The X1 evaluator runs without the app.
It does **not** contain a measured baseline or certify the agents, live service, device, or daily experience.

## Run

From MAWS with its pinned dependencies and Node ≥22.12:

```sh
x1() { node --experimental-strip-types test/support/rw/cli.ts "$@"; }
x1 catalog > catalog.json
x1 inspect test/support/rw/example.json
pnpm exec vitest run --project node test/support/rw/x1.test.ts

# On the isolated evidence machine, once RW1 and RW2 have produced packets:
x1 freeze before.jsonl > reference.json
x1 rw8 before.jsonl proof.jsonl > proof-result.json
x1 compare before.jsonl after.jsonl > result.json
```

[Example](example.json), synthetic: the sender painted feedback at 14 ms, acceptance at 70 ms and
entry at 95 ms. The executor took 3 ms to admit and 9 ms to enter, relative to its own receive.
`inspect` reports `{"verdict":"diagnostic","elapsed":{"feedback":14,"receipt":70,"displayed":95},"host":{"admit":3,"effect":9},…}`.
That is **one observation**, not a percentile.

`catalog` exports JSON Schema for the header and packet plus the exact ordered roster, actor,
barriers, minimum bytes, effect, required milestones, applicable hops, repetitions and local
control. RW1 (native harness) and RW2 (Python) consume this same export. An incompatible
scenario, semantics, scoring or fixture change takes a new version and corresponding reference.
The shape alone isn't validity: the evaluator checks each packet against its row.

## RW8's journey

`RW_PROOF_SETTING=relay|direct|slow|load|old pnpm e2e:rw-proof` plays one journey between two machines on one Mac: the
app, and another machine's MAWS with real sminos sessions beside its own, over a shaped link. It cuts the link at chosen
points, restarts the other MAWS, kills the app, and lets a second device answer. `RW_PROOF_ONLY=<regexp>` plays the
steps so named. A run by hand on a hosted Mac, about 20 minutes: no gate.

Read `test-results/rw-proof-<setting>/journey.md`, not the exit code: beside what came of each step it says what the
window showed on the way, frame by frame (`saw.ts`). The logs of both sides are kept next to it. On Linux the outcomes
hold and the frames don't: the window draws about once a second there.

## Collection and exchange

One UTF-8 JSON object per line. First the header, then one `{"key":…,"trials":[…]}` per roster
row, in order. Each element has the shape of `trial` in the example. No fields for payloads,
session or machine identifiers, paths, logs, network addresses or wall times. Use synthetic
markers, compare them **inside** the fixture, discard them, and publish only checked aggregates.
The private run inputs and build manifests stay with the measurement rig.

- Header: version; `kind` (fixture, isolated, hardware); `topology` (one-mac or paired);
  `session` (synthetic, mod-standin or engine); `provider` (replay or live); exact 40-hex
  source revisions for maws, mawsd, sminos, hub, oldMaws, oldSminos and the shared harness,
  plus `rig`, the Git blob ID of the non-identifying fixture manifest. That manifest fixes
  client/host hardware classes and OS builds, binaries, fixture generator, route shaper, load
  controls and schedule. Record the actual commands, environment and versions at RW3. `load: valid`
  attests the existing Mac admission, load and swap rules throughout; an invalid window voids
  the matched batch, not just a slow attempt. Keep the rejected batches and reasons separately.
- A real bridge child with a fake mod is `bridge: real`, `session: mod-standin`. Two profiles
  using real endpoint framing with a fake carrier or daemon are isolated, one-mac, with those
  hops marked standin. Hardware requires paired hosts and no substitute hop. Use controlled
  responses for repetitions; a hardware result with replay still says **nothing** about a
  live model. Validate separately with authorized, isolated live examples, not paid turns
  for every repetition. No grading one session or provider against another.
- Before: `baseline: null`. Freeze and publish the reference **before** timing a candidate:
  exact pins, digest, supported and absent cells, distributions, costs, repeated slow and bad
  paths and unresolved gaps. Candidate: `baseline` is that digest (SHA-256 of the exact reference
  lines, each terminated with LF). Compare re-reads and checks the reference, not caller-supplied
  thresholds. Keep all header fields identical except product revisions, collection and baseline.
- For a proven absent old API only, a row marked `absenceEligible` can instead be
  `{"key":…,"absent":"capability-missing"}` in the reference. RW3 records the version and
  capability probe proving absence. No absence for a slow, unreliable or untested supported
  operation. The candidate still owes the behavior, deadline and applicable absolute bars;
  no invented speedup. Missing comparable evidence blocks a comparison. Eligibility depends
  on the path. For example, probe missing A checkout APIs on remote paths; never
  use a B checkout or an agent diff, and still measure the local operation. Test whether
  ordinary Send incorrectly resumes a deliberately stopped session both locally and remotely
  even when the explicit Resume & send affordance is absent. Record unsafe equivalents, not just absences.
- Schedule by block and ordinal, interleaving matched local, quiet, busy and carrier trials,
  rotating the starting path by ordinal. Reset to the stated condition before each. Save shards
  by cell and ordinal, preserving failed attempts. Resume missing work, not failed work; assemble
  once in catalog order. The same run can emit several observations (e.g. supervision while
  streaming) if all their origins and workloads hold. Never count one event twice in a cell.
  `rw8` requires the **full** reference and exactly the `proof:true` candidate rows; it tests
  the first slice only. `compare` has no subset mode.
- Exit 2: invalid input. Exit 1: incomplete (gaps) or candidate miss. Exit 0: read the verdict;
  fixture, isolated, diagnostic and baseline are not passes. Only a matched hardware comparison
  can say `met` (or `rw8-only` for the first slice). This is X1 only; existing latency, wake,
  resource and compatibility checks, integrated fault demonstrations and owner assessment
  remain separate requirements.

### Who witnesses what

Give every run (including reruns) its own random non-identifying 32-lowercase-hex header
`collection`; resume only untouched slots within it. Each observer records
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
RW1 owns Mac input, callback and actual presented results; use a surviving observer across
restart. RW2 owns peer invocation and what the **sending peer** receives. For a host-originated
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
- Local controls measure the same operation on this Mac. For network-only work use the catalog's
  local analogue: the corresponding local service transition, reader reattachment, feed or
  daemon call under the same state and observer milestones. For example, restore the local
  reader at the same barrier without a transport reconnect. No hub, invented peer RPC or
  network time in a local control. Signed-out rows explicitly disable account access.

## Verdict arithmetic

- Two independently reset blocks of 20 per timed cell; two adversarial orders for safety-only
  cells (no latency verdict). Nearest rank across **all** attempts in the cell, never pooling
  owners, platforms, paths or workload variants. Report p50, p95, worst, stage diagnostics,
  failures and violations. Missing marks are allowed only as failed suffixes. Charge missing
  and unsuccessful terminal results max(60 s, observed end); only earlier witnessed marks
  with the full logical result survive. A smaller incomplete view is diagnostic partial only.
  At 60 s the attempt times out even if a late success follows. Keep observing the executor.
  Count partial, withheld, unknown, refusal, failure and timeout separately. No candidate
  failure or correctness violation passes; expected safe refusals are verified outcomes.
- On healthy paired quick paths, p95 ≤100 ms for feedback and warm/recent content (window
  ready to recent; launch-to-content separate), 2 s for coverage and 1 s for short recovery.
  Cold, attention and receipt: p95 of time minus matched RTT ≤300, 250 and 100 ms respectively.
  RTT is median of five, credit capped at the reference ordinal. Over 20 ms shift in median
  RTT makes the comparison inconclusive. Protected interaction p95 under bulk may exceed
  its same-build same-path idle p95 by at most 100 ms.
- Compare total time and excess per milestone. Floor = frozen clean local time at that ordinal
  plus **one** reference RTT and ceil(minimum bytes × 8 / shaped bits per ms); no serialization
  credit for receipt, no transit for local-only feedback, queue, draft, shell and cached paints.
  Never price actual bytes, repeated reads, queues or extra exchanges. Excess = max(0, total
  minus floor). Missing, failed or repeated-read local controls cannot finance an improvement.
  If both reference blocks' p95 excess exceed 100 ms, require candidate p95 excess ×10 ≤
  reference p95 excess. A single block over 120 ms without replication is unresolved; otherwise
  judge absolute performance and keep total p95 within 20 ms of reference. The 20 ms noise
  band covers a 60 Hz frame plus timestamp rounding; 100 ms is the small-interaction boundary.
- Count each manual retry, visible stall (no progress for 1 s while waiting for a usable
  response, once per continuous stall), redundant status round trip, interrupted interaction,
  retyped input and recovery click once, assigning each event to its most specific category.
  Divide the sum by attempts. Report matched local and pre-change rates. Nonzero in both
  reference blocks requires ≥90% reduction, otherwise no increase. No extra recovery clicks
  or retyping on ordinary route changes. Record violations even on eventual success: gaps,
  wrong target, duplicate effect, access/privacy breach, lost draft, jump, focus loss, false
  state, ambiguous machine, repeated prompt, text loss, stale action, replay, history blocking
  or fabricated echo. The evaluator checks the evidence contract; producers and the integrated
  proof must establish the observations against the fixture, not self-certify with a toast.

## RW1 · native collection

[RW1](../../../docs/doperpowers/specs/2026-12-20-remote-workstation-design.md#rw1--native-journeys-and-controllable-routes--direct-maws)
and [X2](../../../docs/doperpowers/specs/2026-12-20-remote-workstation-interfaces.md),
MAWS `06d4ef1ab`, implement the approved `a46a95e24` composite (dispatch
`1bce13f54`). Reference X1: `c4e72377e78ec5d6ce45005c25a7db243709f0f1`.
The corresponding doperpowers fixture is
`e28b0d462d80c739cf25d4c7396dcbd139818217` or a compatible, explicitly
pinned reader-aware `rw-x2.2` revision. Install the MAWS reader before activating the joint producer.
No production behavior changes. The legacy latency and wake gates do not call
this two-tree rig or certify its observations.

### Functional checks, no timing verdict

Use clean worktrees, Node ≥22.12, Python 3.12 and git, the pinned workspace
dependencies, the plain e2e build and the normal Mac e2e runner prerequisites.
From MAWS on an approved runner, with an absolute `RW_SMINOS_ROOT`:

```sh
scripts/e2e-build.sh plain
export RW_MAWS_PIN="$(git rev-parse HEAD)"
export RW_SMINOS_PIN="$(git -C "$RW_SMINOS_ROOT" rev-parse HEAD)"
pnpm exec playwright test -c e2e/rw.config.ts -g 'X2:'
pnpm exec playwright test -c e2e/rw.config.ts -g 'RW1 history:'
pnpm exec playwright test -c e2e/rw.config.ts -g 'RW1 stale'
```

Use a producer with both peer extensions for the full `X2:` selection
(doperpowers `e4de082a880dcc083e0e3b1c68f1e676842af115` includes both).
`A/switch` needs `1f92076c2afef16ba3136b9fb015f4a412fd7960` or later, which
says whether the switch found its reader open.
These are opt-in and fail if the other source is missing. X2 first reconnects
the supervised producer on an empty and a populated endpoint; the latter must
deliver a **new** ordinary request on that engine's authorized watch, not
necessarily sign identical listing fields again. Next: select a small
terminal while its first snapshot is withheld, and interrupt Send on another
carrier after one independently observed entry and before releasing the
held reply. The observer survives the client restart. The four cross-launch
stale tests hold a real Stop or answer between window input and handling,
end the original launch and optionally create a successor. A new acquisition
or a hit on the successor fails the check even when the call was refused.
A fifth test delays Stop into another turn of the same launch. Interrupted
Send checks one entry and its distinct new row; its logged outcome and
violation codes separately report whether the new sender recovered the
claim. These are regression probes, never latency samples. Keep every artifact,
trace, fixture control, raw failure and host detail on the private rig.

Run just [the two-endpoint peer check](../../../e2e/rw.peer.ts) with
`-g 'X2: loopback peer'` under the same config. Two separate scratch daemons
and their sminos producers share a local test hub. Require a projected
checkout, one remote spawn claim, the exact running seat and signed membership
imported at the opposite endpoint in each direction. A local listing alone
cannot establish replication. This does not measure peer latency or open the
seat in a Mac window. `RW_PEER` phase names mark **entry**; only `pass` after
teardown and a successful test exit establish the check.

For a candidate, point `RW_PRODUCT_ROOT` and `RW_PRODUCT_PIN` at its own clean
MAWS checkout with an independently built app and mawsd. Keep this harness,
the corpus and X1/X2 frozen. An interrupted transition additionally requires
`RW_OLD_ROOT` and `RW_OLD_PIN`; no fallback to the current build. Supply a new
collection for every run. Record both product and fixture revisions and the
actual build outputs at RW3; a checkout SHA alone cannot verify ignored builds.

The local A watch observer requires the same unpackaged E2E diagnostics
seam on every measured pin (including a separately pinned, instrumented
older reference). Only the scratch daemon preload tags a page's bridge GET.
Unmarked state feeds never prove a page. The Mac binds the successful watch
reply and plane to the requesting window, machine, session and optional
agent; the selected reader must match X2, including across a reset. Reader
identities stay private. Missing instrumentation blocks credit. A known
host write that fails to reach the page retains the host evidence and
charges the missing sender suffix.

`RW1 history:` exercises the same native driver and background roster as
collection, without hardware admission or a verdict. It opens a cold long
app session locally and over loopback relay, and separately reaches the
older window on each owner (local plus direct terminal or relayed app).
The read and repeat counts are diagnostic, not latency measurements.

A separate [two-record regression](continuation.test.ts) isolates the
engine’s first response from the cost of a long transcript. Start a reader
before its backing file exists, verify the new listing and final leaf, and
hold the reader’s first disk read. A valid answer can wait or indicate
that history is still loading. Answering “no earlier messages” strands
the reader: the same launch has a real ancestor once the read completes.
The probe imports its checkout’s source, not `RW_PRODUCT_ROOT`. From a
fresh disposable worktree of **each** source revision with its dependencies
installed, stage just the probe from the same `RW_MAWS_PIN` (present in the
local Git repository). Record both printed commits. A failure at the final
assertion is a product counterexample, not a hardware sample:

```sh
set -e
test -z "$(git status --porcelain)"
probe=test/support/rw/continuation.test.ts
git rev-parse HEAD "${RW_MAWS_PIN:?}^{commit}"
git restore --source="$RW_MAWS_PIN" --worktree -- "$probe"
RW_HISTORY_CONTINUATION=1 pnpm exec vitest run "$probe"
```

Discard the probe worktree after the run. Never use that overlaid tree
for a pinned X1 collection.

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

Absence applies to a demonstrated reference gap only. Before measuring a
change that enables one of these paths, add and freeze its native adapter
on **both** sides of the comparison: terminal idle expiry and first wake
without viewer interest, explicit queue item identity through release,
turn change and expiry, standalone folder selection and resource/version
proof for Files, Review, shell and preview, and target-side creation for
remote folder chat. Local project New chat already uses the real action
and daemon intent. A local draft is not remote creation; an after-turn
refusal is not a queue. New or unknown APIs never earn substitute results.

### One native slot

Run only on the isolated measurement rig after external load admission. For
local or one-Mac controls set `RW_MODE=isolated`; the direct and relay controls
use the real channels through two shaped loopback pipes (20 ms added each way on both quick routes), a local test hub,
scratch homes and two real actors, not a live account, engine or network.
A Linux path is refused. For true remote routes use explicit `RW_MODE=paired`
and the separately staged machine bindings; never select this mode just
because an SSH target is reachable. Calibration and measurement follow the
chosen application route, not the fixture control pipe.

```sh
export RW_MODE=isolated
export RW_OUTPUT="$(mktemp -d)"
export RW_COLLECTION="$(node -p "require('node:crypto').randomBytes(16).toString('hex')")"
# Stage header.json, rig.json and builds.json in the private output directory.
export RW_KEY='A/cold-small:macos/direct/quick' RW_ORDINAL=0
pnpm exec playwright test -c e2e/rw.config.ts -g 'native slot'
node --experimental-strip-types test/support/rw/collect.ts schedule
node --experimental-strip-types test/support/rw/collect.ts assemble \
  "$RW_OUTPUT" "$RW_OUTPUT/header.json" peer-packets.jsonl >before.jsonl
```

The header uses `session: mod-standin`, `provider: replay`; MAWS and mawsd
share the product pin. The harness SHA is the source running these tests, not
necessarily the product. Keep the header in the private, absolute output
directory and the directory outside both checkouts. Each attempt claims a slot
once. The schedule rotates routes and pressure per ordinal and groups the ten
stream markers under their first ordinal. For isolated diagnostics supply **only** X1-validated peer
sender packets from RW2 in their roster order. The native side owns peer/open.
Assembly rejects missing rows, cross-slot evidence, contaminated load windows
and unpaired hardware substitutions. It cannot create a full baseline from
an isolated diagnostic, mixed topologies or missing peer coverage. A broken
setup invalidates its collection; do not retry and select the better result.

### The small baseline

The owner's ruling of 2026-12-22 replaces the full roster, for the baseline, with 400 slots:
`cold-long`, `switch`, `send`, `stop` and `short-drop` for A and B over `macos/direct/quick` and
`macos/relay/quick`, 20 attempts each ([Delivery order](../../../docs/doperpowers/specs/2026-12-20-remote-workstation-design.md#delivery-order)).
It is its own run, `rw-small.1`. The slot command, private manifests, claims, load windows and attempt
checks are the ones above; only these differ:

```sh
node --experimental-strip-types test/support/rw/collect.ts small-schedule   # 400 lines of {key,ordinal}, in order; with a directory, those unclaimed in it
node --experimental-strip-types test/support/rw/collect.ts small-report "$RW_OUTPUT"
```

- `header.json` says `"version":"rw-small.1"` and names in `hubSite` the one hub the collection uses: the digest that
  is `pair.hub` in both manifests for a [separate test hub](paired.md#a-separate-test-hub), `"staging"` for shared
  staging, or `"loopback"` for a [one-Mac run](#on-one-mac). (`hub` stays the source pin.) A slot whose manifest is staged for
  another hub is refused before it is claimed, and the report refuses a claim made under another `hubSite`.
- A slot outside the 400 is refused before it is claimed. Every claim carries the header, so
  `assemble`, `freeze`, `compare` and `rw8` refuse this evidence, and `small-report` refuses theirs.
- Run the slots in the printed order: one attempt of every cell per round of 20, the producers
  alternating and the route changing every other slot. Over the 20 rounds each cell takes each place
  in the round once, so drift on a machine is not charged to one cell. A partial run stops best at
  the end of a round.
- `small-report` reads `header.json`, `rig.json`, `builds.json` and the shards from that directory. Per
  cell it gives the median and `p95NearWorst` (the 19th of 20 attempts, not a tail estimate) of each
  milestone. A failed or timed-out attempt stays in `n` at X1's charge of at least 60 s and is listed
  in `failed`.
- A void names what it was: `no quiet admission`, the load, or a harness fault.
- A started action whose link is down, switched, redialed, silent or not recovered at its end is such a failure, with
  that `route` beside it. X1 refuses the slot instead. An attempt that did not succeed is written before the checks and
  teardown after it, so neither can turn it into a void (`cleanup` says when teardown failed as well). Only its load
  window can, and on two machines that needs the host's samples: a lost fixture channel, which would itself take the link down, stays a void.
- A load void or a harness fault is in no figure. `invalid` gives its ordinal, the reason, whether the action had
  `started` and, where an attempt was recorded, its outcome, route and violations. Read them, since a void can
  otherwise hide a failure. A cell with a void that started (or whose runner died before it could say) and left no
  outcome shows no figures at all: `withheld` lists those ordinals.
- A switch's cell counts in `reader` how many attempts found the session still subscribed when switched back to
  (`attached`) and how many had to subscribe again (`detached`). The app decides, not the scene. For A the page and the
  host both have to say so, and a switch on which they differ is void; for B the page's own stream says it. A page that
  then replaces a reader it had kept failed that attempt, which stays in `n`.
  They are different actions: `sides` gives each one's figures, a cell with more than one side has no figure over
  both, and a switch in `failed` names its `reader`. One that no side was read for is `unknown`, a side of its own.
- An invalid window voids its own slot: nothing in this run is matched against another cell of it. A
  claimed slot is still never repeated, so a void leaves its cell short and the run `incomplete`.
- Exit 1 and `incomplete` while any slot is missing or void; exit 2 for evidence that does not belong.
  Complete paired evidence says `small-measured`, complete one-Mac evidence `one-mac-simulated`, neither an X1
  verdict. There is no local control, so no excess, target or speedup is judged.

#### On one Mac

The owner's ruling of 2026-12-23 takes this baseline on the mini alone: the app and a second MAWS profile with its own
private mawsd, over a loopback hub and the shaped routes. The runner makes the collection in its directory on the first
call and holds every later call to the same sources, build and Mac:

```sh
# One round, or the next <n>, on the mini. <run> names the collection; the same line goes on where it stopped.
# rw-small-mini.sh is a copy of scripts/rw-small-mini.sh; the last argument is the queue's own limit.
~/.local/bin/mini-run --name "<session>: small baseline" --limit 90 --alone -- /bin/bash ~/.local/share/rw-small/rw-small-mini.sh <run> <sha> 1 90
# Its report so far
cd ~/Developer/GitHub/MAWS/.claude/worktrees/rw-small-<run> &&
  node --experimental-strip-types test/support/rw/collect.ts small-report ~/.local/share/rw-small/<run>/evidence
```

Elsewhere, `scripts/rw-small.sh <dir> --rounds <n> --minutes <n>` runs the same rounds from a built, clean checkout.

- **Round trip.** Both routes are X1's `quick`: 20 ms added each way, so 40 ms a round trip, and 100 Mbit/s. Relay shapes
  the app's leg to the hub; the host's own leg adds nothing. Five pings before each action confirm it, a slot with one
  under 39 ms is refused, and the report's `roundTrip` gives what was measured. Opening a connection costs less than on a
  real network: the pipe answers the TCP handshake itself and there is no TLS.
- **Name.** The claim and header say `isolated`, `one-mac` and `loopback`, each attempt's `route` hop says `standin`, and
  the report's `setting` says one Mac and simulated network. A two-machine header refuses all of it.
- **Load.** The one Mac's quiet admission and Rule B window decide each slot, with the app, the host and the 20
  sessions all on it.
  Before a slot is claimed the runner waits for a load under 5, while that costs no slot.
- **Leftovers.** A slot that hits its time limit runs no teardown, and its daemons outlive Playwright. So a slot writes
  each scratch root it makes into `evidence/running`, and before the next one starts the runner ends every process that
  names one of those roots (or was started with that ledger) and removes them. A process it cannot end stops the
  call, which says which, and so does a slot whose own cleanup failed (`cleanup failed` in its line). A call killed
  half-way leaves the ledger, and the next call does this first. Other runs on the Mac use the same `/tmp` prefixes:
  theirs are never ended, only counted in the slot's line and listed in its cell's `beside`.
- **Exit.** 0 when the rounds are done, or when the time left is under the 17 minutes one slot may take; 1 when a
  slot was the harness's fault, neither a result nor a loaded Mac, or left something behind; 2 when it could not start; 3 when the Mac was too
  loaded: it did not get quiet in the call's time, or two slots were lost to load. Two faults, or two load voids, with no
  result between them end the call, as each uses up a slot. Each slot's Playwright output is in `evidence/logs`,
  private as the rest.

#### Between two Macs

RW8's one real check, for the owner to approve: [the proposal](../../../docs/doperpowers/specs/2026-12-29-rw8-two-macs-proposal.md).
`scripts/rw-two-macs.sh` alone says what it would do and checks both Macs. `scripts/rw-two-macs-rehearse.sh`
plays both on one hosted Mac, for the harness alone. The slot is the one-Mac one with B's daemon
and producer on the other Mac ([rig](../../../e2e/support/rw/two-macs.ts), [its host](two-macs-host.ts)) and routes that
add nothing. It makes two to four attempts of a cell and gives no percentile, so its records are its own and join no
collection. An attempt has 8 minutes and none starts with less left; the run exits 4 when that left any out.

**Quiet admission is per slot.** One admission cannot cover a run of slots under the current rules, even
with continuous sampling. Admission has to follow a slot's own setup, and every slot needs a fresh
profile, so the next app, daemon and 20-session scene would start inside the window the admission
opened. The host's sampler is also tied to one slot: it lives in the helper process that serves the
slot, answers only that slot's barrier, and must arm within 30 s of its second quiet read. Sharing
would take a reset that starts no process and is proven not to leak, a host sampler outliving the
helper, and a load record naming the slots it covers.

For the peer-sender schedule use `collect.ts peer-schedule` instead. The
same slot entry accepts `RW_MODE=isolated` and a local peer key, e.g.
`RW_KEY=peer/stop:local`. This requires the companion `peer_local.py` in the
pinned sminos test tree. The Mac prepares the local machine scene's ten
background tabs and twenty sessions, without restarting it or submitting
a Mac action. A separate scratch process arms the real daemon control before
load admission. Only the peer measures the action. The Mac samples load
through its return; no pipe time is used for the peer's latency. A hardware
collection requires these per-ordinal shards and the real paired peer
trials. The local caller rejects remote keys; it cannot certify a relay.

For remote `peer-rpc` use [paired staging](paired.md#peer-rpc-staging).
The [loopback checks](../../../e2e/rw.rpc.ts) (`-g 'X2: loopback RPC'`)
exercise synthetic retire, busy-query and cold spawn over a shaped peer
channel with a real idle gap. They cannot supply hardware evidence.
Remote presence and project-log slots still need end-to-end calibration
on their own connection. They are refused, not absent capabilities.

[Paired staging and invocation](paired.md) specifies the separate operator
bindings. No operator login, grant or service changes are licensed by this
test. A paired revocation, enrollment, re-enrollment or repair needs separate
authorization; do not relabel a one-Mac result. Local controls within a
hardware collection still run in isolated mode on its Mac.

### What to inspect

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
  competing replies are independent observations. Per-slot metadata keeps
  counts, stream scheduling lag and load outside the X1 packet.
- [Depth](../../../e2e/support/rw/depth.ts): PTY checks use the actual shell
  and a controlled raw echo process. Browser and forward checks challenge
  different origins. Local upload uses the upload service and visible file
  tree because a local drop is a path reference. Pairing the scratch
  endpoint uses the isolated admin's normal signed code exchange and
  verifies the owner-folder picker after the client refreshes its chain;
  this is not production sign-in or enrollment wizard timing.
- [Collector](collection.ts): penalties for missing milestones, incompatible
  controls and incomplete batches stay with X1. Stand-in application,
  endpoint or carrier evidence can diagnose but never claim paired
  performance. Only fixed synthetic, aggregate shapes cross the evidence
  boundary. Archives and operating-system traces remain private.

### Entry versus exact text

A terminal or app replay can witness a unique Send even when the composer
stripped the marker's final LF. Count receipt, admission and entry only from
actual host events. A match missing **only** that byte retains `text-loss`:
it fails the exact-text check and cannot supply a clean local price. Other
content mismatches are not evidence of the intended entry. A missing result
paint still fails the sender, even when a queued Send has entered the engine.
Use the same witness revision for both builds; don't pool earlier attempts
that could not trigger reply loss after a normalized app entry.

### Cost and reset boundary

The single-slot entry is the isolation control and pilot, **not** a proposal
to pay a full setup per cell in steady state. Its private metadata reports
`setupMs` from admitted fixture start through the action, `measurementMs`
through the final observation (whole interval for a train), `auditMs` for
subsequent validation and `teardownMs` for cleanup and writing. A setup or
observation that never reaches collection has only `incompleteMs`. Measure
external operator staging and queue time separately. None of these costs
changes an X1 origin, deadline or denominator.

The pinned builds, installed helpers and immutable fixture corpus are
reusable. An operator-managed enrollment may outlive a trial **only** if the
same actor remains entitled and the reset restores no old authority, operation
or replay state. The paired runner requires clean, quiescent, independently
staged profiles before a new slot; [`restage`](paired.md#a-fresh-profile-for-every-slot)
makes them for the same device and machine from a private master, and refuses
one the org or its grants have moved past. A peer-RPC slot is still staged by hand.
Never clone enrolled state to simulate multiple devices, and never run two copies at once.

Pilot setup and reset costs before booking a block. A warm service/link,
unrelated busy session and fixed background roster are candidates for reuse
within a block only after proving no previous viewer, queued work, draft,
claim, cache, delayed response or pressure can leak into the next target.
Each stream train already amortizes one setup over its ten marks. Cold,
release, wake, replacement, loss, authority and version cases retain their
specified resets. The app or endpoint restarts when that is the subject;
a new barrier alone never creates a cold state. Recheck route generation
and load even if a calibration is still young. The scheduler and operational
reuse decision belong to RW3, not a smaller sample or a weaker workload.

### Private rig declarations

Before the first claim, freeze `rig.json` as
`{fixture,client,targets:{linux,macos},initiators:{linux,macos}}`.
The header's rig pin is the output of `git hash-object "$RW_OUTPUT/rig.json"`.
The fixture pin is the 40-hex Git blob ID of the frozen toolchain, generator,
controls and schedule. Each machine class is
`{platform,arch,cpu,cores,memory,release}` per [hardware](paired.ts).
Initiators are keyed by destination OS. Stage `builds.json` with
`{collection,rig,maws,client,oldOut,targets:{linux,macos},initiators:{linux,macos}}`;
the actor values are 64-hex output digests, not commit IDs. Omit unused
actors for pilots and oldOut when no prior build is staged.

For hardware, assemble with `collect.ts assemble SHARD_DIR HEADER.json`
(no loose peer packets). All senders need attested per-ordinal shards.
The paired runner writes `<shard>.meta.target` automatically. The shape is
`{collection,key,ordinal,window,target,initiator?,control?}`. Match the private
sidecar window exactly (ID and client UTC boundaries in milliseconds);
cover the whole interval independently, without subtracting clocks.
Each actor verdict is `{quiet:true,valid:true,void:false,swapouts:0}`;
every peer row requires the initiator as well. Only cold peer spawn adds
`control:{target,initiator}` with the same independent load evidence.
