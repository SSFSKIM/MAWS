# Add machine… over SSH (2026-12-01)

> **Root:** `docs/charter.md`, the root spec. **Child:** board ticket 934, a ticket of the UX wave's lane (§3, "The UX wave"), building on P5's children O2 (`mawsd`), O7 (the machine menu) and O8 (the Org page's enrollment, M4b). **Parent pin:** the charter's blob `254d00aa419ca4504aa17c4582d583837fca6990` at master `5fc131cb7`; every statement about the code below was checked against that commit.
>
> **Contracts:** X2 gains one namespace, `ssh.*`, and `machines.list` gains one optional field (Interfaces). X7 binds the new surfaces (tokens only). No other contract of X1 to X8 changes. D-1 is untouched: nothing here drives the engine. D-11 stands: the app stays macOS arm64, and `mawsd` runs on Linux. D-14 and D-20 are followed where Claude Desktop has the surface (the SSH prompts, the host-key dialog, the failure pattern); the host list goes past the benchmark by the owner's ruling. One ruling recorded in a phase's documents is amended, P5 O2's Decision 19; the entry is drafted under "The charter's Decision Log entry".
>
> **State:** the owner answered the ticket's questions on 2026-12-01 and ux-wave decided the rest from the facts (the ticket's comment of 2026-12-01). The ticket asks for the owner's look at the design before anything is built; that look is the first open line of Progress.

## Purpose

Today a person adds a machine to their org in two places. On their Mac they make a code in MAWS. On the other machine they must already have `mawsd` installed and running, open a terminal there, run `mawsd enroll`, paste the code, then read three values back and compare them by eye before they approve with Touch ID. On a Linux server, installing `mawsd` first means cloning this repository there and building it with a compiler.

After this work, the person does it from one place. In a new chat's machine menu they choose Add machine…, pick a host from their own SSH configuration (or type one), and watch one sheet go through Connecting, Checking the machine, Installing mawsd, Enrolling, Approve and Done. MAWS connects with the system `ssh`, installs `mawsd` on a Linux host from a pack built for this exact build of the app, passes the enrollment code over the SSH session, compares the machine's keys itself, and asks for Touch ID. The machine then appears in the machine menu. A machine whose `mawsd` is older than the app shows Update mawsd, which runs the same install again.

How to see it working: on a Mac signed in as an admin whose Mac can sign, open a new chat, open the machine chip, Remote machine ›, Add machine…. The picker lists the aliases of `~/.ssh/config`. Pick a Linux host that has never run MAWS. Within a few minutes, with one Touch ID, the sheet reads "Added build-box." and build-box is offered in the machine menu.

## Progress

- [x] (2026-12-01) The research brief: MAWS's enrollment and install as built, devcloud's `vm adopt`, Claude Desktop's SSH feature, VS Code and Zed, and ten questions.
- [x] (2026-12-01) The owner's answers (hosts, the picker, a Mac target, updates) and ux-wave's decisions from the facts (the ticket's comment).
- [x] (2026-12-01) This document written; the brief's load-bearing claims read against the code at the pin and the system `ssh` probed on a Mac (Decision Log 2 to 10).
- [x] (2026-12-01) The author's own review of this document: the acceptance list, the run's table and each milestone's gates completed; the undo of an unsigned enrollment (A31) added after reading the hub's registry (Decision Log 9).
- [ ] The owner's look at this design, which the ticket asks for before building. The three calls put to them are under "Open with the owner".
- [ ] The independent spec review and the buildability review of the execution section (Decision Log 1).
- [ ] M1: the Linux packs, built by CI and published.
- [ ] M2: the SSH connection.
- [ ] M3: checking a machine and installing `mawsd` on it.
- [ ] M4: the run, the enrollment and the `ssh.*` commands.
- [ ] M5: the window.
- [ ] M6: acceptance.
- [ ] The branch review (Decision Log 1), then the retrospective.

## Terms

- **`mawsd`**: the per-machine daemon (`src/mawsd/`). It keeps a machine's sessions running without the app and holds the machine's one connection to the hub. It is not a separate program: it is `out/main/mawsd.js` of MAWS's own build, run by a Node runtime.
- **Pack**: a directory `pnpm mawsd:pack` assembles (`scripts/mawsd-pack.mjs`) with `mawsd`'s code, its three runtime dependencies, the session host binary and, on Linux, a pinned Node. `mawsd install`, run from a pack, copies it to `~/.local/share/maws/mawsd/releases/<release>/` and points `current` at it (`src/mawsd/release.ts`). A release's name is `<version>-<commit>-<content hash>`.
- **Enrollment**: an admin's Mac mints a one-time code; the machine redeems it and posts its key to the hub; the admin's Mac signs the machine into the org state after Touch ID (`src/main/org/enroll.ts`, `src/endpoint/enroll.ts`).
- **Hub**: the org's server, which relays between machines and stores the signed org state. It is never trusted with a machine's key: the code carries a secret the hub never sees, and the machine's post is checked against it.
- **Alias**: a `Host` name in `~/.ssh/config`, such as `build-box`. `ssh build-box` applies every option the person wrote under it.
- **Askpass**: a program `ssh` runs to ask a question when it has no terminal (`SSH_ASKPASS`). It gets the question as its argument and prints the answer.
- **Master and channels**: one `ssh` process that holds the authenticated connection (`ControlMaster`), and further `ssh` processes that open commands through its socket without signing in again.
- **Link**: the record, on this Mac, that an SSH host is an enrolled machine (`<userData>/ssh-machines.json`).

## Design

Decisions carry ids (A1 to A32) so code and tests can cite them.

### 1. The entry and who may use it

**A1.** Add machine…, the last row of the machine menu's Remote machine submenu (`src/renderer/src/composer/frame/MachineMenu.tsx`), opens the picker in place of the enrollment sheet. The picker is a dialog of its own, not rows in the submenu: the submenu answers "where does this chat run" among machines that can run it, and installing a daemon on a server is a different act that deserves its own surface (the owner's ruling).

**A2.** Someone who may not enroll sees what they see today: Add machine… greyed with its reason (`enrollRefusal` in `src/renderer/src/stores/org-enroll.ts`), and no SSH list. The picker never opens for them. A request an admin approves on their own Mac is a new org feature; it is on the backlog as "Ask an admin to add a machine" and is not designed here.

**A3.** The Org page keeps its own "Enroll a machine…", which opens today's sheet. Whether it should open the picker too is the owner's (Open with the owner, 1).

### 2. The picker

One dialog, titled "Add a machine", with four parts in this order:

1. A search field, holding the keyboard when the dialog opens. It filters the hosts by alias and by the resolved `user@hostname`.
2. A group labelled "SSH Config": one row per alias (§3), the alias first and its `user@hostname` muted after it (`:port` appended when the port is not 22).
3. "+ Connect to SSH Host…", which turns the search field into a field for a typed target (§3, A7).
4. "Enroll with a code…", which closes the picker and opens today's sheet (`EnrollNewMachine`) for a machine this Mac cannot reach over SSH.

**A4.** A row whose alias has a link (§10) to a machine the org still lists also reads "Enrolled as {name}", after its detail. Picking it does one of two things. When the picker was opened from a chat and that machine is among the machine menu's ready choices (`readMachines` in `src/renderer/src/sessions/remote-setup.ts`), the machine is chosen for that chat and the picker closes: that is the owner's "goes to that machine". Otherwise the row is drawn as the menu draws a machine that cannot be chosen, with the same reason. When the machine's `mawsd` is older than the app (§10), the row carries the action "Update mawsd", which opens the sheet for an update.

**A5.** Picking any other row, or confirming a typed target, closes the picker and opens the sheet (§4). The picker does nothing over the network itself: listing reads files and runs `ssh -G`, which connects to nothing.

Empty states: with no alias, the group reads "No hosts in ~/.ssh/config"; with a search that matches none, "No host matches".

### 3. Which hosts, and how one is named

**A6.** The list is the `Host` aliases of `~/.ssh/config`, in file order, following `Include` (paths relative to `~/.ssh`, `~` and globs expanded, to ssh's own depth of 16), skipping any pattern that contains `*` or `?` or starts with `!`, and listing an alias once. `Match` blocks name no alias. `known_hosts` is not read: it is often hashed and full of hosts the person never named. MAWS reads the file only to find the names. It never writes `~/.ssh/config`, and it never works out what an alias means: each alias's `user`, `hostname` and `port` come from `ssh -G <alias>`, so `Include`, `Match`, and every default resolve as they do in a terminal. Each `ssh -G` is bounded at 2 s, and an alias whose `-G` fails is listed without its detail. Rejected: a parser of MAWS's own for the options, which would drift from ssh's.

**A7.** A typed target is `[user@]host[:port]`, with an IPv6 host in brackets. Anything else is refused in the field: "Type a host as user@host or user@host:port." A target never starts with `-`, and every `ssh` call puts `--` before the destination, so no text a person types or a config names is ever read as an option.

**A8.** MAWS dials the alias itself (`ssh -- build-box`), not the `HostName` that `-G` resolved. Claude Desktop dials the resolved name, which skips the person's `Match host` blocks, and it has to tell them so; dialling the alias keeps one rule: the connection is the one `ssh build-box` makes in a terminal. A typed target is dialled as typed, with `-p <port>` when it names one.

### 4. The sheet

One sheet shows the whole run. Its title is "Add {host}", "Re-enroll {name}" or "Update mawsd on {host}", where {host} is the alias or the typed target as the person wrote it. It lists the steps, each with a mark (waiting, running, done, failed):

    Connecting
    Checking the machine
    Installing mawsd
    Enrolling
    Approve
    Done

A step that does not apply is not listed: a Mac target has no "Installing mawsd", and an update has no "Enrolling" or "Approve". Under the running step, one quiet line may say what is happening ("Copying to build-box… 12 of 48 MB").

After Checking the machine, an add stops once for the person (**A9**): the sheet shows the machine's name in an editable field (§7), one sentence saying what will happen, and one button. On Linux the sentence is "MAWS installs mawsd in your home folder on {host}, then enrolls it." and the button is Install. Where nothing will be installed (a Mac that runs MAWS, or a Linux host whose `mawsd` is already this build's or newer) the sentence is "{host} already runs mawsd. Nothing is installed." and the button is Enroll. Nothing is copied to the machine before that press. An update does not stop: the press on Update mawsd was the consent.

Closing the sheet while a run is under way cancels the run (§11). The sheet reopened finds the run's status again, as the enrollment sheet does.

### 5. The SSH connection

