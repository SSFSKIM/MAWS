# Add machine… over SSH (2026-12-01)

> **Root:** `docs/charter.md`, the root spec. **Child:** board ticket 934, a ticket of the UX wave's lane (§3, "The UX wave"), building on P5's children O2 (`mawsd`), O7 (the machine menu) and O8 (the Org page's enrollment, M4b). **Parent pin:** the charter's blob `254d00aa419ca4504aa17c4582d583837fca6990` at master `5fc131cb7`; every statement about the code below was checked against that commit.
>
> **Contracts:** X2 gains one namespace, `ssh.*`, `machines.list` gains one optional field, and `org.status`'s `enrolling` gains one field (Interfaces). X7 binds the new surfaces (tokens only). No other contract of X1 to X8 changes. D-1 is untouched: nothing here drives the engine. D-11 stands: the app stays macOS arm64, and `mawsd` runs on Linux. D-14 and D-20 are followed where Claude Desktop has the surface (the SSH prompts, the host-key dialog, the failure pattern); the host list goes past the benchmark by the owner's ruling. One ruling recorded in a phase's documents is amended, P5 O2's Decision 19; the entry is drafted under "The charter's Decision Log entry".
>
> **State:** the owner answered the ticket's questions on 2026-12-01 and ux-wave decided the rest from the facts (the ticket's comment of 2026-12-01). Two reviews read this document at `21051b827`, and it was revised to their findings the same day (Decision Log 11 to 27); a second round read `88d0a1800`, and its ten items are revised here (Decision Log 28 to 37). The ticket asks for the owner's look at the design before anything is built.

## Purpose

Today a person adds a machine to their org in two places. On their Mac they make a code in MAWS. On the other machine they must already have `mawsd` installed and running, open a terminal there, run `mawsd enroll`, paste the code, then read three values back and compare them by eye before they approve with Touch ID. On a Linux server, installing `mawsd` first means cloning this repository there and building it with a compiler.

After this work, the person does it from one place. In a new chat's machine menu, or on the Org page, they choose to add a machine, pick a host from their own SSH configuration (or type one), and watch one sheet go through Connecting, Checking the machine, Installing mawsd, Enrolling, Approve and Done. MAWS connects with the system `ssh`, installs `mawsd` on a Linux host from a pack built for this exact build of the app, passes the enrollment code over the SSH session, compares the machine's keys itself, and asks for the approval. The machine then appears in the machine menu. A machine whose `mawsd` is older than the app shows Update mawsd, which runs the same install again.

How to see it working: on a Mac signed in as an admin whose Mac can sign, open a new chat, open the machine chip, Remote machine ›, Add machine…. The picker lists the aliases of `~/.ssh/config`. Pick a Linux host that has never run MAWS. Within a few minutes, with one Continue and one Touch ID, the sheet reads "Added build-box." and build-box is offered in the machine menu.

## Progress

