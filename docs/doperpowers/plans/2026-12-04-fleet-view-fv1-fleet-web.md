# Fleet View, FV1 — Fleet Web, the site: execution (2026-12-04)

> **Composite:** `docs/doperpowers/specs/2026-11-28-fleet-view-design.md` in the doperpowers repository, child **FV1** (Fleet Web: the site, signing in, push, and tasks and questions on a phone). **Parent pin:** doperpowers `origin/main` at `00b07ca83`; the owner's approved baseline is `237713c19` (R29), and R30 followed it. **Ticket:** MAWS #1016. The child's section in the composite ("### FV1") is its spec; its design is the composite's D9, D10 and D11, with the contracts V1, V2, V3 and V6, and the Decision Log entries of 2026-12-03 on them. This document restates none of it.
>
> **Built on the hosted store** (`docs/doperpowers/specs/2026-12-03-hosted-store-design.md`, sections 4, 5, 8 and 12). H0 has landed (`apps/org-protocol/src/store*.ts`). H1 is read as its plan stands on the branch `hosted-store-h1` at `4051fc90a` (`docs/doperpowers/plans/2026-12-03-hosted-store-h1-hub.md` there; its M1 and M2 reviewed, M3 to M5 not built): Z4 in its "Interfaces and Dependencies" is what the page is built against, shape for shape.
>
> **Written against:** MAWS master at `693a5cefb`. Every fact below about what exists was read there, or on H1's branch where it says so, and names its file and symbol.

## Purpose

After this child the owner opens one address on their phone and serves every Mac's sessions from it, a sleeping Mac's among them. They pair the phone's browser once, at a Mac, by comparing two short fingerprints. From then on Face ID about once a month signs them in, and nothing more is asked for any act. Tasks shows every machine's tasks and Questions every session's open questions, each drawn by the Task Board's and the question sheet's own components from the hub's copy. A done with a note, or an answer, pressed while the Mac is asleep reads "Sent · waiting for ‹Mac›" and is applied when it wakes. A new blocking task or a new question raises one notification on the phone, which opens that task or that sheet.

It is the first part of Fleet Web. The fleet and the message inbox are FV4's and the live-prompt strip FV5's; the shell built here takes them as further places with no change to itself.

**How to see it working.** `scripts/ci-gate.sh <sha> --gates static,unit,probes,e2e:fleet-web` is green on the branch's head. In its `unit` log the `fleet-web` project drives the site's Worker in front of the hub's Worker on workerd: a request from another site is refused by the hub's own guard, a sign-in through the site's Worker starts a session, and a notice raises one push to a subscription registered under it. In its `e2e:fleet-web` log a real Chromium at the site's own `https` origin pairs with a virtual authenticator, signs in, and hands a block of HTML to a frame on another site. Then, on staging, the owner's phone does the same with Face ID ("What the owner does").

**What it must not be.** Not a second drawing of tasks or questions: Fleet Web mounts the two units' components and draws neither (R14). Not a judge of an act: the page signs a press and shows its fate; the machine's door decides. Not a place where anything an agent wrote runs: every script the origin serves is the page's own (V6). Not a change to desk-web, which is frozen: what FV1 needs of it is copied out.

## Progress

- [x] (2026-12-04) This document written against the parent at `00b07ca83`, MAWS master at `693a5cefb` and H1's branch at `4051fc90a`, and self-reviewed.
- [ ] The document's buildability review (`doperpowers:adversarial-reviewer`), and its reading by the hub's holder (the site's Worker, the Access plan, the test support's seam) and by H1's writer (the page's use of Z4).
- [ ] The items sent early: CI-opt's ("What FV1 asks of CI-opt"), ux-wave's ("What FV1 asks of ux-wave").
- [ ] M1 — Spike: a real browser at the site's own `https` origin, against the local hub.
- [ ] M2 — The app, its two Workers, and the gates' wiring.
- [ ] M3 — Pairing, and the Mac that refuses a passkey already listed.
- [ ] M4 — Signing in, and the store as the page reads it.
- [ ] M5 — The shell, its places, push and install.
- [ ] M6 — The deploy's part, and the first landing.
- [ ] The first landing's branch review (doperpowers:review-code, high), its gates, its pull request. The merge is the landing session's.
- [ ] The owner's staging acts 1 to 4 ("What the owner does").
- [ ] M7 — Tasks and Questions mounted. Blocked: H7 on master, with H3 for tasks and H4 for questions.
- [ ] M8 — The acceptance, and the second landing.
- [ ] The second landing's branch review (high), its gates, its pull request.
- [ ] The owner's sitting on staging, then production (acts 5 to 8).

## Acceptance

The composite's FV1 acceptance, cut into clauses with what its inherited design adds. Each is seen where its last words say: a `fleet-web` suite on workerd (*site*, *frames*, *session*, *push*: files of `apps/fleet-web/test/`), a unit suite beside its source, a browser spec of `apps/fleet-web/e2e/`, a suite of another package named by its path, or the owner's phone. "The site" is Fleet Web's Worker at `https://site.test`; "the hub" is the hub's Worker behind it; "the frame host" is `https://frames.test`.