**A10.** MAWS runs the system client, `/usr/bin/ssh`, and no SSH library. The person's agent, keys, certificates, jump hosts and `Match` rules then work as they do in a terminal, which a library cannot promise. The path is fixed, not the first `ssh` on a PATH: an app should not run whatever a PATH yields, and macOS always has this one. Measured on the authoring Mac: `OpenSSH_10.5p1`.

**A11.** One master per run, and every command a channel through it:

- The master: `ssh -M -S <socket> -N -T -o ControlPersist=no -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -o RemoteCommand=none -o ClearAllForwardings=yes -o PermitLocalCommand=no -- <destination>`. It is the only process that may ask a question.
- A channel: `ssh -S <socket> -o ControlMaster=no -o BatchMode=yes -T -o RemoteCommand=none -- <destination> <command>`.
- `RemoteCommand=none` and `ClearAllForwardings=yes` are there because a person's config may set a `RemoteCommand` (ssh then refuses any command) or forwards whose ports are taken.
- `StrictHostKeyChecking` is not set. The person's own setting rules, whose default is `ask`. Forcing `ask` would weaken a config that says `yes`, and a config that says `accept-new` has already made the choice the dialog offers.
- The socket and the askpass files live in a private directory (0700) made for the run under the system temporary directory, with short names: a Unix socket path has a limit of about 104 bytes, and ssh appends 17 characters to the control path while it connects. The directory is removed when the run ends.
- The environment is the app's, with `SSH_AUTH_SOCK` taken from the login shell's environment when the app has none (`src/shared/host/shell-env.ts`): a Dock-launched app does not inherit what a shell exports.

**A12. Questions come into a MAWS dialog through an askpass helper.** The master runs with `SSH_ASKPASS` naming the helper, `SSH_ASKPASS_REQUIRE=force`, and no terminal. The helper is two files MAWS writes into the run's directory: a small JavaScript file with no dependency, and a `/bin/sh` wrapper (0700) that runs it with this app's own binary as Node (`ELECTRON_RUN_AS_NODE=1`, as `mawsd`'s wrapper does). The helper connects to a Unix socket in the same directory, sends the question and `SSH_ASKPASS_PROMPT`, and prints the answer it is sent; with no answer it exits 1, which ssh reads as a refusal. Writing the helper at run time keeps it out of the bundle and its guards, and it runs the same under a test's plain Node. `SSH_ASKPASS_REQUIRE` needs OpenSSH 8.4 (2020); macOS has shipped a newer one since macOS 12. Rejected: `BatchMode=yes` with keys only, which turns a passphrase or a password into a dead end; all three reference apps relay prompts.

**A13. The kinds of question.** ssh gives the helper only text, so the kind is read from it, in this order:

| Kind | Recognised by | The dialog |
|---|---|---|
| `host-key` | the text contains "authenticity of host" and ends with a yes/no question | The first-contact dialog (below); its answer is `yes` or `no` |
| `passphrase` | "Enter passphrase for key '<path>'" | "Passphrase for {key file}", a hidden field |
| `password` | the text contains "password" | "{host} is asking for your password", a hidden field |
| `notice` | `SSH_ASKPASS_PROMPT` is `none` | ssh's own text, shown while the helper lives (a security key waiting for a touch); no answer |
| `confirm` | `SSH_ASKPASS_PROMPT` is `confirm` | ssh's own text with Cancel and Continue |
| `other` | anything else (a one-time code, a keyboard-interactive question) | "{host} is asking you to sign in", ssh's own text as the field's label, a hidden field |

Probed on the authoring Mac against a scratch `sshd` (Decision Log 8): a first contact reaches the helper with `SSH_ASKPASS_PROMPT` unset and this text, and `yes` makes ssh write the person's `known_hosts`:

    The authenticity of host '[127.0.0.1]:42922 ([127.0.0.1]:42922)' can't be established.
    ED25519 key fingerprint is: SHA256:OyRSSoCKnvwe5AG3PYLJUrd8P/KPg3MOM1Yadd8OF3E
    This key is not known by any other names.
    Are you sure you want to continue connecting (yes/no/[fingerprint])?

A locked key asks "Enter passphrase for key '<path>': ". The words differ between OpenSSH versions (older ones print "fingerprint is SHA256:" with no colon after "is"), so the fingerprint and key type are read with a tolerant pattern, and a text that yields no fingerprint is shown whole.

**A14. The first-contact dialog** follows Claude Desktop's model. Title: "Connect to {host} for the first time?". It shows the key type and the fingerprint, and the buttons Cancel and "Trust and connect". "Trust and connect" answers `yes`, and ssh itself writes `known_hosts`; MAWS never edits that file. Cancel answers `no`; the run ends and nothing was saved. A host key that changed is never a question: ssh refuses it with no prompt (probed: exit 255, "REMOTE HOST IDENTIFICATION HAS CHANGED"), and the run fails with its own words (§12). MAWS does not offer to remove the old key: that is the person's decision to make in a terminal.

**A15.** An answer is held in main's memory only until it is written to the helper. No password or passphrase is saved, logged, or sent in any event; the command that carries it (`ssh.add.answer`) is the only place it crosses a process boundary inside the app.

**A16. What a command may look like.** The remote account's login shell is unknown (it may be fish or csh), so a remote command is one of three forms and nothing else: an absolute program path and its arguments, each in single quotes; `sh -c '<script>'` where the script contains no single quote; or `sh` with the script on stdin. A value that would need a quote inside a quote (a home directory with `'` in it) fails the check step with `unusual-home`.

### 6. Checking the machine

**A17.** One script, sent on stdin to `sh`, reads everything the decision needs and prints `key=value` lines. It changes nothing. Its facts:

- `os` and `arch` (`uname -s`, `uname -m`), `user` (`id -un`), `home`, whether the home is writable, and the free space under it;
- on Linux: the C library and its version (`getconf GNU_LIBC_VERSION`, else `ldd --version`); whether a systemd user manager answers (`systemctl --user show-environment`); the lingering state (`loginctl show-user`); and the profile an installed `mawsd.service` names, if one is installed;
- the default profile directory as `mawsd` computes it (`src/shared/daemon/profile.ts`); `wrapper`: `<profile>/mawsd/bin/mawsd` when it is an executable file; and the profile's identity file, `<profile>/machine.json`, when there is one, which names the machine's ref even where no `mawsd` runs (a profile left by an earlier install);
- on Linux, the installed release's commit and commit time, from `current/package.json`;
- whether Claude Code is there: `~/.local/bin/claude` is executable, or the login shell finds `claude`.

Then, where there is a wrapper, two commands through it: `status --json` (exit 3: not running) and `keys --json`.

**A18. What is supported.** Linux on x64 or arm64 with glibc at or above the pack's floor (§8) and a systemd user manager; and a Mac that already runs MAWS. Everything else is refused here, before anything is copied. On a Mac, MAWS installs nothing (the owner's ruling): `mawsd` there is the MAWS app itself, and copying an unsigned app bundle onto another Mac is the riskiest step with the least return until MAWS has a signed release. A Mac with no wrapper gets "Install MAWS on {host}, then try again"; a Mac whose `mawsd` does not answer gets "Open MAWS on {host}, then try again". That second case also covers a Mac nobody is logged in to, where the daemon's LaunchAgent cannot load: since nothing is installed, MAWS never meets that failure itself.

**A19. What the machine already is** decides what the run does. `keys --json` answers `{enrollment, name?, org?, ref, delegated, keyId?}`; the org side is the head this Mac holds.

| The machine says | The org head says | The run |
|---|---|---|
| no wrapper, or `enrollment: none` | does not list its ref | a new enrollment |
| `enrollment: none` | lists its ref | a re-enrollment of that machine (`replace`), under its listed name |
| enrolled, `delegated: true`, or the head holds a certificate for its ref | | stops: `certified` |
| enrolled, `org` is not this org | | stops: `other-org` |
| enrolled in this org | lists its ref with this key | nothing to enroll: the link is recorded and the run ends "already enrolled as {name}" |
| enrolled in this org | lists its ref with another key | a re-enrollment, the machine told `--replace` |
| enrolled in this org | does not list its ref | what an earlier attempt left is undone (A31), then a new enrollment |

The machine's ref is `status`'s, else the identity file's, else unknown; an unknown ref is listed nowhere. Two rules fall out of the table. The app's side is a re-enrollment exactly when the head lists the machine's ref. The machine's side gets `--replace` exactly when the app's side is a re-enrollment and `keys` reports an enrollment, which is the sheet's own instruction today ("Add --replace while the machine is still enrolled"). The last row is what a retry meets after a run that ended once the machine had posted its key and its undo could not finish, and what a machine dropped from the org is; it must work, so it has its own rule. A machine added through a delegation (a devcloud host) is never enrolled from the app, here as on the Org page.

The table is read twice when the run installs. At the check it is read with what is known then, for the name step. After the install, `keys --json` is read again, since a `mawsd` that was not running could not answer before. If the answer changes what the person confirmed (another kind of enrollment, another fixed name), the run returns to the name step with nothing left to install; if it ends the run (already enrolled, `certified`, `other-org`), it ends there.

**A20.** A Linux host whose installed `mawsd.service` names another profile than the default one is refused (`other-profile`): installing would point that unit at a fresh profile and the machine would come back as a stranger.

**A21. Claude Code is checked and never installed.** `mawsd` runs the machine's own Claude Code under that machine's own login, and a login is interactive and per machine, so an install from here would leave it half set up. When it is missing, the name step and Done carry a note: "Claude Code isn’t installed on {host}" with the command to run there, `curl -fsSL https://claude.ai/install.sh | bash`, and Copy. The enrollment goes ahead: `mawsd` works without it until a session starts. M5 checks that command against Anthropic's install page before it lands and uses the page's if they differ.

### 7. The name

**A22.** The name field is prefilled and stays editable until the press. For an alias, the prefill is the alias with every character outside `[A-Za-z0-9._-]` replaced by `-`, leading characters that are not a letter or digit dropped, cut to 63. For a typed target it is the host's first DNS label, and empty for an IP address. A result that is empty, `hub` or `legacy` leaves the field empty. The alias is the name the person already uses for the machine, and the name is bound to the machine for the life of the org, so the person confirms it.

The field is locked, with the reason under it, when the org already fixes the name: a re-enrollment keeps the listed name, and a ref the org's `machineNames` binds keeps its bound name. While the field is open, the same refusals `org.enroll.start` gives are shown under it as the person types and hold the button: the name's shape, a name a listed machine has, a name under a delegation's prefix (`ORG.enrollRefusals` in `src/renderer/src/settings-tab/copy.ts`). They are judged by one function that the start uses too, so the field and the start cannot disagree (Interfaces, `Enrollment.check`).

### 8. Installing mawsd on Linux

**A23. This Mac uploads a pack of its own build.** CI builds a pack for linux-x64 and linux-arm64 for every push to master, with node-pty compiled there. The app fetches the pack whose commit is its own, checks its sha256, streams it over the SSH connection, and `mawsd install` runs from it. The target then needs only SSH, a systemd user manager and outbound HTTPS to the hub: no Node, no pnpm, no compiler, no sudo, and no copy of this repository. It also keeps the machine on the app's exact build. Rejected: building on the target as `devenv/setup.sh` does, which needs all of those; and the target downloading the pack itself, which needs the target to reach the download host and is worth adding only if uploads prove slow. This changes where node-pty is built, which P5 O2's Decision 19 fixed at "at install"; the amendment is drafted below.

**A24. Where packs live.** GitHub Releases of this repository, one prerelease per UTC day, tagged `mawsd-packs-<YYYY-MM-DD>` by the commit's committer date. For a commit there are three assets, named by the first 8 hex digits of its full hash:

- `mawsd-<commit8>-linux-x64.tar.gz` and `mawsd-<commit8>-linux-arm64.tar.gz`, each one top-level directory, the pack;
- `mawsd-<commit8>.json`, the manifest (Interfaces), uploaded last, so its presence means both packs are whole.

The app computes both names from its own build stamp (the first 8 characters of its commit, and the UTC day of its commit time) and fetches `https://github.com/SSFSKIM/MAWS/releases/download/<tag>/<asset>` with no API call and no token. Why a release and not a workflow artifact: an artifact is found only through the API, which is rate-limited without a token; it expires within 90 days; and whether its download works without a token is not something GitHub's documentation settles. A release asset is one HTTPS GET at a URL the app can compute, and it does not expire. Why a release per day: GitHub caps a release at 1,000 assets, and master takes about 20 commits a day (590 first-parent commits in the 30 days before the pin), so one rolling release would fill in under three weeks and a release per month in under two. A release per commit would work too and would add about twenty tags a day to a repository that has none; a day's release adds one. Deleting old days' releases is a backlog item, not part of this work: until someone does, no build of master ever lacks its pack.

**A25. What the checksum is for.** The manifest's sha256 guards the download and the cache on this Mac against a damaged or cut-short file. It is not a second root of trust: the manifest comes from the same release as the pack. The trust is in this repository's release over TLS, the same trust the app's own source has. Signed provenance (an artifact attestation the app verifies) is on the backlog; it needs a verifier in the app.

**A26. The floor.** A pack runs where its binaries load: the pinned Node and node-pty's addon each need the glibc they were built against. CI builds node-pty on the oldest glibc it can (the aim is 2.28, the pinned Node's own floor), reads the highest `GLIBC_` version either binary asks for, and writes it into the manifest as `glibc`. The check step compares the machine's glibc with that number, so the refusal is exact ("{host} has glibc 2.27; mawsd needs 2.28 or newer") and no constant in the app goes stale. A musl system is refused. Acceptance holds the floor at 2.31 or lower, which covers Ubuntu 20.04 and Debian 11.