- [x] (2026-12-01) The research brief: MAWS's enrollment and install as built, devcloud's `vm adopt`, Claude Desktop's SSH feature, VS Code and Zed, and ten questions.
- [x] (2026-12-01) The owner's answers (hosts, the picker, a Mac target, updates) and ux-wave's decisions from the facts (the ticket's comment).
- [x] (2026-12-01) This document written; the brief's load-bearing claims read against the code at the pin and the system `ssh` probed on a Mac (Decision Log 2 to 10).
- [x] (2026-12-01) The author's own review: the acceptance list, the run's table and each milestone's gates completed.
- [x] (2026-12-01) The independent spec review and the buildability review, both at `21051b827`, both "needs attention".
- [x] (2026-12-01) The revision to those reviews: the three open calls settled, the automatic undo and the inferred re-enrollment removed, and the reviews' other findings fixed, each with its test in the milestone that owns it (Decision Log 11 to 26). The system `ssh` probed again for three of them (Decision Log 27). The author's own review of the revision.
- [x] (2026-12-01) The owner confirmed that the picker shows only what the file says (A6, Decision Log 21).
- [x] (2026-12-01) The second round of both reviews, at `88d0a1800`: the first round confirmed resolved, ten items left, each revised here with its test in the milestone that owns it (Decision Log 28 to 37). The system `ssh` probed once more (Decision Log 28). The author's own review of this revision.
- [x] (2026-12-01) The owner's look at this design, which the ticket asks for before building: approved, and execution dispatched. The branch took master `d9af18a0a` before M1; nothing in the files this work touches had changed since the pin.
- [x] (2026-12-01 17:10Z) M1: `mawsd`'s side (`c6c97028f`, review fixes `2f915f7ee`; class 1a green on both).
- [x] (2026-12-01) M2: the packs, built by CI and published (`b42360c6c` to `06bb003e7`; class 1a green; the branch's packs published by `packs/ssh-add-machine` push, verified, rerun with every asset's id and digest unchanged, run 46713727464).
- [x] (2026-12-01) M3: the SSH connection (`01414a3c6`, review fixes to `2a2ad79ec`, merged at `b74bcc7db`; class 1a green; `unit:darwin` GREEN on the Mac lane at `2a2ad79ec` (CI-opt manual gate, host): 25 files, 778 passed, 10 skipped, the 16 real-sshd cases all run).
- [x] (2026-12-01) M4: checking a machine and installing `mawsd` on it. The code reviewed clean (`c8e03595b` to `eeb11de6a`, six review rounds); the live test passed 9/9 on a devcloud VM (Ubuntu, systemd 255, OpenSSH 9.6) at `2f84ec2bd`: Acceptance 6's observations with no sudo in the journal (control counted), the account turning lingering on for itself through polkit, a second install copying nothing, the lineage's five cases, A20's refusals including a first drop-in systemd 255's reload check misses, and OpenSSH 9.6's prompt texts, now fixtures, classified as on the Mac. The VM was deleted (`devcloud vm down`). The `linger` end itself is proven by the unit tests only, since this host let the account linger. Class 1a green.
- [x] (2026-12-01) M5: the run, the enrollment and the `ssh.*` commands. Built at `ed541d944` and reviewed clean after three rounds (`5a4592a45`, `6d81b4160`, `89abc1d62`; class 1a green on each); `e2e:machines` 2 passed, `e2e:remote` 35 passed, `e2e:settings` 28 passed and 1 skipped on the Mac lane at `ed541d944` (CI-opt manual gate); rerun green at `6d81b4160`, the last head to touch the enrollment, the machine list and the Org page (CI-opt run `6d81b4160204-20261201T235049Z`: `e2e:machines` 2 passed, `e2e:remote` 35 passed, `e2e:settings` 27 passed and 2 skipped, the second the Nerd Font terminal test's own environmental skip on that guest).
- [x] (2026-12-02) M6: the window. Built `aeca3a106` to `4eb84cf90`, reviewed clean after three rounds (`fd2b31694`, `d62e67148`, `c98405448`; class 1a and `e2e:desk-web` green on each). On the Mac lane at `c98405448`: `e2e:ssh-add` 9 passed, `e2e:remote` 35, `e2e:machines` 2, `e2e:settings` 28 and 1 skipped. The rig took 32 of its then 33 scenes. `add-machine-menu-greyed` closed its own submenu and was fixed in the branch review's wave; the full set is retaken at the final head (M7).
- [x] (2026-12-02) M7: acceptance, on the merged head (master `7a2040eef` merged in at `9484b119e`; final head `6c99b1beb`, which adds a test's type fix and docs):
  - Acceptance 15 at `9484b119e`: packs run 46834645174 verified (glibc 2.28), and its rerun kept every asset's id and digest.
  - Acceptance 6 and this Mac's half of 12: M4's live test passed 9/9 on a fresh devcloud VM against `9484b119e`'s packs. `current` named the merged commit's release, the unit was active, Linger was yes, and sudo was started 0 times after the run began (the control counted). The VM was then taken down.
  - At `6c99b1beb`, the gates:
    - class 1a and `e2e:desk-web` green (run 46837711840);
    - `unit:darwin` green with the real-`sshd` cases (run 46838169394);
    - on the macOS lane (CI-opt's manual gate): `e2e:ssh-add` 9 passed, `e2e:remote` 35, `e2e:machines` 2, `e2e:settings` 27 and 2 skipped.
  - The rig's 36 `add-machine-` scenes were all reached, from one build of that head, none stale.
  - The accepted limits are rows in `docs/tech-debt-tracker.md`.
- [x] (2026-12-02) The branch review (Decision Log 1): the xhigh panel at `ed0b7a8a8..25c305d6d`, a confirming high round on its fixes, and a last medium round on theirs. Each finding was fixed, shipped with a tracker row, or dismissed with its reason (Decision Log 43 to 45). Then the retrospective, below.

## Terms

- **`mawsd`**: the per-machine daemon (`src/mawsd/`). It keeps a machine's sessions running without the app and holds the machine's one connection to the hub. It is not a separate program: it is `out/main/mawsd.js` of MAWS's own build, run by a Node runtime.
- **Pack**: a directory `pnpm mawsd:pack` assembles (`scripts/mawsd-pack.mjs`) with `mawsd`'s code, its three runtime dependencies, the session host binary and, on Linux, a pinned Node. `mawsd install`, run from a pack, copies it to `~/.local/share/maws/mawsd/releases/<release>/` and points `current` at it (`src/mawsd/release.ts`). A release's name is `<version>-<commit>-<content hash>`.
- **Enrollment**: an admin's Mac mints a one-time code; the machine redeems it and posts its key to the hub; the admin's Mac signs the machine into the org state after a confirmation and Touch ID (`src/main/org/enroll.ts`, `src/endpoint/enroll.ts`).
- **Hub**: the org's server, which relays between machines and stores the signed org state. It is never trusted with a machine's key: the code carries a secret the hub never sees, and the machine's post is checked against it.
- **Alias**: a `Host` name in `~/.ssh/config`, such as `build-box`. `ssh build-box` applies every option the person wrote under it.
- **Askpass**: a program `ssh` runs to ask a question when it has no terminal (`SSH_ASKPASS`). It gets the question as its argument and prints the answer.
- **Master and channels**: one `ssh` process that holds the authenticated connection (`ControlMaster`), and further `ssh` processes that open commands through its socket without signing in again.
- **The step-up confirmation**: the native sheet main shows before every signature of the org state: what is about to be signed, with Continue and Cancel, and Touch ID after Continue (`src/main/device/step-up-sheet.ts`, wired in `src/main/app.ts`).
- **Link**: the record, on this Mac, that an SSH host is an enrolled machine (`<userData>/ssh-machines.json`).

## Design

Decisions carry ids (A1 to A36) so code and tests can cite them. A31 is withdrawn and its id is not reused (Decision Log 12).

### 1. The entry and who may use it

**A1.** Add machine…, the last row of the machine menu's Remote machine submenu (`src/renderer/src/composer/frame/MachineMenu.tsx`), opens the picker in place of the enrollment sheet. The picker is a dialog of its own, not rows in the submenu: the submenu answers "where does this chat run" among machines that can run it, and installing a daemon on a server is a different act that deserves its own surface (the owner's ruling).

**A2.** Someone who may not enroll sees what they see today: Add machine… greyed with its reason (`enrollRefusal` in `src/renderer/src/stores/org-enroll.ts`), and no SSH list. The picker never opens for them. A request an admin approves on their own Mac is a new org feature; it is on the backlog as "Ask an admin to add a machine" and is not designed here.

**A3.** The Org page's "Enroll a machine…" (`src/renderer/src/settings-tab/org/MachinesGroup.tsx`) opens the same picker. There is one way to add a machine, and the picker's last row, "Enroll with a code…", is the way to today's sheet from both places. A machine row's "Re-enroll…" keeps opening today's sheet for that machine: re-enrollment stays a code's (A19).

### 2. The picker

One dialog, titled "Add a machine", with four parts in this order:

1. A search field, holding the keyboard when the dialog opens. It filters the hosts by alias and by the detail shown.
2. A group labelled "SSH Config": one row per alias (§3), the alias first and, muted after it, what its own block says of where it leads (A6).
3. "+ Connect to SSH Host…", which turns the search field into a field for a typed target (§3, A7).
4. "Enroll with a code…", which closes the picker and opens today's sheet (`EnrollNewMachine`) for a machine this Mac cannot reach over SSH.

**A4.** A row whose alias has a link (§10) to a machine the org still lists also reads "Enrolled as {name}", after its detail. Picking it does one of two things. When the picker was opened from a chat and that machine is among the machine menu's ready choices (`readMachines` in `src/renderer/src/sessions/remote-setup.ts`), the machine is chosen for that chat and the picker closes: that is the owner's "goes to that machine". Otherwise the row is drawn as the menu draws a machine that cannot be chosen, with the same reason. When the machine's `mawsd` is older than the app (§10), the row carries the action "Update mawsd", which opens the sheet for an update.

**A5.** Picking any other row, or confirming a typed target, closes the picker and opens the sheet (§4). A start belongs to the picker that sent it: an answer that comes after that picker closed, or after it gave way to Enroll with a code…, opens nothing, and a run it started is cancelled. An update refused `no-link` closes only the picker that sent it, and only while that picker is open. Opening and listing start no process and connect to nothing (A6).

Empty states: with no alias, the group reads "No hosts in ~/.ssh/config"; with a search that matches none, "No host matches".

### 3. Which hosts, and how one is named

**A6. Listing reads files and runs nothing.** The list is the `Host` aliases of `~/.ssh/config`, in file order, following `Include` (paths relative to `~/.ssh`, `~` and globs expanded, to ssh's own depth of 16), skipping any pattern that contains `*` or `?` or starts with `!`, and listing an alias once. `Match` blocks name no alias. `known_hosts` is not read: it is often hashed and full of hosts the person never named. MAWS never writes `~/.ssh/config`. Only regular files are read: a path that is a FIFO, a device or a directory is reported unreadable without being opened, so the read can never block main.

The enumeration is a parser of MAWS's own that executes nothing, and `ssh -G` is not run for the list. `ssh -G` evaluates the whole configuration for the host it is given, and a `Match exec` line runs its command while it does; run once per row, that would start the person's commands every time the picker opened, for hosts they never picked. So a row's detail is only what can be read without running anything: the `HostName`, `User` and `Port` written literally in the block that names the alias, shown as `user@hostname` (`:port` when it is not 22), and nothing where the block writes none or writes a `%` token. The detail is a hint to recognise the row by; it decides nothing. The owner ruled this on 2026-12-01, in place of their first answer that each row show what `ssh -G` resolves (Decision Log 21).

ssh's own evaluation of the configuration runs once, after the person picks a host, as the first act of Connecting (A11). A command a `Match exec` names runs then, exactly as it would when ssh connects a moment later.

**A7.** A typed target is `[user@]host[:port]`, with an IPv6 host in brackets. Anything else is refused in the field: "Type a host as user@host or user@host:port." A target never starts with `-`, and every `ssh` call puts `--` before the destination, so no text a person types or a config names is ever read as an option.

**A8.** MAWS dials the alias itself (`ssh -- build-box`), not the `HostName` that `-G` resolved. Claude Desktop dials the resolved name, which skips the person's `Match host` blocks, and it has to tell them so; dialling the alias keeps one rule: the connection is the one `ssh build-box` makes in a terminal, but for the floor of A11. A typed target is dialled as typed, with `-p <port>` when it names one.

### 4. The sheet

One sheet shows the whole run. Its title is "Add {host}" or "Update mawsd on {host}", where {host} is the alias or the typed target as the person wrote it. It lists the steps, each with a mark (waiting, running, done, failed):

    Connecting
    Checking the machine
    Installing mawsd
    Enrolling
    Approve
    Done

A step that does not apply is not listed: a Mac target has no "Installing mawsd", and an update has no "Enrolling" or "Approve". Under the running step, one quiet line may say what is happening ("Copying to build-box… 12 of 48 MB"). The marks come from the run's status, which names each step's state itself (Interfaces 6), so a sheet opened on a run that already failed draws the failed step right without having seen what came before.

After Checking the machine, an add stops once for the person (**A9**): the sheet shows the machine's name in an editable field (§7), one sentence saying what will happen, and one button. On Linux the sentence is "MAWS installs mawsd in your home folder on {host}, then enrolls it." and the button is Install. Where nothing will be installed (a Mac that runs MAWS, or a Linux host whose `mawsd` is already this build's or one MAWS will not replace) the sentence is "{host} already runs mawsd. Nothing is installed." and the button is Enroll. Nothing is copied to the machine before that press. An update does not stop: the press on Update mawsd was the consent.

Cancel and closing the sheet end the run (§11). The sheet reopened finds the run's status again, as the enrollment sheet does.

### 5. The SSH connection

**A10.** MAWS runs the system client, `/usr/bin/ssh`, and no SSH library. The person's agent, keys, certificates, jump hosts and `Match` rules then work as they do in a terminal, which a library cannot promise. The path is fixed, not the first `ssh` on a PATH: an app should not run whatever a PATH yields, and macOS always has this one. Measured on the authoring Mac: `OpenSSH_10.5p1`.

**A11. One master per run, every command a channel through it, and a floor under the host check.**

- The master: `ssh -M -S <socket> -N -T [-p <port>] -o ControlPersist=no -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -o RemoteCommand=none -o ClearAllForwardings=yes -o ForwardAgent=no -o ForwardX11=no -o PermitLocalCommand=no -o BatchMode=no [-o ForkAfterAuthentication=no] -o StrictHostKeyChecking=<yes or ask> -o NoHostAuthenticationForLocalhost=no -o VerifyHostKeyDNS=no [-o NoHostAuthenticationForProxyCommand=no] -- <destination>`. It is the only process that may ask a question. `BatchMode=no` and `ForkAfterAuthentication=no` are forced because a configured `BatchMode yes` silences every question and a configured `ForkAfterAuthentication yes` sends the master to the background after sign-in, where the run can no longer follow it. `ForkAfterAuthentication` exists from OpenSSH 8.7, and an ssh that does not know an option refuses it; so the opening reads `ssh -V` once, through the same spawner, and passes it only from 8.7 on (an older ssh cannot be configured with it either, and a version that does not read counts as older). The floor of the whole module stays OpenSSH 8.4 (A12).
- Before the master, ssh is asked once what that very command would resolve to: the master's own argument list, every option of it but the host check's block, with `-G` added. It answers `hostname`, `port`, `user`, `proxyjump`, `stricthostkeychecking` and `userknownhostsfile`. It has to be the master's own arguments, because ssh evaluates `Match` against the command it is given: a `Match sessiontype none` block applies to a command with `-N` and not to one without, and a typed port changes what a `Match` on the port sees. Probed (Decision Log 28): for one alias, `ssh -G` said `stricthostkeychecking true` and `ssh -G -N` said `false`.
- A channel: `ssh -F /dev/null -S <socket> -o ControlMaster=no -o BatchMode=yes -o ProxyCommand=/usr/bin/false -o ForwardAgent=no -o ForwardX11=no -T -- <destination> <command>`. The guard is an absolute path, so no PATH can make it something that connects.
- **Channels fail closed.** A channel whose master is gone must fail, not connect afresh. With only `-S` and `ControlMaster=no`, ssh falls back to a new connection, which an agent's key can then sign in with no question asked. `-F /dev/null` keeps the person's configuration out of the channel, and `ProxyCommand=false` makes any connection the channel would open itself die at once. Probed (Decision Log 27): through a live master the command runs; with the master gone the guarded form exits 255, and the unguarded form runs the command on a fresh connection.
- **Nothing is forwarded.** `ForwardAgent=no` and `ForwardX11=no` are set on the master and on every channel, and `ClearAllForwardings=yes` on the master: an install on someone's server never carries this Mac's agent to it, whatever the person's configuration says for their own terminals. `RemoteCommand=none` is there because a configured `RemoteCommand` makes ssh refuse any command.
- **The floor under the host check.** Enrolling a machine and installing a daemon on it is not the place for a host check weaker than ssh's default, so for this connection the person's stricter setting is kept and a weaker one is raised. The floor is always passed to the master explicitly, never left to the configuration: `-o StrictHostKeyChecking=yes` when that evaluation says `true`, and `-o StrictHostKeyChecking=ask` for any other value (`ask`, `accept-new`, `false`, `off`). Under `yes`, ssh refuses an unknown key itself, and the run fails with `host-key-strict`. Under `ask`, an unknown key always comes to the dialog (A14). Under both, a changed key is always refused. Passing it explicitly means the master cannot come out weaker than the evaluation said, whatever a later `Match` would do. Probed (Decision Log 27): under a configured `StrictHostKeyChecking no`, ssh accepted a changed key and ran the command; with `ask` on the command line it refused it, exit 255, with no question. The configured exemptions that return before the `known_hosts` check are overridden on the master too (Decision Log 43): `NoHostAuthenticationForLocalhost=no` and `VerifyHostKeyDNS=no` always, and Apple's `NoHostAuthenticationForProxyCommand=no`, which there also covers a `ProxyJump`, only when `ssh -G` lists it, since an ssh that does not know an option refuses it.
- **A `known_hosts` that keeps nothing counts as unverified.** When every file `-G` names in `userknownhostsfile` is `/dev/null`, ssh can never recognise the host again, so nothing it "accepts" is a verification. The first-contact dialog then shows on every run and says the key will not be kept (A14).
- The floor is the destination's. A jump host on the way is checked as the person's configuration checks it: ssh starts the jump's connection itself, and command-line options do not reach it. That is sound for this purpose, because the destination's key is verified end to end through the jump, which only carries bytes.
- The socket and the askpass files live in a private directory (0700) made for the run under the system temporary directory, with short names: a Unix socket path has a limit of about 104 bytes, and ssh appends 17 characters to the control path while it connects. The directory is removed when the run ends.
- The environment is the app's, with `SSH_AUTH_SOCK` taken from the login shell's environment when the app has none (`src/shared/host/shell-env.ts`): a Dock-launched app does not inherit what a shell exports.

**A12. Questions come into a MAWS dialog through an askpass helper.** The master runs with `SSH_ASKPASS` naming the helper, `SSH_ASKPASS_REQUIRE=force`, and no terminal. The helper is two files MAWS writes into the run's directory: a small JavaScript file with no dependency, and a `/bin/sh` wrapper (0700) that runs it with this app's own binary as Node (`ELECTRON_RUN_AS_NODE=1`, as `mawsd`'s wrapper does). The helper connects to a Unix socket in the same directory, sends the question and `SSH_ASKPASS_PROMPT`, and prints the answer it is sent; with no answer it exits 1, which ssh reads as a refusal. Writing the helper at run time keeps it out of the bundle and its guards, and it runs the same under a test's plain Node. `SSH_ASKPASS_REQUIRE` needs OpenSSH 8.4 (2020). Rejected: `BatchMode=yes` with keys only, which turns a passphrase or a password into a dead end; all three reference apps relay prompts.

**A13. The kinds of question, and who is asking.** ssh gives the helper only text. Two things are read from it: the kind, and the origin, which is the host the question concerns. With a jump host in the chain, ssh asks about the jump too, through the same helper, so a dialog that named the destination for every question would attribute a jump's question to the wrong machine. Probed (Decision Log 27): through a jump, two first-contact questions arrive, each naming its own host.

The rows are tried in this order, and the first that fits rules.

| Kind | Recognised by | Origin | The dialog |
|---|---|---|---|
| `challenge` | the text starts with "(user@host) ", the envelope ssh puts around a question the server wrote; what follows the envelope is not looked at | that host | "{origin} asks:", then the server's text shown as the server's, and a hidden field |
| `notice` | `SSH_ASKPASS_PROMPT` is `none` | none | ssh's own text, shown while the helper lives (a security key waiting for a touch); no answer. Its Cancel ends the opening `cancelled` |
| `confirm` | `SSH_ASKPASS_PROMPT` is `confirm` | none | ssh's own text with Cancel and Continue |
| `host-key` | the whole text is ssh's first-contact form: it starts with "The authenticity of host '" and ends with its yes/no question | the host the text names | The first-contact dialog (A14); its answer is `yes` or `no` |
| `passphrase` | the text starts with "Enter passphrase for key '" | this Mac | "Passphrase for {key file}", marked as unlocking a key on this Mac |
| `password` | the whole text is "user@host's password: " | that host | "{origin} is asking for your password" |
| `challenge`, origin unknown | anything else | unknown | "An SSH server on the way to {host} asks:", the text as the server's, a hidden field |

The order matters for one reason: a server writes the text of its own challenges, and it must never be able to make this Mac's dialog read as one of ssh's own questions, "unlock your local key" or "trust this host". So the server's envelope is recognised first, before the body is read at all: a challenge whose body imitates the passphrase sentence or the first-contact question is still a challenge. The local forms are anchored to the start of the text, or to the whole of it, never found inside it. Anything not recognised falls to the last row, which is labelled as a server's question. A dialog whose origin is not the destination adds "It is on the way to {host}." The prefix is ssh's behaviour in the versions macOS ships; M3 records the texts of the versions it finds and M4 confirms the prefix against a real server that asks a challenge. Should a supported ssh ever ask a server's question with no prefix, it lands in the last row, which is still the server's.

A first contact, as probed on the authoring Mac (Decision Log 8), reaches the helper with `SSH_ASKPASS_PROMPT` unset and this text, and `yes` makes ssh write the person's `known_hosts`:

    The authenticity of host '[127.0.0.1]:42922 ([127.0.0.1]:42922)' can't be established.
    ED25519 key fingerprint is: SHA256:OyRSSoCKnvwe5AG3PYLJUrd8P/KPg3MOM1Yadd8OF3E
    This key is not known by any other names.
    Are you sure you want to continue connecting (yes/no/[fingerprint])?

A locked key asks "Enter passphrase for key '<path>': ". The words differ between OpenSSH versions (older ones print "fingerprint is SHA256:" with no colon after "is"), so the fingerprint and key type are read with a tolerant pattern, and a text that yields no fingerprint is shown whole.

**A14. The first-contact dialog** follows Claude Desktop's model. Title: "Connect to {origin} for the first time?". It shows the key type and the fingerprint, and the buttons Cancel and "Trust and connect". "Trust and connect" answers `yes`, and ssh itself writes `known_hosts`; MAWS never edits that file. Cancel answers `no`; the run ends and nothing was saved. Where the destination's `known_hosts` keeps nothing (A11), the dialog says so in place of "won't ask again": "Your SSH config doesn’t keep this host’s key, so MAWS asks each time." A host key that changed is never a question: ssh refuses it with no prompt (probed: exit 255, "REMOTE HOST IDENTIFICATION HAS CHANGED"), and the run fails with its own words (§12). MAWS does not offer to remove the old key: that is the person's decision to make in a terminal.

**A15.** An answer is written to the helper and also kept in main's memory until the run's connection is closed (on every end: failed, done, dropped, stopped, replaced, the app's quit), for one use, and never logged: every answer of 4 or more characters given on the run is replaced with `[an answer]` in each failure value, Technical details and log line the run writes, so remote output that echoes it carries it no further: the machine's output is parsed exactly as it was printed, and each diagnostic copy of it (the probe's, the install's) is scrubbed whole before it is clipped, each answer's JSON-escaped form replaced too; the transport's 64 KiB tail of stderr starts at a whole line, so no fragment of an answer survives a cut (Decision Log 43 to 45; a shorter one is not replaced, since replacing it would mangle ordinary words). No password or passphrase is saved, logged, or sent in any event; the command that carries it (`ssh.add.answer`) is the only place it crosses a process boundary inside the app. After the first answer to a password, passphrase or challenge on an opening, a connection failure's technical text holds only the words its pattern matched (or a fixed "ssh exited <code>"), never the server's other text, which could reflect the answer (§12). A server's later question is shown as the server's own text, whatever it contains: it is the server's to write.

**A16. What a command may look like.** The remote account's login shell is unknown (it may be fish or csh), so a remote command is one of three forms and nothing else: an absolute program path and its arguments, each in single quotes; `sh -c '<script>'` where the script contains no single quote; or `sh` with the script on stdin. A value that would need a quote inside a quote (a home directory with `'` in it) fails the check step with `unusual-home`, and so does a `!` in the home or profile path under a csh-family login shell, whose history expansion would change it even inside single quotes (Decision Log 44).

**A33. A connection that is being opened can be stopped.** Opening a session takes an abort signal. Aborting while ssh connects, or while a question waits for its answer, ends the master, closes the helper's socket and removes the run's directory; no child process, socket or directory is left. When the master exits, its process group is killed, so a `ProxyCommand` helper that ignores SIGTERM does not outlive it. A run that is cancelled during Connecting uses it. The app's quit waits for every run's teardown, an opening still in progress included, and its last step, which no time bound can cut off, synchronously kills every tracked ssh process group and removes every askpass directory.

### 6. Checking the machine

**A17.** One script, sent on stdin to `sh`, reads everything the decision needs and prints `key=value` lines. It changes nothing and runs nothing with sudo. Its facts:

- `os` and `arch` (`uname -s`, `uname -m`), `user` (`id -un`), `home`, whether the home is writable, and the free space under it;
- on Linux: the C library and its version (`getconf GNU_LIBC_VERSION`, else `ldd --version`); whether a systemd user manager answers (`systemctl --user show-environment`); the lingering state (`loginctl show-user`); and the profile an installed `mawsd.service` names, if one is installed;
- the default profile directory as `mawsd` computes it (`src/shared/daemon/profile.ts`); `wrapper`: `<profile>/mawsd/bin/mawsd` when it is an executable file; and the profile's identity file, `<profile>/machine.json`, when there is one, which names the machine's ref even where no `mawsd` runs (a profile left by an earlier install);
- on Linux, the installed release, as one of three states: none (no `current`); present with an identity (its full commit and its order, A35, from `current/package.json`, read with that release's own Node); or present with no identity that can be read (a release made before builds carried one, or a damaged `package.json`);
- whether Claude Code is there: `~/.local/bin/claude` is executable, or the login shell finds `claude`.

Then, where there is a wrapper, two commands through it: `status --json` (exit 3: not running) and `keys --json`.

**A18. What is supported.** Linux on x64 or arm64 with glibc at or above the pack's floor (§8) and a systemd user manager; and a Mac that already runs MAWS. The userland must be 64-bit too: `getconf LONG_BIT` says 64, or, where getconf says nothing, the processor's glibc loader is there (`/lib64/ld-linux-x86-64.so.2`, `/lib/ld-linux-aarch64.so.1`); an aarch64 kernel under a 32-bit userland is `unsupported`, and Technical details say why. Everything else is refused here, before anything is copied. On a Mac, MAWS installs nothing (the owner's ruling): `mawsd` there is the MAWS app itself, and copying an unsigned app bundle onto another Mac is the riskiest step with the least return until MAWS has a signed release. A Mac with no wrapper gets "Install MAWS on {host}, then try again"; a Mac whose `mawsd` does not answer gets "Open MAWS on {host}, then try again". That second case also covers a Mac nobody is logged in to, where the daemon's LaunchAgent cannot load: since nothing is installed, MAWS never meets that failure itself.

**A19. What the machine already is** decides what the run does. `keys --json` answers `{enrollment, name?, org?, ref, delegated, keyId?}`; the org side is the verified head this Mac holds, read again from the hub before any row that turns on the head not listing something is taken, since this Mac may simply be behind. The machine's ref is `status`'s, else the identity file's, else unknown; an unknown ref is listed nowhere. The rows are read in order, and the first that fits rules.

| The machine says | The org head says | The run |
|---|---|---|
| enrolled, `delegated: true`, or the head holds a certificate for its ref | | stops: `certified` |
| enrolled, `org` is not this org | | stops: `other-org` |
| enrolled in this org, with a key | lists its ref with that key | nothing to enroll: the link is recorded and the run ends "already enrolled as {name}" |
| no enrollment, or another key | lists its ref | stops: `listed-differs` |
| enrolled in this org | does not list its ref | stops: `sign-pending` when this Mac holds a signed state that lists it and has not settled; `listed-there` when the machine itself says the org lists it; otherwise `left-enrolled` |
| no enrollment (no wrapper, or `enrollment: none`) | does not list its ref | a new enrollment |

**The SSH path only ever makes a new enrollment.** It never re-enrolls a listed machine. A ref the target reports is not proof that the target is the machine the org lists under that ref: a copied profile, or a host that simply says so, reports the same ref. A re-enrollment's redemption fences the listed machine's credential at the hub and ends its streams (`reenroll` in `apps/desk-hub/src/objects/registry.ts`), before anyone has compared a key. So the fourth row is a refusal with words, and replacing a listed machine stays what it is today: the person's own act on that machine's row (Remove, or Re-enroll… with a code). Only the third row, a key that matches the listed one, is treated as that machine.

The fifth row is a machine the hub knows and this Mac's org state does not: an earlier run that stopped after the key (A34), an attempt another admin started from another Mac, a machine dropped from the org, or a state this Mac has not caught up with. The run cannot tell these apart from here, so it does not clean anything up and does not advise anything that would destroy the machine's key: a signed state listing that key may be waiting on another Mac. It says what it knows and where to look (§12).

The table is read twice when the run installs. At the check it is read with what is known then, for the name step. After the install, `keys --json` is read again, since a `mawsd` that was not running could not answer before. If the answer now stops the run or finds it already enrolled, the run ends there.

**A20.** A Linux host whose installed `mawsd.service` names another profile than the default one is refused (`other-profile`): installing would point that unit at a fresh profile and the machine would come back as a stranger. As built (M4), the rule is "refuse unless established", not an emulation of systemd: the running main process's `MAWS_USER_DATA` (from `/proc/<MainPID>/environ`) and the manager's merged `Environment` must both be the default; and a unit is refused when its load state is anything but loaded or not-found (or not-found with its file in the default place), when it has `NeedDaemonReload` other than `no`, any `EnvironmentFile=`, any drop-in of its own (listed in `DropInPaths`, or a `mawsd.service.d/*.conf` on disk in the user unit paths, which catches a first drop-in systemd 255's reload check misses), or when any of those queries fails. A loaded unit that assigns no profile at all is not established either. The same check is made again under the install lock, by the very script the probe runs (`src/shared/daemon/unit-profile.ts`, its gathering lines, reader and judge, shared so the two cannot drift; a script that fails is not established, and a user manager that does not answer is refused `no-user-manager` before anything changes), so `install --if-newer` can answer `other-profile` too (Decision Log 43). MAWS's own unit has none of them. A type-wide `service.d` drop-in, which a distribution may ship for every service, is not refused. The probe never reloads.

**A21. Claude Code is checked and never installed.** `mawsd` runs the machine's own Claude Code under that machine's own login, and a login is interactive and per machine, so an install from here would leave it half set up. When it is missing, the name step and Done carry a note: "Claude Code isn’t installed on {host}" with the command to run there, `curl -fsSL https://claude.ai/install.sh | bash`, and Copy. The enrollment goes ahead: `mawsd` works without it until a session starts. The lookup through the login shell is held to 10 s in its own process group, which it ends whole; a lookup that does not finish reads as unknown, which shows no note (the run's log says why, and a failed run's Technical details say "couldn’t tell whether Claude Code is installed"), never as not installed. M6 checks that command against Anthropic's install page before it lands and uses the page's if they differ.

### 7. The name

**A22.** The name field is prefilled and stays editable until the press. For an alias, the prefill is the alias with every character outside `[A-Za-z0-9._-]` replaced by `-`, leading characters that are not a letter or digit dropped, cut to 63. For a typed target it is the host's first DNS label, and empty for an IP address. A result that is empty, `hub` or `legacy` leaves the field empty. The alias is the name the person already uses for the machine, and the name is bound to the machine for the life of the org, so the person confirms it.

The field is locked, with the reason under it, when the org already fixes the name: a ref the org's `machineNames` binds keeps its bound name. While the field is open, the same refusals `org.enroll.start` gives are shown under it as the person types and hold the button: the name's shape, a name a listed machine has, a name under a delegation's prefix (`ORG.enrollRefusals` in `src/renderer/src/settings-tab/copy.ts`). They are judged by one function that the start uses too, so the field and the start cannot disagree (Interfaces, `Enrollment.checkName`). Whether this Mac may enroll at all is a separate question, asked before anything connects (§11).

### 8. Installing mawsd on Linux

**A23. This Mac uploads a pack of its own build.** CI builds a pack for linux-x64 and linux-arm64 for every push to master, with node-pty compiled there. The app fetches the pack whose commit is its own, checks its sha256, streams it over the SSH connection, and `mawsd install` runs from it. The target then needs only SSH, a systemd user manager and outbound HTTPS to the hub: no Node, no pnpm, no compiler, no sudo, and no copy of this repository. It also keeps the machine on the app's exact build. Rejected: building on the target as `devenv/setup.sh` does, which needs all of those; and the target downloading the pack itself, which needs the target to reach the download host and is worth adding only if uploads prove slow. This changes where node-pty is built, which P5 O2's Decision 19 fixed at "at install"; the amendment is drafted below.

**A24. Where packs live, and what pins one.** GitHub Releases of this repository, one prerelease per UTC day, tagged `mawsd-packs-<YYYY-MM-DD>` by the commit's committer date, with nothing pruned. A pack is pinned by its full commit hash, all 40 hex digits: an 8-digit prefix names a commit only by luck, and the pack is code this Mac will run on someone's server. For a commit there are three assets:

- `mawsd-<sha>-linux-x64.tar.gz` and `mawsd-<sha>-linux-arm64.tar.gz`, each one top-level directory, the pack;
- `mawsd-<sha>.json`, the manifest (Interfaces 1), uploaded last, so its presence means the set is whole.

The app's build carries its own full commit and commit time (A35). It computes the tag and the names from them, fetches `https://github.com/SSFSKIM/MAWS/releases/download/<tag>/<asset>` with no API call and no token, and refuses a manifest whose `commit` is not its own. The cache on this Mac is keyed by the full commit too.

**A set, once whole, is never replaced.** Builds are not reproducible, so a second build of a commit yields other bytes; replacing a published set would change what an already-fetched manifest means. Publication is serialized per commit. A run that finds the commit's manifest verifies the set against it and publishes nothing. A run that finds archives and no manifest is looking at an upload that stopped half way: it removes those archives, which no manifest ever vouched for, and uploads its own set, manifest last. So a rerun recovers a broken upload and can never delete a verified one. As built (M2), a deletion needs a release that one API response lists whole (under 100 assets and no next link), in two listings, the second after the manifest's download URL was asked; that URL can only veto a deletion, since GitHub can serve a stale 404 for a minute to a URL asked before its asset existed. A day's release past one page that holds a half upload fails its run loudly and deletes nothing; an operator confirms the manifest's absence by the API, never by a public 404, and clears it by hand.

Why a release and not a workflow artifact: an artifact is found only through the API, which is rate-limited without a token; it expires within 90 days; and whether its download works without a token is not something GitHub's documentation settles. A release asset is one HTTPS GET at a URL the app can compute, and it does not expire. Why a release per day: GitHub caps a release at 1,000 assets, and master takes about 20 commits a day (590 first-parent commits in the 30 days before the pin), so one rolling release would fill in under three weeks and a release per month in under two. A release per commit would work too and would add about twenty tags a day to a repository that has none; a day's release adds one (Decision Log 11).

**A25. What the checksum is for.** The manifest's sha256 guards the download and the cache on this Mac against a damaged or cut-short file. It is not a second root of trust: the manifest comes from the same release as the pack. The trust is in this repository's release over TLS, the same trust the app's own source has. Signed provenance (an artifact attestation the app verifies) is on the backlog; it needs a verifier in the app.

**A26. The floor.** A pack runs where its binaries load: the pinned Node and node-pty's addon each need the glibc they were built against. CI builds node-pty on the oldest glibc it can (the aim is 2.28, the pinned Node's own floor), reads the highest `GLIBC_` version either binary asks for, and writes it into the manifest as `glibc`. The check step compares the machine's glibc with that number, so the refusal is exact ("{host} has glibc 2.27; mawsd needs 2.28 or newer") and no constant in the app goes stale. A musl system is refused. Acceptance holds the floor at 2.31 or lower, which covers Ubuntu 20.04 and Debian 11.

**A27. The install, in order.** Nothing here runs sudo, ever.

1. The pack is fetched if this Mac does not hold it: the manifest, then the archive into `<userData>/mawsd-packs/<sha>/`, checked against the manifest's sha256 and size at every use. Packs of other commits are removed.
2. The check's free space is compared with what the manifest says the pack needs (the archive plus twice its unpacked size).
3. The archive is streamed on a channel's stdin into a directory made for this upload alone, `~/.local/share/maws/mawsd/upload/<32 random hex>/` (0700), and unpacked there. Two Macs installing at once never share a directory, and a run removes only its own. It is beside the releases, not in `/tmp`, which may forbid running programs.
4. `mawsd install --json --unprivileged --if-newer` runs from the unpacked pack with the pack's own Node, naming the checked profile and the canonical label on its command line (`--profile <checked> --label dev.maws.mawsd`) with `MAWS_USER_DATA` and `MAWS_MAWSD_LABEL` unset, so nothing in the login's environment picks another; an answer that is a success with no release is refused. Under a lock on the machine (below) it compares this pack with the installed release, copies the release, points `current` at it, writes the wrapper and the systemd user unit, starts it and turns lingering on (`src/mawsd/install.ts`). The upload directory is removed whatever the outcome.
5. MAWS waits, up to 30 s, until the wrapper's `status --json` answers with this build's commit.

**The order is decided on the machine, under a lock.** What this Mac read at the check can be stale by the time it installs: another Mac may have installed in between. So an install that can change the Linux `current` release takes a lock file beside the releases and holds it from the comparison to the end of activation, including the rollback of a failed one. That is every install of a pack on Linux, flagged or not, so `devenv/setup.sh` and a rollback by hand are serialized with it. It is no other install: a Mac's `mawsd install`, which the packaged app runs at every start (`startPackaged` in `src/main/hosts/daemon.ts`) and which has no release to change, takes no lock, and stock macOS has no `flock` to take one with.

With `--if-newer` the install compares the pack with the installed release while it holds the lock, in this order:

1. no installed release: it installs;
2. the installed release has the pack's full commit: nothing changes, and the unit is made sure to run: a unit that runs, enabled or not, is enabled and restarted unless this apply started it fresh (the apply reports whether it started a fresh process, apart from its change label, so a unit is never restarted twice), so a daemon still running an older release after an interrupted flip comes up on this one. This comes first, before anything is asked of an order, so two builds of one commit are the same whether or not either has an order;
3. the installed release has no identity that can be read: it refuses `unknown-release` and changes nothing. A release made before builds carried an identity is one of these (the pack script at the pin writes no full commit and no order, `scripts/mawsd-pack.mjs`), and so is one whose `package.json` is damaged. It is not taken for older, and it is not taken for absent;
4. both have an order: a newer installed release refuses `newer`; an older one is replaced;
5. anything else refuses `incomparable`.

Without `--if-newer` an install replaces as it does today.

A release with no identity has a way forward that MAWS can name: such a release was built on the machine from a checkout, so updating that checkout and running `devenv/setup.sh` there once installs a release that carries an identity, and from then on MAWS can update it. An add onto such a host does not need it: when its `mawsd` runs, the run enrolls it as it is.

**No sudo.** Today the systemd unit's lingering step tries `loginctl enable-linger`, then `sudo -n loginctl enable-linger` (`src/mawsd/units/systemd.ts`). An app that signs in to someone's server must not find out whether it has root there by trying. `--unprivileged` skips the sudo attempt. Lingering is asked first, before the unit is reloaded, enabled or restarted (Decision Log 43): when the unprivileged call fails, the install answers `linger` with the user's name, no unit was started, a changed unit file is put back, `current` is where it was (a first install leaves no unit file and no `current`), and the sheet gives the one command to run there. The next run completes the install.

`--json` makes every outcome one object on stdout, a refusal included (Interfaces 2), so MAWS reads a reason and never a sentence. An install is idempotent, as `mawsd install` is: the same release copies nothing, and a failure after `current` moved puts it back. No user manager: `install` exits 2, but the check step has already refused such a host, because `install` on one still copies the release and writes the wrapper (Decision Log 4).

The Linux render runtime (artifact rendering on the machine) is not installed. It stays `mawsd render install` on the machine, which needs sudo.

### 9. Enrolling

**A28. The code travels on stdin and nowhere else.** At the Enrolling step main starts the enrollment (`Enrollment.start`, a new machine's, owned by the SSH path, A36) and writes the code it answers to the stdin of one channel running `'<wrapper>' enroll --name '<name>' --json`. `mawsd enroll` reads its code from stdin when it has no terminal and refuses it as an argument (`src/mawsd/cli.ts`). The code is never in an argument, a log line, a status or an event, and the renderer never receives it: on this path the sheet's "Shown once, here only" step does not exist.

The command runs without `--wait`: a waiting `enroll` would hold the machine's side open until the approval, and MAWS needs the machine's keys before the approval. It returns once the machine has redeemed the code and posted its key: exit 4, "enrolled with the hub but not yet listed", which is the expected answer here.

**The command's deadline is the work's, not ten seconds.** Without `--wait`, the command line gives its request to the daemon the default 10 s (`REQUEST_TIMEOUT_MS` in `src/mawsd/machine-client.ts`), while the endpoint may spend 60 s on the redemption and 90 s waiting for Access to admit the fresh credential (`REDEEM_BUDGET_MS` in `src/endpoint/enroll.ts`, `ADMIT_MS` in `src/endpoint/hub-http.ts`). The command line would report a timeout while the enrollment went on to succeed. Two things answer that. In this build, `enroll`'s request deadline is the redemption's and the admission's budgets plus the default, with the seconds of `--wait` added on top, so the wait for the org's listing and the deadline of the work are separate things. And because a Mac target may run an older MAWS whose command line still gives up at 10 s, the run never takes that command's result as the last word: exit 0 or 4 goes on; a refusal it recognises fails with its reason; anything else, a timeout included, is reconciled by reading `'<wrapper>' keys --json` every 3 s until 200 s after the code was written. The machine's own account of itself, enrolled with a key, is then the proof that the work finished, and the run goes on; if it never says so, the run fails with `enroll`.

**A29. MAWS compares the keys itself.** When the hub shows the posted key, the app's enrollment freezes it as the candidate, as today (its MAC is checked under the code's secret, which already catches a hub that swaps the key). MAWS then reads `'<wrapper>' keys --json` over the same connection and compares three values with the candidate's: the name (without regard to case, as the org compares names), the ref and the key id. SSH is a channel that does not pass through the hub, so this is a stronger check than a person reading base64url aloud. A mismatch ends the run and nothing is signed. If no candidate appears within 60 s of the machine's answer, or no key was read from the machine (no answer, or none with a key id), the run fails with `no-key`; `keys-mismatch` is only a key read that differs.

**A30. Then the confirmation and Touch ID, and no button of the sheet's before them.** On a match the sheet shows "Keys match" with the three values and main starts the approval at once (`Enrollment.approve`). The signer asks as it asks for every org signature: the step-up confirmation shows what is about to be signed, with Continue and Cancel, and Touch ID follows Continue. That Continue is the one explicit press before Touch ID. The sheet adds no Approve button in front of it: a second press would ask the same question twice. If the person cancels the confirmation or Touch ID, the step stays at Approve and the sheet then offers "Approve…", which opens the same confirmation again. Once the keys have matched, the connection is no longer needed for the approval: if it drops, the approval goes on. After a successful sign, MAWS runs `'<wrapper>' endpoint sync --json` so the machine reads the new state now and not at its next periodic read; a sync that fails or cannot run does not fail the run, and Done then adds "It connects when it next reads the org." Done records the link (§10) and closes the connection.

**A34. A run that stops after the code says only what it knows, and removes nothing.** As soon as the machine redeems the code, the hub holds a row for it under its name, and that row becomes active when the machine posts its key (`resolve` in `apps/desk-hub/src/objects/registry.ts`), whether or not anyone ever signs. A second new enrollment under that name is then refused by the hub (`409 name-taken`). This is so today for the enrollment sheet as well.

MAWS does not undo it, and it does not tell the person to. An undo would have to destroy the machine's new key and delete the hub's row, and each of those can go wrong in a way that is worse than the lock: the signer can have kept a signed state that lists that very key and report a hub error all the same (`src/main/org/signer.ts`: once the proposal is in its slot it is durable, and the post's failure answers `ok: false`); the key can be destroyed and the row's deletion then time out, which strands the name with nothing left to finish it; and a row found by name or ref can be another admin's attempt, or one this Mac is behind on. The right place is the hub, which knows which attempt made which row; that is a backlog ticket ("Abort and reconcile an enrollment at the hub"), and until it lands the name lock is the gap it always was. For the same reason no words of the app prescribe `mawsd endpoint unenroll`, or anything else that destroys a key, because something is absent on this Mac: absence here is not proof.

**What a stopped run may say is decided by evidence, not by what is missing.** Two things about the signer make a simple reading wrong. An empty pending slot does not mean nothing was signed: the signer clears its slot when the held chain adopts the state (`refresh` in `src/main/org/signer.ts`), so a signed and settled state leaves the slot empty too. And a slot that holds the state does not mean it will settle by itself: it can be a fork, which needs the person (the signer's `pending-fork`). So when a run ends after the code was written, it first joins any approval still in flight, waiting for its answer, and then classifies the exact candidate, by its ref and key, against both the verified head, read again, and the slot:

| What is found | The run ends | It says |
|---|---|---|
| the verified head lists the candidate's key | done (added) | "Added {name}.", whatever the approval answered |
| the slot holds a state that lists it, and the signer has not judged it a fork | done (pending) | "Signed. The hub hasn’t confirmed it yet." "It settles by itself; Settings › Org shows it as pending." The case is read from what the signer records, which is what Settings › Org draws: when hub use is blocked (an Access end or a 403 denial, or the slot held unsent), the second sentence is only "Settings › Org shows it as pending."; when the slot records a refusal from the hub (any but the signer's own lost race, a 503 or a 429 included, which the page draws as refused), it is "Settings › Org shows why the hub refused it." |
| the slot holds a state that lists it, and the signer judged it a fork | failed, left `signed-fork` | "Signed, but the hub holds another state at that version." "Settle or discard it under Settings › Org." |
| neither, and the signer proved it stopped before its durable write, or was never asked | failed, left `unsigned` | "{host} is enrolled with the hub as {name}, but it isn’t in your org. Nothing was signed." "The hub keeps {name} for this attempt, and MAWS can’t clear it yet." |
| neither, and no such proof | failed, left `unsure` | "MAWS can’t tell whether {name} was signed in." "Check Settings › Org on this Mac: it is there, pending, or neither." |
| the code was written, and nothing yet shows the machine redeemed it | failed, left `unknown` | "MAWS can’t tell how far {host} got." "Pick it again: the check will say." |

"Nothing was signed" is said in one case only: the signer was never asked for this candidate (a mismatch, a Cancel before the approval), or its answer carries the proof that it stopped before the durable write (Interfaces 6, `kept: false`). The last row is what a Cancel right after the code leaves: the run does not claim the hub took the name, because it has not seen that. Evidence that the machine redeemed is its own `keys --json` showing an enrollment, or the candidate appearing at the hub. A Cancel pressed after the code was written ends the run in one of these states, and the sheet stays until it is closed, so the words are read. When the app quit instead, the next pick of that host meets the fifth row of A19.

**A36. An enrollment belongs to the path that started it.** There is one enrollment at a time in main, and two surfaces that can start one: the sheet and the SSH run. Without a rule, the sheet could take up and approve an SSH run's enrollment before its keys were compared, and either could cancel the other's. So each enrollment generation carries its owner, `sheet` or `ssh`, set at its start and published in the status. Main enforces it, not the windows:

- `org.enroll.approve` and `org.enroll.cancel` act on a `sheet` generation only; for an `ssh` one they answer as for a generation that is not theirs, and nothing is signed or cancelled.
- The SSH run approves only its own generation, and only after it recorded the match for the very candidate being approved; an approval asked for before that is refused inside the enrollment itself.
- The SSH run cancels through the scoped cancel (`cancelRun`: its own generation, or its own start still minting), never through the enrollment's global `cancel()`, which stays the org session's own (a sign-out, a close).
- An SSH run whose start is refused because another enrollment is under way, or that is cancelled while it waits, touches nothing of that other enrollment: its code, its candidate and its generation stand.
- A Discard on the Org page of a signed state that lists an `ssh` generation's candidate retires that generation, so the enrollment is not held until it expires.
- The enrollment sheet takes up only a `sheet` enrollment (`EnrollNewMachine`'s follow, and the Org page's "Show…"); for an `ssh` one, "Show…" opens the SSH sheet.

### 10. Updates and the link

**A32. The link.** `<userData>/ssh-machines.json` (version 1) holds, per machine ref: the alias or the typed target, the platform and architecture, and the identity of the `mawsd` last seen there with how it compared and which app build it was compared with. It is written when a run ends with the machine enrolled or already enrolled, and when an update ends, whatever its end. It is this Mac's memory only: it holds no secret and is not shared with the org. An entry whose ref the org no longer lists is dropped at the next read. It is what makes a row read "Enrolled as {name}" and what tells an update where to connect.

**A35. What orders two builds.** Not time. Two commits of master, `4348b94e4` and `b88a4a959`, carry the same committer second, and a rebuild or a clock can do the same again. A build's identity is its full commit and, where it has one, its place on master:

- `sha`: the full commit hash.
- `order`: the number of first-parent commits up to it (`git rev-list --first-parent --count`), for a commit that is on the first-parent chain of `origin/master` when it is built; null for every other build. A pack built from a `packs/**` branch that is not on master, a local build off master's chain, a shallow clone and a tree with no git have no order. Only master's line orders anything: a count on any other ref would look comparable and mean nothing.

Two identities compare as: the same `sha`, **same**, checked first and whatever their orders; both with an order and different counts, **older** or **newer**; anything else, **incomparable**. That includes two different commits with the same count, which cannot happen on one first-parent chain and is therefore refused, not guessed at. An incomparable build is reported as that and is never taken for older: MAWS does not replace what it cannot order. The app's build and every pack carry the identity (Interfaces 3); the installed release's is read from its `package.json`.

**Updates are on demand** (the owner's ruling). Nothing connects to a machine unless the person asks. A newer app works with an older `mawsd`, less what the older one does not offer (the capability lists of `src/endpoint/capabilities.ts`), so an update can be offered and never forced; and a silent SSH session to every server a person owns at each launch is a cost in trust that a button avoids.

"Update mawsd" is offered for a machine when all of these hold: it has a link; the link says Linux; its connection is up and the build its endpoint named in the handshake is not this app's; and the link does not record that very build as newer than this very app build, or as one this app build cannot order. A record made by another build of the app says nothing to this one: after the app is updated, what an older app could not replace is looked at again. It shows in two places: on the alias's row in the picker, and as a visible action on the machine's row under Settings › Org › Machines. A Mac is never offered it, because its `mawsd` is its own MAWS app. A machine added through a delegation is never offered it, because its delegation's tooling owns its install.

An update runs Connecting, Checking the machine, Installing mawsd, Done. The check makes two more comparisons. The machine's ref must be the link's, or the run fails with `other-machine`: the address now leads somewhere else. And the installed build is compared with the app's: the same commit, read from the running daemon's own `status` over this connection, ends "mawsd on {host} is up to date" (a `current` that names it while the daemon still runs another is completed and restarted, not reported current); a newer one ends `newer`, one that cannot be ordered ends `incomparable`, and one with no readable identity ends `unknown-release`, and none of them installs anything; an older one is replaced. That comparison is this Mac's early answer; the one that decides is made again on the machine under the install's lock (A27), so two Macs at different builds cannot take turns replacing each other's install, even at the same moment. The identity travels over SSH only, so the mark can show once for a machine that turns out to be newer, until a check records it.

A machine enrolled with a code has no link. Picking its alias in the picker finds it already enrolled (A19, the third row), records the link, and from then on it is offered updates like any other.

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
| checking | the machine is already enrolled with the listed key | done (already) |
| checking | the facts refuse (A18, A19, A20) | failed, with the reason |
| checking | an update: same commit | done (current) |
| checking | an update: older | installing |
| checking | an update: newer, not orderable, or of no readable identity | failed `newer`, `incomparable` or `unknown-release`; the link records it, with the app build it was compared with |
| ready | Install or Enroll pressed, the name admitted | installing, or enrolling when nothing is installed |
| installing | the install answers, `status` answers with this build, and the keys read again leave the decision as it was | enrolling, or done (updated) for an update |
| installing | the install refuses (`newer`, `incomparable`, `unknown-release`) | for an add whose `mawsd` runs, enrolling with what is installed; otherwise failed with that reason |
| installing | the keys read again stop the run (A19) | done (already), or failed with the reason |
| enrolling | this Mac may no longer enroll, the name is refused, or the start is refused | failed, with the org's reason; nothing was written to the machine |
| enrolling | the machine's `enroll` is refused, or never shows an enrollment | failed, with the reason, and A34's words for what is known |
| enrolling | no key shows, or the keys differ | failed `no-key` or `keys-mismatch`; the enrollment cancelled by its own generation; A34's words for what is known |
| enrolling | the keys match | approving, the match recorded |
| approving | signed and settled | done, after the sync attempt |
| approving | the confirmation or Touch ID cancelled | approving, "Approve…" offered |
| approving | any other answer | the candidate is classified against the verified head and the slot (A34): done (added), done (pending), or failed with what is known |
| any step before approving | the connection drops | failed `connection-lost` |
| approving | the connection drops | approving: the approval does not need it |
| installing | Cancel or the sheet's close | failed `install-stopped`; the sheet stays until it is closed again |
| any other step before the code is written | Cancel, the sheet closed, the sign-in ended, the app quitting | the run is dropped |
| enrolling, once the code is written | Cancel or the sheet's close | failed `stopped`, with A34's words for what is known; the sheet stays until it is closed again |
| approving | Cancel or the sheet's close | an approval in flight is joined, then the candidate is classified (A34): done, or failed `stopped` with what is known |

**A Cancel during Installing does not undo it.** OpenSSH does not signal a remote command without a terminal when its channel closes, so an install that has started on the machine can run on after the person cancelled. It is this build's pack, installed under the machine's lock with `--if-newer`, and idempotent, so letting it finish is safer than killing it between steps; the lock's wait is bounded, so an install blocked behind another cannot activate long after. What the person sees says so: the run ends `install-stopped`, never with words that say or imply nothing was installed. The next pick of that host finds it ("{host} already runs mawsd. Nothing is installed.") and only enrolls.

Every continuation of an awaited step applies only if the run is still the current one and still at the step that started it, as `src/main/org/enroll.ts` guards its own (`live`). A run that ends, however it ends, cancels its own enrollment generation unless the classification of A34 found its candidate signed, then closes the master and removes the run's directory; it unenrolls nothing and deletes nothing at the hub. A failed run holds no connection. It stays on the sheet with its failure until the person closes it or presses Try again, which starts a new run for the same host.

**Whether this Mac may enroll is asked before anything connects, and apart from the name.** A start of an add first asks one question that names no machine: is this Mac signed in, is its member an admin, can it sign, is the hub's sign-in standing, is no other enrollment or org attempt running, and does it hold no signed state that has not settled. A refusal there is `org.enroll.start`'s own, in its words, and no `ssh` process is started. The name is judged later, at the name step, by its own function. So a target that yields no name to prefill, an IP address, is not refused for its empty name: it connects, is checked, and reaches the name step with an empty field. Both questions are asked again at the Enrolling step, before the code is minted, since minutes may have passed. An update asks nothing of the org: it changes no org state, and whoever can sign in to the machine could install there anyway.

### 12. Failures

Each failure has its own words, in Claude Desktop's pattern: a title, one fix, and "Technical details". The words follow the word cut (`docs/doperpowers/specs/2026-11-16-word-cut-design.md`): they name what failed and the one thing to do, and nothing else is on the sheet at rest.

**What Technical details may hold.** For a step that carries no secret (the connection, the check, the install), it holds the last lines the failing program printed; for the connection, only until an answer was given (A15). Where nothing was printed (a cancelled question, a refusal at the check, `install-stopped`), main composes a bounded line from fields alone, the reason and the step, so every failure carries Technical details (Acceptance 14). For the step that carries the code, it holds nothing the machine printed. The machine controls what `enroll` writes to its stdout and stderr and can echo the code it was just given into either, and anything shown, logged or sent from there would carry it. So that step's output is never stored, logged, sent or shown raw. It is reduced, in main, to a few bounded and validated fields: the exit code; for a refusal, an HTTP status of three digits and an error word of lower-case letters, digits and hyphens, read by anchored patterns; for a JSON answer, only the fields a strict schema admits, each held to its own grammar (a machine name, a ref, a key id, an enrollment state). The details are then composed here from those fields ("mawsd enroll exited 1 · the hub answered 409 name-taken"). The same reduction applies to `keys --json` and `endpoint sync --json` read after the code was written. Nothing written to a program's stdin is ever in any details.

| Reason | When | Title | Fix |
|---|---|---|---|
| `no-such-host` | ssh: "Could not resolve hostname" | Can’t find {host} | Check the name, or connect to your VPN if it’s an internal one. |
| `unreachable` | ssh: timed out, no route, network unreachable | Can’t reach {host} | Check that it’s on and that your network or VPN reaches it. |
| `refused-port` | ssh: "Connection refused" | {host} isn’t accepting SSH connections | Check that an SSH server runs there, and the port. |
| `auth` | ssh: "Permission denied" | {host} didn’t accept your sign-in | Check the user name, and that your key is in authorized_keys there. |
| `host-key-refused` | Cancel at the first-contact dialog | {origin} wasn’t trusted | Nothing was connected or saved. |
| `host-key-changed` | ssh: "HOST IDENTIFICATION HAS CHANGED" | {host}’s host key has changed | If you expected this, remove the old key with ssh-keygen -f '{file}' -R '{hostname}', then try again. If not, don’t connect. (`{hostname}` and `{file}` are what ssh printed, its "Host key for …" and "Offending … key in FILE:LINE", each one quoted shell word.) Where ssh did not name both, no command is guessed: "If you expected this, remove the old key from your known_hosts, then try again. If not, don’t connect." (ux-wave's ruling, 2026-12-02) |
| `host-key-strict` | an unknown key under the person's `StrictHostKeyChecking yes` | {host}’s key isn’t in your known_hosts | Your SSH config refuses hosts it doesn’t know. Connect to it once in a terminal, then try again. |
| `cancelled` | Cancel at any other question | Sign-in cancelled | Nothing was installed. |
| `connection-lost` | the master ends mid-run, a channel finds it gone, the check does not finish within 60 s, or ssh fails any other way | The connection to {host} closed | Try again. |
| `unsupported` | another OS or processor | {host} isn’t supported | mawsd runs on Linux (x64 or arm64) and on a Mac with MAWS. {host} is {os} {arch}. |
| `old-glibc` | glibc below the pack's floor, or musl | {host}’s Linux is too old for mawsd | It has glibc {found}; mawsd needs {floor} or newer. (musl: "It uses musl, which mawsd doesn’t support.") |
| `no-user-manager` | no systemd user manager | {host} can’t keep mawsd running | mawsd needs systemd’s user services, which a container usually doesn’t have. |
| `other-profile` | A20 | {host} runs mawsd under another profile | Uninstall that one there (mawsd uninstall), then try again. |
| `unusual-home` | A16: a home or profile path with a single quote, a line break, a CR or a NUL, or a `!` under a csh-family login shell | MAWS can’t install in your home folder on {host} | Its path has a character the shell there would misread. Enroll with a code. |
| `no-room` | free space under the home | {host} has no room for mawsd | It needs {n} MB free in your home folder there. |
| `mac-no-maws` | a Mac with no wrapper | Install MAWS on {host}, then try again | (none) |
| `mac-not-running` | a Mac whose `mawsd` does not answer | Open MAWS on {host}, then try again | (none) |
| `certified` | A19 | {name} is already a machine here | It was added through a delegation, which also re-enrolls it. |
| `other-org` | A19 | {host} belongs to another org | It is enrolled in {org}. It has to leave that org first, from a Mac signed in there. |
| `listed-differs` | A19, the fourth row | {name} is in your org with another key | If {host} is that machine, remove {name} under Settings › Org › Machines, then add it again. |
| `left-enrolled` | A19, the fifth row | {host} is enrolled with the hub as {name}, but your org doesn’t list it | An earlier attempt to add it didn’t finish. If it was started on another Mac, look under Settings › Org there. MAWS can’t clear an unfinished attempt yet. |
| `listed-there` | A19, the fifth row, the machine saying the org lists it | {host} says it is in your org as {name}, but this Mac doesn’t see it | This Mac’s copy of the org may be behind. Check Settings › Org, then try again. |
| `sign-pending` | A19, the fifth row; and a start while a signed state waits | A signed change is still waiting for the hub | It settles by itself; Settings › Org shows it as pending. Then try again. |
| `other-machine` | an update whose ref differs | {host} is no longer {name} | The machine at this address has another identity. Add it as a new machine. |
| `newer` | an update onto a newer `mawsd` | mawsd on {host} is newer than this app | Update MAWS on this Mac. |
| `incomparable` | an update onto a build that cannot be ordered against the app's | mawsd on {host} is a build MAWS can’t compare with this app | Nothing was changed. Update it from the Mac that installed it. |
| `unknown-release` | the installed release has no identity that can be read | mawsd on {host} was installed before MAWS could compare builds | Nothing was changed. It was built there from a checkout: update that checkout and run devenv/setup.sh on {host} once. |
| `no-pack` | the manifest is not there, or the app's build names no commit | This build of MAWS has no mawsd for Linux | Update MAWS, then try again. |
| `download` | the fetch fails | Couldn’t download mawsd | Check this Mac’s internet connection, then try again. |
| `damaged` | the sha256, the size or the manifest's commit differs | The mawsd download was damaged | Try again. |
| `copy` | the upload or the unpack fails, or 60 s pass without a byte copied | Copying mawsd to {host} didn’t finish | Check the connection, then try again. |
| `linger` | A27 | mawsd would stop when you log out of {host} | On {host}, run sudo loginctl enable-linger {user}, then try again. (Only for a `{user}` that is one shell word, `^[A-Za-z_][A-Za-z0-9._-]{0,31}$`; otherwise the card has its title alone.) |
| `install` | `mawsd install` fails any other way, or does not answer within 240 s of the last byte copied | mawsd couldn’t be installed on {host} | Try again. |
| `not-started` | no `status` within 30 s | mawsd didn’t start on {host} | Try again. |
| `hub-unreachable` | `enroll` cannot reach the hub | {host} can’t reach the hub | It needs outbound HTTPS to {hub}. |
| `hub-name-taken` | `enroll`: the hub answers `name-taken` | The hub already has a machine named {name} | Choose another name. |
| `hub-refused` | `enroll`: the hub refuses any other way | The hub refused {host} | Try again. |
| `enroll` | `enroll` fails any other way, or never shows an enrollment | {host} couldn’t be enrolled | Try again. |
| `no-key` | A29: no key shown, or none read from the machine | MAWS couldn’t check {host}’s key (ux-wave's ruling, 2026-12-02; Technical details name which side showed none) | Try again. |
| `keys-mismatch` | A29 | The keys don’t match | The key the hub shows isn’t the one on {host}. Nothing was signed. If it happens again, don’t add this machine. |
| `install-stopped` | Cancel or the sheet's close during Installing | Stopped | mawsd may still finish installing on {host}. Pick {host} again to enroll it. |
| `stopped` | Cancel after the code was written | Stopped | (A34's words for what is known) |

A failure after the code was written carries, under its fix, A34's words for what is known. The enrollment's own ends keep their words: `expired`, `not-yours`, `unknown-enrollment`, `key-changed` and `machine-names` read as `ORG.enrollProblems` says them, a refused start as `ORG.enrollRefusals`, and a refused sign as `ORG.signReasons`. A password that was not accepted is not a failure: ssh asks again, and the dialog then reads "That password wasn’t accepted." above the field (a passphrase: "That passphrase wasn’t accepted.").

### 13. The other words

Exact strings are decisions here because the owner reads them. They live in one file (Interfaces 8) and use the app's typographic apostrophe and ellipsis.

- The picker: "Add a machine"; "Search hosts…"; "SSH Config"; "Enrolled as {name}"; for a linked machine the machine menu does not list because it is not up, "Not connected" in the reason slot greyed rows use (ux-wave's ruling, 2026-12-01: a dimmed row with no words carries its state by colour alone); "Update mawsd"; "No hosts in ~/.ssh/config"; "No host matches"; "+ Connect to SSH Host…"; the typed field's placeholder "user@host"; "Enroll with a code…"; "~/.ssh/config couldn’t be read."
- The sheet's steps, as in §4. Quiet lines: "Downloading mawsd… {a} of {b} MB"; "Copying to {host}… {a} of {b} MB"; "Installing…".
- The name step: the label "Name" and its note (`ORG.machineName`, `ORG.enrollNameNote`, as they read today); the two sentences of A9; the buttons Install and Enroll.
- The keys: "Keys match", over Name, Ref and Key id (`ORG.enrollFields`). Beside a pending approval, `ORG.pairDurable`, as today.
- The ends: "Added {name}."; "{host} is already enrolled as {name}."; "mawsd on {host} is up to date."; "Updated mawsd on {host}."; after a failed sync, "It connects when it next reads the org."; and the sentences of A34's table.
- The questions: "Connect to {origin} for the first time?" with "MAWS hasn’t connected to this machine before. If this is the fingerprint you expect, ssh adds it to your known_hosts and won’t ask again." (or, where nothing is kept, "Your SSH config doesn’t keep this host’s key, so MAWS asks each time."), then "To check, run on that machine: ssh-keygen -lf /etc/ssh/ssh_host_{type}_key.pub", and Cancel and "Trust and connect". "{origin} is asking for your password" and "Passphrase for {key file}", each with "MAWS doesn’t save it." and Cancel and Connect; the passphrase also "This unlocks a key on this Mac."; asked again, "That password wasn’t accepted." or "That passphrase wasn’t accepted." "{origin} asks:" and "An SSH server on the way to {host} asks:", each over the server's text and "From the server". "It is on the way to {host}."
- Buttons: Cancel, Close, Done, Try again, Approve…, Continue, Copy.
- A failed `ssh.*` call in these dialogs: "MAWS couldn’t do that. Try again.", under the control that sent it (ux-wave's ruling, 2026-12-01, in the app's own voice).
- "Technical details".

### 14. Not in this work

- A request a non-admin sends for an admin to approve (A2): backlog, "Ask an admin to add a machine".
- Cleaning up an enrollment that stopped after the key (A34): backlog, "Abort and reconcile an enrollment at the hub". It closes the same gap for the enrollment sheet.
- Re-enrolling a listed machine over SSH (A19). It stays the machine row's Re-enroll… with a code.
- Installing or updating MAWS on a Mac target (A18); it belongs with the signed release (C12's deferred milestones).
- Installing Claude Code (A21) or the Linux render runtime (A27).
- Background or automatic updates (§10).
- Windows hosts: `mawsd` has no unit manager there.
- Verified provenance of packs (A25) and pruning old days' releases (A24): backlog.
- Raising the host check of a jump host on the way (A11): it follows the person's configuration.
- Any dependency on devcloud. MAWS is general at its base (D-5); from devcloud it takes patterns only (every payload on stdin, a check that refuses before it touches anything, a bounded connect).
- Sessions over SSH. A machine is reached over SSH once, to install and enroll; from then on it is reached through the hub and the tailnet like any other.

## Acceptance

The work closes when all of these hold on one build. Items 1 to 15 are the executor's; 16 is the owner's.

1. **The picker lists the config's aliases, and runs nothing to do it.** Over a config with `Host build-box` (with `HostName`, `User` and `Port` in its block), `Host gpu-1 gpu-2`, `Host *.lab !bad.lab`, `Host *`, a `Match exec` line whose command creates a marker file, and an `Include` of a file with `Host jump-1`, the picker's SSH Config group reads build-box with its `user@hostname:port`, gpu-1, gpu-2 and jump-1, and no other row. No process was started and the marker file does not exist. Typing in the search narrows the list. `~/.ssh/config` is byte-identical afterwards.
2. **A typed target is taken or refused.** `dev@build-box.example.com:2222` opens the sheet titled "Add dev@build-box.example.com:2222" and dials port 2222; `-oProxyCommand=x` is refused in the field.
3. **A first contact asks, and a changed key is refused, whatever the person's setting.** Against a host with no `known_hosts` entry, under the default configuration and under `StrictHostKeyChecking no` and `accept-new`, the dialog shows the host's real fingerprint; "Trust and connect" lets the run go on and the entry is then in `known_hosts`, written by ssh; Cancel ends the run "{host} wasn’t trusted" and writes no entry. Under `StrictHostKeyChecking yes` the run ends `host-key-strict` with no dialog. A host whose key changed is refused under every one of those settings. With `UserKnownHostsFile /dev/null` the dialog shows on each run and says the key is not kept. Where a configuration sets the host check differently for a shell session and for a connection that runs none, the master follows the one that applies to itself.
4. **Questions are asked in a dialog, under the right name.** A locked key and a password are asked and the answer signs in. Through a jump host, the jump's question names the jump and says it is on the way to the destination. A server's own challenge reads as the server's, never as unlocking a key on this Mac or as ssh's own first-contact question, even when its text imitates either. No answer is in any log line, status or event.
5. **The name is prefilled, editable and checked before anything is copied.** For the alias `build+box` the field reads `build-box`; it can be changed until the press; a name a listed machine has shows that refusal under the field and holds the button; a ref the org binds to a name shows that name, locked. A typed IP address, which yields no name, reaches the name step all the same, with an empty field.
6. **A Linux host that never ran MAWS gets this build's `mawsd`, with no sudo.** After Install, on the machine: `~/.local/share/maws/mawsd/current` names a release of the app's commit, `systemctl --user is-active mawsd.service` prints `active`, lingering is `yes`, the upload directory is gone, and no `sudo` was started at any point, on a host where `sudo -n` would have succeeded. Where unprivileged lingering fails, the run ends `linger` with the command to run. The run a second time copies nothing and ends the same.
7. **The enrollment code is on stdin only, and an echo of it goes nowhere.** In a run recorded end to end, the code appears in the bytes written to one channel's stdin and nowhere else: in no argument of any process started, no log line, no `ssh.*` answer or event. Against a machine that writes the code back on its stdout and its stderr, and inside the fields of its JSON, the code is still in none of those, and not on the sheet.
8. **Matching keys lead to one confirmation, Touch ID, and a listed machine.** With the machine's `keys --json` equal to the candidate, the step-up confirmation opens once with no press on the sheet before it, Touch ID follows its Continue, the org state then lists the machine, the sheet reads "Added {name}.", and the picker, opened again, reads "Enrolled as {name}" on that alias's row. Where the machine has no Claude Code, the name step and Done both carry "Claude Code isn’t installed on {host}" with the command, and the machine is added all the same.
9. **A run that stops after the code says only what it knows, and removes nothing.** With a different key id from the machine, the run ends "The keys don’t match", the signer was never asked, and the sheet says the machine is enrolled with the hub, is not in the org, and that nothing was signed. No `unenroll` ran on the machine, nothing was deleted at the hub, and no words on the sheet tell the person to unenroll. Where the approval answers an error after the signed state was kept, the sheet says it is signed and waiting. Where the state settled while the error was on its way, so that the slot is already empty, the sheet reads "Added {name}." Where the slot holds a fork, the sheet sends the person to Settings › Org. A Cancel while the approval's post is outstanding waits for it and then says one of those. A Cancel right after the code was written, before anything shows the machine redeemed it, says MAWS can’t tell how far it got, and nothing about the name.
10. **The two paths do not touch each other's enrollment.** While the enrollment sheet in one window holds a code and a candidate, an SSH run started in another window is refused `busy`, and cancelling that run leaves the sheet's code, candidate and generation as they were. An SSH run's enrollment cannot be approved or cancelled by `org.enroll.approve` or `org.enroll.cancel`, and it is refused its own approval until its keys matched.
11. **A Mac target is enrolled only if it runs MAWS.** With no wrapper: "Install MAWS on {host}, then try again". With one that does not answer: "Open MAWS on {host}, then try again". With one that answers: the steps are Connecting, Checking the machine, Enrolling, Approve, Done, nothing is copied, and the enrollment completes even when that Mac's `enroll` command gives up at 10 s while its daemon goes on.
12. **Update mawsd is offered and safe.** A linked Linux machine whose endpoint names another build shows "Update mawsd" on its picker row and on its row under Org › Machines; the update installs this build and the mark goes. Against a machine whose `mawsd` is newer, the run ends "mawsd on {host} is newer than this app" and installs nothing; against one it cannot order, it ends `incomparable` and installs nothing; against one with no readable identity it ends `unknown-release`, installs nothing and says how to bring it forward; in all three the mark does not come back, until the app itself is updated, when it is looked at again. Two builds with the same commit time are ordered correctly in both directions. Two installs started at once leave one whole release current, and never the older one.
13. **Someone who may not enroll sees today's menu.** Add machine… is greyed with its reason and opens nothing; and a start that reaches main from a non-admin all the same is refused before any `ssh` process exists.
14. **Every failure of §12 shows its title, its fix and Technical details,** on the step that failed, also on a sheet opened after the failure. Each reason is reached by a test from the condition its row names.
15. **The packs are published, pinned by the full commit.** After a push to master (before the branch lands, a push to `packs/**`), the manifest at `https://github.com/SSFSKIM/MAWS/releases/download/mawsd-packs-<date>/mawsd-<sha>.json` answers and names that commit; both archives' sizes and sha256 equal the manifest's; each pack's `runtime/bin/node` loads `node-pty` on Debian 11; the manifest's `glibc` is 2.31 or lower; and a real second run for the same commit leaves every asset's id and digest as it was.
16. **The owner's sitting.** On pictures of the real app (the words rig's `add-machine-` scenes, Concrete Steps), and by adding one host of their own to their org.

The gates that must be green on the head: class 1a (`static`, `unit`, `probes`), `unit:darwin`, and the e2e groups `ssh-add`, `remote`, `machines`, `settings` and `desk-web`.

## Execution

**The verification.** This spec gets one independent spec review and, since it has several milestones, an adversarial buildability review of this section (`doperpowers:adversarial-reviewer`; the spec is technical at its centre, so the spec review goes there too). Both ran at `21051b827`; this text is their revision. At the end the branch gets `doperpowers:review-code` at xhigh, the multi-lens panel: the change is a new subsystem across CI, `mawsd`, main, the IPC registry and the renderer, and it handles secrets, builds `ssh` command lines and installs a daemon on other people's servers.

**How much is proven, and how.** The risk in this work is outside the code's own logic: what the real `ssh` does, and what a real Linux host does. So two things are proven against the real thing and the rest against fakes. The connection is proven against real `sshd`s started by the test on loopback (M3). The install is proven on a real Linux host with systemd (M4). The enrollment's protocol is already proven by P5's own suites and by O7's bench, which enrolled machines by piping the code over ssh; here its composition with the run is proven with the app's real enrollment module and signer over a fake hub (M5) and in the built app over a fake `ssh` (M6). One thing is not proven by the executor: a real enrollment into a real org through the built app. The e2e lanes have no org that can sign (the development org refuses enrollments, and the Org page's fixture answers them without effect). That last join is the owner's sitting (Acceptance 16). A stricter bar would need a signing org on the Mac lane, which is its own project; a looser one would skip the real host and miss exactly the failures this feature exists to handle.

**What binds every milestone.**

- The charter binds: `docs/charter.md`, X2 (every command and event registered in a namespace module with runtime validation; the renderer never receives a process handle) and X7 (tokens only, light first). Cite the charter by path, this ticket and the parent pin in new files' headers, as the repository's files do.
- The repository is public. No path under a person's home, no real host name, no email and no session text goes into code, tests, fixtures or commits. Hosts in examples and fixtures are made up: build-box, gpu-1, jump-1.
- In code, comments and test names write "board 934" (or "board ticket 934", as the files around it do), never `#934`: the tokens guard (`test/support/tokens-guard.ts`) reads `#` followed by three to eight hex digits anywhere under `src/renderer` as a colour.
- Secrets: the enrollment code and every answer to an ssh question are written to a child's stdin or the helper's socket and nowhere else, and the output of the step that carries the code is never kept raw (§12). A test in the milestone that introduces each pins it (Acceptance 4 and 7).
- Nothing MAWS runs on a machine uses sudo, and nothing it runs there or at the hub deletes a key or a row (A27, A34).
- New main modules are Electron-free, with their process facts injected (the program path, the spawner, the clock, the file system roots), as `src/main/org/enroll.ts` and `src/mawsd/cli.ts` are, so a test drives fakes and a live test drives the real thing.
- Gates: class 1a is `scripts/ci-gate.sh <worktree> --gates static,unit,probes`. Electron e2e does not run on the authoring MacBook; it runs on the Mac lane through `scripts/ci-gate.sh <worktree> --gates e2e:<group> --runner macos`. A macOS-only unit case is guarded `skipIf(process.platform !== 'darwin')` with a `// macOS:` comment, and runs as `--gates unit:darwin --runner macos`. `e2e:desk-web` runs on the Linux pool. Each milestone names its gates; class 1a is every milestone's.
- Copy follows the word cut. New strings are §12's and §13's, exactly; a string this document does not give is not added without a line here.
- A decision the code proves wrong is fixed here first (the spec's one writer), not worked around, with a dated Decision Log line.

### M1 — mawsd's side

**At its end:** a build knows its own identity; `mawsd install` answers in JSON, can be told to use no sudo and to refuse a downgrade, and decides under a lock; `mawsd enroll` waits as long as its work takes; and none of the new build fields reaches a strict status schema.

**Touches:** a new `scripts/build-identity.mjs` with its test; `electron.vite.config.ts` and `src/main/env.d.ts` (the define); `scripts/mawsd-pack.mjs` and its test; `src/mawsd/cli.ts`, `src/mawsd/install.ts`, `src/mawsd/release.ts` and `src/mawsd/units/systemd.ts` with their tests; `src/main/app.ts` and `src/mawsd/daemon.ts` (the two projections).

**Exposes:** the build identity, `__MAWS_SOURCE__` and the pack's `mawsd.sha` and `mawsd.order` (Interfaces 3); `mawsd install --json --unprivileged --if-newer` (Interfaces 2); `enroll`'s deadline.

**Decisions that are this milestone's.**

- The identity is computed by one function, used by the app's build and by the pack script, so the two cannot differ. It is a define of its own, `__MAWS_SOURCE__`, beside `__MAWS_BUILD__`, which keeps its two fields. Nothing spreads it.
- **The stamp stays out of strict IPC.** `host.status` carries main's build as a strict object of three fields (`MainBuildSchema` in `src/shared/ipc/schema/host.ts`), built today by spreading `__MAWS_BUILD__` (`MAIN_BUILD` in `src/main/app.ts`); `daemon.status` does the same with a strict object of five (`src/mawsd/daemon.ts`). Both are rewritten to pick their fields by name, so a field added to a stamp later cannot reach either schema. The tests parse the payloads a stamped build really makes: the status objects are built from the actual defines of a build that carries the new one, and parsed with `HostStatusSchema` and `DaemonStatusSchema`.
- The install's lock is a file beside the releases, taken with the lock the render install already uses (`FileLock` in `src/mawsd/render-install.ts`, which runs `flock`) and held from the comparison through activation and rollback. It is taken exactly where `installDaemon` has a pack to install, which is Linux under the default label, with or without the new flags; every other install, a Mac's among them, takes none. `--if-newer`'s comparison is A27's five steps, made under it.
- `--unprivileged` reaches the systemd unit's lingering step as a parameter. The step's own sentence stays for the text mode; with `--json` the outcome is `linger`.
- `--json` prints one object on stdout for a success and for a refusal, and keeps the exit codes. Text mode is unchanged.
- `enroll`'s request deadline: the redemption's and the admission's budgets and the default, plus `--wait`'s seconds. The two budgets are constants of the endpoint; move them where the command line can read them without loading the endpoint's module, so the three numbers have one home.

**Does not touch:** the endpoint's enrollment itself; `devenv/setup.sh`, whose install passes none of the new flags; the app's windows.

**Proves:** the `mawsd` half of Acceptance 6, 11 and 12. Its tests pin:

- the identity over scratch repositories: on master's chain, an order; on a branch off it, none; a shallow clone, none; no git, null; and two commits of master made with the same committer second, which get different counts and compare older and newer in both directions;
- the comparison: the same full commit is `same` with both orders null and with one null; two different commits with the same count are `incomparable`; an order against none is `incomparable`;
- `install --if-newer` over two packs with equal commit times: the higher count installs over the lower, the lower over the higher is refused `newer` and changes nothing, the same commit changes nothing, an unordered pack over an ordered one is refused `incomparable`;
- the three states of what is installed: no `current` installs; a `current` whose `package.json` is the one the pack script at the pin writes (`mawsd: { release, commit, platform, arch, node }`, copied literally into the fixture with the pin's hash beside it) is refused `unknown-release` and left untouched; a `current` whose `package.json` does not parse is refused the same; and a `current` with the pack's own full commit and no order is `same`;
- on a Mac's path, `installDaemon` with a recording lock takes no lock; on Linux, an unflagged pack install takes it;
- two installs started together: the second waits for the lock, makes its comparison after the first finished, and `current` ends naming one whole release;
- `--unprivileged` with a recording command runner on which `sudo -n` would succeed: no `sudo` is started, and failed unprivileged lingering answers `linger` with the user;
- `install --json`'s object for a first install, an unchanged one, a replaced one and each refusal;
- `enroll` through the real command line over a real `machine.sock`, against a daemon that answers the request after 12 s of the test's clock: the command returns the daemon's answer (exit 4), where it failed at 10 s before; and with `--wait 5` the deadline grows by 5 s;
- `host.status` and `daemon.status` built from a stamped build parse under their strict schemas, and carry no field of `__MAWS_SOURCE__`.

**Gates:** class 1a. No Electron group: no window changes.

### M2 — The packs

**At its end:** a push to master, and a push to a `packs/**` branch, builds the linux-x64 and linux-arm64 packs on GitHub's hosted Linux runners and publishes them with their manifest (A24), once per commit. The charter's and P5 O2's amendments are committed.

**Touches:** a new workflow `.github/workflows/mawsd-packs.yml`; a publish script and a verify script under `.github/scripts/`, each with its `node --test` file; `docs/charter.md` §19 and `docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md` Decision 19.

**Consumes:** M1's identity and pack fields.

**Exposes:** the manifest and the asset names (Interfaces 1); `.github/scripts/mawsd-packs-verify.mjs <sha>`.

**As built.** node-pty is compiled in the `manylinux_2_28` image pinned by digest (glibc 2.28, the pinned Node's own floor, so no older image lowers it); the JS build runs on the hosted runner and only node-pty's rebuild and `mawsd-pack.mjs --no-build` with its smoke checks run in that image, through the composite action `.github/actions/mawsd-pack` shared by two jobs with literal labels (`.github/scripts/mawsd-packs-build.sh` does the image's part). The floor written is the highest `GLIBC_` any loadable binary of the pack asks for, and publishing refuses a floor above 2.31. A Linux pack carries node-pty only as its loader uses it (`trimNodePty` in `scripts/mawsd-pack.mjs`); a Mac pack, which only the remote bench builds and nothing publishes, keeps node-pty whole, since its loader falls back across builds. Measured at `06bb003e7`: linux-x64 62.1 MB packed, 191 MB unpacked; linux-arm64 61.7 MB and 188 MB; glibc 2.28 for both. Two builds of one commit give different bytes and release names, so the release name is read from the manifest. Publishing runs only in this repository. Verify retries six times, 15 s apart. **For M4:** a fresh commit's manifest URL can answer 404 for about a minute after it is published, so `packSource` retries before it answers `no-pack`.

**Decisions that are this milestone's.**

- The triggers are `push` on `master` and on `packs/**`, nothing else. A workflow that exists only on a branch cannot be dispatched, so a branch publishes its own packs by pushing its head to `packs/<name>`, the way `gate.yml` tests a branch through `ci/**`. Both build jobs name literal hosted labels (`ubuntu-24.04`, `ubuntu-24.04-arm`): `.github/scripts/workflow-triggers.test.mjs` reads an expression as a runner anyone's label could reach.
- **One publication per commit.** The workflow's concurrency group is the commit's hash, with nothing cancelled, so two pushes of one commit publish one after the other. The publish script follows A24: a manifest found means verify and stop; archives with no manifest are removed and replaced; the manifest goes up last. It makes the day's release if it is not there, and a run that loses that race uploads to the one that won.
- The checkout has its full history and `origin/master`, since the order counts first-parent commits and exists only on master's chain. A pack published from a `packs/**` branch that is not on master carries no order.
- This is a job on every push to master, which the gate offload removed for cost (its Decision Log 53). It stands here because the repository is public now and hosted Linux minutes cost nothing; say so in the workflow's header.
- node-pty is compiled inside the oldest glibc image that can build it, aiming at 2.28. The pack's own smoke checks (`mawsd-pack.mjs`: the runtime's version, `node:sqlite`, type stripping, node-pty's load, the session host's `--version`) run there. Then, outside that image, the job proves the pack on Debian 11: it runs the pack's `runtime/bin/node` loading the pack's `node-pty` in a `debian:11` container, and fails the build if it does not load. The floor written into the manifest is the highest `GLIBC_x.y` either binary asks for (`objdump -T`), not a constant. If no image at or below 2.31 can build node-pty, stop and bring it back: Acceptance 15 would be at stake.
- The verify script fetches a commit's manifest as the app will, checks that it names that commit, downloads both archives and compares each one's size and sha256 with the manifest. The workflow runs it as its last step; Concrete Steps runs it by hand.
- The workflow needs `contents: write`. Read `.github/maws-app/README.md` and `.github/scripts/maws-app-tree.sh` before adding it, since a mirror of this tree is built from them.

**Does not touch:** `devenv/setup.sh` and the on-host build, which stay as they are; `gate.yml`'s jobs; the app.

**Proves:** Acceptance 15. The publish script's tests, over a fake release: a first publication uploads the manifest last; a rerun with the manifest present uploads and deletes nothing; a rerun over archives with no manifest replaces them and ends whole; a failure between the two archives leaves no manifest. The verify script's tests: a wrong commit, a wrong size and a wrong hash each fail. On GitHub: the packs for this branch's head are published by a `packs/` push and verified; then the same workflow run is run again, and after that second attempt every asset of the commit has the id and digest it had before (Concrete Steps).

**Gates:** class 1a.

### M3 — The SSH connection

**At its end:** main has a module that lists the config's aliases without running anything, resolves one picked host, parses a typed target, opens a master to either with the floor of A11, relays ssh's questions with their origin to a callback and its answers back, runs commands as channels that fail closed, can be stopped at any moment, and names why a connection failed.

**Touches:** new `src/main/ssh/` (config hosts, resolve, target, session, askpass, failures) with tests beside each.

**Exposes:** `listConfigHosts`, `resolveHost`, `parseTypedTarget`, `openSshSession` and `SshSession`, `SshPrompt`, `classifySshFailure` (Interfaces 4).

**Decisions that are this milestone's.**

- The option sets, the floor, the private directory and the helper are A11 and A12; the kinds and origins, in A13's order, are A13; the stop is A33.
- One function builds the master's argument list, and the evaluation is that list with the host check's option left out and `-G` added. There is no second, hand-written list for the evaluation to drift from.
- `listConfigHosts` takes the file system as its only dependency. It has no spawner to call.
- The session takes the program path, an optional config file (a test's `-F` for the master and for `-G`; the product passes none, so ssh reads the person's), the spawner and the environment as its dependencies.
- `classifySshFailure` reads ssh's stderr for the lines §12 names and answers a reason and the technical text; anything it does not recognise is `connection-lost`. It is a table, tested as one.
- A question that arrives while another is open waits its turn; a notice ends when its helper's socket closes.
- A password or passphrase question whose text was already asked on this connection carries `again: true`: ssh repeats its question when the answer was wrong and says nothing else.
- Closing a session asks the master to exit (`-O exit`), then ends it, then removes the directory. The master's exit status after a requested exit is 255; that is not a failure.

**Does not touch:** anything that knows about `mawsd`, packs or the org.

**Proves:** Acceptance 1, 2, 3 and 4 at the module's level, and the connection rows of §12. Two kinds of test.

Under a fake `ssh` program (a script the test writes), on every platform: the argument lists of A11, with `ForwardAgent=no` and `ForwardX11=no` on the master and on a channel; `--` before the destination; that the evaluation's arguments are the master's own, `-N`, `-T` and a typed `-p` among them, but for the host check and `-G`; that the master always carries `StrictHostKeyChecking=yes` or `=ask`, for each value the evaluation can report, and never none; the kinds and origins of A13 from recorded texts of OpenSSH 10.5 and from older generations' texts composed from `sshconnect.c` at their tags (no older client was at hand; M4 records a second generation live), among them a server's challenge whose body is ssh's passphrase sentence and one whose body is ssh's whole first-contact question, each of which is a `challenge`, and a text that only contains "authenticity of host" in its middle, which is not a `host-key`; the failure table; and listing a config with a `Match exec` line through a file system double with no spawner at all.

Against real `sshd`s, macOS only (`// macOS: the product's ssh is /usr/bin/ssh, and macOS's sshd runs unprivileged for the test`): the test starts `/usr/sbin/sshd` as itself on loopback ports with scratch host keys and scratch user keys, and drives the real `/usr/bin/ssh` through the module with a scratch config and `known_hosts`. It proves:

- a first contact asks with the real fingerprint and `yes` writes the scratch `known_hosts`; `no` ends `host-key-refused` with nothing written;
- the same first contact asks under a config that says `StrictHostKeyChecking no` and under `accept-new`; under `yes` the run ends `host-key-strict` with no question;
- under a config whose host block says `StrictHostKeyChecking yes` and whose `Match sessiontype none` block says `no`, and under the reverse, the master carries the floor of the value that applies to a connection with `-N`: `ask` for the first, `yes` for the second; and a changed key is refused under both;
- a replaced host key ends `host-key-changed` with no question under the default, `no` and `accept-new`;
- with `UserKnownHostsFile /dev/null` the question carries `kept: false`, and is asked again on a second connection;
- through a second `sshd` as a jump host, two first contacts arrive and each carries its own host as its origin;
- a locked key asks for its passphrase and the answer signs in; an unknown key ends `auth`; a closed port ends `refused-port`; an unresolvable name ends `no-such-host`;
- two channels run through one master; bytes written to a channel's stdin arrive; a remote exit code 4 is 4 here;
- a channel run after the master was killed fails `connection-lost` and its command did not run on the server;
- aborting while the master connects to a port that never answers, and aborting while a question waits, each leave no child process, no socket and no directory;
- listing a scratch config whose `Match exec` creates a marker leaves no marker.

The servers and clients of that file never reach the account's own `~/.ssh`: the servers set every file they read into scratch with `UsePAM no`, `PermitUserEnvironment no`, `PermitUserRC no` (and `PerSourcePenalties no` from OpenSSH 9.8, whose penalties otherwise reset loopback connections after the file's deliberate failures), and every client runs with `-F` a scratch config, scratch known-hosts files, `IdentitiesOnly yes`, `IdentityAgent none` and no `SSH_AUTH_SOCK`; the file opens nothing under the real home (M3's report keeps the audit). That rig was run by hand on the authoring Mac before and during this document's writing, and the first contact, the passphrase, the changed key under `no` and under `ask`, the jump chain's two origins and the channel with its master gone behaved as stated (Decision Log 8 and 27). A password and a server's challenge cannot be asked by an unprivileged `sshd`; they are proven on M4's host.

**Why loopback `sshd`s and not a container or a VM here.** What this milestone must prove is the product's own client, macOS's `/usr/bin/ssh`, asking and failing as the module expects. Servers on loopback show all of it, need no Docker on the Mac lane and no machine that bills, and run in seconds on every gate. The guard's literal text, `platform !== 'darwin'`, is how `scripts/darwin-unit-files.sh` finds the file for `unit:darwin`.

**Gates:** class 1a, and `unit:darwin` on the Mac lane. No Electron group: nothing reaches a window yet.

### M4 — Checking a machine and installing mawsd

**At its end:** given an open session, main can read a machine's facts, decide what is supported, fetch and verify this build's pack, copy it, install it with no sudo, and see `mawsd` answer with this build. An update's comparison works.

**Touches:** new `src/main/ssh-add/` (probe, packs, install) with tests; a live test under the vitest `live` project.

**Consumes:** M1's install flags and identity; M2's manifest and names; M3's `SshSession`.

**Exposes:** `probeMachine` and `MachineFacts`, `packSource`, `installMawsd`, `orderBuilds` (Interfaces 5).

**Decisions that are this milestone's.**

- The probe is one script and two wrapper commands (A17); its output is parsed by key, unknown keys ignored, a missing key read as unknown. The script is written for `sh`, not bash, and is tested by running it locally under `/bin/sh` on the test's own machine as well as against recorded outputs.
- The pack source takes its base URL, its fetch and the app's build identity as dependencies. The production base is the constant of A24 and the identity is `__MAWS_SOURCE__`; a test, the live test and the e2e scene of M6 give their own.
- Commands are built only in A16's three forms, by one function, tested with a home directory that has a space in it (a Mac's default profile has one).
- The install's steps and bounds are A27; its outcomes are read from `install --json`'s object, never from a sentence.
- `orderBuilds` is A35's comparison over the probe's three states. It is this Mac's early answer; the machine's is the one that decides.

**Does not touch:** the org, the enrollment, IPC, the renderer.

**Proves:** Acceptance 6 on a real host, this Mac's half of 12, and the machine, pack and install rows of §12 with a fake session. The fake-session tests pin: each fact's parse; each refusal of A18 and A20; that nothing is written to the machine before `installMawsd` is called; that each upload has its own directory and removes only its own; the cache's check at every use, and a manifest naming another commit refused `damaged`; the probe's three states of what is installed (none; a release with the pin's `package.json`, which has no identity; one with an identity); `orderBuilds` for absent, unknown, same, older, newer and each incomparable case, with equal commit times in both directions and the same commit checked before any order; the install's `newer`, `incomparable`, `unknown-release` and `linger` answers mapped to their reasons.

**The real host.** A devcloud VM, not a container: `mawsd install` needs a systemd user manager and lingering, which a container does not have (it is the `no-user-manager` case, and a container proves only that). The VM is within devcloud's caps, so it needs no yes; make it with a lease (`--ttl 6h`) so it deletes itself. The VM's own account already runs a `mawsd` that devcloud built there, so the test uses a second account made on the VM for it, with a scratch key the test generates: a home that has never seen MAWS, under a real systemd. That account is given passwordless sudo on purpose, so that "no sudo was started" is proven where sudo would have worked: the VM's journal of sudo for that account is read after the run and holds no entry. The live test is a file of the vitest `live` project (`test/live/*.live.test.ts`, which exists only under `MAWS_LIVE=1`); it skips itself unless `MAWS_SSH_ADD_LIVE=1`, so a paid live run that collects it does nothing, and it is always run alone, by its path. It reads its target from `MAWS_SSH_ADD_LIVE_HOST` and its scratch config from `MAWS_SSH_ADD_LIVE_CONFIG`; it runs under plain Node on the authoring MacBook, since none of these modules needs Electron. It proves, with the packs M2 published for the branch: the facts of a fresh account; the VM's own OpenSSH client (another generation than the Mac's), driven through the M3 module against the VM's `sshd` on loopback for a first contact and a passphrase, with its helper texts recorded and checked against M3's prompt fixtures; the install, with the observations of Acceptance 6; a second install that copies nothing; an update over an older pack and a refused install of that older pack over the newer, on a lineage the test controls (below); and, with the VM's `sshd` set for that account to ask a password and then a challenge through PAM, that each question reaches the callback under the right kind and origin and its answer signs in. One x64 VM is enough: the arm64 pack is proven by its own build's smoke checks on an arm64 runner, and the install's logic does not differ by architecture.

**The two packs of the update proof.** They are the branch's previous commit and its head, each published by its own `packs/` push, so they are real and different releases. Neither has an order, being off master, and by A35 they are incomparable as published. The test gives them a lineage it states: it unpacks each, writes `mawsd.order` 1 into the previous commit's `package.json` and 2 into the head's, leaves each `mawsd.sha` as it is, repacks, and serves the two from a pack source of its own with their new sizes and hashes. Order 1 then 2 installs and replaces; 1 over 2 is refused `newer`; and a pack as published, with no order, over the other commit's ordered copy is refused `incomparable` (the head as published over order 1, and the previous commit as published over order 2): over its own commit's copy it is `same`, by A27's second step, which is checked before any order. The lineage phase starts from a clean slate, the unit stopped and `current` and `releases` removed as the account itself, since a release as published shares its name with its lineage copy and a release is never rewritten.

**Gates:** class 1a; the live test, by hand, from the authoring MacBook. No Electron group yet.

### M5 — The run, the enrollment and the commands

**At its end:** main runs an add or an update from start to done by the table of §11, enrolls over the connection, compares the keys, asks for the approval through the step-up confirmation, says what a stopped run left, records the link, and serves all of it as `ssh.*`. An enrollment carries its owner, and main enforces it. `machines.list` names each connected machine's build.

**Touches:** `src/main/ssh-add/` (run, links, register); `src/main/org/enroll.ts` (`mayEnroll`, `checkName`, the owner, the match), `src/main/org/signer.ts` (`kept`), `src/main/org/org-session.ts` and `src/main/org/register.ts` (the port the run takes; the owner passed by the IPC handlers); a new `src/shared/ipc/schema/ssh.ts` registered in `src/shared/ipc/schema.ts`; `src/shared/ipc/schema/org.ts` (the status's `owner`); `src/shared/ipc/schema/machines.ts` and `src/main/machines/` (the `build` field); `src/main/org/page-fixture.ts` (the fixture's status carries an owner); main's wiring.

**Consumes:** M3 and M4's exports.

**Exposes:** the `ssh.*` commands and events, `SshAddStatus` and the run's port (Interfaces 6); the links file (Interfaces 7); `MachineState.build`; `OrgEnrollingStatus.owner`.

**Decisions that are this milestone's.**

- The run is one object in one module, every transition through one function, guarded as §11 says. Write the table of §11 as the test's table first.
- The run takes the enrollment as a port (Interfaces 6). In production it is the org session's enrollment. A19's table is computed here, from `keys --json` and the head the session holds.
- **The owner** (A36) is a field of the enrollment's run, set by `start`'s caller: the IPC handlers pass `sheet`, the run's port passes `ssh`. `approve` and `cancelRun` take the caller's path and refuse another's generation; `approve` for an `ssh` generation also needs the match the run recorded for that candidate's digest. The global `cancel()` is not on the port.
- The refusals `start` makes before it mints are moved into two functions it calls first, in this order. `Enrollment.mayEnroll()` names no machine: not signed in, not an admin, cannot sign, no hub, another attempt running. `Enrollment.checkName(input)` is the name's: its shape, a taken name, a delegation's prefix. Their answers are `start`'s, unchanged. The run asks the first before it connects, with the signer's pending state beside it, the second at the name step, and both again before it mints (§11).
- `enroll`'s result is read by A28's rule, and its output by §12's: one function turns the command's exit and streams into the bounded fields, and nothing downstream of it ever holds the streams.
- What a stopped run says is A34's table, computed by one function from three inputs the port gives: the verified head read again, the signer's slot with its fork verdict, and whether the signer proved it stopped before its durable write. For the third, the signer's refusal gains `kept: false`, set on every path that returns before the slot is written (`src/main/org/signer.ts`); a refusal without it proves nothing. The run joins an approval in flight before it classifies.
- A record on a link of how a machine's build stood carries the app's full commit it was decided against, and is used only by that app build (A32).
- The machine's build is the `build` text of its handshake (`PeerInfo.build`, `<version>+<commit>`), present on a machine's state only while its RL2 link is up. Whether to offer an update is computed in main and sent as one boolean on the link, so the renderer holds no rule.
- The run logs its steps with the host and the reason of a failure, and never what it wrote to a stdin or what the enroll step's command printed.

**Does not touch:** the renderer; the endpoint; the hub. The run calls no hub route of its own.

**Proves:** Acceptance 5, 7, 8, 9, 10, 11 and 12 at main's level, and the enrollment rows of §12. Its tests run the real `createEnrollment` and the real state signer over a fake hub client, with a fake session scripted per case, and pin:

- each row of §11's table, and each row of A19's, among them that no row ever starts a re-enrollment or passes `--replace`;
- the code in one stdin and in no argument, log line, status or event of a whole recorded run;
- **the echo:** a session whose `enroll` writes a sentinel code to its stdout and its stderr, on a failing exit and on exit 4, and puts it in the `name` and `org` of its JSON: the sentinel is in no `ssh.*` answer or event, no log line, and no field of the status;
- **one fixture per enrollment failure:** `hub-unreachable`, `hub-name-taken`, `hub-refused` and `enroll` each have a fixture of what the command printed and how it exited, made in the test by running the endpoint's own command (`runCli` in `src/endpoint/cli.ts`) over a fetch double (unreachable; 409 `name-taken`; 410 `expired`; a thrown error), so the sentences are the code's and cannot drift; each fixture is asserted to produce its reason;
- **the older command line:** an `enroll` that exits 1 after 10 s with the timeout's own line, then `keys --json` showing the enrollment at the third read: the run goes on to the comparison; one that never shows it fails `enroll` at 200 s of the test's clock;
- a mismatch never calls the signer, cancels the generation by its number, runs no `unenroll` and calls no hub delete (the port has none), and the status says what was left;
- **the prompts, counted:** with the signer's confirmation composed as `src/main/app.ts` composes it (`sheetConfirmation` over the Touch ID confirmation, with the dialog's and Touch ID's functions injected), a matched run calls the dialog once and Touch ID once, and neither before the match; after a Cancel at the dialog, neither is called again until `ssh.add.approve`, which calls each once more;
- **the stop, row by row of A34's table:** an approval that answers a hub error with the state still in the slot ends done (pending); one whose state the held chain adopted before the run read the failed answer, so that the slot is already empty and the head lists the key, ends done (added); a slot judged a fork ends failed with `signed-fork`; a refusal carrying `kept: false` ends `unsigned`; a refusal without it, an empty slot and a head that does not list the key ends `unsure`, and never says nothing was signed; a Cancel while the approval's post is outstanding waits for the post's answer and then classifies; a Cancel after the code was written and before `keys --json` or the hub shows anything ends `unknown`. In none of them does any text of the status contain "unenroll";
- **before SSH:** a start by a member who is not an admin, and one while a signed state waits, each start no process (the spawner records nothing); a start for a typed IP address by an admin connects and reaches `ready` with an empty name; a name refused at the name step holds the run at `ready`; and a member who stops being an admin between the start and the Enrolling step is refused there, before any code is minted;
- a dropped connection during Approve does not fail the run; Done then says the machine connects at its next read;
- **ownership, with two windows:** window A's sheet enrollment holds a code and a candidate; window B's `ssh.add.start` is refused `busy`; an SSH run whose start loses that race at Enrolling fails and is cancelled; in each case A's generation, code and candidate are unchanged and A still approves. And for an SSH generation: `org.enroll.approve` naming it is refused and the signer not asked; `org.enroll.cancel` naming it cancels nothing; the port's `approve` before the match is refused;
- a cancel at each step before the code leaves no master, no directory and no enrollment; a cancel after it ends `stopped` with what was left;
- the status's step marks after each failure, read from a fresh `ssh.add.status` with no earlier event seen: the failed step is marked failed and the earlier ones done;
- the link written, read, and dropped when the org no longer lists its ref; the update mark's conditions; `newer`, `incomparable` and `unknown-release` recorded with the app's commit and the mark gone; and the links file read again under another app commit, where that record no longer hides the mark.

**Gates:** class 1a; `e2e:machines`, `e2e:remote` and `e2e:settings` on the Mac lane, since the machine list's schema, the org session and the Org page's status change under them.

### M6 — The window

**At its end:** the feature is in the app. Add machine… and the Org page's "Enroll a machine…" open the picker; the sheet shows a run; ssh's questions open as dialogs under the right name; a failure shows its card on its step; the Org page's machine row offers Update mawsd.

**Touches:** `src/renderer/src/composer/frame/MachineMenu.tsx` and `src/renderer/src/settings-tab/org/MachinesGroup.tsx` (what the two entries open, and where "Show…" leads for an `ssh` enrollment); `src/renderer/src/settings-tab/org/EnrollSheet.tsx` (`EnrollNewMachine` follows a `sheet` enrollment only); `src/renderer/src/sessions/dialogs.ts` and `SessionDialogs.tsx` (the dialog kinds); a new `src/renderer/src/machines-add/` (the picker, the sheet, the question dialogs, the copy file) and a store beside the others in `src/renderer/src/stores/`; `src/renderer/src/settings-tab/org/MachineRow.tsx`; a new `e2e/ssh-add.spec.ts` with its fake `ssh` under `e2e/support/`, its package script `e2e:ssh-add`, and the group's name in `gate.yml`'s `CLASS1_E2E`; `e2e/remote.spec.ts` and `e2e/org-page.spec.ts` where they read the two entries; `e2e/words-shots.rig.ts`.

**Consumes:** M5's `ssh.*`, `MachineState.build` and `OrgEnrollingStatus.owner`.

**Decisions that are this milestone's.**

- Build the dialogs from the parts the enrollment sheet uses (`Sheet` and `SheetForm` in `src/renderer/src/sessions/Sheet.tsx`, `INPUT` and `TEXT_ACTION` in `src/renderer/src/settings-tab/parts.tsx`, the Org page's `Disclosure` for Technical details). The picker's list is a listbox with the search field's keyboard as the machine menu's submenu has it: ↓ enters the list, ↑ from the first row returns, Esc clears a non-empty search before it closes.
- The dialog kind carries the chat it was opened from, or none (the Org page), so A4's "goes to that machine" can choose it for that chat, and so the keyboard returns to where it came from when the dialog closes, as it does today.
- "Enroll with a code…" opens the dialog that exists today (`enrollMachine`, `EnrollNewMachine`), unchanged but for the owner it follows.
- The picker and the sheet are two kinds of the dialog host, not one component with modes: the picker closes when the sheet opens, and Back is not offered. A failed run's Try again starts the same host again.
- The sheet draws only what the status says, its step marks included. As built: Cancel or Escape after an answer was sent cancels the run (main takes only the first answer to a question); Try again starts the status's own `target` again, whichever window started the run, and is single-flight: while it waits for main the sheet keeps the last status it drew with Try again held, and a Close pressed meanwhile cancels the replacement once its id is known. It holds no rule of the run. A server's text is drawn as quoted text in its own box, never as a label or a title.
- The e2e scene is a harness build with the Org page's fixture (`MAWS_E2E_ORG_PAGE`) naming an admin whose Mac signs, and one new seam beside it, honoured only where that fixture is (`MAWS_E2E=1`, not packaged): `MAWS_E2E_SSH_ADD` names a JSON scenario giving the `ssh` program to run, the packs' base URL, and a scripted enrollment port. The fake `ssh` is a script that plays a host from the scenario: it answers `-G`, asks questions by running `$SSH_ASKPASS` itself, answers the probe and the wrapper commands, can echo what it was given on stdin, and records every argument list and every stdin it was given to a file the spec reads. The scripted port is needed because the fixture answers `org.*` without effect and the run calls the enrollment in main, not over IPC. The scripted port reads the fixture's own `enrolling` for `running()` and the owner, so the two surfaces see one enrollment.
- The rig gains the `add-machine-` scenes Concrete Steps lists, so the owner judges pictures of the real app.
- A new e2e group joins the default set at the commit that adds its package script; `.github/scripts/gate-plan.test.mjs` and its fixtures pin the lists, and move with it.

**As built (M6).**
- **The picker's rows.**
  - An enrolled row is chosen through `chooseSpawnTarget` (`src/renderer/src/sessions/remote-spawn.ts`). The machine menu now uses it too, so re-choosing the current machine keeps its checkout and setup.
  - The row's choices are read again as the roster changes, and checked once more at the press.
  - Update mawsd is an option of its own on the row's line. It follows main's live links (`ssh.links.changed`), not the hosts' one-time read, so it goes when the machine disconnects. `SshHosts.machine.update` is still in main's schema; nothing reads it now.
  - An update refused `no-link` reads the links again and closes the picker without a word.
- **Failed calls.**
  - A failed `ssh.*` call shows "MAWS couldn’t do that. Try again." under the control that sent it: under a row for that row's start, and under the buttons for the typed Connect (`SheetForm`'s new `after` slot). It is cleared at the next press and at any step change.
  - The typed target's shape refusal and the org's refusals stay under the field.
  - A typed target is judged by main's parser only.
- **Progress and step marks.** A size that is not yet known draws the quiet line up to its count ("Downloading mawsd…", "Copying to {host}…"). The running step carries `aria-current="step"`, and the marks differ by shape as well as colour.
- **Technical details.** The disclosure is offered on every failure card: main composes `<reason> · <step>` where the step printed nothing.
- **The e2e scene and the rig.**
  - Beyond its three named items, the scenario carries `home` (a scratch `~/.ssh/config`, never the runner's), `build` and `machines` (the handshake builds behind the Update mark). Its `enroll` part is read again at each start, so the rig takes all 33 `add-machine-` scenes in one launch.
  - A held approval waits for a `release-approval` file beside the scenario.
  - The member's greyed menu is walked over the registry fixture (`MAWS_E2E_REGISTRY`). Under the Org page fixture no machine is up, and a member with none sees no machine chip at all (A2, as today).

**Does not touch:** the enrollment sheet's own behaviour for a code; a machine row's Re-enroll…; desk-web's sources.

**Proves:** Acceptance 1, 2, 5, 11, 12, 13 and 14 in the window, and 3, 4, 7, 8, 9 and 10 in the built app over the fake `ssh`. Component tests pin: the picker's rows with their literal details, marks, search and empty states; a typed target's refusal; each step's mark from a status, and a failed status drawn right on a sheet mounted after the failure; the name step's lock and its refusals; each question kind's dialog, its origin line and what it answers, and a challenge that imitates the passphrase sentence drawn as the server's; every reason of §12 drawn with its title, fix and details from one table; each row of A34's table, none of whose words says to unenroll; the Org row's action; the Org page's "Enroll a machine…" opening the picker.

The e2e group `ssh-add` walks, in the built app (since the test purge of 2026-12-23 it keeps the picker, the host without Claude Code and the update; the rest are the unit suites', `src/main/ssh-add/run.test.ts` and `src/renderer/src/machines-add/machines-add.test.tsx`):

- the picker from the machine menu and from the Org page;
- a first contact answered "Trust and connect", and a password;
- **a host without Claude Code**, added to "Added build-box.": the note and its command are on the name step and on Done; the recorded file shows the code in one stdin and in no argument; then the picker is opened again and that alias's row reads "Enrolled as build-box";
- a fake host that echoes the code: the sheet's text does not contain it;
- a mismatch, with the words for what was left;
- a Mac with no MAWS;
- an update, and the Org row's action;
- two windows over one seeded enrollment: the Org page's fixture cannot start an enrollment (it answers `org.enroll.start` as busy, `src/main/org/page-fixture.ts`), so the scenario's status carries a `sheet`-owned enrollment already running, with its candidate. One window's enrollment sheet takes it up; in the other, the picker's run is refused `busy`, and after that refusal the first window's sheet still shows its candidate. Two real starts racing are M5's, on the real module;
- the greyed menu for a member.

`e2e:remote`, `e2e:machines` and `e2e:settings` still pass, and `e2e:desk-web` passes on the pool.

**Gates:** class 1a; `e2e:ssh-add`, `e2e:remote`, `e2e:machines` and `e2e:settings` on the Mac lane; `e2e:desk-web` on the pool.

### M7 — Acceptance

**At its end:** every item of Acceptance 1 to 15 has been run as written on the branch's head, the gates are green on that head, the pictures for the owner exist and were checked, and what was left is recorded.

**The work:** publish the head's packs (a `packs/` push) and run Acceptance 15's checks against them; run M4's live test again on a fresh lease against those packs, for Acceptance 6; run the gates Acceptance names; take the rig's scenes and check them (Concrete Steps); write the limits accepted into `docs/tech-debt-tracker.md`, each with its one-line reason; register the backlog items of §14 on the board (`task`), each a ticket that stands alone; write Outcomes & Retrospective after the branch review. Nothing reaches the owner's machines before the owner says so.

**Does not touch:** the design. A check that fails goes back to the milestone that owns it.

**Gates:** every gate Acceptance names, on the head.

## Concrete Steps

Run from the worktree's root. Commit before a gate: a gate tests the committed head.

Class 1a, after every milestone:

    scripts/ci-gate.sh . --gates static,unit,probes
    # one line per gate, then: GREEN <run-url>

One test file while iterating (allowed locally):

    pnpm exec vitest run src/main/ssh/session.test.ts

The macOS-only cases (M3's real `sshd`s), and the Electron groups (M5, M6):

    scripts/ci-gate.sh . --gates unit:darwin --runner macos
    scripts/ci-gate.sh . --gates e2e:ssh-add,e2e:remote,e2e:machines,e2e:settings --runner macos
    scripts/ci-gate.sh . --gates e2e:desk-web

Publishing a branch's packs and reading them back (M2, M7). The recipe waits for the run of the pushed commit and takes its success, then checks both archives against the manifest:

    sha=$(git rev-parse HEAD)
    git push origin HEAD:refs/heads/packs/ssh-add-machine
    until run=$(gh run list --workflow mawsd-packs.yml --commit "$sha" --limit 1 --json databaseId --jq '.[0].databaseId') && [ -n "$run" ]; do sleep 5; done
    gh run watch "$run" --exit-status            # non-zero when that run failed: stop here
    node .github/scripts/mawsd-packs-verify.mjs "$sha"
    # verified <sha> linux-x64 <bytes> linux-arm64 <bytes> glibc <x.y>

Then a real second run, to prove a published set is not replaced. The same run is run again, and the recipe waits for its second attempt, not for the first one's old result:

    tag=mawsd-packs-$(node -e 'console.log(new Date(process.argv[1]).toISOString().slice(0,10))' "$(git show -s --format=%cI "$sha")")
    assets() { gh api "repos/SSFSKIM/MAWS/releases/tags/$tag" --jq ".assets[] | select(.name | startswith(\"mawsd-$sha\")) | [.name, .id, .digest] | @tsv" | sort; }
    assets > before.tsv                          # three lines: the two archives and the manifest
    gh run rerun "$run"
    until [ "$(gh run view "$run" --json attempt --jq .attempt)" -ge 2 ]; do sleep 5; done
    gh run watch "$run" --exit-status            # the second attempt's own end
    assets > after.tsv
    diff before.tsv after.tsv && node .github/scripts/mawsd-packs-verify.mjs "$sha"
    # no difference: every asset kept its id and its digest; then: verified <sha> …

Where the API gives an asset no `digest`, the verify script's hashes before and after stand in for it; the ids are compared either way.

The real host (M4, M7). `devcloud` is the devcloud plugin's command, on a session's PATH on a Mac; read `devcloud vm --help` for the VM's address and its ssh form.

    devcloud vm up --label sshadd --project SSFSKIM/MAWS --ttl 6h --dry-run     # the caps' verdict and the price
    devcloud vm up --label sshadd --project SSFSKIM/MAWS --ttl 6h               # prints dc-sshadd-<hex>
    # on the VM, through `devcloud vm ssh <name> --`: a second account, with the scratch public key the test made,
    # and passwordless sudo, which the run must never use
    #   sudo useradd -m -s /bin/bash probe; its ~/.ssh/authorized_keys from stdin, mode 600, owned by probe
    MAWS_LIVE=1 MAWS_SSH_ADD_LIVE=1 MAWS_SSH_ADD_LIVE_HOST=sshadd-probe MAWS_SSH_ADD_LIVE_CONFIG=<the scratch config's path> \
      pnpm exec vitest run --project live test/live/ssh-add.live.test.ts      # deleted in the test purge of 2026-12-23; git history has it
    devcloud vm down <name>

The scratch config names `Host sshadd-probe` with the VM's address, `User probe`, the scratch key and a scratch `UserKnownHostsFile`. If the VM's `sshd` does not admit the new account, change its configuration on the VM: the VM is disposable. Expected, on the VM as `probe` after the install:

    $ readlink ~/.local/share/maws/mawsd/current
    releases/0.0.0-<commit>-<content>
    $ systemctl --user is-active mawsd.service
    active
    $ loginctl show-user probe --property=Linger --value
    yes

and, as the VM's own account, the journal of sudo for `probe` since the run began:

    $ sudo journalctl _COMM=sudo --since '<the run's start>' --no-pager | grep -cE 'probe : .*COMMAND|by probe\(uid='
    0

sudo is setuid and logs under uid 0, so its entries are matched by the account's name in sudo's own lines, not by `_UID`; a `sudo -n` run as the account before the run's start is the control that shows the match counts.

**The owner's pictures (M7).** The rig has no gate group; it is run by hand on a Mac that may run the Electron suites, which the authoring MacBook is not, from a clean checkout of the head after `pnpm install`:

    WORDS_OUT="$HOME/maws-words/add-machine" WORDS_ONLY='add-machine-*' pnpm shots:words
    tar -czf "$HOME/maws-words/add-machine.tgz" -C "$HOME/maws-words" add-machine

The archive is what comes back: it is handed from that Mac to the authoring session, and unpacked outside the repository. Before any picture goes to the owner, `_run.json` in it is read, and all of these must hold: each of the scenes below has an entry in `results` with `ok: true`; that entry's `build` starts with the first 12 hex digits of the head's commit; none of them is under `stale`; and every `notes` an entry carries has been read against its picture. A scene that is missing or not `ok` is taken again (`WORDS_ONLY='<its id>'`), not left out. Where no such Mac can run the rig, the fallback is the e2e group's own evidence: `scripts/ci-gate.sh . --gates e2e:ssh-add --runner macos --evidence`, whose report holds the screenshots the spec attaches at the same states.

The scenes: `add-machine-picker`, `add-machine-picker-search`, `add-machine-picker-empty`, `add-machine-picker-org`, `add-machine-typed`, `add-machine-typed-refused`, `add-machine-host-key`, `add-machine-host-key-not-kept`, `add-machine-host-key-jump`, `add-machine-password`, `add-machine-password-again`, `add-machine-passphrase`, `add-machine-challenge`, `add-machine-connecting`, `add-machine-ready-install`, `add-machine-ready-enroll`, `add-machine-ready-no-claude`, `add-machine-name-refused`, `add-machine-installing`, `add-machine-keys-match`, `add-machine-approve-again`, `add-machine-done`, `add-machine-done-no-claude`, `add-machine-done-pending`, `add-machine-already`, `add-machine-update`, `add-machine-updated`, `add-machine-failed-unreachable`, `add-machine-failed-host-key-changed`, `add-machine-failed-unsupported`, `add-machine-failed-linger`, `add-machine-failed-keys-mismatch`, `add-machine-failed-no-key`, `add-machine-failed-left`, `add-machine-org-row-update`, `add-machine-menu-greyed`.

## Interfaces and Dependencies

No new dependency: Node builtins, zod, and the system's `ssh`.

**1. The manifest**, asset `mawsd-<sha>.json`, on the release tagged `mawsd-packs-<UTC date of committedAt>`:

    {
      "version": 1,
      "commit": "<the full 40-hex hash>",
      "committedAt": "2026-12-01T05:14:09.000Z",
      "order": 12345 | null,
      "packs": {
        "linux-x64":   { "file": "mawsd-<sha>-linux-x64.tar.gz",   "sha256": "<64 hex>", "bytes": 0, "unpackedBytes": 0, "release": "<version>-<commit>-<content>", "glibc": "2.28" },
        "linux-arm64": { "file": "mawsd-<sha>-linux-arm64.tar.gz", "sha256": "<64 hex>", "bytes": 0, "unpackedBytes": 0, "release": "…", "glibc": "2.28" }
      }
    }

Each archive holds one top-level directory named by `release`. `ManifestPack` is one entry of `packs`.

**2. `mawsd install [--json] [--unprivileged] [--if-newer]`.** With `--json`, one object on stdout:

    { "ok": true,  "change": "installed" | "replaced" | "same", "release": { "release", "previous", "flipped", "pruned" } | null,
      "unit": { "name", "change", "file" }, "wrapper": string, "ref": string | null }
    { "ok": false, "reason": "newer" | "incomparable" | "unknown-release" | "other-profile" | "linger" | "no-user-manager" | "busy" | "failed", "detail": string, "user"?: string }

Exit codes are unchanged: 0, 1, and 2 where there is no unit manager; a refused `--if-newer` exits 1. As built (M1): `change` for an install with no release (a Mac, a scratch label) is mapped from the unit's (`loaded` installed, `updated` replaced, `unchanged` same); under `--if-newer` `same`, `release` names the installed release, unflipped. `linger` is answered for any lingering failure, flagged or not. As fixed after the branch review (Decision Log 43), lingering is asked before the unit is reloaded, enabled or restarted, inside the rollback: after `linger` no unit was started, a changed unit file is put back, and `current` is where it was before (or absent when there was none), so the next run moves it again; one that moved nothing (`same`) leaves it as it was. `other-profile`: under the lock, `--if-newer` reads the unit file's profile and refuses one that names another profile or none (A20). Under `--if-newer`, `same` restarts an active unit that runs another release, and `unit.change` then reads `updated`; one that runs this very release is left alone (RW11 H5). The SSH path runs it as `mawsd.js --profile <checked> --label dev.maws.mawsd install …` with `MAWS_USER_DATA` and `MAWS_MAWSD_LABEL` unset. `no-user-manager` is any unit error with exit 2. A usage error is still text on stderr before any JSON, and the lock's waiting line goes to stderr. `--unprivileged`: no `sudo` is started. `--if-newer`: A27's five steps under the lock, waiting at most 120 s for it (`busy`, exit 1). The lock is `~/.local/share/maws/mawsd/install.lock`, taken by every install of a pack on Linux and by no other install.

**3. The build identity.** `scripts/build-identity.mjs` exports `buildIdentity(root): { sha: string; committedAt: string; order: number | null } | null` (null: no git; `order` only on master's first-parent chain) and `compareIdentity(a, b): 'same' | 'older' | 'newer' | 'incomparable'` (A35; "older" means `a` is older than `b`). `committedAt` is HEAD's committer date as UTC ISO with milliseconds; it names the release's day and orders nothing. The app's build gains the define `__MAWS_SOURCE__`, that value. The pack's `package.json` gains `mawsd.sha`, `mawsd.committedAt` and `mawsd.order`, the same values; none changes a release's content hash, which leaves `package.json` out. `__MAWS_BUILD__`, `MainBuildSchema` and `DaemonStatusSchema` are unchanged. As built (M1): `compareIdentity` has this one home, and `src/mawsd/release.ts` imports it through `scripts/build-identity.d.mts`; a null identity on either side is `incomparable`. `buildIdentity(root)` is null unless `root` is the top of its git work tree, and the order needs a full history with `refs/remotes/origin/master` present. `pnpm mawsd:pack` computes the identity itself from the checkout; the release name's short commit stays git's own abbreviation (`git rev-parse --short=8`, which can be longer than 8), so compare a release name's commit with `status`'s, never with a cut of the full one. **What counts as a readable identity** in a release's `package.json`, for `mawsd install` and for M4's probe alike: `mawsd.sha` is 40 lower-case hex and `mawsd.order` is present and either null or a positive safe integer; anything else, a missing `order` key included, is `unknown`, and so is a `current` that exists and is not a link, whatever it holds (only a missing `current` is absent) (`releaseIdentity` in `src/mawsd/release.ts` is the reference). `__MAWS_SOURCE__` is defined in main's bundle only and is undefined under vitest. The enroll budgets live in `src/shared/machine/enroll-budgets.ts`, since the lint rule admits no import of the endpoint but its entry files.

**4. `src/main/ssh/`**

    listConfigHosts(deps: { fs; home: string }): { hosts: ConfigHost[]; problem: string | null }      // starts no process
    type ConfigHost = { alias: string; literal: { user: string | null; hostname: string | null; port: number | null } }
    resolveHost(target: SshTarget, deps: SshDeps): Promise<ResolvedHost>                              // the master's own arguments with -G, once, after a pick
    type ResolvedHost = { hostname: string; user: string; port: number; proxyJump: string | null; floor: 'yes' | 'ask'; keepsHostKeys: boolean }   // floor: what the master is given
    parseTypedTarget(text: string): { user: string | null; host: string; port: number | null } | null
    type SshTarget = { kind: 'alias'; alias: string } | { kind: 'typed'; user: string | null; host: string; port: number | null }
    openSshSession(target: SshTarget, deps: SshDeps, ask: (prompt: SshPrompt) => Promise<string | null>, signal: AbortSignal): Promise<SshSession>
    type PromptOrigin = { kind: 'host'; host: string; destination: boolean } | { kind: 'this-mac' } | { kind: 'unknown' }
    type SshPrompt = { kind: 'host-key'; origin: PromptOrigin; keyType: string | null; fingerprint: string | null; kept: boolean | null; text: string }
                   | { kind: 'passphrase'; origin: { kind: 'this-mac' }; key: string; again: boolean }
                   | { kind: 'password'; origin: PromptOrigin; again: boolean }
                   | { kind: 'challenge'; origin: PromptOrigin; text: string; again: boolean }
                   | { kind: 'confirm' | 'notice'; text: string }
    interface SshSession {
      resolved: ResolvedHost
      run(command: RemoteCommand, options?: { stdin?: Uint8Array | string | AsyncIterable<Uint8Array>; timeoutMs?: number; onProgress?(bytes: number): void }): Promise<{ code: number; stdout: string; stderr: string }>
      onLost(listener: (failure: SshFailure) => void): void
      close(): Promise<void>
    }
    type RemoteCommand = { program: string; args: string[] } | { sh: string } | { script: string }   // A16's three forms
    classifySshFailure(stderr: string, cancelled: SshPrompt['kind'] | null): SshFailure
    type SshFailure = { reason: 'no-such-host' | 'unreachable' | 'refused-port' | 'auth' | 'host-key-refused' | 'host-key-changed' | 'host-key-strict' | 'cancelled' | 'connection-lost'; technical: string }

`openSshSession` rejects with an `SshFailure`; aborting `signal` rejects it too and leaves nothing behind (A33). `ask` answering null is a cancel, and the first cancel ends the opening: the master is ended, questions still queued are answered null without being asked, and the opening rejects `cancelled`, or `host-key-refused` for a host-key question. As built (M3), additions to the above: `ask` is `(prompt, withdrawn: AbortSignal)`, the signal aborting when ssh drops the question's helper (how a notice ends) or the opening stops; `resolveHost` takes an optional abort signal; `SshDeps` is `{ program; configFile?; spawn; env; tmpDir?; node? }`; `run`'s `timeoutMs` rejects with `SshTimeout` (the channel ended, the session usable), a `RemoteCommand` outside A16 throws a plain `Error`, and stdout past 4 MiB rejects rather than return clipped; `sshEnvironment(appEnv, loginShellEnv)` takes `SSH_AUTH_SOCK` from the login shell only when the app has none; `SSH_PROGRAM` is `/usr/bin/ssh`. The master counts as up once its control socket appears, which ssh makes only after sign-in. A channel exiting 255 is checked with `-O check`: with the master gone it is `connection-lost`, otherwise 255 is the remote command's own code. The module does not detect `unusual-home`; M4 does, before it builds a command. `kept` is null for a host that is not the destination. `run` rejects `connection-lost` when the master is gone.

**5. `src/main/ssh-add/`** (M4)

    probeMachine(session): Promise<MachineFacts>
    type Identity = { sha: string; order: number | null }
    type Installed = { state: 'absent' } | { state: 'unknown' } | { state: 'identified'; identity: Identity }
    type MachineFacts = {
      os: string; arch: string; user: string; home: string; homeWritable: boolean; freeBytes: number | null
      libc: { kind: 'glibc'; version: string } | { kind: 'musl' } | null
      userManager: boolean | null; linger: boolean | null; unitProfile: string | null
      profile: string; wrapper: string | null
      ref: string | null                                                       // status's, else the identity file's
      installed: Installed                                                     // Linux: no current; a current with no readable identity; or its identity
      status: { running: boolean; commit: string | null; ref: string | null } | null   // null: no wrapper
      keys: { enrollment: 'none' | 'hub-confirmed' | 'org-listed'; name: string | null; org: string | null; ref: string; delegated: boolean; keyId: string | null } | null
      claude: boolean
    }
    packSource(deps: { base: string; fetch: typeof fetch; build: (Identity & { committedAt: string }) | null; cacheDir: string }): { fetch(arch: 'x64' | 'arm64', onProgress): Promise<{ archive: string; pack: ManifestPack }> }   // rejects no-pack, download, damaged
    installMawsd(session, facts, pack, onProgress): Promise<{ change: 'installed' | 'replaced' | 'same'; release: string }>      // rejects no-room, copy, linger, install, not-started, newer, incomparable, unknown-release
    orderBuilds(app: Identity | null, there: Installed): 'absent' | 'unknown' | 'same' | 'older' | 'newer' | 'incomparable'

As built (M4), additions to the above: `MachineFacts` also carries `unitRunningProfile` (beside `unitProfile`, the configured one), `unitUnreadable` (what of the unit could not be established, refused as A20's), `unusualPath` (a home or profile holding a newline, CR, NUL or single quote, refused `unusual-home` before any path is printed) and `diagnostic` (a probe command that did not answer as it should, bounded); `status.running` is true only on exit 0, exit 3 is not running with its ref, and `keys: null` means not read, never `enrollment: none`. A probe script that fails is refused `unsupported` with the diagnostic. `refuseMachine(facts, pack | null)` makes the refusals of A18 and A20 (the glibc floor asked only when a pack is passed). `packSource` also has `manifest({ signal })`, which the check reads for the floor and sizes before anything is fetched, and `fetch(arch, onProgress, { signal })`; a fresh commit's manifest is asked five times over about a minute (5, 15, 20, 20 s) before `no-pack`, and a stop rejects `download`. `installMawsd` always uploads (whether to install is the run's, through `orderBuilds`: an add whose build is `same` does not call it), on one channel whose `sh` script makes its own upload directory, unpacks the archive from stdin, runs the install and removes the directory through a trap whatever the end; it answers `{ change, release, leftover }`, `leftover` naming an upload directory the machine could not remove; it also rejects `no-user-manager`; an install that waits on the machine's lock more than 120 s answers `busy`, read as `install`. Every remote command is one physical line (A16; a csh login shell refuses a newline inside quotes), and both builders refuse a newline, CR or NUL. MB are 10^6 bytes.

`orderBuilds` answers how the machine's build stands to the app's: `absent` when there is none there, `unknown` when what is there has no readable identity, `same` for the same full commit before anything else, and `incomparable` whenever either has no order or two different commits share a count.

**6. `ssh.*`**, in `src/shared/ipc/schema/ssh.ts`, owner `main` (an update of a machine is `ssh.upkeep.*` since RW11 H5: `ssh.links`, its event, `machine.update`, `purpose` and the outcomes `updated` and `current` below are gone):

    ssh.hosts          void -> { hosts: Array<ConfigHost & { machine: { ref: string; name: string; update: boolean } | null }>; problem: string | null }
    ssh.links          void -> { links: Array<{ ref: string; host: string; update: boolean }> }
    ssh.add.start      { target: { alias: string } | { typed: string }; purpose: 'add' } | { machine: string; purpose: 'update' }
                       -> { ok: true; run: number } | { ok: false; reason: <org.enroll.start's reasons> | 'busy' | 'sign-pending' | 'no-link'; detail: string }
    ssh.add.status     void -> SshAddStatus
    ssh.add.checkName  { run: number; name: string } -> { ok: true } | { ok: false; reason: <org.enroll.start's reasons>; detail: string }
    ssh.add.install    { run: number; name: string } -> the same answer; ok moves the run on from `ready`
    ssh.add.answer     { run: number; prompt: number; answer: string | null } -> void     // never logged
    ssh.add.approve    { run: number } -> void                                            // after a cancelled confirmation
    ssh.add.cancel     { run: number } -> void
    events: ssh.add.changed (SshAddStatus), ssh.links.changed (the links)

    type StepId = 'connecting' | 'checking' | 'installing' | 'enrolling' | 'approving' | 'done'
    type SshAddStatus = null | {
      run: number
      purpose: 'add' | 'update'
      host: string                          // the alias, or the typed target as written
      target: { alias: string } | { typed: string } | { machine: string }   // how the run was started, which Try again starts again (an update: its machine's ref)
      step: StepId | 'ready' | 'failed'
      steps: Array<{ id: StepId; state: 'waiting' | 'running' | 'done' | 'failed' }>     // the ones this run lists, each with its own mark
      prompt: (SshPrompt & { id: number }) | null
      ready: { platform: 'linux' | 'darwin'; installs: boolean; name: string; nameLocked: boolean; claude: boolean } | null
      progress: { phase: 'download' | 'copy' | 'install'; done: number; total: number | null } | null
      keys: { name: string; ref: string; keyId: string } | null     // set once they matched
      approval: 'open' | 'cancelled' | null
      outcome: { kind: 'added'; name: string; version: number; synced: boolean; claude: boolean }
             | { kind: 'pending'; name: string; waits: 'retrying' | 'blocked' | 'refused' } | { kind: 'already'; name: string } | { kind: 'updated' | 'current' } | null
      failure: { reason: string; step: StepId; values: Record<string, string>; technical: string; left: 'unsigned' | 'signed-fork' | 'unsure' | 'unknown' | null } | null
    }

`failure.reason` is one of §12's, or `enroll-problem`, `start-refused` or `sign-refused` with the org's own reason in `values.reason`. As built (M5, `src/shared/ipc/schema/ssh.ts`): `values.name` is set whenever the run has a name, `values.hub` on `hub-unreachable`, `values.org` on `other-org`, `values.hostname` (the alias or typed host) on `host-key-changed`, `values.origin` on `host-key-refused`; `step` is `ready` at the name step and `ready.installs` decides Install or Enroll; the steps drop `installing` when nothing installs and are Connecting, Checking, Done for `current` and for an `already` that installed nothing (one that installed keeps Installing); `approval: 'cancelled'` offers Approve…; a Cancel or close on an ended run clears it (status null). The enroll step's technical text names only hub error words the run knows (`HUB_ERRORS`, from the hub's code) and otherwise only the exit and status. A malformed target is refused `invalid_input`. Under `MAWS_DEV_ORG` there is no run: starts answer `busy`, status is null, `ssh.hosts` and `ssh.links` answer. Every refusal the enrollment makes before the signer is asked carries `kept: false`. `failure.technical` for the enrolling and approving steps is composed in main from validated fields (§12). `outcome.kind: 'pending'` and `failure.left` are the rows of A34's table; `left` is null for a failure before the code was written.

The run's port (M5), which the org session provides:

    type EnrollPort = {
      mayEnroll(): Extract<EnrollStartResult, { ok: false }> | null       // names no machine; asked before anything connects
      checkName(input: { name: string }): Extract<EnrollStartResult, { ok: false }> | null
      running(): boolean
      signPending(): boolean                                    // the signer holds a state that has not settled
      classify(ref: string, keyId: string): Promise<{ kind: 'listed'; version: number } | { kind: 'pending'; waits: 'retrying' | 'blocked' | 'refused' } | { kind: 'fork' } | { kind: 'none' }>   // the verified head read again, then the slot, as one snapshot (re-read while the head's identity moves)
      start(input: { name: string }, asker: ClientId): Promise<EnrollStartResult>             // owner 'ssh'
      status(): OrgEnrollingStatus
      onChanged(listener: () => void): () => void
      matched(generation: number, digest: string): void
      approve(input: { generation: number; digest: string }): Promise<SignResult>             // as 'ssh'; refused before `matched`
      cancelRun(input: { generation: number | null }, asker: ClientId): EnrollCancelResult    // as 'ssh'
      head(): Promise<{ org: string; hub: string; version: number; lists(ref: string): { name: string; keyId: string } | null; certified(ref: string): boolean; boundName(ref: string): string | null } | null>
      reread(): Promise<void>                                    // the verified head from the hub, before any decision resting on its not listing a ref (A19)
      onEnded(listener: () => void): () => void                  // the org session's sign-out or close: the run stops as a Cancel does (§11)
    }

`Enrollment` (`src/main/org/enroll.ts`) changes to carry it: `start(input, asker, owner)`, `approve(input, by)`, `cancelRun(input, asker, by)` with `owner` and `by` one of `'sheet' | 'ssh'`, `matched(generation, digest)`, `mayEnroll()` and `checkName(input)`. `OrgEnrollingStatusSchema` gains `owner: z.enum(['sheet', 'ssh'])`. A refused `SignResult` gains `kept: z.literal(false).optional()`: present when the signer returned before its slot was written, absent when it cannot say.

`MachineStateSchema` (`src/shared/ipc/schema/machines.ts`) gains `build: z.string().optional()`: the handshake's build text, while an RL2 link is up; main to renderer only.

**7. The links file**, `<userData>/ssh-machines.json`, mode 0600, written whole through a rename:

    { "version": 1, "machines": [ { "ref": "<machine ref>", "host": { "alias": "build-box" } | { "typed": "dev@build-box.example.com:2222" },
                                    "platform": "linux" | "darwin", "arch": "x64" | "arm64",
                                    "mawsd": { "sha": "<hash>" | null, "stands": "same" | "older" | "newer" | "incomparable" | "unknown", "against": "<the app's full commit it was compared with>", "build"?: "<commit seen running>" | null } | null } ] }

A file that does not read is logged and read as empty, as `known-machines.json` is. As built (M5): a record that hides the mark names the build it hides by its full `sha` when that read, and only when it did not by `build`, the commit seen running (its `status` over this SSH connection, else the handshake's); a record naming neither hides nothing. Nothing is dropped while no head is held; one link per host; done (pending) writes no link; a link for an add needs the run's recorded match.

**8. The window.** `src/renderer/src/machines-add/copy.ts` holds every string of §12 and §13, the failures as one table keyed by reason. The dialog kinds are `addMachine` (the picker; it carries the chat's id, or none) and `sshAdd` (the sheet).

## Decision Log

1. **2026-12-01, the verification.** One independent spec review and one adversarial buildability review of the execution section, both by `doperpowers:adversarial-reviewer`, before execution; the branch review at the end is `doperpowers:review-code` at xhigh, the multi-lens panel. The reasons are in the paragraph that opens Execution. Both reviews ran at `21051b827`.
2. **2026-12-01, the brief against the code: the enrollment sheet's path.** The brief cites `src/renderer/src/settings-tab/EnrollSheet.tsx`. The file is `src/renderer/src/settings-tab/org/EnrollSheet.tsx`. The code wins; this document uses the real path.
3. **2026-12-01, the brief against the code: the pin.** The brief read master `d77156425`. This document was checked against `5fc131cb7`, the worktree's base. The line numbers the brief cites were not carried over; the claims were re-read.
4. **2026-12-01, the brief against the code: `install` on a host with no user manager.** The brief says `install` "exits 2 and writes nothing" there. It exits 2, but by then it has copied the release, pointed `current` at it and written the wrapper, and it keeps them when no unit file existed before (`installDaemon` in `src/mawsd/install.ts`, `noManagerEver`): only the unit is missing. So the check step refuses such a host before anything is copied (A18, A27), instead of relying on `install` to leave nothing behind.
5. **2026-12-01, the brief's pipe, changed: no `--wait`.** The brief proposes `enroll --wait <s>`, which ends when the org lists the machine. With MAWS comparing the keys before the approval (the ticket's decision), a waiting `enroll` would hold the machine's side open across the comparison and Touch ID. `enroll` runs without `--wait` and answers exit 4 once the key is posted; `endpoint sync` after the sign does what the wait's end did (A28, A30).
6. **2026-12-01, a failure the brief lists that the design removes.** "On a Mac, no GUI login session, so the LaunchAgent cannot load" is a failure of installing on a Mac. Nothing is installed on a Mac (the owner's ruling), so MAWS meets it only as a `mawsd` that does not answer, which has its own words (A18).
7. **2026-12-01, node-pty's build, narrower than the brief's reading.** P5 O2's Decision 19 reads "node-pty is built with node-gyp at install on Linux. Rejected: a prebuilt fork; a vendored binary." Building it in CI is still a node-gyp build from the pinned source, and still neither of the rejected things. What changes is "at install", for a pack CI builds. The amendment below says exactly that, and the on-host build stays.
8. **2026-12-01, the system ssh, probed.** Before this document was written, `/usr/bin/ssh` (`OpenSSH_10.5p1`) was driven on the authoring Mac against `/usr/sbin/sshd` started unprivileged on loopback with scratch keys. Observed: a first contact and a passphrase both reach an askpass helper under `SSH_ASKPASS_REQUIRE=force` with `SSH_ASKPASS_PROMPT` unset (texts in A13); `yes` writes `known_hosts`; `no` exits 255 "Host key verification failed."; a changed key exits 255 with no question; an unknown key prints "Permission denied (publickey)."; a closed port "Connection refused"; an unknown name "Could not resolve hostname"; `ssh -G` resolves an alias from an included file; channels through a master pass stdin and a remote exit code.
9. **2026-12-01, the brief against the code: an unsigned enrollment is not harmless.** The brief lists "already enrolled (`--replace` path)" as one more case to word, and treats a stopped run as retryable. The hub makes a machine's row at the redemption and activates it when the key is posted, signed or not; it then refuses a new enrollment under that name (`409 name-taken`, `apps/desk-hub/src/objects/registry.ts`), while the app refuses to re-enroll a machine the org state does not list (`no-machine`, `src/main/org/enroll.ts`). So a run that stops between the key and the sign locks its name. The first answer to this, an automatic undo (A31), was withdrawn the same day (entry 12).
10. **2026-12-01, facts the brief gave from memory, not relied on.** The brief's size estimate for a pack (about 30 MB of Node per architecture) and its account of VS Code and Zed were marked as recollection. Nothing here depends on either: M2 measures the packs, and the manifest carries the sizes.
11. **2026-12-01, the three open calls, settled by ux-wave.** (a) The Org page's "Enroll a machine…" opens the same picker (A3); before, it kept today's sheet. (b) Exactly one explicit press comes before Touch ID, and it is the step-up confirmation's Continue, which every org signature already has; once the keys match the sheet goes straight to that confirmation and adds no Approve button of its own (A30). The first text said the Touch ID prompt opened by itself with no press at all, which missed that the signer already shows the native confirmation first. (c) Packs go to one prerelease per UTC day, with no pruning for now (A24), as first written.
12. **2026-12-01, the automatic undo is removed (A31 withdrawn; A34 in its place).** A31 had a stopped run unenroll the machine and delete its hub row. Both reviews showed three ways it does harm: it can destroy a key that a signed state already kept by the signer lists, since the approval can answer a hub error after the proposal is durable (`src/main/org/signer.ts`); it can strand the name when the unenroll succeeds and the hub's delete times out; and it can delete a row this run does not own (another admin's, or one this Mac is behind on). A run that stops after the key now says what it left and what to do, and destroys nothing. The name lock is the gap the enrollment sheet already has; the fix belongs at the hub, keyed to the attempt, and is a backlog ticket.
13. **2026-12-01, no inferred re-enrollment (A19).** The first table re-enrolled a machine whenever the org head listed the ref the target reported. A reported ref proves nothing about which machine it is, and a re-enrollment's redemption fences the listed machine's credential and ends its streams before any key is compared. The SSH path now only ever makes a new enrollment: a listed ref with no matching key on the target is refused with words that send the person to that machine's row, and only a matching key is treated as the listed machine.
14. **2026-12-01, an enrollment has an owner (A36).** The first text gave the run the enrollment's global `cancel()` and left `org.enroll.approve` able to approve any generation. With one enrollment in main and two surfaces, the sheet could approve an SSH run's enrollment before its keys were compared (its `EnrollNewMachine` takes up a running one), and either could cancel the other's. Each generation is tagged at its start and main enforces approve and cancel by owner; the SSH run's approval also needs its recorded match; its cancel is the scoped one.
15. **2026-12-01, `enroll`'s deadline (A28).** The first text bounded the command at 180 s and overlooked that, without `--wait`, the command line itself gives up on the daemon after 10 s while the endpoint may work for 150 s. The command line's deadline now covers the work, apart from the wait for the listing; and since a Mac target may run an older command line, a result that is neither a success nor a known refusal is reconciled against the machine's own `keys --json`.
16. **2026-12-01, a floor under the host check (A11).** The first text left `StrictHostKeyChecking` to the person's configuration. Under `no` or `off`, ssh accepts a changed host key, and this connection installs a daemon and enrolls a machine. A stricter setting is kept, a weaker one is raised to `ask`, and a `known_hosts` that keeps nothing counts as unverified. Probed: entry 27.
17. **2026-12-01, channels fail closed, and nothing is forwarded (A11).** The first channel form fell back to a fresh connection when the master was gone, which an agent's key could complete silently. Channels now run with no configuration and a proxy command that fails, so only the master's connection can carry them; agent and X11 forwarding are off on the master and on every channel.
18. **2026-12-01, no raw output from the step that carries the code (§12).** Technical details were "the last lines the failing program printed" for every step. The machine controls what `enroll` prints and can echo the code. That step's output is reduced to bounded, validated fields in main and never kept, logged, sent or shown raw.
19. **2026-12-01, what orders two builds, and where (A35, A27).** The first text ordered builds by committer time, read on this Mac at the check. Committer times tie (`4348b94e4` and `b88a4a959` share one second), an unknown time was assumed older, and the check on this Mac could be stale by the install. Builds are now ordered by the full commit and a first-parent count on a named line; builds that cannot be ordered are reported as that and never replaced; and the comparison that decides is made on the machine, under a lock that `mawsd install` holds through activation and rollback. Each upload has its own directory. Entry 35 later took the named lines away: only master orders.
20. **2026-12-01, the full commit pins the pack (A24).** Assets and the cache were keyed by the first 8 hex digits, and a rerun replaced a commit's assets. They are keyed by the full hash, the manifest must name the app's own commit, a whole set is never replaced, and publication is serialized per commit.
21. **2026-12-01, listing runs nothing (A6).** The first text ran `ssh -G` for every alias to show its resolved address. `ssh -G` runs `Match exec` commands. The list is now a parser's, with the literal details of each alias's own block, and `ssh -G` runs once for the host the person picks. This narrowed the owner's first answer of 2026-12-01, that each row show what `ssh -G` resolves. **The owner ruled on it the same day: the picker shows only literal values.** A row whose address comes from a `Host *` default, an included default or a `Match` block shows its alias alone.
22. **2026-12-01, a question carries its origin (A13).** Every dialog named the destination. With a jump host, ssh asks about the jump through the same helper, and a server writes the text of its own challenges. A question now carries the host it concerns, read from ssh's own text; a server's challenge is labelled as the server's, and only ssh's own passphrase sentence at the start of the text is a local key's.
23. **2026-12-01, no sudo, ever (A27).** The first text accepted `mawsd install`'s fallback, `sudo -n loginctl enable-linger`. The SSH path now installs with `--unprivileged`, which never starts sudo and answers with the command for the person to run.
24. **2026-12-01, the stamp stays out of strict IPC (M1).** The first text added a field to `__MAWS_BUILD__`, which is spread into two strict status objects (`host.status`, `daemon.status`) and would have broken both. The new fields are a define of their own, and both statuses pick their fields by name.
25. **2026-12-01, three smaller changes from the reviews.** A session being opened takes an abort signal and leaves nothing behind (A33). The status names each step's own state and the failed step, so a sheet mounted after a failure draws it right (§4, Interfaces 6). And the proofs Acceptance needs were made explicit: the walk that adds a host without Claude Code and reopens the picker (M6), a fixture per enrollment failure made by the endpoint's own command (M5), the read-back recipe that waits for the pushed commit's run and checks both archives (Concrete Steps), and the pictures' command with the check of `_run.json` (Concrete Steps).
26. **2026-12-01, the milestones.** M1 was split in two: `mawsd`'s side (the identity, the install's flags and lock, `enroll`'s deadline, the two projections) and the packs (the workflow and its publication). They are proven differently, one by unit tests and one on GitHub, and the packs consume what the first produces. The later milestones moved down by one.
27. **2026-12-01, the system ssh, probed again.** Three of the revision's rules were tried on the authoring Mac against two scratch `sshd`s before they were written. Through a jump host, two first-contact questions reach the helper, each naming its own host. Under a configured `StrictHostKeyChecking no`, ssh accepted a changed key and ran the command; with `-o StrictHostKeyChecking=ask` it refused, exit 255, with no question; `ssh -G` reports that setting as `stricthostkeychecking false`. A channel run as `ssh -F /dev/null -S <socket> -o ControlMaster=no -o BatchMode=yes -o ProxyCommand=false` ran through a live master and exited 255 with the master gone, where the same channel without `-F /dev/null` and the proxy command ran its command on a fresh connection.
28. **2026-12-01, round two: the floor is evaluated on the master's own command (A11).** The first revision read `ssh -G -- <destination>` and passed nothing when it said `true`. ssh evaluates `Match` against the command it is given, so a plain `-G` and the master, which has `-N`, can resolve the host check differently: probed on the authoring Mac with a `Match sessiontype none` block, `ssh -G` answered `stricthostkeychecking true` and `ssh -G -N` answered `false` for the same alias, and a typed `-p` showed in the answer too. The evaluation is now the master's own argument list with `-G`, and the master always carries the floor explicitly, `yes` or `ask`.
29. **2026-12-01, round two: a stopped run is classified by evidence (A34).** The first revision read the signer's slot and said "nothing was signed" when it was empty, and prescribed `mawsd endpoint unenroll`. The signer clears its slot when the held chain adopts the state, so an empty slot can be a settled sign; a held slot can be a fork that needs the person; and a Cancel right after the code proves nothing about the hub. The run now joins any approval in flight and classifies the exact candidate against the verified head, read again, and the slot. "Nothing was signed" is said only when the signer was never asked or its refusal carries `kept: false`. No words of the app prescribe destroying a key; `other-org` and `left-enrolled` were reworded, `listed-there` added for a machine that says the org lists it, and the head is read again before any "does not list" row of A19.
30. **2026-12-01, round two: the install lock is Linux's (A27).** The first revision had every install take the lock. Stock macOS has no `flock`, and the packaged app runs `installDaemon` at every start. The lock is taken only where an install can change the Linux `current` release, unflagged pack installs included.
31. **2026-12-01, round two: three states of what is installed (A17, A27).** `installed: null` stood for both "nothing there" and "something there whose identity cannot be read", and every pack made before this work is the second. They are told apart at the probe and under the lock; a release with no identity is refused `unknown-release`, never taken for older or absent, and has a manual way forward; the same full commit is checked before any order.
32. **2026-12-01, round two: may-enroll is asked before SSH and apart from the name (§11).** One `check` judged the authorization and the name together, so a start with no name yet either skipped the authorization or was refused for the name. `mayEnroll` is asked before anything connects and `checkName` at the name step, and both again before the mint.
33. **2026-12-01, round two: the server's envelope first (A13).** The kinds were tried with the first-contact form first, found by a phrase inside the text. A server's challenge could imitate it. The envelope is recognised before the body is read, and the local forms are anchored.
34. **2026-12-01, round two: a recorded refusal names what it was compared with (A32).** A link remembered `newer` or `incomparable` for a machine's build with no memory of which app decided it, so an updated app would have kept hiding the mark. The record carries the app's commit and is used only by that build.
35. **2026-12-01, round two: only master orders (A35).** The first revision gave a `packs/<name>` branch a line of its own. A branch can be rewritten, and two lines' counts look alike. Only a commit on master's first-parent chain has an order; every other pack is incomparable; two different commits with one count are refused. M4's update proof states the lineage it gives its two packs.
36. **2026-12-01, round two: M6's two windows share a seeded enrollment.** The Org page's fixture refuses `org.enroll.start`, so the walk could not start a sheet enrollment. The scenario seeds a `sheet`-owned running enrollment that both surfaces see; two real starts racing stay M5's, on the real module.
37. **2026-12-01, round two: the release recipe reruns for real.** "A second push of the same commit" could be read off the first run's result. The recipe reruns the run, waits for its second attempt, and compares every asset's id and digest before and after.
38. **2026-12-01, M1 as built: a `linger` answer leaves `current` as it was (A27).** The first text said the unit was already running when unprivileged lingering failed. `mawsd install` rolls the activation back on a lingering failure, as it did before this work, and M1 kept that: after `linger`, `current` is where it was before the install, and the next run, once the person has turned lingering on, completes it. The reason's fix already says "then try again", and Acceptance 6 asks only for the `linger` end with its command (Interfaces 2).

39. **2026-12-01, M3's review: the master's lifecycle is forced, and a cancel ends the opening (A11, A15, §12).** A configured `BatchMode yes` would silence the questions and a configured `ForkAfterAuthentication yes` would background the master, so both are forced off on the master (the second only from OpenSSH 8.7, read from `ssh -V`, so the floor stays 8.4: macOS 12, which Electron 44 still runs on, ships 8.6). A cancel latches: ssh could otherwise try another key and ask again, or come up live after Cancel. A server can reflect an answer into its later messages, so after the first answer a connection failure's details hold only ssh's matched words; a server's later question stays its own text, shown as the server's, since redacting it would mean keeping answers. The older OpenSSH texts of the prompt fixtures are composed from source; M4's VM records a second generation live.

40. **2026-12-01, M2's review: a deletion needs an inventory one response holds (A24).** A rerun that lists a day's release page by page can miss the manifest while another commit's publisher shifts the pages, and GitHub serves a stale 404 to a download URL asked before its asset existed; together they could replace archives a published manifest vouches for. Deletion now needs two whole single-page listings with no manifest, and the URL only vetoes. The cost: past about 33 commits' packs in one UTC day, a half upload is not recovered by a rerun and needs a hand. The packs carry node-pty only as Linux loads it, which cut them from 77 MB to 62 MB; the Mac pack the remote bench builds stays whole.

41. **2026-12-01, M4's review: a Cancel during Installing lets a started install finish (§11, §12).** OpenSSH does not signal a non-PTY remote command when its channel closes, and the install is this build's, under the machine's lock with `--if-newer`, and idempotent; killing it between copy and activation is the riskier act. The install's lock wait is bounded (`busy`, read as `install`), so a blocked install cannot activate long after. The coordinator's condition, adopted: the person is never told nothing was installed; the run ends `install-stopped`, "mawsd may still finish installing on {host}", and the next pick only enrolls.

42. **2026-12-01, M5's review: what a hub refusal leaves (A34).** The first table sent "the hub refused it" to `signed-fork`, whose words say another state holds the version. A refusal is an HTTP answer, not a competing state: a 503 is reposted by the signer, and an Access block or a 403 `not-a-member` holds the state until access returns. So only the signer's own fork verdict ends `signed-fork`; any other held state ends done (pending), and where the signer will not post it again by itself the pending words drop "It settles by itself". Both send the person to Settings › Org, so a fork verdict that lags the head by a moment costs no wrong instruction. Checked against what that page shows for each cause the signer does not retry (`src/renderer/src/settings-tab/org/OrgGroup.tsx`, `ORG` in `settings-tab/copy.ts`): a refused slot reads "The hub refused version {n} · {why}" in the warning colour with Discard (`ORG.pendingRefused`), whatever the refusal; an expired Access sign-in shows on the Hub row as "Sign-in expired" with "Sign in again" (`ORG.hubAccess.expired`, `ORG.signInAgain`); and a 403 `not-a-member` as "The hub no longer admits this account" (`ORG.hubAccess.denied`), the slot's refusal beside it. Each names its cause there. But a refused slot does not read as pending on that page, so ux-wave ruled one new string for that case only: "Settings › Org shows why the hub refused it." after "Signed. The hub hasn’t confirmed it yet."; a blocked hub keeps "Settings › Org shows it as pending." (the slot is pending there, beside the Hub row's notice) and a retrying one keeps "It settles by itself; …". The pending outcome carries `waits: 'retrying' | 'blocked' | 'refused'`. The signer has no "will not retry" fact (it reposts any candidate that is not a fork while the hub's head is still its parent), so `waits` follows what it records and the page draws: `blocked` when its hub is off or the slot is held unsent, `refused` when the slot records any refusal but its own lost race (`isRaceRefusal` in `src/main/org/signer.ts`), `retrying` otherwise. A 503 thus reads as refused, as the page shows it, and may still settle on a later post.

43. **2026-12-02, the branch review (xhigh panel at `ed0b7a8a8..25c305d6d`): 25 findings fixed, 3 shipped with, 1 dismissed.** The ones that changed a statement here:
    - **The host check's exemptions (A11).** A configured `NoHostAuthenticationForLocalhost`, `VerifyHostKeyDNS` or, on Apple's ssh, `NoHostAuthenticationForProxyCommand` returns before the `known_hosts` check, so the floor alone did not hold for a loopback, an SSHFP record or a proxied destination. The master now overrides all three. Probed on the authoring Mac's OpenSSH 10.5 against a scratch `sshd` under `StrictHostKeyChecking yes` and an empty `known_hosts`: the localhost exemption and the proxy exemption (through `ProxyCommand` and `ProxyJump` alike) each connected with exit 0, and each override made it exit 255, "Host key verification failed". `VerifyHostKeyDNS` needs a DNSSEC-signed record and was checked only through `-G`.
    - **Answers in diagnostics (A15).** Remote output after sign-in can echo an answer, so "held only until written" could not keep one out of Technical details. Answers are kept until the run's connection is closed, to replace them.
    - **The install on the machine (A20, A27, Interfaces 2).**
      - The profile is rechecked under the lock, and a unit with no profile assignment is refused.
      - The install names its profile and label rather than inheriting them.
      - `same` restarts an active unit that runs another release, and an update is "up to date" only when the running daemon's commit is this build's.
      - Decision Log 38's rollback is kept and made whole: lingering is now asked before the unit starts, so a `linger` answer leaves no new daemon running.
    - **A18's userland.** A 32-bit userland is refused before any copy.
    - **The failure words (§12).**
      - `no-key` also covers no key read.
      - The changed-key command names what ssh printed, quoted.
      - The linger command appears only for a user name that is one shell word.
      - The check, the copy and the install each have their own limit.
    - **Ownership and ends (A5, A33, A36).**
      - A start belongs to its picker.
      - The master's process group is killed when it exits.
      - Quit waits for every teardown.
      - An Org-page Discard retires the SSH run's generation.
    - **Shipped with** (rows in `docs/tech-debt-tracker.md`): a refresh failure turning a provable pending into `unsure`; a picker row relinked in another window; a corrupted manifest cache not evicted.
    - **Dismissed:** binding the pairing secret to the observed ref. The secret goes only to the admin's own screen, both ends already hold it, and the ref is the target's own claim at both reads.

44. **2026-12-02, the confirming review of the fixes (high, at `25c305d6d..67673c9bb`): 18 resolved, 7 partly, and 10 more, all fixed.**
    - **Quit.** The shutdown coordinator's shared one-second bound could cut the SSH teardown off, so it gained a last step that is synchronous (A33).
    - **The profile under the lock (A20).** It now runs the probe's own script rather than reading one file.
    - **The scrub (A15).** It works at the source, before clipping and serialization, and covers JSON-escaped forms.
    - **The run keeps no facts once it ends.** Its raw `MachineFacts` are dropped once it is terminal.
    - **The changed-key command.** It shows only when ssh named both the entry and the file. Otherwise the card reads, by ux-wave's ruling, "If you expected this, remove the old key from your known_hosts, then try again. If not, don’t connect."
    - **`no-key` (ux-wave's ruling).** It reads "MAWS couldn’t check {host}’s key", and Technical details name the side.
    - **The unit and the lookup.**
      - A unit that runs but is disabled is enabled and restarted on a same-release repair (A27).
      - The Claude Code lookup ends its whole process group, and a timeout is unknown (A21).
      - Under csh the lookup is `which claude`, since tcsh refuses `-l` with `-c` and has no `command -v`.
    - **Refused at the check (A16).** A `!` in the path under a csh-family shell is `unusual-home`, whose fix line was widened past "a quote" to cover it (ux-wave's ruling: "Its path has a character the shell there would misread. Enroll with a code.").
    - **A late `no-link`** closes only its own picker (A5).

45. **2026-12-02, the last review round (medium, at `67673c9bb..fdac8886d`).** Four fixes:
    - **The scrub.** Decision Log 44's scrub at the source rewrote the machine's output before the probe and the installer parsed it, so an answer that is part of a real path corrupted the path. The run now parses the original bytes and scrubs only the diagnostic copies, whole, before clipping (A15).
    - **The user manager under the lock.** One that does not answer is refused before anything changes (A20).
    - **The apply.** It reports whether it started a fresh process, so the installer restarts once at most (A27).
    - **The stderr tail.** The transport's tail starts at a whole line.
    - **Shipped with:** an empty askpass directory left by a quit during `mkdtemp`, and a lookup child left on a remote with neither `setsid` nor job control (rows in `docs/tech-debt-tracker.md`).

## The charter's Decision Log entry

M2 commits this entry at the end of `docs/charter.md` §19, and a dated line under Decision 19 of `docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md` that points to it.

> - 2026-12-01 (ux-wave, from the facts of board ticket 934; `docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md`, A23 to A27): P5 O2's Decision 19 (`docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md`, "node-pty is built with node-gyp at install on Linux") is amended. node-pty is still built from its pinned source with node-gyp, and is still neither a prebuilt fork nor a binary in the repository; but a Linux pack may now be built off the machine that runs it. A workflow on GitHub's hosted Linux runners builds the linux-x64 and linux-arm64 packs of every push to master and publishes them as release assets named by the full commit, one prerelease per UTC day, a published set never replaced; the app installs the pack of its own commit on a host over SSH, with no sudo. Building on the host from a checkout (`devenv/setup.sh`) stays, for a devcloud host and a developer's machine. Why: Add machine… over SSH must need nothing of the target but SSH, a systemd user manager and outbound HTTPS to the hub; building there needs Node, pnpm, a compiler, apt through sudo and a copy of the repository. A pack runs where the glibc its binaries were built against is present; its manifest states that floor and the app checks it before it copies anything. D-11 is unchanged: the app stays macOS arm64. The gate offload's Decision Log 53, which took every job off pushes to master for cost, is not reversed for the gates: this workflow is the one job a push to master runs, on hosted Linux, which costs a public repository nothing.

## Outcomes & Retrospective

**What landed.** Add machine… over SSH, end to end, in seven milestones:
- `mawsd`'s side: a build identity, `install --json --unprivileged --if-newer` under a lock, and the `linger` rollback;
- per-commit packs, built in CI and published to a day's release, never replaced once whole;
- an SSH module over the system client with a forced host-check floor and an askpass helper;
- the check and the install over one master;
- the run with its own enrollment generation, its key comparison and A34's honest ends;
- the window: the picker, the sheet, the questions and every failure card.

Acceptance 1 to 15 are proven:
- items 6 and 12 on a real Ubuntu host with no sudo started, twice: M4, then M7 on the merged head;
- item 15 by publication and a rerun at three heads;
- the rest by the unit suite, the real-`sshd` cases on a Mac, and the `ssh-add` e2e group over a fake `ssh`.

Item 16 is the owner's.

**What the reviews taught.** Most findings were in the seams between parts that each looked right alone:
- the host-check floor against configured exemptions;
- an answer scrubbed at one boundary and reflected at another;
- a profile rule checked in the probe but not under the machine's lock;
- a restart decided by a change label rather than by whether a process was started.

Twice a fix moved a defect rather than removing it:
- the scrub at the source corrupted the bytes the parser reads (Decision Log 45);
- a fallback to the alias guessed the very key-removal command the card should not guess.

So a confirming round on the fixes themselves earned its cost. The rule that held best was "refuse unless established" (A20): it turned an open-ended emulation of systemd into a short list a test can cover.

**What was left.**
- The rows in `docs/tech-debt-tracker.md` dated 2026-12-02 under board 934.
- §14's backlog items: Ask an admin to add a machine; Abort and reconcile an enrollment at the hub; verified provenance of packs and pruning old days' releases. The dispatching session registers them as tickets.
- The owner's sitting (Acceptance 16), on the rig's pictures and one host of their own.
