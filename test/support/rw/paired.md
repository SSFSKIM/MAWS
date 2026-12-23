# RW1 · paired operator run

This is a test harness for **already authorized, isolated staging devices**.
It never signs in, enrolls, repairs or drops a machine, or changes a grant.
Its one write to a staged profile is a fresh copy for each slot ([below](#a-fresh-profile-for-every-slot)).
The Mac launches an unpackaged MAWS app. A different Mac or Linux account runs
the pinned private mawsd, replay engine and X2 producer. SSH is a private
fixture-control pipe only. No trace, recording, manifest or raw Playwright
output is a publishable X1 artifact.

## Stage before the booking

Use clean, pinned checkouts of this harness, the MAWS product under test and
the complete doperpowers `rw-x2.2` tree on both computers. Install locked dependencies
and build the product's plain E2E output on its platform beforehand. The Mac
needs the product checkout's Electron; the target runs its checkout's
`out/main/mawsd.js` with Node. Provide Node ≥22.15 (including module hooks in
Electron), Python 3.12, git and ordinary Unix tools. The target
helper's PATH is `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin`.
The target's producer runs on the first of these that reports 3.12: `python3`
on that PATH, then, on macOS only, the python.org install at
`/Library/Frameworks/Python.framework/Versions/3.12/bin/python3`. A Linux
target therefore needs 3.12 as `python3`. With neither, the helper exits
before reading a frame, so before it opens a profile or launches a daemon.
The client sees only a failed control channel. To read the reason, run on the
target, after staging:

```sh
cd "$HOME/.rw-paired" && /usr/bin/env -i PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin HOME=/var/empty node paired-target.cjs </dev/null
```

It prints nothing and exits 0 when an interpreter qualifies. No manifest or
control frame names an interpreter.
The Mac runner must have passed the existing booking/load and swap checks.
Each target needs read-only access to the system load and swap counters:
`vm_stat` on macOS, `/proc/loadavg` and `/proc/vmstat` on Linux.

* Use the staging host, org and genesis named by the pinned harness's
  `apps/desk-hub/deploy/staging.json`, or a [separate test hub](#a-separate-test-hub);
  never the production hub. Only a fixture-only staging account and
  authorized scratch projects are suitable.
  Use supported login and enrollment outside this runner; each client device
  needs its own valid Access session and native Mac device in the current
  membership. Both actors must see the member as an owner of each selected
  machine. `owners: "org"` covers admins, not every member. A stand-in dev
  session won't work.
* Each actor needs its own fresh 0700 canonical scratch root (after the first,
  [`restage`](#a-fresh-profile-for-every-slot) makes them), e.g.
  `/private/tmp/rw-abcdef` on macOS or `/tmp/rw-abcdef` on Linux
  (suffix 6–20 letters, digits, hyphens or underscores). Its 0600
  `binding.json` is exactly `{"generation":"<32 lower hex>","role":"client"}`
  or role `target`. Use a fresh common generation per staging, distinct from
  the X1 collection. At entry, the 0700 `p/` holds **only**:
  * Mac client: the independently registered scratch profile's `org/` and
    `device/`. The only device file is `keys.json`. The org directory holds
    registration, chain and access JSON; signing and grants stores, if
    present, must be settled. Pending registration, rekey, delivery or grant
    work invalidates staging. Resolve it separately; never remove a pending
    obligation to force admission.
  * Target: the enrolled scratch profile's `machine.json` and
    `mawsd/endpoint/` with its org-listed machine, current head and grants.
    Limit endpoint files to `machine-key.json`, `grants.json`, `org.json`,
    `enrollment.json`, `records-authority.json` and optional `legacy.json`
    and `policy.json`, plus the `listings.json` and `notified.json` that
    `restage` carries from the slot before. A fresh enrollment writes the authority marker before
    its key and ledger. Keep it intact: its hub, org and recovery key must
    match the enrollment, pinned key and current head.
    Pending provisioning or retirement, sockets, existing hosts and locks
    are refused. Preserve private modes. The runner compares the launched
    daemon PID and on-disk build ID with the machine welcome, daemon status
    and X2 endpoint before arming a slot.
  * The client siblings `control/` (launch, restore, cut, queue, lost reply)
    and `responder/` (settlement) have the same minimal layout as `p/`,
    each registered independently as a different device of that member.
* At each target, the dedicated account's **private** `$HOME/.rw-paired/`
  holds the clean harness checkout as `maws/`, `target.json` and the fixed
  `paired-target.cjs`. From that checkout, run
  `node test/support/rw/paired-stage.cjs` to build the helper after pinning.
  It is a single stdin/stdout program, not a daemon. The program refuses a
  different harness revision. No client-supplied executable runs there.
* Use a dedicated, noninteractive preconfigured SSH alias. Beside the client's
  private manifest, put a private 0600 `ssh_config` with e.g.
  `Host rw-example` then `  HostName fixture.invalid` on its own line.
  Only literal `Host rw-...`, `HostName`, `User`, `Port`, `IdentityFile`,
  `IdentitiesOnly`, `UserKnownHostsFile` and comments are supported; no
  proxies, includes or commands. Provide trusted host keys in advance. The
  runner disables forwarding, doesn't inherit an SSH agent, and never prompts.

## Private manifests

Illustrative **synthetic** client shape (not working pins). Use 0600 files,
canonical absolute paths and a private parent. No secret or credential goes
in either manifest.

```json
{
  "version":"rw-paired.1", "role":"client", "alias":"rw-example",
  "roots":{"scratch":"/private/tmp/rw-abcdef","harness":"/rig/harness","product":"/rig/build","sminos":"/rig/producer"},
  "out":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "device":"fixture-device", "control":"fixture-control", "responder":"fixture-second",
  "pair":{
    "generation":"11111111111111111111111111111111",
    "harness":"2222222222222222222222222222222222222222",
    "product":"3333333333333333333333333333333333333333",
    "sminos":"4444444444444444444444444444444444444444",
    "platform":"linux", "member":"fixture-member", "name":"rw-machine",
    "ref":"abcdefghijklmnop", "pub":"fixture-public-key", "head":"fixture-state-hash",
    "address":"100.65.0.1", "alternates":["fd7a:115c:a1e0::12"], "port":48761,
    "silent":"fixture-silent-ref"
  }
}
```

* `pair` must match exactly on all actors: 40-hex Git commits, target OS
  (`linux` or `macos`), enrolled member ID and machine's immutable ref,
  display name, public key and signed registry head hash. Name every other
  bound tailnet IP in `alternates`; omit if none. Use a dedicated, permitted
  private endpoint port. The measured direct address is the designated
  tailnet IPv4. The target rechecks its interface set and hub generation.
  `silent` is a separate, enrolled, unavailable machine ref; required for
  coverage and machine launch rows. Never mark absence from the roster as
  evidence of unavailability.
* For `target.json` use exactly `version`, `role:"target"`, `roots`, `out`
  and `pair`. Supply paths and build digest **local to that actor**. To
  obtain `out` from the pinned harness (not a source pin substitute):
  ```sh
  node --experimental-strip-types --input-type=module -e \
    "import {outputDigest} from './test/support/rw/paired.ts'; console.log(outputDigest(process.argv[1]))" /rig/build
  ```
* `hub` and `pair.hub` go together and name a [separate test hub](#a-separate-test-hub);
  omit both for shared staging.
* Omit optional client devices if not needed. Client upgrade/rollback adds
  `old: {root,pin,out}` for the prior build. It does not update a host.
  For `peer/open` and the five remote peer RPC scenes add `pair.initiator: {name,ref,pub,platform}` and the
  client's `initiatorAlias`. Stage a different enrolled scratch endpoint on
  that alias, with the same `pair` and an additional `asInitiator:true` in
  its target manifest. Both machines must already allow peer RPC. Only the
  exact target producer's generated project and checkout can be bound at
  initiator start. Its synthetic terminal issues `spawnOn`; the target
  consumes both the returned engine and alias. No local spawn fallback.
  In contrast, `A/resume-send` prepares a stopped seat on the target itself.

  **For each such pair**, independently stage a new one-slot Ed25519 fixture
  keypair. Keep the private PKCS8 PEM exclusively at the destination scratch
  root as `peer-private.pem`; pin its SPKI public PEM on the initiating host
  as `peer-public.pem`. Both are 0600 regular files. Never use a machine,
  device, SSH or other live key. No key travels via the client. The destination
  declares its fresh checkout through mawsd and checks the returned directory
  and sminos project ID. It signs that pair, both actors, staging generation,
  org head and exact collection/slot. The initiator verifies that proof before
  starting. Neither proof nor key belongs in logs, a manifest or evidence.
  `peer-claimed` is a one-use marker on both actors: re-stage after any use,
  even if the run was interrupted.

## A separate test hub

To run against a temporary hub instead of shared staging, give each actor
the same private file, e.g. `/rig/private/hub.json`, holding exactly these
four fields (synthetic values):

```json
{"host":"rw-example.example-account.workers.dev","worker":"rw-example","org":"rw-example-org","orgGenesis":"ggggggggggggggggggggggggggggggggggggggggggg"}
```

It is an owner-only 0600 regular file with one link, at its canonical path,
outside every Git checkout. Copy it byte for byte, take
`shasum -a 256 hub.json` (`sha256sum` on Linux), then in **every** actor's
manifest set `pair.hub` to that digest and the top-level `hub` to the file's
path on that actor. Actors compare the whole pair, so a client and a target
staged for different hubs refuse each other at boot; a file edited later no
longer matches either manifest. One field without the other is refused,
never read as staging. Subject and calibration pairs must name the same hub.

The host is a name only: the runner uses `https` on its default port. It
must be the `workers.dev` host of the Worker the file names. The host,
Worker, org or genesis of the pinned harness's `config.json` (production)
or `staging.json` is refused, as is a Worker whose name ends in `-` and one
of theirs, since that is how a preview alias of a shared Worker is spelled.
Name the temporary Worker accordingly, e.g. a prefix of its own.

The profiles are enrolled at that hub: their registration, access, chain and
endpoint records have to name its origin, org and genesis, as they otherwise
name staging's. This harness neither creates nor removes the hub.

## A fresh profile for every slot

A slot uses up its profile, and preflight refuses a used one. Enroll once, take
one private master snapshot per actor, and copy a new scratch root from it
before every slot:

```sh
# Once per actor, from its pinned harness checkout, after enrollment and with nothing running over the profile.
node --experimental-strip-types test/support/rw/restage.ts snapshot client /rig/private/client.json       # Mac client
node --experimental-strip-types test/support/rw/restage.ts snapshot target "$HOME/.rw-paired/target.json" # target
# Before every slot, on the client. It restages both actors.
node --experimental-strip-types test/support/rw/restage.ts restage /rig/private/client.json
```

`snapshot` copies only the enrollment files out of the manifest's current root
into `master-<role>/` beside the manifest, with a digest of every name, mode,
size and byte. No app or daemon is ever given the master: a manifest cannot name
it as a scratch root. `restage` checks that digest, copies the master into a new
`/tmp/rw-…` root, writes the binding, runs preflight's own profile checks on the
copy, then writes `pair.generation` and `roots.scratch` in the manifest. The
target does the same in its fixed helper, over the runner's SSH channel; the
command takes no path or program for it. Nothing changes on the client unless
the target agreed, and a run that stopped between the two is put right by the
next. The output is counts and fixed reasons, never an account, host or key.

The old root is removed when this tool made it and its slot has ended: no process
names it, and the runner whose pid it holds is gone. A slot still tearing down is
given 45 s. An enrolled or hand-staged root is left for you to remove.

`restage` stops, exit 1, rather than take an actor back:

* **The org state moved** (or a grant, key or enrollment changed, or the profile
  was signed out) since the snapshot. It reads this offline, from the profile the
  last slot left, which holds the newest state that actor took from the hub. A
  change no slot has seen yet fails the next slot's boot instead, before its
  action, and the restage after that says why.
* **A sign-in ends within 25 minutes**, or an admin member's org state is due for
  its weekly signature, which the app would ask for in every fresh profile.
* The master changed, a slot still runs, or the two manifests' pairs differ.

The first two are put right in the roots the manifests name now, never in the master. For an
ended sign-in, sign in again with the app over each client profile (`p/` and any
`control/` and `responder/`), quit it, and take the client's snapshot again with
`replace` at the end. For a moved org state every profile must first hold the new
one: a slot that failed at boot moved only the target, so open the app over each
client profile until it has synced, and quit it. Then take both snapshots again
with `replace`, which also writes the new `pair.head`.

**What the copies share.** They are the same device and machine to the hub, one
after another, never at once. What counts forward survives that: the hub draws
connection generations; channel keys, epochs, nonces and operation ids are random
per run; listing, endpoint and projects revisions take the clock and stay above
what the hub shows; every slot has its own sminos store and project, so no signed
log position is reused; the org state's high-water mark and the grant ledger's
are in the snapshot, and the refusals above cover their moving. So keep each
actor's clock from being set back. The one record that has to go forward is the
target's `listings.json`: the hub keeps a session's listing until this machine
withdraws it, and the daemon withdraws only what that file names. Without it every
slot would leave its 20 sessions in the roster of all later ones. `restage`
carries the live ones, with `notified.json`, and the next slot's daemon withdraws
them during setup. A withdrawal is written before it is sent, so a withdrawn one
goes on for three slots, whose daemons send it again. If the target's last root is
gone (a restart clears `/tmp`), `restage` refuses, since that list went with it:
clear that machine's leftover sessions from the hub, then run it once more with
`lost` after the manifest.

A peer-RPC pair (`initiator`) also needs a one-use seat key, so `restage` refuses it.

## Check a staged profile offline

From each clean harness checkout, supply `client` or `target` and that
actor's absolute private manifest. This reuses the runner's local checks
without launching the app, opening a connection or claiming an attempt.
It checks declared sources, output, profile and membership consistency,
not live service readiness or a verified route. Do not print profile data.

```sh
node --experimental-strip-types --input-type=module -e '
  import {preflight, readManifest} from "./test/support/rw/paired.ts";
  const [,role,file] = process.argv;
  if (!["client","target"].includes(role)) process.exit(2);
  preflight(readManifest(file,role),process.cwd());
' client /rig/private/client.json
```

## Peer RPC staging

For `peer/spawn`, `peer/retire`, `peer/stop`, `peer/busy-stop` and
`peer/busy-query`, use the native slot command below with the selected
relay key, e.g. `RW_KEY=peer/busy-query:linux/relay/quick`. Use a producer
with the [X2 RPC extension](../../../docs/doperpowers/specs/2026-12-20-remote-workstation-interfaces.md)
and a plain product build with the private meter. No prior build. The
registered Mac profile supplies the 20-session, 10-tab background. It must
see the actual source and target connected and the distinct `pair.silent`
machine unavailable. The Mac does not time the action or supply its probe.

A normal halt requires a wakeable job. Only use `stop` and `busy-stop` on
an already authorized, writable scratch target whose explicit endpoint
policy allows peer RPC and auto-mode jobs. The harness neither changes that
policy nor forces a halt. `retire` is a different operation. A bare default
profile is suitable for spawn, retire and busy-query, not a halt control.

For cold spawn, also set `RW_RPC_CONTROL_MANIFEST` to a second client
manifest. Only that pair sets `pair.calibration: true` on every copy. It
needs its own staging generation, scratch roots, Mac device, aliases,
endpoint identities, port and one-use keypair. Match the member, signed
head, silent machine, builds, hardware by role and route to the subject.
The calibration pair starts its own child; the subject makes no initial
peer dial. All four remote actors participate in quiet and load checks.
An expired connection invalidates setup; never redial a warm trial or
replace a stale sample with a ping after the action.

Open the warm route (or the calibration pair's route) only after quiet
admission. Its 60-second idle lifetime can be shorter than that wait. The
load guard covers setup and every actor must still be quiet before probing.
On the other four rows the setup spawn creates the authenticated route.
Five empty exchanges use that route before any competing traffic. The
busy rows require evidence of the second launch's hold **and** overlap
at the initiating daemon. The initiating peer returns the timed receipt;
the destination audits the claim independently. Keep a failed receipt
even if the audit proves that execution succeeded.

## Collect one private native slot

From the Mac harness checkout in an approved measurement window (output
directory absolute, private and pre-created). Prepare the collection's
[rig and build declarations](rig-attestation.ts) alongside `header.json`
beforehand. Obtain hardware fields from the same pinned checkout on each
actor with `hardware(outputDigest(productRoot))` (exports of `paired.ts`).
Declare the prior build digest and `oldMaws` when supplied.

After setup, the Mac and all participating actors sample quiet together.
Each needs two consecutive one-minute loads under 5 at least 30 s apart.
Each actor arms on its own clock before the Mac's measurement window opens;
the final paint freezes the Mac window before the finish requests go out.
The same private control pipes return the target and, for peer actions, initiator
readings for `<shard>.meta.target`. No manual verdicts or clock subtraction.
Keep this file private: it includes admission and interval samples, the
terminal reading, Rule B result and swap-out delta. Missing evidence, a
void window or any swap-out invalidates the slot.

```sh
RW_MODE=paired RW_PAIRED_MANIFEST=/rig/private/client.json \
RW_KEY='A/cold-small:linux/direct/quick' \
RW_COLLECTION=0123456789abcdef0123456789abcdef RW_ORDINAL=0 \
RW_OUTPUT=/rig/private/evidence \
pnpm exec playwright test -c e2e/rw.config.ts -g 'native slot'
```

For the [small baseline](README.md#the-small-baseline) the slots come from
`collect.ts small-schedule` and the header names `rw-small.1` and its hub. A slot
that exits nonzero is recorded as void, or missing if it was refused before its
claim, and the run goes on. A refused `restage` stops the run. After fixing its
reason start the same commands again: given the evidence directory, the plan holds
only the slots not claimed yet.

```sh
set -e
node --experimental-strip-types test/support/rw/collect.ts small-schedule /rig/private/evidence >/rig/private/plan.jsonl
while IFS= read -r slot <&3; do
  node --experimental-strip-types test/support/rw/restage.ts restage /rig/private/client.json </dev/null
  RW_KEY="$(jq -r .key <<<"$slot")" RW_ORDINAL="$(jq -r .ordinal <<<"$slot")" \
  RW_MODE=paired RW_PAIRED_MANIFEST=/rig/private/client.json \
  RW_COLLECTION=0123456789abcdef0123456789abcdef RW_OUTPUT=/rig/private/evidence \
  pnpm exec playwright test -c e2e/rw.config.ts -g 'native slot' || true
done 3</rig/private/plan.jsonl
node --experimental-strip-types test/support/rw/collect.ts small-report /rig/private/evidence
```

`short-drop` needs the `control/` profile; the other four journeys need only `p/`.
The first round of 20 is the pilot: each sidecar's `phases` gives that slot's
setup, measurement, audit and teardown time.

Pilot a fresh `A/lost-reply:linux/relay/quick` separately. Use the actual
catalog OS and path for each slot. Keep the collection constant across its
schedule, never reuse a failed ordinal. Restage before the next
slot; the operator owns the enrollment and its masters. The fixture
closes its apps, pressure origin, producer and owned daemon/hosts and removes
its run directories. On disconnect the SSH helper also stops on EOF or its
15-minute lifetime (25 minutes for RPC, including post-timeout audit). Treat teardown failure as an invalid run; inspect only
the booked profiles for leftovers before continuing.

The test preload changes only the selected bundled WebSocket dial. Its
private Unix socket leads to the TCP shaper, then the actual endpoint or
staging hub. TLS, SNI, Access, signed records and sealed application control
remain the product's. Direct-only rejects that target's alternate dials;
relay-only additionally uses the product's E2E switch. Five application
round trips follow setup and quiet admission. Settlement calibrates the
responder, verifies both device legs and counts both until the removal
paint. Audit and pressure-drain bytes are separate diagnostics, outside the
measured wire window. The attempt needs traffic on the selected
carrier and the app's own route witness. A cut resets the TCP streams, not
the SSH controller. Bulk rows seed and verify files and serve preview on the
target; no Mac-local substitute. The harness is replay, not a live model.
Missing calibration, credential, route, control or process evidence is a
setup/collection gap, never a pass. Pairing, re-enrollment, repair and access
revocation need separately authorized demonstrations; this runner refuses
those real service/account changes.
