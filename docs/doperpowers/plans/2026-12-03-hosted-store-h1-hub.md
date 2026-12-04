# The hosted store, H1 — the hub keeps the store: execution (2026-12-03)

> **Composite:** `docs/doperpowers/specs/2026-12-03-hosted-store-design.md`, child **H1** (The hub keeps the store). **Parent pin:** `b9869e024` (master, the merge of #1013; the owner's approved baseline is `62385ec88`). **Ticket:** MAWS #1004. The child's section in the composite ("### H1: The hub keeps the store") is its spec; its design is the composite's sections 2, 3, 6, 7, 8 and 15, with contracts Z1 to Z5. This document restates none of it.
>
> **Built against H0.** `docs/doperpowers/plans/2026-12-03-hosted-store-h0-contracts.md` and the files it names in `apps/org-protocol/`. Where the composite and H0's document differ, H0's is what is built: its last section lists the sixteen sentences, and every one of them is taken here as H0 proposes it.
>
> **Written against:** MAWS master at `b9869e024`. Every fact below about what exists was read there and names its file and symbol. The sign-in is Fleet View's contract V1 and the notification's drawing its V3 (`docs/doperpowers/specs/2026-11-28-fleet-view-design.md` in the doperpowers repository, section "Cross-Child Contracts", as its branch `fleet-web-design` had them on 2026-12-03).
>
> **Advice taken, and from whom.** All of it advice; each decision below is this document's and says why. *The hub's holder:* the class's declaration, a bucket name for each deployment, the fence on the relay's connection number asked once a list, a side table for what a subscription reads, the platform's limits, a repeated file answered by its digest. *Fleet View's writer* (who builds the hosted site and its sign-in): the sign-in exchange, two ways in, a subscription registered only under a session and listing its kinds, the private notice's tag.

## Purpose

After this child the hub holds, for each of the owner's Macs, a copy of what that Mac sends it, the files those records name, and the owner's presses until the Mac has answered them. A signed-in device of the owner reads the copy and presses while the Mac is asleep. The hub deletes on its own clock what the Mac would have deleted, and sends one notification for each notice a Mac asks for. Nothing of it reaches a member who is not the record's owner.

It is the hub's whole half of the hosted store. H2 builds the Mac's half against the same contracts, Fleet Web the page, and H3 to H5 the three kinds; none of them is needed to see this child working.

**How to see it working.** `scripts/ci-gate.sh . --gates static,unit,probes` on the branch's head is green. In its `unit` log the `desk-hub` project runs the `store-*` suites, in which a scripted machine and a scripted member drive the hub's Worker on workerd: a list, records and a file go up and are read back by the owner and by no one else; a press signed as the hosted site's page signs one waits, is handed, and is closed by the machine's answer; the store's clock is moved thirty days on and the copy is gone with its file; a restart between two syncs sends no second notification.

**What it must not be.** Not a judge: the hub checks that a press is proven and present and never whether its act may be applied (the composite's section 4). Not a reader of a kind: a record's body, a press's lines and a door's answer are stored and served and never read; everything the hub decides, it decides from the envelope, the list and the press's own fields. Not a second deploy path: the owner alone deploys, and nothing here turns the store on.

## Progress

- [x] (2026-12-03) This document written against `b9869e024`.
- [x] (2026-12-03) The document's buildability review (one `doperpowers:adversarial-reviewer` round): eighteen findings, all taken, each in the section it bears on (the switch's name; the bucket's three orders; the test for a machine that left; deadlines that do not wait for the alarm; an arriving stream record fenced to its list; a task's audience; a feed bound to its session and a session to its passkey; the older road decided from the frame; a notice's id kept through a rebuild; the bucket bound while the store is off; a deploy configuration for each run; the index's press summaries and stream digest; a press sent again after its minute; an answer only for a handed press; the app's proof joined to Access; the browser's road in the suites; one contract for a record that may not be read; class 1a whole for the head). No second round.
- [x] (2026-12-03) Z4's shapes read by Fleet View's writer (the path signed with its query, the sign-in's `Origin`, the worker's tags, a mark a stream), and the hub's part by the hub's holder (one Registry call a request, `Content-Length`, the generated configuration, the test for a machine that left); the dispatching session ruled a day's grace before a purge.
- [x] (2026-12-03) The rulings on what this document proposed, all as it already read: H4 sends `cause` for a question and H5 for a message; M4's two accepted limits and M2's inline types stand; Fleet View's writer confirmed that the sign-in's `Origin` check is enough and that the index's press summaries, the stream's digest, the retried press and the session bound to its passkey fit FV1. The Access question of the owner's step 4 is settled (below).
- [x] (2026-12-04) M1 — the store object and the machine's side. Reviewed clean after three fix rounds (eleven findings and the design holder's stream ruling, all fixed); static,unit green on `30f698c3a` (run 47264303520).
- [ ] M2 — who is asking, and what a member reads.
- [ ] M3 — the inbox.
- [ ] M4 — notices and push.
- [ ] M5 — the deploy's part, and the acceptance.
- [ ] The branch review (doperpowers:review-code, high).
- [ ] The gates on the built head, and the pull request.
- [ ] The merge, which is the landing architect's. The deploy, the buckets and the switch, which are the owner's.

## Acceptance

The composite's H1 acceptance, cut into clauses, with what its inherited sections and contracts add. Each is seen in a named suite of `apps/desk-hub/test/`, against the hub's Worker on workerd (`startLocalHub`), driven by a scripted machine (an enrolled, listed machine's credential and its RL1 socket) and a scripted member (a session signed in as the hosted site's page signs in, or a request signed as the MAWS app signs one). "The owner" is a member who owns the machine; "the other" is a member of the org who owns neither the machine nor any session on it.

1. **Up, whole or not at all.** A list, its records and a file go up. The owner's index names each record under the digest the machine gave; a record whose file has not arrived is not in it; once the file arrives the record is, and the file's bytes read back equal what was sent, whole and by a range. A record sent again with a new digest is shown as it was until its new file is there. *(store-sync)*
2. **The fences.** The five cases of H0's `STORE_TRANSCRIPTS` and `pressTranscripts` are driven against the hub with the link its relay gave, and each step is answered with the status and the refusal the fixture names: a list answered twice, a record sent for an older list, a call under an older link, an answer not confirmed, a press handed twice. (The last step of "an answer not confirmed" is driven once the hub has let the press go, which M3 puts at thirty-seven days from its signing.) A list of a link below the highest taken is refused though the relay check passed first (a seam holds the check's answer while a newer link lists). *(store-sync, store-inbox)*
3. **Dropped by its machine.** A list that omits a record removes it at once from every answer. Its file is in the bucket until the store's clock is a day on, and then is not. A record whose `whose` changed is in no answer from the moment the list arrives. *(store-sync, store-kept)*
4. **Lapsed with no machine connected.** With the machine's socket closed, the clock moved past a record's `lapses`: the record is in no answer, its file leaves a day later, and when the machine lists it again under the same digest the hub does not ask for it. The record is in no answer from the moment the clock passes, with the alarm not yet run. *(store-kept)*
5. **A press.** A press signed by a certified key, and one by a native device's key, are each recorded and read back `waiting`; a machine's presses call hands them in the order they were recorded and they read `handed`; an answer closes each and it reads `answered` with the door's own words. A cancel of a waiting press ends it `cancelled` and it is never handed; a cancel of a handed one is refused; with a cancel and a presses call sent together, in either order, exactly one wins. The same press sent again is answered as the first time; another press under its key is refused `key-used`. A press signed two minutes ago, one whose certificate ended, one naming another member than the caller, and one naming a file the caller did not send are each refused and nothing is recorded. The same press sent again ten minutes later is still answered as the first time. An answer for a press that was never handed closes nothing. A press still waiting thirty days after it was signed reads `expired` and is not handed, with the alarm not yet run. *(store-inbox)*
6. **One notification.** After a kind's first sync, which announces nothing, a record that arrives whole with a notice raises exactly one push to each of the owner's subscriptions that reads that kind, carrying the notice's line and the machine's name. The same list, records and notice sent again, on the same link, on a new link, after `restart()`, and after the Store object is evicted, raise none. With the Registry failing the one call that would send it, no push is sent then or later. A private notice raises one push with a count and nothing that names a record, a session or a title. *(store-push)*
7. **One road.** For a `notify` frame whose `cause` is `question`, from a connection that said `store-ready`: a member with a subscription that reads questions is sent nothing by the older road, and a member with none is sent the older notice as today. A `notify` with `cause: 'request'`, or with none, goes as today, and to no subscription registered for the store. *(store-push)*
8. **Whose.** At each exit of "Where something leaves the hub" the other is sent nothing: an empty index, a record by its exact id in neither list of a read's answer (as an id that does not exist), `not-found` for a stream and a file by their exact ids, no frame on the feed for any change, no push, `not-found` for the owner's press. A member who owns one session and not the machine reads that session's records and no task, and a task whose envelope names that member among a session's owners is still not theirs. A member whose ownership is dropped by a new org state is sent nothing by the next request, with no reconnect. *(store-whose)*
9. **Who is asking.** With Access alone, every route under `/api/store/` but the sign-in's two answers `401 no-session`. A browser request without `Sec-Fetch-Site: same-origin` is refused, a feed upgrade without the site's `Origin` is refused, and neither is ever treated as the app's. A sign-in whose challenge was used, whose signature is by another key than the certificate's, whose `Origin` header is not its claim's origin, or whose passkey is the old phone page's is refused. A request signed by a native device's key is taken, and one signed a little over a minute ago, for another path, or for another body is refused. A request signed by one member's device under another member's Access identity is refused. When a new org state drops the device, or lists it with another passkey, the session's next request is refused and its feed closes; a feed whose session has ended is sent no frame, with no new state and after a hibernation. *(store-session)*
10. **A machine that goes.** With the clock thirty days past the machine's last call, its copy and files are gone, its waiting presses read `machine-gone`, the index says the machine is silent, and at its next `store-ready` the hub asks for its lists and announces nothing of what returns. A machine that left the org (the head lists its ref no more and no certificate for it is live) is served to no one from that state on: its owner's index, record and file answer `not-found`, and its own store calls are refused. A day later, still gone, it leaves no row and no object in the bucket; listed again within the day, it keeps its copy. *(store-kept)*
11. **Said only when it can be kept.** A welcome lists `store` only where the switch is on and the Registry answers `keepsStore`; a `store-ready` on such a connection is answered by one `store-ask` naming that connection's number, the hub's sites and whether lists and presses are wanted; a reconnect gets another with a higher number; a press's arrival sends one more. With the switch off no welcome lists it and every store route answers `not-found`. *(store-link)*
12. **A file is served safely.** Every answer of a file carries `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox; default-src 'none'` and `Cache-Control: private, no-store`; a file whose type is `image/svg+xml` or `text/html` is a download; a PNG and an MP4 are inline. *(store-whose)*
13. **The deploy tool.** With `"store": "on"` in a deployment's configuration, the wrangler configuration the tool deploys binds the bucket `<worker>-store` and sets the switch and the sites; with `"off"` it binds the bucket and leaves the switch off; with neither there is no bucket binding; with the store on and no sites given the tool refuses before anything is changed. Two runs at once, for two deployments, each read the configuration written for its own. *(deploy)*
14. **Off, and still deleting.** A store that held a record and a file, started again with the switch off and the bucket bound: every store route answers `not-found`, and the record still lapses and its file still leaves the bucket. *(store-kept)*

