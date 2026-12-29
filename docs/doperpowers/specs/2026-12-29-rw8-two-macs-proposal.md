# One real check between two Macs

> **Child:** RW8 of [One workstation across machines](2026-12-20-remote-workstation-design.md). **Status:** approved by the owner on 29 December 2026 ("Yes, run it with the test hub on the mini."), run on the owner's two Macs on 30 December: every journey once and right. Its two slow sights were played again that night, four times on each route, and were mostly the test's own reading. The numbers are in [RW8's report](../ledgers/2026-12-29-rw8-integrated-proof.md), "Between two real Macs".

## For the owner

1. I would like the mini and this MacBook to work together for about an hour: the mini opens MAWS in a test profile and uses test sessions that live on this MacBook, to see whether opening, switching, sending, stopping and coming back after a dropped connection feel any different than in the simulated runs.
2. The two are paired only inside a throwaway test org with its own test hub on the mini, so there is no Cloudflare account, sign-in, model use or cost, and Cloudflare's own part of the wait is not tested.
3. The mini takes this as an ordinary job in its queue, which may be hours from now, and does nothing else for that hour; this MacBook gets no window, only background programs, a 1.5 GB copy to the mini and no idle sleep until it is done.
4. For parts of that hour your own tailnet devices can reach one port on this MacBook, which answers only to keys made for that one attempt; your sessions, Keychain, backups and the installed app are not touched.
5. When it ends, fails or is stopped, it ends its programs, deletes its files on both Macs and checks that nothing is left but the numbers. May I run it?

## Recommendation

**Run the test hub on the mini, with the app on the mini and the sessions' host on the MacBook.** Two attempts of each of the twenty cells (five journeys, app and terminal sessions, direct and relayed), and a third or fourth only where the first two leave a question: 40 attempts, about 45 minutes.

It answers the question with everything real except Cloudflare: the home Wi-Fi, Tailscale, two machines each with its own load, and the app's own handshakes between them. The Wi-Fi alone is worth it: ten pings from this MacBook to the mini on 29 December took 7 to 824 ms, 176 on average. The simulation has a steady 40 ms and no such swings.

**Decided with it:** RW8 had asked for this check "over the real hub". This one uses a test hub; the real hub's part is judged from daily use instead (below).

## The two candidates

| | A hub on a separate Cloudflare account | A test hub on one of the two Macs (recommended) |
|---|---|---|
| **Proves** | All of the recommended one, and Cloudflare: its distance, TLS, Access and limits. | The five journeys between two Macs over the real network, both kinds of session. |
| **Misses** | The owner's own load and habits. Its Free plan may refuse a valid run for lack of quota. | Cloudflare and TLS to it. Being away from home. The MacBook as the app's Mac. |
| **Touches** | A cloud account: a Worker, two Access applications, three policies, tokens. Two test logins on two Macs, real sign-ins, enrollment, recovery keys. | Both Macs, in scratch directories: background programs, one queue job, one SSH connection, one port. |
| **Who could reach it** | The internet, behind Access. | The hub: nobody but the two Macs. The host's port: the owner's tailnet, below. |
| **Takes** | A day's window, with the owner at several steps. | An hour, unattended, after the queue. |
| **Undone by** | Retiring cloud resources in order, by their recorded ids, then comparing the account with its first inventory. | The script, by recorded process, port and directory, on both Macs. |

The first costs far more, and what it adds is a wait nobody here can change: Cloudflare's. It is the better choice only if the relay itself comes under suspicion.

**The real hub from daily use.** The installed app's log already says when a link was lost, when it was up again and over which route (`src/main/machines/remote/link.ts`). Counts and times alone, by route, show whether coming back through the real hub is slower than through this one. That needs no test and no setup.

### Variants of the second

- **The app on the MacBook, the host on the mini** is how the owner uses them. But this MacBook runs at a load of 20 to 30 on ten cores, and drawing, the test driver and the clock would all share it, so a slow result would say nothing about the link. With the app on the quiet mini, the MacBook's load can only slow the host's share, which the host times on its own clock and the report shows apart. It also puts no window on the owner's screen. The other direction is what daily use shows.
- **The mini's test account `rwhost` as the host** cannot carry the hub's connection: its SSH settings allow no forwarding. Changing that needs an administrator.
- **The hub on the tailnet address** does not work and should not. The app and the enrollment take a plain `http` hub only at a loopback address (`src/main/org/dev-session.ts`, `apps/org-protocol/src/enrollment.ts`). And the test hub believes whoever says they are its admin, so anyone who reached it could run commands on the host. It stays on the mini's loopback, and the MacBook reaches it by the same address through SSH. No product code changes for this.
- **Only the network real:** the one-Mac run with its traffic sent through the MacBook and back. The least to touch, but one machine does all the work, so it is not a check between two Macs. A fallback if the owner does not want a host here.

## Steps

1. **Build.** The branch is brought up to the build RW8 measured, and built once here at low priority (79 s with the install on the quiet mini). `scripts/rw-two-macs.sh` alone, or with `plan`, then checks both Macs without changing either.
2. **Copy.** `run --approved-by-owner` sends the built tree to the mini and compares its digest there. Nothing is built or installed on the mini; its CI runner's Node is only read.
3. **Wait.** The mini's queue gives the job its turn. Until then nothing is open or running on this MacBook but the script itself.
4. **Attempts.** The host and the SSH connection start here, and the mini makes the attempts one after another. Each has a new hub, a new org, new keys and new sessions, and removes them. The mini has to be quiet before each action, as in the simulated runs; the MacBook's load is written down.
5. **Report.** Each time is held against the owner's target, plus 200 ms for the driver's own delay, and against the simulated run's median (`--simulated`, the report of RW8's one-Mac run). A cell *differs* when an attempt failed or lost, doubled or moved something, when two attempts miss a target, or when the median is more than 100 ms slower than simulated.
6. **Undo,** always. `scripts/rw-two-macs.sh undo` does it alone from the records, if this MacBook crashed meanwhile.

