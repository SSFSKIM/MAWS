# X1 · measuring one remote workstation

RW0 of [docs/doperpowers/specs/2026-12-20-remote-workstation-design.md](../../../docs/doperpowers/specs/2026-12-20-remote-workstation-design.md),
approved design `ced1919dd`, composite `a46a95e24eb71cbe39f77f18e5362ad7a5c0f833`.
`rw-x1.1` is the benchmark contract, not a product protocol. This directory runs without the app.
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

- Mac client, 10 open tabs among 20 sessions split evenly between lanes, two reachable machines,
  one additional enrolled but silent machine and a second authorized responder. Small = 32
  records × 256 B; long = 32,768 × 256 B. Latest and older page = 32 consecutive records.
  First-open cases have ready service/link but no client content or active subscription.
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
