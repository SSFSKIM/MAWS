# Switching MAWS Staging on two Macs

For the remote-workstation build over Staging 20 (470ad9ad) or 21 (70094531).
Both apps use the **same** profile. Launching an older package can put its own
`mawsd` back, even if another package’s service was just installed.

## Forward

1. Keep the previous packages in place. Verify which commit each new package was built from.
   On both Macs save open editors, resolve conflicting saves and copy any draft or
   attachment marked as kept only in this window. Let uploads, starts and sends finish.
   A message explicitly left to wait can go on reconnect for up to 24 hours. Cancel it
   first if that is not intended. Don’t sign out: that clears eligible local copies.
2. Deploy the matching hub **first**. Check that the signed-in `/api/me` advertises
   `attempts` and both existing machines still connect. Avoid enrollment, replacement
   and removal until both Macs are current. Upgrading does not require a new code,
   a new grant, or a new sign-in.
3. Upgrade the Mac hosting the work first. Quit MAWS from the menu, not just the
   window. If it warns that you will lose words, cancel and save or copy them. Keep
   an owner-only copy of `layout.json` and `settings.json` outside the profile. This
   is not a backup of conversations. Never overwrite ongoing work with an old profile.
4. Set `APP` to the **absolute path** of the package to run. With the window app
   quit, install its service and check its build and enrollment. Stop on any error.

   ```sh
   S="$HOME/Library/Application Support/MAWS"
   ELECTRON_RUN_AS_NODE=1 "$APP/Contents/MacOS/MAWS" "$APP/Contents/Resources/app.asar/out/main/mawsd.js" install
   "$S/mawsd/bin/mawsd" status --json
   ```

   Wait for the intended commit, a working link and the expected enrollment; a fixed
   delay isn’t proof. Open that **same** package. Check a running chat, its outstanding
   request, a draft and shell input. The daemon restarts. The engine host hands over
   when quiet; the engine process is meant to continue. A live shell can hold the
   previous terminal host. Don’t press **End older terminals** to hurry the swap.
   A mixed pair can decline newer features; an older app may require an update to
   start a stopped chat. A terminal draft on an older remote can be window-only.
5. Check the link from the other Mac. Repeat steps 3–4 there and check both
   directions. If interrupted with no daemon running, repeat step 4 for the intended
   version. Don't remove an old package while one of its hosts is still running.

## Back

Leave the new hub in place. A completed enrollment can work on an older hub,
but a signed listing for an unfinished attempt can land there without a working
credential. A host with the H6 fix keeps its pending key until the hub is current
again. This **does not** make an older daemon safe over a pending enrollment.

1. On **current** MAWS finish or cancel enrollment, check Org → Pending, resolve
   unsent work and wait for confirmed starts, uploads and terminal sends. Check
   the actual machine before repeating an action. Close terminals and pages that
   belong to a folder before its chat starts: older builds can’t manage these.
2. Go one Mac at a time, in reverse order. As in steps 1 and 3 above, save and
   quit normally. With permission to stop its service, unload only the standard
   profile’s LaunchAgent: `launchctl bootout "gui/$(id -u)/dev.maws.mawsd"`.
   Wait for it to exit. Leave the detached hosts alone.
3. From the **new** checkout with its locked dependencies installed, run

   ```sh
   bash scripts/rw-rollback.sh "$HOME/Library/Application Support/MAWS"
   ```

   Don’t launch either app or daemon during the check. It reads files, not live
   status, writes nothing and prints only counts by kind. A refusal means reopen
   **current** MAWS to settle the work, quit, unload its service and check again.
4. Only on exit 0 repeat forward step 4 with the old package, preferably Staging
   21. It uses the same person-facts rule (11); Staging 20 rebuilds that index data
   with rule 10. Keep the same profile and check both hosts before moving on.

**Where rollback starts costing something.** The first old write of the intentions
file drops start receipts, some media recovery and its record of which removed
machines it has processed. Saving browser tabs drops their removal record too.
A forwarded page’s machine survives, but the old writer can change `127.0.0.1`
to `localhost`, a different browser origin. Reopen it by the original address if
it loses sign-in or local storage. Opening an old endpoint in a half-written
enrollment can expose mixed key and grant state or move an unpaired key aside.
Never delete or restore individual files to force a pass.

**Emergency:** going back with work pending can lose a start or caption receipt,
show an actual upload as not sent, a refused terminal wake as taken, or a chat wake
as unknown; nothing is automatically sent twice, but check the destination before
pressing Send or Start again by hand.

## Reading the rollback check

- **0** No blocker found, or only explicitly accepted remote uncertainty.
- **1** Action needed on this Mac, in the org, or in a conversation. This wins
  over exit 2 when both occur.
- **2** Only remote answers are needed. The check can’t tell a temporary outage
  from a dead machine. If a machine will never answer and the owner accepts the
  risk above, rerun the same command with `--accept-offline EXACT_REF` once for
  each such machine. Use its previously verified `mawsd status --json` machine
  value or signed roster ref, not a display name. The count under `accepted`
  means unresolved, **not** successful. The check clears no record. An accepted
  setup or restart could already have taken effect; check it there before repeating it.