1. **Paired once, at a Mac, with the hub on another host.** A browser at the site's origin takes a pairing code the approving Mac issued for the hub the site is backed by, makes a discoverable passkey whose relying party is the site's exact host and a key it cannot export, and posts both through the site's `/api`; both screens show the same fingerprint; once the Mac signs it in, the page reads listed and offers the sign-in. A code for another hub, another org or another member is refused before anything is made. *(e2e pairing; unit)*
2. **A passkey already listed is refused by the approving Mac.** A pending entry whose passkey's credential id or public key any device of the org already lists is refused by the MAWS app's approval and by `deployment admin pair`, and nothing is signed. Two approvals of one passkey raced from one head: one lands and the other is refused on the head that now lists it. *(`apps/org-protocol/test/`, `src/main/org/`, `apps/desk-hub/test/deploy/admin.test.ts`)*
3. **Signed in by one gesture.** One assertion by the passkey over a certificate, and the certified key's signature over the hub's challenge, start a session through the site's Worker; its cookie is the hub's, `__Host-store-session`, held for the site's host; the page then reads the machines. A browser whose storage was emptied signs in again with its passkey, with no Mac, and is told the same device id. *(session; e2e sign-in)*
4. **Access alone opens nothing.** With Access's assertion and no session, every route under `/api/store/` but the sign-in's two answers `401 no-session` through the site, and the page shows the sign-in. A push subscription kept by the hub's older route, at the site's origin or the hub's, is sent no store notice. *(session; push)*
5. **Another site, and no way in.** Through the site's Worker: a request to a member route with `Sec-Fetch-Site: cross-site` or `same-site` is refused `403 foreign-site` by the hub's guard; one with no browser header and no device proof is refused; the feed's upgrade with another site's `Origin` is refused. A path the site's Worker does not hand on answers `404` from the site's Worker and never reaches the hub. *(site)*
6. **A body arrives as it left.** A press whose JSON is spelled in an order no serializer would give, and an upload, each reach the hub with the bytes the client sent: the press's signature verifies and is recorded, and the upload's hash is its path's. *(site)*
7. **What the origin runs.** Every answer of the site carries the policy of "Interfaces", `frame-ancestors 'none'` in it. In a browser, an inline script in a page of the site does not run; every request the signed-in page makes goes to its own origin, and the one frame it opens to the frame host; a page of another site that frames the site draws nothing. *(site; e2e shell)*
8. **A block of HTML runs on the frame host.** A document the page hands a frame runs there: its script runs, `self.origin` is `null`, it reads no storage and no cookie of the site's, and its fetch of the site's `/api/store/machines` is refused. No request to the frame host carries anything of the document. Opened alone in a tab the frame host's address shows nothing; any other path or method there is `404`. *(frames; e2e frames)*
9. **One notification, which opens its address.** For a task's notice the service worker shows one notification: the notice's line, the Mac's name, the tag `task/<machine>/<task id>`, `renotify`, and V2's address; for a question's, `question/<machine>/<storage session>`; for a message's, `message/<machine>/<session>`; for a private count, `private/<machine>` with a count and no name. A payload with a key the worker does not know is drawn as a plain prompt to open Fleet. A tap brings an open window to the address, or opens one. A subscription is registered only under a session and lists `task` and `question`; a notice a scripted machine sends reaches it as one push through the real hub. *(unit sw; push; e2e push)*
10. **Removed at a Mac.** When a new org state drops the device, the session's next request through the site is `401 no-session`, its feed closes, and the page shows the sign-in; a sign-in with that passkey is refused, and the page says the browser is no longer listed and that it pairs again at a Mac; no push reaches its subscription. *(session; push; e2e sign-in)*
11. **Tasks and Questions, a sleeping Mac's among them (M7).** With two scripted machines, one of which has stopped calling: Tasks shows both machines' open and closed tasks and Questions every session's open questions, the silent machine's part saying the time of its copy. A done with a note and an answer pressed for it read "Sent · waiting for ‹Mac›", offer a cancel while the press waits and none once it is handed, and read as the door answered once the scripted machine answers. On a 390-pixel-wide screen each place shows one pane with a way back. *(e2e places)*
12. **An address opens its record (M7).** `/machines/<ref>/tasks/<task id>` opens that task and `/machines/<ref>/s/<id>` that session's sheet, for a storage session and for its current keeper; a notification's tap lands there. *(e2e places)*
13. **On the owner's phone, on staging and then production:** the composite's nine lines as written. *(the owner's sitting, "What the owner does")*

## Execution

**Verification.** One buildability review of this document by the `doperpowers:adversarial-reviewer` agent before the build. The site's Worker, the Access plan's change and the test support's seam go to the hub's holder for advice, and the page's use of Z4 to H1's writer. Each landing's branch is reviewed through doperpowers:review-code at **high** (the composite's Verification names FV1's rung), and its brief says how: by walking every way a script could come to run on the site's origin and every way a request could reach the hub through the site, not by a list of files.

**Constraints that bind every milestone.**

- **The build starts on a master that holds H1 whole.** Every milestone reads H1's files (`store-session.ts`, `store-member.ts`) or edits the hub's test support, which H1's branch rewrites. A dispatching session that wants to start sooner merges `hosted-store-h1` in and takes the re-merges as its own cost; this document assumes master.
- **Nothing of MAWS is typechecked or run whole on the authoring MacBook.** One vitest file or one eslint file at a time, under `nice`; one browser spec at a time, in Playwright's own Chromium (`apps/desk-web/CLAUDE.md`'s rule, which holds here); no Electron suite. Every gate is a run of `scripts/ci-gate.sh` on GitHub Actions, which tests the committed head.
- **Landing.** A pull request's head holds current master, and `scripts/ci-gate.sh <sha> --gates static,unit,probes,e2e:fleet-web` is green on that exact tree, with any other e2e group the run's `E2E-Coverage` advisory names for the change (M3 touches `src/main/org/`). The landing session merges.
- **MAWS is public.** No host of the owner's, no domain, no account and no local path enters code, fixtures, this document, a commit or a pull request. A fixture's hosts end in `.test`. The site's and the frame host's names live in a deploy configuration git ignores (M6), and reach each Worker as a deploy input.
- **Dependencies: no package enters the lockfile.** `apps/fleet-web/package.json` declares what `apps/sheet-page` declares for the page (the same shared modules are mounted: `react`, `react-dom`, `radix-ui`, `zod`, `@noble/hashes`, and the same dev set), `org-protocol` and `desk-hub` as `workspace:*` (the shapes, and `desk-hub/protocol`'s paths), and for the Workers `apps/desk-hub`'s exact pins of `wrangler`, `miniflare`, `@cloudflare/workers-types` and `esbuild`. Every one is in `pnpm-lock.yaml` today at that version, so the lockfile gains one importer and nothing else; `pnpm install --lockfile-only` writes it, and a diff that adds or moves a package, or adds a `minimumReleaseAgeExclude`, is not committed. No router, no state library, no analytics: the page has a handful of routes and one store.
- **V6 binds every line the page ships [binding, the composite's D9].** Scripts from the site's own origin only; no text an agent wrote is run or drawn as HTML there; nothing frames the site; the site frames only the frame host. `apps/fleet-web/CLAUDE.md` (M2) says so for every later session, with the rule that a change to what the page bundles is reviewed as a security change.
- **The Worker hands a request on untouched** (agreed with the hub's holder). The same `Request`, never a rebuilt one: its URL, its `Cf-Access-Jwt-Assertion`, its cookies, its `Origin` and Fetch Metadata, and its body as a stream, never parsed or serialized again. The hub's answer goes back the same way, a `Set-Cookie` and a WebSocket among it.
- **Any `401 no-session` means signed out** (agreed with H1's writer). The page keeps the paired device and goes to the sign-in, whatever route answered it and whatever its `detail`; a closed feed (`4403`) is the same.
- **Tokens only, light by default** (`CLAUDE.md`). The page imports the renderer's `styles/app.css` as `apps/sheet-page/src/styles/app.css` does, and `test/support/tokens-guard.test.ts` scans it. Where ux-wave has answered a question of "What FV1 asks of ux-wave", the answer is built; where it has not, the shell uses the local page's own shapes (`apps/sheet-page/src/frame/`) and says so in its report.
- **Browsers.** Safari 16.4 and later (the first with web push for a home-screen app, and with Fetch Metadata, which the hub's member routes require) and current Chromium.
- **Lifted, never imported from desk-web.** `apps/desk-web/` is not edited and nothing under `apps/fleet-web/` imports from it; a module FV1 needs is copied and cut to what Fleet Web uses, with a line saying where it came from.
- **Binding inheritance:** D9's "Two ways in" and "What Fleet Web's page may run"; the store's section 4 (a press is the act as the door takes it, with what the owner was shown) and section 5 (what a machine checks). **Contracts:** V1, V2, V3, V6 are built here; Z2 and Z4 are consumed as H0 and H1 wrote them; Z7 as H7 lands it.

### Where the parts live

`apps/fleet-web/` beside `apps/desk-web/`, which `pnpm-workspace.yaml`'s `apps/*` picks up:

| path | what |
|---|---|
| `worker/site.ts`, `worker/frames.ts`, `worker/policy.ts` | the two Workers and their headers |
| `src/session/` | the paired device, pairing, the passkey, signing in |
| `src/store/` | the page's reading of the store: the routes, the copy, the feed, presses |
| `src/shell/`, `src/addresses.ts` | the places, the routes, wide and narrow; V2's addresses |
| `src/push/`, `src/sw/` | the subscription and the install; the service worker |
| `src/places/`, `src/frames/` | Tasks and Questions mounted (M7); the page's half of a frame |
| `deploy/` | the deploy tool, its example configuration, its README |
| `test/`, `e2e/` | the suites on workerd; the browser specs and their rig |

### M1 — Spike: a real browser at the site's own `https` origin, against the local hub

**The question.** H1 found that a real browser cannot sign in against the local runner: `checkCertified` takes an assertion only for the origin `https://<relying party>`, and a `__Host-` cookie needs `https`. Chromium refuses WebAuthn on a page whose certificate has an error, so ignoring certificate errors is not enough. Can Playwright's Chromium, with a virtual authenticator, make and use a passkey at `https://site.test` served from this machine?

**What to build.** One throwaway spec, its Playwright configuration and a rig, labelled as a prototype under `apps/fleet-web/e2e/spike/` and run on the Mac with the repository's own Playwright, one spec, in its own Chromium: a certificate for `site.test`, `frames.test` and `other.test` (a third site, for the specs that frame and call from elsewhere) made at run time with `openssl` (never committed: a private key in a public repository trips the mirror's scan); a Node `https` listener on loopback with it; Chromium started with `--host-resolver-rules` mapping both names to that listener and `--ignore-certificate-errors-spki-list` naming the certificate's key, which is expected to make the verifier accept it with no error state, where `--ignore-certificate-errors` leaves one (that expectation is the thing to find out); the CDP `WebAuthn.addVirtualAuthenticator` as `apps/desk-web/e2e-hub/cards-device.spec.ts` sets it. The page is a static one that calls `navigator.credentials.create` with the relying party `site.test` and a resident key, then `get` with no allowed credential.

**What to observe.** That `create` and `get` resolve; that `clientDataJSON`'s origin is `https://site.test`; that a `Set-Cookie` of a `__Host-` cookie from the listener is kept and sent back; that a service worker registers.

**Promote or discard.** *Promote* when all four hold: M2 hardens the rig, and its first run of `e2e:fleet-web` on the pool is the same observation on Linux; a difference there reopens the fallback. *Fall back* when WebAuthn is refused under the flag: trust the certificate through the runner's NSS store (`certutil`, which needs `libnss3-tools` from CI-opt) and observe again. *Discard* when neither works: the browser specs of M3 and M4 then run with the page's two WebAuthn calls replaced by a software authenticator the rig injects (`apps/org-protocol/test-support/authenticator.ts`), the real calls are proved only on the owner's phone, and acceptance 1 and 3 say so. The verdict is written here, under this heading, with what was observed. The prototype is deleted either way.

**What it does not touch.** Anything outside `apps/fleet-web/e2e/spike/`.

### M2 — The app, its two Workers, and the gates' wiring

**What exists at its end.** `apps/fleet-web` builds, typechecks, lints and runs its suites in the gates as desk-web's do. The site's Worker serves a built page under its policy and hands a fixed list of routes to the hub's Worker through a service binding; the frame host's Worker serves one document. Acceptance 5, 6 and 8 hold, and the header half of 7.

**What it touches.** New: `apps/fleet-web/` (its `package.json`, three tsconfigs as `apps/sheet-page`'s two plus one for the Workers typed as `apps/desk-hub/tsconfig.json` is, `vite.config.ts` with sheet-page's aliases, `vitest.config.ts`, `playwright.config.ts`, `index.html`, a page that renders an empty shell, `public/manifest.webmanifest` and `public/icons/`, `worker/`, `test/` with its support, `e2e/` with the rig M1 promoted and `frames.spec.ts`, `CLAUDE.md`). Edited: the root `package.json` (`typecheck` and `build` gain `pnpm --filter fleet-web …`; `"e2e:fleet-web": "pnpm --filter fleet-web e2e"`, four words exactly, since the gate's group discovery reads that form), the root `vitest.config.ts` (`projects`), `eslint.config.js` (desk-web's six blocks for the app's paths, and the restrictions below), `test/one-locale.test.ts` and `test/support/tokens-guard.test.ts` (as sheet-page's wiring added it), `pnpm-lock.yaml`, `.gitignore`; `apps/desk-hub/test/support/local.ts` and `store-member.ts` (the seam below).

**Interfaces.** Produces the site's forwarding list, `SiteInfo`, both header sets, the frame's document and its two messages, `startLocalHub`'s `siblings`, the scripted member's `through`, and the e2e rig. Consumes M1's verdict and H1's test support.

**Decisions.**

- **The site's Worker runs first on every path** (`run_worker_first: true`), because its headers name the frame host, which is a deploy input and so cannot stand in a static `_headers` file. It answers in this order: `/site.json`; a path under `/api/` or `/machine/`, by the forwarding list; anything else from its assets, with a navigation falling back to `index.html`.
- **A fixed list is handed on, not `/api/`** (D9's lean was all of `/api/`). `/api/store/` whole, and four of the hub's older routes that pairing and push need before any session exists (Interfaces). Everything else under `/api/` and all of `/machine/` is `404 not-found` from the site's Worker. *Why:* under R25 the site's origin is where the owner's acts are signed, and the hub's other member routes (an enrollment, a provisioning key, a state's post) answer Access alone; a script that ever ran on the site's origin could reach them with the owner's Access cookie, and Fleet Web uses none of them.
- **The site's Worker is on no `workers.dev` name** (`workers_dev: false`, no preview URLs). Such a name is the same site as the hub's and the frame host's, and stands outside the Access application's destinations.
- **The page's policy** is Interfaces' `siteHeaders`. Inline styles stand, as on the local page (`src/mawsd/sheet-page/headers.ts`: the highlighter and the component library write them); inline script and `eval` do not, so the page takes sheet-page's `jitless` import and its `shiki/wasm` alias. The feed's own `wss://` origin is named beside `'self'`, which not every engine reads as covering it. The answers are never stored (`Cache-Control: no-store` on a document), as desk-web caches nothing behind Access.
- **The frame host serves one document and reads nothing.** `GET /` answers `FRAME_DOCUMENT` with `frameHeaders`; any other path or method is `404`; nothing is logged. A frame's address is `<frame origin>/#<ticket>`, and a fragment never leaves the browser, so no request there differs from another. The document's own script tells its parent it is ready, takes one message carrying its ticket and a document, and writes that document in its own place (`document.open`, `write`, `close`), where the response's policy and its opaque origin still hold. *Why not a ticket the host stores*, as the local page's frame host does: D9 has nothing of a record sent to that host.
- **The frame's policy is B7's one constant**, `SEALED_FRAME_POLICY` (`src/shared/sealed-frame/policy.ts`), with `frame-ancestors <site origin>` added. Where master does not hold that file yet (it is B7's M3), `worker/policy.ts` holds the policy as B7's Y27 words it, with no popup token, under a name that says it is interim; no card draws a frame before M7, which replaces it with the import and deletes it.
- **The page posts to a frame with `'*'`**, since an opaque origin cannot be named. The ticket is what stands for it: sixteen random bytes, answered once, to the window that sent it, and only the frame host's own script has read the fragment when it is sent.
- **The suites reach the site's Worker inside the hub's Miniflare.** `startLocalHub` gains `siblings`, further workers of the same instance, of which the site's names the hub by a service binding; a suite dispatches to it with `mf().getWorker('fleet-web')` under `https://site.test`, with the assertion the stand-in signs and the headers a browser sends, as H1's scripted member does for the hub. `StoreMember` gains `through`, so H1's browser road can be driven through the site's Worker unchanged. A loopback HTTP hop in front would turn the URL's origin into `http://127.0.0.1`, which the hub's guard compares with a socket's `Origin`.
- **The e2e rig** is M1's, hardened: the `https` listener plays Access's part (it signs the member's assertion onto each request, as `apps/desk-hub/local/proxy.ts` does over HTTP), dispatches into the same Miniflare under the URL the browser asked for, and couples a WebSocket. The hub is started with `store: { sites: ['site.test'] }`. The approving Mac is `deployment admin pair` against the hub's loopback address, as desk-web's hub spec runs it.
- **What lint refuses under `apps/fleet-web/src/`:** `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval` and `new Function`; an import from `apps/desk-web`; and, as for sheet-page, Node, Electron and the renderer's stores and IPC. The frame's document is under `worker/`, where `document.write` is its one job.
- **A suite pins `dependencies`** of `apps/fleet-web/package.json` to a list it holds, so that adding one is a deliberate edit a reviewer sees (V6).

**What it does not touch.** `apps/desk-web/`. The hub's `src/`. Anything in `.github/` or `scripts/ci-gate*` (CI-opt's; "What FV1 asks of CI-opt"). Pairing, signing in, the shell.

**What it proves.** Acceptance 5, 6 and 8, and of 7 what a Worker's answer shows. The browser spec for 8 drives the frame's two messages by hand from a page of the site; the page's own half is M7's, with a real card. Beyond them: each row of the forwarding list is handed on and its neighbours are not (`POST /api/org/state`, `GET /api/devices/pending`, `/api/enrollments`, `/machine/enroll`); a forwarded answer's `Set-Cookie` and status reach the client unchanged; the feed's upgrade through the site returns a socket that carries a frame; `/site.json` answers the two origins it was deployed with; the manifest and an icon are served with no assertion on the request; the frame host answers the same bytes to any query.

### M3 — Pairing, and the Mac that refuses a passkey already listed

**What exists at its end.** A browser at the site pairs with a code from a Mac whose hub is on another host. The MAWS app and the admin command refuse a passkey that the state they are about to sign already lists. Acceptance 1 and 2 hold.

**What it touches.** New: `apps/fleet-web/src/session/` (the device's record and store, the passkey, the pairing controller and its screen), `e2e/pairing.spec.ts`. Edited: `apps/org-protocol/src/org-state.ts` (`successorProblems`), `src/main/org/pairing.ts`, `edits.ts`, `checks.ts`, `src/shared/ipc/schema/org.ts` (`PAIRING_PROBLEMS`), `src/renderer/src/settings-tab/org/PairSheet.tsx`, `apps/desk-hub/deploy/admin.ts`, and their suites.

**Interfaces.** Produces `PairedDevice`, `createPasskey`, `certifyWith`, `ProblemCode`'s `passkey-held-twice`. Consumes `SiteInfo`, the forwarding list, `org-protocol`'s `pairing.ts`.

**Decisions.**

- **Lifted from** `apps/desk-web/src/cards/register.ts`, `cards-passkey.ts` and `device-store.ts`, cut to pairing: no org store, no sheet keys, no channel client.
- **The code's hub is checked against `SiteInfo.hub`**, the hub the site's Worker is bound to, where desk-web compares it with the page's own origin (D10). The org and the member are checked against `GET /api/me` as today, and the MAC and the fingerprint are `org-protocol`'s, unchanged.
- **The passkey** is ES256, discoverable (`residentKey: 'required'`), with user verification required, for the relying party `location.hostname`, under a fresh random user handle (one handle would make a second pairing on the same keychain replace the first passkey). `excludeCredentials` names the member's passkeys the head already lists for this host, so a browser that holds one is told to sign in and does not pair twice.
- **The page keeps no pinned org state.** It reads `GET /api/org/state` only to see that the head lists its entry as posted (`listedIn`, lifted) and to fill `excludeCredentials`. *Why, against desk-web's verified chain:* nothing the page does rests on that state; the hub checks the sign-in and every machine checks every press, so a hub that lied here would gain a sign-in button that fails.
- **The device's channel key is made, posted and kept, and signs nothing here.** The listing's shape needs it (`web-cards`), and D10 keeps the class.
- **On an iPhone in a Safari tab, the page asks to be added to the home screen before it offers pairing.** A home-screen app has storage of its own, so a pairing made in the tab is not the installed app's, which would then sign in by the passkey with a record it never wrote. It still works (D10's step 5), so "continue in the browser" stays.
- **The refusal is a writer's rule in `successorProblems`** (`apps/org-protocol/src/org-state.ts`): for each device new in the successor that carries a passkey, any other device in it, of any member, with the same `credentialId` or the same `publicKey` is `passkey-held-twice`. It is `checkCertified`'s own test, so what pairing refuses is exactly what would certify nothing. Both approvers already run that function on the draft they are about to sign: the app in `checkSuccessor` under the signer's queue, on the head it has just followed, and the command in `signPending`. Two approvals at once are settled by the hub, which takes one successor of a head and answers the other `not-head`; that writer signs again on the new head, where the rule now fires. *Weighed and lost:* a reader's rule in the state's invariants. Every reader, the hub among them, would then refuse a chain whole, and a build before it would not enforce it.
- **Said early too.** `judgeEntry` is given the passkeys the held head lists, so a duplicate is named as a problem of the pairing (`passkey-listed`, with the device that holds it) before the owner compares fingerprints, in `PairSheet` and in the command's output. This is advice from the head at that moment; the rule above is the refusal.

**What it does not touch.** The hub: it stores a pending entry as it does today and still looks at no passkey. `apps/desk-web/`. The state's shape, its invariants and `verifySuccessor`.

**What it proves.** Acceptance 1 and 2. Beyond them: a pending pairing whose time passed reads expired with the hub unreachable; a second pairing over a listed device is refused until it is forgotten; `successorProblems` passes a successor that adds a passkey no one lists, one that drops a device and one that changes nothing; a state that already holds a duplicate, made before the rule, can still be amended to remove a device.

### M4 — Signing in, and the store as the page reads it

**What exists at its end.** The page signs in by V1 through the site's Worker, holds a session key it cannot export, reads the machines and each machine's index, keeps a copy current by the feed and a slow re-read, and signs, sends, follows and cancels a press. Acceptance 3 holds, 4's first sentence, and 10's page half.

**What it touches.** New: `apps/fleet-web/src/session/sign-in.ts` and its screen, `src/store/`, `test/session.test.ts`, `e2e/sign-in.spec.ts`.

**Interfaces.** Produces `FleetSession`, `StoreClient`, `StoreCopy`, `pressAct`, `cancelPress`, `upload`. Consumes Z4 whole, `signStoreSession`, `signPress`, `certificateDigest`, `generateSigningKey`, M3's `certifyWith`.

**Decisions.**

- **The exchange** is V1 as H1's M2 builds it: the challenge; a fresh key (`generateSigningKey(false)`); a certificate from one minute before now (`STORE_CLOCK_MS`, the allowance the store gives a clock, so a phone a few seconds ahead of the hub is not refused as not yet good) for `STORE_CERT_MAX_MS`; one `navigator.credentials.get` over `certificateDigest`, naming the paired credential where the browser still holds its record and none where it does not; the claim with `origin: location.origin`; `POST /api/store/session`.
- **What is kept, and where.** The key, the certificate with its assertion, the device id and `until` go in IndexedDB beside the paired device; the cookie is the hub's and the page never reads it. At start the page asks `GET /api/store/session`: a session with no key in the browser, or a key with no session, is signed out.
- **Why a sign-in was refused** is the answer's `detail`: `not-listed` and `unknown-signer` say the browser is no longer listed and pairs again at a Mac, with Forget; `origin` says the hub does not name this site among its sites (a deploy's fault, said as one); `challenge` is tried once more; `expired` signs in again. A store route that answers `404 not-found` at the sign-in says the hub's store is off.
- **Access's sign-out is not a `401`.** When the Access session ends, a fetch is redirected to another origin. The client asks with `redirect: 'manual'`, and an opaque redirect becomes one reload of the page, which Access then handles as a navigation.
- **The copy is reconciled against the index, as H1 has a page do it:** fetch what the index names and the page lacks, drop what it no longer names, by digest; a stream by its range and digest. A feed frame only says when, and the page reads again on connecting and every two minutes whatever the feed says.
- **Nothing of a record is kept in the browser's storage.** The copy lives in memory and is read again at a start. *Why:* removing a device should leave nothing of the store on it, and a record cached on a phone would outlive the session that could read it.
- **A press** is built from what a component's host hands over (the kind, the record, the bound, the lines, the files), with a key made for it alone, the session's device, member and org, and the time; `signPress` with the session's key and its certificate; the bytes posted are the bytes signed for. The hub takes a press within a minute of its signing, so the same bytes are sent again for at most that minute; after it the page asks for the press by its key, and one the hub never recorded is told to the owner as not sent.
- **A press's fate** comes from the index's summaries (a rising `parts`), the feed's `press` frame and `GET …/presses/<key>`. `waiting` and `handed` are both "Sent · waiting for ‹Mac›" (R28), `waiting` alone with a cancel. Drawing them is the components' (Z7); this milestone holds the state.
- **A machine that is asleep** is the index's `silent`, `heard` and each kind's `listed`; `listed` is the copy's time D11 shows.

**What it does not touch.** How a kind's record or bound is shaped (H3, H4). Any drawing of a task or a question. The read mark (messages are FV4's).

**What it proves.** Acceptance 3, 4's first sentence and 10's page half. Beyond them, through the site's Worker with H1's scripted machine: a record that changes digest is read again and one the list drops leaves the copy; a member who owns no machine reads an empty copy; a press sent twice is one press; a press under a certificate that has ended is refused and nothing is recorded; a cancel of a handed press is refused and the page shows it handed; a `401` on any route, and a feed closed `4403`, each end at the sign-in with the device kept.

### M5 — The shell, its places, push and install

**What exists at its end.** The signed-in page is a shell with two places, Tasks and Questions, each listing the machines with the time of their copy; it is installable; it asks to notify once installed, registers one subscription under its session, and its service worker draws the store's notices. Acceptance 9 holds, 4's second sentence, 7's browser half, and 10's push half.

**What it touches.** New: `apps/fleet-web/src/shell/`, `src/addresses.ts`, `src/push/`, `src/sw/`, the worker's build in `vite.config.ts` (one classic script at `/sw.js`, as desk-web builds its own), `test/push.test.ts`, `e2e/shell.spec.ts`, `e2e/push.spec.ts`.

**Interfaces.** Produces `Place`, `PLACES`, `Route`, `parseRoute`, `addressOf`, `parseStorePush`, `describeStorePush`, `KINDS_DRAWN`. Consumes `StoreCopy`, `FleetSession`, `StorePush`, `StorePushCall`.

**Decisions.**

- **A place is an entry of one list.** The shell knows nothing of tasks or questions: it draws the places it is given, routes an address to the place that claims it, and derives the subscription's kinds from them. FV4 adds the fleet and Messages, and FV5 the prompts, by adding entries. Until FV4, `/` shows Tasks, and an address no place claims (`/channels/…`, `/messages`, a prompt's) says that nothing is there and leads to Tasks.
- **V2's addresses live in one module** (`src/addresses.ts`) that imports nothing, which the router and the service worker both read. A machine's ref, a task's id and a session's id are each one encoded path segment: an id may hold `/`, `@` and `:`.
- **Before M7 a place shows what the index alone gives:** each machine's name, the time of its copy, and that it is silent. No count of records and no title: R14 gives the drawing to the two units, and a number the shell made would be a second one.
- **Narrow and wide.** One breakpoint, the board's own (`BOARD_WIDE_PX`); below it one pane with a way back, from the first screen on.
- **The service worker's graph is its own files** and `src/addresses.ts`, pinned by a suite as desk-web's `sw-imports.test.ts` pins its own. It holds no key and caches nothing.
- **The guard** (`parseStorePush`) takes exactly `StorePush`'s two shapes, each with exactly its keys; anything else is null, and null is still shown, as a plain prompt to open Fleet with no tag: a push that shows nothing counts against the subscription on iOS.
- **The notification** (V3). Title: the notice's `line`. Body: the machine's `name`. Tag and address by kind:

  | kind | tag | `data.url` |
  |---|---|---|
  | `task` | `task/<machine>/<record>` | `/machines/<machine>/tasks/<record>` |
  | `question` | `question/<machine>/<record>` | `/machines/<machine>/s/<record>` |
  | `message` | `message/<machine>/<session>` | `/machines/<machine>/messages/<session>` |
  | a private count | `private/<machine>` | `/tasks?machine=<machine>`, `/questions?machine=<machine>` or `/messages`, by its kind |

  `renotify: true` wherever a tag is. A private count's title says how many are waiting and of what kind, its body the machine's name and that they are private. A question's record is read as its storage session, which the store's section 1 says a sheet's record is kept by; H4 fixes the id, and M7 corrects this row and adds `?q=` if H4's shape differs.
- **Which kinds a subscription lists.** The kinds its places name, cut to the kinds the *active* service worker says it draws (`KINDS_DRAWN`, asked over a message channel), since a new page can run for a while under the worker of before. With FV1 that is `task` and `question`. The subscription is registered again whenever that list changes, and at each start under a session (`PUT /api/store/push`), never through the hub's older route.
- **Lifted from** `apps/desk-web/src/push/device.ts` (the permission, the subscription under the hub's key from `GET /api/push/key`, the states) and `src/sw/handlers.ts` (a tap brings an open window forward and tells it where to go, or opens one). On an iPhone in a tab the state is `needs-install`, and the page shows how to add it to the home screen; it asks to notify only from the owner's tap, and only once installed there.
- **The manifest** names the app "Fleet", standalone, starting at `/`, with icons at `/icons/`; both paths are the ones the hub's Access plan already bypasses by name.

**What it does not touch.** What a task or a question looks like. The hub's push, its ledger and its older road. desk-web's worker.

**What it proves.** Acceptance 9, 4's second sentence, 7's browser half, 10's push half. Beyond them: each address of V2 parses and prints back to itself, an encoded `/` in an id among them; a subscription made by a page whose worker draws fewer kinds lists only those; a notice of a kind the subscription does not list raises nothing; in the browser, a push delivered through the DevTools protocol shows a notification whose tap moves an open page to the address.

### M6 — The deploy's part, and the first landing

**What exists at its end.** One command deploys the two Workers of a deployment from a configuration git ignores, and refuses production unless the owner runs it; the hub's deploy tool lists the site's host in its Access application and bypasses the site's manifest and icons. The branch is reviewed and ready to land.

**What it touches.** New: `apps/fleet-web/deploy/` (`config.ts`, `deploy.ts`, `bin.ts`, `staging-deploy.sh`, `deploy.example.json`, `README.md`) and its suites. Edited: `apps/desk-hub/deploy/access.ts`, `deploy.ts`, `README.md`, `test/deploy/access.test.ts`; `.gitignore`; `docs/tech-debt-tracker.md` for a limit accepted while building.

**Interfaces.** Produces `FleetDeployConfig`, `AccessConfig.sites`. Consumes H1's M5 (`DESK_STORE_SITES`, the generated wrangler configuration).

**Decisions.**

- **The configuration** is `FleetDeployConfig` (Interfaces), read from `--config <file>`; `apps/fleet-web/deploy/deploy.json` and `deploy.staging.json` are ignored by git, and `deploy.example.json`, with `.test` hosts, is the one that is committed.
- **The tool writes the wrangler configuration it deploys**, one for each Worker and each run, under a name no other run shares, and deletes it after, as H1's M5 does for the hub and for its reason. The site's carries its host as a custom domain, the service binding to the hub's Worker by name, and `HUB_ORIGIN` and `FRAME_ORIGIN`; the frame host's carries its `workers.dev` name and `SITE_ORIGIN`. The frame host is deployed first, so the site never names a frame host that does not answer.
- **Staging and nowhere else, for an agent.** A deployment is production's when the hub Worker it binds is `PRODUCTION_WORKER` (`apps/desk-hub/deploy/config.ts`). `staging-deploy.sh` takes only a configuration that binds `STAGING_WORKER`, from a clean checkout, and names every target it deploys; the production deploy asks at the terminal, as the hub's does.
- **The site's host and its frame host are different sites, on staging too.** So staging's site host is also a name under the owner's domain, and only the frame hosts are `workers.dev` names: every Worker of the account under `workers.dev` is one site.
- **Access** (D9, settled with the hub's holder). `accessPlan` takes the deployment's sites, the same deploy input H1's M5 reads for `STORE_SITES`: the `<worker>` application's destinations become the hub's host first and then each site, so its audience does not change; the `<worker> public paths` application gains `/manifest.webmanifest` and `/icons/*` on each site, and nothing else there. With no sites the plan is byte for byte today's.
- **Before the Worker, Access.** The hub's deploy runs Access first, so the owner's order is: the site's host into the hub's sites and the hub deployed, then Fleet Web's Workers. A site's host that answered before Access guarded it would serve the page to anyone.

**What it does not touch.** Any deploy. `apps/desk-hub/deploy/config.json` and `staging.json`. DNS, the Access account, production: the owner's.

**What it proves.** With a configuration's fixture: the site's generated configuration holds the custom domain, the binding and the two origins, and no `workers.dev` name; the frame host's holds its own; a configuration that binds the production hub is refused by the staging script before anything runs; two runs at once read their own files. The Access plan with one site lists the hub's host first, and its bypass holds the site's two paths and not `/machine/enroll` on the site. Then the first landing: the gates of "Concrete Steps" on the head, and the branch review.

### M7 — Tasks and Questions mounted

**Blocked** until master holds H7 (the components take a store's host, Z7), which itself waits for B7 landed whole; with H3 for tasks and H4 for questions, whose records and bounds this milestone reads. Each place can be built when its kind has landed; Progress then splits the line.

**What exists at its end.** Tasks is the Task Board's own components and Questions the sheet's own, each given a host that reads `StoreCopy` and presses through `pressAct`. A block of HTML in a task runs on the frame host. Acceptance 11 and 12 hold, and 8 again with a real card.

**What it touches.** New: `apps/fleet-web/src/places/tasks/`, `src/places/questions/`, `src/frames/host.ts`, `e2e/places.spec.ts`. Edited: `src/shell/places.ts` (the two entries' views), `src/styles/app.css` (the `@source` lines and stylesheets the components ask of a consumer, as `apps/sheet-page/src/styles/app.css` names them), `worker/policy.ts` (B7's constant imported, the interim one deleted), `src/sw/notice.ts` if H4's ids differ.

**Interfaces.** Consumes Z7 as H7 landed it, `TaskBoardHost` and `SheetHost` as they then stand, B7's `SealedFrameHost`, and M4's and M5's. Produces nothing later milestones read.

**Decisions.**

- **Mounted as `apps/sheet-page` mounts them:** the components and `src/shared/` through the `@shared` alias and relative imports of `src/renderer/src/task-board` and `src/renderer/src/sheet`, nothing else of the renderer.
- **The two hosts are adapters and hold no rule.** What a card may offer, what a waiting press looks like, a machine's label and its copy's age are Z7's and the components'. Where Z7 asks something `StoreClient`, `StoreCopy` or `pressAct` does not give, the store layer gains it here; where it asks something the store's routes do not carry, the work stops and goes back to this document's author.
- **A file** is drawn from `GET …/bytes/<sha256>` on the site's own origin; an upload goes to `PUT …/uploads/<sha256>` before the press that names it.
- **The page's `SealedFrameHost`** mints a ticket, answers `<SiteInfo.frames>/#<ticket>`, and hands the document to the frame that says it is ready; `open` takes a web link the component has already checked.
- **`/machines/<ref>/s/<id>`** resolves a storage session or its current keeper through the copy's keeper fields (V2), and a former keeper once H4 copies them.

**What it does not touch.** `src/renderer/src/task-board/`, `src/renderer/src/sheet/`, `src/shared/`: a fault found in a component goes to its holder.

**What it proves.** Acceptance 11 and 12, and 8 with a card's own frame.

### M8 — The acceptance, and the second landing

**What exists at its end.** Every acceptance item but 13 is green on one head, and the owner's sitting is ready to run.

**What it does.** Runs "Concrete Steps" on the built head and reads each clause in the log by its suite. Deploys staging's two Workers with `staging-deploy.sh` where the owner's acts 1 to 3 are done, and walks the deployed site's answers with `curl` as the README says (the policy, the frame host's `404`s, a store route's `401` with no session). Writes the sitting's steps into `apps/fleet-web/deploy/README.md`: the composite's nine lines in the order a phone meets them. The sitting itself, and production, are the owner's.

## Concrete Steps

All from the worktree, `.claude/worktrees/fleet-web-fv1`, on branch `fleet-web-fv1`.

    scripts/ci-gate.sh . --gates unit --affected                      # while iterating; never landing evidence
    scripts/ci-gate.sh . --gates static,unit                          # each milestone's end
    scripts/ci-gate.sh . --gates static,unit,probes,e2e:fleet-web     # each landing's head

Expected near the end: `ci-gate: run <id> success`. The `fleet-web` project's part of the `unit` log lists `test/site.test.ts`, `frames`, `session` and `push`; the `e2e:fleet-web` log lists `pairing`, `sign-in`, `shell`, `frames`, `push` and, from M7, `places`.

While iterating on the Mac, one file at a time, where the worktree has its packages:

    nice -n 19 pnpm vitest run apps/fleet-web/src/sw/notice.test.ts
    nice -n 19 pnpm eslint apps/fleet-web/worker/site.ts
    DESK_E2E_CHANNEL=chromium nice -n 19 pnpm --filter fleet-web exec playwright test e2e/pairing.spec.ts

The lockfile's one new importer, and the check that nothing else moved:

    nice -n 19 pnpm install --lockfile-only
    git diff --stat -- pnpm-lock.yaml pnpm-workspace.yaml     # the lockfile alone, additions only, under `importers: apps/fleet-web`

Nothing of desk-web changed, on each landing's head:

    git diff origin/master -- apps/desk-web      # prints nothing

On a deployed staging site, with no credentials (`$SITE` and `$FRAMES` from the deploy configuration, never written down here):

    curl -sI $FRAMES/            # 200; Content-Security-Policy begins `sandbox allow-scripts`; no X-Frame-Options
    curl -sI $FRAMES/api/me      # 404
    curl -sI $SITE/              # Access's sign-in redirect: the site is guarded
    curl -s  $SITE/manifest.webmanifest | head -c 20     # the manifest, with no sign-in

## Interfaces and Dependencies

### The site's Worker (`apps/fleet-web/worker/`)

```ts
// site.ts
type SiteEnv = { ASSETS: Fetcher; HUB: Fetcher; HUB_ORIGIN: string; FRAME_ORIGIN: string };
export const SITE_INFO_PATH = '/site.json';
export type SiteInfo = { v: 1; hub: string; frames: string };          // two origins, as deployed
export function forwards(method: string, pathname: string): boolean;

// frames.ts
type FramesEnv = { SITE_ORIGIN: string };
export const FRAME_DOCUMENT: string;                                    // the one document, its script inline

// policy.ts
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

`siteHeaders`, on every answer the site's Worker makes itself:

    Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:;
        media-src 'self' blob:; font-src 'self' data:; connect-src 'self' wss://<host>; frame-src <frame origin>;
        worker-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
    X-Frame-Options: DENY · X-Content-Type-Options: nosniff · Referrer-Policy: no-referrer · Cross-Origin-Opener-Policy: same-origin

`frameHeaders`: `Content-Type: text/html; charset=utf-8`; `Content-Security-Policy:` B7's `SEALED_FRAME_POLICY` followed by `; frame-ancestors <site origin>`; `X-Content-Type-Options: nosniff`; `Referrer-Policy: no-referrer`; `Cache-Control: no-store`. No `X-Frame-Options`, and nothing of the site's policy.

A frame's two messages, both posted with `'*'`:

```ts
type FrameReady    = { fleetFrame: 1; ready: string };                     // frame → parent: the ticket from its own fragment
type FrameDocument = { fleetFrame: 1; ticket: string; document: string };  // parent → that frame, once a ticket
```

### The page (`apps/fleet-web/src/`)

```ts
// session/device.ts
export type PairedDevice = { deviceId: string; member: MemberId; channelKey: CryptoKey; channelPub: B64; passkey: Passkey;
  state: { kind: 'pending'; expires: string } | { kind: 'listed' } | { kind: 'expired' } | { kind: 'removed' } };
// session/passkey.ts
export function createPasskey(me: Me, rpId: string, exclude: Passkey[]): Promise<Passkey>;
export function certifyWith(rpId: string, paired: Passkey | null): (certificate: PressCertificate) => Promise<CertifiedKey>;
// session/sign-in.ts
export type FleetSession = { member: MemberId; device: string; until: string; key: SigningKey; certified: CertifiedKey };

// store/client.ts — every call of Z4; a `401 no-session` from any of them ends the session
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
// store/press.ts
export function pressAct(act: { machine: string; kind: string; record: string | null; bound: Record<string, unknown> | null;
  lines: PressLine[]; bytes: Hex64[] }): Promise<{ key: string }>;
export function cancelPress(machine: string, key: string): Promise<PressFate>;
export function upload(machine: string, bytes: Uint8Array): Promise<Hex64>;

// shell/places.ts
export type Place = { id: string; title: string; pushKinds: readonly string[]; claims(route: Route): boolean; View: ComponentType<{ route: Route }> };
export const PLACES: Place[];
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
// apps/org-protocol/src/org-state.ts
type ProblemCode = … | 'passkey-held-twice';                               // successorProblems, a writer's rule (M3)
// apps/desk-hub/test/support/local.ts
startLocalHub(options: { script?: string; store?: { sites: string[] }; siblings?: (hub: string) => WorkerOptions[] });   // `hub`: the hub worker's name, for a service binding
// apps/desk-hub/test/support/store-member.ts
new StoreMember(…, { through?: (url: string, init: RequestInit) => Promise<Response> });                                // the browser's road's dispatcher
// apps/desk-hub/deploy/access.ts
type AccessConfig = { …; sites?: string[] };
// apps/fleet-web/deploy/config.ts
export type FleetDeployConfig = { account: string;
  site:   { worker: string; host: string };        // a name under the owner's domain
  frames: { worker: string; host: string };        // `<worker>.<subdomain>.workers.dev`
  hub:    { worker: string; origin: string } };    // the hub's Worker, bound by name; its origin, for SiteInfo
```

Consumed as written, and named here only so a reader finds them: `apps/org-protocol/src/store-session.ts` (`StoreChallenge`, `StoreSessionClaim`, `signStoreSession`, `StoreSession`, `STORE_SESSION_COOKIE`), `store-member.ts` (the path builders, `StoreIndex`, `StoreRead`, `StorePressCall`, `StorePressView`, `StorePushCall`, `StoreFeedFrame`, `StorePush`, `STORE_MEMBER_REFUSALS`, `StoreMemberRefused` with its `detail`), `store-press.ts` (`Press`, `PressCertificate`, `CertifiedKey`, `certificateDigest`, `signPress`), `store-answer.ts` (`PressFate`), `pairing.ts`, `keys.ts` (`generateSigningKey`), and `apps/desk-hub/src/protocol/identity.ts`'s `PENDING_DEVICES_PATH`, `ORG_STATE_PATH` and `PUSH_KEY_PATH`.

### What FV1 asks of CI-opt

`.github/` and `scripts/ci-gate*` are CI-opt's. FV1's branch brings the app, the root script `e2e:fleet-web` and the Playwright configuration (`testDir: 'e2e'`, `workers: 1`, Chromium alone); the rest is asked of CI-opt, early, since M1 and M2 need the group to run:

1. A new e2e group `fleet-web`, a web page's and never a Mac's: `fleet-web` added to `POOL_E2E` and `LINUX_E2E` in `.github/workflows/gate.yml`, and to `CLASS1_E2E` so the default set runs it, as `sheet-page` is in all three; in no `MAC_*` or `HOSTED_MAC_E2E` list.
2. In the e2e job's steps, for `matrix.group == 'fleet-web'` on Linux: `pnpm --filter fleet-web exec playwright install chromium`; and `apps/fleet-web/test-results/` among the uploaded paths.
3. `openssl` on the runner's path (the rig makes its certificate at run time), and, only if M1 falls back, `libnss3-tools`.
4. The pins that name the pool's groups, moved with the lists: `.github/scripts/gate-plan.test.mjs` (the hosted lane's kept groups and its summary line), `scripts/ci-gate-alerts.test.mjs`, `scripts/ci-gate-pool-demand.test.mjs`, and the comments in `gate-plan.mjs` and `scripts/ci-gate.sh` that list them.
5. In `.github/scripts/gate-affected.mjs`, a `SOURCE_READERS` entry: the trees `apps/fleet-web/worker/`, `apps/desk-hub/src/` and `apps/org-protocol/src/`, read by `apps/fleet-web/test/support/site.ts`, which bundles both Workers without importing them.
6. Their word on order: whether the lists land before the app (the group is then inert until the script exists) or in FV1's first pull request under their review.

### What FV1 asks of ux-wave

Questions on the shell's look, to be answered before M5 where they can be; each has the default this document builds without an answer.

1. **Moving between places on a phone.** A bar at the foot, or a switch at the top? And on a wide screen, where do the places stand, given that FV4 puts the channel list there and R30 has fleet mode's own list hold the channels, Tasks, Questions and Messages? *Default:* a bar at the foot when narrow, a rail at the left when wide.
2. **The shell's top band:** what it holds beyond the place's name (a machine filter, the way to notifications and to this browser's pairing), and whether the local page's `Frame` and `Band` are the shape to take. *Default:* those two.
3. **The gate screens** (add to home screen, pair, sign in): the code's field, the fingerprint, the one button. Is the local page's pairing screen the model? *Default:* yes.
4. **Where the install and the notifications asks live** once signed in: a band under the top one, or a sheet behind an entry. *Default:* a band, dismissed for good.
5. **A sleeping Mac at the shell's level:** H7 draws a part's age inside the components; does the shell's machine filter also say it, and is there a token for it? *Default:* the filter says the time, in the muted text token.
6. **A count on a place's entry** (blocking tasks, open questions), under R13's "less on screen". *Default:* none in FV1.
7. **Light only, or the system's dark mode?** The local page is light only. *Default:* light only.
8. **The home-screen icon and its name.** *Default:* the name "Fleet" and desk-web's icon set, copied; an icon of its own is theirs or the owner's to give.
9. **The phone's measure and type:** any token known to fail at 390 pixels from the sheet's phone cards. *Default:* the tokens as they are.
10. **One breakpoint,** the board's `BOARD_WIDE_PX`, for the whole shell. *Default:* yes.

### What the owner does

Nothing in this child does any of it. The dispatching session puts each on the owner's board, in this order. Acts 1 to 4 follow the first landing; 5 to 8 the second. H1's own list (R2, the buckets, `"store": "on"`) comes before act 2 for each deployment.

1. **Choose two names under their domain,** one for staging's site and one for production's, and confirm the domain's zone is on the Cloudflare account the hub uses. Takes: nothing but the choice.
2. **Staging, the hub's side.** Put staging's site name in the `STORE_SITES` file of staging's secrets directory and deploy the staging hub as usual. That one deploy lists the site in the hub's Access application, bypasses its manifest and icons, and tells the hub its site. Takes: the hub's two tokens, as every hub deploy.
3. **Staging, Fleet Web's side.** Write `deploy.staging.json` from `apps/fleet-web/deploy/deploy.example.json` (the account, the two Workers' names, the site's name, the frame host's `workers.dev` name, the hub's Worker and origin) and run `staging-deploy.sh` once. This first run makes the two hosts: the custom domain's DNS record and certificate, and the frame host's name. Takes: the logged-in wrangler, with leave to edit the zone's DNS and Workers routes. After it an agent may deploy staging again.
4. **A first sitting on staging,** on the phone: open the site, sign in to Access, add it to the home screen, open it from there, pair at a Mac (`deployment admin pair --class web-cards --config deploy/staging.json`, or the MAWS app's Settings › Org on a staging profile), compare the fingerprints, sign in with Face ID, turn notifications on. Takes: a Mac with an admin device of the staging org.
5. **The full sitting on staging,** once M7 has landed and a Mac that syncs to staging runs H2, H3, H4 and their sminos gates: the composite's nine lines, from `apps/fleet-web/deploy/README.md`.
6. **Production, the hub's side:** as act 2, with production's name and secrets.
7. **Production, Fleet Web's side:** as act 3, with `deploy.json`; the deploy asks at the terminal.
8. **The phone pairs again on production** (a passkey belongs to one host) and the nine lines are walked there. This is what the store's H9 waits for.

### What another child's writer is told

- **H4.** The service worker tags a question's notification by `StorePush.record` and opens `/machines/<ref>/s/<record>`, reading the record's id as the storage session. If H4 gives a question's record another id, or wants `?q=` filled, it says which field carries what, and M7 follows.
- **H7.** M7 gives each component host `StoreCopy`, `pressAct`, `cancelPress`, `upload` and a `SealedFrameHost`; what Z7 asks beyond them is added in M7.

## For the composite's writer

Sentences of the composite this child's work makes false or incomplete, each with the replacement proposed. A binding one stands until the writer rules.

1. **D9, "hands `/api/` to the hub's Worker through a service binding"** (advisory). *Proposed:* "hands a fixed list of the hub's routes to the hub's Worker through a service binding: `/api/store/` whole, and the four older routes pairing and push need before a session exists (who is signed in, the org's state for reading, the pending device, the push key). Every other path of the hub's answers `404` at the site."
2. **D9 and V6, "A change to the site's dependencies is reviewed as a security change"** (binding; incomplete). The page bundles the Task Board's and the sheet's components and everything they import from MAWS's root dependencies, so a change there changes what the origin runs with no change to Fleet Web's own list. *Proposed:* add "The board's and the sheet's components run on that origin too: a change to them, or to a package they import, that reaches Fleet Web's bundle is such a change, and their holders are told so."
3. **D9, "under a strict content security policy"** (binding; a reading to confirm). The policy allows inline styles, which the shared components and the highlighter write, as the local page's does; scripts are the origin's own files alone. *Proposed:* "under a content security policy that takes scripts from its own origin alone, with no inline script and no `eval`."
4. **D9, "The owner makes both hosts."** *Proposed:* "The owner makes both hosts for each deployment. Staging's site is also a name under the owner's domain: a `workers.dev` name would be the same site as its frame host."
5. **D10, step 2, "refuses a passkey that any device in the state it is about to sign already lists".** *Proposed:* add "by its credential id or its public key, as a rule every writer of a successor runs; the hub and readers are unchanged."
6. **D11, "asks to be added before it asks to notify".** *Proposed:* "asks to be added before it offers pairing: an installed app has storage of its own, and a pairing made in the tab is not its."
7. **D11, "A subscription says which kinds it reads".** *Proposed:* add "taken from the service worker that is active, cut to the places the page has."
8. **V3, "`question/<machine ref>/<storage session>`".** *Proposed:* add "read from the push's `record`, which H4 makes the storage session", or the field H4 names.
9. **FV1's edges.** *Proposed:* add "The first landing (the site, pairing, signing in, push, the shell) needs H1 alone; the second (the two places) needs H7, H3 and H4, and its sitting a Mac running H2 and the sminos gates."

## Outcomes & Retrospective

Pending: written at the finish.
