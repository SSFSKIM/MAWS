# Fleet View FV1: the execution run's report (first landing)

The plan is `2026-12-04-fleet-view-fv1-fleet-web.md`, beside this file. It ran on branch `fleet-web-fv1` from `e69b83809`. The first landing is pull request #1059, whose head is `00ad7277e` and holds master `faf667635`. M7 and M8 are not built: they wait for H7 (#996), H3 (#1006) and H4 (#1007), all open at the time of writing.

## Status

`DONE_WITH_CONCERNS` for the first landing. M1 to M6 are complete. The branch review at high and its fix waves are done. #1059 merged at master `21bfd278d`; the landing session did not wait for `e2e:default` on the mini, and that run was dropped. The second landing (M7, M8) is blocked on H7, H3 and H4.

The concern: the push retirement path's last fixes (`7eb8f5f21`) were reviewed by no further round. That follows the dispatching session's rule, and it is safe for the interval because between the landings this code runs only on staging, used by one owner with one account. The plan's M8 names that path as the second landing's review lens. If that review still finds orderings there, they go to the dispatching session before any fix, to weigh content-free notifications instead.

## What was built

| Milestone | Commits | Last gate |
|---|---|---|
| Refresh at dispatch | `039ba7c32` (master `15b48ff9d`, H1 whole, merged), `4a85b254f` | — |
| M2 the app, two Workers, the gate's lines | `1490c2138`..`495162282`, fix `e274a0e18` | 47467656402 |
| M3 pairing; the passkey rule | `0d4228652`, `963531dac` | 47471003909; `desk-web-hub` hosted 47480245795 |
| M4 sign-in; the store copy | `e50dbbe65`, fix `0c1797667` | 47485008464 |
| M5 shell, push, install, the icon | `d15c40299`, fixes `724502b40`..`78eefa8e1`, `c7aca25ea` | 47548337700 |
| M6 the deploy's part | `baa22ac59`..`b7af0c284`, fixes `3deb45f4b`, `8a358b89c` | 47551143086 |
| Master merged; B7's policy taken | `4862ced72` (master `faf667635`), `b39b8c92e` | 47552126351 |
| Branch review fixes | `68f862da9`, `04ed5a93a`, `7eb8f5f21`, `12856e7d2` | 47559861876 |

**Landing head `00ad7277e`:**
- class 1a plus `e2e:fleet-web`: run 47560835024, success;
- `e2e:desk-web-hub`, hosted Mac: run 47560851565, success (32 passed);
- `e2e:desk-web`, Linux lane: run 47560868922, success (206 passed, 1 skipped);
- `e2e:default` on the mini: not waited for by the landing session, then dropped.

M1's Linux verdict: the first way stands. The rig made all four observations on the pool under the two Chromium flags alone (run 47463901284).

## What changed from the plan as dispatched