**A27. The install, in order.** Nothing here needs root.

1. The pack is fetched if this Mac does not hold it: the manifest, then the archive into `<userData>/mawsd-packs/<commit8>/`, checked against the manifest's sha256 and size at every use. Packs of other commits are removed.
2. The check's free space is compared with what the manifest says the pack needs (the archive plus twice its unpacked size).
3. The archive is streamed on a channel's stdin into `~/.local/share/maws/mawsd/upload/` on the machine, cleared first, and unpacked there. It is beside the releases, not in `/tmp`, which may forbid running programs.
4. `mawsd install --json` runs from the unpacked pack with the pack's own Node. It copies the release, points `current` at it, writes the wrapper and the systemd user unit, starts it and turns lingering on (`src/mawsd/install.ts`). The upload directory is removed whatever the outcome.
5. MAWS waits, up to 30 s, until the wrapper's `status --json` answers with this build's commit.

An install is idempotent, as `mawsd install` is: the same release copies nothing, and a failure after `current` moved puts it back. Two of its failures get their own words. Lingering: `install` exits 1 with "lingering could not be enabled for {user}, so mawsd stops at logout", after the unit is already running; the run stops and says how to turn it on, and the next run completes it. No user manager: `install` exits 2, but the check step has already refused such a host, because `install` on one still copies the release and writes the wrapper (Decision Log 4).

The Linux render runtime (artifact rendering on the machine) is not installed. It stays `mawsd render install` on the machine, which needs sudo.

### 9. Enrolling

**A28. The code travels on stdin and nowhere else.** At the Enrolling step main starts the enrollment (`Enrollment.start`, with `replace` by A19) and writes the code it answers to the stdin of one channel running `'<wrapper>' enroll --name '<name>' --json` (with `--replace` by A19). `mawsd enroll` reads its code from stdin when it has no terminal and refuses it as an argument (`src/mawsd/cli.ts`). The code is never in an argument, a log line, a status or an event, and the renderer never receives it: on this path the sheet's "Shown once, here only" step does not exist.

The command runs without `--wait`. It returns once the machine has redeemed the code and posted its key: exit 4, "enrolled with the hub but not yet listed", which is the expected answer here (exit 0 if the head already lists it). A waiting `enroll` would hold the machine's side open until the approval, and MAWS needs the machine's keys before the approval. The command is bounded at 180 s: a freshly minted hub token has been refused for about a minute.

**A29. MAWS compares the keys itself.** When the hub shows the posted key, the app's enrollment freezes it as the candidate, as today (its MAC is checked under the code's secret, which already catches a hub that swaps the key). MAWS then reads `'<wrapper>' keys --json` over the same connection and compares three values with the candidate's: the name (without regard to case, as the org compares names), the ref and the key id. SSH is a channel that does not pass through the hub, so this is a stronger check than a person reading base64url aloud. A mismatch ends the run: the enrollment is cancelled and nothing is signed. If no candidate appears within 60 s of the machine's answer, the run fails with `no-key`.

**A30. Then Touch ID, with no extra press.** On a match the sheet shows "Keys match" with the three values, and the approval starts at once (`Enrollment.approve`), which opens Touch ID. The Touch ID prompt is the approval; a button before it would ask the same question twice. If the person cancels Touch ID, the step stays at Approve with an Approve button to open it again, as the enrollment sheet does today. After a successful sign, MAWS runs `'<wrapper>' endpoint sync --json` so the machine reads the new state now and not at its next periodic read; a sync that fails does not fail the run, and Done then adds "It connects when it next reads the org." Done records the link (§10) and closes the connection.

