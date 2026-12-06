# Fleet View, FV1 — Fleet Web, the site: execution (2026-12-04)

> **Composite:** `docs/doperpowers/specs/2026-11-28-fleet-view-design.md` in the doperpowers repository, child **FV1** (Fleet Web: the site, signing in, push, and tasks and questions on a phone). **Parent pin:** doperpowers `0d1b8e18c` (PR #766 merged: R31 to R33 and the folds of this document's twelve proposals); the owner's approved baseline is `237713c19` (R29), and R30 to R32 followed it. **Ticket:** MAWS #1016. The child's section in the composite ("### FV1") is its spec; its design is the composite's D9, D10 and D11, with the contracts V1, V2, V3 and V6, and the Decision Log entries of 2026-12-03 on them. This document restates none of it.
>
> **Built on the hosted store** (`docs/doperpowers/specs/2026-12-03-hosted-store-design.md`, sections 4, 5, 8 and 12). H0 and H1 have landed (`apps/org-protocol/src/store*.ts`; H1 whole at master `15b48ff9d`, #1037): Z4 as `apps/org-protocol/src/store-member.ts` holds it is what the page is built against, shape for shape. H1's behaviour that its plan did not foresee is folded in "H1 as it landed" below.
>
> **Written against:** MAWS master at `693a5cefb`, and refreshed at the start of the build against master `15b48ff9d` (H1 whole), merged into this branch: every symbol of H1 and the hub this document names was found there as named (`store-member.ts`, `store-session.ts`, `store-press.ts`, `store-answer.ts`, `test/support/local.ts`'s `startLocalHub`, `store-member.ts`'s private constructor with `owner` and `join`, `deploy.ts`'s `workerWrangler`, `wranglerEnv`, `writeRunConfig` and `storeDeploy` reading `DESK_STORE_SITES`, `access.ts`'s `accessPlan`, `config.ts`'s `checkTestTarget`). B7's `src/shared/sealed-frame/` reached master before the first landing (merged at `4862ced72`), and the frame host imports its `SEALED_FRAME_POLICY`.
>
> **Advice taken, and from whom.** Each decision below is this document's and says why. *The landing session,* which holds the hub and advises on `src/main/org/`: where the passkey rule lives and what it may judge, the test support's seam, the Access plan's shape, the site's host as a deploy input alone. *CI-opt:* the gate's lines ride in this child's first pull request. *ux-wave:* the shell's look, ten answers. *B7's holder:* the frame's policy has no popup token.

## Purpose

After this child the owner opens one address on their phone and serves every Mac's sessions from it, a sleeping Mac's among them. They pair the phone's browser once, at a Mac, by comparing two short fingerprints. From then on Face ID about once a month signs them in, and nothing more is asked for any act. Tasks shows every machine's tasks and Questions every session's open questions, each drawn by the Task Board's and the question sheet's own components from the hub's copy. A done with a note, or an answer, pressed while the Mac is asleep reads "Sent · waiting for ‹Mac›" and is applied when it wakes. A new blocking task or a new question raises one notification on the phone, which opens that task or that sheet.

It is the first part of Fleet Web. The fleet and the message inbox are FV4's and the live-prompt strip FV5's; the shell built here takes them as further places with no change to itself.

**How to see it working.** `scripts/ci-gate.sh <sha> --gates static,unit,probes,e2e:fleet-web` is green on the branch's head. In its `unit` log the `fleet-web` project drives the site's Worker in front of the hub's Worker on workerd: a request from another site is refused by the hub's own guard, a sign-in through the site's Worker starts a session, and a notice raises one push to a subscription registered under it. In its `e2e:fleet-web` log a real Chromium at the site's own `https` origin pairs with a virtual authenticator, signs in, and hands a block of HTML to a frame on another site. Then, on staging, the owner's phone does the same with Face ID ("What the owner does").

**What it must not be.** Not a second drawing of tasks or questions: Fleet Web mounts the two units' components and draws neither (R14). Not a judge of an act: the page signs a press and shows its fate; the machine's door decides. Not a place where anything an agent wrote, or anything a machine stored, runs: every script the origin runs is a file of the page's own build (V6). Not a change to desk-web, which is frozen: what FV1 needs of it is copied out.

## Progress

- [x] (2026-12-04) This document written against the parent at `00b07ca83`, MAWS master at `693a5cefb` and H1's branch at `4051fc90a`, and self-reviewed.
- [x] (2026-12-04) The document's buildability review (one `doperpowers:adversarial-reviewer` round): ten findings, four of them of the first rank, all taken, each in the section it bears on (what may run as a script; a site's Access destination checked before its domain is published and kept while it is live; what a staging deploy may write; a session that outlives the browser's record of it; the frame's hand-off; the command's endorsement before the rule; the seam's origin; a body's bytes; the spike's fallback; the unit job's assets). A narrow second look closed the script policy's finding and raised four more, each ruled by the dispatching session and taken: the assertion is verified, not merely present; wrangler's effective target is pinned by the hub's own runner; a `401 no-session` is read by its `detail`; and a hub deploy racing another is a limit accepted (M6). No further round on the document: the execution's reviews take over.
- [x] (2026-12-04) The advice of the landing session, CI-opt, ux-wave and B7's holder, all taken.
- [x] (2026-12-04) M1 — the spike, on macOS: promote (its verdict is under its heading). On Linux it is M2's first browser run.
- [x] (2026-12-04) The owner's two confirmations, given (the composite's R31 and R32): the icon is a distinct variant of desk-web's mark, named "Fleet", designed with the designer skill from one source asset; light only for now.
- [x] (2026-12-04) The build started: master `15b48ff9d` (H1 whole) merged in, the parent restamped, H1's landed behaviour folded ("H1 as it landed").
- [x] (2026-12-04) M2 — The app, its two Workers, and the gates' wiring. `1490c2138`..`495162282`, review fix `e274a0e18`; gate run 47467656402 green on `static,unit,e2e:fleet-web`; reviewed clean.
- [x] (2026-12-04) M3 — Pairing, and the Mac that refuses a passkey already listed. `0d4228652`..`963531dac`; gate run 47471003909 green on `static,unit,e2e:fleet-web`; reviewed clean, its three display findings logged in `docs/tech-debt-tracker.md`. `e2e:desk-web-hub` (the real `admin pair` under desk-web's `cards-device`) green on the hosted Macs at `2a137a67c`, run 47480245795.
- [x] (2026-12-04) M4 — Signing in, and the store as the page reads it. `e50dbbe65`, review fix `0c1797667`; gate run 47485008464 green on `static,unit,e2e:fleet-web`; reviewed clean, its logged findings in `docs/tech-debt-tracker.md`.
- [x] (2026-12-05) M5 — The shell, its places, push and install. `d15c40299`; review fixes, the sign-out ruling and ux-wave's word pass `724502b40`..`78eefa8e1`; the re-review's three retirement findings fixed at `c7aca25ea` (gate run 47548337700 green), which the first landing's branch review reads specifically. Logged findings in `docs/tech-debt-tracker.md`.
- [x] (2026-12-05) M6 — The deploy's part: `baa22ac59`..`b7af0c284`, review fixes `3deb45f4b` and `8a358b89c`; logged findings in `docs/tech-debt-tracker.md`. Master `faf667635` merged at `4862ced72`; B7's `SEALED_FRAME_POLICY` replaces the interim copy at `b39b8c92e` (gate run 47552126351 green on `static,unit,probes,e2e:fleet-web`).
- [x] (2026-12-05) The first landing's branch review (doperpowers:review-code, high) at `9435259ea`: ten findings, all fixed (`68f862da9`, `04ed5a93a`), the push path reworked to the grant; its one re-review: five more, fixed (`7eb8f5f21`, `12856e7d2`), with no further round (the dispatching session's rule; M8's review takes push retirement as its lens). Pull request SSFSKIM/MAWS#1059; CI-opt read the gate's lines and found nothing to change.
- [x] (2026-12-05) The first landing: #1059 merged by the landing session at master `21bfd278d` (tree `f4ce5179e`, the one gated at `00ad7277e`): class 1a with `e2e:fleet-web` run 47560835024, `e2e:desk-web-hub` hosted run 47560851565, `e2e:desk-web` run 47560868922; `e2e:default` on the mini was not waited for (the landing session's call) and was dropped. The run's report: `2026-12-04-fleet-view-fv1-fleet-web.report.md`.
- [ ] The owner's staging acts 1 to 4 ("What the owner does"). Act 1 answered on 2026-12-06 (both names chosen; the zone is on the hub's Cloudflare account); acts 2 to 4 are on the owner's board, acts 2 and 3 as one task.
- [x] (2026-12-06) M7 cut in two against H7's execution document (master `5767a7073`): M7a, the store hosts and the store layer, once H7's types are on master; M7b, mounted, once H7's M3 and M4 and MAWS #1087 are. H3 landed (MAWS #1079, master `c386280dc`) and H4 landed (`d7e7903cb`), each with its switch off; master `ae4d6034d` merged into this branch.
- [x] (2026-12-05) H7's M1 (Z7's types, MAWS #1091) and #1090 (`storePressLinesPath`) on master, merged into this branch at `00212ba96`.
- [ ] M7a — The two store hosts, and the store layer under them. Built; gate and review pending.
- [ ] M7b — Mounted. Blocked: H7's M3 and M4, and MAWS #1087.
- [ ] M8 — The acceptance, and the second landing.
- [ ] The second landing's branch review (high), its gates, its pull request.
- [ ] The owner's sitting on staging, then production (acts 5 to 8).

## Acceptance

The composite's FV1 acceptance, cut into clauses with what its inherited design adds. Each is seen where its last words say: a `fleet-web` suite on workerd (*site*, *frames*, *session*, *push*: files of `apps/fleet-web/test/`), a unit suite beside its source, a browser spec of `apps/fleet-web/e2e/`, a suite of another package named by its path, or the owner's phone. "The site" is Fleet Web's Worker at `https://site.test`; "the hub" is the hub's Worker behind it; "the frame host" is `https://frames.test`.

1. **Paired once, at a Mac, with the hub on another host.** A browser at the site's origin takes a pairing code that the unmodified `deployment admin pair` issued for the hub the site is backed by, makes a discoverable passkey whose relying party is the site's exact host and a key it cannot export, and posts both through the site's `/api`; both screens show the same fingerprint; once the Mac signs it in, the page reads listed and offers the sign-in. A code for another hub, another org or another member is refused before anything is made. *(e2e pairing; unit)*
2. **A passkey already listed is refused by the approving Mac, before anything is signed.** A pending entry whose passkey's credential id or public key another device of the state already lists is refused by the MAWS app's approval before Touch ID, and by `deployment admin pair` before it endorses the device: no endorsement and no state is signed, which the suites count. *The race:* two approvals of one passkey made from one head are both signed; the hub takes one and answers the other `not-head`, and nothing of the loser lands. *The retry:* the loser's next attempt (the app's, on the head it then follows; the command's, run again) is refused by the rule, with no endorsement and no signature. An unrelated change (a member added, a renewal) on a head that already holds a shared passkey is signed as before, and `verifySuccessor` still accepts a state that holds one. *(`apps/org-protocol/test/`, `src/main/org/`, `apps/desk-hub/test/deploy/admin.test.ts`)*
3. **Signed in by one gesture.** One assertion by the passkey over a certificate, and the certified key's signature over the hub's challenge, start a session through the site's Worker; its cookie is the hub's, `__Host-store-session`, held for the site's host; the page then reads the machines. A browser whose storage was emptied whole signs in again with its passkey, with no Mac, and is told the same device id. *(session; e2e sign-in)*
4. **Access alone opens nothing.** With Access's assertion and no session, every route under `/api/store/` but the sign-in's two answers `401 no-session` through the site, and the page shows the sign-in. A push subscription kept by the hub's older route, at the site's origin or the hub's, is sent no store notice. *(session; push)*
5. **Another site, and no way in.** A request from the site's origin through the site's Worker is served. Through the site's Worker, a request to a member route with `Sec-Fetch-Site: cross-site` or `same-site` is refused `403 foreign-site` by the hub's guard; one with no browser header and no device proof is refused; the feed's upgrade with another site's `Origin` is refused. A page of the site's origin that calls the hub's own host directly is refused `403 foreign-site`. A path the site's Worker does not hand on (`/api/admin/x`, `POST /api/org/state`, `/machine/enroll`) answers `404` from the site's Worker, and a hub that counts its requests saw none. *(site)*
6. **A body arrives as it left.** With the hub's binding replaced by one that answers the SHA-256 of the bytes it was sent: a JSON body spelled with spaces, an order and escapes no serializer gives, and a binary body, each arrive under the hash of what the client sent. The suite also shows that the same JSON parsed and written again has another hash, so that the check would catch it. Through the real hub, a request signed as the MAWS app signs one (`X-Store-Request`, whose proof holds the hash of the raw body) is taken with that oddly spelled body, and an upload's hash is its path's. *(site)*
7. **What the origin runs.** Every answer of the site carries the policy of "Interfaces", `frame-ancestors 'none'` in it. In a browser: the built page loads and runs; an inline script in a page of the site does not run; a file a machine stored with a JavaScript type, read back at its own-origin address under `/api/store/`, runs neither as a script nor as a worker, and is refused as a service worker's script; every request the signed-in page makes goes to its own origin, and the one frame it opens to the frame host; a page of another site that frames the site draws nothing. A request with no Access assertion, and one whose assertion does not verify (another signer's, another audience's, one that has expired), is answered nothing but the manifest and the icons. *(site; e2e shell)*
8. **A block of HTML runs on the frame host.** A document the page hands a frame runs there: its script runs, `self.origin` is `null`, it reads no storage and no cookie of the site's, and its fetch of the site's `/api/store/machines` is refused. Nothing of the document reaches the frame host by the frame's loading or its hand-off: the frame's address carries only a fragment, and the document crosses in the browser. (What a document's own script then fetches is B7's policy's to allow, which lets it reach `https:`; D9's promise is that Fleet Web sends no record to that host, not that a running document cannot.) The hand-off is proven on both sides: the frame's address opened as a tab of its own posts nothing and takes no document; a document sent by a window that is not the frame's parent, or from another origin than the site's, is not written; a ticket answers once, and a second "ready" under it gets nothing; a ticket released before its frame was ready is never answered; a "ready" from a window that is not the frame the page made for that ticket gets nothing. Any other path or method on the frame host is `404`. *(frames; unit; e2e frames)*
9. **One notification, which opens its address.** For a task's notice the service worker shows one notification: the notice's line, the Mac's name, the tag `task/<machine>/<task id>`, `renotify`, and V2's address; for a question's, `question/<machine>/<storage session>`; for a message's, `message/<machine>/<session>`; for a private count, `private/<machine>` with a count and no name. A payload with a key the worker does not know is drawn as a plain prompt to open Fleet. A tap brings an open window to the address, or opens one. A subscription is registered only under a session and lists `task` and `question`; a notice a scripted machine sends reaches it as one push through the real hub. *(unit sw; push; e2e push)*
10. **Removed at a Mac.** When a new org state drops the device, the session's next request through the site is `401 no-session`, its feed, held through the site's Worker, closes `4403`, and the page shows the sign-in; a sign-in with that passkey is refused, and the page says the browser is no longer listed and that it pairs again at a Mac; no push reaches its subscription. *(session; push; e2e sign-in)*
11. **A session never outlives the browser's record of it.** With a live session and the browser's IndexedDB alone deleted, the page at its next start ends the session at the hub before it shows the sign-in, and the old cookie then reads nothing. With the browser's write failing right after the hub set the cookie, the same. Where the hub cannot be reached to end it, the page says the browser is still signed in at the hub and offers to try again; it does not show the plain sign-in. *Another identity:* when Access signs the browser in as another member while a session is live, the page stops showing anything of the store at the first `401`, says that this browser holds a session of another sign-in which only that sign-in can end, and offers neither the plain sign-in nor an ending it cannot carry out; signed in to Access as the first member again, the page reads the store as before. *(session; e2e sign-in)*
12. **Tasks and Questions, a sleeping Mac's among them (M7).** With two scripted machines, one of which has stopped calling: Tasks shows both machines' open and closed tasks and Questions every session's open questions, the silent machine's part saying the time of its copy. A done with a note and an answer pressed for it read "Sent · waiting for ‹Mac›", offer a cancel while the press waits and none once it is handed, and read as the door answered once the scripted machine answers. On a 390-pixel-wide screen each place shows one pane with a way back. An address opens its record: `/machines/<ref>/tasks/<task id>` that task and `/machines/<ref>/s/<id>` that session's sheet, for a storage session and for its current keeper, and for an id of both roles the record stored under it; a notification's tap lands there, a question's at its question. *(e2e places)*
13. **A deploy that would leave something open, or write the wrong thing, writes nothing.** Fleet Web's deploy refuses, before any wrangler call and any write, when the hub's Access application does not list the site's exact host, when its bypass on that host is anything but the manifest and the icons, and when the other deployment's application lists that host. A staging run refuses each target that is not staging's own (the account, the site's Worker, the frame host's Worker, either host, the hub's Worker named as a target), one fixture a write target, and the suite counts no wrangler call and no API write. At the runner's own boundary, driven as the hub's `test/deploy/wrangler-runner.test.ts` drives it, with a `secret put` call as well as a `deploy`: a configuration whose environment names another Worker, has no name of its own or binds another hub, one that sets another account at the top or in the environment, a deploy redirect in Fleet Web's own directory, and a call that brings a target flag of its own are each refused before wrangler starts; a call that passes is given `--env` and no `--name`, runs in Fleet Web's directory, and prints the environment's name as its target. A hub deploy whose input names no site, or with the store off, leaves a listed site's destination in place; withdrawing one is refused while its name still resolves. The hub's Access reconcile, and `access-sync`, each run twice change nothing the second time. *(`apps/fleet-web/test/deploy/`, `apps/desk-hub/test/deploy/access.test.ts`)*
14. **On the owner's phone, on staging and then production:** the composite's nine lines as written. *(the owner's sitting, "What the owner does")*

## Execution

**Verification.** One buildability review of this document by the `doperpowers:adversarial-reviewer` agent before the build (done; Progress). The site's Worker, the Access plan's change and the test support's seam are read by the landing session at their diffs, and the page's use of Z4 by H1's writer. CI-opt reads the gate's lines in the first pull request before it lands. Each landing's branch is reviewed through doperpowers:review-code at **high** (the composite's Verification names FV1's rung), and its brief says how: by walking every way a script could come to run on the site's origin and every way a request could reach the hub through the site, not by a list of files.

**Constraints that bind every milestone.**

- **The build starts on a master that holds H1 whole.** Every milestone reads H1's files (`store-session.ts`, `store-member.ts`) or edits the hub's test support, which H1's branch rewrites. A dispatching session that wants to start sooner merges `hosted-store-h1` in and takes the re-merges as its own cost; this document assumes master.
- **Nothing of MAWS is typechecked or run whole on the authoring MacBook.** One vitest file or one eslint file at a time, under `nice`; one browser spec at a time, in Playwright's own Chromium (`apps/desk-web/CLAUDE.md`'s rule, which holds here); no Electron suite. Every gate is a run of `scripts/ci-gate.sh` on GitHub Actions, which tests the committed head from a clean checkout.
- **Landing.** A pull request's head holds current master, and `scripts/ci-gate.sh <sha> --gates static,unit,probes,e2e:fleet-web` is green on that exact tree, with any other e2e group the run's `E2E-Coverage` advisory names for the change (M3 touches `src/main/org/`). The landing session merges.
- **MAWS is public.** No host of the owner's, no domain, no account and no local path enters code, fixtures, this document, a commit or a pull request. A fixture's hosts end in `.test`. The site's host is in no file of the repository, ignored or not: it reaches every tool as the deploy input the hub's deploy already reads for its sites (H1's `DESK_STORE_SITES`), and every other name a deploy needs is derived from the hub's committed deployment configuration (M6).
- **Dependencies: no package enters the lockfile.** `apps/fleet-web/package.json` declares what `apps/sheet-page` declares for the page (the same shared modules are mounted: `react`, `react-dom`, `radix-ui`, `zod`, `@noble/hashes`, and the same dev set), `org-protocol` and `desk-hub` as `workspace:*` (the shapes, and `desk-hub/protocol`'s paths), and for the Workers `apps/desk-hub`'s exact pins of `wrangler` (4.151.0: the deploy runner's rule on `--name` and `--env` was read in that version's source, so the two apps move it together), `miniflare`, `@cloudflare/workers-types` and `esbuild`. Every one is in `pnpm-lock.yaml` today at that version, so the lockfile gains one importer and nothing else; `pnpm install --lockfile-only` writes it, and a diff that adds or moves a package, or adds a `minimumReleaseAgeExclude`, is not committed. No router, no state library, no analytics: the page has a handful of routes and one store.
- **V6 binds every line the page ships [binding, the composite's D9].** Scripts from the page's own build only; no text an agent wrote and no file a machine stored is run or drawn as HTML on the site's origin; nothing frames the site; the site frames only the frame host. `apps/fleet-web/CLAUDE.md` (M2) says so for every later session, with the rule that a change to what the page bundles is reviewed as a security change.
- **The Worker hands a request on untouched** (agreed with the hub's holder). The same `Request`, never a rebuilt one: its URL, its `Cf-Access-Jwt-Assertion`, its cookies, its `Origin` and Fetch Metadata, and its body as a stream, never parsed or serialized again. The hub's answer goes back the same way, a `Set-Cookie` and a WebSocket among it.
- **Any `401 no-session` means the page shows nothing more of the store, at once; what it shows instead is read from the `detail`** (H1's M2 gives one always). `missing` and `ended`: signed out, the paired device kept, the sign-in shown; a closed feed (`4403`) is the same. `not-yours`: Access has signed the browser in as another member, and the session is still alive at the hub, which refuses the other member's request to end it; the page shows that state (M4) and not the sign-in. Any other `detail` on a route that is not the sign-in's is read as `ended`.
- **A rule about the org's state that only a writer keeps stays out of what every verifier runs.** `successorProblems` and `verifySuccessor` in `apps/org-protocol` are what the hub and every machine apply to a signed chain; a rule added there could fail a state already signed and break the chain on every machine. FV1 adds none there (M3).
- **The look is ux-wave's, as answered** ("ux-wave's answers"), on MAWS's tokens only and light only (`CLAUDE.md`). The page imports the renderer's `styles/app.css` as `apps/sheet-page/src/styles/app.css` does, and `test/support/tokens-guard.test.ts` scans it. The look of `PairSheet` in the app is ux-wave's too.
- **Browsers.** Safari 16.4 and later (the first with web push for a home-screen app, and with Fetch Metadata, which the hub's member routes require) and current Chromium.
- **Lifted, never imported from desk-web.** `apps/desk-web/` is not edited and nothing under `apps/fleet-web/` imports from it; a module FV1 needs is copied and cut to what Fleet Web uses, with a line saying where it came from.
- **Binding inheritance:** D9's "Two ways in" and "What Fleet Web's page may run"; the store's section 4 (a press is the act as the door takes it, with what the owner was shown) and section 5 (what a machine checks). **Contracts:** V1, V2, V3, V6 are built here; Z2 and Z4 are consumed as H0 and H1 wrote them; Z7 as H7 lands it.

### H1 as it landed

What H1 does that its plan did not say, read from its landing and binding here; no shape of Z4 changed but the eleventh.

1. **A press names only files whose upload by the same member the hub confirmed;** otherwise `409 unknown-bytes`, even where the hub holds the hash for another reason. The page uploads first, then presses (M4's `upload`, M7's files).
2. **A machine silent more than thirty days holds nothing open.** Its open presses end `machine-gone`; a press to it is recorded and ended `machine-gone` at once (`201`); an upload to it answers `409 not-wanted`. The page shows `machine-gone` as the press's end (M4).
3. **A summary's `parts` is `0` while the press is open,** then `1` plus one per verdict (M4's fate).
4. **A `press` frame goes to the presser's own sockets at every change,** handing included; the page may ignore `handed` (M4).
5. **A machine's answer is stamped with the hub's clock;** "the same part again" compares content, not `at` (M4's fate).
6. **The cap of twenty push subscriptions counts the older (desk-web's) and the store's together.** Fleet Web shows the hub's refusal at the cap and never assumes a free slot (M5).
7. **`GET /api/push/subscriptions` still lists store subscriptions** (only the older road's sending skips them). Fleet Web's own state comes from its `PUT` and `DELETE` of `/api/store/push`, never from filtering that list (M5).
8. **`DELETE /api/store/push` answers `{v:1}` whether or not anything was dropped,** and drops only the member's own store subscription. The menu's "notifications off" takes `{v:1}` as done (M5).
9. **A private push carries the member's index count summed over every owner set naming them** (V3's `private/<m>`: a count only) (M5).
10. **After thirty days of silence a machine's notice ledger is cleared with its baselines;** its next sync is a first sync and announces nothing, so a returning machine brings no burst of notices (M5: nothing to build, nothing to guard against).
11. **`StoreIndexStream.digest` is over (sequence, record digest) pairs,** since a record can be replaced at a sequence number the hub already holds. M4's reconcile computes it with `shownStreamDigest(shown: Array<{ seq, digest }>)` (`store-member.ts`) from the `StoreRead.digest` it holds for each record of the stream, never a copy of its own, and re-reads the stream on a mismatch. M4 proves that a record replaced at a sequence number the page already holds is read again.

### Where the parts live

`apps/fleet-web/` beside `apps/desk-web/`, which `pnpm-workspace.yaml`'s `apps/*` picks up:

| path | what |
|---|---|
| `worker/site.ts`, `worker/frames.ts`, `worker/policy.ts` | the two Workers and their headers |
| `wrangler.site.jsonc`, `wrangler.frames.jsonc` | each Worker's configuration, with one environment a deployment |
| `src/session/` | the paired device, pairing, the passkey, signing in |
| `src/store/` | the page's reading of the store: the routes, the copy, the feed, presses |
| `src/shell/`, `src/addresses.ts` | the places, the routes, wide and narrow; V2's addresses |
| `src/push/`, `src/sw/` | the subscription and the install; the service worker |
| `src/places/`, `src/frames/` | Tasks and Questions mounted (M7); the page's half of a frame |
| `deploy/` | the deploy tool and its README |
| `test/`, `e2e/` | the suites on workerd with their fixture of assets; the browser specs and their rig |

### M1 — Spike: a real browser at the site's own `https` origin, against the local hub

**The question.** H1 found that a real browser cannot sign in against the local runner: `checkCertified` takes an assertion only for the origin `https://<relying party>`, and a `__Host-` cookie needs `https`. Chromium refuses WebAuthn on a page whose certificate has an error, so ignoring certificate errors is not enough. Can Playwright's Chromium, with a virtual authenticator, make and use a passkey at `https://site.test` served from this machine?

**Verdict, on macOS (2026-12-04, observed in this document's buildability review): promote.** What worked, and what M2 builds on:

- a certificate made at run time whose subject alternative names are the fixture's hosts (never committed: a private key in a public repository trips the mirror's scan);
- Chromium started with `--ignore-certificate-errors-spki-list` naming that certificate's key, which leaves the page with no certificate error where `--ignore-certificate-errors` leaves one, and with `--host-resolver-rules` mapping the name *with its port*, `site.test:443`, to the loopback listener's own port, so that the page's origin is exactly `https://site.test` with no port in it;
- a virtual authenticator added through the DevTools protocol, as `apps/desk-web/e2e-hub/cards-device.spec.ts` adds one: a resident credential made for the relying party `site.test`, and an assertion with no allowed credential named, whose `clientDataJSON` origin is exactly `https://site.test`;
- a `__Host-` cookie from the listener kept and sent back, and a service worker registered.

**On Linux (2026-12-04, M2's first `e2e:fleet-web` run on the pool): the first way stands.** `rig.spec.ts` made all four observations under the two flags alone; no NSS trust, no `libnss3-tools`, no passkey adapter. The fallbacks below are kept only as the record of what was ready.

**Before that run:** M2 keeps one small spec that makes exactly these four observations (`e2e/rig.spec.ts`), and its first run of `e2e:fleet-web` on the pool is the verdict there. *If WebAuthn is refused on Linux under the flag:* the rig trusts the certificate through the runner's NSS store instead (`certutil`; `libnss3-tools` then joins the `apt` list of `.github/ci-kit.yml`), and the spec is run again. *If that fails too:* the browser specs of M3 and M4 run a second entry of the page, built by the rig alone and never by `vite build`, in which the two functions the page reaches a passkey through (`createPasskey` and `certifyWith`, M3) are supplied by an adapter over `org-protocol`'s software authenticator. `navigator.credentials` is never replaced: the page's own functions hold a native `PublicKeyCredential` to its type, which a stand-in is not. The real calls are then proved only on the owner's phone, and acceptance 1 and 3 say so. 

### M2 — The app, its two Workers, and the gates' wiring

**What exists at its end.** `apps/fleet-web` builds, typechecks, lints and runs its suites in the gates as desk-web's do, and the gate has an `e2e:fleet-web` group. The site's Worker serves a built page under its policy and hands a fixed list of routes to the hub's Worker through a service binding; the frame host's Worker serves one document. Acceptance 5, 6 and 8 hold, and of 7 everything but the signed-in page's requests.

**What it touches.** New: `apps/fleet-web/` (its `package.json`, three tsconfigs as `apps/sheet-page`'s two plus one for the Workers typed as `apps/desk-hub/tsconfig.json` is, `vite.config.ts` with sheet-page's aliases, `vitest.config.ts`, `playwright.config.ts`, `index.html`, a page that renders an empty shell, `public/manifest.webmanifest` and `public/icons/`, `worker/`, the two wrangler configurations, `test/` with its support and its fixture of assets, `e2e/` with the rig, `rig.spec.ts` and `frames.spec.ts`, `CLAUDE.md`). Edited: the root `package.json` (`typecheck` and `build` gain `pnpm --filter fleet-web …`; `"e2e:fleet-web": "pnpm --filter fleet-web e2e"`, four words exactly, since the gate's group discovery reads that form), the root `vitest.config.ts` (`projects`), `eslint.config.js` (desk-web's six blocks for the app's paths, and the restrictions below), `test/one-locale.test.ts` and `test/support/tokens-guard.test.ts` (as sheet-page's wiring added it), `pnpm-lock.yaml`; the gate's lines ("The gate's lines"); `apps/desk-hub/test/support/local.ts` (the seam below).

**Interfaces.** Produces the site's forwarding list, `SiteInfo`, both header sets, the frame's document and its two messages, `startLocalHub`'s `siblings` (each sibling routed by its host), and the e2e rig. Consumes M1's verdict and H1's test support.

**Decisions.**

- **The site's Worker runs first on every path** (`run_worker_first: true`), because its headers name the frame host and its own host, which are deploy inputs and so cannot stand in a static `_headers` file. It answers in this order: a request whose Access assertion does not verify (below); `/site.json`; a path under `/api/` or `/machine/`, by the forwarding list; anything else from its assets, with a navigation falling back to `index.html`.
- **A fixed list is handed on, not `/api/`** (D9's lean was all of `/api/`). `/api/store/` whole, and four of the hub's older routes that pairing and push need before any session exists (Interfaces). Everything else under `/api/` and all of `/machine/` is `404 not-found` from the site's Worker. *Why:* under R25 the site's origin is where the owner's acts are signed, and the hub's other member routes (an enrollment, a provisioning key, a state's post) answer Access alone; a script that ever ran on the site's origin could reach them with the owner's Access cookie, and Fleet Web uses none of them.
- **Only the page's built files can run as script.** The page's policy names two paths of its own origin and not the origin: `script-src https://<host>/assets/` and `worker-src https://<host>/sw.js`; styles and fonts are held to `/assets/` the same way. *Why not `'self'`:* the store's files are served on this origin too, under `/api/store/`, with the media type the machine put on the envelope, which H0's guard lets be a JavaScript one; under `'self'` a stored file could be loaded as a script, a worker or a service worker and would then press as the owner. This holds whatever the hub does with a file's type. A policy's path stops counting once a request is redirected, so the site's Worker answers `/assets/…` and `/sw.js` with the file or `404` and never a redirect, which a suite pins.
- **The page's policy otherwise** is Interfaces' `siteHeaders`. Inline styles stand, as on the local page (`src/mawsd/sheet-page/headers.ts`: the highlighter and the component library write them); inline script and `eval` do not, so the page takes sheet-page's `jitless` import and its `shiki/wasm` alias. The feed's own `wss://` origin is named beside `'self'`, which not every engine reads as covering it. A document is never stored (`Cache-Control: no-store`), as desk-web caches nothing behind Access.
- **The site verifies the Access assertion itself, and without a good one serves the manifest and the icons and nothing else** (`403`). It uses the hub's own verifier (`verifyAccessAssertion` and `certsKeySource`, `apps/desk-hub/src/identity/access.ts`, bundled into the site's Worker by path) with the deployment's issuer, audience and certificates address, which the deploy gives the site as it gives them to the hub. *Why verified, and not merely present:* the rule matters in exactly one state, Access no longer in front of the host (M6's limits), and in that state anyone can send a header; a present header would then prove nothing. The hub still verifies every request it is handed. The verifier's keys are fetched through the Worker's outbound, so in the suites the site is given the instance's stand-in as the hub is.
- **As built in M2.** The wrangler entries are `worker/site.main.ts` and `worker/frames.main.ts`, which re-export the handler alone: workerd takes every named export of an entry as an entrypoint and refuses a constant. Both Workers are typed with the Fetch API alone (a structural `Fetcher`), so node suites and the page may import `site.ts` and `frames.ts`; the page takes `SITE_INFO_PATH` and `SiteInfo` from `worker/site-info.ts`, which imports nothing, and reads them with `readSiteInfo` (`src/site.ts`); the page's no-emit tsconfig takes `org-protocol`'s sources as sheet-page's does (`allowImportingTsExtensions`). A frame ticket is sixteen random bytes in base64url. A forwarded answer carries the site's headers too: its policy is appended beside any the hub set (a browser enforces both, so the result is only stricter), its other headers set where the hub set none, its status, cookies and body as they came, and a `101` untouched. An assertion that does not verify is `403 {error:'access'}`; certificates out of reach `503 access-unverifiable`; a Worker missing a variable `503 not-configured`. The manifest and the icons answer their exact file or `404`, never the page's fallback; assets are served with `html_handling` and `not_found_handling` off, and any redirect from them becomes `404`. The page's half of the frame also requires a "ready"'s origin to be `'null'`. Lint refuses `srcdoc`, `setHTMLUnsafe`, `createContextualFragment`, `writeln` and a bare `eval` or `Function` beyond the list below, and `test/lint.test.ts` shows each rule firing. `public/sw.js` and `public/icons/` hold placeholders until M5.
- **The site's Worker is on no `workers.dev` name** (`workers_dev: false`, no preview URLs). Such a name is the same site as the hub's and the frame host's, and stands outside the Access application's destinations.
- **The frame host serves one document and reads nothing.** `GET /` answers the document with `frameHeaders`; any other path or method is `404`; nothing is logged. A frame's address is `<frame origin>/#<ticket>`, and a fragment never leaves the browser, so no request there differs from another. *Why not a ticket the host stores*, as the local page's frame host does: D9 has nothing of a record sent to that host.
- **The hand-off, and what each side checks.** The document is made for one deployment: the site's origin is written into its script.
  - *The frame.* Where it is its own top window it does nothing. Otherwise it posts "ready" with its ticket to its parent, addressed to the site's origin, so no other parent is told. It takes one message, only from its parent and only from the site's origin, carrying its own ticket, and writes that document in its own place (`document.open`, `write`, `close`), where the response's policy and its opaque origin still hold.
  - *The page.* A ticket is sixteen random bytes, held with its document until it is answered or released. A "ready" is answered only when its ticket is held and the window that sent it is the content window of an `iframe` in the page whose address is the one minted for that ticket. The ticket is forgotten in the same step, before the document is posted, so a second "ready" finds nothing. The document is posted to that window with `'*'`, since an opaque origin cannot be named; what stands for the address is that the window is the frame the page itself made, which at that moment has run only the frame host's own script.
- **The frame's policy is B7's one constant**, `SEALED_FRAME_POLICY` (`src/shared/sealed-frame/policy.ts`), with `frame-ancestors <site origin>` added. Where master does not hold that file yet (it lands with B7's first landing), `worker/policy.ts` holds the same string under a name that says it is interim (Interfaces), and the milestone that first finds B7's file on master imports it and deletes the copy.
- **The suites reach the site's Worker inside the hub's Miniflare.** `startLocalHub` gains `siblings`: a factory of further workers of the same instance, given the hub worker's name, for a service binding, the stand-in's issuer, audience and certificates address with the outbound service that reaches it, and the origin the hub is reached at from outside. That origin is the stand-in proxy's, which must therefore be allocated before Miniflare starts (today the proxy starts after; it already takes its upstream lazily). It is the origin `deployment admin pair` writes into a code, and the site's `HUB_ORIGIN` must equal it for a pairing to pass. The factory answers workers in the shape `convertV4MiniflareOptions` takes. With no `siblings` the instance is the one worker it is today and no existing suite changes. A suite dispatches to the site with `mf().dispatchFetch('https://site.test/…')`, each sibling routed by its host (Miniflare's `routes`), with the assertion the stand-in signs and the headers a browser sends. *Not `getWorker`:* Miniflare carries `getWorker(name).fetch` through its own platform proxy, which answers `403 Invalid Origin header` to any `Origin` it does not route, so another site's request would be refused before the site or the hub saw it and acceptance 5 would pass for the wrong reason (as built in M2). A loopback HTTP hop in front would turn the URL's origin into `http://127.0.0.1`, which the hub's guard compares with a socket's `Origin`.
- **The scripted member's browser road goes through the site wherever it goes at all.** In a hub started with Fleet Web's siblings, `StoreMember`'s existing browser road (`dispatchFetch` under `https://site.test`) already crosses the site's Worker by the host routing above, so `store-member.ts` is unchanged and no `through` option exists (the plan's `through` was pruned in M2). The feed's default road is the stand-in's proxy, straight to the hub: a Fleet Web suite passes `road: 'site'` to cross the site. H1 found that a server's close on the site road is not seen within a test's time, which M4's `4403` through the site meets.
- **The unit job builds no page.** It builds main and preload alone, and the hub's bundle helper makes an empty assets directory. So the suites on workerd serve an owned fixture, `apps/fleet-web/test/fixtures/site/` (an `index.html`, one script under `assets/`, `sw.js`, the manifest, an icon), and bundle the two Workers in the project's global setup, as desk-hub's does its own; no suite reads `dist/`. The browser group builds the real page (`vite build`) before its specs. Each gate is a clean checkout, which is where both are proved.
- **The e2e rig** is M1's mechanism: the `https` listener plays Access's part (it signs the member's assertion onto each request, as `apps/desk-hub/local/proxy.ts` does over HTTP), dispatches into the same Miniflare under the URL the browser asked for, and couples a WebSocket. Its certificate names `site.test`, `frames.test` and `other.test`, a third site for the specs that frame and call from elsewhere. The hub is started with `store: { sites: ['site.test'] }`.
- **What lint refuses under `apps/fleet-web/src/`:** `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval` and `new Function`; an import from `apps/desk-web`; and, as for sheet-page, Node, Electron and the renderer's stores and IPC. The frame's document is under `worker/`, where `document.write` is its one job.
- **A suite pins `dependencies`** of `apps/fleet-web/package.json` to a list it holds, so that adding one is a deliberate edit a reviewer sees (V6).

**What it does not touch.** `apps/desk-web/`. The hub's `src/`. Pairing, signing in, the shell.

**What it proves.** Acceptance 5, 6 and 8, and of 7: the headers, the bundle that loads, the inline script that does not, a stored file refused as a script, a worker and a service worker's script (by the policy, before it is fetched, seen as a `securitypolicyviolation`), another site's frame, and a request with no assertion or with one that does not verify. The browser spec for 8 drives the frame's two messages by hand from a page of the site, and a unit suite the page's half; the card's own frame is M7's. Beyond them: each row of the forwarding list is handed on and its neighbours are not; a forwarded answer's `Set-Cookie` and status reach the client unchanged; the feed's upgrade through the site returns a socket that carries a frame; `/site.json` answers the two origins it was deployed with; the manifest and an icon are served with no assertion on the request; `/assets/…` and `/sw.js` never answer a redirect; the frame host answers the same bytes to any query; `rig.spec.ts`'s four observations on Linux.

### M3 — Pairing, and the Mac that refuses a passkey already listed

**What exists at its end.** A browser at the site pairs with a code from a Mac whose hub is on another host. The MAWS app and the admin command refuse a pairing whose passkey another device already lists, before they sign anything. Acceptance 1 and 2 hold.

**What it touches.** New: `apps/fleet-web/src/session/` (the device's record and store, the passkey, the pairing controller and the gate screens), `e2e/pairing.spec.ts`; `apps/org-protocol/src/passkeys.ts` and its suite. Edited: `apps/org-protocol/src/index.ts` and `pairing.ts` (`judgeEntry`), `src/main/org/checks.ts` and `pairing.ts`, `src/shared/ipc/schema/org.ts` (`PAIRING_PROBLEMS`), `src/renderer/src/settings-tab/org/PairSheet.tsx`, `apps/desk-hub/deploy/admin.ts`, and their suites.

**Interfaces.** Produces `PairedDevice`, `createPasskey`, `certifyWith`, `passkeyHolders`, `addedPasskeyClashes`. Consumes `SiteInfo`, the forwarding list, `org-protocol`'s `pairing.ts`.

**Decisions.**

- **Lifted from** `apps/desk-web/src/cards/register.ts`, `cards-passkey.ts` and `device-store.ts`, cut to pairing: no org store, no sheet keys, no channel client.
- **The code's hub is checked against `SiteInfo.hub`**, the hub the site's Worker is bound to, where desk-web compares it with the page's own origin (D10). The org and the member are checked against `GET /api/me` as today, and the MAC and the fingerprint are `org-protocol`'s, unchanged.
- **The passkey** is ES256, discoverable (`residentKey: 'required'`), with user verification required, for the relying party `location.hostname`, under a fresh random user handle (one handle would make a second pairing on the same keychain replace the first passkey). `excludeCredentials` names the member's passkeys the head already lists for this host, so a browser that holds one is told to sign in and does not pair twice.
- **The page reaches a passkey through two functions and nothing else** (`createPasskey`, `certifyWith`), handed to the controller and to the sign-in as desk-web hands its controller a `passkey`. That is the one place M1's last fallback changes.
- **The page keeps no pinned org state.** It reads `GET /api/org/state` only to see that the head lists its entry as posted (`listedIn`, lifted) and to fill `excludeCredentials`. *Why, against desk-web's verified chain:* nothing the page does rests on that state; the hub checks the sign-in and every machine checks every press, so a hub that lied here would gain a sign-in button that fails.
- **The device's channel key is made, posted and kept, and signs nothing here.** The listing's shape needs it (`web-cards`), and D10 keeps the class.
- **The gate screens** (ux-wave, 3): the local page's pairing screen is the model, one centred column and one step a screen; the fingerprint large, in the mono face, grouped as the Mac shows it. On an iPhone in a Safari tab, adding to the home screen is a screen of its own before pairing, with "continue in the browser" as a quiet link. *Why before pairing:* a home-screen app has storage of its own, so a pairing made in the tab is not the installed app's, which would then sign in by the passkey with a record it never wrote. That still works (D10's step 5), so the link stays.
- **The rule is a writer's, in one helper both approvers call.** `addedPasskeyClashes(before, after)` (`apps/org-protocol/src/passkeys.ts`) names each device that `after` adds whose passkey another device of `after`, of any member, lists by `credentialId` or by `publicKey`: `checkCertified`'s own test, so what pairing refuses is exactly what would certify nothing. It judges only what the successor adds. A head that already holds a shared passkey must not block an unrelated change, a member added or a renewal, and the helper is in neither `successorProblems` nor `verifySuccessor` (the constraint above). A suite pins that boundary: `verifySuccessor` accepts a successor that holds a shared passkey. A refusal at the hub would be a change of the protocol, with a read of the production and staging chains first; it is not built here, and it goes to the landing session before anyone builds it.
- **In the app** the rule is one of P5's own rows in `checkSuccessor` (`src/main/org/checks.ts`), a refusal, beside its renewal rows. `checkSuccessor` already runs on the draft the signer is about to sign, on the head it has just followed, under its queue, before Touch ID, and the device's endorsement is made inside that same Touch ID: a refused pairing endorses nothing.
- **In the command** the order has to change. `pair`'s change signs the device's endorsement inside the edit, and `signPending` runs the edit before it judges the draft. So `pair`'s edit asks `passkeyHolders` of the fresh draft before `endorseDevice`, and refuses there; `signPending` keeps a second call of `addedPasskeyClashes` beside `successorProblems`, as the backstop for whatever its edit did.
- **Two approvals at once** are settled by the hub, which takes one successor of a head and answers the other `not-head`. The loser has by then signed, and nothing of it lands. The command exits and asks for another run; it does not sign again by itself. The rule fires at the loser's next attempt, on the head that now lists the passkey. Acceptance 2 keeps the race and the retry apart for that reason.
- **Said early too.** `judgeEntry` is given the passkeys the held head lists, so a duplicate is named as a problem of the pairing (`passkey-listed`, with the device that holds it) before the owner compares fingerprints, in `PairSheet` and in the command's output. This is advice from the head at that moment; the rule above is the refusal.

- **As built in M3.** `addedPasskeyClashes` counts a device as adding a passkey wherever the parent does not list that device with that same passkey, so a device whose passkey is swapped is judged as an added one, and a passkey the parent already shared blocks nothing. `judgeEntry` takes the head as an optional argument and answers `holders` (optional because desk-web's frozen test support calls it without one). The app ends such a pairing as `passkey-listed` with `holders` on its status, and `PairSheet` names the device that holds the passkey. The command refuses at the early naming ("the code is spent"), so the loser's retry is refused before any signature. The page keeps its own IndexedDB database, `fleet` (version 1), with `PairedDevice` keyed by org id; a record whose head cannot be read stays as it was. A second pairing is refused while the record is pending, listed or removed: Forget comes first. The add-to-Home-Screen screen shows where `navigator.standalone === false` on a touch device and the browser holds no pairing. The listed screen's sign-in waits for M4. The page's root is `[data-fleet-page]` (M2's `Shell.tsx` is gone).

**What it does not touch.** The hub: it stores a pending entry as it does today and still looks at no passkey. `apps/desk-web/`. The state's shape, its invariants, `successorProblems` and `verifySuccessor`.

**What it proves.** Acceptance 1 and 2, with the unmodified command pairing a browser through the site's Worker. Beyond them: a pending pairing whose time passed reads expired with the hub unreachable; a second pairing over a listed device is refused until it is forgotten; `addedPasskeyClashes` names nothing for a successor that adds a passkey no one lists, one that drops a device and one that changes nothing; a state that already holds a shared passkey can be amended to remove one of its two devices.

### M4 — Signing in, and the store as the page reads it

**What exists at its end.** The page signs in by V1 through the site's Worker, holds a session key it cannot export, ends any session it holds no key for, shows a session of another Access identity as what it is, reads the machines and each machine's index, keeps a copy current by the feed and a slow re-read, and signs, sends, follows and cancels a press. Acceptance 3 and 11 hold, 4's first sentence, and 10's page half.

**What it touches.** New: `apps/fleet-web/src/session/sign-in.ts` and its screen, `src/store/`, `test/session.test.ts`, `e2e/sign-in.spec.ts`.

**Interfaces.** Produces `FleetSession`, `sessionAtStart`, `StoreClient`, `StoreCopy`, `pressAct`, `cancelPress`, `upload`. Consumes Z4 whole, `signStoreSession`, `signPress`, `certificateDigest`, `generateSigningKey`, M3's `certifyWith`.

**Decisions.**

- **The exchange** is V1 as H1's M2 builds it: the challenge; a fresh key (`generateSigningKey(false)`); a certificate from one minute before now (`STORE_CLOCK_MS`, the allowance the store gives a clock, so a phone a few seconds ahead of the hub is not refused as not yet good) for `STORE_CERT_MAX_MS`; one assertion over `certificateDigest` through `certifyWith`, naming the paired credential where the browser still holds its record and none where it does not; the claim with `origin: location.origin`; `POST /api/store/session`.
- **The browser's record is written before the cookie exists, and the two are reconciled at every start.** The cookie alone reads the store, and the page cannot see or delete it, so a session the browser has no key for must never be left alive.
  - *The order.* The key and the certificate with its assertion are written to IndexedDB, marked unconfirmed, before `POST /api/store/session`; the hub's answer (the member, the device, `until`) is written over the mark. If that second write fails, the page ends the session at once (`DELETE /api/store/session`).
  - *At a start* the page asks `GET /api/store/session` and holds it against what it stored: the same member, the same device, and an `until` that is its certificate's. A match is signed in. A live session with no record, with an unconfirmed one, or with one that differs is ended at the hub, the record is cleared, and the sign-in is shown. A record with no live session is cleared.
  - *When the ending fails* (the hub is not reached), the page says that this browser is still signed in at the hub, offers to try again, and tries again at its next start. It never shows the plain sign-in over a session it could not end.
  - *Sign out* is the same ending, asked for.
  - *Under another Access identity* (`not-yours`, from the start's question or from any route later): the page drops the copy it holds in memory, shows nothing of the store, and says that this browser holds a session of another sign-in, which only that sign-in can end; it offers the way back to it (Access's own sign-out, then the sign-in) and no ending of its own, since the hub refuses one. It does not sign in afresh over it: a new cookie would hide the older session from this browser and leave it alive at the hub. The record in the browser is kept, and reconciled again once the first identity is back.
- **Why a sign-in was refused** is the answer's `detail`: `not-listed` and `unknown-signer` say the browser is no longer listed and pairs again at a Mac, with Forget; `origin` says the hub does not name this site among its sites (a deploy's fault, said as one); `challenge` is tried once more; `expired` signs in again. A store route that answers `404 not-found` at the sign-in says the hub's store is off.
- **Access's sign-out is not a `401`.** When the Access session ends, a fetch is redirected to another origin. The client asks with `redirect: 'manual'`, and an opaque redirect becomes one reload of the page, which Access then handles as a navigation.
- **The copy is reconciled against the index, as H1 has a page do it:** fetch what the index names and the page lacks, drop what it no longer names, by digest; a stream by its range and by `shownStreamDigest` over the records it holds ("H1 as it landed", 11). A feed frame only says when, and the page reads again on connecting and every two minutes whatever the feed says.
- **Nothing of a record is kept in the browser's storage.** The copy lives in memory and is read again at a start. *Why:* removing a device should leave nothing of the store on it, and a record cached on a phone would outlive the session that could read it.
- **A press** is built from what a component's host hands over (the kind, the record, the bound, the lines, the files), with a key made for it alone, the session's device, member and org, and the time; `signPress` with the session's key and its certificate; the bytes posted are the bytes signed for. The hub takes a press within a minute of its signing, so the same bytes are sent again for at most that minute; after it the page asks for the press by its key. A press the hub has no record of is *unknown*, never "not sent": the hub checks a press's freshness and commits it in separate steps, so a lookup can miss one it already took. The page keeps the key, says the outcome is unknown, and offers only to send the same bytes again, which the hub takes once or refuses as too old by its own clock; it never makes a new key for that act (M4's review).
- **A press's fate** comes from the index's summaries (a rising `parts`: `0` while open), the feed's `press` frame and `GET …/presses/<key>`; `machine-gone` is an end the page shows as such ("H1 as it landed", 2 to 5). `waiting` and `handed` are both "Sent · waiting for ‹Mac›" (R28), `waiting` alone with a cancel. Drawing them is the components' (Z7); this milestone holds the state.
- **A machine that is asleep** is the index's `silent`, `heard` and each kind's `listed`; `listed` is the copy's time D11 shows.

- **As built in M4.** The page's whole state is one `FleetController` (`src/fleet.ts`), which the session suite drives against the real hub. `sessionAtStart(deps)` takes its dependencies, and `pressAct`, `cancelPress` and `upload` come from `pressing({ client, session, copy })`, bound to one session with the signatures below. A cancel the hub refuses as `handed` or `answered` returns the press's fate as it now stands. A sign-out marks the record unconfirmed before its `DELETE`, so an ending the hub never took is ended at the next start. The copy reads the index only of machines whose `store` is on, and of a summary and a fate read by key the one further along wins. The reload into Access happens at most once a minute per tab. The pairing screen offers "Paired already? Sign in with your passkey" for a browser whose storage was emptied. The feed's `4403` crosses the site's Worker as fast as the proxy road (workerd reports the close about ten seconds after the frame on both roads), so the suite and the browser each see it. A write that fails right after the cookie is set is proved in the suite alone: a browser cannot be made to fail an IndexedDB write. The sign-in screens' words have not yet been through ux-wave. From its review: a sign-in `POST` left with no answer is settled as a start settles one (`GET`, then `DELETE` of a session the page holds no confirmed key for) before the sign-in is offered again, and the page stays at not-ended where the hub cannot be reached; on any loss of standing (`401`, `403 not-a-member`, Access's redirect) the controller empties the copy first and keeps the record, whether or not the reload runs; each stream is pruned to the index's range before it counts as current.

**What it does not touch.** How a kind's record or bound is shaped (H3, H4). Any drawing of a task or a question. The read mark (messages are FV4's).

**What it proves.** Acceptance 3 and 11, 4's first sentence and 10's page half, the feed's `4403` crossing the site's Worker among it. Beyond them, through the site's Worker with H1's scripted machine: a record that changes digest is read again and one the list drops leaves the copy; a member who owns no machine reads an empty copy; a press sent twice is one press; a press under a certificate that has ended is refused and nothing is recorded; a cancel of a handed press is refused and the page shows it handed; a `401` whose `detail` is `missing` or `ended`, on any route, ends at the sign-in with the device kept and the copy emptied; one whose `detail` is `not-yours` ends at the other-identity state, in the browser too, where the rig's listener signs the next requests as another member and then as the first again.

### M5 — The shell, its places, push and install

**What exists at its end.** The signed-in page is a shell with two places, Tasks and Questions, each listing the machines; it is installable; it asks to notify, registers one subscription under its session, and its service worker draws the store's notices. Acceptance 9 holds, 4's second sentence, the rest of 7, and 10's push half.

**What it touches.** New: `apps/fleet-web/src/shell/`, `src/addresses.ts`, `src/push/`, `src/sw/`, the worker's build in `vite.config.ts` (one classic script at `/sw.js`, as desk-web builds its own), `test/push.test.ts`, `e2e/shell.spec.ts`, `e2e/push.spec.ts`.

**Interfaces.** Produces `Place`, `PLACES`, `SHELL_WIDE_PX`, `Route`, `parseRoute`, `addressOf`, `parseStorePush`, `describeStorePush`, `KINDS_DRAWN`. Consumes `StoreCopy`, `FleetSession`, `StorePush`, `StorePushCall`.

**Decisions.**

- **A place is an entry of one list.** The shell knows nothing of tasks or questions: it draws the places it is given, routes an address to the place that claims it, and derives the subscription's kinds from them. FV4 adds the fleet and Messages, and FV5 the prompts, by adding entries. Until FV4, `/` shows Tasks, and an address no place claims (`/channels/…`, `/messages`, a prompt's) says that nothing is there and leads to Tasks.
- **The shell's look is "ux-wave's answers"**, 1, 2, 4 to 7, 9 and 10: the foot bar and the one sidebar, the bar and the Band, where the notifications ask lives, a sleeping Mac's time, no count, light only, the touch rules, the shell's own breakpoint.
- **V2's addresses live in one module** (`src/addresses.ts`) that imports nothing, which the router and the service worker both read. A machine's ref, a task's id and a session's id are each one encoded path segment: an id may hold `/`, `@` and `:`.
- **Before M7 a place shows what the index alone gives:** each machine's name and, for one that is asleep, the time of its copy. No count of records and no title: R14 gives the drawing to the two units, and a number the shell made would be a second one. A machine is drawn as asleep when the hub last heard it more than `ASLEEP_MS` ago (ten minutes; a machine lists every few minutes). M7b gives way to H7's `copyBehind`, and the shell's words then claim only the copy's time (M7b, "A Mac behind").
- **The service worker's graph is its own files** and `src/addresses.ts`, pinned by a suite as desk-web's `sw-imports.test.ts` pins its own. It holds no key and caches nothing.
- **The guard** (`parseStorePush`) takes exactly `StorePush`'s two shapes, each with exactly its keys; anything else is null, and null is still shown, as a plain prompt to open Fleet with no tag: a push that shows nothing counts against the subscription on iOS.
- **The notification** (V3). Title: the notice's `line`. Body: the machine's `name`. Tag and address by kind:

  | kind | tag | `data.url` |
  |---|---|---|
  | `task` | `task/<machine>/<record>` | `/machines/<machine>/tasks/<record>` |
  | `question` | `question/<machine>/<record>` | `/machines/<machine>/s/<record>?q=<notice>` (H4's M1) |
  | `message` | `message/<machine>/<session>` | `/machines/<machine>/messages/<session>` |
  | a private count | `private/<machine>` | `/tasks?machine=<machine>`, `/questions?machine=<machine>` or `/messages`, by its kind |

  `renotify: true` wherever a tag is. A private count's title says how many are waiting and of what kind, its body the machine's name and that they are private. A question's record is its storage session and its `notice` the question's own id (H4's ruling); H4's M1 (MAWS #1066) fills `?q=` where the notice is a question id.
- **The subscription's state is the page's own `PUT` and `DELETE` of `/api/store/push`,** never a filtering of `GET /api/push/subscriptions`; the hub's refusal at its cap of twenty (older and store subscriptions together) is shown as the hub gives it; turning notifications off takes `{v:1}` as done ("H1 as it landed", 6 to 8).
- **Which kinds a subscription lists.** The kinds its places name, cut to the kinds the *active* service worker says it draws (`KINDS_DRAWN`, asked over a message channel), since a new page can run for a while under the worker of before. With FV1 that is `task` and `question`. The subscription is registered again whenever that list changes, and at each start under a session (`PUT /api/store/push`), never through the hub's older route.
- **Lifted from** `apps/desk-web/src/push/device.ts` (the permission, the subscription under the hub's key from `GET /api/push/key`, the states) and `src/sw/handlers.ts` (a tap brings an open window forward and tells it where to go, or opens one). On an iPhone in a tab the state is `needs-install`; the permission is asked only from the owner's tap.
- **The manifest** names the app "Fleet", standalone, starting at `/`, with `theme_color` and `background_color` from the light ground token and icons at `/icons/`; both paths are the ones the hub's Access plan already bypasses by name. **The icon** is a distinct variant of desk-web's mark, not a copy of its files: two home-screen apps under one icon would be told apart only by their names. The owner confirmed both (R31, R32): the variant is designed with the designer skill from one source asset, which feeds the manifest's icons and the `apple-touch-icon`, with a maskable icon whose mark sits in the safe zone; light only, so the manifest's two colours are the light ground token's.

- **As built in M5.** A `Place` also carries `address`, its own list's address, for the sidebar's and the foot bar's links; `/` reads as Tasks. `MESSAGES_ADDRESS` and `threadAddress` are in `addresses.ts` with the rest of V2. A message's notice with no session is tagged by its record; a notice of a kind no place draws is shown untagged and opens `/`. A Mac that does not serve the store is not listed; a copy's time is its kind's `listed`, else `heard`. Before M7 a record's address shows its Mac's row and one sentence saying the record opens there. The push state adds `reading` (so the ask does not flash at a start) and `unsynced` with its reason (the hub's refusal in its own words, unreachable, no kinds). Turning notifications off sends `DELETE` and then unsubscribes the browser's subscription even where the `DELETE` failed. The page asks the active worker for `KINDS_DRAWN` over a `MessageChannel` (three seconds), and registers again when the list moves. The service worker and the router start with the page, so a tap that lands at the gate keeps its address. The Band shows only while the feed waits to reopen; the ask's "shown once" is a `localStorage` flag. The 16-pixel rule is unlayered CSS at a literal `899.98px`, since CSS cannot read `SHELL_WIDE_PX`. The icon is `public/icons/icon.svg`, desk-web's bars grown to three uprights, ink on the light ground with the light `--warning` dot; its PNGs are committed, rendered from it by `scripts/icons.mjs`, run by hand as desk-web's are.

- **Where an account leaves the browser** (M5's reviews and the first landing's branch review, with the dispatching session's ruling and ux-wave's). *The invariant: no code path draws a notice's content without reading a positive grant at draw time.* The worker draws a notice's line, Mac name, tag and address only on a grant in IndexedDB that names the endpoint it holds and the account, written after the hub accepted that registration's `PUT`; it reads the grant after `getSubscription()` resolves and again after drawing, taking back what it showed if the grant went meanwhile. A missing, unreadable or mismatched grant draws the plain prompt to open Fleet. A subscription is retired at a known change of account (a start under another account, a `not-yours` or `not-a-member` result, acted on apart from `/site.json` and whatever the view, entering the other-identity screen) or a sign-out; a lapsed Access cookie or session keeps it, so delivery survives a page that merely closed. Two Web Locks keep the orderings: `fleet-push-draw` covers the worker's grant read with its draw and a retirement's revoke with its close (a worker that cannot take it draws the plain prompt; a retirement that cannot take it within five seconds revokes and closes anyway), and a registration lock, apart from it so a slow registration never holds a draw or a revocation, covers registration with a retirement's unsubscribe and `DELETE /api/store/push`, each step bounded. Retirement revokes the grant and raises an epoch in one transaction; a registration writes its grant only under the epoch its session began with, and one that loses lets its subscription go. A registration records its account as pending before its `PUT`. A start retires when the grant's account or a pending registration's account is not the one `/api/me` names, closes whatever is shown where no grant names the current account, and lets go of a held subscription with no grant for this account; the same account with a lapsed session keeps everything. A sign-out retires once more after the session's ending has run, so a tab that registered in between is let go. Sign-out takes notifications off in this way and is never held by it; the confirmation says "Notifications on this phone stop too", the gate says in one quiet line where the drop could not be confirmed, and after the next sign-in the one-time ask is shown again (per account) rather than a silent subscription.

**What it does not touch.** What a task or a question looks like. The hub's push, its ledger and its older road. desk-web's worker.

**What it proves.** Acceptance 9, 4's second sentence, 7's signed-in half, 10's push half. Beyond them: each address of V2 parses and prints back to itself, an encoded `/` in an id among them; a subscription made by a page whose worker draws fewer kinds lists only those; a notice of a kind the subscription does not list raises nothing; in the browser, a push delivered through the DevTools protocol shows a notification whose tap moves an open page to the address; at 390 pixels under a coarse pointer an input's text is 16 pixels and the foot bar's entries are 44 pixels high.

### M6 — The deploy's part, and the first landing

**What exists at its end.** One command deploys a deployment's two Workers, and writes nothing unless the site's host is already guarded and every target is that deployment's own. The hub's deploy tool lists a site's host in its Access application before the site is published and keeps it there while the site is live. The branch is reviewed and ready to land. Acceptance 13 holds.

**What it touches.** New: `apps/fleet-web/deploy/` (`targets.ts`, `guard.ts`, `deploy.ts`, `bin.ts`, `staging-deploy.sh`, `README.md`) and its suites under `apps/fleet-web/test/deploy/`. Edited: `apps/desk-hub/deploy/access.ts`, `deploy.ts` (the runner's shared core, the guarded hosts), `bin.ts` (one verb), `README.md`, `test/deploy/access.test.ts`, `test/deploy/wrangler-runner.test.ts`; `docs/tech-debt-tracker.md`.

**Interfaces.** Produces `FleetTargets`, `fleetTargets`, `guardFleetDeploy`, `targetedWrangler`, `AccessConfig.guarded`, the hub tool's `withdraw-site`. Consumes H1's M5 (`DESK_STORE_SITES`), `apps/desk-hub/deploy/config.ts` and `access.ts`.

**Decisions.**

- **A deployment's identity has one free input.** The tool takes a deployment's name, `staging` or `production`, reads the hub's own committed configuration for it itself (`apps/desk-hub/deploy/staging.json` or `config.json`; no path is taken, so no altered copy can be passed), takes the site's host, and derives the rest (`fleetTargets`): the account; the hub's Worker and origin; the site's and the frame host's Worker names, which are constants beside the hub's (`fleet-web` and `fleet-frames` for production, each with `-staging` for staging); the frame host's name, the frame Worker's under the account's `workers.dev` subdomain, read off the hub's host. The site's host comes from `DESK_STORE_SITES`, read as the hub's deploy reads it, and must be exactly one host. *Why no configuration of Fleet Web's own:* fields that can be set apart can disagree, and a file that named staging's hub beside production's site would pass any check of the binding alone.
- **No generated file.** The two wrangler configurations are committed, with an environment for each deployment that carries its Worker's `name` in full and, for the site, its service binding to that deployment's hub. The origins, and for the site Access's issuer, audience and certificates address (read from the hub's application as the hub's deploy reads them), go in as `--var`, and the site's custom domain by wrangler's own flag for one. M6 confirms that flag against the pinned wrangler's help before relying on it; a wrangler without it is the one case in which the tool writes a configuration for a run, with the helper H1's M5 adds for the hub and no second mechanism.
- **Before any wrangler call, the guard** (`guardFleetDeploy`), which reads and never writes:
  1. the configuration is the committed one for the deployment named, and for a staging run `checkTestTarget` passes on it (`apps/desk-hub/deploy/config.ts`);
  2. the hub's `<worker>` Access application lists the site's exact host among its destinations, after the hub's;
  3. the `<worker> public paths` application holds, for that host, `/manifest.webmanifest` and `/icons/*` and nothing else;
  4. the other deployment's applications name that host nowhere, so staging can never publish at production's name, nor production at staging's.

  It reads Access with the setup token the hub's deploy uses. A missing or mismatched destination ends the run with nothing written.
- **Every wrangler call goes through the hub's own runner, which pins what wrangler will act on and not only what it was asked.** `workerWrangler` (`apps/desk-hub/deploy/deploy.ts`) is split into a core, `targetedWrangler`, and its hub form, whose behaviour and suite do not change; no second runner is written. The core keeps all of it: the allowlist of the process's environment (`wranglerEnv`), the empty env file, the refusal of a configuration that sets another account, the refusal of a deploy redirect beside the configuration, and the refusal of a call that brings a target flag. For Fleet Web it is given a role (`site` or `frames`) and passes that role's committed configuration and the deployment's environment itself. Before wrangler starts it reads that configuration and refuses unless the environment's own `name` is the target Worker's, the site's `HUB` binding there is the deployment's hub Worker, and the name is no hub Worker's. It prints the target it checked, as the hub's does. Four rules of the core, from the landing session's reading of `deploy.ts` and of wrangler's source:
  - *Never `--name` with `--env`.* For a target with an environment the core passes `--env <deployment>` and no `--name`; the hub's form passes `--name` and never `--env`, as today. Wrangler's secret commands and `tail` name their script `<name>-<env>` when given both, so the two together would make a `secret put` act on `fleet-web-staging-staging`, though `deploy` would not. The Worker is therefore pinned by the configuration: the environment must carry a `name` of its own, equal to the target's, and one that has none is refused, never derived, since wrangler would fall back to `<top-level name>-<env>`. The target printed is that name.
  - *The account* is checked in the selected environment's `account_id` as well as the top level's: an environment can override it.
  - *The target's directory reaches everything that today reads the hub's:* the process's working directory, the package wrangler is resolved from, and the place a deploy redirect is looked for. The hub's form passes its own directory.
  - *The configuration is read as JSONC by a real parse,* where today's reader strips only whole-line `//` comments and throws on a trailing one. A configuration the core cannot read is still refused. The frame host is deployed first, so the site never names a frame host that does not answer.
- **After the site's deploy the tool asks the site for `/` with no credentials** and expects Access's redirect; anything else is reported as a site Access does not guard.
- **Staging and nowhere else, for an agent.** `staging-deploy.sh` names `staging` and takes no option that names a Worker, a host or a configuration, as the hub's own staging script does; it reads the tokens and the site's host from staging's secrets directory. The production deploy asks at the terminal, as the hub's does.
- **The site's host and its frame host are different sites, on staging too.** So staging's site host is also a name under the owner's domain, and only the frame hosts are `workers.dev` names: every Worker of the account under `workers.dev` is one site.
- **A guarded host is not the same thing as a host whose passkeys may certify, and has a life of its own.** The hub's `STORE_SITES` says which relying parties certify, and the owner may empty it, or turn the store off, while the site still answers at its domain. So the Access plan's hosts are not read from that list at each deploy. `accessPlan` takes `guarded`: the hosts the deploy's input names, joined with every site host the application already lists, which the deploy reads first. A hub deploy therefore adds a site's destination and never drops one. The `<worker>` application's destinations are the hub's host first and then each guarded host, so its audience does not change; the `<worker> public paths` application gains the manifest and the icons on each guarded host and nothing else there, the enrollment's path staying on the hub's host alone. With nothing guarded the plan is byte for byte today's.
- **A destination leaves only after its domain has.** `deployment withdraw-site <host>` is the one way a site's destination is removed. It refuses while the host's name still resolves, and reconciles without it once it does not; the owner withdraws the Worker's custom domain first.
- **After its own write the hub's deploy reads the application again** and fails, loudly, if a guarded host is not among its destinations. It is one more read. It catches a write that did not take; it does not catch the race below, since the stale writer judges its own list (M6's review).
- **Limits accepted,** each with a line in `docs/tech-debt-tracker.md`. In both, the site then serves only its manifest and icons (M2: no verified assertion reaches it), and the hub still guards every byte of the store, so the cost is the site's availability and never exposure; deploys are rare and run by one owner.
  - *Two hub deploys at once.* The reconciler replaces the application whole, by its id. A deploy that read the destinations before another deploy added a site can write the older list back and drop that site. Neither deploy's read-back sees it: the deploy that ran last judges the list it wrote. The host's site then serves only its manifest and icons until the next hub deploy whose input names it lists it again. Closing it needs the read, reconcile and read-back serialized across hub deploys and withdrawals, or a conditional write.
  - *A hub deploy from a checkout older than this change* writes the application back to the hub's host alone, and knows nothing of the read-back.

- **As built in M6.** The runner's core is tested in Fleet Web's `test/deploy/runner.test.ts`, the hub's own runner suite standing unedited. The JSONC reader is a small string-aware one of the hub's, not a package. Each runner's configuration check runs before the guard reads Access; `guardFleetDeploy` stays `Promise<void>`, and Access's three values come from `accessValues`. Every Access application is read by id before its destinations are judged. A production run asks at `/dev/tty` for the site's host to be typed back. The check after the site's deploy that Access fronts it is one request, not retried. `withdraw-site` writes nothing for a host the application does not list, and refuses on any resolver error but not-found. The staging secrets directory's default is one data file, `apps/desk-hub/deploy/staging-secrets-dir`, which both staging scripts read as text, Fleet Web's after it has checked its checkout, so both follow `DESK_STAGING_SECRETS` with one default (a suite pins it with the variable unset). From the review: the runner refuses a configuration holding a carriage return (wrangler ends a comment at one, the runner's reader would not), a `route` or `routes` anywhere, `preview_urls` not off on either Worker, and a `__proto__` key; `withdraw-site` takes `--deployment staging|production` with no default, asks at the terminal for production, and proves a staging configuration is staging's (`checkTestTarget`) before it reads anything.

**What it does not touch.** Any deploy. `apps/desk-hub/deploy/config.json` and `staging.json`. DNS, the Access account, production: the owner's.

**What it proves.** Acceptance 13. Beyond it: `fleetTargets` for each of the two deployments, and its refusal of an input naming no host or two; the site's wrangler call carries the custom domain, the two origins, Access's three values and its environment, and no `workers.dev` name; the hub's own runner suite passes unedited, its calls still carrying `--name` and no `--env`; a hub deploy whose read-back misses a guarded host fails; the Access plan with one guarded host lists the hub's host first, and its bypass holds the site's two paths and not `/machine/enroll` on the site. Then the first landing: the gates of "Concrete Steps" on the head, and the branch review.

### M7 — Tasks and Questions mounted

**Its interface is H7's execution document** (`docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md`): Z7, under its "Interfaces and Dependencies", and its table "What Z7 asks of Fleet Web's store layer", whose last column is the list of what this milestone adds. H3 (MAWS #1079) and H4 (its two parts, the last at master `d7e7903cb`) have landed; H7 lands in parts, its types first. So M7 lands in two parts, each when what it consumes is on master, and the store layer is ready when the components are.

**Decisions that hold for both parts.**

- **The hosts are adapters and hold no rule.** Each member does what Z7's two tables ("What a store's board host holds to", and the sheet's) say, and nothing else. What a card may offer, what a waiting press looks like, a machine's label and its copy's age are Z7's and the components'. Where Z7 asks something `StoreClient`, `StoreCopy` or `pressAct` does not give, the store layer gains it here; where it asks something the store's routes do not carry, the work stops and goes back to this document's author.
- **A file** is drawn from `GET …/bytes/<sha256>` on the site's own origin, as an image or a video and never as a document or a script; an upload goes to `PUT …/uploads/<sha256>` before the press that names it.
- **The page's `SealedFrameHost`** is M2's page half given B7's interface: `frame` mints a ticket and answers `<SiteInfo.frames>/#<ticket>`, its `release` forgets the ticket, and `open` takes a web link the component has already checked.
- **What it does not touch.** `src/renderer/src/task-board/`, `src/renderer/src/sheet/`, `src/shared/`: a fault found in a component, or a rule Z7 lacks, goes to its holder.

#### M7a — The two store hosts, and the store layer under them

Built on H7's M1 (Z7's types, MAWS #1091) and #1090, both on master since 2026-12-05. Nothing of H7's code is needed beyond its types, but for the two gaps below.

**What exists at its end.** A `StoreBoardHost` and a `StoreSheetHost` for one machine, and each machine's part as Z7 shapes it, built from the store layer, with nothing yet mounted.

**What it touches.** New: `apps/fleet-web/src/places/hosts/board.ts` (`StoreBoardHost`), `src/places/hosts/sheet.ts` (`StoreSheetHost`), `src/places/parts.ts` (each machine's `StoreMachine` and `PartCopy` from `StoreCopy.machines()`: its `ref` and `name`, `heard`, `silent` as `gone`, and for the kind its `listed`, `status` and `private`), `src/frames/host.ts`, and a unit suite beside each. Edited: `src/store/press.ts` and `src/store/copy.ts`, for what the table's last column names:

- **A press's lines are kept by its key** in the session's copy, with every press this page sent whose arrival is not known, so the part's `presses` holds every press of the member's the copy shows for the kind and every one this host sent from the moment its `press` settled. They go with the rest of the copy at its `stop`, not at the page's end (the dispatching session's ruling, 2026-12-05): a lost session, a removed device or another identity keeps nothing of the store, and a press's note is press content.
- **`Pressed` from `pressAct`'s three ends:** `{ key }` is `recorded`; `PressUnknown` is `unknown`, kept by its key so that `again` is its `retry()`, the same signed bytes under the same key; `StoreRefused` is `no`, with the refusal's words. `cancel` is `cancelPress`. *`no` only where nothing can have arrived:* once a send of the press went unanswered, whatever fails after it (a refusal of a later send, a `401` at the lookup by key) is `unknown`, never `no`, since a press told as not sent is one the owner presses again as another press (the dispatching session's ruling, 2026-12-05).
- **A file's record** is found in `records()` by its envelope's `bytes`, for `file`'s `GET`; `gone` where no record of the part names the id. `stage` and the sheet's `saveImage` go through `upload` first, and the press names the hashes among its `bytes`.
- **A press made in another page's life** is drawn once MAWS #1087 is on master (a presser's read of their own press carries its lines, when asked for, while it is waiting or handed): the copy then reads each open press by its key for its lines, through org-protocol's `storePressLinesPath` (`GET …/presses/<key>?lines=1`, MAWS #1090): the lines are asked for, and a plain read, a press's answer and a cancel's answer keep their shape, so a page of an older build is not handed a view it refuses. Until then its `lines` is null, as Z7's S7 allows.

- **As built in M7a.** The store layer: `StoreClient` gains `pressLines` (the read by key that asks for lines, `storePressLinesPath`) and `fileBytes` (a record's bytes read whole, for the page to decode, never to draw as a document); `LiveCopy` gains `presses(machine, kind)` (`CopiedPress`: the index's presses of the kind, the views noted, and the presses this page sent, the lines by key, one of unknown arrival with no time and `unknown` until the copy shows it arrived) and `noteSent`, and reads each open press whose lines it lacks once with its lines; `pressing` gains `press` (`Pressed`, never rejects) and `again` (the kept retry, one at a time). The hosts: `src/places/hosts/board.ts` (`storeBoardHost`, `boardPresses`), `src/places/hosts/sheet.ts` (`storeSheetHost`, `sheetPresses`, and the pure `questionPress` and `referenceAt`), `src/places/parts.ts` (`partsOf`, `partCopyOf`, `unitPresses`, which keeps a unit's list the same while the copy's is), `src/frames/host.ts` (`sealedFrameHost`, and `pageFrames`, which listens for a frame's "ready" on the window until stopped). A file's URL is the store's bytes route under the session's cookie, for an `<img>` or a `<video>` (the site's policy takes `'self'` there); `stage` checks the file's kind before a byte is sent, uploads one at a time (`inTurn`), and is admitted while the part is on and not read-only, which a stopped copy never is. The board host's `current` reads a record through the model's own `BoardTaskSchema`, not a stub; *at M7b it must agree with `boardOfCopy`'s reading of the same record (a stub, a body under `status.set`) and gives way to it where they differ.* B8's `takesDefer` and `takesDismiss` are not on master's `TaskBoardHost` yet and are not given; the Mac filter is M7b's mount (`Route` carries it already). *Two gaps for H7's M4:* the sheet host's `press` calls `pressLinesOf` and its `body` (for a reference) `bodyOfBytes`, each a marked stand-in that throws, with an `it.todo` in `src/places/hosts/sheet.test.ts`; everything around them is built and tested. M7b replaces the two stand-ins with the imports.
- **A limit, accepted (event-manager's ruling for Z7, 2026-12-05).** A press read back from the hub is a `PressLine` with no word of the device that pressed it, so the sheet host stamps every line it reads back with its own `by` (`pressBy('web-cards')`, `desk`): a Send made in the MAWS app and read on the page draws as `desk`'s until it is answered. It feeds the drawing alone; no component decides anything by a line's `by`, and Take back is a new line stamped by the current host. If a decision ever rests on it, the hub's read gains the device class then. A row in `docs/tech-debt-tracker.md` at M7's end.

**What it proves.** Each row of Z7's two tables on its host, against a scripted hub as M4's suites do: a press's shape for each kind (`task`'s record, `bound` null and one line; `question`'s storage session, `bound` from `shown`, `pressLinesOf`'s lines, and `no` where they are null); `again` sends the bytes it sent before under the same key; a press of unknown arrival is never drawn as not sent; a refusal is `no` in the hub's words; `cancel` of a waiting press; a file that no record of the part names is `gone`; an upload is taken before the press that names it; the frame host mints a ticket and forgets it at `release`.

#### M7b — Mounted

**Blocked** until H7's M3 and M4 are on master (`boardOfCopy`, `sheetOfRecord`, `sheetsAt`, and the components that take a store's host), with MAWS #1087.

**What exists at its end.** Tasks is the Task Board's own components given `BoardPartsProps` (M7a's parts, each part's records through `boardOfCopy` with the kind's status, so a task's body, the reader's task as printed, is read under its `status.set`), and Questions the sheet's overview given `parts` and `SessionSheet` a store's host (`sheetOfRecord` over the records). A block of HTML in a task runs on the frame host. Acceptance 12 holds, and 8 again with a card's own frame.

**What it touches.** New: `src/places/tasks/`, `src/places/questions/`, `e2e/places.spec.ts`. Edited: `src/shell/places.ts` (the two entries' views, and the shell's Mac behind), `src/styles/app.css` (the `@source` lines and stylesheets the components ask of a consumer, as `apps/sheet-page/src/styles/app.css` names them).

**Decisions.**

- **Mounted as `apps/sheet-page` mounts them:** the components and `src/shared/` through the `@shared` alias and relative imports of `src/renderer/src/task-board` and `src/renderer/src/sheet`, nothing else of the renderer.
- **`/machines/<ref>/s/<id>` (V2; the composite's writer's ruling, 2026-12-06):** of `sheetsAt`'s roles it opens the record stored under the id, else the one the id keeps now, else one it formerly kept; the sheet's "Other sheets of this conversation" leads to the rest. Every address Fleet Web writes names a storage session, as a push and an overview's row do: a link from a session resolves through `sheetsAt(…).keeps` first.
- **A Mac behind:** the shell's `asleep` and `ASLEEP_MS` give way to H7's `copyBehind` and `COPY_BEHIND_MS`, so one rule draws a Mac behind on the shell and in the components. Until the index says whether a machine's link is up (MAWS #1088), the shell's words claim only the copy's time, never that the Mac is asleep.
- **A session's title,** handed to `summaryOf`, is the title of Fleet View's `session` record for that session where the copy holds one; otherwise null, and the overview draws "Session ‹id›".
- **A question's notification** already opens its question: H4's M1 (MAWS #1066) fills `?q=<notice>` in `src/sw/notice.ts`. M7b proves the tap lands there.
- **Tasks on the owner's real Macs** show only once each task carries its durable mark of privacy (the Task Board's #723) and H3's switch is turned on there (the composite's writer's ruling, 2026-12-06: the gate is the producer's). Fleet Web carries no flag of its own, and staging shows tasks without the mark.

**What it proves.** Acceptance 12, and 8 with a card's own frame.

### M8 — The acceptance, and the second landing

**What exists at its end.** Every acceptance item but 14 is green on one head, and the owner's sitting is ready to run.

**The second landing's branch review** runs at high with push retirement as its named lens, beside the plan's two walks: the grant read at draw time, the two locks (draw with revocation; registration), the epoch, the pending registration's account, and the close of what is shown. That path yielded findings in every review round of the first landing (three, then seven, then four), and its last fix was reviewed by no round. *If that review still finds orderings there,* they go to the dispatching session before any fix: the alternative to more rounds is content-free notifications (a count and the plain prompt, content only inside the app), which is the owner's product question, not a fix.

**What it does.** Runs "Concrete Steps" on the built head and reads each clause in the log by its suite. Deploys staging's two Workers with `staging-deploy.sh` where the owner's acts 1 to 3 are done, and walks the deployed site's answers with `curl` as the README says (Access's redirect, the frame host's `404`s). Writes the sitting's steps into `apps/fleet-web/deploy/README.md`: the composite's nine lines in the order a phone meets them. The sitting itself, and production, are the owner's.

## Concrete Steps

All from the worktree, `.claude/worktrees/fleet-web-fv1`, on branch `fleet-web-fv1`.

    scripts/ci-gate.sh . --gates unit --affected                      # while iterating; never landing evidence
    scripts/ci-gate.sh . --gates static,unit                          # each milestone's end
    scripts/ci-gate.sh . --gates static,unit,probes,e2e:fleet-web     # each landing's head

Expected near the end: `ci-gate: run <id> success`. The `fleet-web` project's part of the `unit` log lists `test/site.test.ts`, `frames`, `session`, `push`, `hosts` (from M7a) and `test/deploy/`; the `e2e:fleet-web` log lists `rig`, `pairing`, `sign-in`, `shell`, `frames`, `push` and, from M7, `places`.

While iterating on the Mac, one file at a time, where the worktree has its packages:

    nice -n 19 pnpm vitest run apps/fleet-web/src/sw/notice.test.ts
    nice -n 19 pnpm eslint apps/fleet-web/worker/site.ts
    DESK_E2E_CHANNEL=chromium nice -n 19 pnpm --filter fleet-web exec playwright test e2e/pairing.spec.ts

The lockfile's one new importer, and the check that nothing else moved:

    nice -n 19 pnpm install --lockfile-only
    git diff --stat -- pnpm-lock.yaml pnpm-workspace.yaml     # the lockfile alone, additions only, under `importers: apps/fleet-web`

Nothing of desk-web changed, and no verifier's rule moved, on each landing's head:

    git diff origin/master -- apps/desk-web                          # prints nothing
    git diff origin/master -- apps/org-protocol/src/org-state.ts     # prints nothing

On a deployed staging site, with no credentials (`$SITE` and `$FRAMES` as the deploy printed them, never written down here):

    curl -sI $FRAMES/            # 200; Content-Security-Policy begins `sandbox allow-scripts`; no X-Frame-Options
    curl -sI $FRAMES/api/me      # 404
    curl -sI $SITE/              # Access's sign-in redirect: the site is guarded
    curl -s  $SITE/manifest.webmanifest | head -c 20     # the manifest, with no sign-in

## Interfaces and Dependencies

### The site's Worker (`apps/fleet-web/worker/`)

```ts
// site.ts
type SiteEnv = { ASSETS: Fetcher; HUB: Fetcher; HUB_ORIGIN: string; FRAME_ORIGIN: string;
  ACCESS_ISSUER: string; ACCESS_AUD: string; ACCESS_CERTS_URL: string };            // the hub's own three, for verifyAccessAssertion
export const SITE_INFO_PATH = '/site.json';
export type SiteInfo = { v: 1; hub: string; frames: string };          // two origins, as deployed
export function forwards(method: string, pathname: string): boolean;
export const OPEN_PATHS: readonly string[];                             // answered without a verified assertion: /manifest.webmanifest, /icons/*

// frames.ts
type FramesEnv = { SITE_ORIGIN: string };
export function frameDocument(siteOrigin: string): string;              // the one document of a deployment, its script inline

// policy.ts
// the frame's policy is B7's SEALED_FRAME_POLICY (src/shared/sealed-frame/policy.ts), imported by path since master holds it (the first landing's merge)
export function siteHeaders(host: string, frameOrigin: string): Record<string, string>;
export function frameHeaders(siteOrigin: string): Record<string, string>;
```

What `forwards` hands to `HUB`, and nothing else:

| method | path | for |
|---|---|---|
| any | `/api/store/…` | Z4 |
| `GET` | `/api/me` | the org and the member Access admitted |
| `GET` | `/api/org/state` | a pending pairing's listing; `excludeCredentials` |
| `POST` | `/api/devices/pending` | the pending device (D10) |
| `GET` | `/api/push/key` | the hub's push key |

`siteHeaders`, on every answer the site's Worker makes itself, `<o>` being `https://<host>`:

    Content-Security-Policy: default-src 'none'; script-src <o>/assets/; worker-src <o>/sw.js;
        style-src <o>/assets/ 'unsafe-inline'; font-src <o>/assets/ data:; img-src 'self' data: blob:; media-src 'self' blob:;
        connect-src 'self' wss://<host>; frame-src <frame origin>; manifest-src <o>/manifest.webmanifest;
        base-uri 'none'; form-action 'none'; frame-ancestors 'none'
    X-Frame-Options: DENY · X-Content-Type-Options: nosniff · Referrer-Policy: no-referrer · Cross-Origin-Opener-Policy: same-origin

`'self'` stays only where a stored file is meant to be read: a picture, a video, a fetch.

`frameHeaders`: `Content-Type: text/html; charset=utf-8`; `Content-Security-Policy:` the frame's policy followed by `; frame-ancestors <site origin>`; `X-Content-Type-Options: nosniff`; `Referrer-Policy: no-referrer`; `Cache-Control: no-store`. No `X-Frame-Options`, and nothing of the site's policy. The frame's policy is B7's `SEALED_FRAME_POLICY`, imported since master holds it (the interim copy is gone):

    sandbox allow-scripts; default-src https: wss: data: blob: 'unsafe-inline' 'unsafe-eval'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'

A frame's two messages:

```ts
type FrameReady    = { fleetFrame: 1; ready: string };                     // frame → parent, addressed to the site's origin: the ticket from its own fragment
type FrameDocument = { fleetFrame: 1; ticket: string; document: string };  // page → the iframe it made for that ticket, once, with '*'
```

### The page (`apps/fleet-web/src/`)

```ts
// session/device.ts
export type PairedDevice = { deviceId: string; member: MemberId; channelKey: CryptoKey; channelPub: B64; passkey: Passkey;
  state: { kind: 'pending'; expires: string } | { kind: 'listed' } | { kind: 'expired' } | { kind: 'removed' } };
// session/passkey.ts — the only two functions that touch navigator.credentials
export function createPasskey(me: Me, rpId: string, exclude: Passkey[]): Promise<Passkey>;
export function certifyWith(rpId: string, paired: Passkey | null): (certificate: PressCertificate) => Promise<CertifiedKey>;
// session/sign-in.ts
export type FleetSession = { member: MemberId; device: string; until: string; key: SigningKey; certified: CertifiedKey };
export type SessionAtStart = { kind: 'signed-in'; session: FleetSession } | { kind: 'signed-out' }
  | { kind: 'not-ended'; why: unknown }          // a session to end that the hub could not be reached to end
  | { kind: 'another-identity' };                // `not-yours`: alive at the hub under another Access sign-in
export function sessionAtStart(deps): Promise<SessionAtStart>;  // deps: the client, the stored record, the passkey (M4)                 // reconciles the hub's session with the stored one, ending what does not match

// store/client.ts — every call of Z4; a `401 no-session` from any of them empties the copy at once and is read by its `detail`
export interface StoreClient { /* one method a route of Z4, by its path builder in store-member.ts */ }
// store/copy.ts
export type MachineCopy = { ref: string; name: string; store: boolean; heard: string | null; silent: boolean;
  kinds: StoreIndexKind[]; presses: StorePressSummary[] };
export interface StoreCopy {
  machines(): MachineCopy[];
  records(machine: string, kind: string): StoreRead[];                     // whole kinds; a stream kind's by stream is FV4's to add
  fate(machine: string, key: string): PressFate | null;
  bytesUrl(machine: string, kind: string, record: string, sha256: Hex64): string;
  subscribe(changed: () => void): () => void;
}
// store/press.ts — the three below are returned by pressing({ client, session, copy }), bound to one session (M4)
export function pressAct(act: { machine: string; kind: string; record: string | null; bound: Record<string, unknown> | null;
  lines: PressLine[]; bytes: Hex64[] }): Promise<{ key: string }>;
export function cancelPress(machine: string, key: string): Promise<PressFate>;
export function upload(machine: string, bytes: Uint8Array): Promise<Hex64>;

// shell/places.ts
export type Place = { id: string; title: string; address: string; pushKinds: readonly string[]; claims(route: Route): boolean; View: ComponentType<{ route: Route }> };
export const PLACES: Place[];
export const SHELL_WIDE_PX = 900;                                          // the shell's own, measured on the window
// addresses.ts — imports nothing
export type Route =
  | { at: 'tasks'; machine: string | null } | { at: 'task'; machine: string; task: string }
  | { at: 'questions'; machine: string | null } | { at: 'sheet'; machine: string; id: string; question: string | null }
  | { at: 'elsewhere'; path: string };
export function parseRoute(pathname: string, search: string): Route;
export function addressOf(route: Route): string;

// sw/notice.ts
export const KINDS_DRAWN: readonly string[];                               // task, question, message
export function parseStorePush(value: unknown): StorePush | null;
export function describeStorePush(push: StorePush | null): { title: string; options: NotificationOptions & { data: { url: string } } };
```

### What other packages gain

```ts
// apps/org-protocol/src/passkeys.ts — a writer's helpers; called by src/main/org/checks.ts and apps/desk-hub/deploy/admin.ts, and by no verifier
export function passkeyHolders(state: OrgState, passkey: Passkey): string[];                  // the ids of the devices that list its credentialId or its publicKey
export function addedPasskeyClashes(before: OrgState, after: OrgState): Array<{ device: string; holders: string[] }>;   // only for devices `after` adds

// apps/desk-hub/test/support/local.ts
startLocalHub(options: { script?: string; store?: { sites: string[] };
  siblings?: (at: { hub: string; origin: string; access: { issuer: string; audience: string; certsUrl: string }; outbound: V4WorkerOptions['outboundService'] }) => V4WorkerOptions[] });
                                                                                // hub: the hub worker's name; origin: the proxy's, allocated before Miniflare starts
// apps/desk-hub/test/support/store-member.ts: unchanged; its browser road crosses the site by host routing (M2), the feed with `road: 'site'`

// apps/desk-hub/deploy/access.ts
type AccessConfig = { …; guarded?: string[] };                                  // site hosts Access guards: the input's, joined with those already listed
// apps/desk-hub/deploy: `deployment withdraw-site <host>`
// apps/desk-hub/deploy/deploy.ts — the runner's core; `workerWrangler(config)` is its hub form, unchanged
export function targetedWrangler(target: { worker: string; account: string; dir: string; config: string; env?: string;
  expect?: (configuration: unknown) => string | null }, run?: WranglerRun, print?: (line: string) => void): (args: string[], input?: string) => Promise<string>;
// with `env`: `--env` and no `--name`, the environment's own `name` required and equal to `worker`; without: `--name`, as the hub's form.
// `dir` is the working directory, where wrangler is resolved from, and where a deploy redirect is looked for; `WranglerRun` takes it.

// apps/fleet-web/deploy/targets.ts
export type FleetTargets = { account: string; env: 'staging' | 'production';
  hub:    { worker: string; origin: string };
  site:   { worker: string; host: string };          // host: the deploy input's one host
  frames: { worker: string; host: string } };        // host: derived from the hub's
export function fleetTargets(deployment: 'staging' | 'production', sites: string[]): FleetTargets; // reads the hub's committed configuration; throws for no host or more than one
// apps/fleet-web/deploy/guard.ts
export function guardFleetDeploy(targets: FleetTargets, access: CfApi): Promise<void>;   // reads only; throws before anything is written
```

Consumed as written, and named here only so a reader finds them: `apps/org-protocol/src/store-session.ts` (`StoreChallenge`, `StoreSessionClaim`, `signStoreSession`, `StoreSession`, `STORE_SESSION_COOKIE`), `store-member.ts` (the path builders, `StoreIndex`, `StoreRead`, `StorePressCall`, `StorePressView`, `StorePushCall`, `StoreFeedFrame`, `StorePush`, `STORE_MEMBER_REFUSALS`, `StoreMemberRefused` with its `detail`), `store-press.ts` (`Press`, `PressCertificate`, `CertifiedKey`, `certificateDigest`, `signPress`), `store-answer.ts` (`PressFate`), `pairing.ts`, `keys.ts` (`generateSigningKey`), and `apps/desk-hub/src/protocol/identity.ts`'s `PENDING_DEVICES_PATH`, `ORG_STATE_PATH` and `PUSH_KEY_PATH`.

### The gate's lines

They ride in this child's first pull request, built in M2, and CI-opt reads them before the landing session merges; the pull request's number goes to CI-opt. They are not landed ahead: a group in the lists with no script is not inert, since `--gates all` would call `pnpm e2e:fleet-web` before it exists. They follow sheet-page's wiring line for line.

1. `.github/workflows/gate.yml`: `fleet-web` added to `POOL_E2E`, `LINUX_E2E` and `CLASS1_E2E`, as `sheet-page` is in all three, and to no `MAC_*` or `HOSTED_MAC_E2E` list; in the e2e job's steps, for `matrix.group == 'fleet-web'` on Linux, `pnpm --filter fleet-web exec playwright install chromium`; `apps/fleet-web/test-results/` among the uploaded paths.
2. `.github/ci-kit.yml`: `openssl` added to the `apt` list (the rig makes its certificate at run time), and `libnss3-tools` the same way only if M1's first fallback is taken.
3. The pins that name the pool's groups, moved with the lists: `.github/scripts/gate-plan.test.mjs` (the hosted lane's kept groups and its summary line), `scripts/ci-gate-alerts.test.mjs`, `scripts/ci-gate-pool-demand.test.mjs`.
4. The comments that list the pool's groups: the one on pool sizing in `.github/scripts/gate-plan.mjs` (`workers: 1` keeps one worker a group) and the one in `scripts/ci-gate.sh`.
5. `.github/scripts/gate-affected.mjs`: a `SOURCE_READERS` entry, the trees `apps/fleet-web/worker/`, `apps/desk-hub/src/` and `apps/org-protocol/src/`, read by `apps/fleet-web/test/support/site.ts`, which bundles both Workers without importing them.

The app's side of it: the root script `e2e:fleet-web`, and a Playwright configuration with a literal `testDir: 'e2e'`, `workers: 1` and Chromium alone.

### ux-wave's answers

Given on 2026-12-04; they bind M5's shell and M3's gate screens.

1. **Places.** Narrow: a bar at the foot on the place lists, hidden inside a record (a task's card, a session's sheet), where the top bar's way back serves; padded by `env(safe-area-inset-bottom)`. Wide: one sidebar at the left (`--sidebar-w`, rows of text like the app's sidebar), not a rail. FV1 lists Tasks and Questions in it; FV4 adds Messages and the channels to the same list (R30).
2. **The top.** The local page's `Frame` bar and `Band`. The bar holds the page's name, where the person is, the way back inside a record, and the quiet menu at the right; where the local page says "This Mac" it says the place's name. The Band says only that the page is not connected. Padded by `env(safe-area-inset-top)` in the installed app.
3. **The gate screens.** In M3.
4. **Notifications.** Not in the Band. A row shown once at the top of the first place's list ("Turn on notifications" / "Not now"), and a lasting entry in the bar's menu that shows the state and can turn it on. Installing needs no ask after the sign-in: it was asked before pairing.
5. **A sleeping Mac's copy.** In `text-fg-muted`, relative ("copy from 2 h ago"), exact on a press, with no warning colour. A Mac that is awake shows no time.
6. **No count** in FV1. At FV4, only what waits on the owner is counted, and the owner is asked then.
7. **Light only** in FV1; the manifest's `theme_color` and `background_color` from the light ground token. Dark later is one attribute and the owner's taste (asked; Progress).
8. **The name "Fleet"** stands. desk-web's icons are not copied as they are; the mark is a distinct variant, which the owner picks (asked; Progress).
9. **At 390 pixels, under `(pointer: coarse)`:** every input and textarea is 16 pixels at the narrow width (iOS zooms the page below that, and `--text-ui` is 13), by a rule of the shell's and not by changing the token; every tap target (the foot bar, rows, menu items, quiet links) has a 44-pixel hit area, where `--row-h` is 30. sheet-page has no coarse-pointer or safe-area rule; these are new.
10. **One breakpoint** for the shell, measured on the window, under the shell's own constant (`SHELL_WIDE_PX`, 900), not the board's `BOARD_WIDE_PX`, which is the board's own width.

### What the owner does

Nothing in this child does any of it. The dispatching session puts each on the owner's board, in this order. Acts 1 to 4 follow the first landing; 5 to 8 the second. H1's own list (R2, the buckets, `"store": "on"`) comes before act 2 for each deployment. The icon's variant and light only were confirmed on 2026-12-04 (Progress). H1's own deploy is the owner's task t38 (the store's deploy, staging first, with `STORE_SITES` set to `none` until Fleet Web has a host); act 2 is a follow-on to it (set the site's host and deploy again), not a deploy of its own.

1. **Choose two names under their domain,** one for staging's site and one for production's, and confirm the domain's zone is on the Cloudflare account the hub uses. Takes: nothing but the choice.
2. **Staging, the hub's side,** a follow-on to t38. First give staging a secrets directory of its own: the two hub scripts read `DESK_STAGING_SECRETS` and `DESK_PRODUCTION_SECRETS`, which default to one shared directory, so a host written there would be listed for production too. Make a staging-only directory with staging's two tokens and a `STORE_SITES` file, and export `DESK_STAGING_SECRETS` to it where zsh reads it for every run (`.zshenv`; the scripts are zsh, so an agent's run follows it). No code changes; Fleet Web's `staging-deploy.sh` reads the same variable. Production keeps the shared directory and its `STORE_SITES` (`none`). Then put staging's site name in that `STORE_SITES` and deploy the staging hub as usual. That one deploy lists the site in the hub's Access application, bypasses its manifest and icons, and tells the hub its site. Takes: the hub's two tokens, as every hub deploy. It comes before act 3 by construction: Fleet Web's deploy writes nothing until it reads that destination.
3. **Staging, Fleet Web's side.** Run `apps/fleet-web/deploy/staging-deploy.sh` once. This first run makes the two hosts: the custom domain's DNS record and certificate, and the frame host's name. Takes: the logged-in wrangler, with leave to edit the zone's DNS and Workers routes, and the setup token to read Access. After it an agent may deploy staging again.
4. **A first sitting on staging,** on the phone: open the site, sign in to Access, add it to the home screen, open it from there, pair at a Mac (`deployment admin pair --class web-cards --config deploy/staging.json`, or the MAWS app's Settings › Org on a staging profile), compare the fingerprints, sign in with Face ID, turn notifications on. Takes: a Mac with an admin device of the staging org.
5. **The full sitting on staging,** once M7 has landed and a Mac that syncs to staging runs H2, H3, H4 and their sminos gates: the composite's nine lines, from `apps/fleet-web/deploy/README.md`.
6. **Production, the hub's side:** as act 2, with production's name and secrets.
7. **Production, Fleet Web's side:** as act 3; the deploy asks at the terminal.
8. **The phone pairs again on production** (a passkey belongs to one host) and the nine lines are walked there. This is what the store's H9 waits for.

*Should a site ever be taken down:* withdraw the Worker's custom domain first, then run the hub tool's `withdraw-site` for its name. In the other order the name would answer with no Access in front, and the tool refuses it.

### What another child's writer is told

- **H1.** A stored file of any type but the seven shown inline is best served as `application/octet-stream` (asked of H1's writer on 2026-12-04). FV1 does not rest on it: the page's policy lets no path under `/api/store/` run.
- **H4.** Settled: a question's record is its storage session and its notice the question's id, and H4's M1 filled `?q=` in the service worker.
- **H7.** Settled in H7's execution document: Z7, and its table of what Fleet Web's store layer adds, which M7a and M7b build. Answered there (2026-12-06): a presser reads their own open press's lines (MAWS #1087); one rule for a Mac behind, `copyBehind`, until the index says whether a link is up (MAWS #1088); and V2's rule for an id of several roles (M7b).

## For the composite's writer

Sentences of the composite this child's work makes false or incomplete, each with the replacement proposed. A binding one stands until the writer rules.

The twelve proposals this document carried at dispatch (D9's forwarding list, script policy, dependency review, Access guard, both hosts and frame hand-off; D10's step 2; D11's install order and subscription kinds; V1's key and other identity; V3's question tag; FV1's edges) are folded in the parent at `0d1b8e18c` (PR #766) and dropped here.

1. **D9, "The page hands the block to the frame in the browser; nothing of a record is sent to that host"** (clarifying). *Proposed:* add "That is a promise about Fleet Web's own loading and hand-off: the frame's address carries only a fragment, and the block crosses in the browser. A block's own script runs in an opaque-origin sandbox holding only its own text, and B7's policy lets it reach any `https:` host, the frame host among them; that reach is no wider than what it already has." (Acceptance 8 is worded so since M2's review.)
2. **D11 and V3, "A subscription for the store's notices is registered only under a Fleet session"** (incomplete; the owner's taste via the dispatching session and ux-wave, 2026-12-05). *Proposed:* add "Signing out of Fleet takes the browser's notifications off as well, and so does a change of account in the browser: a notice reaching a browser no one is signed in to tells whoever holds the phone something. The service worker draws a notice's content only on a grant written after the hub accepted that browser's registration for the account signed in, and anything else is drawn as a plain prompt to open Fleet."

## Outcomes & Retrospective

Pending: written at the finish.