## Execution

**Verification.** One buildability review of this document by the `doperpowers:adversarial-reviewer` agent before the build. The member's shapes (Z4) go to Fleet View's writer and the hub's part to the hub's holder for advice before the build. The branch is reviewed through doperpowers:review-code at **high** (the composite's Verification names H1's rung), and its brief says how: by walking every path by which something leaves the hub, not by a list of routes. "Where something leaves the hub" below is this document's own walk, and the reviewer is asked for the exits it misses.

**Constraints that bind every milestone.**

- **Nothing of MAWS is built, installed or run on the authoring MacBook, tests included.** Every check is a hosted gate: `scripts/ci-gate.sh` from the worktree tests the committed head on GitHub Actions (ci-kit's `ci-gate` refuses this repository). So the red and the green of each test-first cycle are gate runs, and a commit must already hold everything the gate needs. The composite's "against the local runner" is the hub's Worker on workerd as `apps/desk-hub/test/support/local.ts` starts it on those gates.
- **No new dependency.** A changed lockfile needs an install. Miniflare, which the hub's suites already use, simulates the bucket.
- **MAWS is public.** No host name, address, account, bucket of the owner's, or local path in code, fixtures, this document or the pull request. A fixture's hosts end in `.test`. The hosted site's host is never written into the repository (Fleet View's D9): it reaches the hub as a deploy input.
- **The owner alone deploys.** No milestone runs `wrangler deploy`, makes a bucket, or edits `deploy/config.json` or `deploy/staging.json` to turn the store on. What the owner must do is "What the owner does" below.
- **Additions only, and nothing in use changes** (the composite's acceptance 10). With the switch off the hub answers every request as before this child. `desk-web`, the old push road's payloads, RL1's existing frames and the Registry's existing methods keep their shapes. H0's guards and shapes are not edited; `apps/org-protocol/` gains two modules and two signing domains.
- **A deploy brings the hub's parts up at different moments.** The Worker runs new code minutes before an object does. Every call this child adds from one part to another either has an older answer to fall back to or fails as `503 hub-updating` (`lacksMethod`, `apps/desk-hub/src/objects/retry.ts`), as the hub's existing calls do.
- **The platform's limits** (H0, "What H1 and H2 hold to"): a statement is at most 100 KB, so a body, an envelope and a press are bound as parameters and never written into a statement; a query takes at most 100 bound parameters, so a list is walked in chunks; the class is declared under `new_sqlite_classes`.
- **A log line holds ids and counts and no text** (the composite's section 7): never a body, a line, a notice's line, a receipt or a file's name.
- **Binding inheritance:** the composite's section 3 (the machine pushes what it holds, the hub asks for what it lacks), section 6 (a machine's tasks are its owners' alone), section 7 (nothing kept that a machine dropped, nothing longer than the machine would) and section 8 (the machine decides what deserves a notification, the hub sends each once). **Contracts:** Z1, Z2 and Z3 are H0's and are consumed; **Z4 and Z5 are owned here**, and are "Interfaces" and "Where something leaves the hub".

### Where the parts live, and why

Three places, each chosen by what it already holds.

- **A `Store` object for each machine** (a new Durable Object class on SQLite, `apps/desk-hub/src/objects/store.ts`), named `storeObjectName(org, ref)`, `<org>:store:<ref>`. Keyed by the org and the machine's ref as the relay's object is (`relayObjectName`), because the list's fence is the relay's connection number, which is counted for the ref (H0). It holds the copy, the inbox, the ledger of notices, the read marks, and which records and presses name each file. Its every decision is one synchronous step of the object, with no `await` between what it reads and what it writes: that step is the linearization point of every transition below.
- **The bucket** holds the files, at `<org>/<ref>/<sha256>`. The Worker streams a file to and from it; the Store only decides. *Why not through the Store:* an object is billed for the time a request is open on it, and a 64 MiB video over a slow link would hold it for the whole transfer. The cost is a moment between the Store's leave and the bucket's write, closed as M1 says.
- **The Registry** gains one module, `StoreGate` (`apps/desk-hub/src/objects/store-gate.ts`), for what only it can decide: who a caller is and whether a member owns a machine (it holds the org's state and its certificates), the sign-in sessions (it holds the devices), the feed's sockets and the pushes (it holds the subscriptions and the push key). The Store tells it what changed and for whom; it reads the owners at that moment and sends. So ownership is read where the state is, at the moment something leaves, and never kept as a copy that a new state or a certificate would make stale. *Weighed:* a socket on each machine's Store, with the owners cached there. It lost because a certificate's change is announced to no object today (the hub's holder's note), and because a page would hold a socket for every machine.

`registry.ts` is 1,900 lines with an entry in `docs/tech-debt-tracker.md` for it, so the Registry's own file gains only methods that hand on to `StoreGate`, as it does for `OrgChain` and `OrgRecords`. The Worker's store routes live in `apps/desk-hub/src/store-routes.ts`, called from `worker.ts`'s `member` and `machine`.

### Where something leaves the hub

Z5's places. Each exit is held to the rule beside it, and `store-whose` tests each with the other member. A caller is `{ member, device, owns }`, where `owns` is whether the member is among `ownerMembers(state, await machineOwners(state, ref, certificates, now))` (`apps/org-protocol/src/records.ts`, the functions the endpoint and `Project.machineOwnersOf` use) as the Registry reads them for that request. **A member may read a record** when its envelope's `whose` is `{ of: 'machine' }` and the caller owns the machine, or is `{ of: 'session' }` and its `owners` name the member. **One kind is named in that rule and no other anywhere in the hub: a record of kind `task` is its machine's owners' whatever its envelope says**, and a private count of tasks is given only to a member who also owns the machine. The composite's section 6 binds a task to its machine's owners, and H0's envelope would let a machine's mistake hand one to a session's owner. The rule is one function (`audienceOf(kind, whose)`, in `store-copy.ts`) that every exit below reads, the push and the feed among them. What may not be read is answered exactly as what does not exist.

| exit | rule |
|---|---|
| the index | the kinds in which the member may read a record or is named by a private count's owner set, or every kind the machine listed when the member owns it; within a kind only the records and streams the member may read; the private count summed over the owner sets that name the member; a summary of each of the member's own presses |
| a record, a stream's records | may read; else `not-found` |
| a file | only through a record the request names, that names the file, and that the member may read at that request; never by its hash alone |
| a press's fate (the intake's answer, the read, the cancel's answer, the index) | the member who pressed, alone |
| the feed | a frame goes to a socket only when its session, or for the app its device, is still good at that moment and its member may read what changed, as the Registry reads the owners when the frame is sent; a removed record's frame goes to those who could read it |
| a push for a notice | the members who may read the record, as the Registry reads them when it sends, to their subscriptions registered for the store that read the kind |
| a push for a private notice | the members its owner set names; a count and the machine, nothing of a record |
| the older road (`notify`) | section 8's one decision, M4 |
| anything of a machine that left the org | no one, from the state that drops it (M1), though its copy is removed up to a day later |
| the list of machines | every member: a ref, a name and whether it syncs, which `/api/machines` shows every member already |
| to the machine: presses, a press's files, a list's answer | the machine the credential resolves to (`Registry.storeMachine`), never a ref the caller names |
| `store-ask` | the connection it names; it carries the deploy's sites and no record |
| a refusal's message, a log line | no text of a record or a press |
| the bucket | reached through the Worker's binding alone; the owner makes it with no public address |
| the Registry's other sockets | a feed socket is sent nothing but feed frames, and the grid's and the app's frames go to no feed socket (M2) |

### What the store costs

The composite's delegated unknown, from the platform's price pages as they read on 2026-12-03 (R2's, modified 2026-10-30; Durable Objects', modified 2026-11-13). Bucket: 10 GB a month stored, a million writes and ten million reads are free; past that $0.015 a GB a month, $4.50 a million writes, $0.36 a million reads; deletes and egress are free. Objects, on the paid plan: a million requests and 50 million rows written a month are included, then $0.15 and $1.00 a million; 5 GB of SQL storage, then $0.20 a GB a month.

At the owner's volume (a handful of Macs; a board's files bounded by the board at 2 GiB a machine, and far less in use; three kinds, each listed every few minutes and at each change) the bucket stays inside its free allowance or costs cents, and the objects add under a million requests a month: each list is a Worker request and three object requests (the Registry, the relay, the Store). That is the reason a list that changes nothing writes one row (M1): rewritten whole, a full board's list every three minutes would be a million rows a day. **Under one dollar a month, most likely nothing past the plan.** Turning R2 on asks the account for a payment method even at no charge.

### M1 — The store object and the machine's side

**What exists at its end.** With the switch on, a welcomed machine that says `store-ready` is told its link; it sends a list, the records the hub wants and their files, and the hub holds them, whole or not shown; what a list omits is gone; what lapses is erased by the hub's clock; unnamed files leave after a day, a silent machine's copy after thirty, a removed machine's everything at once. Acceptance 1 to 4, 10 and 11 hold, seen through the machine's own answers and a seam that reads what a Store holds and shows (no member route exists yet; the member's side of those clauses is asserted again when M2 lands).

**What it touches.** New: `apps/desk-hub/src/objects/store.ts` (the class, its alarm) and `store-copy.ts` (the copy's steps); `apps/desk-hub/src/store-routes.ts`. Edited: `apps/desk-hub/wrangler.jsonc` (binding `STORE` to class `Store`, a second migration `{ "tag": "v2", "new_sqlite_classes": ["Store"] }`, an `r2_buckets` binding `STORE_BYTES` whose `bucket_name` is `desk-hub-store-local`, a name the local runtimes simulate and no deploy uses); `src/env.ts`; `src/worker.ts` (the export and the call into `store-routes.ts`); `src/objects/relay.ts` and `machine.ts`; `src/objects/registry.ts` with a new `store-gate.ts`; `local/run.ts` (the switch on, sites `localhost`); `test/support/local.ts`, `worker-under-test.ts`, `send-fault.ts`, and a scripted machine in `test/support/store-machine.ts`.

**Interfaces.** Produces `Store`'s machine side, `storeObjectName`, `storeConfig`, the relay's two calls and `Registry.keepsStore` / `storeMachine` (Interfaces, below). Consumes H0's Z1.

**Decisions.**

- **The switch.** `storeConfig(env)` answers `{ sites }` when `env.STORE_ON === 'on'`, `env.STORE_BYTES` is bound and `env.STORE_SITES` is a comma list of at most `STORE_SITES_MAX` distinct hosts that pass `isSiteHost` (it may be empty: then only a native device presses); otherwise null, and the store is off: no welcome says it and no route answers. Off is not idle: a Store that holds something keeps its alarm, and lapses, purges and deletes as before wherever the bucket is still bound (acceptance 14), so turning the feature off never lets a recording outstay its time. A rollback across a new class is refused by the platform (the hub's holder), so the class ships exported in every deploy and this is what turns the feature off. In the suites it is off unless a suite asks (`startLocalHub({ store: { sites } })`), so every existing suite, the endpoint's among them, meets the hub it met before.
- **`store` in the welcome** is added for a connection as `projects` is (`Relay.keepsProjects`): at the upgrade, when the store is on and the Registry answers `keepsStore()`; a Registry of the build before lacks the method and the welcome leaves `store` out. `Current` keeps `store` and, once the endpoint's `store-ready` arrives, `storeReady`.
- **`store-ready` and `store-ask`.** `store-ready` (guard `isStoreReady`) on a connection welcomed without `store` is refused `bad-shape` as an unknown frame is. Otherwise the relay asks the Store what it holds (`Store.holds()`) and sends `store-ask { link: conn, lists, presses, sites }`: `lists` when the Store holds no list at all, `presses` when a press is waiting or handed. `relayStoreAsk` sends one more to the current connection when it is ready, and nothing otherwise; the Store calls it when a press arrives (M3). A failure of either call sends no frame and is logged; the machine's own slow pass and its next link cover it.
- **The fence, in two halves** (H0). Before the step, the Store asks the relay for the present connection (`relayStoreLink()`: the current connection's number when it is live, welcomed with `store` and ready; null otherwise) and refuses `stale-link` unless it equals the list's `link`. In the step, it refuses `stale-link` a link below `max_link`, the highest link it has installed a list of. The second half is what stops a list of the link before, checked a moment before a reconnect, from being installed after the new link's list.
- **The copy's transitions**, each one step. For a kind `K`:

  | event | what the step does |
  |---|---|
  | a list `(link, list)` on a link below `max_link` | refused `stale-link` |
  | a list on the link `K`'s held list is of, with a lower number | refused `stale-list` |
  | the same number again | the same text (by the digest of its canonical form): answered again from what the hub lacks now, nothing installed. Other text: refused `list-reused` |
  | any other list | installed: it becomes `K`'s list and `max_link` rises to its link. Every record the list does not name is removed. A shown copy whose `whose` digest is not the entry's is removed now. An arriving copy under another digest than the entry's is removed. The answer wants every entry the hub does not hold whole (or erased, below) under the entry's digest |
  | a records call | refused `stale-list` unless `(link, list)` is `K`'s held list. Then each record by itself: `too-large` (`recordFits`); `not-listed` when its kind is not `K` or the list does not name it; `other-digest` when `recordDigest` is not the entry's or `whoseDigest(envelope.whose)` is not the entry's `whose`; otherwise taken as an **arriving** copy, with the files the hub does not hold as `lacks`. An arriving copy with nothing lacking becomes the **shown** copy in the same step, replacing the one before |
  | a file is held (`bytesHeld`) | every arriving copy that now lacks nothing becomes shown |
  | the clock passes a record's `lapses` | the record is **erased** (below) |

  A stream kind follows H0's rule for a stream word for word ("A stream is a writer in a project", in its Interfaces), with two things fixed here. The numbers the hub "holds" for a stream's count and digest are those it holds whole or erased, so a record waiting for a file is asked for again. And an arriving copy belongs to the list it was taken under: installing a list of a stream kind removes every arriving copy of the kind. Without that, a stream holding 1 and 3 whole and 2 arriving, listed again as exactly 1 and 3, would want nothing, keep 2, and show it when its file came, though the machine had dropped it. **A number holds one record, and the machine's is the one it holds** (the design holder's ruling of 2026-12-03, raised by H2's builder): a stream record sent at a number the hub holds under the same digest changes nothing and is confirmed under that digest; under another digest it is taken as the arriving copy, answered `taken: true` with the digest sent, and replaces the held record at that number once whole, logged once as an anomaly (ids and the number, no text). Until the replacement is whole the held record stays shown but no longer counts as held for what the hub asks, so a replacement whose file never came is asked for again at the next list, and a sparse list that drops the number drops both; a replacement that lapses while arriving leaves its erased row as the number's one record. Keeping the first and answering `other-digest` was weighed and lost: the stream's digest would disagree at the next pass, the hub would ask for the stream again, and the same record would be refused for ever.
- **Shown, arriving, erased.** A record has at most one shown copy, which is what every member's answer reads, and at most one arriving copy, taken under the latest list's digest and not yet whole. That pair is "the page shows the record as it was, or not yet" (the composite's section 3). **An erased record keeps its id, its digest and, in a stream, its number, and nothing else:** no body, no envelope, no file named, no answer anywhere. It counts as held for a list's answer and a stream's digest, and goes when a list stops naming it or names it under another digest. *Why:* the hub lapses a record by its own clock while the machine may list it for an hour more, or for longer while an outcome waits to be shown to its asker (the composite's grounding); without the erased row every sync until then would ask for the record, take it, and lapse it again. A record that arrives already lapsed is taken as erased.
- **A list that changes nothing writes one row.** The latest list's entries are kept (the records call is judged against them), and installing a list writes only the entries that differ from the ones held, read and compared in chunks. The reason is the cost above.
- **A file's upload.** `PUT` asks the Store first (`admitBytes`): `not-wanted` unless a shown or arriving copy names the hash; `too-large` over `STORE_FILE_MAX_BYTES`; `bad-shape` unless `Content-Length` is present and equals the size the record gives, judged before the bucket is touched (`put` takes a stream only of a known length; the status is `bad-shape`'s 400 and not 411, since `STORE_REFUSALS` is the whole of what a machine is answered). The Store writes the file's row as arriving before it answers. The Worker then streams the body to the bucket with the hash as the bucket's own SHA-256 checksum, so the bucket refuses bytes that do not hash to their name and leaves what it held: a wrong body answers `hash-mismatch` and the same file again answers as the first time (the hub's holder's rule; a rewrite of identical bytes is no overwrite). Miniflare enforces it as the platform does: its bucket computes the digests as it writes and throws the bucket's `BadDigest` ("The SHA-256 checksum you specified did not match what we received") before the key's row is written (read in `miniflare` 5.20261012.0-beta, `dist/src/workers/r2/bucket.worker.js`, `#put`). The suite's first test is that mismatch. Last, `bytesHeld` with the admission's token; where the Store answers that it no longer wants the file, the Store itself deletes what was written, under the same per-hash wait its own deletes take, so a cleanup can never land on a newer upload of the same hash. A file is had by a record only when it is held at the size that record gives it. A `put` that fails is `bad-shape` only when the length stream itself refused the body; any other failure is the Worker's retryable `503`.
- **The bucket is written and emptied outside the Store's step, so three orders are closed by rule.** The Worker and the bucket are not inside the object's step, and each of these was a way to leave a file with no owner or a record with no file:
  - *An upload has a bound.* The Worker ends an upload fifteen minutes after its leave (the body is piped through a `FixedLengthStream` and its pipe aborted at the bound; an unfinished `put` writes nothing). A machine sends it again at its next sync.
  - *A file being deleted is not held.* The collector marks a file's row **leaving** in a step, then deletes the object, then removes the row. Anything that meets a leaving row (a records call naming the hash, an `admitBytes`, a restart) first sends the delete again and waits for it, so the row is gone before the hash is admitted or counted as held. A record that names the hash meanwhile therefore lacks it, and the machine sends it again.
  - *A purge's last look comes after the last upload could end.* From the step a purge begins the Store admits nothing, and it reads the prefix a last time, and only then deletes what it stores, no sooner than twenty minutes after it began.

  A `bytesHeld` that never comes (the Worker died after the bucket's write) leaves the row arriving: the record stays not whole, the machine's next list wants it, and its file is sent again; a row that nothing names is collected after its day like any other. The suite holds each of the three orders open through a seam and shows the end state: no object after a purge that an admitted upload outlived, no shown record without its file, and a whole record after a lost `bytesHeld`.
- **A deadline holds whether or not the alarm has run.** Every entry of the Store, a member's read and a machine's call alike, first applies what the clock has made due, in the order of the due times, against the times as they stood before the call: a record past its `lapses` is erased, a press past its thirty days is ended (M3), and a machine past its thirty days of silence loses its copy before that same call moves `heard`. So a late alarm serves nothing that has lapsed and hands nothing that has expired. What the alarm alone does is the bucket's part, which no answer depends on.
- **What is deleted, and when.** One alarm, set to the soonest of what is due. A file that no shown or arriving copy, no open press and no upload of the last day names (M3 adds the last two) is deleted, a day after it was last named, as a leaving file is (above). A record is erased at its `lapses`. **Silence:** thirty days after the machine's last store call under its credential (`heard`), the copy, the lists, the files and their objects go, and `max_link` stays. **A machine that left the org** is one whose ref the head no longer lists in `machines` and for which no certificate is live (`certificateViews`, `apps/org-protocol/src/machines.ts`: a retired, revoked or refused one is not). `OrgRecords.refBound` is not that test: it stays true for ever once any certificate named the ref (the hub's holder's reading). `StoreGate` judges it, since it needs the state and the certificates and is asynchronous, in two places. *At every store call:* a member's call for such a machine is `not-found` and the machine's own are refused `not-listed`, so nothing of it is served from the state that drops it; a judgment the state's motion leaves unsettled answers the hub's retryable `503 hub-unavailable` and serves nothing, and a purge waits for a settled one (`machineOwners` alone would not give that: a retired certificate keeps its owners). *In the Registry's pass* (each accepted state, each stored certificate or retirement, and the alarm's sweep, not the sweep a redemption runs, which is not behind Access and the pass verifies certificates; the Registry's alarm fires at least once a day while any machine is served, since a certificate that runs out by its date raises no event, so such a machine is written down up to a day late, refused from its next call meanwhile), for each machine it has answered a store call for (`store_machines`): one found gone is written down with the time (`store_owed`), and one found back is struck. **A day after it was written down, judged once more and still gone**, the Registry calls `Store.purge()`, again until the Store takes it: the machine's objects are deleted from the bucket by their prefix, a thousand a pass, the alarm continuing until the last look finds none (above), and then everything the object stores (`deleteAll`). *Why a day, where the composite says at once* (the dispatching session's ruling of 2026-12-03, on the hub's holder's advice to wait a week): a purge cannot be undone, and a day covers a certificate's renewal gap and a removal made by mistake; what the composite's "leaves nothing" protects, that no one is sent the copy, holds from the first moment. An admin's removal of a machine's enrollment (`revokeMachine`) is not leaving: the state still lists it, its owners still read its copy, and its silence ends it.
- **Time is read through one method** (`Store.now()`), which the suites' Worker moves, and the alarm is run through a seam, as `Project`'s are.
- **Pitfalls read in the code.** `test/support/local.ts` picks named options out of `unstable_getMiniflareWorkerOptions`, so the bucket is simulated only once `r2Buckets` is picked too. The harness prints workerd's log lines unless their prefix is one it expects (`expectedLogs`): the Store's lines are `{"desk":"store",…}` and are added there. `put` of a stream needs a known length, which a request's body with `Content-Length` has. `src/main/org/hub-client.test.ts` scans every error literal under `apps/desk-hub/src` and requires the app's `ERROR_CODES` (`src/main/org/hub-client.ts`) to list it, so every refusal code a milestone adds is added there too (M1 added `STORE_REFUSALS`'); that is the one file outside `apps/` this child edits.

**What it does not touch.** Any route under `/api/`. Presses, uploads by a member, notices, the feed. `apps/desk-hub/deploy/`. `apps/org-protocol/`.

**What it proves.** Acceptance 1 to 4, 10 and 11 as far as a machine can see them, and, beyond them: a list of 2,500 entries is installed and answered (the chunks); a list that names a record while saying the kind is off never reaches the Store (H0's guard) and a list that says off empties the kind; a record whose envelope names a file twice is refused by the guard; a `PUT` for a hash no record names leaves nothing in the bucket; an alarm that fails midway through a purge finishes at the next; a sparse stream listed again without a number that was arriving never shows that number.

### M2 — Who is asking, and what a member reads

**What exists at its end.** A browser signs in as V1 says and the MAWS app signs each request; either reads the machines, a machine's index, records, a stream and a file, moves a read mark, and holds a feed socket that says when to read again. Acceptance 8, 9 and 12 hold, and the member's side of 1 to 4 and 10.

**What it touches.** New: `apps/org-protocol/src/store-member.ts` and `store-session.ts` with their suites and one fixture of each shape in `vectors/store.ts`; additions to `test-support/store-signer.ts`; `apps/desk-hub/test/support/store-member.ts` (the scripted member). Edited: `apps/org-protocol/src/types.ts` (two signing domains) and `index.ts`; `apps/desk-hub/src/objects/store-gate.ts`, `registry.ts`, `store.ts`, `store-copy.ts`, `src/store-routes.ts`.

**Interfaces.** Produces Z4's shapes and paths, `StoreCaller`, `StoreGate`'s sessions and `storeChanged`, and the Store's member side. Consumes M1.

**Decisions.**

- **Two ways in, and no third** (Fleet View's D9 and V1). `store-routes.ts` chooses by what the request carries, in this order:
  1. *The app's way:* a `X-Store-Request` header. It is a `StoreRequestProof`, base64url of its JSON: the org, the member, a device, the present time, the method, the path with its query string (so a proof for one stream or file is none for another), and the SHA-256 of the body (null for none; for an upload the hash in its path, which the bucket then holds the body to). The device's own channel key signs it under `smns-store-request-v1`. `checkStoreRequest` takes it when the proof's org is the state's, the device is listed for the proof's member with a class whose signer is `device` (`PRESS_SIGNERS`), the signature verifies, `at` is within `STORE_CLOCK_MS` of the hub's clock, and method, path and body are the request's. A proof replayed inside that minute repeats a read or a write that is idempotent by its key, its hash or its forward-only mark, which is why no nonce is kept. `StoreGate` then requires the proof's member to be the member Access admitted: two identities each good alone are not a caller.
  2. *The browser's way:* otherwise the request must carry `Sec-Fetch-Site: same-origin`, or for the feed's upgrade (Chromium's WebSocket handshake carries no Fetch Metadata, `apps/desk-hub/src/identity/foreign-site.ts`) an `Origin` that is exactly `https://<host>` for a host of the sites; else `403 foreign-site`. Then, but for the sign-in's two routes, the session cookie; else `401 no-session`.

  A request with neither browser header and no proof is refused at step 2: the absence of a header never selects the app's way. The Worker's guard on `/api/*` (`foreignBrowser`) stays in front unchanged.
- **The session** (V1's hub half). `POST /api/store/session/challenge` answers 32 random bytes, kept by their hash for two minutes, at most eight a member, used once. `POST /api/store/session` takes a `StoreSessionCall`: the claim `{ v, org, member, challenge, origin }`, the certified key, and the certified key's signature over the claim under `smns-store-session-v1`. `checkStoreSession` takes it when `checkCertified(certified, { state, sites, at: now })` answers a device, the certificate's and the claim's org and member are the state's and the caller's, `origin` is `https://` and that device's passkey's relying party, and the signature is by the certificate's key. The hub also requires the request's own `Origin` header, which a browser sets on every `POST` and a page cannot, to equal the claim's `origin`: the claim then says where it was signed and not only where it may be used (Fleet View's writer's addition; the header and not the URL, which is whatever the site's Worker forwards). The hub then requires the challenge to be one it gave that member and deletes it, makes a random token, keeps its hash with the member, the device, the passkey that certified (its credential id and its public key) and the certificate's `until`, and answers `StoreSession` with `Set-Cookie: __Host-store-session=<token>; Path=/; Secure; HttpOnly; SameSite=Strict` expiring at `until`. At most 32 sessions a member, the oldest dropped. **A session ends** at its `until`, at a sign-out, when it is the oldest past the cap, and when the org's state no longer lists its device for its member with the passkey it was made under (a device id outlives its keys, and what V1 proved was the passkey). That is judged at every request, at each accepted state, and at every frame a feed is about to be sent; whichever finds a session ended closes its feed sockets `4403`. `checkCertified` alone is no sign-in (H0): the certificate rides every press, so the fresh signature is what proves the caller holds the key.
- **One call to the Registry a request** (the hub's holder's cut). A store route is taken in `route` once Access's assertion is verified and before `Registry.resolve`: every `StoreGate` entry takes the Access identity, resolves the principal itself as `resolve` does, and does its own work in the same call. For a member's read that is `storeCaller(identity, way, ref)`, which checks the way in, reads the owners, and answers the `StoreCaller` the Store is then handed; the Store trusts it as the objects trust the Worker's headers. For a machine's call it is `storeMachine(identity)`, which answers the ref. Both record the machine in `store_machines`. The owners' read is cheap a request: the certificate set's signatures are verified once and kept.
- **Reads are by digest, not by a log of changes.** The index gives, for each kind, the shown records the member may read as `{ id, digest }`, or for a stream kind each readable stream with the lowest and highest numbers shown, their count, and `streamDigest` of exactly those numbers. The page fetches what it lacks and drops what the index no longer names; a stream whose digest is not that of the numbers the page holds once it has read past `to` is read again from the start (two sparse histories can share a range and a count). *Why:* it is the composite's own rule for the machine's side carried to the page's, so a page that reloaded, a hub that lost a copy and a feed frame that was lost are one case; and a change counter would tell a member who owns one session how busy the rest of the machine is, which section 6 forbids ("no count"). A member never reads an arriving or an erased record.
- **The feed** is one hibernating socket a caller at the Registry (`GET /api/store/socket`), accepted under a tag of its own. Its attachment names what admitted it, the session's hash or for the app the device, and a frame is sent only after that is found still good: an unexpired session row, or a device still listed with its channel key. A socket sleeps through its session's end, so the end is met where the frame would leave. It carries `{ t: 'store', machine, kinds }` (read that machine's index again) and, from M3, `{ t: 'press', machine, key }`. Frames are a hint and may be lost: when the Store's `storeChanged` call fails nothing is retried, and a page reads again on connecting and at a slow interval of its own choosing. The Store sends `storeChanged` after any step that changed what some member can read, with the audience of each change as the envelope gives it (`'machine'` or the owners) and never the record.
- **The Registry's existing sockets.** `toGrid` and `toApps` send to every socket the Registry holds (`ctx.getWebSockets()`), and `submitState` closes by the attachment's member. A feed socket must get neither the grid nor an app's frames: both are narrowed to the sockets that are not the feed's, and the suite holds a feed socket open across a summary and a listing and sees no frame.
- **A file's answer.** `GET /api/store/machines/<ref>/bytes/<sha256>?kind=&record=`: the Store answers the bucket's key, the size and the type only when the named record's shown copy names the hash and the caller may read it. The Worker streams from the bucket with the request's `Range` (`206` and `Content-Range`, `416` for one the bucket cannot satisfy, `Accept-Ranges: bytes`). The type is the one the machine put on the envelope. It is shown inline only for `image/png`, `image/jpeg`, `image/gif`, `image/webp`, `video/mp4`, `video/quicktime` and `video/webm`; every other type, `image/svg+xml` among them, is `Content-Disposition: attachment`. *Why narrower than the composite's "not an image or a video":* an SVG opened as a document runs script on the site's origin, and under R25 that origin's code can press as the owner (Fleet View's V6). The three headers of acceptance 12 are on every answer.
- **The read mark** is the member's, by stream: `PUT …/marks` with `{ kind, project, writer, seq }` raises it and never lowers it, answers the mark held, is taken only for a stream of which the member may read a record, and is dropped with the stream's copy. The index carries it beside the stream. A session's messages are one writer's stream in a project (H0), which is what "for each member and each session" comes to at the hub; the hub cannot read a message's time.
- **Checked under the head.** The session's check, the app's proof and the owners' read all wait on signatures. Each reads the head's version and the certificates' before it waits and runs again when either moved, before a session is made, a caller answered or a feed installed, as `OrgRecords.underHead` does for a stored record.
- **The scripted member has two roads, as the two ways in have.** The app's way goes through the stand-in's proxy like every suite's requests. The browser's way cannot: the proxy readdresses a request to a loopback HTTP URL (`local/proxy.ts`, `outgoing`), and the Worker's guard compares a socket's `Origin` with the URL's. So the browser's way is dispatched to the Worker in Miniflare under the site's own URL (`https://site.test/...`, `mf.dispatchFetch`), with an assertion the stand-in signs for the member (`AccessStandin.person`) and the headers a browser would send, as the site's Worker will forward it. The feed's upgrade carries `Origin` and no Fetch Metadata, which is the handshake the rule is for.
- **The software authenticator stands in for a passkey here.** `StoreSigner` already certifies with one; it gains `session(claim)` and `request(fields)`. The hub's org in a suite is the one `TestOrg` roots, so the suite lists the signer's devices in it (`TestOrg.accept`) and lays the hub's org, the member's id and the machine's ref over the signer's defaults. A real browser cannot sign in against the local runner: `checkCertified` takes an assertion only from `https://<relying party>`.

**What it does not touch.** Presses, uploads, the machine's presses and answers calls (M3). Any push (M4). `apps/desk-web/`. How Fleet Web's Worker reaches these routes, and which Access application admits its host: Fleet View's FV1 settles both with the hub's holder (the composite's section 12).

**What it proves.** Acceptance 8, 9 and 12, the member's side of 1 to 4 and 10, and, beyond them: each guard of `store-member.ts` and `store-session.ts` refuses one key more, one key less and a value out of rule; a session made under one member's Access identity is refused under another's; a member named only by a private count's owner set has that kind in their index with its count and no record; the cookie's attributes are exactly those above; a stream read answers in rising order from `after` and says when more remain; a mark for a stream the member cannot read is `not-found`.

### M3 — The inbox

**What exists at its end.** A member sends a file and then a press that names it; the hub records the press and nudges the machine; the machine asks, is handed it, fetches the file, and answers; the member reads the fate, or cancels while it waits. Acceptance 5 holds, and the press's part of 2, 8 and 10.

**What it touches.** New: `apps/desk-hub/src/objects/store-inbox.ts`. Edited: `store.ts`, `store-gate.ts`, `registry.ts`, `src/store-routes.ts`, the two scripted clients.

**Interfaces.** Produces the Store's inbox side and `Registry.storeAdmitPress`. Consumes M1, M2 and H0's Z2 and Z3.

**Decisions.**

- **What the intake checks, and what it does not.** In the Registry, which holds the state, in the one call (`storeAdmitPress`): the way in (M2); that the press names the caller's member and device (`403 not-yours`); that it names this org and the machine in the path; and `checkPress(press, { state, machine: ref, sites, now, arriving: true })`, whose verdict it hands back and does not act on. In the Store, in this order: a key it holds for that member under the same fingerprint is answered with its view whatever the verdict (a press whose first answer was lost is sent again minutes later, when it would no longer pass as arriving); then a refused verdict is `422 press-refused` with the refusal and its detail; then the key and the files. The hub checks no standing and no record: whether the member may act on that record is the machine's to judge, and a press from a member with no standing waits, is refused by the machine `not-theirs`, and is read by no one else.
- **A key is taken once a machine** (H0). The same press again, by `pressFingerprint`, is answered `200` with its fate as it stands (a page that reloaded); another press under a held key is `409 key-used`.
- **The transitions**, each one step of the Store:

  | event | waiting | handed | answered |
  |---|---|---|---|
  | the machine's presses call reaches it | handed, and given | given again | not given |
  | its member's cancel | answered, `cancelled` | `409 handed` | `409 answered` |
  | a `refusal` or a `receipt` part | named in neither list, and nothing changes | answered; confirmed | the same part with the same content: confirmed, the first kept. Any other: gone |
  | a `verdict` part for a line | gone | gone | answered by a receipt, the line is the press's and has no verdict: kept, confirmed. The same again: confirmed. Another, or a press not answered by a receipt: gone |
  | thirty days from `signed` | answered, `expired` | answered, `expired` | |
  | the machine's silence (M1) | answered, `machine-gone` | answered, `machine-gone` | |

  A part for a key the hub does not hold is gone. A press is answered only once it was handed: no machine can hold a press the hub has not given, so a part for a waiting press is another press's or a fault, and closing on it would end work no door saw. A presses call marks what it gives as handed in the step that picks it, which is what keeps a cancel and a delivery from both winning. It gives in the order `(recorded, key)` from the call's place, at most `STORE_RECORDS_MAX` and within `STORE_CALL_MAX_BYTES`, and says whether more remain (H0's sweep).
- **What is kept of an answered press** is its key, member, device, kind, record id, fingerprint, its lines' keys, the times and the answer. Its lines, its bound, its signature and its certificate are erased in the step that answers it, and its files are no longer named by it. The line keys stay because a verdict is taken only for a line of the press.
- **When a press's row goes.** One ended by the hub or by a refusal: seven days after it ended. One answered by a receipt: thirty-seven days after it was signed, whenever its parts came, so no part can lengthen it. *Why past the composite's seven days:* a sheet line's verdict can come days after the receipt (the composite's section 4), and a row dropped a week after the receipt would answer that verdict `gone`, so the page would never say what became of the line. The row is by then a key and an answer; the page shows an answer for seven days by its own clock. Thirty-seven days is the latest an open press can end and a week more, and the bound the hub's holder asked for. At most 1,024 rows are kept a member a machine, the oldest ended ones going first.
- **A file a press brings.** `PUT /api/store/machines/<ref>/uploads/<sha256>` is M1's upload under a member's way in, with the leave given to the member in place of a record: at most 64 uploads a member a machine that no open press names, each at most `STORE_FILE_MAX_BYTES`. An upload is named by its member for a day, and then by the open presses that bring it. A press may bring only a file its own member uploaded for that machine and that the hub holds (`409 unknown-bytes`). No member route reads an upload back. The machine reads it with `GET storeBytesPath(sha)`, which answers only a file that a waiting or handed press names, and `not-found` otherwise.
- **The bounds on what one member can queue:** 256 open presses a member a machine (`409 too-many`).
- **The nudge.** After a press is recorded the Store calls `relayStoreAsk({ lists: false, presses: true })` and then `storeChanged` with the press for its member; after an answer or an end, `storeChanged` again.

**What it does not touch.** What a line, a bound, a receipt or a verdict holds. The machine's order of checks (H2). Push.

**What it proves.** Acceptance 5 and the press's part of 2, 8 and 10, and, beyond them: a page of presses that would pass a call's bytes is cut and says more remain; a press out of shape that has a key cannot be recorded (the intake's guard), so no page can hold one; an answered press's row holds no line (read through the seam); a verdict that arrives ten days after its receipt is confirmed, and one that arrives on the thirty-eighth day is gone; a press recorded before `restart()` is handed after it (the composite's section 15).

### M4 — Notices and push

**What exists at its end.** A record that arrives whole with a notice the hub has not seen raises one push to the members who may read it; nothing is announced before a kind's first sync is whole; the older road is quiet exactly where the store speaks. Acceptance 6 and 7 hold, and the notification's part of 8.

**What it touches.** Edited: `store-copy.ts`, `store.ts`, `store-gate.ts`, `registry.ts` (`notify`, `keepPushSubscription`), `relay.ts` (`notify` hands on the frame's `cause` and whether the connection said `store-ready`, in the notice object, where a Registry of the build before passes over them), `src/store-routes.ts`; `docs/tech-debt-tracker.md`.

**Interfaces.** Produces the notice's part of `storeChanged`, `Registry.storeKeepPush` / `storeDropPush`, the route `PUT` and `DELETE /api/store/push`. Consumes M1, M2 and H0's notice.

**Decisions.**

- **The baseline** (H0, "Notices before a baseline"). A kind has one from the end of the step in which its held list says it is on and the hub holds, whole or erased, every record that list names under the digest it gives (for a stream kind: every listed stream's digest equals the digest of the numbers held). It is lost with the copy and when a list says the kind is off, so a board switched back on announces none of its backlog. **A notice is announced only when the kind had its baseline before the step began:** the record that completes a first sync is part of the backlog.
- **The ledger.** When a copy becomes shown and its envelope carries a notice, and when a list's `status.private` carries notice ids: an id the kind's ledger does not hold is written to it in that step. With a baseline it is also handed to the Registry, once, in the `storeChanged` that follows the step; without one it is only written. **An id leaves the ledger only when the machine has dropped its record:** at a step that ends with the hub's copy of the kind matching its list (the baseline's own test) and the record not in it; and a private id when a list no longer carries it. Not when the hub drops its own copy to rebuild it: H0 has the hub drop a whole stream to reconcile two sparse histories, and a record whose owners changed is dropped until it returns whole, and neither is news. **Written before sent, and sent once:** an object's outgoing call waits for its earlier writes to be confirmed (the platform's output gate, which nothing in the hub opts out of), so the id is durable before the Registry hears of it; and a call that fails is not made again, because a call whose answer was lost may have been carried out. That is acceptance 6's lost push.
- **What a push carries** is `StorePush` (Interfaces). For a notice: the machine's ref and its name as the state gives it, the kind, the record's id, the notice's id and line, and the session whenever the record's `whose` is a session's, which every message's is (the worker tags a message's notification by its session, so a thread's newer message replaces its older one). For private notices: one push a member a step, with the machine, the kind and the sum of the counts of the owner sets that name the member, and nothing else. The service worker draws both (Fleet View's V3: the tag from the kind, the ref and the record id, the address from Z8, `private/<ref>` for a count).
- **A subscription for the store** is registered at `PUT /api/store/push`, under a browser's session only (Fleet View's V3): the member and the device are the session's, never the body's. It is a row of `push_subscriptions` bound to that device, with a row in a side table, `store_push`, keyed by its endpoint, that holds the kinds it reads. The older route (`keepPushSubscription`) deletes any `store_push` row for the endpoint it keeps, so a subscription registered with Access alone reads no store notice. *Why a side table* (the hub's holder): the older code rewrites a subscription's whole row on every app start. `PUSH_CAPABILITIES.storeNotice` names what such a subscription reads and is sent by no one: the route is the capability, and its list is of kinds.
- **The one decision** (the composite's section 8), in `StoreGate`, which both roads call:
  - *A store notice of kind `K`* goes to each member who may read the record, to their store subscriptions whose kinds include `K`, the subscription's device still listed.
  - *A `notify` with `cause` `question` or `message`*, from a connection that said `store-ready` (the relay hands that on with the frame): a listed owner who has a store subscription that reads that kind (`STORE_KINDS.question`, `STORE_KINDS.message`) is sent nothing by this road; any other owner is sent the older notice as today.
  - *Any other `notify`* (a live request, or an endpoint that sends no cause) goes as today.
  - *The older road never sends to a store subscription*, whose worker cannot draw its payload.

  **The machine is what says that the store carries a kind's notices: it sends `cause` `question` or `message` only for a kind it syncs to the store on that link.** The kinds land one child at a time, and a machine that syncs tasks alone must not silence a question's only notification. The hub could have kept which kinds each machine has a first whole sync of and decided by that; it lost because that knowledge would reach the Registry in a call that can fail, and a stale answer there sends both roads' notifications for one question. Decided from the frame and the connection, the older road needs nothing the Registry was told earlier. Two limits are accepted and logged in `docs/tech-debt-tracker.md`: a question that arises while its kind's first sync is still going up is announced by neither road to a member who reads the store; and at the moment a browser registers or drops its store subscription, a notification of that moment can be sent by both roads or by neither, since the two signals are decided seconds apart and carry no common id.
- **The 90-second rule is not applied** to a store notice (the composite's section 8).

**What it does not touch.** `desk-web`'s service worker and its subscribe call. The endpoint, which is what sends `cause` (H4 for a question, H5 for a message). The payloads of the older road.

**What it proves.** Acceptance 6 and 7 and the notification's part of 8, and, beyond them: a record replaced under a new notice id pushes again and under the same id does not; a notice whose record leaves and returns under the same id pushes once more (its id left the ledger with it); a subscription that reads tasks alone is sent no question's notice; a device dropped by a new state is sent nothing; a stream dropped and rebuilt by a sparse list announces none of the records it held; the record that completes a first sync is not announced.

### M5 — The deploy's part, and the acceptance

**What exists at its end.** The deploy tool binds a bucket of the deployment's own, sets the switch and the sites, and deploys this code with the store off when the configuration does not ask for it. The tool's README says what the owner does. Every acceptance item is green on the built head.

**What it touches.** `apps/desk-hub/deploy/config.ts`, `deploy.ts`, `production-deploy.sh`, `staging-deploy.sh`, `README.md`, their suites under `test/deploy/`; `.gitignore`; `docs/tech-debt-tracker.md` for a limit accepted while building.

**Decisions.**

- **`DeployConfig.store?: 'on' | 'off'`.** `'on'` binds the deployment's bucket and sets the switch; `'off'` binds the bucket and leaves the switch off; absent, there is no binding. *Why three:* a store that has held files still has files to delete, and a configuration that took the binding away to turn the feature off would leave a screen recording in the bucket with nothing able to remove it. So a deployment that has had the store keeps the field, and the README says so. This child leaves it out of both committed configurations: turning it on is a one-line change made once the owner has made that deployment's bucket.
- **The bucket's name is the Worker's**, `<config.worker>-store`. A bucket is the account's and both deployments share one `wrangler.jsonc` (the hub's holder's trap), and the Worker's name is what already tells the deployments apart, so no second name can be set wrong.
- **The tool deploys a configuration it writes.** `workerWrangler` passes `--config` itself and wrangler has no flag for a bucket, so the tool writes a configuration of its own for each run, beside `wrangler.jsonc` so its relative paths hold, under a name no other run can share (`wrangler.deploy.<worker>.<random>.json`, ignored by git), from `wrangler.jsonc`, with `r2_buckets` set to the deployment's bucket where the configuration has `store` and removed where it has not. Every wrangler call of that run names that file, and the tool deletes it when the run ends. One name for every run would let a staging run rewrite the file between a production run's write and wrangler's read: both scripts can be pointed at one checkout, and only production's takes a lock. A `--config` from the person stays refused (`TARGET_FLAGS`): only the tool passes the file it wrote. A deploy made any other way meets the local name, which no account holds, and fails.
- **The sites are a deploy input, outside the repository.** `DESK_STORE_SITES` (a comma list, or the word `none`) is read as the tokens are (`readSecrets`: the environment or a line on stdin) and becomes the Worker's `STORE_SITES`; each host must pass `isSiteHost`. With `store` `'on'` and the input absent the tool refuses before Access or the Worker is touched: a deploy that forgot it would sign every browser out. The two deploy scripts pass the content of a file `STORE_SITES` in their secrets directory when it exists.
- **The last milestone runs the acceptance as written**: the commands of Concrete Steps on the built head, each clause read in the log by its suite's name.

**What it does not touch.** `deploy/config.json`, `deploy/staging.json`. Any deploy. The acceptance scripts that run against staging and production (`staging-run.sh`, `production-run.sh`): a walk of the store on a deployed hub needs a Mac that syncs, which is H2's and H3's.

**What it proves.** Acceptance 13, and all of 1 to 12 on one head.

## Concrete Steps

All from the worktree, `.claude/worktrees/hosted-store-h1`, on branch `hosted-store-h1`. `scripts/ci-gate.sh` tests the committed head and needs it pushed nowhere first.

    scripts/ci-gate.sh . --gates unit --affected     # while iterating: the suites the change can reach (never landing evidence)
    scripts/ci-gate.sh . --gates static,unit         # typecheck, lint and the whole unit suite: each milestone's end
    scripts/ci-gate.sh . --gates static,unit,probes  # class 1a whole: the head, before the review and before the pull request

Expected, near the end: `ci-gate: run <id> success`. A red run names each failed job, and its transcript is kept under the directory the script prints. The `desk-hub` project's part of the `unit` log lists each suite by file: `test/store-sync.test.ts`, `store-link`, `store-kept`, `store-session`, `store-whose`, `store-inbox`, `store-push`, and `test/deploy/store-deploy.test.ts`; the `org-protocol` project's lists `store-member` and `store-session`.

Nothing in use changed (the composite's acceptance 10), on the head:

    git diff b9869e024 -- apps/desk-web apps/org-protocol/src/shapes.ts apps/org-protocol/src/org-state.ts apps/org-protocol/src/store.ts apps/org-protocol/src/store-sync.ts apps/org-protocol/src/store-press.ts apps/org-protocol/src/store-answer.ts apps/desk-hub/deploy/config.json apps/desk-hub/deploy/staging.json   # prints nothing

## Interfaces and Dependencies

### Z4 — the member's routes (`apps/org-protocol/src/store-member.ts`, `store-session.ts`)

Every shape has a guard held to exact keys, as H0's are, and one fixture in `vectors/store.ts`. Fleet Web, H7 and H8 build against these files. Times are `isIsoMillis` strings.

```ts
// store-session.ts
SIGNING_DOMAINS.storeSession = 'smns-store-session-v1';
SIGNING_DOMAINS.storeRequest = 'smns-store-request-v1';
export const STORE_SESSION_COOKIE = '__Host-store-session';
export const STORE_REQUEST_HEADER = 'X-Store-Request';

export type StoreChallenge = { v: 1; challenge: B64; expires: string };
export type StoreSessionClaim = { v: 1; org: string; member: MemberId; challenge: B64; origin: string };
export type StoreSessionCall = { v: 1; claim: StoreSessionClaim; certified: CertifiedKey; sig: Sig };
export type StoreSession = { v: 1; member: MemberId; device: string; until: string };
export function signStoreSession(claim: StoreSessionClaim, key: SigningKey, certified: CertifiedKey): Promise<StoreSessionCall>;
export function checkStoreSession(call: unknown, input: { state: OrgState; sites: readonly string[]; now: number }): Promise<{ ok: true; device: Device; until: string } | { ok: false; code: VerdictCode }>;

export type StoreRequestProof = { v: 1; org: string; member: MemberId; device: string; at: string; method: string; path: string; body: Hex64 | null; sig: Sig };
export function signStoreRequest(proof: Omit<StoreRequestProof, 'sig'>, key: SigningKey): Promise<StoreRequestProof>;
export function checkStoreRequest(proof: unknown, input: { state: OrgState; now: number; method: string; path: string; body: Hex64 | null }): Promise<{ ok: true; device: Device } | { ok: false; code: VerdictCode }>;
export const encodeStoreRequest: (proof: StoreRequestProof) => string;   // the header's value: base64url of the JSON
export const decodeStoreRequest: (header: string) => unknown;            // undefined for what is not that

// store-member.ts
export type StoreMachines = { v: 1; machines: Array<{ ref: string; name: string; store: boolean }> };
export type StoreIndexStream = { project: string; writer: string; session: string | null; from: number; to: number; count: number; digest: Hex64; mark: number | null };   // digest: streamDigest of the numbers shown
type IndexKind = { kind: string; listed: string; status: { on: boolean; readOnly: boolean; set: number | null }; private: number };
export type StoreIndexKind = (IndexKind & { form: 'whole'; records: Array<{ id: string; digest: Hex64 }> }) | (IndexKind & { form: 'streams'; streams: StoreIndexStream[] });
export type StorePressView = { fate: PressFate; kind: string; record: string | null; recorded: string };
export type StorePressSummary = { key: string; kind: string; record: string | null; recorded: string; state: PressState; parts: number };   // parts: the answer's parts held; it rises when the fate is worth reading again
export type StoreIndex = { v: 1; machine: string; heard: string | null; silent: boolean; kinds: StoreIndexKind[]; presses: StorePressSummary[] };
export type StoreRead = { envelope: StoreEnvelope; body: StoreBody; digest: Hex64 };
export type StoreRecordsRead = { v: 1; kind: string; ids: string[] };                       // 1 to STORE_RECORDS_MAX ids, none twice
export type StoreRecordsReadAnswer = { v: 1; records: StoreRead[]; rest: string[] };        // rest: asked for, readable, and left out for the call's size
export type StoreStreamRead = { v: 1; records: StoreRead[]; more: boolean };
export type StorePressCall = { v: 1; press: Press };
export type StoreMarkCall = { v: 1; kind: string; project: string; writer: string; seq: number };
export type StoreMark = { v: 1; seq: number };
export type StorePushCall = { v: 1; endpoint: string; keys: { p256dh: string; auth: string }; kinds: string[] };   // kinds: 1 to 16 store kinds, none twice
export type StoreFeedFrame = { t: 'store'; machine: string; kinds: string[] } | { t: 'press'; machine: string; key: string };
export type StorePush =
  | { v: 1; store: 'notice'; machine: string; name: string; kind: string; record: string; notice: string; line: string; session: string | null }
  | { v: 1; store: 'private'; machine: string; name: string; kind: string; count: number };
export const STORE_MEMBER_REFUSALS = { 'bad-shape': 400, 'no-session': 401, 'foreign-site': 403, 'not-yours': 403, 'not-found': 404, handed: 409, answered: 409, 'key-used': 409, 'unknown-bytes': 409, 'too-many': 409, 'not-wanted': 409, 'too-large': 413, 'range': 416, 'hash-mismatch': 422, 'press-refused': 422 } as const;
export type StoreMemberRefused = { error: keyof typeof STORE_MEMBER_REFUSALS; message?: string; refusal?: PressRefusal | 'too-new'; detail?: string };
```

The routes, all under the hub's `/api/store`, each a path builder in `store-member.ts`. `<m>` is `/api/store/machines/<ref>`. A refusal is `StoreMemberRefused` with its name's status.

| route | body → answer | notes |
|---|---|---|
| `POST /api/store/session/challenge` | → `StoreChallenge` | browser's way, no session yet |
| `POST /api/store/session` | `StoreSessionCall` → `StoreSession`, and the cookie | browser's way; `401 no-session` with the check's code as `detail` when refused |
| `GET`, `DELETE /api/store/session` | → `StoreSession`; ends it | |
| `GET /api/store/machines` | → `StoreMachines` | every machine the head lists or a live certificate names; `store` once the hub has answered it a store call |
| `GET <m>/index` | → `StoreIndex` | a machine that left the org, or that never was in it, is `not-found` |
| `POST <m>/records` | `StoreRecordsRead` → `StoreRecordsReadAnswer` | an id the member may not read is answered as one that does not exist: in neither list. At least one record is answered when one is readable |
| `GET <m>/stream?kind=&project=&writer=&after=` | → `StoreStreamRead` | shown records above `after`, rising, at most `STORE_RECORDS_MAX` and a call's bytes |
| `GET <m>/bytes/<sha256>?kind=&record=` | → the file | M2's headers; `Range` |
| `PUT <m>/marks` | `StoreMarkCall` → `StoreMark` | |
| `PUT <m>/uploads/<sha256>` | the bytes → `StoreBytesAnswer` | `Content-Length` required |
| `POST <m>/presses` | `StorePressCall` → `StorePressView` | `201` when recorded, `200` for the same press again |
| `GET <m>/presses/<key>` | → `StorePressView` | its member's alone; the whole fate, receipt and verdicts |
| `POST <m>/presses/<key>/cancel` | → `StorePressView` | |
| `PUT`, `DELETE /api/store/push` | `StorePushCall`; `{ v: 1, endpoint }` → `{ v: 1 }` | a browser's session only |
| `GET /api/store/socket` | a WebSocket of `StoreFeedFrame`, text `ping` answered `pong` | closed `4403` when its session or its member ends |

- **The index is what a page reconciles against**; a feed frame only says when. `listed` is when the machine's latest list of the kind was taken, which is the copy's age the page shows. `private` is a count and nothing else. A press is in the index as a summary and its fate is read by its key: one answered press can hold fifty verdicts of 64 KiB each (H0's bounds), and an index that carried every fate could grow past reading.
- **A press's fate is `PressFate`**, H0's, unchanged; `at` on an answered one is what the page counts its seven days from.
- **A press's key is the page's to make, one a press** (Fleet View's V1); the hub takes each once a machine.

### The hub's parts (`apps/desk-hub/src/`)

```ts
// env.ts
STORE: DurableObjectNamespace<Store>;  STORE_BYTES?: R2Bucket;  STORE_ON?: string;  STORE_SITES?: string;
export function storeConfig(env: Env): { sites: string[] } | null;

// objects/store.ts
export const storeObjectName: (org: string, ref: string) => string;      // `${org}:store:${ref}`
export const storeBytesKey: (org: string, ref: string, sha256: Hex64) => string;
export type StoreCaller = { member: MemberId; device: string; owns: boolean };
export type Answer<T> = { ok: true; value: T } | { ok: false; error: string; message?: string; detail?: string };   // the Worker gives each error its status
export class Store extends DurableObject<Env> {
  // M1, the machine's side; each call also moves `heard`
  holds(): { lists: boolean; presses: boolean };
  takeList(list: StoreList): Promise<Answer<StoreListAnswer>>;
  takeRecords(call: StoreRecordsCall): Answer<StoreRecordsAnswer>;
  admitBytes(sha256: Hex64, length: number | null): Answer<{ key: string; admission: string }>;   // null: no readable Content-Length, answered bad-shape
  bytesHeld(sha256: Hex64, size: number, admission: string): Answer<StoreBytesAnswer>;   // not-wanted unless the row that admitted this upload still stands; the Store then deletes what was written, unless a newer row claims the key
  purge(): Promise<void>;
  // M2, a member's side
  index(caller: StoreCaller): StoreIndex;
  read(caller: StoreCaller, call: StoreRecordsRead): Answer<StoreRecordsReadAnswer>;
  readStream(caller: StoreCaller, at: { kind: string; project: string; writer: string; after: number }): Answer<StoreStreamRead>;
  file(caller: StoreCaller, at: { kind: string; record: string; sha256: Hex64 }): Answer<{ key: string; size: number; type: string }>;
  mark(caller: StoreCaller, call: StoreMarkCall): Answer<StoreMark>;
  // M3, the inbox
  admitUpload(member: MemberId, sha256: Hex64, length: number): Answer<{ key: string }>;
  uploadHeld(member: MemberId, sha256: Hex64, size: number): StoreBytesAnswer;
  takePress(caller: StoreCaller, press: Press, verdict: PressChecked): Promise<Answer<{ view: StorePressView; made: boolean }>>;   // `recorded` is the Store's clock
  fate(member: MemberId, key: string): Answer<StorePressView>;
  cancel(member: MemberId, key: string): Promise<Answer<StorePressView>>;
  handPresses(call: StorePressesCall): StorePressesAnswer;
  pressFile(sha256: Hex64): Answer<{ key: string; size: number }>;
  takeAnswers(call: StoreAnswersCall): Promise<StoreAnswersAnswer>;
}

// objects/relay.ts, reached through Machine as the relay's other calls are
relayStoreLink(): number | null;
relayStoreAsk(ask: { lists: boolean; presses: boolean }): void;

// objects/store-gate.ts, each reached through a Registry method of the same name
export type StoreWay = { session: Hex64 } | { proof: unknown; method: string; path: string; body: Hex64 | null };   // session: the SHA-256 of the cookie's token
export type StoreAudience = 'machine' | MemberId[];
export type StoreReport = {
  changed: Array<{ kind: string; whose: StoreAudience }>;             // what changed or left, by audience, each pair once
  presses: Array<{ member: MemberId; key: string }>;                  // M3
  notices: Array<{ kind: string; record: string; notice: string; line: string; whose: StoreAudience; session: string | null }>;   // M4
  privates: Array<{ kind: string; member: MemberId; count: number }>; // M4
};
keepsStore(): true;
// Every entry below takes the identity Access admitted and resolves it itself: one Registry call a request.
storeMachine(identity: AccessIdentity): Promise<Result<{ ref: string; org: string }>>;                       // a machine's principal, its bound ref, not gone; `409 no-ref | not-listed` as the socket answers
storeChallenge(identity: AccessIdentity): Result<StoreChallenge>;
storeSignIn(identity: AccessIdentity, call: unknown, origin: string | null): Promise<Result<{ session: StoreSession; token: string }>>;   // origin: the request's `Origin` header
storeSession(identity: AccessIdentity, way: StoreWay): Promise<Result<StoreSession>>;
storeSignOut(identity: AccessIdentity, way: StoreWay): Result<{ v: 1 }>;
storeCaller(identity: AccessIdentity, way: StoreWay, ref: string | null): Promise<Result<StoreCaller>>;   // ref null: a route that names no machine (owns false)
storeMachines(identity: AccessIdentity, way: StoreWay): Promise<Result<StoreMachines>>;
storeAdmitPress(identity: AccessIdentity, way: StoreWay, ref: string, press: unknown): Promise<Result<{ caller: StoreCaller; press: Press; verdict: PressChecked }>>;
storeChanged(ref: string, report: StoreReport): Promise<void>;                                      // the Store's, once a step that changed something
storeKeepPush(identity: AccessIdentity, way: StoreWay, call: unknown): Promise<Result<{ v: 1 }>>;
storeDropPush(identity: AccessIdentity, way: StoreWay, call: unknown): Promise<Result<{ v: 1 }>>;
```

The machine's routes are H0's `STORE_PATHS`, answered from `store-routes.ts` with a body of at most `STORE_CALL_MAX_BYTES` read by `readLimited`, each call's guard, and `STORE_REFUSALS`' statuses. A member's JSON body is read under the same bound.

### What the owner does

Nothing in this child does any of it. The dispatching session puts each on the owner's board when the pull request is merged.

1. **Now, or whenever:** deploy the hub as usual (staging, then production). With no `"store"` in a deployment's configuration this code runs with the store off and no bucket, and the deploy applies the new class's migration. After it, a rollback to a build before this one is refused by the platform; a fault is fixed forward.
2. **Before turning the store on:** turn R2 on for the Cloudflare account once, in the dashboard (it asks for a payment method; the cost is "What the store costs"), and make two buckets with no public access and no custom domain, named for the two Workers as the tool expects: the staging Worker's name followed by `-store`, and production's likewise.
3. **To turn it on for a deployment:** add `"store": "on"` to that deployment's configuration (a one-line change, merged as any other), put the hosted site's host or hosts, lowercase and exact, one line, comma-separated, in a file named `STORE_SITES` in that deployment's secrets directory (or the word `none` while Fleet Web has no host), and deploy. Staging first. To turn it off later, the field becomes `"off"` and is never removed: the hub then serves nothing of the store and still deletes on time.
4. **When Fleet Web's host exists** (Fleet View's FV1): its host goes in that file, and the hub is deployed again. Fleet Web's host goes into the hub's existing Access application as a second destination, listed after the hub's host, so a request through the site's host carries the token the hub already verifies and the hub's code does not change. Adding that destination to the deploy tool's Access plan, and the Access bypass for the site's manifest and icons, are Fleet View's FV1 (settled by Fleet View's writer with the hub's holder, 2026-12-03). H1 builds nothing for it.

### What H2, the kinds and Fleet Web hold to

- **H2.** `lists` in `store-ask` is true only when the hub holds no list at all for the machine; the machine sends its lists at every link whatever it says. A list is checked against the relay's present connection and refused `stale-link` until `store-ready` was answered on that connection. A file's `PUT` needs `Content-Length` equal to the size its record gives. A record lapsed by the hub's clock is not asked for again while the machine still lists it under the same digest. A missing or wrong `Content-Length` on a file is `bad-shape`. The hub's `heard` moves on any store call, and thirty days without one ends the machine's waiting presses as `machine-gone`. The hub serves no head of its own and keeps no copy of one: every check here reads the Registry's chain where it stands, and a machine reads the state by the route it has (`GET /machine/org/state`). A press is answered only once it was handed, and a part for a waiting press is named in neither list.
- **H3 to H5, H10.** **`cause` on `notify` is a promise:** an endpoint sends `cause: 'question'` or `'message'` only for a kind it syncs to the store on that link, and no cause otherwise, since the hub leaves the older push unsent on its word (M4). The hub reads the envelope and nothing else, with one exception: a `task` is its machine's owners' whatever its `whose` says. A receipt-answered press takes a line's verdict until thirty-seven days from its signing. `whose` decides every reader. A notice is pushed once for an id, and again only under a new id or after its record left the hub and returned. A file is served inline only for the seven types of M2. A kind's first sync, and its first after the kind was off, announce nothing. A read mark is by stream.
- **Fleet Web and H8.** Z4 above. A feed frame is a hint. A real browser signs in on a deployed hub only. The hub's `/api/*` guard stays in front of these routes, so the site's Worker forwards a request with its URL's origin as the browser sent it. A browser's cookie is `__Host-` prefixed, which a page served over plain HTTP other than a loopback one cannot hold.

## For the composite's writer

Sentences of the composite this child makes false or incomplete, each with the replacement proposed. The binding ones stand until the writer rules.

1. **Section 7's table, "a press … its key and its answer 7 days more".** *Proposed:* "seven days after it ended; for a press a receipt answered, thirty-seven days from its signing, so a line's verdict that comes days later finds its press." H0's transcript "an answer not confirmed" says "a week and more later" for the same moment.
2. **Section 7, "The hub removes it then, by its own clock".** *Proposed:* add "and keeps the record's id and digest, and nothing else of it, until the machine's list drops it, so a machine that still lists it is not asked for it again."
3. **Section 7's table, "everything of a machine: 30 days after its last sync".** *Proposed:* "its copy and files; the presses it never answered then read `machine-gone` for seven days."
4. **Section 2, "is marked as a download for anything that is not an image or a video".** *Proposed:* "is shown inline only for a short list of raster image and video types, and is a download otherwise, an SVG among them."
5. **Section 8, "a subscription says what it reads, in a column the hub adds"** (H0's item 9 proposed a list of capabilities). *Proposed:* "a subscription for the store is registered under a session of the hosted site, on a route of the store's, and lists the kinds it reads, in a side table."
6. **Section 8, "For a question or a message on a machine that syncs", and "So that frame says which cause moved its count".** *Proposed:* "the frame carries a cause of question or message only for a kind its machine syncs to the store on that link, and the hub decides by the frame." Which child has the endpoint send it is not said anywhere: H4 for a question and H5 for a message.
7. **Section 11, "For each member and each session, the hub keeps how far that member has read".** *Proposed:* "for each member and each stream (a writer in a project), by the stream's number."
8. **Section 12, "The hub also holds a signed-in session to one listed device, by checking the same certificate a press carries".** *Proposed:* "A browser holds a session made by Fleet View's V1; the MAWS app signs each request with its device's key. A request that carries neither is refused."
9. **Section 6, the list of places, and "for a question or a message it reads the owners the machine wrote on the envelope".** *Proposed:* add the index's status and the intake's answer; the table "Where something leaves the hub" in this document is the whole list. And: "a task is its machine's owners' at the hub whatever its envelope says."
10. **Section 17, "What the bucket and the store object cost".** *Proposed:* "What the store costs" in this document.
11. **Section 7's table, "everything of a machine … at once when the machine leaves the org"**, and acceptance 7, "A Mac removed from the org leaves nothing" (binding by section 7's mark; the dispatching session ruled the form on 2026-12-03). *Proposed:* "served to no one from the state that drops it, and removed within a day, so a certificate's renewal gap or a removal undone within the day loses nothing; a machine has left when the head lists its ref no more and no certificate for it is live."
12. **H1's edges, "the owner makes the bucket, for production and for staging".** *Proposed:* add "turns R2 on for the account, and gives each deployment the hosted site's hosts as a deploy input."

13. **Section 4, "its states at the hub", and Z3.** *Proposed:* add "a machine's answer is taken only for a press that was handed."
14. **Section 8, "at most one push sent for a notice".** *Proposed:* add the two limits M4 accepts: a question that arises during its kind's first sync, and a notification at the moment a store subscription is registered or dropped.

## Outcomes & Retrospective

Pending: written at the finish.