- **3** Check unavailable: active or stale locks, wrong path, missing tools, bad
  file, unsupported shape or unreadable state. Resolve on the new build first.
  Neither exit 1 nor exit 3 can be waived with a machine ref.

These are the checked stores, relative to the standard profile:

| Kind and file | What to do on current MAWS |
|---|---|
| `endpointEnrollment` · under `mawsd/endpoint/`: `attempt.json`, `provisioning.json`, `enrollment.json`, `removed.json`, `org.json` | Either pending file blocks unopened. Use **Settings › Org › Show enrollment…** to finish or end a code attempt. Let the current daemon finish any write or delegated provisioning. A legacy enrollment waiting for a signed listing blocks too; finish it with the owner. A matching removal confirmed by the local roster is not a pending enrollment. The host checks code attempts every 3 s initially, every minute after 10 min, every 10 min after an hour. |
| `appEnrollment` / `signedState` · `org/attempts.json`, `org/signing.json` | Complete or cancel the enrollment; publish or explicitly resolve a refused change in **Org › Pending**. The app asks when signed in again and after a pending state settles. Do not discard a signed change just to clear the count. |
| `chatStart` · `intents/intents.json` starts | Restore the link. The original operation is queried, then the new chat receives its draft. For an unknown or failed start, check the destination before changing the New chat location or discarding the tab. Copy unsent words first. |
| `out`, `taken` · same file, intents and waiting | Reconnect and check the session. A terminal submission can wait for entry; remote checks after 5 s, 15 s, 30 s, 1 min, then every 5 min. After 23 h, or without a queryable operation, relaunch current MAWS and check the outcome before rollback. A visible expired submission can’t be waived. Dismiss can hide a row while its terminal or draft still needs an answer. A dismissed unknown with no draft, delivery, wait or associated start is settled. |
| `waits`, `asks` · same file | Cancel or edit, or let an intended wait go on reconnect. Expiry at 24 h means review, not deletion. A record in both lists counts once. |
| `unknown`, `not-sent`, `partial` · same file | Check the actual session and files. Use **Dismiss** for an unknown, **Edit** for a remaining caption, or send only what is known to be missing. Unconfirmed stops and answers are normally reported and dismissed by the current window. Open the affected chat to let a hidden draft clear. |
| `restart` · `machine-presses.json` | Open the machine page and reconnect. A fresh statement or ledger answer settles things. Quiet handover can wait on active calls; checks up to a minute apart. |
| `setup` · `machine-setups.json` | A list with no end needs the original machine. Reconnect, check progress and finish any requested sign-in. Ended lists are history. Items follow the checkout’s `ChangingSchema`, not a separate list of plugins, connectors, files or settings. |
| `interruptedSetup` · `.maws-swap-*.json` in Claude’s folder of the user who runs the check (`~/.claude`, or `CLAUDE_CONFIG_DIR`) | A change to this machine’s skills, instructions or settings was cut off. The only old copy may lie beside the record, and no older build puts it back. Start current MAWS and open any machine’s Customize page here, or this machine’s from another Mac. Either look repairs it. If the record stays, compare the thing it names with the copy in its `.maws-*` folder before going on. |
| `setupFiles` · under `mawsd/endpoint/customize-files/` | Bytes sent for a change that never began, perhaps a key file. An older build never removes them. Start current MAWS once, which empties the folder, then quit and unload again. |
| `upkeep` · `machine-upkeep.json` | Only SSH handoffs (`let-go`, `in`). A new start/build settles it; a negative answer can take up to 12 min for update or 3 min for service start/restart, 2 min after reported success. No second press to check. |

The reader uses `machine.json` to identify this profile, `org/registration.json`
to tell when signing state is required, and checks the app, spine and daemon
locks. It checks for an unread intentions file without a replacement. It does **not**
certify the hub, ongoing terminal or engine activity, unsaved editor buffers,
or every file in the profile. Layout, SSH links, learned machine facts,
remembered questions, grants, queues and encrypted copies aren’t rollback blockers
merely because they exist.

## Rehearsing a release

Use a checkout containing the actual release candidate, not an older copy of the
reader. Check changes to all of the above writers, especially new setup operations;
add a synthetic example per changed shape and extend the reader for new stores.
A supported record must not produce exit 3. Do not loosen an unknown version to
make the check pass.

```sh
node --test scripts/rw-rollback.test.mjs
node scripts/rw-transition-stores.mjs /absolute/path/to/previous/checkout
devcloud run --os linux --cores 4 --gb 9 --limit 25m -- 'bash scripts/rw-transition.sh'
```

The Linux command builds the installed version (Staging 21, 70094531; name another with
`RW_OUTGOING=<full sha>`) and the current checkout, crosses the local app
and private daemon both ways, also with the service absent in between, then runs
mixed clients, hosts and hubs on loopback. The synthetic engine and door, stand-in
Keychain and private service do not prove the installed app, launchd, macOS Keychain
or a real two-Mac deployment.

The pool receives only the history of the commit it is sent. Staging 21 was cut from a
branch that master doesn't contain, so send it from a scratch commit that has both:

```sh
git switch --detach "$(git commit-tree HEAD^{tree} -p HEAD -p 70094531 -m 'scratch: carry the installed build')"
```

Last run on 31 December 2026: 788ff4e003 against 70094531, all six crossings passed.