**A31. An enrollment that was not signed is undone.** As soon as the machine redeems the code, the hub holds a row for it under its name, and that row becomes active when the machine posts its key (`resolve` in `apps/desk-hub/src/objects/registry.ts`), whether or not anyone ever signs. A second new enrollment under that name is then refused by the hub (`409 name-taken`), and the app cannot re-enroll a machine the org state does not list (`no-machine`). Left alone, a run that stops between the key and the sign would lock the name. So when a new enrollment ends unsigned after the code was written (a cancel, a mismatch, a failure, a lost connection), MAWS undoes both sides while it can: on the machine, `'<wrapper>' endpoint unenroll --json`, which returns it to `enrollment: none` and destroys the key it made; at the hub, the row that holds this machine's ref is deleted under the key it posted (`HubClient.deleteMachine` with its `{ref, pub}` precondition, the hub's `revokeKeyed`, which asks only that the caller is an admin and that the row's enrollment posted that key), and never a row whose name the org head lists or whose ref is another's. When the undo cannot run (the connection is gone, the app quit), the next run for that machine meets the table's last row and runs the same undo first, at the start of its Enrolling step: the check itself changes nothing on the machine. A row that never got a key is not deleted by name: it expires with its token within the hour, and a redemption that meets it fails `hub-name-taken`. A re-enrollment that ends unsigned is not undone, because its redemption already retired the machine's old credential at the hub; the machine stays enrolled with its new key, and the next run re-enrolls it again (the table's sixth row).

### 10. Updates and the link

**A32. The link.** `<userData>/ssh-machines.json` (version 1) holds, per machine ref: the alias or the typed target, the platform and architecture, and the `mawsd` commit and commit time last seen there. It is written when a run ends with the machine enrolled or already enrolled, and when an update finishes or ends `newer`. It is this Mac's memory only: it holds no secret and is not shared with the org. An entry whose ref the org no longer lists is dropped at the next read. It is what makes a row read "Enrolled as {name}" and what tells an update where to connect.

**Updates are on demand** (the owner's ruling). Nothing connects to a machine unless the person asks. A newer app works with an older `mawsd`, less what the older one does not offer (the capability lists of `src/endpoint/capabilities.ts`), so an update can be offered and never forced; and a silent SSH session to every server a person owns at each launch is a cost in trust that a button avoids.

"Update mawsd" is offered for a machine when all of these hold: it has a link; the link says Linux; its connection is up and the build its endpoint named in the handshake is not this app's; and the link does not record that very build as newer than the app. It shows in two places: on the alias's row in the picker, and as a visible action on the machine's row under Settings › Org › Machines. A Mac is never offered it, because its `mawsd` is its own MAWS app. A machine added through a delegation is never offered it, because its delegation's tooling owns its install.

An update runs Connecting, Checking the machine, Installing mawsd, Done. The check makes two more comparisons. The machine's ref must be the link's, or the run fails with `other-machine`: the address now leads somewhere else. And the installed build is ordered against the app's by commit time: the same commit ends "mawsd on {host} is up to date"; a newer one ends `newer` and installs nothing; an older one, or one whose time is unknown, is replaced. The order needs a time because two Macs at different builds must not take turns replacing each other's install. The time is the commit's committer date, which the build stamp and the pack both carry (Interfaces); it travels over SSH only, so the mark can show for a machine that turns out to be newer, once, until a check records it.

A machine enrolled with a code has no link. Picking its alias in the picker finds it already enrolled (A19, row five), records the link, and from then on it is offered updates like any other.

### 11. The run

One run at a time, held in main; a second start is refused `busy`. Its states and what moves it:

| Step | Event | Next |
|---|---|---|
| connecting | the master answers | checking |
| connecting | ssh asks | connecting, with the question open |
| connecting | the question is answered | connecting (the answer goes to the helper) |
| connecting | the question is cancelled | failed `cancelled`, or `host-key-refused` for a first contact |
| connecting | ssh exits | failed, by what it said (§12) |
| checking | the facts admit an add | ready |
| checking | the machine is already enrolled with this key | done (already) |
| checking | the facts refuse | failed, with the reason |
| checking | an update: same commit | done (current) |
| checking | an update: older or unknown | installing |
| checking | an update: newer | failed `newer`; the link records it |
| ready | Install or Enroll pressed, the name admitted | installing, or enrolling when nothing is installed |
| installing | `status` answers with this build, and the keys read again leave the decision as confirmed | enrolling, or done (updated) for an update |
| installing | the keys read again change the decision (A19) | ready again with nothing to install, or done (already), or failed with the reason |
| enrolling | the start is refused, the machine's `enroll` fails, or no key shows | failed, with the reason; undone (A31) |
| enrolling | the keys match | approving |
| enrolling | the keys differ | failed `keys-mismatch`; the enrollment cancelled and undone (A31) |
| approving | signed | done, after the sync attempt |
| approving | Touch ID cancelled | approving, Approve offered |
| approving | the sign is refused or stale | failed, with the signer's reason; undone (A31) |
| any step before done | the connection drops | failed `connection-lost` |
| any step | Cancel, the sheet closed, the sign-in ended, the app quitting | the run is dropped |

Every continuation of an awaited step applies only if the run is still the current one and still at the step that started it, as `src/main/org/enroll.ts` guards its own (`live`). Dropping a run cancels the enrollment unless it was signed, undoes an unsigned new enrollment (A31) while the connection lasts, then closes the master and removes the run's directory. The undo is bounded at 20 s, so a quit is never held longer. A run that fails does the same before it shows its failure, so a failed run holds no connection. It stays on the sheet with its failure until the person closes it or presses Try again, which starts a new run for the same host.

Starting an add is refused for the same reasons, in the same words, as `org.enroll.start` refuses (not an admin, this Mac cannot sign, another org attempt running), before anything connects. An update asks nothing of the org: it changes no org state, and whoever can sign in to the machine could install there anyway.

### 12. Failures

Each failure has its own words, in Claude Desktop's pattern: a title, one fix, and "Technical details", a disclosure holding the last lines the failing program printed (ssh's stderr, `mawsd`'s output). The technical text never includes anything written to a program's stdin. The words follow the word cut (`docs/doperpowers/specs/2026-11-16-word-cut-design.md`): they name what failed and the one thing to do, and nothing else is on the sheet at rest.

| Reason | When | Title | Fix |
|---|---|---|---|
| `no-such-host` | ssh: "Could not resolve hostname" | Can’t find {host} | Check the name, or connect to your VPN if it’s an internal one. |
| `unreachable` | ssh: timed out, no route, network unreachable | Can’t reach {host} | Check that it’s on and that your network or VPN reaches it. |
| `refused-port` | ssh: "Connection refused" | {host} isn’t accepting SSH connections | Check that an SSH server runs there, and the port. |
| `auth` | ssh: "Permission denied" | {host} didn’t accept your sign-in | Check the user name, and that your key is in authorized_keys there. |
| `host-key-refused` | Cancel at the first-contact dialog | {host} wasn’t trusted | Nothing was connected or saved. |
| `host-key-changed` | ssh: "HOST IDENTIFICATION HAS CHANGED" | {host}’s host key has changed | If you expected this, remove the old key with ssh-keygen -R {hostname}, then try again. If not, don’t connect. |
| `cancelled` | Cancel at any other question | Sign-in cancelled | Nothing was installed. |
| `connection-lost` | the master ends mid-run, or ssh fails any other way | The connection to {host} closed | Try again. |
| `unsupported` | another OS or processor | {host} isn’t supported | mawsd runs on Linux (x64 or arm64) and on a Mac with MAWS. {host} is {os} {arch}. |
| `old-glibc` | glibc below the pack's floor, or musl | {host}’s Linux is too old for mawsd | It has glibc {found}; mawsd needs {floor} or newer. (musl: "It uses musl, which mawsd doesn’t support.") |
| `no-user-manager` | no systemd user manager | {host} can’t keep mawsd running | mawsd needs systemd’s user services, which a container usually doesn’t have. |
| `other-profile` | A20 | {host} runs mawsd under another profile | Uninstall that one there (mawsd uninstall), then try again. |
| `unusual-home` | A16 | MAWS can’t install in your home folder on {host} | Its path has a quote in it. Enroll with a code. |
| `no-room` | free space under the home | {host} has no room for mawsd | It needs {n} MB free in your home folder there. |
| `mac-no-maws` | a Mac with no wrapper | Install MAWS on {host}, then try again | (none) |
| `mac-not-running` | a Mac whose `mawsd` does not answer | Open MAWS on {host}, then try again | (none) |
| `certified` | A19 | {name} is already a machine here | It was added through a delegation, which also re-enrolls it. |
| `other-org` | A19 | {host} belongs to another org | It is enrolled in {org}. To move it, run mawsd endpoint unenroll there, then try again. |
| `other-machine` | an update whose ref differs | {host} is no longer {name} | The machine at this address has another identity. Add it as a new machine. |
| `newer` | an update onto a newer `mawsd` | mawsd on {host} is newer than this app | Update MAWS on this Mac. |
| `no-pack` | the manifest is not there, or the app's build names no commit | This build of MAWS has no mawsd for Linux | Update MAWS, then try again. |
| `download` | the fetch fails | Couldn’t download mawsd | Check this Mac’s internet connection, then try again. |
| `damaged` | the sha256 or size differs | The mawsd download was damaged | Try again. |
| `copy` | the upload or the unpack fails | Copying mawsd to {host} didn’t finish | Check the connection, then try again. |
| `linger` | A27 | mawsd would stop when you log out of {host} | On {host}, run sudo loginctl enable-linger {user}, then try again. |
| `install` | `mawsd install` fails any other way | mawsd couldn’t be installed on {host} | Try again. |
| `not-started` | no `status` within 30 s | mawsd didn’t start on {host} | Try again. |
| `hub-unreachable` | `enroll` cannot reach the hub | {host} can’t reach the hub | It needs outbound HTTPS to {hub}. |
| `hub-name-taken` | `enroll`: the hub answers `name-taken` | The hub already has a machine named {name} | Choose another name. |
| `hub-refused` | `enroll`: "the hub refused", any other way | The hub refused {host} | Try again. |
| `enroll` | `enroll` fails any other way | {host} couldn’t be enrolled | Try again. |
| `no-key` | A29 | The hub hasn’t shown {host}’s key | Try again. |
| `keys-mismatch` | A29 | The keys don’t match | The key the hub shows isn’t the one on {host}. Nothing was signed. If it happens again, don’t add this machine. |

The enrollment's own ends keep their words: `expired`, `not-yours`, `unknown-enrollment`, `key-changed` and `machine-names` read as `ORG.enrollProblems` says them, a refused start as `ORG.enrollRefusals`, and a refused sign as `ORG.signReasons`. A password that was not accepted is not a failure: ssh asks again, and the dialog then reads "That password wasn’t accepted." above the field (a passphrase: "That passphrase wasn’t accepted.").

### 13. The other words

Exact strings are decisions here because the owner reads them. They live in one file (Interfaces) and use the app's typographic apostrophe and ellipsis.

- The picker: "Add a machine"; "Search hosts…"; "SSH Config"; "Enrolled as {name}"; "Update mawsd"; "No hosts in ~/.ssh/config"; "No host matches"; "+ Connect to SSH Host…"; the typed field's placeholder "user@host"; "Enroll with a code…"; "~/.ssh/config couldn’t be read."
- The sheet's steps, as in §4. Quiet lines: "Downloading mawsd… {a} of {b} MB"; "Copying to {host}… {a} of {b} MB"; "Installing…".
- The name step: the label "Name" and its note (`ORG.machineName`, `ORG.enrollNameNote`, as they read today); the two sentences of A9; the buttons Install and Enroll.
- The keys: "Keys match", over Name, Ref and Key id (`ORG.enrollFields`). Beside a pending approval, `ORG.pairDurable`, as today.
- The ends: "Added {name}."; "Re-enrolled {name}."; "{host} is already enrolled as {name}."; "mawsd on {host} is up to date."; "Updated mawsd on {host}."; and after a failed sync, "It connects when it next reads the org."
- The questions: "Connect to {host} for the first time?" with "MAWS hasn’t connected to this machine before. If this is the fingerprint you expect, ssh adds it to your known_hosts and won’t ask again.", then "To check, run on that machine: ssh-keygen -lf /etc/ssh/ssh_host_{type}_key.pub", and Cancel and "Trust and connect". "{host} is asking for your password" and "Passphrase for {key file}", each with "MAWS doesn’t save it." and Cancel and Connect; asked again, "That password wasn’t accepted." or "That passphrase wasn’t accepted." "{host} is asking you to sign in".
- Buttons: Cancel, Close, Done, Try again, Approve, Continue, Copy.
- "Technical details".

### 14. Not in this work

- A request a non-admin sends for an admin to approve (A2): backlog, "Ask an admin to add a machine".
- Installing or updating MAWS on a Mac target (A18); it belongs with the signed release (C12's deferred milestones).
- Installing Claude Code (A21) or the Linux render runtime (A27).
- Background or automatic updates (§10).
- Windows hosts: `mawsd` has no unit manager there.
- Verified provenance of packs (A25) and pruning old days' releases (A24): backlog.
- The enrollment sheet's own cancel, which leaves the hub row A31 describes: backlog, "Undo an unsigned enrollment from the sheet". This work undoes only its own runs.
- Any dependency on devcloud. MAWS is general at its base (D-5); from devcloud it takes patterns only (every payload on stdin, a check that refuses before it touches anything, a bounded connect).
- Sessions over SSH. A machine is reached over SSH once, to install and enroll; from then on it is reached through the hub and the tailnet like any other.

### Open with the owner

1. **The Org page's "Enroll a machine…".** It keeps today's sheet (A3). The picker could open there too; it already ends with "Enroll with a code…". Recommended: leave it for this work, and decide after the owner has used the picker.
2. **Touch ID with no press before it** (A30). The owner's words were that MAWS compares the keys "then asks for Touch ID", read here as: the prompt opens by itself on a match. The other reading is an Approve button first. Recommended: as designed; the prompt names what is signed, and the person pressed Install seconds earlier.
3. **One tag a day in the repository** (A24). The repository has no tags today; the packs add one prerelease and one tag per UTC day. Recommended: accept it; the alternative that adds none (workflow artifacts) cannot be fetched by an app with no token.

## Acceptance

The work closes when all of these hold on one build. Items 1 to 14 are the executor's; 15 is the owner's.

1. **The picker lists the config's aliases.** Over a config with `Host build-box`, `Host gpu-1 gpu-2`, `Host *.lab !bad.lab`, `Host *`, a `Match host edge-1` block and an `Include` of a file with `Host jump-1`, the picker's SSH Config group reads build-box, gpu-1, gpu-2 and jump-1, each with the `user@hostname` `ssh -G` prints, and no other row. Typing in the search narrows it. `~/.ssh/config` is byte-identical afterwards.
2. **A typed target is taken or refused.** `dev@build-box.example.com:2222` opens the sheet titled "Add dev@build-box.example.com:2222" and dials port 2222; `-oProxyCommand=x` is refused in the field.
3. **A first contact asks, with the fingerprint.** Against a host with no `known_hosts` entry, the dialog shows the host's real fingerprint; "Trust and connect" lets the run go on and the entry is then in `known_hosts`, written by ssh; Cancel ends the run "{host} wasn’t trusted" and writes no entry.
4. **A locked key and a password are asked in a dialog,** and the answer signs in. Neither is in any log line, status or event.
5. **The name is prefilled, editable and checked before anything is copied.** For the alias `build+box` the field reads `build-box`; it can be changed until the press; a name a listed machine has shows that refusal under the field and holds the button; a re-enrollment shows the listed name, locked.
6. **A Linux host that never ran MAWS gets this build's `mawsd`.** After Install, on the machine: `~/.local/share/maws/mawsd/current` names a release of the app's commit, `systemctl --user is-active mawsd.service` prints `active`, `loginctl show-user $USER --property=Linger --value` prints `yes`, and nothing was run with sudo. The run a second time copies nothing and ends the same.
7. **The enrollment code is on stdin only.** In a run recorded end to end, the code appears in the bytes written to one channel's stdin and nowhere else: in no argument of any process started, no log line, no `ssh.*` answer or event.
8. **Matching keys lead to Touch ID and a listed machine.** With the machine's `keys --json` equal to the candidate, the approval is asked once, the org state then lists the machine, the sheet reads "Added {name}.", and the picker's row for that alias reads "Enrolled as {name}". Where the machine has no Claude Code, the name step and Done carry "Claude Code isn’t installed on {host}" with the command, and the machine is added all the same.
9. **Differing keys sign nothing, and an unsigned run leaves nothing.** With a different key id from the machine, the run ends "The keys don’t match", the enrollment is cancelled, and the signer was never asked. After that, and after a Cancel pressed once the machine has posted its key, `keys --json` on the machine says `enrollment: none`, the hub lists no row for it, and the same host is added again under the same name.
10. **A Mac target is enrolled only if it runs MAWS.** With no wrapper: "Install MAWS on {host}, then try again". With one that does not answer: "Open MAWS on {host}, then try again". With one that answers: the steps are Connecting, Checking the machine, Enrolling, Approve, Done, and nothing is copied.
11. **Update mawsd is offered and safe.** A linked Linux machine whose endpoint names another build shows "Update mawsd" on its picker row and on its row under Org › Machines; the update installs this build and the mark goes. Against a machine whose `mawsd` is newer, the run ends "mawsd on {host} is newer than this app" and installs nothing, and the mark does not come back.
12. **Someone who may not enroll sees today's menu.** Add machine… is greyed with its reason and opens nothing.
13. **Every failure of §12 shows its title, its fix and Technical details.** Each reason is reached by a test from the condition its row names.
14. **The packs are published.** After a push to master (before the branch lands, a push to `packs/**`), `https://github.com/SSFSKIM/MAWS/releases/download/mawsd-packs-<date>/mawsd-<commit8>.json` answers; each archive's sha256 and size equal the manifest's; each pack's `runtime/bin/node` loads `node-pty` on Debian 11; and the manifest's `glibc` is 2.31 or lower.
15. **The owner's sitting.** On pictures of the real app (the words rig's scenes for the picker, the sheet's states, the questions and the failures), and by adding one host of their own to their org.

The gates that must be green on the head: class 1a (`static`, `unit`, `probes`), `unit:darwin`, and the e2e groups `ssh-add`, `remote`, `machines`, `settings` and `desk-web`.

## Execution

**The verification.** This spec gets one independent spec review and, since it has several milestones, an adversarial buildability review of this section (`doperpowers:adversarial-reviewer`; the spec is technical at its centre, so the spec review goes there too). At the end the branch gets `doperpowers:review-code` at xhigh, the multi-lens panel: the change is a new subsystem across CI, main, the IPC registry and the renderer, and it handles secrets, builds `ssh` command lines and installs a daemon on other people's servers.

**How much is proven, and how.** The risk in this work is outside the code's own logic: what the real `ssh` does, and what a real Linux host does. So two things are proven against the real thing and the rest against fakes. The connection is proven against a real `sshd` started by the test on loopback (M2). The install is proven on a real Linux host with systemd (M3). The enrollment's protocol is already proven by P5's own suites and by O7's bench, which enrolled machines by piping the code over ssh; here its composition with the run is proven with the app's real enrollment module over a fake hub (M4) and in the built app over a fake `ssh` (M5). One thing is not proven by the executor: a real enrollment into a real org through the built app. The e2e lanes have no org that can sign (the development org refuses enrollments, and the Org page's fixture answers them without effect). That last join is the owner's sitting (Acceptance 15). A stricter bar would need a signing org on the Mac lane, which is its own project; a looser one would skip the real host and miss exactly the failures this feature exists to handle.

**What binds every milestone.**

- The charter binds: `docs/charter.md`, X2 (every command and event registered in a namespace module with runtime validation; the renderer never receives a process handle) and X7 (tokens only, light first). Cite the charter by path, this ticket and the parent pin in new files' headers, as the repository's files do.
- The repository is public. No path under a person's home, no real host name, no email and no session text goes into code, tests, fixtures or commits. Hosts in examples and fixtures are made up: build-box, gpu-1, jump-1.
- In code, comments and test names write "board 934" (or "board ticket 934", as the files around it do), never `#934`: the tokens guard (`test/support/tokens-guard.ts`) reads `#` followed by three to eight hex digits anywhere under `src/renderer` as a colour.
- Secrets: the enrollment code and every answer to an ssh question are written to a child's stdin or the helper's socket and nowhere else. A test in the milestone that introduces each pins it (Acceptance 4 and 7).
- New main modules are Electron-free, with their process facts injected (the program path, the spawner, the clock, the file system roots), as `src/main/org/enroll.ts` and `src/mawsd/cli.ts` are, so a test drives fakes and a live test drives the real thing.
- Gates: class 1a is `scripts/ci-gate.sh <worktree> --gates static,unit,probes`. Electron e2e does not run on the authoring MacBook; it runs on the Mac lane through `scripts/ci-gate.sh <worktree> --gates e2e:<group> --runner macos`. A macOS-only unit case is guarded `skipIf(process.platform !== 'darwin')` with a `// macOS:` comment, and runs as `--gates unit:darwin --runner macos`. `e2e:desk-web` runs on the Linux pool. Each milestone names its gates; class 1a is every milestone's.
- Copy follows the word cut. New strings are §12's and §13's, exactly; a string this document does not give is not added without a line here.
- A decision the code proves wrong is fixed here first (the spec's one writer), not worked around.

### M1 — The packs

**At its end:** a push to master, and a push to a `packs/**` branch, builds the linux-x64 and linux-arm64 packs on GitHub's hosted Linux runners and publishes them with their manifest (A24). `mawsd install --json` exists. The build stamp and the pack carry the commit time. The charter's and P5 O2's amendments are committed.

**Touches:** a new workflow `.github/workflows/mawsd-packs.yml` and a publish script under `.github/scripts/` with its `node --test` file; `scripts/mawsd-pack.mjs` and its test; `src/mawsd/cli.ts` (`install --json`); `electron.vite.config.ts` (the stamp) and `src/main/env.d.ts`; `docs/charter.md` §19 and `docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md` Decision 19.

**Exposes:** the manifest and the asset names (Interfaces 1); `mawsd install --json` (Interfaces 2); `__MAWS_BUILD__.committedAt` and the pack's `mawsd.committedAt` (Interfaces 3).

**Decisions that are this milestone's.**

- The triggers are `push` on `master` and on `packs/**`, nothing else. A workflow that exists only on a branch cannot be dispatched, so a branch publishes its own packs by pushing its head to `packs/<name>`, the way `gate.yml` tests a branch through `ci/**`. Both jobs name literal hosted labels (`ubuntu-24.04`, `ubuntu-24.04-arm`): `.github/scripts/workflow-triggers.test.mjs` reads an expression as a runner anyone's label could reach. No job is cancelled for a newer push: every commit's pack is wanted.
- This is a job on every push to master, which the gate offload removed for cost (its Decision Log 53). It stands here because the repository is public now and hosted Linux minutes cost nothing; say so in the workflow's header.
- node-pty is compiled inside the oldest glibc image that can build it, aiming at 2.28. The pack's own smoke checks (`mawsd-pack.mjs`: the runtime's version, `node:sqlite`, type stripping, node-pty's load, the session host's `--version`) run there. Then, outside that image, the job proves the pack on Debian 11: it runs the pack's `runtime/bin/node` loading the pack's `node-pty` in a `debian:11` container, and fails the build if it does not load. The floor written into the manifest is the highest `GLIBC_x.y` either binary asks for (`objdump -T`), not a constant. If no image at or below 2.31 can build node-pty, stop and bring it back: Acceptance 14 would be at stake.
- The names use the first 8 hex digits of the full commit hash, not `git rev-parse --short=8`, which grows past 8 where a clone finds the prefix ambiguous; a shallow CI clone and a full one would then disagree.
- The publish step makes the day's release if it is not there (a second run losing that race uploads to the one that won), removes this commit's assets if a rerun finds them, and uploads the manifest last.
- The workflow needs `contents: write`. Read `.github/maws-app/README.md` and `.github/scripts/maws-app-tree.sh` before adding it, since a mirror of this tree is built from them.
- `install --json` prints one object on stdout and keeps the exit codes. Text mode is unchanged.

**Does not touch:** `devenv/setup.sh` and the on-host build, which stay as they are; `gate.yml`'s jobs; the app.

**Proves:** Acceptance 14. Its tests pin: the manifest's shape and that it is uploaded last; the asset names from a full hash; `committedAt` in the stamp and the pack as UTC with milliseconds; `install --json`'s object for a first install, an unchanged one and a flipped one. The packs for this branch's head are published by a `packs/` push and fetched back.

**Gates:** class 1a. No Electron group: the app's only change is one field of its build stamp.

### M2 — The SSH connection

**At its end:** main has a module that lists the config's aliases with their resolved detail, parses a typed target, opens a master to either, relays ssh's questions to a callback and its answers back, runs commands as channels with stdin and exit codes, and names why a connection failed.

**Touches:** new `src/main/ssh/` (config hosts, target, session, askpass, failures) with tests beside each.

**Exposes:** `listConfigHosts`, `parseTypedTarget`, `openSshSession` and `SshSession`, `SshPrompt`, `classifySshFailure` (Interfaces 4).

**Decisions that are this milestone's.**

- The option set, the private directory and the helper are A11 and A12; the kinds are A13.
- The session takes the program path, an optional config file (a test's `-F`; the product passes none, so ssh reads the person's), the spawner and the environment as its dependencies.
- `classifySshFailure` reads ssh's stderr for the lines §12 names and answers a reason and the technical text; anything it does not recognise is `connection-lost`. It is a table, tested as one.
- A question that arrives while another is open waits its turn; the master asks one at a time, and a notice (`SSH_ASKPASS_PROMPT=none`) ends when its helper's socket closes.
- A password or passphrase question whose text was already asked on this connection carries `again: true`: ssh repeats its question when the answer was wrong and says nothing else.
- Closing a session asks the master to exit (`-O exit`), then ends it, then removes the directory. The master's exit status after a requested exit is 255; that is not a failure.

**Does not touch:** anything that knows about `mawsd`, packs or the org.

**Proves:** Acceptance 1, 2, 3 and 4 at the module's level, and the connection rows of §12. Two kinds of test. Under a fake `ssh` program (a script the test writes), on every platform: the argument lists of A11, `--` before the destination, the kinds of A13 from recorded texts of two OpenSSH generations, the failure table. Against a real `sshd`, macOS only (`// macOS: the product's ssh is /usr/bin/ssh, and macOS's sshd runs unprivileged for the test`): the test starts `/usr/sbin/sshd` as itself on a loopback port with a scratch host key and scratch keys, and drives the real `/usr/bin/ssh` through the module with a scratch config and `known_hosts`. It proves: a first contact asks with the real fingerprint and `yes` writes the scratch `known_hosts`; `no` ends `host-key-refused` with nothing written; a locked key asks for its passphrase and the answer signs in; a replaced host key ends `host-key-changed` with no question; an unknown key ends `auth`; a closed port ends `refused-port`; an unresolvable name ends `no-such-host`; two channels run through one master; bytes written to a channel's stdin arrive; a remote exit code 4 is 4 here. This rig was run by hand on the authoring Mac before this document was written, and every one of those behaved as stated. A password question cannot be asked by an unprivileged `sshd`; it is proven on M3's host.

**Why a loopback `sshd` and not a container or a VM here.** What this milestone must prove is the product's own client, macOS's `/usr/bin/ssh`, asking and failing as the module expects. A server on loopback shows all of it, needs no Docker on the Mac lane and no machine that bills, and runs in seconds on every gate. The guard's literal text, `platform !== 'darwin'`, is how `scripts/darwin-unit-files.sh` finds the file for `unit:darwin`.

**Gates:** class 1a, and `unit:darwin` on the Mac lane. No Electron group: nothing reaches a window yet.

### M3 — Checking a machine and installing mawsd

**At its end:** given an open session, main can read a machine's facts, decide what is supported, fetch and verify this build's pack, copy it, install it, and see `mawsd` answer with this build. An update's ordering works.

**Touches:** new `src/main/ssh-add/` (probe, packs, install) with tests; a live test under the vitest `live` project.

**Consumes:** M1's manifest, names, `install --json` and commit times; M2's `SshSession`.

**Exposes:** `probeMachine` and `MachineFacts`, `packSource`, `installMawsd`, `orderBuilds` (Interfaces 5).

**Decisions that are this milestone's.**

- The probe is one script and two wrapper commands (A17); its output is parsed by key, unknown keys ignored, a missing key read as unknown. The script is written for `sh`, not bash, and is tested by running it locally under `/bin/sh` on the test's own machine as well as against recorded outputs.
- The pack source takes its base URL, its fetch and the app's build identity (commit and commit time) as dependencies. The production base is the constant of A24 and the identity is the build stamp's; a test, the live test (which reads git's HEAD) and the e2e scene of M5 give their own.
- Commands are built only in A16's three forms, by one function, tested with a home directory that has a space in it (a Mac's default profile has one).
- The install's steps and bounds are A27; the reasons its failures map to are §12's. `linger` is recognised by `install`'s own sentence, which `src/mawsd/units/systemd.ts` owns; the test reads the sentence from that module so the two cannot drift.

**Does not touch:** the org, the enrollment, IPC, the renderer.

**Proves:** Acceptance 6 on a real host, and the machine, pack and install rows of §12 with a fake session. The fake-session tests pin: each fact's parse; each refusal of A18 and A20; that nothing is written to the machine before `installMawsd` is called; the cache's check at every use; `orderBuilds` for same, older, newer and unknown.

**The real host.** A devcloud VM, not a container: `mawsd install` needs a systemd user manager and lingering, which a container does not have (it is the `no-user-manager` case, and a container proves only that). The VM is within devcloud's caps, so it needs no yes; make it with a lease (`--ttl 6h`) so it deletes itself. The VM's own account already runs a `mawsd` that devcloud built there, so the test uses a second account made on the VM for it, with a scratch key the test generates: a home that has never seen MAWS, under a real systemd. The live test is a file of the vitest `live` project (`test/live/*.live.test.ts`, which exists only under `MAWS_LIVE=1`); it skips itself unless `MAWS_SSH_ADD_LIVE=1`, so a paid live run that collects it does nothing, and it is always run alone, by its path. It reads its target from `MAWS_SSH_ADD_LIVE_HOST` and its scratch config from `MAWS_SSH_ADD_LIVE_CONFIG`; it runs under plain Node on the authoring MacBook, since none of these modules needs Electron. It proves, with the pack M1 published for the branch's head: the facts of a fresh account; the install, with the observations of Acceptance 6; a second install that copies nothing; an update over an older pack (publish the branch's previous commit by a `packs/` push too, install that one first); and, with password sign-in turned on for that account on the VM, that the password question reaches the callback and its answer signs in. One x64 VM is enough: the arm64 pack is proven by its own build's smoke checks on an arm64 runner, and the install's logic does not differ by architecture.

**Gates:** class 1a; the live test, by hand, from the authoring MacBook. No Electron group yet.

### M4 — The run, the enrollment and the commands

**At its end:** main runs an add or an update from start to done by the table of §11, enrolls over the connection, compares the keys, asks for the approval, records the link, and serves all of it as `ssh.*`. `machines.list` names each connected machine's build.

**Touches:** `src/main/ssh-add/` (run, links, register); `src/main/org/enroll.ts` (`check`, factored out of `start`) and `src/main/org/org-session.ts` (the port the run takes); a new `src/shared/ipc/schema/ssh.ts` registered in `src/shared/ipc/schema.ts`; `src/shared/ipc/schema/machines.ts` and `src/main/machines/` (the `build` field); main's wiring.

**Consumes:** M2 and M3's exports.

**Exposes:** the `ssh.*` commands and events and `SshAddStatus`, and the run's two ports (Interfaces 6); the links file (Interfaces 7); `MachineState.build`.

**Decisions that are this milestone's.**

- The run is one object in one module, every transition through one function, guarded as §11 says. Write the table of §11 as the test's table first.
- The run takes the enrollment as a port: `check`, `start`, `status` with its change notice, `approve`, `cancel`. In production it is the org session's enrollment. A19's two bits are computed here, from `keys --json` and the head the session holds.
- The run takes the hub's machine rows as a second port, for A31 alone: the rows (`HubClient.machines`) and a keyed delete (`HubClient.deleteMachine`). The undo is one function, called at a run's unsigned end and at the table's last row, and it is the only code here that deletes anything at the hub; its three guards (this ref, a posted key, a name the head does not list) are tested one by one.
- `Enrollment.check` is the refusals `start` makes before it mints (not signed in, not an admin, cannot sign, the name's shape, a taken name, a delegation's prefix, no hub), moved into one function `start` calls first. Its answers are `start`'s, unchanged.
- The machine's build is the `build` text of its handshake (`PeerInfo.build`, `<version>+<commit>`), present on a machine's state only while its RL2 link is up. Whether to offer an update is computed in main and sent as one boolean on the link, so the renderer holds no rule.
- The run logs its steps with the host and the reason of a failure, and never what it wrote to a stdin.
- The add is refused before it connects by `check` with an empty name skipped; an update skips the org entirely (§11).

**Does not touch:** the renderer; the Org page's own enrollment commands, which keep working as they are.

**Proves:** Acceptance 5, 7, 8, 9, 10 and 11 at main's level. Its tests run the real `createEnrollment` over a fake hub client and a fake signer, a fake session scripted per case, and pin: each row of §11's table; each row of A19's table, with the `replace` and `--replace` each one sends; the code in one stdin and in no argument, log line, status or event of a whole recorded run; a mismatch cancels the enrollment and never calls the signer; a cancel at each step leaves no master, no directory and no enrollment; an unsigned new enrollment unenrolls the machine and deletes its hub row, a re-enrollment does neither, and a row of a listed name or another ref is never deleted; the table's last row runs the undo, then enrolls; Touch ID cancelled then approved; a failed sync still ends done; the link written, read, and dropped when the org no longer lists its ref; the update mark's four conditions and the downgrade guard; the table read again after an install, with each of its three ends.

**Gates:** class 1a; `e2e:machines` and `e2e:remote` on the Mac lane, since the machine list's schema and the org session change under them.

### M5 — The window

**At its end:** the feature is in the app. Add machine… opens the picker; the sheet shows a run; ssh's questions open as dialogs; a failure shows its card; the Org page's machine row offers Update mawsd.

**Touches:** `src/renderer/src/composer/frame/MachineMenu.tsx` (what Add machine… opens); `src/renderer/src/sessions/dialogs.ts` and `SessionDialogs.tsx` (the dialog kinds); a new `src/renderer/src/machines-add/` (the picker, the sheet, the question dialogs, the copy file) and a store beside the others in `src/renderer/src/stores/`; `src/renderer/src/settings-tab/org/MachineRow.tsx`; a new `e2e/ssh-add.spec.ts` with its fake `ssh` under `e2e/support/`, its package script `e2e:ssh-add`, and the group's name in `gate.yml`'s `CLASS1_E2E`; `e2e/remote.spec.ts` where it reads the menu; `e2e/words-shots.rig.ts`.

**Consumes:** M4's `ssh.*` and `MachineState.build`.

**Decisions that are this milestone's.**

- Build the dialogs from the parts the enrollment sheet uses (`Sheet` and `SheetForm` in `src/renderer/src/sessions/Sheet.tsx`, `INPUT` and `TEXT_ACTION` in `src/renderer/src/settings-tab/parts.tsx`, the Org page's `Disclosure` for Technical details). The picker's list is a listbox with the search field's keyboard as the machine menu's submenu has it: ↓ enters the list, ↑ from the first row returns, Esc clears a non-empty search before it closes.
- The dialog kind carries the chat it was opened from, so A4's "goes to that machine" can choose it for that chat, and so the keyboard returns to the machine chip when the dialog closes, as it does today.
- "Enroll with a code…" opens the dialog that exists today (`enrollMachine`, `EnrollNewMachine`), unchanged.
- The picker and the sheet are two kinds of the dialog host, not one component with modes: the picker closes when the sheet opens, and Back is not offered. A failed run's Try again starts the same host again.
- The sheet draws only what the status says. It holds no rule of the run.
- The e2e scene is a harness build with the Org page's fixture (`MAWS_E2E_ORG_PAGE`) naming an admin whose Mac signs, and one new seam beside it, honoured only where that fixture is (`MAWS_E2E=1`, not packaged): `MAWS_E2E_SSH_ADD` names a JSON scenario giving the `ssh` program to run, the packs' base URL, and a scripted enrollment port. The fake `ssh` is a script that plays a host from the scenario: it answers `-G`, asks questions by running `$SSH_ASKPASS` itself, answers the probe and the wrapper commands, and records every argument list and every stdin it was given to a file the spec reads. The scripted port is needed because the fixture answers `org.*` without effect and the run calls the enrollment in main, not over IPC.
- The rig gains the scenes Acceptance 15 names, so the owner judges pictures of the real app.
- A new e2e group joins the default set at the commit that adds its package script; `.github/scripts/gate-plan.test.mjs` and its fixtures pin the lists, and move with it.

**Does not touch:** `EnrollSheet.tsx`'s own behaviour; the Org page's "Enroll a machine…" (A3); desk-web's sources.

**Proves:** Acceptance 1, 2, 5, 10, 11, 12 and 13 in the window, and 3, 4, 7, 8 and 9 in the built app over the fake `ssh`. Component tests pin: the picker's rows, marks, search and empty states; a typed target's refusal; each step's mark from a status; the name step's lock and its refusals; each question kind's dialog and what it answers; every reason of §12 drawn with its title, fix and details from one table; the Org row's action. The e2e group `ssh-add` drives, in the built app: the picker from the machine menu; a first contact answered "Trust and connect"; a password; the name step; a Linux add to "Added build-box." with the recorded file showing the code in one stdin and no argument; a mismatch; a Mac with no MAWS; an update; and the greyed menu for a member. `e2e:remote`, `e2e:machines` and `e2e:settings` still pass, and `e2e:desk-web` passes on the pool.

**Gates:** class 1a; `e2e:ssh-add`, `e2e:remote`, `e2e:machines` and `e2e:settings` on the Mac lane; `e2e:desk-web` on the pool.

### M6 — Acceptance

**At its end:** every item of Acceptance 1 to 14 has been run as written on the branch's head, the gates are green on that head, the pictures for the owner exist, and what was left is recorded.

**The work:** publish the head's packs (a `packs/` push) and run Acceptance 14's checks against them; run M3's live test again on a fresh lease against those packs, for Acceptance 6; run the gates Acceptance names; take the rig's scenes on the Mac lane; write the limits accepted into `docs/tech-debt-tracker.md`, each with its one-line reason; register the backlog items of §14 on the board (`task`), each a ticket that stands alone; write Outcomes & Retrospective after the branch review. Nothing reaches the owner's machines before the owner says so.

**Does not touch:** the design. A check that fails goes back to the milestone that owns it.

**Gates:** every gate Acceptance names, on the head.

## Concrete Steps

Run from the worktree's root. Commit before a gate: a gate tests the committed head.

Class 1a, after every milestone:

    scripts/ci-gate.sh . --gates static,unit,probes
    # one line per gate, then: GREEN <run-url>

One test file while iterating (allowed locally):

    pnpm exec vitest run src/main/ssh/session.test.ts

The macOS-only cases (M2's real `sshd`), and the Electron group (M5):

    scripts/ci-gate.sh . --gates unit:darwin --runner macos
    scripts/ci-gate.sh . --gates e2e:ssh-add,e2e:remote,e2e:machines,e2e:settings --runner macos
    scripts/ci-gate.sh . --gates e2e:desk-web

Publishing a branch's packs and reading them back (M1, M6):

    git push origin HEAD:refs/heads/packs/ssh-add-machine
    gh run watch "$(gh run list --workflow mawsd-packs.yml --branch packs/ssh-add-machine --limit 1 --json databaseId --jq '.[0].databaseId')"
    sha=$(git rev-parse HEAD); c=${sha:0:8}
    day=$(node -e 'console.log(new Date(process.argv[1]).toISOString().slice(0,10))' "$(git show -s --format=%cI HEAD)")
    base=https://github.com/SSFSKIM/MAWS/releases/download/mawsd-packs-$day
    curl -fsSL "$base/mawsd-$c.json"                        # the manifest; packs.linux-x64 and packs.linux-arm64
    curl -fsSLO "$base/mawsd-$c-linux-x64.tar.gz" && shasum -a 256 "mawsd-$c-linux-x64.tar.gz"   # equals the manifest's sha256

The real host (M3, M6). `devcloud` is the devcloud plugin's command, on a session's PATH on a Mac; read `devcloud vm --help` for the VM's address and its ssh form.

    devcloud vm up --label sshadd --project SSFSKIM/MAWS --ttl 6h --dry-run     # the caps' verdict and the price
    devcloud vm up --label sshadd --project SSFSKIM/MAWS --ttl 6h               # prints dc-sshadd-<hex>
    # on the VM, through `devcloud vm ssh <name> --`: a second account, with the scratch public key the test made
    #   sudo useradd -m -s /bin/bash probe; its ~/.ssh/authorized_keys from stdin, mode 600, owned by probe
    MAWS_LIVE=1 MAWS_SSH_ADD_LIVE=1 MAWS_SSH_ADD_LIVE_HOST=sshadd-probe MAWS_SSH_ADD_LIVE_CONFIG=<the scratch config's path> \
      pnpm exec vitest run --project live test/live/ssh-add.live.test.ts      # this file alone; it starts no engine
    devcloud vm down <name>

The scratch config names `Host sshadd-probe` with the VM's address, `User probe`, the scratch key and a scratch `UserKnownHostsFile`. If the VM's `sshd` does not admit the new account, change its configuration on the VM: the VM is disposable. Expected, on the VM as `probe` after the install:

    $ readlink ~/.local/share/maws/mawsd/current
    releases/0.0.0-<commit8>-<content>
    $ systemctl --user is-active mawsd.service
    active
    $ loginctl show-user probe --property=Linger --value
    yes

The owner's pictures (M6), on the Mac lane: `pnpm shots:words`, with the rig's `add-machine-` scenes.

## Interfaces and Dependencies

No new dependency: Node builtins, zod, and the system's `ssh`.

**1. The manifest**, asset `mawsd-<commit8>.json`, on the release tagged `mawsd-packs-<UTC date of committedAt>`:

    {
      "version": 1,
      "commit": "<the full hash>",
      "committedAt": "2026-12-01T05:14:09.000Z",
      "packs": {
        "linux-x64":   { "file": "mawsd-<commit8>-linux-x64.tar.gz",   "sha256": "<64 hex>", "bytes": 0, "unpackedBytes": 0, "release": "<version>-<commit>-<content>", "glibc": "2.28" },
        "linux-arm64": { "file": "mawsd-<commit8>-linux-arm64.tar.gz", "sha256": "<64 hex>", "bytes": 0, "unpackedBytes": 0, "release": "…", "glibc": "2.28" }
      }
    }

Each archive holds one top-level directory named by `release`. `ManifestPack` is one entry of `packs`.

**2. `mawsd install --json`** prints `{ "release": { "release", "previous", "flipped", "pruned" } | null, "unit": { "name", "change", "file" }, "wrapper", "ref": string | null }`, the fields of `InstallResult` (`src/mawsd/install.ts`). Exit codes are unchanged: 0, 1, and 2 where there is no unit manager.

**3. The commit time.** `__MAWS_BUILD__` gains `committedAt: string | null`: HEAD's committer date as UTC ISO with milliseconds, null for a tree with no git. The pack's `package.json` gains `mawsd.committedAt`, the same value. Neither changes a release's content hash, which leaves `package.json` out. `daemon.status`'s schema is not changed: the installed release's time is read from its `package.json` by the probe.

**4. `src/main/ssh/`**

    listConfigHosts(deps): Promise<{ hosts: ConfigHost[]; problem: string | null }>
    type ConfigHost = { alias: string; detail: { user: string; hostname: string; port: number } | null }
    parseTypedTarget(text: string): { user: string | null; host: string; port: number | null } | null
    type SshTarget = { kind: 'alias'; alias: string } | { kind: 'typed'; user: string | null; host: string; port: number | null }
    openSshSession(target: SshTarget, deps: SshDeps, ask: (prompt: SshPrompt) => Promise<string | null>): Promise<SshSession>
    type SshPrompt = { kind: 'host-key'; keyType: string | null; fingerprint: string | null; text: string }
                   | { kind: 'passphrase'; key: string; again: boolean }
                   | { kind: 'password'; again: boolean }
                   | { kind: 'confirm' | 'notice' | 'other'; text: string }
    interface SshSession {
      run(command: RemoteCommand, options?: { stdin?: Uint8Array | string | AsyncIterable<Uint8Array>; timeoutMs?: number; onProgress?(bytes: number): void }): Promise<{ code: number; stdout: string; stderr: string }>
      onLost(listener: (failure: SshFailure) => void): void
      close(): Promise<void>
    }
    type RemoteCommand = { program: string; args: string[] } | { sh: string } | { script: string }   // A16's three forms
    classifySshFailure(stderr: string, cancelled: SshPrompt['kind'] | null): SshFailure
    type SshFailure = { reason: 'no-such-host' | 'unreachable' | 'refused-port' | 'auth' | 'host-key-refused' | 'host-key-changed' | 'cancelled' | 'connection-lost'; technical: string }

`openSshSession` rejects with an `SshFailure`. `ask` answering null is a cancel.

**5. `src/main/ssh-add/`** (M3)

    probeMachine(session): Promise<MachineFacts>
    type MachineFacts = {
      os: string; arch: string; user: string; home: string; homeWritable: boolean; freeBytes: number | null
      libc: { kind: 'glibc'; version: string } | { kind: 'musl' } | null
      userManager: boolean | null; linger: boolean | null; unitProfile: string | null
      profile: string; wrapper: string | null
      ref: string | null                                                       // status's, else the identity file's
      installed: { commit: string; committedAt: string | null } | null        // Linux: current's package.json
      status: { running: boolean; commit: string | null; ref: string | null } | null   // null: no wrapper
      keys: { enrollment: 'none' | 'hub-confirmed' | 'org-listed'; name: string | null; org: string | null; ref: string; delegated: boolean; keyId: string | null } | null
      claude: boolean
    }
    packSource(deps: { base: string; fetch: typeof fetch; build: { commit: string; committedAt: string | null }; cacheDir: string }): { fetch(arch: 'x64' | 'arm64', onProgress): Promise<{ archive: string; pack: ManifestPack }> }   // rejects no-pack, download, damaged
    installMawsd(session, facts, pack, onProgress): Promise<{ release: string }>      // rejects no-room, copy, linger, install, not-started
    orderBuilds(app: { commit: string; committedAt: string | null }, there: { commit: string; committedAt: string | null } | null): 'absent' | 'same' | 'older' | 'newer'

`orderBuilds` reads two commits as the same when one is a prefix of the other, and an unknown time as older.

**6. `ssh.*`**, in `src/shared/ipc/schema/ssh.ts`, owner `main`:

    ssh.hosts          void -> { hosts: Array<ConfigHost & { machine: { ref: string; name: string; update: boolean } | null }>; problem: string | null }
    ssh.links          void -> { links: Array<{ ref: string; host: string; update: boolean }> }
    ssh.add.start      { target: { alias: string } | { typed: string }; purpose: 'add' } | { machine: string; purpose: 'update' }
                       -> { ok: true; run: number } | { ok: false; reason: <org.enroll.start's reasons> | 'busy' | 'no-link'; detail: string }
    ssh.add.status     void -> SshAddStatus
    ssh.add.checkName  { run: number; name: string } -> { ok: true } | { ok: false; reason: <org.enroll.start's reasons>; detail: string }
    ssh.add.install    { run: number; name: string } -> the same answer; ok moves the run on from `ready`
    ssh.add.answer     { run: number; prompt: number; answer: string | null } -> void     // never logged
    ssh.add.approve    { run: number } -> void                                            // after a cancelled Touch ID
    ssh.add.cancel     { run: number } -> void
    events: ssh.add.changed (SshAddStatus), ssh.links.changed (the links)

    type SshAddStatus = null | {
      run: number
      purpose: 'add' | 'update'
      host: string                          // the alias, or the typed target as written
      step: 'connecting' | 'checking' | 'ready' | 'installing' | 'enrolling' | 'approving' | 'done' | 'failed'
      steps: Array<'connecting' | 'checking' | 'installing' | 'enrolling' | 'approving' | 'done'>   // the ones this run lists
      prompt: (SshPrompt & { id: number }) | null
      ready: { platform: 'linux' | 'darwin'; installs: boolean; reenroll: string | null; name: string; nameLocked: boolean; claude: boolean } | null
      progress: { phase: 'download' | 'copy' | 'install'; done: number; total: number | null } | null
      keys: { name: string; ref: string; keyId: string } | null     // set once they matched
      touchId: 'open' | 'cancelled' | null
      outcome: { kind: 'added' | 'reenrolled'; name: string; version: number; synced: boolean; claude: boolean }
             | { kind: 'already'; name: string } | { kind: 'updated' | 'current' } | null
      failure: { reason: string; values: Record<string, string>; technical: string } | null   // reason: one of §12's, or 'enroll-problem', 'start-refused' or 'sign-refused' with the org's own reason in values.reason
    }

`Enrollment` (`src/main/org/enroll.ts`) gains `check(input: { name: string; replace?: string }): Extract<EnrollStartResult, { ok: false }> | null`, the refusals `start` makes before it mints.

The run's two ports (M4):

    type EnrollPort = Pick<Enrollment, 'check' | 'start' | 'status' | 'approve' | 'cancel'> & { onChanged(listener: () => void): () => void; head(): { org: string; hub: string; lists(ref: string): { name: string; keyId: string } | null; certified(ref: string): boolean; boundName(ref: string): string | null } | null }
    type HubRowsPort = { rows(): Promise<HubMachineRow[] | null>; remove(name: string, key: { ref: string; pub: string }): Promise<boolean> }

`MachineStateSchema` (`src/shared/ipc/schema/machines.ts`) gains `build: z.string().optional()`: the handshake's build text, while an RL2 link is up; main to renderer only.

**7. The links file**, `<userData>/ssh-machines.json`, mode 0600, written whole through a rename:

    { "version": 1, "machines": [ { "ref": "<machine ref>", "host": { "alias": "build-box" } | { "typed": "dev@build-box.example.com:2222" },
                                    "platform": "linux" | "darwin", "arch": "x64" | "arm64",
                                    "mawsd": { "commit": "<hash>", "committedAt": "<ISO>" | null } | null } ] }

A file that does not read is logged and read as empty, as `known-machines.json` is.

**8. The window.** `src/renderer/src/machines-add/copy.ts` holds every string of §12 and §13, the failures as one table keyed by reason. The dialog kinds are `addMachine` (the picker; it carries the chat's id, or none) and `sshAdd` (the sheet).

## Decision Log

1. **2026-12-01, the verification.** One independent spec review and one adversarial buildability review of the execution section, both by `doperpowers:adversarial-reviewer`, before execution; the branch review at the end is `doperpowers:review-code` at xhigh, the multi-lens panel. The reasons are in the paragraph that opens Execution.
2. **2026-12-01, the brief against the code: the enrollment sheet's path.** The brief cites `src/renderer/src/settings-tab/EnrollSheet.tsx`. The file is `src/renderer/src/settings-tab/org/EnrollSheet.tsx`. The code wins; this document uses the real path.
3. **2026-12-01, the brief against the code: the pin.** The brief read master `d77156425`. This document was checked against `5fc131cb7`, the worktree's base. The line numbers the brief cites were not carried over; the claims were re-read.
4. **2026-12-01, the brief against the code: `install` on a host with no user manager.** The brief says `install` "exits 2 and writes nothing" there. It exits 2, but by then it has copied the release, pointed `current` at it and written the wrapper, and it keeps them when no unit file existed before (`installDaemon` in `src/mawsd/install.ts`, `noManagerEver`): only the unit is missing. So the check step refuses such a host before anything is copied (A18, A27), instead of relying on `install` to leave nothing behind.
5. **2026-12-01, the brief's pipe, changed: no `--wait`.** The brief proposes `enroll --wait <s>`, which ends when the org lists the machine. With MAWS comparing the keys before the approval (the ticket's decision), a waiting `enroll` would hold the machine's side open across the comparison and Touch ID. `enroll` runs without `--wait` and answers exit 4 once the key is posted; `endpoint sync` after the sign does what the wait's end did (A28, A30). `src/endpoint/enroll.ts` reads the state once when the wait is 0.
6. **2026-12-01, a failure the brief lists that the design removes.** "On a Mac, no GUI login session, so the LaunchAgent cannot load" is a failure of installing on a Mac. Nothing is installed on a Mac (the owner's ruling), so MAWS meets it only as a `mawsd` that does not answer, which has its own words (A18).
7. **2026-12-01, node-pty's build, narrower than the brief's reading.** P5 O2's Decision 19 reads "node-pty is built with node-gyp at install on Linux. Rejected: a prebuilt fork; a vendored binary." Building it in CI is still a node-gyp build from the pinned source, and still neither of the rejected things. What changes is "at install", for a pack CI builds. The amendment below says exactly that, and the on-host build stays.
8. **2026-12-01, the system ssh, probed.** Before this document was written, `/usr/bin/ssh` (`OpenSSH_10.5p1`) was driven on the authoring Mac against `/usr/sbin/sshd` started unprivileged on loopback with scratch keys. Observed: a first contact and a passphrase both reach an askpass helper under `SSH_ASKPASS_REQUIRE=force` with `SSH_ASKPASS_PROMPT` unset (texts in A13); `yes` writes `known_hosts`; `no` exits 255 "Host key verification failed."; a changed key exits 255 with no question; an unknown key prints "Permission denied (publickey)."; a closed port "Connection refused"; an unknown name "Could not resolve hostname"; `ssh -G` resolves an alias from an included file; channels through a master pass stdin and a remote exit code. M2's macOS test is that rig, kept.
9. **2026-12-01, the brief against the code: an unsigned enrollment is not harmless.** The brief lists "already enrolled (`--replace` path)" as one more case to word, and treats a stopped run as retryable. The hub makes a machine's row at the redemption and activates it when the key is posted, signed or not; it then refuses a new enrollment under that name (`409 name-taken`, `apps/desk-hub/src/objects/registry.ts`), while the app refuses to re-enroll a machine the org state does not list (`no-machine`, `src/main/org/enroll.ts`). `--replace` on the machine does not change either answer. So a run that stops between the key and the sign would lock its name, and the SSH path stops there far more often than a person at a terminal does (a mismatch, a cancelled Touch ID, a dropped connection). Hence A31, the undo, and the table's last row. Today's sheet has the same gap; it is on the backlog (§14).
10. **2026-12-01, facts the brief gave from memory, not relied on.** The brief's size estimate for a pack (about 30 MB of Node per architecture) and its account of VS Code and Zed were marked as recollection. Nothing here depends on either: M1 measures the packs, and the manifest carries the sizes.

## The charter's Decision Log entry

M1 commits this entry at the end of `docs/charter.md` §19, and a dated line under Decision 19 of `docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md` that points to it.

> - 2026-12-01 (ux-wave, from the facts of board ticket 934; `docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md`, A23 to A26): P5 O2's Decision 19 (`docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md`, "node-pty is built with node-gyp at install on Linux") is amended. node-pty is still built from its pinned source with node-gyp, and is still neither a prebuilt fork nor a binary in the repository; but a Linux pack may now be built off the machine that runs it. A workflow on GitHub's hosted Linux runners builds the linux-x64 and linux-arm64 packs of every push to master and publishes them as release assets, one prerelease per UTC day, and the app installs the pack of its own commit on a host over SSH. Building on the host from a checkout (`devenv/setup.sh`) stays, for a devcloud host and a developer's machine. Why: Add machine… over SSH must need nothing of the target but SSH, a systemd user manager and outbound HTTPS to the hub; building there needs Node, pnpm, a compiler, apt through sudo and a copy of the repository. A pack runs where the glibc its binaries were built against is present; its manifest states that floor and the app checks it before it copies anything. D-11 is unchanged: the app stays macOS arm64. The gate offload's Decision Log 53, which took every job off pushes to master for cost, is not reversed for the gates: this workflow is the one job a push to master runs, on hosted Linux, which costs a public repository nothing.

## Outcomes & Retrospective

Pending: written when the branch review has closed.