**Typing beside a large transfer** (RW7's request) was tried as an extra and is taken out: the terminal opened on the other Mac, but this check's own look at it there never found it, so nothing was timed. RW7 measured it on one Mac.

**A short run of chosen cells:** `--only 'A/cold-long'` makes four attempts of each cell the pattern names, about ten minutes for two.

## What it touches

| | This MacBook | The mini |
|---|---|---|
| **Files** | `~/.local/share/rw-two-macs/<id>`; per attempt `/tmp/mrb-…`, `mws-…`, `rw2-…`, each written down there | The same, with the copied tree (1.5 GB) |
| **Programs** | The host's helper, and per attempt a private daemon, its engine host and the terminal producer; one SSH connection; `caffeinate` | One job of its desktop session, run by the queue: Playwright, the test app, the test hub |
| **Ports** | 47952 on loopback, the way to the hub. 47960 on the tailnet address, while a direct attempt runs | 47952 and 47953 on loopback |
| **Login items, Keychain, installed app, real profiles, tailnet settings** | None | None |
| **Time Machine** | The directory is marked as left out; the mark goes with it | The same |
| **Firewall** | None: it uses a Node the firewall already lets in, and the plan refuses if that changed | None |

**Who can reach port 47960.** Every device the owner's tailnet lets through to this Mac, the cloud machines included. The installed app's own port 47830 is reachable in the same way today. What stops them is the daemon itself, the same code as the installed one: it answers only a device whose keys are in its org, and this org's only keys were made for the attempt. It limits handshakes and ends an unfinished one after 10 s. Behind it are replayed sessions, but it runs as the owner's account, so this is the one real exposure. In relayed attempts the port is not on the network.

**How the undoing is checked.** On each Mac: the recorded programs are gone (by pid and start time), nothing running names the run's directory, the ports are free, every recorded `/tmp` directory is gone, the queue job is gone, and the directory is gone. Files go last and only when nothing runs; the mini's results only once every file of them is here with the same digest. Anything left is named, the records stay, and the script exits 1. The numbers stay in `~/.local/share/rw-two-macs/results/<id>`: times, loads and synthetic text.

## What a failure would change

| Journey | If it differs here | What a person would get from acting on it |
|---|---|---|
| Open a long session | The first view needs more round trips, or more bytes, than the simulation charged for | A smaller first view (RW5) before RW9 and RW10 build on it |
| Switch | The app lets go of sessions, or draws late, on a link with real swings | Another rule for which sessions stay followed |
| Send | The words or the receipt wait on the network's swings | The press acknowledged before the machine answers, on both kinds of session; a duplicate or a lost message stops the expansion |
| Stop | The same, and a turn that runs on | As Send. A Stop that did not stop is fixed before anything else |
| Short drop | RW4's retry pace fits a clean cut and not a real network | The retry and probe times, set by what was seen here |
| Direct differs, relayed does not, or the reverse | One route's handling, not the journey's | Work on that route alone |

If nothing differs, RW9 to RW11 can start on the simulated numbers.

## What stays unproven

- Cloudflare, TLS and Access: none is in it.
- A Mac away from home. Both are on one Wi-Fi; Tailscale takes the short way between them.
- A link that really sleeps. The drop is still made by the test, as a cut of 2 s, though the link idles for the half minute before each action, as Wi-Fi does.
- Rare failures. Two or three attempts of a cell show a difference that is there most of the time.
- The app on a loaded MacBook, real engines and models.

## What the rehearsal showed

`scripts/rw-two-macs-rehearse.sh` played both halves on one hosted Mac, seven times by 29 December, with the same script and the same undo. For the second Mac stood another SSH login on the same machine with its own home, a tailnet-range address on its loopback, and a queue that starts at once. It says nothing about time.

**It works from end to end.** The copy, the job, the SSH connection both ways, the host with its daemon and producer, enrollment, the port on the address, the attempts, the report. After each whole run nothing was left: no program, port or directory. In each rehearsal a second run was killed outright in the middle of an attempt, with its daemons, hub and ports still up, and `undo` alone removed all of it.

**All twenty cells ran** ([r6](https://github.com/SSFSKIM/MAWS/actions/runs/52414017028)): 19 of 20 as asked in one round. The Stop of an app session over the relay ran out its minute, and the first attempt of all, a direct switch, stayed on the relay and was void. [r7](https://github.com/SSFSKIM/MAWS/actions/runs/52431093162) repeated the Stops and that switch four times each: all as asked.

**It found faults in the test, not in the undo.** Each cell was also taken on the ordinary one-Mac rig, to tell this check's faults from older ones.

| Found | Whose | Now |
|---|---|---|
| The host ended an attempt at the daemon's first "not yet" | This check's | Fixed, and seen working |
| A short drop of an app session had no witness on the host | The shared rig's, since RW5 | Fixed, and seen working |
| A drop on the direct way often came back over the relay (5 of 6, on both rigs), and the baseline's rule blanks that as a failure | The shared rule | The report reads it as the return it is, with its time and the way it took |
| A terminal's send on the direct way, an app session's send, and an app session's first opening: the driver watched for what the app no longer does | The shared rig's, since RW5 and RW6 | Fixed, and seen working |
| An app session's Stop was pressed between the message's going and its turn's beginning, where another machine refuses it | The shared rig's | The driver waits for a turn that shows, and a refused act now ends the attempt at once with the reason |
| The first attempt can stay on the relay while the hub is still starting | The app's rule: the way that answered first stays | Void, and made again by the run itself |

## What the runs met

**The first start, 29 December, measured nothing.** This MacBook's tree had been installed without its packages' own install scripts, so the copy had no Electron. It ended after two attempts and undid itself in 8 s. The plan now refuses such a tree, and Electron is started once on the mini before the job lines up.

**The second, 30 December, 16:11 to 16:36 UTC,** made one whole round of twenty attempts and stopped in the typing extra, where two faults in a row end a run. So the second round is missing. Everything it had started was gone from both Macs within 15 s, looked at by hand too.

## What only a run would show, as written before

| Not yet seen | If it goes wrong |
|---|---|
| The host on a loaded MacBook, under the Node the firewall lets in | It has 45 s to start. Two failed attempts in a row end the run |
| The mini reaches port 47960 through Tailscale and this Mac's firewall; the rehearsal's address was on its own loopback | Direct attempts fail before their action, each after a minute's wait. Nobody is asked to click anything, and no rule is changed |
| The host reaches the hub through SSH while an attempt runs. On one machine it reached it directly; SSH's way was opened beside it, and the hub answered there | Enrollment fails before the action; the same rule as above |
| The mini's own SSH settings, queue and desktop check | No attempt is made; the job's last lines are shown |
| The mini's rule that it must be quiet; the rehearsal had none | The attempt is void, and the run waits or ends |
| An attempt's end takes longer than its 90 s on a loaded MacBook. In the rehearsal it took about 10 s, at a load of 9 to 22 | The run ends there, with what it has: nothing is measured beside a leftover |
| The Wi-Fi drops the SSH connection for a minute | The run ends with what it has. It does not reconnect |
