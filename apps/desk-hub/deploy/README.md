# Deploying the hub

The hub runs on the owner's Cloudflare account behind Cloudflare Access (DC3's
plan, M5), as two deployments. Access admits a person or a machine to the hub
and nothing more: what either may do comes from the org's signed state, its
members' devices and its machines' keys (the remote layer,
`docs/doperpowers/specs/2026-10-26-remote-layer-design.md` §5). Each deployment
has a configuration naming its account, Worker, host, owner and org, and the
org's genesis (`orgGenesis`) once the org is rooted:

| Configuration | Worker | Host | Org | What it is |
| --- | --- | --- | --- | --- |
| `config.json` (the default) | `desk-hub` | `desk-hub.opencognita-platform.workers.dev` | `ssfskim` | Production: the owner's machines and phone |
| `staging.json` | `desk-hub-staging` | `desk-hub-staging.opencognita-platform.workers.dev` | `staging-ssfskim2` | Staging, for live tests (P5 O11's M2); an agent's live tests run here |

Everything here goes through one command, run from the MAWS worktree root:

    pnpm --filter desk-hub deployment <deploy|probe|fake-check|redeploy-check|measure|frame-cost|counts|access-sync|withdraw-site|relay-measure|acceptance|endpoint-acceptance|admin> [--config deploy/<file>.json] [options]

Each command acts on the deployment `--config` names, `config.json` when it
names none (the path resolves from `apps/desk-hub`, where pnpm runs the
command). Below, `$HUB` stands for that deployment's `https://<host>`.

## The target

Every wrangler call the tool makes names its Worker with `--name <worker>`
and its account with `CLOUDFLARE_ACCOUNT_ID`, both from the configuration;
wrangler.jsonc's own `name` (`desk-hub`) is never relied on. Wrangler also
takes its Worker, account, API and logging from its environment
(`WRANGLER_CI_OVERRIDE_NAME` renames the Worker outright) and from `.env`
files beside wrangler.jsonc, so it runs with an allow-listed environment
(what locates the system, the login and the network; no inherited
`WRANGLER_*` or `CLOUDFLARE_*`), `--env-file /dev/null`, wrangler.jsonc named
by path, sanitized logs and no log written to disk (a `secret put` carries a
credential). `deploy` names the wrangler configuration it writes for the run
(below, "The hosted store") in place of wrangler.jsonc. Before anything
changes, `deploy` refuses:
- a configuration whose `host` is not its `worker`'s (`<worker>.<subdomain>.workers.dev`);
- a wrangler configuration, the one the run wrote and hands wrangler, whose `account_id` is another account, and a build tool's redirect (`.wrangler/deploy/config.json`);
- any call that would pick its Worker, configuration or login another way (`--name`, `--env`, `--config`, `--cwd`, `--env-file`, `--profile`);
- `--config` given twice (the last would win);
- a configuration whose `store` is neither `"on"` nor `"off"`, and `"on"` without `DESK_STORE_SITES`, with it given empty (a stdin line `DESK_STORE_SITES=` is empty, never the environment's value), or with a host the hub would not take.

Each call prints the target it checked, as `wrangler target <worker> (config
worker <worker>, account <id>): <command>`. `redeploy-check`'s redeploy is
`deploy`'s own and takes the same check. The runner is `targetedWrangler`
(`deploy.ts`), which Fleet Web's deploy runs too (`apps/fleet-web/deploy/`):
there each call is given the configuration's environment (`--env`) and never
`--name`, since wrangler's secret commands name their script `<name>-<env>`
when given both, and the environment must carry its Worker's name itself. A
wrangler configuration is read as JSONC (comments anywhere, trailing commas);
one that cannot be read, or that holds a carriage return (wrangler ends a `//`
comment there, this reader at LF alone), is refused.

Staging is its own Worker, so its own Durable Objects, Access applications,
policies and secrets (its own `VAPID_KEY`; `CF_API_TOKEN` is the same
service-token API token as production's). Its org id is `staging-ssfskim2`:
a machine's service token is named `desk-<org>-<machine>` in the account-wide
namespace, and redemption deletes every token of that name first. A staging org
named `ssfskim` would delete production machines' credentials, and so would one
that extends it (`ssfskim-staging` with machine `x` is `desk-ssfskim-staging-x`,
production's name for a machine `staging-x`). No production token name starts
`desk-staging-`.

Staging's org is rooted by a test device whose keys are on the Mac that runs the
live tests (`DESK_STAGING_DEVICE`, below) and nowhere else. Were they lost, no one
could sign its state again: give staging a new org id (here, in `config.ts`,
`vm/scene.sh` and the two staging scripts), take `orgGenesis` out of
`staging.json`, deploy, post the genesis with a new device's keys (`admin init` and
`admin genesis` at a terminal, or `OrgAdmin.open` with the org given as a throwaway
one, which signs it unattended), and commit the hash. That is how `staging-ssfskim2`
replaced `staging-ssfskim` on 2026-12-27.

## Credentials

Every command reads its credentials from the environment or as `NAME=value`
lines on stdin, so they reach no process's arguments and no file of the
repository:

| Name | What it is | Used by |
| --- | --- | --- |
| `CF_ACCESS_SETUP_TOKEN` | An API token with Access: Apps and Policies Edit, Service Tokens Edit, Organizations Read | `deploy`, `redeploy-check`, `access-sync`, `withdraw-site`; Fleet Web's deploy reads Access with it |
| `DESK_MACHINE_CLIENT_ID`, `DESK_MACHINE_CLIENT_SECRET` | The service token of a machine enrolled in the deployment's org: `credentials.clientId` and `credentials.clientSecret` in its endpoint's `enrollment.json` (`<profile>/mawsd/endpoint/`, below) | `access-sync` |
| `CF_DESK_HUB_SERVICE_TOKENS` | An API token with Access: Service Tokens Edit only. It becomes the Worker's `CF_API_TOKEN` secret, with which the hub mints and deletes machines' service tokens | `deploy`, `probe`, `redeploy-check` |
| `DESK_STORE_SITES` | Not a secret, but kept out of the repository likewise: the hosted site's hosts, lowercase and exact, comma-separated, or `none` (below, "The hosted store") | `deploy`, `redeploy-check`, where the configuration has `"store": "on"`; Fleet Web's deploy, which takes exactly one |
| `DESK_ACCESS_TOKEN` | A person's Access session as an app token for one deployment: `cloudflared access login $HUB` once (a browser sign-in), then `cloudflared access token -app=$HUB` | `probe`, `fake-check`, `redeploy-check`, `measure`, `counts`, `relay-measure`, `acceptance` |

The owner keeps the two API tokens under
`~/.config/claude-secrets/projects/-Users-new-Developer-GitHub-doperpowers/`.
For example:

    S=~/.config/claude-secrets/projects/-Users-new-Developer-GitHub-doperpowers
    printf '%s\n' "CF_ACCESS_SETUP_TOKEN=$(cat $S/CF_ACCESS_SETUP_TOKEN)" "CF_DESK_HUB_SERVICE_TOKENS=$(cat $S/CF_DESK_HUB_SERVICE_TOKENS)" \
      | pnpm --filter desk-hub deployment deploy --config deploy/staging.json --assets "$PWD/apps/desk-web/dist"

(without `--config`, the same deploys production.)

The logged-in wrangler (`wrangler login`) does the Worker's own upload. Its
OAuth token carries no Access scopes, which is why the setup token exists.

## `deploy`

`deploy` runs in an order that never leaves anything reachable unguarded:

1. **Access.** It reads the team domain (`GET /accounts/<id>/access/organizations`,
   `auth_domain`), then creates or updates by name, in place:
   three reusable policies and two self-hosted applications, each named after
   the Worker (`<worker>` below: `desk-hub` or `desk-hub-staging`), so the two
   deployments' Access objects never meet:
   - three reusable policies:
     - `<worker> owner`: Allow, the owner's email. Created so when absent and never rewritten after: its email list is `access-sync`'s (below), and a deploy that reset it would shut out every member the org state admitted;
     - `<worker> machines`: Service Auth, any Access service token;
     - `<worker> public paths`: Bypass, everyone;
   - two self-hosted applications:
     - `<worker>`: the whole workers.dev host, with owner and machines, a 30-day session (`720h`, the owner's choice of 2026-10-18: a 24 h session left the phone signed out each day), and 401 for a failed service token in place of a redirect;
     - `<worker> public paths`: `/machine/enroll`, `/manifest.webmanifest`, and `/icons/*` on the same host, Bypass. It is more specific, so it takes precedence.

   A hostname-level application is used, not the Worker's own Access toggle, which refuses WebSocket upgrades. Access admits any service token of the account; the hub's Registry refuses a client id it never enrolled (`403 not-enrolled`).

   **Fleet Web's sites** (below, "Fleet Web's sites"): each site host Access guards is a further destination of `<worker>`, after the workers.dev host (so the application's domain and AUD stay the hub's), and `<worker> public paths` bypasses `/manifest.webmanifest` and `/icons/*` on it, never `/machine/enroll`. The guarded hosts are every one `<worker>` already lists and those `DESK_STORE_SITES` names; with none, the plan is the hub's alone. The first deploy that names a site moves every new sign-in to the hub, a Mac's *Sign in* included, through that site's address, so deploy the site (`apps/fleet-web/deploy/`) right after it: until the site answers, no one can sign in to the hub. After writing, the deploy reads `<worker>` back and fails, before the Worker is touched, unless every guarded host is among its destinations.
2. **The Worker** (`wrangler deploy --name <worker>`), with its variables on the command line (`--var`): `ORG_ID`, `ORG_NAME`, `ORG_ADMIN_EMAIL`, `ACCESS_ISSUER`, `ACCESS_AUD` (the `<worker>` application's AUD), `ACCESS_CERTS_URL`, `CF_API_URL`, `CF_ACCOUNT_ID`. `wrangler.jsonc` keeps them empty on purpose. A deploy made any other way (a plain `wrangler deploy`) resets them, and the hub then answers `503 not-configured` to everything until `deploy` runs again. `--assets <dir>` serves the web app's build from `<dir>` (default `apps/desk-web/dist`). Pass it on every deploy once the web app is live: a deploy without it uploads whatever `apps/desk-web/dist` holds, possibly nothing. Give it absolute: pnpm runs the command in `apps/desk-hub`, where a relative `<dir>` would resolve.
3. **The secrets**, each put only when the Worker lacks it:
   - `CF_API_TOKEN`, from `CF_DESK_HUB_SERVICE_TOKENS` (`--put-api-token` rotates it);
   - `VAPID_KEY`, generated once. Browsers' push subscriptions are bound to it, so it is never regenerated, and it exists nowhere but the Worker.

Every wrangler call of steps 2 and 3 names the configuration the run wrote
(below), which is deleted when the run ends.

Every answer the Worker makes, except a WebSocket upgrade, carries
`X-Desk-Build`. The value names the build:
- `hub@<commit>`, where the commit is the hub's, with `+dirty` when its tree differed;
- `web@<label>` when `--web <label>` named the web build (`--web smns-erb-web.0fa05392`, say).

So `curl -sI -X POST $HUB/machine/enroll` shows what is deployed, without
credentials.

Options:
- `--config <file>`: the deployment (default `config.json`).
- `--org-id`, `--org-name`: override the configuration's org. The proofs ran under a throwaway org, `dc3-m5-test`.
- `--web <label>`: what the web build is, for `X-Desk-Build`.
- `--access-only`: set up Access and stop.

The org id is written into every project's `.smns` (`hub.org`) and into each
machine's service-token name (`desk-<org>-<machine>`), and it names the
Registry that holds the org's signed state (`src/worker.ts`, one per org id).
So changing it later makes a new, empty org: its genesis again, every device
paired again and every machine enrolled again.

## The hosted store

The hub keeps a copy of what each Mac syncs, and the files its records name, in
a bucket of the deployment's own (the hosted store,
`docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md`). Its class ships in
every deploy; a configuration's `store` field says whether it is on:

| `store` | The bucket `<worker>-store` | The store |
| --- | --- | --- |
| absent | not bound | off |
| `"off"` | bound | off: no route answers, and what it holds is still lapsed and deleted on time |
| `"on"` | bound | on, for the hosts `DESK_STORE_SITES` gives |

A deployment that has had `"on"` keeps the field for good, `"off"` to turn the
store off: without the binding, nothing could delete the files the bucket still
holds.

The bucket is named for the Worker, which is what tells the two deployments
apart (a bucket is the account's). wrangler has no flag for a bucket, so
`deploy` writes the configuration it deploys for each run:
`wrangler.deploy.<worker>.<random>.json`, beside wrangler.jsonc so its relative
paths hold, ignored by git, and deleted when the run ends. It is wrangler.jsonc
with `r2_buckets` binding `<worker>-store` (or removed, with no `store`), and,
with `"on"`, `STORE_ON` and `STORE_SITES` among its variables. Each run's name
is its own, so a staging run and a production run from one checkout never
read each other's. wrangler.jsonc's own binding names a bucket no account
holds, so a deploy made any other way fails.

The hosted site's hosts are a deploy input, never written into the repository:
`DESK_STORE_SITES`, read as the tokens are, from the environment or a line on
stdin (`none` while no site exists: then only the MAWS app's own devices
press). With `"on"` and no hosts, `deploy` refuses before Access or the Worker
is touched, since a deploy that dropped them would sign every browser out.
`staging-deploy.sh` and `production-deploy.sh` hand the content of a file
`STORE_SITES` in their secrets directory over with the tokens when it exists.

What the owner does, once each (nothing here does any of it):

1. Turn R2 on for the account in the dashboard (it asks for a payment method,
   even at no charge), and make one bucket for each deployment, named
   `<worker>-store` for its configuration's `worker`, with no public access and
   no custom domain.
2. To turn the store on for a deployment: put the hosted site's hosts, or
   `none`, as one line in `STORE_SITES` in that deployment's secrets directory;
   add `"store": "on"` to its configuration; deploy. Staging first.
3. To turn it off: `"store": "off"`, and deploy. The field is never removed.

A deploy with no `store` runs this code with the store off and no bucket, and
applies the store's class's migration: from then a rollback to a build before
it is refused by the platform, and a fault is fixed forward.

## Fleet Web's sites, and `withdraw-site` (an Access change)

Fleet Web (`apps/fleet-web/`, its own deploy in `apps/fleet-web/deploy/README.md`) is
served on a host of its own, guarded by this deployment's Access application.
Which hosts Access guards is kept apart from which hosts' passkeys the hub
certifies (`STORE_SITES`): the owner may empty `DESK_STORE_SITES`, or turn the
store off, while the site still answers at its domain, and its destination must
outlive that. So a deploy adds the sites its input names and never drops one:
a deploy with `none`, with the store off, or with no store keeps every site
the application lists. Before it writes Access, a deploy refuses any host it
would guard that the other deployment's applications name (staging handed
production's `STORE_SITES`, or the reverse), with the same check Fleet Web's
deploy runs. Fleet Web's deploy writes nothing until it reads its host there,
so the hub's deploy naming the site comes first.

A destination leaves only after its domain has, through

    pnpm --filter desk-hub deployment withdraw-site <host> --deployment <staging|production>

with `CF_ACCESS_SETUP_TOKEN` as `deploy` takes it. The deployment is named,
never defaulted, and its committed configuration read by name; a production
withdrawal first asks at the terminal for the host typed back. It refuses while `<host>`
still resolves, before reading Access, and otherwise reconciles the two
applications without it (its destination and its bypass), keeps every other
site, and reads the result back. A host the application does not list is left
as it is. To take a site down: withdraw the Worker's custom domain first (the
owner's, in Cloudflare), then run this. In the other order the name would
answer with no Access in front.

Accepted limits (`docs/tech-debt-tracker.md`): two hub deploys at once can
write an older list back and drop a site the other added, which neither
deploy's read-back sees (the deploy that ran last judges the list it wrote;
the read-back catches a write that did not take), and a deploy from a
checkout older than this lists no site. Either way the site, which verifies Access's assertion itself, serves
only its manifest and icons until a deploy naming it runs again: availability,
never exposure.

## `access-sync` (an Access change)

Access fronts the whole host, so a person reaches the hub only if the people
policy `<worker> owner` lists their email. Once the org has a signed state
(O11's Registry), members are added, removed and have their emails changed by
signed successors, and `access-sync` makes the policy's list exactly the
head's member emails; before any state, the owner alone. It refuses a
configuration whose `host` is not its `worker`'s before it reads or writes
anything.

It reads the state as a machine, through `GET /machine/org/state` with an
enrolled machine's service token, never as a person: once a successor changes
the only member's email, the Registry refuses the old email at once and Access
refuses the new one until this runs, so no person could read the head. The hub
is then its only witness, so the tool reads the chain from its genesis (which
must be this deployment's org) and verifies every step with the protocol
package before it uses the head. It upserts the policy by name, reads it back
through the Access API and prints what Access now admits.

Being the only witness, the hub is trusted no further than two anchors the
operator holds:
- **`orgGenesis`** in the deployment's configuration: the org's genesis hash
  (`stateHash` of the genesis OrgState, the `prev` its version 2 carries), as
  the admin's device that signed it holds it. Add it once the org is set up.
  Without it only "no state yet" is taken; with it, a chain whose genesis is
  another is refused, however well it verifies.
- **A checkpoint** of the last head a run accepted, `{org, version, hash}`, in
  `~/.local/state/desk-hub/<worker>.json` (`DESK_HUB_STATE_DIR` moves the
  directory). Each run's chain must hold that version under that hash, so an
  older state served as the head, or "no state" once the org is set up, is
  refused. It moves to the new head before Access is touched, so a run whose
  Access write lands but whose answer or read-back is lost still refuses the
  older state next time; a run that cannot write it touches no Access. Delete
  it only on purpose, after checking the head another way.
- **A lock**, `<worker>.json.lock` beside the checkpoint, held for the whole
  run, so two runs (a retry beside a slow run, in another terminal) never
  overlap: the second is refused before it reads anything, naming the lock's
  pid, host and start time (and, when that pid is gone from this host, saying
  so). A run ended by Ctrl-C, a closed terminal or a SIGTERM removes its own
  lock as it exits (130, 129, 143). A lock is never taken over, even one whose
  run died: remove it by hand once you have checked that no run is going. A member the state
admits, or an email it changes, reaches the hub only after this runs; one it
removes is refused by the Registry at once, and by Access once this runs.

    printf '%s\n' "CF_ACCESS_SETUP_TOKEN=$(cat $S/CF_ACCESS_SETUP_TOKEN)" "DESK_MACHINE_CLIENT_ID=<id>" "DESK_MACHINE_CLIENT_SECRET=<secret>" \
      | pnpm --filter desk-hub deployment access-sync --config deploy/staging.json

(the machine's credentials from its endpoint's `enrollment.json`, read inside a
script and never printed). On production it changes production's Access, which
waits for the owner.

## After the first deploy (the owner)

Each step is the owner's, in order, at the Mac's terminal unless it says otherwise. The `admin` verbs are `deployment
admin`'s (below); against production each runs as `zsh apps/desk-hub/deploy/production-run.sh admin <args…>`, and
against staging as `zsh apps/desk-hub/deploy/staging-run.sh admin <args…>`, which name the deployment and the keys
themselves. Production went through steps 1 to 4 on 2026-10-28 (its rollout, below) and its machines through step 5 or
6 by 2026-10-30 (P5 O14's briefs); staging's org was rooted by O11 M3, and its admin device anchors it with `admin adopt`.
`<profile>` is `~/Library/Application Support/MAWS` on macOS and `${XDG_CONFIG_HOME:-~/.config}/MAWS` on Linux.

1. Open `$HUB` in a browser and sign in ("Sign in with Cloudflare"; the team allows account members, and the policy the owner's email).
2. Run `cloudflared access login $HUB` once, so the commands that need `DESK_ACCESS_TOKEN`, `admin` among them, can be given one.
3. **Root the org.** `admin init` writes the admin device's keys. Then, with a removable drive mounted, `admin genesis
   --recovery /Volumes/<drive>/<file>` (or `--recovery paper`) writes the recovery key there alone, reads it back,
   asks `root <org> at <hub>? [y/N]`, and prints `genesis posted: version 1, orgGenesis <hash>`. Eject the drive and
   keep it offline. Add `"orgGenesis": "<hash>"` to the deployment's configuration, and commit it.
4. **Pair the phone** as the org's `web-cards` device: the desk opened from `$HUB` and added to the Home Screen, its
   *Device* panel open; `admin pair --class web-cards`; the code pasted into the panel; the two fingerprints compared
   before `y`. The staging sitting below (its steps 2 and 3) gives each tap.
5. **Enroll each of the owner's machines** (RL §5.3). The machine runs `mawsd` with its endpoint present and unenrolled
   (`mawsd keys --json` says `"enrollment": "none"`; on a Mac the packaged MAWS installs `dev.maws.mawsd` at its first
   launch, and on Linux `devenv up maws` installs `mawsd.service`). Its `mawsd` is built from MAWS master at or after
   617fde4b5 (`mawsd status` names the build): a production hub that carries O18's M1 needs every enrolled machine's
   `mawsd` at that build or later (P5 Decision Log 227). Its sminos is at 1.39.0 or later, the widening cutover, which
   a second member joining the org waits on for every enrolled machine (P5 Decision Logs 235 and 243).
   - On the machine, `mawsd enroll --name <name> --wait 600`. It waits at a hidden prompt for the code.
   - In the owner's terminal, `admin enroll <name> --wait 600`. It writes the code to the terminal and the clipboard,
     never to stdout. Paste it at the machine's prompt by hand (the clipboard, or screen sharing into another Mac), so
     no file and no agent holds it.
   - The admin command prints `machine <name> ref <ref> key <key id>` and asks `compare with mawsd keys --json on
     <name>, then list it? [y/N]`. Answer `y` only when the three match `mawsd keys --json` on the machine; a mismatch
     means another process redeemed the code first. It prints `listed: version n`, and the machine's `mawsd enroll`
     ends `enrolled: <name> in <org>, listed in the org state`.
   - Check: `admin show` lists the machine `listed`. Within 30 s its sminos is cut over at the endpoint's first
     welcome: `sminos daemon status` says `uplink: RL10 (local-only), running (<pid>)`.

   To re-enroll a listed machine under a new key and the same ref, both commands take `--replace`.
6. **devcloud VMs enroll themselves** at boot under a delegation, made once per org (RL §5.3; O14 M1 and M3):

       zsh apps/desk-hub/deploy/production-run.sh admin --pipe delegation create --label devcloud --prefix dc- --code-to-stdout | gcloud secrets create <secret id> --data-file=-
       gcloud secrets versions access latest --secret=<secret id> | pnpm --silent --filter desk-hub deployment admin code inspect
       zsh apps/desk-hub/deploy/production-run.sh admin delegation publish

   The first signs the delegation into a pending proposal and stores its code in Secret Manager, posting nothing. Run
   the third only once the second decodes the stored code; `delegation create` below says what to undo when it does
   not. Then name the secret and the delegation's id in devcloud's `~/.claude/devcloud/driver.toml` (`[desk]
   provisioning_secret_v2`, `[desk] delegation_id`; a prefix other than `dc-` goes in `[desk] name_prefix` too). A VM
   made by `devcloud vm up … --project maws` redeems the code at its boot (`mawsd endpoint provision`), and `admin
   show` lists it `certified`. `devcloud vm down` retires its certificate (`show` then lists it `retired`) and frees
   its name. `admin show` prints the delegation's `expires` (`--ttl`, 90 days by default), and every certificate under
   it lapses then.
7. **`access-sync`** once the org state adds a member or changes one's email; before that, the people policy's owner
   email already matches the head. It reads the state as an enrolled machine, whose service token is its endpoint's
   (`<profile>/mawsd/endpoint/enrollment.json`, `credentials.clientId` and `credentials.clientSecret`): on production
   the owner writes it to `$DESK_PRODUCTION_DEVICE/machine.json` (`production-run.sh access-sync`, below).
8. **`admin refresh`** at least every 30 days: the endpoint refuses every remote action once the head is 30 days old.

The web app's Machines dialog (its enrollment codes and provisioning keys) is desk phase 1's. It builds every code
around the shared org key, which no browser can unlock since the hub purged its copies (O14 B4 step 4), so it answers
*The org key is locked* and makes none.

## `counts` (read-only; the owner's org)

The composite's Parent-Level Acceptance 10 compares, writer by writer, each
machine's log files with the hub's log. `counts` reads the hub's half through a
project socket as the person whose `DESK_ACCESS_TOKEN` it is given: it resumes
the log from offset 0 to `caught-up` and sends nothing else (no visibility, no
`human`, no RPC, no subscription), so it runs against the configuration's own org.
`machine-counts.py` reads a machine's half from its log files
(`$SMINOS_HOME/projects/<id>/log/`) and its enrolled and former names (from
sminos's `daemon/identity.json`, the RL10 identity a machine writes at its
cutover: `name`, and the keys of `former`; nothing else of it), standard library
only, so a machine with no MAWS checkout runs it over ssh. A machine that has
not cut over has no `identity.json` (no machine has held DX2's `hub.json` since
O14 B4 step 5, 2026-11-07, and sminos 1.40.0 reads it no more): its snapshot
names no machine and no former name, `--side <name>` gives it the name the
audit's refusals are matched under, and a writer kept only under a former name
reads `differs`, not `explained`.

    python3 apps/desk-hub/deploy/machine-counts.py --dir <checkout> > /tmp/sk.json
    ssh mini python3 - --dir <checkout on the mini> < apps/desk-hub/deploy/machine-counts.py > /tmp/mini.json
    printf 'DESK_ACCESS_TOKEN=%s\n' "$(cloudflared access token -app=$HUB)" \
      | pnpm --filter desk-hub deployment counts --project <id> --machine /tmp/sk.json --machine /tmp/mini.json [--audit]

Per writer it prints the count and last seq on each side and a verdict:
`agrees`; `explained`, for a position that machine refused (the audit's
`rejected`, or its own `spent` list in the project's `uplink.json`) or a writer
under one of the machine's own former names (`former` in its snapshot, the
names it wrote under before it enrolled), which stays local; or `differs`. The
comparison goes position by position: every position both sides hold must carry
the same event (kind and ts), so a refusal never hides a change elsewhere, and a
writer of another machine missing at the hub differs. A log line that is not an
event makes its machine differ too: `machine-counts.py` still writes the
snapshot, names the lines on stderr, and exits 1. `counts` exits 1 when anything
differs, and refuses a snapshot taken by an older `machine-counts.py`. The audit
is the hub's replay after `caught-up`, its latest 100 rows. `--audit` also prints
those rows (`decided` carries who settled each request); `--json` prints the
hub's half alone.

## The org-state commands (O11): `relay-measure`, `acceptance`

These act as the org's admin, through a test device's keys: `--device-keys <file>`, a JSON file
`{"keys": {"a1.channel": <JWK>, "a1.stepUp": <JWK>, "recovery": <JWK>}}` of private keys (keep it 0600; it is read and
never printed, nor quoted when it does not parse). The device's step-up key signs the successors they post, so it must
be a root key of the head. They act only on staging, by its exact names (`config.ts`: the Worker `desk-hub-staging`
at `https://desk-hub-staging.opencognita-platform.workers.dev`), or the suites' loopback hub; no pattern, since wrangler
names a version's preview alias `<alias>-<worker>.<subdomain>.workers.dev` and `desk-hub-staging-desk-hub.…` would be
one of production's. Production's host, its Worker and a preview alias of it are refused by name first, before a
credential is read or the hub asked anything, whatever the
configuration's org, its `orgGenesis` or `--test-org` say (`redeploy-check`, whose RL1 leg writes the state, likewise).
Within that, they write the state only where an operator's anchor allows:
- in the configuration's own org, only when it serves a chain whose genesis is the configuration's `orgGenesis`
  (staging's is pinned, and a configuration that pins none is refused; production's, pinned since its rollout, never
  gets this far, refused by name above), and never a genesis;
- in a throwaway org named with `--test-org` (proof.ts's rule), where they post the genesis when it has none.

Each machine they enroll is listed by a signed successor, owned by the device's member, and taken out again by another (its key retired, an honest departure, so what it signed keeps verifying), and
revoked, which deletes its service token. A service token Access has just minted is refused for up to about a minute,
so they wait it out.

They undo what they made however they end, an operator's Ctrl-C (SIGINT) or a timeout's kill (SIGTERM) included: the
signal stops the run, gives a request in flight 5 s to land, runs the cleanup (each step within 30 s) and exits 130 or
143. A second signal exits at once, printing the cleanup steps not yet done — what may be left on the deployment.

- `relay-measure` (U2): a machine `m8-rm-<tag>` whose endpoint echoes, and the reference client's Machine socket to it,
  both run here. Every frame is synthetic and RL2-sized: a 64-bit sequence number, random bytes for the ciphertext and a
  16-byte tag, which the hub cannot tell from a sealed frame. It prints a channel's opening, the round trip app → Machine
  DO → endpoint → back at 1 KiB and 64 KiB of plaintext (p50, p95, p99, one frame in flight, `--samples`, default 200), and
  the sustained throughput of 256 KiB frames (`--seconds`, default 10, `--window` in flight, default 4), every echo
  checked byte for byte; then the tailnet verdict (over 150 ms of p95 at 1 KiB, the direct tailnet carrier becomes
  O10's default).
- `acceptance`: O11's acceptance items 2 (delegation), 3, 4, 5 and 6 (`--items`, default all), one line per check:
  - 2: a successor off the head refused `not-head` and the genesis posted again `rollback`; a member
    `o11-m8-<tag>@staging.invalid` added with a device b1, and a second device b2 refused unendorsed
    (`endorsement-missing`) and endorsed but signed by the member's devices alone (`not-root-signed`), then admitted
    endorsed by b1 and admin-signed; a provisioning key re-issued as a delegation, a VM `m8-vm-<tag>-1` redeeming it and
    posting its certificate, which `GET /api/org/state` serves and which verifies against the head;
  - 3: `--frames` (default 1 000) frames of 1 B to 256 KiB through a channel to the machine `m8-ep-<tag>`, byte-identical
    and in order, then a message over 1 MiB closing the socket 1009;
  - 4: in a project the machine opens, its v2-only, dual-coded and v1 events stored; a broken signature and a key the
    state does not list for the writer refused `bad-signature`; a byte-identical resend taken as a duplicate, a
    re-signed one refused `conflict`; and the same for the device's own v2 `human`;
  - 5: a push subscription bound to the device at a sink this command runs, then a notify for a session listed for the
    device's member and one listed for another member: exactly one notice arrives, decrypted with the subscription's
    keys as `{project, machine, session, kind}`. The hub must reach the sink over https: `--push-url <https base>`
    forwarded to `127.0.0.1:<--push-port>` (a tunnel the operator runs); without them the item is skipped. Every other
    subscription the member holds on the deployment gets the same notice;
  - 6: the reference client's run (`org-protocol` `referenceCheck`) with the device's channel key, the project and the
    machine.

  Its cleanup posts the successors that take the member out (their device keys revoked), the machine and the delegation out (the delegation's key revoked: its id
  and prefix stay reserved for good, RL DL 26), retires the VM's certificate, revokes both machines and the provisioning
  key and deletes the push subscription; it then reads the head and the hub's lists back and prints `LEFT …` for
  anything of its own still current. What outlives a run, by design: the state's new versions, the machines' names in
  `machineNames`, their retired keys and the delegation's revoked one, the certificate and its retirement, the
  machine's listings, and the project with its events (a project outlives its machines).

    printf 'DESK_ACCESS_TOKEN=%s\n' "$(cloudflared access token -app=$HUB)" \
      | pnpm --filter desk-hub deployment acceptance --config deploy/staging.json --device-keys <file> [--push-url <https> --push-port <port>]

## `endpoint-acceptance`: MAWS's endpoint on a real machine (P5 O10 M11)

O10's acceptance items 2-5, 8 and 9 against a real `mawsd` (`endpoint-acceptance.ts`, its items in
`endpoint-items.ts`, its verdicts in `endpoint-verdicts.ts`). The machine is a scratch scene on the devcloud acceptance
VM (`vm/`): the user `o10acc`, a `mawsd` built from the branch on a scratch profile with the direct listener on 47831,
a sminos cut over to it and one terminal `claude` session under that sminos whose model is a stub (`vm/stub-model.mjs`),
and, for item 2's lane B half, a session in that `mawsd`'s own engine host started over `machine.sock` with no app
(`vm/lane-b.mjs`: `session.create`, then `session.start` on the gateway route, which `MAWS_RELAY_URL` points at the
same stub, the engine on a config dir of `mawsd`'s holding the sminos plugin from the scene's own directory
marketplace), its delivery judged against the engine host's own numbering read over `machine.sock`; all in a private
mount namespace that hides the VM's managed settings; every step on the VM is a 0600 script handed to
`devcloud vm ssh <vm> --root` on its stdin and unlinked at once (`endpoint-machine.ts`). The run enrolls the scratch
`mawsd` by a code the staging admin mints and lists it, adds a second member, drives each item over the relay and over
the tailnet (`TamperRelay` and the run's own relays in the path for item 3), and undoes all of it, the policy included.
One `PASS <item>`, `FAIL <item>` or `NOT SHOWN <item>: <why>` per item, the suites' and other children's clauses named
under it; then `LEFT …` for anything still there. `staging-run.sh endpoint` runs it (production compared before and
after), `staging-run.sh endpoint-vm setup <base> --vm <vm> | teardown --vm <vm>` sets the scene up or removes it. Production (item 7) is a
mode of its own, refused unless asked for by `--production --confirm-production <production's host>` with production's
config (`endpoint-production.ts`), and driven by `vm/production.sh` against the VM's own `mawsd` and sminos. Its
machine is pinned (`PRODUCTION_MACHINE`: the VM `dc-acceptance-7f80`, its name and its ref), checked before the owner
is asked for anything, and dialled directly on 47830 unless `--direct-url` names another address. It runs items 2–5
(its default; `--items` naming 8 or 9 is refused, their probes being staging's), and of them only the clauses its
allowlist names (`PRODUCTION_CLAUSES` in `endpoint-items.ts`): VM-local work, reads, and at most five
events marked `o10 m11 acceptance` posted in the machine's own project (`HubWrites`, which refuses a sixth or any other
project itself); never a hub deploy, an org-state change, or a spawn the daemon is asked to refuse (a broken refusal
would launch a seat), which it reports `NOT SHOWN`. Its lane A session runs as the owner's user, since that sminos
does, against the stub model under `env -i`, with a scratch `CLAUDE_CONFIG_DIR` holding the sminos plugin alone and
`/etc/claude-code` hidden by a private mount namespace; the run names the session (`--session-id`) and checks its
engine is that one before using it, and calls a process its own only inside that namespace (item 4's local spawn is
declined while any other claude of the owner's runs). `down` ends it and removes the scratch directory. The marked
events, the events the run's sessions wrote (counted by writer, from the offset the log stood at before lane A), the
machine's project and its history stay, printed as `KEPT …` lines.

## `reach-acceptance`: message reach live on staging (P5 O18 M6)

O18's acceptance 1–8 (`docs/doperpowers/plans/2026-11-05-p5-o18-message-reach.md`) against real machines of two
members (`reach-acceptance.ts`, its items in `reach-items.ts`). The scene, on one devcloud VM created without the MAWS
project (no checkout, no devenv step, no mawsd of its own in production) and in this process:

| Machine | Where | Owner | Session | sminos |
|---|---|---|---|---|
| A1 | the scene `a1` (user `o18a1`, direct 47841, stub 47901) | the staging admin | S, which spawns L1 while listed and C1 once private; for O8 M6b, a lane B session in its mawsd's engine host | the run's `--sminos` (a3d4a8f8, 1.40.3, by default; 9a694999, 1.40.1, or later) |
| A2 | `a2` (`o18a2`, 47842, 47902) | the admin | T | the same |
| B1 | `b1` (`o18b`, 47843, 47903) | B, a member added for the run (`o18-m6-<tag>@staging.invalid`, device `b1`) | U | the same |
| A3 | `a3` (`o18a3`, 47844, 47904), up for 6e alone | the admin | one | `--old-sminos` (386c4b07, 1.34.0) |
| PA | a FakeEndpoint here, its RL1 hello advertising nothing (an old endpoint, an old reader) | the admin | none | none |
| PB | a FakeEndpoint here, its hello advertising `audience` | B | none | none |

Every scene is `vm/scene.sh --scene <name>`: a user, home, mawsd profile, sminos home, ports, tmux socket, verb registry
and mount namespace of its own (the namespace hides the VM's managed settings: every verb that runs sminos or an engine
runs inside it), the pack and stub shared under `/opt/o18-m6`. With no `--scene` the script is O10's scene, unchanged.
The scenes' verbs beyond O10's: `as-session <session> say|access|share|spawn|list-org|find …` (the session's own shell,
its words structured since a step's words admit no space or `#`), `operator access|share …` (the operator at the
scene's terminal under a pty the script holds, answering sminos's confirmation; staging's org alone), `operator-say`,
`forge-say` (a `say` under the plain writer past the stream choice, acceptance 3c), the reads (`log-files`, `uplink`,
`streams`, `audiences`, `policy-cache`, `grep-home`, `events`, `row`, `owed`, `archive-ls`, `archive-evidence`) and `mawsd-freeze|thaw|stop|start`.
Each refuses words not of its shape before anything runs. The project is fresh; its `.smns` names a `remote` at the
bare repository `/srv/o18-archive.git` (the scenes' group `o18arch`, root its owner), the archive, which each item that
reads it designates (`PUT /api/projects/<p>/archive`) with `SMINOS_ARCHIVE_EVERY=60`.

The scenes' MAWS is the branch's cut, at or after O8 M6b, so each endpoint says `record` in its RL10 welcome and sminos
(1.39.0 and later) takes widening from MAWS alone: at a terminal and in an agent's shell alike it refuses "use MAWS"
and keeps narrowing. So the widenings the items need (listed again, a share) are made as a member's MAWS makes them:
`record.access` and `record.shares` acts signed by the staging admin's device (its step-up key) over A's channel to the
session's machine, through the hub's relay (`reach-acts.ts`); narrowing stays the session's own shell. The operator's
pty path is now only the cutover item's check, refused at the scene. `VmMachine.operator` refuses it, before any step,
for any hub but staging's (`staging.json`'s host and org, `STAGING_HOST` and `STAGING_ORG`) and for any machine outside
the run's own scenes; the scene refuses it again for a scene enrolled at another org.

O8 M6b's items (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, "The shared staging run", layer 1) run
beside O18's: `m6b-cutover` (after 8: A1's `audiences.json` keeps `record`; the operator's widening of S at A1's
terminal, its access and a share, refused "use MAWS" with no confirmation asked and S's `record.policy` unmoved; a
narrowing there still runs), `m6b-visibility` (b1's `endpoint.listings` from A1 lists S by its access alone, each level
set by A's act: private and unshared not listed, listed, Org can view and Org can talk listed with no audience; at
listed, b1's `sminos.steer` and `sminos.decide` on S refused `grade`) and `m6b-reader` (a lane B session on A1, from
`lane-b-up`, shared with B at Converse by A's act: B pins and reads it with `session.reader.update` and keeps a draft
with `session.drafts.set`, each read back as B's; A's reading (`session.get`) and draft, set first, read back unchanged
over A's channel). Item 4's Can message share is A's act too, so it shows B's agents messaging S and b1's read refused.

    pnpm --filter desk-hub deployment reach-acceptance --config deploy/staging.json --device-keys <keys.json> \
        --vm <vm> --direct-url ws://<the VM's tailnet address> [--items 2,8,3a,…] [--scan <file>]    # the token on stdin
    pnpm --filter desk-hub deployment reach-acceptance --vm-setup --vm <vm> [--sminos <commit>] [--old-sminos <commit>] [--doperpowers <checkout>]
    pnpm --filter desk-hub deployment reach-acceptance --vm-teardown --vm <vm>

The run preflights the scene (`PASS scene`: S, T and U in `/api/listings`, every sminos on RL10 with `access` and
`reach` in its `audiences.json`, PB's welcome carrying `audience`), then runs items 2, 8, m6b-cutover, 3a, 3b, 3c, 7,
1, 5, 4, 3e, 3d, 6b, 6c, 6d, 6e, m6b-visibility and m6b-reader in that order, each first setting the sessions'
visibility it needs, so `--items` rehearses one alone. It prints one `PASS`, `FAIL` or `NOT SHOWN` line per item, the
clauses the suites prove under theirs (3a's browser half) and `CITED 6a` (an old hub, which a pre-M1 deploy over M1's
storage would risk).
Then its undo, each step registered before what it undoes: the lane B session's share with B removed (A's act), S's
share removed and the seats retired, the archive
designation cleared, every scene down, A1, A2, B1, A3, PA and PB out of the state and revoked, B removed with `b1`'s
keys; `LEFT …` for anything of the run's still current, `KEPT …` for the project and its log, the registry rows, the
machines' names and retired keys, and the state's versions.

`--vm-setup` needs no MAWS checkout on the VM: the branch goes as a full bundle (`git bundle create … HEAD`), staged
under `/var/tmp/o18-m6-stage` in 24 MiB steps and checked by its sha256; each sminos as the run's copy by commit (`git
archive <commit> sminos` from the doperpowers checkout, the new one refused below 9a694999, 1.40.1), never the VM's
marketplace's. `vm/setup.sh`'s reach mode (`RUN=o18`) makes the four users and the archive's group, installs from
Ubuntu's archive any tool devcloud's base image lacks, builds the pack once as `o18a1` (pnpm at the version
`package.json` pins; mawsd's pinned Node, `packaging/mawsd/node.json`, unpacked for the build where the VM's Node is
below 22.12) into `/opt/o18-m6/packs`, and the bare repository. `vm/check.sh` reports what the reach mode needs (its
`reach …` lines). `--vm-teardown` (`vm/teardown.sh`'s reach mode) removes the users, homes and group, `/opt/o18-m6`,
the archive and the staged bundle, and says `LEFT` for anything that stayed or a scene port still listening.

## `real-member`: a real second member on staging (P5 O8 M6b)

The one sitting where a person other than the owner signs into MAWS (docs/doperpowers/plans/2026-10-28-p5-o8-org-
interface.md, "The shared staging run", layer 2): the owner's second email as member B, signed in from a second scratch
MAWS profile. Each step is signed by the staging admin's test device, as the reach run's own second member is, and runs
through `staging-run.sh real-member`, which hands it the token on stdin and searches its log afterwards for the token,
the email and the pairing code.

    zsh apps/desk-hub/deploy/staging-run.sh real-member add --email-file <file>
    zsh apps/desk-hub/deploy/staging-run.sh real-member pair --email-file <file> --code-file <new file> [--wait <s>]
    zsh apps/desk-hub/deploy/staging-run.sh real-member remove (--email-file <file> | --member <id>)

`add` puts the email in the state as a member with no device (then `staging-run.sh access-sync`, so Access admits it).
`pair` writes a pairing code naming that member to `--code-file`, a new 0600 file, and waits (30 minutes by default, an
hour at most) for the scratch profile's device: the owner pastes the code into that profile's sign-in, signed in
through Access as the second email; the entry whose MAC answers the code's secret is listed as B's first device,
unendorsed, as the app lists another member's first device, and its fingerprint printed to compare with the profile's.
Any other pending entry of B's is named and passed over. The code's file is removed however the step ends: a write
failing partway, the wait's end, a SIGINT, SIGHUP or SIGTERM (the sitting runs `pair` in the background and stops it
with SIGTERM; a file left behind would refuse a retry at its path). Only a SIGKILL leaves it, and a retry at that path
is then refused, visibly; `staging-run.sh` removes no code file itself, since it can't tell its run's from another's. `remove`
takes B out of the state and revokes every key of its devices (then `access-sync` again).

What it refuses: any hub but staging's host and org (`--production`, a config naming production, another org), before
the admin device is opened or the hub asked; an email file that is not a regular file of the owner's, mode 0600, in no
git checkout (a symlink included); a code file that exists already or would land in a checkout; the admin's own email,
or one already a member's, at `add`; a member that already has a device, at `pair`. No line it prints holds the email
("the owner's second email" stands in) or the code.

## `keep-a1` and `sweep-leftovers`: the real-member runs' drivers (P5 O8 M6b)

`keep-a1` keeps reach scene A1 up on the reach run's VM (set up by `staging-run.sh reach-vm setup`) for as long as a
real member B watches from their own MAWS: A1 enrolled and listed for the admin (member A), a lane A session S and a
lane B session L of A's on it, and A's acts on them made through A's relayed channel, as the reach items make them, one
command a line appended to `--control`:

    zsh apps/desk-hub/deploy/staging-run.sh keep-a1 --vm <vm> --direct-url ws://<its tailnet address> --member <B's id> --control <file>

- `access <private|listed|org-view|org-converse> <S|L>`, `share <list|view|converse|approve|none> <S|L>` (B's share),
  `policy <S|L>`: the record acts and the read, each line's outcome and policyRev printed.
- `adraft <text>`: A's draft on L saved, A's reading printed; `aread`: A's reading and draft again, said unchanged or
  moved since the draft (B reading and drafting on L must leave both alone).
- `terminal-share`: the operator path's share of S with B at view, which a terminal may not widen (MAWS's to make).
- `down`, a SIGINT or a SIGTERM: the undo, as the reach run's: S's and L's shares with B removed, the relay closed, A1
  out of the state and revoked, the scene down; then a `LEFT` line for anything the head or the hub still holds. A
  second signal exits at once, naming what is not yet undone.

It refuses any hub but staging's (a config naming production, before anything is read; `checkTestHub` and
`isTestTarget` after), a VM name that is not devcloud's `dc-…`, a member id that is not 32 lowercase hex characters or
one the head does not list (`real-member add` first), and a control file that does not exist.

`sweep-leftovers` is the reach run's undo for what a run could not undo itself (its CLI token revoked mid-run, its
process killed): each machine named is taken out of the state with its key retired and its hub credential revoked, as
the run's own cleanup does. It takes only names of the reach run's shape, `o18-<a1|a2|a3|b1|pa|pb>-<6 hex>`, and of
`hub-reads`'s probes, `hr-<p|q>-<6 hex>` (below), so no other machine can be named to it, and staging's hub alone.

    zsh apps/desk-hub/deploy/staging-run.sh sweep-leftovers o18-a1-5eb586 o18-pa-3c09d1

## `hub-reads`: the next hub build's two changes, shown on staging

Before production's hub is deployed from a build carrying the project registry's M2 (06278ee89, 9aff030f0, b947d5e8b)
and the key-bound machine removal (d222606fd, 118d98580), the desk track deploys that build to staging and runs
`hub-reads` there (`hub-reads.ts`), which shows the two behaviour changes production would get:

    zsh apps/desk-hub/deploy/staging-run.sh hub-reads

It needs the owner's staging Access token (`cloudflared access login` once) and the admin device's `keys.json`
(`DESK_STAGING_DEVICE`), and takes no arguments. The admin device enrolls and lists two probe machines in this process,
`hr-p-<tag>` and `hr-q-<tag>` (reach-acceptance.ts's `listProbe`: a FakeEndpoint on each, its RL1 socket open), and the
run prints one `PASS` or `FAIL` line per claim:

| Claim | Shown by |
|---|---|
| `welcome-projects` | each probe's RL1 welcome lists `projects` in its `capabilities` (the Relay adds it once the Registry answers its probe) |
| `snapshot-last` | each probe's socket gets, after its welcome, `projects-all` pages ending with one marked `last: true` (pages and records counted) |
| `record-live` | a projects record P's endpoint sends up its socket (signed by P's key, revision 1, no locations) reaches Q's socket as `projects` after Q's snapshot, so only live; a refusal P was sent is named |
| `keyed-wrong-refused` | `DELETE /api/machines/<P>?ref=<P's ref>&pub=<another key>` answers 200 `{revoked}` with P still in `/api/machines` (the hub's code is printed; a hub before the change removes P, one whose Registry lacks the method answers 503 `hub-updating`) |
| `keyed-removed` | the same with P's posted key answers 200 and P leaves `/api/machines` within 10 s |
| `plain-removed` | `DELETE /api/machines/<Q>`, no query, answers 200 and Q leaves `/api/machines` within 10 s |

It exits 0 only when all six pass and nothing is left. However it ends, a failure or a SIGINT, SIGTERM or SIGHUP
included (proof.ts's `interruptible`, its `hangup` option on), its cleanup closes both sockets, takes both probes out of the state with their keys
retired and revokes both at the hub (one already removed counts as revoked); then it reads the head and the hub's
machines back and prints `LEFT …` for anything of the run's still there, and `KEPT` for P's projects record (the hub
keeps every machine's record, which every reader refuses once its key is retired), the probes' names in `machineNames`
and the state's new versions. A successor whose POST had no definite answer (none within 30 s, the run interrupted
under it, or a 5xx) may still land: from then on the run signs nothing more (a second successor of that version would
fork the chain), and before and after the cleanup it reads the head; one the chain now holds is `settled` and the run
goes on as usual, and one it does not is `LEFT <name>: its listing POST had no answer; it may still land — run
sweep-leftovers <name> once it has, or check the head`, failing the run. A run killed outright (SIGKILL) leaves the probes listed and held: `staging-run.sh
sweep-leftovers hr-p-<tag> hr-q-<tag>` (the tag is on the run's first line) takes them out. It holds the admin
device's anchor lock (`keys.json.org.json.lock`, the `admin` verbs', below) for the whole run, so no admin verb signs
meanwhile and a second run is refused; it also refuses to start while that anchor holds a `pending` successor an
admin verb signed and has not seen settled (one signed here on the same head would fork it: the next signing admin verb
settles it, or `admin abandon-pending` drops it). A run killed outright leaves that lock, removed by hand once nothing
runs. The step's log is `$DESK_STAGING_DIR/hub-reads-<stamp>.log`, filtered as every step's is and searched after the
run for the token and the probes' service-token secrets, listed in a scan file of the invocation's own
(`hub-reads.scan.XXXXXX` beside it, removed as the step ends); a list or log the search cannot read fails the step. It takes a few minutes, most of it Access admitting each probe's
freshly minted service token (up to about a minute each).

## `admin`: the owner's hand on the org state (P5 O13 M2)

Until O8's Org page, the owner roots a deployment's org, pairs a device into it, revokes one and keeps the head
fresh from the Mac with this command and an admin device of its own. It acts on the deployment `--config` names
(production's `config.json` by default) as the signed-in owner, `DESK_ACCESS_TOKEN` on stdin; `checkTestHub` does not
apply, and no agent runs it against production. Against the suites' local hub, `--hub <loopback url> --user <email>`
signs in through the stand-in instead, and only there may `--yes` answer its confirmations.

    pnpm --filter desk-hub deployment admin <init | genesis | adopt | refresh | pair | devices | remove-device | root add>
        [--config deploy/<file>.json] [--keys <file>] [--recovery <path | paper>] [--media-check] [--class web-cards|native-mac] [--ttl <s>] [<device id>]

- `--keys <file>` (or `DESK_ADMIN_KEYS`): the admin device's keys, `{"device": "<id>", "keys": {"<id>.channel": <JWK>,
  "<id>.stepUp": <JWK>}}`, read and never printed. A file without `device` names `a1`, the staging test device's (so
  `adopt` takes O11's `keys.json` as it stands).
- `init` makes the keys file empty (0600, never over a file), runs `tmutil addexclusion` on it, and only then writes
  the new device's keys into it; when the exclusion fails it removes the empty file and writes no key. It refuses a path
  under `/tmp`, `/private/tmp` or `$TMPDIR` (a sweep), inside a git work tree (a commit), or under `~/.claude`,
  `~/Library/Mobile Documents` or `~/.config/claude-secrets` (a sync or a backup).
- `genesis --recovery <path | paper>` makes the org's recovery key and writes its private half only to the destination:
  a path on a removable volume mounted for the step, or `paper`, printed once at the terminal. A path is refused beside
  the keys, inside a sync or backup scope, or over an existing file; against a deployment also on the keys' volume, or
  on a volume Disk Utility does not report as removable or external (`df` names its device, `diskutil info -plist`
  describes it; a mounted disk image is refused too, its file being on some other disk). It reads the key back from the
  path (or takes it typed back), refuses unless it is `recoveryPub`'s pair, asks `root <org> at <hub>? [y/N]`, signs
  version 1 (the owner alone, an admin, with this device as the root) and posts it. It prints `orgGenesis <hash>` for
  the deployment's config, which the owner commits; `recoveryPub` stays in the anchor, and nothing of the private half
  on this machine. It refuses a hub that holds a state. The state is written to `<keys>.genesis.json` before its POST:
  a run that stops after the hub took it finishes on a rerun (the volume mounted again, the key checked back again),
  posting nothing new and anchoring only a head the served chain, verified from that genesis, reaches; a rerun never
  builds a second genesis. At the local hub, `--media-check` holds the destination to a deployment's volume rules too
  (another volume than the keys', on removable or external media), refusing it in the same words: the owner's check
  that their own drive passes before production's genesis meets it (the staging sitting's step 0, below). It only adds
  refusals, and is refused against a deployment, which always checks.
- `adopt` anchors an org rooted before this command (staging's, rooted by O11 M3): the chain verified from the genesis
  the config's `orgGenesis` pins (required), this device listed under the signed-in member and a root key of the head.
- `refresh` signs and posts a no-change successor. The endpoint refuses every remote action once the head is 30 days
  old (`src/endpoint/org-sync.ts`), and while this command is the only admin device nothing else signs one: run it
  before then. Every subcommand that reads the head prints `head version n, issued d days ago` first.
- `pair --class web-cards|native-mac [--ttl <s>]` prints a pairing code once (`smns-pair-v1.…`: the hub, the org, the
  member, the head's root key ids, `recoveryPub` and a fresh 128-bit `k`) to the terminal and the clipboard, never to
  stdout; then reads `GET /api/devices/pending` every 2 s for up to 10 minutes. An entry is this pairing's when its MAC
  verifies under `k` over the org, the member and the whole entry (`org-protocol`'s `verifyPairingMac`), whose device
  id is base64url's alphabet and whose passkey's `rpId` is a host name; others are named in the output and ignored.
  Everything the hub supplies is printed with its control characters escaped (`\u001b`), so an entry cannot draw a
  line or a prompt of its own. It shows the entry with its fingerprint (`pairingFingerprint`, `xxxxx-xxxxx`), which
  the device's panel shows too: compare the two before `y`, since the clipboard exposes `k` to every process under
  your uid. Two entries answering one code are refused and the code is spent. It then signs a successor listing the
  device, endorsed by this device, and prints `listed: version n`.
- `devices` lists the member's devices; `remove-device -- <id>` asks, then signs a successor dropping the device, its keys
  into `revoked` and its step-up key out of the root set if it was a root. Machines learn it at the hub's `state` notice, within its 10-minute poll at worst.
- `root add -- <id>` makes a device of the signed-in member a root beside this one (P5 O8 M3: the owner's MAWS, whose
  Settings › Org shows its id and fingerprint): a native-mac device with a step-up key, as this device is; a web-cards
  device, another member's, one the head doesn't list or one already a root is refused. It asks `make <device> of
  <email> (fingerprint <xxxxx-xxxxx>, step-up <kid>) a root of <org>? [y/N]` (the fingerprint `pair` showed for the
  device, to compare with the app's), then signs a successor adding the step-up key's kid to `root.keys`. Either root
  then signs any successor alone, and `remove-device` takes the added root out again.

Where it writes: the deployment's own org, under the anchor `<keys>.org.json` (`{hub, org, genesis, version, roots,
recoveryPub, pending?}`, 0600, each write synced and renamed into place), which `genesis` or `adopt` writes; every
other subcommand reads the chain from its genesis, verifies it against the anchor's pins, refuses another genesis or a
head older than the anchor's version, and moves the version forward: every read that verifies a newer head writes its
version to the anchor before anything is decided on it, a refusal included (this device revoked while a verb waited),
so a hub that later serves the older chain is refused. Never a throwaway org.

No two successors of one parent: every successor this device signs (`refresh`, `pair`, `remove-device`, one path,
`amend` in `admin.ts`) is written to the anchor's `pending` before its POST, and leaves it only once the hub took it.
Any answer but 201, or none, leaves it there, and the next subcommand settles it before anything else: the hub's chain
holding it adopts it (`pending version n is the hub's: adopted`); the hub's head still its parent sends the same bytes
again (`pending version n is not at the hub: sent again`); the hub holding another state at its version refuses
`fork: …: nothing was signed`, the anchor unchanged, which is the owner's to take to whoever runs the hub (or to the
other admin device that signed it). A verb reads the head again just before it signs: one that waited on a person
meanwhile (`pair`'s device, a confirmation) while other writers moved it says `the head moved from version N to M
while waiting: signing on M` and makes its change on that head, judged against it before signing; what it confirmed
(a device's entry and keys, a delegation, a machine, an enrolled name's binding) must be the same there, or it refuses
(`the device changed while waiting: run the verb again; nothing was signed`). A post the hub refuses `409 not-head` or
`rollback` (the head moved still) is checked against the chain read again, since the hub's answer is unsigned: the
chain holding these bytes adopts them; a head at or past its version drops it from `pending`, moves the anchor to that
head, and refuses `the hub's head moved to version M before version n landed: nothing landed, and nothing stays
pending; run the verb again`, so no later verb names it a fork. A confirmation answered with a line that is not `y`,
`yes`, `n`, `no` or empty (a bracketed paste, a key sequence left in the terminal) is refused as an `n` is: its bytes in
hex on the terminal alone (a mistaken paste may be a secret), and on stderr `read <n> bytes that are not an answer
(escape sequences present)` or the like. Each subcommand but `init` holds `<keys>.org.json.lock` from its first read to its last write;
a second one is refused, naming the holder's pid, host and start time (and saying when that pid is gone from this host).
A run ended by Ctrl-C, its terminal closed or a SIGTERM, in `pair`'s wait or at a prompt, removes its own lock as it
exits; a lock left by a run that died otherwise (a SIGKILL, a crash) is removed by hand once nothing runs (`run-lock.ts`,
never taken over). Against a deployment, `genesis`, `pair`, `remove-device` and `root add` open
`/dev/tty` before any request and confirm there: a shell with no controlling terminal stops at that open
(`Device not configured`) and sends nothing.

### The cutover's verbs (P5 O14 M2)

    pnpm --filter desk-hub deployment admin <show | enroll | delegation create|publish|drop | machine drop | provisioning revoke | keys retire|purge | abandon-pending | code inspect|strip-legacy> …

The same keys file, anchor, lock and confirmation rule as above: each verb verifies the served chain against the anchor
before anything else, settles a pending proposal first, and signs through the one `amend` (`delegation create`
through its no-POST half, `propose`). An `unsent` proposal (`delegation create`'s) is the exception: no verb settles
it but `delegation publish`; `show` and `devices` name it and go on, and every other verb refuses, signing and sending
nothing, naming `delegation publish` and `abandon-pending`. Against a deployment each verb that signs, posts or
deletes (`enroll`, `delegation create`, `delegation publish`, `delegation drop`, `machine drop`, `provisioning revoke`,
`keys retire`, `keys purge`, `abandon-pending`) opens `/dev/tty` before any request. The token is `DESK_ACCESS_TOKEN` from the environment when it is
set there (the runners' `--pipe`), else on stdin.

- `show` prints the age line, the members and their devices, the roots (each with the device that holds it), the machines as a table (`NAME STATE REF KEY ONLINE
  SEEN`: a head entry `listed`; a served certificate `certified`, `retired <notAfter>`, `revoked` or `refused <code>`,
  as `org-protocol`'s checks judge it against the verified head; a hub row neither covers `unlisted` when it posted a
  v2 key the head does not list, `row` when a certificate once held its name, `phase-1` otherwise; `ONLINE` and
  `SEEN` are the hub row's presence as `GET /api/machines` reports it, online while a project holds a fresh lease of
  the machine's RL1 connection, and `-` with no row or for a certificate that is not live), the delegations (and the dropped
  ones, whose prefixes stay reserved), and `legacyRetired` once a head carries it. It settles a sent pending proposal
  as every verb does, and never sends an unsent one: `pending version n lists delegation <id> (prefix <p>), unsent:
  admin delegation publish sends it once its stored code decodes under code inspect`.
- `enroll <name> [--replace] [--ttl <s>] [--wait <s>]` mints an enrollment token (`--ttl`, default 900 s; with
  `--replace`, `{machine: <name>}`, which re-enrolls an active hub row in place and ends its old credential at the
  machine's redemption), builds the `smns-enroll-v2.` code with a fresh `k` and writes it to the terminal and the
  clipboard, never stdout; then asks `GET /api/enrollments/<id>/key` every 5 s for up to `--wait` (default 1800 s).
  It refuses a key posted under another name or whose MAC is not under `k`, prints `machine <name> ref <ref> key <key
  id>`, and asks `compare with mawsd keys --json on <name>, then list it? [y/N]`: answer only once the three values match
  what `mawsd keys --json` prints on the intended machine, since a process that read the code could have redeemed it
  first under a valid MAC. It then signs the successor listing the machine, owned by you (with `--replace` on a listed
  name: the new key under the same ref, the old one retired), and prints `listed: version n`. A name the head binds to
  another ref is refused, as is a name under a delegation's prefix, a listed name or a hub row's without `--replace`.
  The anchor's lock is held for its reads and its signing, never across the wait: a `refresh` meanwhile signs, and
  `enroll` signs after it, on the head it reads again. An interrupted `enroll` leaves only a token that lapses.
- `delegation create --label <l> --prefix <p> --code-to-stdout [--ttl <s>] [--max-uses <n>] [--legacy-from-v1-code]`
  refuses a stdout that is a terminal and a prefix the head holds, nests or reserved (a dropped delegation's), asks
  `delegate <p> for <s> s? [y/N]`, mints the provisioning key (`POST /api/provisioning-keys`, `--ttl` default 90 days),
  makes the delegation's key pair, signs the successor holding it, and writes the `smns-provision-v2.` code (the hub,
  the org, the roots, `recoveryPub`, the key's token, the delegation's id, prefix and private JWK) to stdout and
  nothing else there; every other line goes to stderr. With `--legacy-from-v1-code` it reads a v1 provisioning code on
  stdin (for this hub and org) and copies its org key into the code's `legacy`: the migration window's (O14 B1 step
  2). Since B4 the org key is retired and the v1 code's secret deleted, so a delegation made now reads nothing on
  stdin and its code carries no `legacy`. What it signs is what you approved:
  the prefix, an expiry `--ttl` from the mint, the use limit; a mint answer that disagrees with them (another prefix,
  an expiry more than 60 s off, another limit, an id that is not 32 hex) is refused before anything is signed, naming
  the key to revoke. It posts no state: the successor is signed into the anchor's pending slot, marked `unsent`, the
  code written, and the command exits 0, closing the pipe, at which `gcloud secrets create --data-file=-` stores it
  (it reads to EOF before it stores anything). So the delegation cannot take effect before its code is stored: a run
  killed anywhere leaves nothing at the hub. Then check the stored code (`gcloud secrets versions access latest
  --secret=<id> | … admin code inspect`), and only once it decodes run `admin delegation publish`, which posts the
  proposal and puts the delegation in effect; until then every other verb but `show` and `devices` refuses, so a
  verb waiting meanwhile (an `enroll` waiting for its machine's key) cannot send it. A store that failed: `admin abandon-pending` (nothing was posted, so no fork can follow),
  `admin provisioning revoke <id>`, and delete the secret if it was created. A code that could not be written (the
  pipe closed) drops the proposal there and names the key to revoke. The stderr lines say these next steps. Its one
  destination is a pipe into Secret Manager:
  `zsh apps/desk-hub/deploy/production-run.sh admin --pipe delegation create … | gcloud secrets create <id> --data-file=-`.
- `delegation publish` posts the unsent proposal `delegation create` left pending, after asking `publish delegation
  <id>? [y/N]`, and prints `delegation <id> prefix <p> in effect from version n` and `published: version n`. With none
  pending it refuses; with a stale one (another successor took its version) it refuses, naming `abandon-pending`.
- `delegation drop <id>` asks, then signs the successor revoking the delegation's key by its id and prefix (both
  reserved for the life of the org) and moving every admin retirement of its certificates into `revoked`, then revokes
  its provisioning key at the hub.
- `machine drop <name> [--revoke]` says what holds the name and asks: a head entry gets a successor retiring its key
  (`--revoke`: revoking it) and its hub row deleted; a live certificate, an admin's retirement of its key under its ref
  (RL §5.2) and the row deleted, so a recreated VM may take the name; a hub row with nothing in the head, the
  `DELETE /api/machines/<name>` alone. Rerun after a failed DELETE, it finds the row alone and deletes it.
- `provisioning revoke <id>` revokes a provisioning key at the hub (the phase-1 key at B4) after showing its label,
  prefix and uses; a live delegation's key is refused (`delegation drop` revokes it with the delegation).
- `keys retire [--undo]` asks, then signs the successor retiring the DX1 org key (`legacyRetired` at its own version
  and issue time, O14 M5a: machines stop dual-coding), which `show` prints; `--undo` signs the successor dropping it,
  refused before anything is signed once the hub has purged the wrapped copies (`GET /api/org/keys` `410 retired`; the
  hub would refuse the successor `409 key-purged`). A head already retiring the key, or retiring none for `--undo`,
  signs nothing and says so.
- `keys purge` deletes every wrapped copy of the org key at the hub (`POST /api/org/keys/purge`), which cannot be
  undone: it refuses unless the head carries `legacyRetired` (as the hub does, `409 not-retired`), shows the number of
  copies and asks with that consequence. From then the retirement stands. Run again, it says the hub holds none.
  On production both are done: the key retired at org-state version 16 (2026-10-30) and its copies purged on
  2026-11-06 (O14 B4 steps 1 and 4), so there `keys retire` signs nothing, `--undo` is refused, and `keys purge` says
  the hub holds none.
- `abandon-pending` drops the anchor's pending proposal, after showing it and what the hub holds and asking with the
  consequence (a later verb may sign another successor of the same parent, which a hub that kept the abandoned bytes
  could show a machine as a fork): for a proposal the hub refused for good, once you know why. An `unsent` proposal
  (`delegation create`'s, never posted) carries no such risk, and it says so: `pending version n <hash> was never sent:
  nothing was posted`. A delegation the proposal held is named with its minted provisioning key to revoke. It settles
  nothing else, and refuses while the hub's chain holds the proposal, which the next run adopts.
- `code inspect` and `code strip-legacy` are local transforms, stdin to stdout, with no keys, anchor, credential or
  hub request: `inspect` prints a provisioning code's fields, every key and token elided; `strip-legacy` writes the
  same code without `legacy` (B4), to a pipe alone, refused on a terminal. Run `strip-legacy` as
  `zsh apps/desk-hub/deploy/production-run.sh admin --pipe code strip-legacy` (no credential read), never through
  `pnpm … deployment`: pnpm's recursive runner writes its own failure lines to stdout even under `--silent`, which in a
  pipe would join the stream. `inspect`, whose stdout is the terminal, runs as
  `pnpm --silent --filter desk-hub deployment admin code inspect`.

Nothing these verbs print on stdout or stderr holds a key, a token or a code, but the code on the two verbs whose stdout
is one (`delegation create`, `code strip-legacy`); a machine's code goes to the terminal and the clipboard alone. The
provisioning code's codec is `org-protocol`'s (`encodeProvisioningCodeV2` / `decodeProvisioningCodeV2`, O14 M1): a code
it refuses is reported as `stdin: provisioning code: <reason>`, and `strip-legacy` writes the package's canonical
encoding of what remains.

## `walk-console.js` (the walk's item 8, read into DevTools)

`deploy/walk-console.js` is not a `deployment` command: it is a snippet the owner
pastes into the desk's own DevTools console while signed in, for Part G of the
recomposition walk (`docs/doperpowers/plans/2026-10-16-desk-recomposition-walk.md`,
G1 and G3). Having set `DESK_WALK = { project, session, machine }`, it opens one
project socket, sends exactly two frames — a `human` event and a `steer` RPC,
each sealed with a wrong code the org key never signed — prints what comes back,
and closes. Both are meant to be refused: the hub holds no key, so it stores the
`human` and the daemons refuse it on import (`bad-code`, drawn as the desk's
audit banner), while the `steer` is forwarded and the machine refuses it
`bad-code`, relayed back as `rpc-state` failed. It sends nothing else and never
touches the org key, and it refuses to run against any project but the one in
`DESK_WALK` (it checks the socket's `welcome`). It is desk phase 1's, and neither
half runs as written any more. Since O14 M5b the hub forwards no RPC: the `steer`
is answered `refused retired` at the hub, and the walk's G3 local-hub suite left
with DX6. Since O14 B4 the head retires the org key: the hub still stores the
`human`, but each machine's endpoint checks no v1 code and takes it as an inert
record, which sminos shows `(unverified, legacy)` and never delivers as words, in
place of a `bad-code` refusal; and desk-web, holding no key, stays locked.

## The checks (DC3.G2, G4, G6)

Each runs against the deployment through Access and enrolls throwaway
machines. Each requires `--test-org <id>`: a throwaway org, never the
configuration's own (staging's `staging-ssfskim2` included), which the
deployment must be serving (`deploy --config <file> --org-id <id>` first). Before enrolling or writing anything, each checks that `/api/me` names
that org, and refuses otherwise. Their projects and events outlive the machines'
revocation, and their events are sealed with a throwaway org key.

Each revokes what it enrolled, which deletes the machines' service tokens, and
deletes what it minted, however it ends. It fails if any of that fails.

- `probe`: the admission probe's five cases, plus enrollment's name refusal. Needs `DESK_ACCESS_TOKEN` and `CF_DESK_HUB_SERVICE_TOKENS`, the latter for minting the one never-enrolled token, which it deletes. The machine's admission is its own request (`GET /machine/enrollment`), which confirms it and registers its machine project, the project the browser case opens; the archive designation it once told at a DX2 hello left with that stream (O14 M5b).

  `probe --rpc` runs one case alone, the one O14's B4 step 3 asks for: an `rpc` frame on a project socket opened with the owner's token is answered `refused retired`. The frame carries a nonce and nothing else, so it writes nothing on any build (one before M5b answers it a bad shape and keeps nothing, and the case fails there); it therefore runs in the deployment's own org, without `--test-org`, and needs `DESK_ACCESS_TOKEN` alone:

      printf 'DESK_ACCESS_TOKEN=%s\n' "$(cloudflared access token -app=$HUB)" \
        | pnpm --filter desk-hub deployment probe --rpc --config deploy/config.json

  `probe --retired` is the same step's owner-token half of the removed routes: `POST /api/org/keys` and `DELETE /api/org/keys/x` answer the Worker's own 404 (`{"error":"not-found"}`) under the deployed build, and `GET /api/org/keys` answers `410 retired` (after B4 step 4's purge) or the list (before it), each under that build too (K1 to K3). The build it expects is the one the credential-free `POST /machine/enroll` names, as step 3's `curl` reads it; `--build <name>` pins it instead. Each request carries no body, so a hub before M5b refuses the POST a bad shape and the DELETE `not-key-holder` and keeps nothing (and the case fails there); it runs in the deployment's own org on `DESK_ACCESS_TOKEN` alone:

      printf 'DESK_ACCESS_TOKEN=%s\n' "$(cloudflared access token -app=$HUB)" \
        | pnpm --filter desk-hub deployment probe --retired --config deploy/config.json

  The machine-token half (DX2's two routes) runs on a devcloud VM, whose endpoint holds a service token: `deploy/vm-dx2-retired.mjs`, fed to the VM's node on stdin (it imports nothing but node's own modules), reads the token by path from the endpoint's `enrollment.json` (`credentials.clientId`, `credentials.clientSecret`; `${XDG_CONFIG_HOME:-$HOME/.config}/MAWS/mawsd/endpoint/` on Linux) and never prints it. It asks `GET /machine/stream` and `POST /machine/frames` with no body, and passes only when both answer the Worker's `404 {"error":"not-found"}` under `BUILD`, the build step 3's `curl` named; anything else fails it, exit 1: a hub before M5b answering the VM's v2 credential `403 v2-credential` (M5a), another build's answer, or Access's redirect with no build header. `HUB` and `BUILD` reach it as arguments of their own, never spliced into the remote command:

      BUILD=$(curl -sI -X POST $HUB/machine/enroll | awk 'tolower($1) == "x-desk-build:" { sub(/^[^:]*:[ \t]*/, ""); sub(/[ \t\r]*$/, ""); print }')
      devcloud vm ssh <vm> -- env "HUB=$HUB" "BUILD=$BUILD" node --input-type=module - < apps/desk-hub/deploy/vm-dx2-retired.mjs

- `fake-check`: M4's fake machine, enrolled from a code, replays its recording, and a browser sees every row, request, decision, log event, and outcome, plus one RPC answered.
- `redeploy-check`: two fake machines and a browser write while the hub is redeployed mid-run, under the same throwaway org. The writing lasts 420 s by default (`--seconds`), because the cut came +314 to +329 s after the deploy. The redeploy is new code, since its build's name is new: Cloudflare restarts objects for new code only. Nothing may be lost or duplicated, and the check fails as "not exercised" when the redeploy cut no machine's stream. See M5's findings in DC3's plan: on 2026-10-15, Cloudflare kept the old version's connections open after a deploy.
  Beside them runs RL1's leg (O11): a v2 machine listed in the throwaway org's state holds RL1 through its endpoint, and an app holds a channel to it. A socket the redeploy drops must come back: the endpoint under a higher generation, the app through a new channel. It prints when each socket dropped (from the redeploy's start) and how long each took to come back. Cloudflare cuts the sockets when it chooses, and within the window it may not (O11 M8's phase B saw a cut in one run of three), so once the writing stops the leg cuts both sockets itself, from the client's end, twice in a row: each time the endpoint must be welcomed again under a higher generation and a new channel echo within 60 s (`rl1: forced cut <n>: …`). Those prove the reconnect, not the deploy's cut, which is what acceptance 3 asks for: only a run whose redeploy cut both RL1 sockets, both came back, and whose forced cuts came back is a PASS. A run that lost nothing and whose forced cuts came back but whose redeploy left an RL1 socket uncut (`rl1: neither socket was cut`) ends `INCONCLUSIVE: deploy cut: not exercised (…)` with status 3, neither PASS nor FAIL. The state is signed by an admin device: `--device-keys <file>` (below), or without it a device made for the run, which posts the throwaway org's genesis and so needs an org with no state yet.
- `measure`: machines streaming chunks into one project, with browsers subscribed. It runs three series: the phase-1 budget (one session at 150 chunks/s watched by 1 to 3 browsers, with another machine's presence and log events crossing it), fan-out, and a ramp. It reports throughput, latency, and the load average per step, as DC3's plan records them (G6).
- `frame-cost`: what a POST and each frame in it cost on the path from a machine to its project.

`fake-check`, `redeploy-check`'s two fake machines, `measure` and `frame-cost` drive DX2's stream (the fake machine,
`fake-machine/`), which a hub from O14 M5b on answers 404. M5b has been on master since 2026-10-30 (`1eeff6de3`) and
the cutover is done (O14, 2026-11-07), so against any hub built from master since then these four fail at a fake
machine's first connection (`the stream was refused: 404`). They remain in the tool until they are removed; only a
build before M5b runs them. `probe`, `probe --rpc` and `probe --retired` drive no DX2 route.


## Staging runs: `staging-deploy.sh`, `staging-run.sh`, `staging-sweep.py`

The live runs on staging (O11 M8's phase B; O13's and O14's acceptance re-run them) are three scripts beside the
commands, run from any clean MAWS checkout. They act on `desk-hub-staging` alone: each holds staging's Worker, host and
org (`desk-hub-staging`, `desk-hub-staging.opencognita-platform.workers.dev`, `staging-ssfskim2`) and production's
(`desk-hub`, `desk-hub.opencognita-platform.workers.dev`) as named constants, reads `deploy/staging.json` first, and
stops before anything else runs unless it names exactly staging's Worker, host and org; a configuration naming
production's Worker or host, or a preview alias of it (`<alias>-desk-hub.…`), is refused as production by name.

- `zsh deploy/staging-deploy.sh [--checkout <path>] [--org-id staging-<…>] [--org-name <name>]` builds desk-web with
  `VITE_DESK_WEB_BUILD=<branch>.<sha8>` exported (the label the phone's channel handshake carries, `h1.build`) and
  runs `deployment deploy --config deploy/staging.json --web <branch>.<sha8>` from the checkout (default: the one the
  script is in; it must have no uncommitted changes to tracked files). `--org-id` deploys staging as a throwaway org.
  It prints production's `X-Desk-Build` before and after, credential-free, and fails if any wrangler call named a
  Worker other than `desk-hub-staging`.
- `zsh deploy/staging-run.sh <step>`, one step at a time; any further arguments go to the step's command:
  - `prod <label>`: production's `X-Desk-Build`, credential-free, into `prod/prod-build-<label>.txt`; `prod after`
    compares it with `prod before`.
  - `deploy`, `build`: the checkout to staging; staging's and production's `X-Desk-Build`.
  - `acceptance [--no-push]`, `relay-measure`: those commands under `staging-ssfskim2` with the admin device's keys.
    `acceptance`'s push item gets its sink behind an account-less quick tunnel, stopped when the run ends; `--no-push`
    skips the item. The tunnel (`start_tunnel`, shared with `phone`) is `cloudflared tunnel --url` tried three times,
    then the quick-tunnel API asked directly with a 60 s wait (cloudflared's own request gives up after 15 s, and the
    API has taken 22-33 s to answer), with cloudflared run on the credentials it answered. That credentials file is
    written 0600 into the state directory and removed when the tunnel stops; its secret is never printed.
  - `endpoint [args…]`, `endpoint-vm setup <base> --vm <vm> | teardown --vm <vm>`: `endpoint-acceptance` under `staging-ssfskim2` with the
    admin device's keys, its hub-deploy item this script's own `deploy`, the secrets it handled searched for in its log
    after; the VM scene set up from a bundle cut at <base> (a commit the VM's MAWS checkout holds), or removed. The
    run names its VM and the listener it dials (`--vm <vm> --direct-url ws://<address>:<port>`), and setup and
    teardown the VM (`--vm <vm>`, which the step forwards and checks the shape of): the VM the defaults
    named was deleted on 2026-11-01, and devcloud is the one on PATH.
  - `reach [args…]`, `reach-vm setup [--vm <vm>] [--sminos <commit>] [--old-sminos <commit>] | teardown [--vm <vm>]`:
    `reach-acceptance` (below) under `staging-ssfskim2` with the admin device's keys, the secrets it handled searched
    for in its log after, production's build compared before and after; it deploys nothing, and refuses `--config`,
    `--device-keys`, `--scan`, `--production` and the VM's setup among its arguments. `reach-vm` reads no token.
  - `hub-reads`: `deployment hub-reads` (above) under `staging-ssfskim2` with the admin device's keys, the token on its
    stdin alone, the probes' secrets searched for in its log after; it deploys nothing and takes no arguments.
  - `access-sync`: the people policy read back at the org state's head, with the machine credentials access-sync uses.
  - `admin <args…>`: `deployment admin` against `staging-ssfskim2` with the admin device's `keys.json` (its anchor,
    `keys.json.org.json`, beside it once `admin adopt` ran). `adopt`, `devices` and `refresh` run unattended; `pair` and
    `remove-device` ask at `/dev/tty`, and `pair`'s code goes to the terminal and the clipboard, never the step's log.
    The step names the deployment and the keys itself: it refuses `--hub`, `--user`, `--yes`, `--config`, `--keys`
    and `init`. Its output is filtered line by line, so a fingerprint is on screen before the question about it.
    `admin --pipe <verb…>` is the secret-stream mode, as `production-run.sh`'s below.
  - `throwaway <n>`: staging deployed under the throwaway org `staging-probe-<n>`, then `fake-check` and
    `redeploy-check` there (its RL1 leg included), then the account swept and staging deployed back under
    `staging-ssfskim2`. The sweep and the restore run however the step ends, a failure or Ctrl-C included; the step
    fails unless both checks, the sweep and the restore passed and `/api/me` names `staging-ssfskim2` again (read
    within 30 s; a read that fails or times out is `restore check failed: …`). An `INCONCLUSIVE` redeploy-check
    (status 3) fails the step too. Both checks drive DX2 (The checks, above), so from a checkout with M5b in it (master
    since 2026-10-30) the step fails.
  - Acceptance 8's `desk-web <n>` check, Playwright against the paused desk-web over DX2 and the org key, left with
    DX2's routes (P5 O14 M5b); O13 M7's `phone <n>` below supersedes it.
  - `phone <n> [--rehearse] [--lane-b] [--device <id>]` (P5 O13 M7): `test/endpoint/staging-phone.live.test.ts`, the
    owner's phone against a real endpoint module. MAWS's endpoint runs in the suite's process over the suites' fake
    engine host and fake sminos, enrolled the v2 way on `staging-ssfskim2` as the scratch machine `o13-phone-<n>` and
    listed by the admin device. Its sessions are the owner's `la-1` (*o13 staging run <n>: yours to answer*) and `la-2`
    (the harness's own), the owner's lane B `app-1` and `app-2`, and `la-b`, owned by a second member `o13-b-<n>`
    (`@staging.invalid`, one `native-mac` device, no sign-in). The owner's second `web-cards` device `o13-c-<n>` (a
    software passkey) pairs through staging's pairing exchange by M3's code path and subscribes to push at the run's
    sink, behind the quick tunnel `acceptance` uses. The run raises a question and a permission on each of the owner's
    sessions, and one on `la-b`. `o13-c-<n>` drives acceptance 2's and 3's refusals on the harness's sessions (on each
    lane: an assertion replayed, another action's, and an answer on a session of the second member's, `la-b` or the
    unlisted lane B `app-b`), whose cards are withdrawn after. Then the run waits up to 10 minutes (`WAITING …`) for the phone to answer `la-1`'s two
    cards: the phone is the owner's one `web-cards` device the run did not make, or `--device <id>`. `--rehearse` has
    `o13-c-<n>` answer them in the phone's place, which proves the whole run on staging before the owner sits down.
    It prints a line per check, then `PASS`, `FAIL`, `NOT RUN` or `NOT SHOWN` per item: `registration`, `round-trip
    lane A`, `round-trip lane B`, `class-bound`, `push-owner-only`, `freeze-seam`.
    - Lane B: O10's notifier feed (#272, P5 Decision Log 90) gives a lane B session its count at the hub, so it has a
      Cards row and a push. The run looks for that count, and without it prints `NOT RUN round-trip lane B: waiting on
      O10's lane B notifier feed`. Run it with `--lane-b`, which makes that absence a failure. Lane B's refusals need no
      feed (the device subscribes to the harness's session by its id), so they run either way, under the same item.
      Its scope: the harness runs the endpoint in this process over the fake engine host, which is always attached, so
      a `PASS round-trip lane B` proves the endpoint's lane B path. It does not prove a real machine's counts under P5
      Decision Log 29 (lane B's events reach the endpoint only while an app is linked, until O3).
    - Cleanup: however the run ends, it takes the machine out of the state (its key retired, its service token revoked
      at the hub), removes `o13-b-<n>` and `o13-c-<n>` (their keys revoked) and deletes the sink's subscription. The
      step then runs a cleanup pass of its own (`DESK_STAGING_PHONE=cleanup`), which finds them by name again for a run
      killed outright, and says `LEFT …` for anything still current. A pairing entry `o13-c-<n>` posted but never
      listed (the run ended between the two) cannot be removed: it is `LEFT` with its expiry, ten minutes after it was
      posted. A rerun under the same `<n>` sweeps first, and stops while anything is left. An INT or TERM to the step
      stops the suite at once (it runs in a process group of its own, killed 10 s after TERM if it lingers) and then
      runs the cleanup pass. The phone itself is never touched.
    - Nothing recorded: the owner's token reaches the suite in its environment alone, and the output passes the filter.
      The suite lists each secret it handles in `phone-<n>.scan`: the enrollment code and its one-time token, the
      pairing code and its secret, and the machine's service token; the tunnel's secret is listed there too when the
      quick-tunnel API gave it. After the run the log and the run's tunnel logs are searched for the token and
      for every listed secret, and the step fails if any file holds one. The sink keeps what it receives (encrypted
      notices) in memory alone. The endpoint's scratch profile, `phone-<n>.profile`, holds the machine's keys and
      ledgers; it and the list are removed however the step ends. Production's `X-Desk-Build` is compared before and
      after (`production untouched: …`).
- `staging-sweep.py snapshot|sweep` is the throwaway step's account sweep: the service tokens and the `desk-hub*`
  Access apps and policies before the run, and after it the deletion of what appeared and is the throwaway org's
  (service tokens `desk-<org>-*`, and the apps and policies the deploy tool makes on staging, by exact name:
  `desk-hub-staging`, `desk-hub-staging public paths`, `desk-hub-staging owner`, `desk-hub-staging machines`). Anything
  else that appeared is left alone and fails the sweep, a name merely starting with `desk-hub-staging` too (a production
  preview alias's, `desk-hub-staging-desk-hub`, would); it refuses an org that is not `staging-probe-*` and never deletes
  production's objects.

P5 O15 M4's closing run (`docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md`, M4's table) adds checks to these
runs and two scripts beside them:
- Row 9b, `endpoint`'s item 9, "a permission answered under an altered digest is refused digest-mismatch, and nothing
  runs": on the scene's one lane B session (started by whichever of items 9 and 2 asks first), the stub model's
  `o15-digest <tag>` raises a Bash permission, an allow under the card's digest with its `input_sha256` altered must be
  refused `digest-mismatch` with the request still pending, and a denial under the card's own digest then settles it.
- Row 12b, `reach`'s `m6b-visibility`, "the member’s own session U, in full over b1’s channel": b1 sends U a marker
  (`sminos.send`); then b1's `full` subscription to U on B1 is answered `subbed` with its snapshot's rows, `sminos.rows`
  on it is answered ok with a rows array, and the marker comes through the snapshot or that page.
- Row 11c, `reach`'s item 2: the frame's owner label is matched as `, owned by <B's email>`, and "S’s stored line for U’s
  message carries `verified`, its owners naming B" reads A1's stored line through `vm/scene.sh events`, which keeps
  `verified` (the signer and owners sminos stored an arriving event with).
- Row 10, `node vm/o15-tools.mjs <directory> [--title <name>]` in a directory already trusted there (`--list-trusted`
  prints the trusted paths of the config file the engine reads, and names it; the run trusts nothing), run on a production machine as its user against the
  unit's `mawsd` over machine.sock with no app on the session: one lane B session on the real model, named "O15 row 10
  dry run" by default and ended however the run ends, makes and screenshots an html artifact and exports a document as
  a PDF, with `session.capabilities` read before the start and after the turn; it answers only the `maws` artifact
  tools' asks, says no `machine.spine` and no `exit now`, and prints times, the model's id, the turns' counts, the
  capability record and PASS / FAIL lines, nothing of the transcript.
- Row 15, `bash vm/o15-sockets.sh`, run on a machine as its user (a read that fails is `FAIL unread`, never PASS): every socket, directory and symlink under the profile
  with its type, mode and owner, and the listening TCP sockets of `mawsd` and its hosts by pid from the unit; it flags a
  socket not the user's, not 0600 or not in a 0700 directory, any symlink, and any listener but TCP 47830 on the
  tailnet's addresses, and reads, outside the profile, the X server's sockets and each Xvfb's `-auth` file (owner and
  mode, never its contents), printing paths relative to the profile and nothing else of the machine.

What they read, at run time, never printed or passed as an argument:
- `DESK_STAGING_SECRETS` (default `~/.config/claude-secrets/projects/-Users-new-Developer-GitHub-doperpowers`): the
  directory holding `CF_ACCESS_SETUP_TOKEN` and `CF_DESK_HUB_SERVICE_TOKENS`, each read with `cat` inside the pipe
  that hands it to the command. The default is kept once, as data: `deploy/staging-secrets-dir`, a path under `$HOME`.
  Fleet Web's `apps/fleet-web/deploy/staging-deploy.sh` reads the same variable, with the same default, for `CF_ACCESS_SETUP_TOKEN` and `STORE_SITES`: set it to give staging a directory of its own and
  both staging scripts follow;
- the owner's staging Access token, from `cloudflared access token -app=https://desk-hub-staging.opencognita-platform.workers.dev`
  (the owner's `cloudflared access login` once; a step without it stops with nothing changed). It reaches a command on
  its stdin and curl as a configuration through a pipe (`printf … | curl -q -K -`), never a here-string, which zsh
  spools to a temporary file; every curl call puts `-q` first, so the user's `~/.curlrc` (a `verbose` or `trace` there
  would print or keep the token) is never read;
- `DESK_STAGING_DEVICE` (default `$DESK_STAGING_DIR/device`): `keys.json`, the admin device's keys (the org-state
  commands above and `admin`), and `machine.json`, `{"DESK_MACHINE_CLIENT_ID": …, "DESK_MACHINE_CLIENT_SECRET": …}` for
  `access-sync`.

Where they write: `DESK_STAGING_DIR` (default `~/.local/state/desk-hub-staging`, created 0700): one log per step and
deploy, `prod/`, the throwaway step's snapshots and sweeps, and `access-sync/` (its checkpoint).
`DESK_HEAVY_WRAPPER`, when set, prefixes the web build (a slot limiter on a shared machine).

Production's Access read-back (its apps and policies, GETs only, compared before and after a run) is not among them:
it reads production's objects with the setup token, which no script here does.

### The owner's sitting: the phone on staging (P5 O13 M7)

The owner's phone joins staging once, at the owner's hand. The steps run in order from a MAWS checkout of the branch
under test. The staging admin's `keys.json` and its anchor, `keys.json.org.json`, are in `DESK_STAGING_DEVICE`, by
default `~/.local/state/desk-hub-staging/device`. `<n>` is a fresh run id
(`[a-z0-9-]{1,20}`), and `<drive>` is the owner's USB drive as Finder mounts it under `/Volumes`.

0. **The USB drive meets the removable-media check** (the owner, at the terminal; P5 Decision Log 74). This is a
   loopback genesis onto the drive, so a real drive meets the check before production's genesis does. Everything is
   scratch: a throwaway local org, its keys under `~/.local/share/desk-usb-check`.

       pnpm --filter desk-hub local --state ~/.local/share/desk-usb-check/hub      # a second terminal; Ctrl-C at the end
       pnpm --filter desk-hub deployment admin init --keys ~/.local/share/desk-usb-check/keys.json --hub http://127.0.0.1:8747 --user owner@example.com
       pnpm --filter desk-hub deployment admin genesis --keys ~/.local/share/desk-usb-check/keys.json --hub http://127.0.0.1:8747 --user owner@example.com --media-check --recovery /Volumes/<drive>/desk-usb-check-recovery.json

   The owner sees `keys written: …` and `excluded from Time Machine: …`. Then `head: none`, then `recovery key written to
   /Volumes/<drive>/desk-usb-check-recovery.json and read back: matches recoveryPub`, then `root local at
   http://127.0.0.1:8747? [y/N]`. They answer `y` and see `genesis posted: version 1, orgGenesis <hash>`. A refusal
   naming the drive (`is not on removable or external media`, `could not tell whether … is on removable media`, `on the
   same volume as the admin keys`) is an M2 defect: stop, and report it with the output of `diskutil info
   /Volumes/<drive>`. Once the check has passed, the test files are removed (not run until the owner chooses):

       rm /Volumes/<drive>/desk-usb-check-recovery.json     # the throwaway org's recovery key, on the drive
       rm -r ~/.local/share/desk-usb-check                   # its admin keys, their anchor and lock, the local hub's state

1. **Staging at the branch's build** (the agent): `zsh apps/desk-hub/deploy/staging-run.sh deploy`, then `… build`,
   which shows `staging: X-Desk-Build: hub@<sha8> web@<branch>.<sha8>`. The owner sees nothing yet.
2. **The phone** (the owner, on the phone):
   - open `https://desk-hub-staging.opencognita-platform.workers.dev` in Safari and sign in through Access (the email
     code);
   - Share → *Add to Home Screen*, and open the desk from that icon (iOS pushes only to an installed web app);
   - in the menu, *Notifications*: turn them on, and allow them when iOS asks;
   - in the menu, *Device*: the panel shows a *Pairing code* field.
3. **The pairing** (the owner, at the terminal): `zsh apps/desk-hub/deploy/staging-run.sh admin pair --class web-cards`.
   - The terminal prints the code once, and the code goes to the clipboard (never to the log).
   - On the phone: paste it into the field (Universal Clipboard; Handoff on, one Apple ID), tap *Pair this device*, and
     let Face ID save the passkey for the staging host. The panel reads *waiting for approval on your Mac —
     fingerprint xxxxx-xxxxx* within 2 s.
   - The terminal shows `pending: <id> web-cards webcrypto rpId desk-hub-staging.opencognita-platform.workers.dev
     fingerprint xxxxx-xxxxx — compare the fingerprint with the device's, then approve? [y/N]`.
   - The owner compares the two fingerprints, answers `y`, and sees `listed: version <v>`. Within 10 s the panel reads
     *Listed, version <v>*.
4. **The run** (the agent: `zsh apps/desk-hub/deploy/staging-run.sh phone <n> --lane-b`; the owner, on the phone).
   - Within about two minutes (the enrollment, then Access admitting the machine's new service token), the phone shows
     two notifications reading *A session is waiting for your answer*: one for `la-1` and one for the harness's `la-2`.
     With O10's lane B feed, there are four: `app-1` and the harness's `app-2` as well.
   - The owner opens *Cards* (or either notification) and the machine `o13-phone-<n>`'s session *o13 staging run <n>:
     yours to answer*. They answer *o13 staging run <n>: which way?* either way and Allow or Deny `echo o13-phone-<n>
     permission`, each with Face ID. Then the same on *o13 staging run <n>: yours to answer, lane B*. Each card settles
     within a few seconds.
   - The owner leaves the harness's sessions alone: their cards are withdrawn within about half a minute.
   - The owner takes a screenshot of the notifications, and says what they saw: how many notifications, their text,
     and none for the second member's session. Nothing of the run records the phone.
   - The run ends with its `PASS` lines, its cleanup and `production untouched`. The agent runs it with `--lane-b`
     now that O10's feed has landed.
5. **Cleanup**: the run's own is automatic (step 4's last lines). The phone stays listed on staging. To take it off:
   the owner runs `staging-run.sh admin devices` for its id, then `staging-run.sh admin remove-device -- <id>`, which asks
   `revoke <id>? [y/N]` at the terminal and prints `revoked: version <v>`. Then *Forget* in the phone's Device panel,
   and the home-screen icon removed.

Before the owner sits down, the agent runs `zsh apps/desk-hub/deploy/staging-run.sh phone <n> --rehearse --lane-b`: the same run
with `o13-c-<n>` answering in the phone's place, and the `registration` item checking `o13-c-<n>`'s own pairing.

## Production runs: `production-deploy.sh`, `production-run.sh`

Production's deploy and the steps around it (P5 Decision Log 40) are two scripts beside the staging ones, with their
mechanism aimed the other way. **Who runs what** (the owner's ruling of 2026-12-19, which lifted Decision Log 40's
owner-only rule for the deploy): an agent may run `production-deploy.sh` and `production-run.sh`'s `checkout`,
`build` and `wait`, as the owner may; `access-sync` and `admin` stay the owner's, since they change production's
Access and org state under the owner's Access token and the terminal's confirmations. A deploy restarts the hub and
every endpoint reconnects, so it goes outside a swap window of the Macs' apps (the master-landing-architect keeps
them), where it would cross the swap's reconnect checks. Each holds production's Worker, host and org (`desk-hub`,
`desk-hub.opencognita-platform.workers.dev`, `ssfskim`, as `config.ts` names them) and staging's as named constants,
reads `deploy/config.json` of its checkout first, and stops before anything else runs unless it names exactly
production's Worker, host and org; a configuration naming staging's Worker or host, a preview alias (`<alias>-desk-hub.…`)
or another org is refused as not production. Every token is read inside the script, by path, inside the pipe that
hands it to a command, and never printed or passed as an argument; output goes through the staging scripts' filter
(any line holding `token`, `secret`, `bearer` or `eyJ` is dropped, `wrangler target …` lines kept).

- `zsh deploy/production-deploy.sh --checkout <path> --confirm <sha8> [--allow-head] [--dry-run]` deploys the checkout
  (default: the one the script is in): the top of a git worktree with no uncommitted changes to tracked files, whose
  HEAD is `--confirm` (as `git rev-parse --short=8 HEAD` prints it, so a command copied from a note cannot deploy
  another commit) and, after a `git fetch origin master`, `origin/master`'s head. `--allow-head` deploys a HEAD that is
  not master's (a hotfix), still named by `--confirm`. It builds desk-web with `VITE_DESK_WEB_BUILD=<label>` exported
  (the build the phone's channel handshake names), then runs `deployment deploy --config deploy/config.json --assets
  <checkout>/apps/desk-web/dist --web <label>` with the two API tokens on its stdin; `<label>` is `master.<sha8>`, or
  `head.<sha8>` for a commit that is not master's. The checkout is held under a lock for the whole run
  (`desk-production.lock` in its git directory, which `production-run.sh checkout` takes too, so neither runs while the
  other holds it; a lock left by a run that died is removed by hand), and after the web build, which may wait under
  `DESK_HEAVY_WRAPPER`, the checkout must still be the confirmed commit with no uncommitted changes to tracked files
  before the tokens are handed over. It prints production's `X-Desk-Build` before (credential-free), fails if no wrangler
  call or any but `desk-hub`'s ran, then reads production's `X-Desk-Build` until it carries `hub@<sha8>` (not `+dirty`),
  every 10 s within 2 minutes of elapsed time (each read's own timeout and each pause cut to what is left), and fails if
  it never does. `--dry-run` makes every check, then prints
  what it would run (no token in it) and runs none of it.
- `zsh deploy/production-run.sh <step>`, one step at a time:
  - `checkout [<path>]`: a detached worktree of `origin/master` at `<path>` (default `~/.local/share/maws-desk-deploy`;
    a path under `/tmp`, `/private/tmp` or `$TMPDIR` is refused, since a sweep empties them): added from the worktree the
    script is in (`git worktree add -f --detach`), or fetched and checked out again where it exists, under the
    deploy's lock on that checkout. Git never runs in
    a worktree with uncommitted changes, so a dirty checkout, or a dirty worktree to add from, is refused. Then
    `pnpm install --frozen-lockfile --filter 'desk-hub...' --filter 'desk-web...'` there, and the deploy command for
    that commit is printed.
  - `build`: production's `X-Desk-Build`, credential-free; it fails, saying what it read, when there is none naming a
    hub build. `wait <sha8>`: the deploy's 2-minute wait, alone.
  - `access-sync` (changes production's Access): `deployment access-sync` against production, reading the head as a
    production machine enrolled v2 (O14), whose credentials the owner writes to `$DESK_PRODUCTION_DEVICE/machine.json`
    (`{"DESK_MACHINE_CLIENT_ID": …, "DESK_MACHINE_CLIENT_SECRET": …}`); without the file it stops and says so. Its
    checkpoint is `$DESK_PRODUCTION_DIR/access-sync/desk-hub.json`. It takes no option.
  - `admin <args…>`: `deployment admin <args…>` (O13 M2) against production, with `--keys
    $DESK_PRODUCTION_DEVICE/keys.json` and the owner's production Access token (`cloudflared access token
    -app=https://desk-hub.opencognita-platform.workers.dev`, after `cloudflared access login` once) on its stdin; `init`
    needs no token. The deployment and the keys are the script's: `--config`, `--keys`, `--hub`, `--user` and `--yes` are
    refused. Every verb that signs, posts or deletes asks on the terminal (`/dev/tty`) first, and a pairing or
    enrollment code is written to the terminal alone, never to the step's log; `genesis` keeps no log at all
    (`--recovery paper` prints the recovery key once). `delegation create` and the `code` verbs are refused here: their
    stdout is a code, which this step would filter and log.
  - `admin --pipe <verb…>` (O14 M2), for `delegation create` and `code strip-legacy` alone, the two verbs whose stdout
    is a secret code: the owner's token goes to the command's environment (`DESK_ACCESS_TOKEN`) instead of its stdin,
    which, with its stdout, passes through untouched and unlogged; its stderr alone is filtered and logged
    (`admin-<verb>-pipe-<time>.log`), and every line of the step's own goes to stderr. The command runs as the package's
    `deployment` script runs it (`node … deploy/bin.ts` in the app's directory), not through pnpm, whose failure lines
    go to stdout. The step refuses the mode when its stdout is a terminal. `code strip-legacy` reads no token and no
    keys.

  The steps that change production (`access-sync`; `admin genesis`, `pair`, `remove-device`, `root add`, `refresh`, `enroll`,
  `delegation`, `machine drop`, `provisioning revoke`, `keys`) say so in their first line, before they read any credential, and
  stop at the first one they lack.

What they read, at run time:
- `DESK_PRODUCTION_SECRETS` (default `~/.config/claude-secrets/projects/-Users-new-Developer-GitHub-doperpowers`): the
  directory holding `CF_ACCESS_SETUP_TOKEN` (the deploy, `access-sync`) and `CF_DESK_HUB_SERVICE_TOKENS` (the deploy);
- `DESK_PRODUCTION_DEVICE` (default `$DESK_PRODUCTION_DIR/device`, created 0700): `keys.json`, the admin device's keys
  (`admin init` writes it; the command keeps its own files beside it), and `machine.json` for `access-sync`;
- `DESK_HEAVY_WRAPPER`, when set, prefixes the web build and the checkout's install (`with-slot.sh`, the Mac's slot
  limiter, stays the owner's);
- `TMPDIR`, only to refuse a checkout under it.

Where they write: `DESK_PRODUCTION_DIR` (default `~/.local/state/desk-hub-production`, created 0700): one log per
deploy (`production-deploy-<time>.log`), per `access-sync` and per `admin` run but `genesis`, and `access-sync/`.
Nothing of production's Access objects is read.

A deploy, in order: `zsh apps/desk-hub/deploy/production-run.sh checkout`, then from the checkout it names
`zsh <checkout>/apps/desk-hub/deploy/production-deploy.sh --checkout <checkout> --confirm <sha8> --dry-run`, read, and
the same without `--dry-run`.

### The rollout: hub v2, the org's root and the phone on production (P5 O13 M7)

Done on 2026-10-28 (O14 B0's check: production on `hub@1bf619c8`, `orgGenesis` pinned in `config.json` by #305, the
phone paired), and kept as the record of how production was rooted; a deployment rooted now follows "After the first
deploy" above. Each step is the owner's, in order, at the Mac's terminal unless it says otherwise; nothing here is an
agent's. It follows the staging sitting above, whose step 0 has shown that the owner's USB drive passes the
removable-media check.

1. **Hub v2's first production deploy**, with the web build that carries the phone's cards (O13 M3-M6):
   `zsh apps/desk-hub/deploy/production-run.sh checkout`, then, from the checkout it names,
   `zsh <checkout>/apps/desk-hub/deploy/production-deploy.sh --checkout <checkout> --confirm <sha8> --dry-run`. Read
   it, then run the same command without `--dry-run`. The deploy ends when production's `X-Desk-Build` carries
   `hub@<sha8>` (`production-run.sh build` shows it again).
2. **The org's root.**
   - `zsh apps/desk-hub/deploy/production-run.sh admin init` writes the admin device's keys to
     `$DESK_PRODUCTION_DEVICE/keys.json` (0600, excluded from Time Machine).
   - With the USB volume mounted, run `zsh apps/desk-hub/deploy/production-run.sh admin genesis --recovery
     /Volumes/<drive>/<file>`. It writes the recovery key to the drive alone and reads it back against `recoveryPub`.
     It then asks `root ssfskim at https://desk-hub.opencognita-platform.workers.dev? [y/N]`, and after `y` prints
     `genesis posted: version 1, orgGenesis <hash>`.
   - Eject the drive and keep it offline: only `recoveryPub` stays on the Mac.
   - Add `"orgGenesis": "<hash>"` to `apps/desk-hub/deploy/config.json`, and commit it.
   - The genesis lists the owner alone, so Access's policy already matches the head, and no `access-sync` is due until
     the head adds a member or changes one's email ("After the first deploy", step 7).
3. **The phone on production.**
   - On the phone: open production's desk-web, the installed home-screen app already signed in, and open the menu's
     *Device* panel.
   - On the Mac: `zsh apps/desk-hub/deploy/production-run.sh admin pair --class web-cards`. Paste the code into the
     panel and let Face ID save the passkey for `desk-hub.opencognita-platform.workers.dev`.
   - Compare the two fingerprints, answer `y`, and the panel reads *Listed, version <v>*. Its push subscription is
     bound to the device from then on.
4. **The machines** moved in O14's briefs: the devcloud acceptance VM, the mini, the MacBook and the last phase-1 VM,
   each enrolled in the org state and cut over by 2026-10-30; then B4 retired the shared org key everywhere, by
   2026-11-07. A machine joins production now as "After the first deploy" steps 5 and 6 say.
5. **The weekly successor.** Run `zsh apps/desk-hub/deploy/production-run.sh admin refresh` before every 30th day,
   until O8's app signs the weekly successor. The endpoint refuses every remote action on a head 30 days old, and the
   Device panel warns from day 21. Every `admin` run prints `head version n, issued d days ago` first.