Each change is written into the plan's own sections, and its `For the composite's writer` list carries what concerns the parent.

- **Refresh.** The parent was repinned to doperpowers `0d1b8e18c` (#766, which folded the plan's twelve proposals). H1's landed behaviour was folded as "H1 as it landed". The owner's icon and light-only answers (R31, R32) were taken.
- **M2:**
  - The suites reach the site by host-routed `dispatchFetch`, never `getWorker`, because Miniflare's proxy refuses a foreign Origin itself. `StoreMember`'s planned `through` was pruned.
  - The stored-file proof serves a runnable JavaScript file through the real site Worker.
  - Acceptance 8 is narrowed to the hand-off's boundary, beside B7's egress (the dispatching session agreed).
- **M3:** `addedPasskeyClashes` counts a swapped passkey as added, and the command refuses at the early naming.
- **M4:**
  - An unfound press is "unknown", kept under its key, and only its bytes are resent; it is never "not sent".
  - An unanswered sign-in is settled before another is offered.
  - Any loss of standing (`403 not-a-member` among them) empties the copy.
- **M5:**
  - Sign-out takes notifications off: the dispatching session's ruling, with ux-wave's three details.
  - ux-wave's word pass and icon margin were taken.
  - After three review rounds (findings: 3, then 7, then 4), the push path became one model. The worker draws content only on a positive grant, read at draw time under a draw lock. Retirement revokes the grant and raises an epoch, closes what is shown, then unsubscribes and drops the subscription under a registration lock. A pending registration's account is checked at every start.
- **M6:**
  - The runner refuses CR, `__proto__`, routes and `preview_urls`.
  - `withdraw-site` takes `--deployment` and proves a staging configuration is staging's.
  - The hub deploy refuses the other deployment's host before writing Access.
  - Staging refuses untracked files, and ignored files under `public/`.
  - The dependency pin covers resolved versions.
  - The plan's claim that the read-back catches the hub-deploy race was wrong; the limit now says so.
- **Owner's act 2** now splits staging's secrets directory first (`DESK_STAGING_SECRETS`; the default lives once in `apps/desk-hub/deploy/staging-secrets-dir`). It is a follow-on to t38, which is done.

## Findings left, by the dispatching session's rule

They are logged in `docs/tech-debt-tracker.md` (the FV1 rows) and listed in the PR body's "Unresolved Review Findings". Each has a worst case of a stale display, no answer, a visible refusal, or the site's availability.

## Environmental friction routed around

- `e2e:desk-web-hub` sat over two hours on the self-hosted mini. CI-opt ran it on hosted Macs, and later Mac groups went hosted from the start.
- An API connection error stopped this run and M5's executor once. Both resumed from the branch's state with no lost work.
- The shell's working directory was sometimes reset to a removed worktree. Commands were re-issued with absolute paths.

## Not done here

- The plan's `Outcomes & Retrospective` is written at the finish, after M8, as the plan says. This report holds the first landing's account.
- The owner's acts 1 to 4 go to the owner's board through the dispatching session, which holds them. Act 1 has been asked.
- M7 and M8 wait for H7, H3 and H4.

## Residue

1. **H1: revoke a sign-in attempt without its cookie.** If a sign-in is committed at the hub but its headers never reach the browser, the row lives until its certificate ends. Nothing can read through it. Closing it needs a store route that ends an attempt by the claim's key.
2. **Hub deploy hardening.** Three items remain: a Workers custom-domain registry check, Access's effective policies, and serialized or conditional Access writes across hub deploys. Each costs only availability today.
3. **Fleet Web's logged display findings (M3 to M5).** About a dozen stale-display edges. Worth one wave once Tasks and Questions are mounted (M7).

## M7a, 2026-12-06: the two store hosts and the store layer under them

**Status.** Built, reviewed and gated on branch `fleet-web-fv1`: `00212ba96..e12bf8e14`, plus this record. Gate run 47627200436 is green on `static,unit,e2e:fleet-web` at `e12bf8e14`. Nothing is mounted (that is M7b). No pull request: M7 lands with M8.

**What was built.** The two Z7 hosts are `src/places/hosts/board.ts` (`storeBoardHost`, `boardPresses`) and `src/places/hosts/sheet.ts` (`storeSheetHost`, `sheetPresses`, and the pure `questionPress` and `referenceAt`). Each machine's part is in `src/places/parts.ts`, and the page's frames as B7's `SealedFrameHost` are in `src/frames/host.ts`. The store layer gains these pieces:
- `StoreClient.pressLines` (the `?lines=1` read of #1090) and `fileBytes`.
- `LiveCopy.presses`, `noteSent` and `live`.
- `pressing`'s `press` (Z7's `Pressed`) and `again`.

The suites are one beside each source, plus `test/hosts.test.ts`, which drives the board host against the real hub through the site on workerd. It covers a press recorded and read with its line by a second page of the member, one of unknown arrival sent again as the same bytes, an upload before the press that names it, a refusal, a cancel, and a file at its route.

**Rulings taken from the dispatching session.**
- A failure after an unanswered send is `unknown`, never `no`.
- Press lines and kept retries go with the copy at `stop`, not with the page.
- The board host's `current` reads a record through `BoardTaskSchema` until M7b, which must agree with `boardOfCopy` and give way to it where they differ.
- A line read back is stamped with this host's `by` (`desk`). This is an accepted limit, per event-manager for Z7, and is written into the plan's M7a. Its tracker row goes in at M7's end.
- B8's `takesDefer` and `takesDismiss` are not given yet. The Mac filter is left to M7b.

**Gaps left for H7's M4.** The sheet host's `press` needs `pressLinesOf`, and its `body`, for a reference, needs `bodyOfBytes`. Each is a marked stand-in that throws, with an `it.todo` in `src/places/hosts/sheet.test.ts`. M7b swaps in the imports.

**The review.** doperpowers:review-code at medium ran on `00212ba96..2a85b6578`. It found nine. Seven were fixed at `5450a4fd8`:
1. A browser-typecheck break from H3's Node-only `records.ts` (the gate's static failure in run 47624344995).
2. A copy listener's throw turning a recorded press into `no`.
3. Sends and retries outliving the copy.
4. A late lines read rolling back a cancel.
5. A known press redrawn as unknown after the hub forgot it.
6. Keys not scoped by machine.
7. One failed lines read stopping the whole reconciliation.

Two were logged in `docs/tech-debt-tracker.md`. One is staging's admission, which is not asked again after the hash; it cannot be reached while `takesFiles` is false. The other is `file` answering the route address without reading it, which is Z7's own choice for ranges.

One narrow re-review followed and found three more. All three were fixed at `e12bf8e14`:
- A press signed while the session ended.
- Retries not cleared at `stop`.
- Arrival shown by the index before the send settled.

There was no further round.

**Also met.** H7's tokens guard reads `#1087` in a comment as a colour (unit 3/4 in run 47624344995), so comments in Fleet Web's sources now say "issue 1087". On this Mac the guard's whole-renderer case times out at 5 s under `nice`. That is the environment, not this change: it passes on the gate.

