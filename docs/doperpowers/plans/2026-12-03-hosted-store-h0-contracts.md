# The hosted store, H0 — the store's contracts: execution (2026-12-03)

> **Composite:** `docs/doperpowers/specs/2026-12-03-hosted-store-design.md`, child **H0** (The store's contracts). **Parent pin:** `6efed69ad` (master, the merge of #1001; the owner's approved baseline is `62385ec88`). **Ticket:** MAWS #1003. The child's section in the composite ("### H0: The store's contracts") is its spec; its design is the composite's sections 1, 3, 4 and 5 (binding where marked), section 8's notice, section 12's table and section 17's two unknowns that are H0's. This document restates none of it.
>
> **Written against:** MAWS master at `6efed69ad`. Every fact below about what exists was read there and names its file and symbol.
>
> **Advice taken, and from whom.** All of it advice; each decision below is this document's and says why. *Fleet View's writer* (who builds the hosted site and its sign-in): the certified key, its certificate that names no device, and what a machine checks for a browser's press. *The hub's holder:* the fence on the relay's connection number and when its nudge is sent, the push capability as a list, the press rule naming its classes and the passkey's relying party, the platform's limits. *The sheet's holder:* a sheet press's fate comes back under the press; a press that meets an older door is refused before it; what a receipt is, and the one field of it a member may not be sent. *B4.1's grounding:* sizes, and that the app's wire takes additions only.

## Purpose

The hub and each Mac are about to be built by different hands (H1, MAWS #1004; H2, MAWS #1005), and Fleet Web by a third. After this child the three build against one set of files in `apps/org-protocol/`: every shape the store's two sides exchange is a type with a guard that refuses a key it does not know, with fixtures both sides replay, and the one thing the design only inferred is shown: a press signed by a real browser's WebCrypto verifies, unchanged, in Node and in the Worker's runtime.

**How to see it working.** `scripts/ci-gate.sh . --gates static,unit,e2e:desk-web` on the branch's head is green. In its `unit` log the `org-protocol` project runs the `store-*` suites, among them the committed presses that Chromium and WebKit signed, verified in Node and again in workerd, and the measurement that the bounds rest on. In its `e2e:desk-web` log `store-press.spec.ts` signs a press in each browser with a key the page cannot export and verifies it in Node.

**What it must not be.** Not a second definition of a kind's own content: a record's body, a press's lines and a door's answer are carried and never read here (the composite's section 1: "the engine on either side knows nothing more of a kind"). Not a change to any shape in use: the org's state, a device's entry, RL1's existing frames and the app's wire read as before.

## Progress

- [x] (2026-12-03) This document written against `6efed69ad`.
- [x] (2026-12-03) The document's buildability review (one `doperpowers:adversarial-reviewer` round): twelve findings, all taken, each in the section it bears on (the streams' digest and their owners; a record not yet whole stays wanted and a file's upload repeats; the list's fence held where it is installed; the presses call's continuation; every answer part disposed of once; nothing answered before the org's state is read afresh; a receipt a member may be sent; the site named, in place of the hub's host refused; one credential, one device; the list's bound with its status; the first lists' notices by a baseline).
- [x] (2026-12-03) The shapes sent to the sheet's holder, the hub's holder and Fleet View's writer through the dispatcher; all three answered, and what each said is folded: the arriving press held to the present (Fleet View's writer); a receipt is the door's printed object but for the successor it may not name, and a busy door is no receipt (the sheet's holder); the nudge on the socket it names, once welcomed, and again at every reconnect, with three notes for H1 (the hub's holder). The dispatcher ruled the fork: certificates are the hosted site's passkeys' alone.
- [x] (2026-12-03) M1 — the contracts, their guards, fixtures and proofs. Red first: the suites against modules that refused everything failed for what was missing (run 47140011971). The browser spec passed in Chromium and WebKit on its first run, and its presses are `vectors/store-browser.json` (run 47144095301).
- [x] (2026-12-03) The branch review (doperpowers:review-code, medium, at `d963020e1`): fourteen findings, all taken, each in the section it bears on. No second round.
- [x] (2026-12-03) The gates on the built head, `13c28f7ec`: `static`, `unit` and `e2e:desk-web` green (run 47146826449). The commit after it changes this document alone.
- [x] (2026-12-03) The pull request opened, #1013.
- [ ] The merge, which is the landing architect's.

## Acceptance

The composite's H0 acceptance, cut into clauses. Each is seen in a named suite; "refuses" means the guard answers false.

1. **The record.** `isStoreEnvelope` takes the fixtures' envelopes and refuses each with one key more, one key less or one value out of rule; `recordDigest` changes when the envelope's `whose` changes and the body does not; the digest of the pinned fixture equals the hexadecimal written in the suite (computed outside the package). *(store-record)*
2. **The sync.** The list in both forms, the hub's two answers, the records call and its answer, the bytes answer and the refusal body each have a guard held to exact keys; the largest list either form admits, its status at its largest too, is under a call. The four transcripts the composite names (a list answered twice, a record sent for an older list, a call under an older link, an answer not confirmed) and a fifth (a press handed twice) are fixtures in which every body passes the guard of its call and every refusal is one `STORE_REFUSALS` names. *(store-sync, store-fixtures)*
3. **The press.** A press signed by a native device's channel key and one signed by a certified key both pass `checkPress`; each of these is refused with the refusal and detail written beside it in the suite: one key more; another org; another machine; signed 31 days ago; signed two minutes ahead (`too-new`, which a machine does not send as an answer); a member the state does not list; a device listed for another member; a `web-cards` device signing with its own channel key; a `native-mac` device carrying a certificate; a certificate whose assertion is over another certificate, from another origin, for another relying party, without user verification, or by a credential that is no listed passkey of the member; a certified press that names another of the member's devices than its certificate's; a certificate longer than 30 days; a press signed outside its certificate's dates; a certificate from a passkey whose relying party is not a site the verifier names (the old phone page's among them); a credential two of the member's devices list, or a passkey another member's device lists too; a changed line under an unchanged signature. An arriving press, as the hub checks one, is also refused when it was signed more than a minute from the present or its certificate is not good at the present as well as at its signed time. A press's fingerprint is the same for the same act and another for another act under one key. *(store-press)*
4. **Three runtimes.** `vectors/store-browser.json` holds at least one press signed in Chromium and one in WebKit, each by a key made non-extractable in the page, with the canonical text the page signed. Each verifies in Node and in workerd, and the canonical text Node computes from the press equals the page's. `apps/desk-web/e2e/store-press.spec.ts` makes fresh ones in both browsers on every run and verifies them in Node. *(store-browser, store-workerd, the desk-web spec)*
5. **The answer.** The three parts of an answer, the confirmation and the fate have guards held to exact keys; every refusal of the composite's section 4 that a machine sends is in `PRESS_REFUSALS`; a fate with both an end and a receipt is refused; a page of presses takes a press out of shape that has a key, and refuses one that promises more with nothing to continue from; one part sent twice, or both confirmed and gone, is refused. *(store-answer)*
6. **The notice, the nudges and the names.** `isStoreNotice`, `isStoreReady` and `isStoreAsk` are held to exact keys; `RL1_CAPABILITIES.store` and `PUSH_CAPABILITIES.storeNotice` exist; a `notify` frame with a `cause` of the three named passes `isNotify`, one with another value does not, and one with none passes as before. *(store-sync, relay)*
7. **The class table.** `PRESS_SIGNERS` names each device class's one signer form. For a `web-cards` device the suite shows the four things together: its certified press is taken for every kind name; `signerFor` still gives it no key for a `hub/` writer; `isDevice` still refuses it a step-up key, so it endorses nothing; and `verifyWebAuthn` over an action answers as before the change (the committed vectors replay with no failure). *(store-class, vectors)*
8. **No state changes shape.** An org state that lists a browser paired to the hosted site (a `web-cards` device, `webcrypto`, a passkey whose relying party is another host than the hub's) is taken by `isSignedOrgState` and `stateInvariants`; and `git diff 6efed69ad -- apps/org-protocol/src/shapes.ts apps/org-protocol/src/org-state.ts` is empty, so the reader of before this child is the reader that took it. *(store-class; the diff is Concrete Steps')*
9. **The bounds.** In workerd, a SQLite row holds a text of `STORE_CALL_MAX_BYTES` and returns it equal; the largest list the guards admit serializes within `STORE_CALL_MAX_BYTES`; the suite prints the largest row text the runner took and the time the largest list took to check, and those numbers are written beside the constants under Interfaces. *(store-workerd)*

## Execution

**Verification.** One buildability review of this section by the `doperpowers:adversarial-reviewer` agent before the build. The branch is reviewed through doperpowers:review-code at **medium** (the composite's Verification names H0's rung). The shapes go for advice to the sheet's holder, the hub's holder and Fleet View's writer before the merge (the composite's H0 edge), through the dispatching session.

**Constraints that bind the milestone.**

- **Nothing of MAWS is built, installed or run on the authoring MacBook.** Every check is a hosted gate: `scripts/ci-gate.sh` from the worktree tests the committed head on GitHub Actions (the repository's own launcher of `.github/workflows/gate.yml`; ci-kit's `ci-gate` refuses this repository and names it). So the red and the green of each test-first cycle are gate runs, and a file that is committed must already be the whole of what the gate needs.
- **No new dependency.** A changed lockfile needs an install, which this machine does not run. The package's own `esbuild` and `miniflare`, and desk-web's `@playwright/test` and `vite`, are what the proofs use.
- **The package is runtime-neutral** (`apps/org-protocol/tsconfig.json`, `types/neutral-runtime.d.ts`; the lint rule on `apps/org-protocol/src/**` refuses `node:*`): WebCrypto and plain TypeScript, `.ts` import extensions, erasable syntax only.
- **A guard refuses a key it does not know** (the package's rule, `shapes.ts`'s header: a signed document has one meaning to every verifier). The one exception is inherited: `isNotify` reads the keys it names and passes over others, which is what lets today's hub take a `notify` that carries `cause`.
- **Additions only.** No field of `OrgState`, `Device`, `Listing`, `Action` or an existing RL1 frame changes or becomes required; `shapes.ts` and `org-state.ts` are not edited (acceptance 8). `src/shared/ipc/wire.ts` is not touched.
- **MAWS is public.** No host name, address, account or path of the owner's in code, fixtures, this document or the pull request. A fixture's hosts end in `.test`.
- **Binding inheritance:** the composite's section 1 (one structure; a kind's content is the kind's), section 3 (the machine pushes what it holds, the hub asks for what it lacks), section 4 (a press is the act as the door will take it, with what the owner was shown; the bound is judged where the line is applied) and section 5 (what a machine checks). **Contracts owned:** Z1, Z2, Z3.

### M1 — The contracts, their guards, fixtures and proofs

**What exists at its end.** The modules, fixtures and suites of Interfaces, exported from `org-protocol`, `org-protocol/vectors` and `org-protocol/test-support`; the desk-web spec; acceptance 1 to 9 green on the hosted gates.

**What it touches.** `apps/org-protocol/src/` (new: `store.ts`, `store-sync.ts`, `store-press.ts`, `store-answer.ts`, and `store-shape.ts`, the guards' shared rules, which the package does not export; edited: `relay.ts`, `webauthn.ts`, `action.ts` to export the assertion's guard, `types.ts` for two signing domains, `index.ts`), `apps/org-protocol/vectors/` (new: `store.ts`, `store-replay.ts`, `store-browser.json`; edited: `index.ts`), `apps/org-protocol/test-support/` (new: `store-signer.ts`; edited: `index.ts`), `apps/org-protocol/test/` (new suites and `support/store-workerd-entry.ts`), `apps/desk-web/e2e/store-press.spec.ts` with its page entry, and `apps/desk-web/playwright.config.ts` for one WebKit project that runs that spec alone.

**Decisions that are this milestone's.**

- **The order of work.** (1) The suites for the guards and the checks, with the modules as stubs that answer false or throw, committed and seen RED on `unit` for the reason each test names. (2) The modules, seen GREEN on `static,unit`. (3) The desk-web spec and an empty `store-browser.json`, seen GREEN on `e2e:desk-web` while `store-browser` is RED for want of presses; the spec prints each browser's press on one line that begins `STORE-BROWSER-PRESS `; those lines, read from the gate's log, become the file. (4) `static,unit,e2e:desk-web` GREEN at the head.
- **The browser signs with the package's own code.** The spec bundles `e2e/store-press.entry.ts` (which imports `org-protocol`) with vite's `build` in library mode, writing nothing to disk, adds it to a page of the suite's hub double (loopback, so a secure context) that does not run the app, and calls it. The page makes the key with `generateSigningKey(false)`, signs with `signPress`, and returns the press, the public point and the canonical text. Signing bytes that Node canonicalized would prove the curve and nothing of the canonical form, which is the part an engine could write differently. *Lost:* a browser mode for the package's own vitest (a new dependency and a browser in the `unit` job, which starts none).
- **The committed browser presses are made on the gate's runner, not on a person's machine.** They are what lets workerd verify a browser's signature: the `unit` job has workerd and no browser, the desk-web job a browser and no workerd. The file's `about` says how it is made again. A press in it stays valid while `pressSigningInput` is unchanged; a change to that function is a change of the signing domain's version.
- **The measurement is a probe Worker of the package's own**, with one SQLite object, in Miniflare as `test/workerd.test.ts` starts it. The hub has no store object to measure (that is H1), and workerd is what both the hub's suites and its local runner (`apps/desk-hub/local/run.ts`, `wrangler dev`) run on. The suite asserts only capacity (acceptance 9) and prints times: a raw time bound outside a measured job breaks the gate's promise (`.github/workflows/gate.yml`, the `ci-kit-vm-contract` comment).
- **`verifyWebAuthn` is cut in two, behaviour unchanged.** `verifyAssertion` takes any challenge and does every check but the counter; `verifyWebAuthn` calls it with the action's digest and then judges the counter. A certificate's check passes no counter: a passkey the owner's account syncs reports zero (Fleet View's writer's input), and a certificate is not replayable into anything but itself.
- **Fixtures are a TypeScript module and one JSON file.** `vectors/store.ts` builds its records with the package's own digest, so a fixture cannot disagree with the function, and one digest is pinned as a literal computed outside the package so the function cannot drift unseen. Its consumers are the hub's suites, the endpoint's and the site's, all TypeScript; sminos reads none of these shapes.
- **What a suite must pin beyond acceptance:** that a guard refuses a value with a prototype other than `Object`'s; that `checkPress` reads `certified` only for the class the table gives it; that a stream entry whose count is above what its range can hold is refused, and one whose `from` is above its `to` is refused (a stream with nothing kept is left out of the list).

**What it does not touch.** `apps/desk-hub/` and `src/endpoint/`, `src/mawsd/` (H1, H2). The hub's routes for a member, and the push payload (Z4, H1's with Fleet View's writer). Any kind's body, lines, bound or door answer (H3 to H5, H6). `apps/desk-web/src/`. The org state's guards.

**What it proves.** Acceptance 1 to 9.

## Concrete Steps

All from the worktree, `.claude/worktrees/hosted-store-h0`, on branch `hosted-store-h0`. `scripts/ci-gate.sh` tests the committed head and needs it pushed nowhere first: it pushes a `ci/` ref itself and removes it.

    scripts/ci-gate.sh . --gates unit --affected          # while iterating: the suites the change can reach
    scripts/ci-gate.sh . --gates static,unit              # typecheck, lint and the whole unit suite
    scripts/ci-gate.sh . --gates static,unit,e2e:desk-web # the head, before review and before the pull request

Expected, near the end: `ci-gate: run <id> success`. A red run names each failed job, and its transcript is kept under the directory the script prints.

Reading the browser's presses out of a green `e2e:desk-web` (step 3 of the order of work):

    gh run view <run-id> --log | grep -o 'STORE-BROWSER-PRESS .*' | sed 's/^STORE-BROWSER-PRESS //'

Each line is one JSON object `{ browser, pub, canonical, press }`; `vectors/store-browser.json` is `{ "about": …, "presses": [ … ] }` of them.

Acceptance 8's second half:

    git diff 6efed69ad -- apps/org-protocol/src/shapes.ts apps/org-protocol/src/org-state.ts   # prints nothing

## Interfaces and Dependencies

Everything is exported from `org-protocol` (`apps/org-protocol/src/index.ts`) unless a path says otherwise. Times are `isIsoMillis` strings. A *JSON object* below is a plain object RFC 8785 can write (`canonicalizable`). `Hex64` is 64 lowercase hexadecimal digits.

### Z1 — the record (`src/store.ts`)

```ts
export const STORE_KINDS = { task: 'task', question: 'question', message: 'message' } as const;
/** A kind's name; the three above today, and any other of this grammar (H10's, Fleet View's). */
export const isStoreKind: (v: unknown) => v is string;        // /^[a-z][a-z0-9-]{0,31}$/
export const isStoreId: (v: unknown) => v is string;          // /^[A-Za-z0-9][A-Za-z0-9._:~\/@-]{0,199}$/
export const isStoreKey: (v: unknown) => v is string;         // /^[A-Za-z0-9._:-]{8,128}$/  (the sheet's key grammar; a UUID fits)

export type StoreWhose = { of: 'machine' } | { of: 'session'; session: string; project: string | null; owners: MemberId[] };
export type StoreBytes = { sha256: Hex64; size: number; type: string };
export type StoreNotice = { id: string; line: string };
export type StoreStreamAt = { project: string; writer: string; seq: number };
export type StoreEnvelope = {
  v: 1;
  kind: string;
  id: string;                 // unique among the machine's records of the kind
  stream?: StoreStreamAt;     // on a record of a kind kept by streams, and only there
  whose: StoreWhose;
  lapses: string | null;      // when the hub removes it by its own clock; null where the machine cannot say
  bytes: StoreBytes[];        // at most STORE_RECORD_MAX_FILES, no sha256 twice
  notice?: StoreNotice;
};
export type StoreBody = Record<string, unknown>;              // the kind's own shape: stored, served, never read
export type StoreRecord = { envelope: StoreEnvelope; body: StoreBody };
export const recordFits: (record: StoreRecord) => boolean;      // within STORE_RECORD_MAX_BYTES
export type StoreStub = { stub: 'too-large'; title: string; state: string };

export function recordDigest(envelope: StoreEnvelope, body: StoreBody): Hex64;   // sha256Hex(canonicalize({ body, envelope }))
export function recordBytes(envelope: StoreEnvelope, body: StoreBody): number;   // UTF-8 length of that canonical text
export function whoseDigest(whose: StoreWhose): Hex64;                           // sha256Hex(canonicalize(whose))
export const PUSH_CAPABILITIES = { storeNotice: 'store-notice' } as const;
```

- **`whose` is on the envelope, with the session and its owners written by the machine**, so the hub needs no table of kinds: `of: 'machine'` is read against the org's state, `of: 'session'` against `owners` (sorted, distinct, at least one and at most `STORE_OWNERS_MAX`). The session rides there because the read mark and the removal of a session's messages are by session.
- **A notice's `id` is a store key and its `line` at most 240 characters**; a private record's notice is an id with no line and rides the list's status, below.
- **A session, a project and a writer are names of one grammar** (`isStoreName`: letters, digits and `. _ : ~ / @ -`), which is what the ids and writers in use are made of. So a list's length in characters is its length in bytes, and the hub can always write the canonical text it digests a list by.
- **A stub is a body**, since only a page reads it (H7); its envelope is the record's own, with `bytes` empty.
- **The digest is synchronous and hexadecimal** (`sha256Hex`, which the package already has for a writer stream's name): a list of 2,500 records is digested in one pass with no promise each, and a file's id beside it is hexadecimal too.

Bounds, each a named constant:

| constant | value | from |
|---|---|---|
| `STORE_CALL_MAX_BYTES` | 1,048,576 | one JSON call or answer of a machine; what the hub already allows a signed org state (`STATE_LIMIT`, `apps/desk-hub/src/worker.ts`) and RL1 a frame |
| `STORE_RECORD_MAX_BYTES` | 524,288 | `recordBytes`; a larger record arrives as a stub. Half a call, so a record and its call's wrapper always fit; a sixteenth of the platform's row (8 MB a string or a row, Cloudflare's Durable Objects limits page as read on 2026-12-03; the composite's grounding had October's 2 MB) |
| `STORE_LIST_MAX_ENTRIES` | 2,500 | a whole list; at the longest id and digests an entry is under 370 bytes, so the largest list is under a call |
| `STORE_LIST_MAX_STREAMS` | 2,000 | a stream list, by the same sum (a project is at most 64 characters and a writer 160) |
| `STORE_OWNERS_MAX`, `STORE_PRIVATE_MAX`, `STORE_PRIVATE_NOTICES_MAX` | 64, 16, 32 | a session's owners; the owner sets a status counts apart; the notices one of them carries. They bound a status at about 100 KB, which the largest list still has room for |
| `STORE_RECORDS_MAX` | 64 | records in one records call, presses in one page, answer parts in one answers call. Their bytes together are within a call, which is whoever builds the batch's to hold (`storeCallFits`) and the hub's where it reads a body; the guards hold the shapes and the counts |
| `STORE_RECORD_MAX_FILES` | 64 | files one record names |
| `STORE_FILE_MAX_BYTES` | 67,108,864 | the board's own bound on a video (the composite's grounding) |
| `STORE_PRESS_MAX_BYTES` | 262,144 | the UTF-8 length of a press's canonical text, its signature and its certified key included |
| `STORE_PRESS_MAX_LINES` | 50 | the composite's section 4 |
| `STORE_PRESS_MAX_FILES` | 32 | files one press brings |
| `STORE_ANSWER_MAX_BYTES` | 65,536 | a receipt's or a verdict's canonical text |
| `STORE_PRESS_MAX_AGE_MS` | 30 days | section 5, rule 5; also the longest certificate (`STORE_CERT_MAX_MS`) |
| `STORE_CLOCK_MS` | 60,000 | how far ahead a press may be signed (`FRESH_MS`) |

A list within these counts is within a call, so a machine has one thing to judge: where what it holds would pass any of them (the entries, the streams, the owner sets) it sends no list at all, never part of one, and its copy stands (the composite's rule for a board too large for its reader). Measured in workerd on the gate's runner (run 47141791813, `store-workerd`): a SQLite row took a text of 8,388,608 bytes and refused one of 8,454,144, so the runner holds the platform's 8 MB and a record at its largest is a sixteenth of a row; the largest whole list the guards admit, its status at its largest, is 1,006,352 bytes, under a call by 42 KB, and workerd read and checked it in 8 to 14 ms with the request included.

### Z1 — the sync (`src/store-sync.ts`, and two frames in `src/relay.ts`)

```ts
export const STORE_PATHS = { list: '/machine/store/list', records: '/machine/store/records', bytes: '/machine/store/bytes/', presses: '/machine/store/presses', answers: '/machine/store/answers' } as const;
export const storeBytesPath: (sha256: Hex64) => string;

export type StorePrivate = { owners: MemberId[]; count: number; notices: string[] };
export type StoreStatus = { on: boolean; readOnly: boolean; set: number | null; private: StorePrivate[] };
export type StoreEntry = { id: string; digest: Hex64; whose: Hex64 };
export type StoreStream = { project: string; writer: string; whose: Hex64; from: number; to: number; count: number; digest: Hex64 };
export function streamDigest(seqs: readonly number[]): Hex64;   // sha256Hex(canonicalize(the numbers kept, rising))
type ListHead = { v: 1; link: number; list: number; kind: string; status: StoreStatus };
export type StoreList = (ListHead & { form: 'whole'; entries: StoreEntry[] }) | (ListHead & { form: 'streams'; streams: StoreStream[] });
export type StoreStreamWant = { project: string; writer: string; after: number | null; held: number };
type AnswerHead = { v: 1; link: number; list: number; kind: string };
export type StoreListAnswer = (AnswerHead & { form: 'whole'; want: string[] }) | (AnswerHead & { form: 'streams'; want: StoreStreamWant[] });

export type StoreRecordsCall = { v: 1; link: number; list: number; kind: string; records: StoreRecord[] };
export type StoreRecordTaken = { id: string; taken: true; digest: Hex64; lacks: Hex64[] } | { id: string; taken: false; why: 'other-digest' | 'not-listed' | 'too-large' };
export type StoreRecordsAnswer = { v: 1; link: number; list: number; kind: string; records: StoreRecordTaken[] };
export type StoreBytesAnswer = { v: 1; sha256: Hex64; size: number };

export const storeCallFits: (value: unknown) => boolean;      // the JSON a call or an answer sends, within STORE_CALL_MAX_BYTES
export const STORE_REFUSALS = { 'bad-shape': 400, 'not-found': 404, 'stale-link': 409, 'stale-list': 409, 'list-reused': 409, 'not-wanted': 409, 'too-large': 413, 'hash-mismatch': 422 } as const;
export type StoreRefused = { error: keyof typeof STORE_REFUSALS; message?: string };

// src/relay.ts
RL1_CAPABILITIES.store = 'store';
export type StoreReadyFrame = { t: 'store-ready' };                                           // machine to hub
export type StoreAskFrame = { t: 'store-ask'; link: number; lists: boolean; presses: boolean; sites: string[] }; // hub to machine
export type NotifyCause = 'question' | 'message' | 'request';
export type NotifyFrame = { t: 'notify'; session: string; project: string; kind: NotifyKind; pending: number; cause?: NotifyCause };
```

The calls. Each is a POST of JSON under the machine's credential unless it says otherwise; a refusal is `StoreRefused` with the status `STORE_REFUSALS` gives its name.

| call | body → answer | refused |
|---|---|---|
| `STORE_PATHS.list` | `StoreList` → `StoreListAnswer` | `stale-link`: `link` is not the machine's present, welcomed connection, or is below a link the store has taken a list of. `stale-list`: `list` is below the last taken for this kind on this link. `list-reused`: the last taken number, with other content. |
| `STORE_PATHS.records` | `StoreRecordsCall` → `StoreRecordsAnswer` | `stale-list`: `(link, list)` is not the latest list taken for the kind. Each record is taken or not by itself: one over `STORE_RECORD_MAX_BYTES` is answered `too-large` and the rest of its call is taken, so the call's guard holds a record's shape and not its size (`isStoreRecord`, `recordFits`). |
| `PUT storeBytesPath(sha)` | the file's bytes → `StoreBytesAnswer` | `not-wanted`: no record the hub holds for the machine names it. `hash-mismatch`. `too-large`. A file the hub already holds is answered as the first time when the bytes sent are the same, refused `hash-mismatch` when they are not, and never written over. |
| `STORE_PATHS.presses` | `StorePressesCall` → `StorePressesAnswer` (Z3) | |
| `GET storeBytesPath(sha)` | → the bytes of a file that a press not yet answered names | `not-found` |
| `STORE_PATHS.answers` | `StoreAnswersCall` → `StoreAnswersAnswer` (Z3) | |

- **`link` is the relay's connection number, not RL1's generation** (the hub's holder's advice, taken). A generation is counted for a machine's name and starts again after a rename (`apps/desk-hub/src/objects/relay.ts`, its header); the relay's `conn` is counted for the ref and never falls. The hub tells it in `store-ask`, so the welcome keeps its shape; a machine sends `store-ready` once welcomed with `store`, and makes no call before a `store-ask` has named its link. The relay sends `store-ask` only on the socket whose connection it names, and only once that socket is welcomed; every reconnect gets one of its own with the new link, so a list still on the way under the old one is refused `stale-link` and sent again (the hub's holder's two conditions). The number identifies no machine: the hub knows the caller by its credential, and the link only tells a stale process from the present one.
- **The fence is asked once a list** (the same advice): the hub checks `link` against the relay when a list arrives, and the store refuses, in the step that installs a list, one whose link is below the highest link it has taken a list of. The relay and the store are two objects, so without the second half a list of the link before, checked a moment before the reconnect, could be installed after the new link's list and put back what that one dropped. The rule has a condition: the store is keyed by the org and the machine's ref, as the relay object is, because the connection number is counted for the ref. A store keyed by a name, or one that outlived an enrollment under a new ref, would see the count start again at one and refuse that machine for good. Records name the list they answer and are checked against the latest list taken; bytes are checked against what the held records lack. So an upload under way survives a short drop of the socket, and a call from a link before the present one can put back nothing a newer list dropped: its list is refused, and its records name a list that is no longer the latest. The presses call and the answers call name no link: a press handed to an older process is handed again and applied once by its key, and an answer is the door's whichever process carries it.
- **The same list again is answered again** from what the hub lacks at that moment; the hub keeps the last list's number and the digest of its canonical text for each kind, which is what tells a resend from `list-reused`.
- **What a whole list's answer wants** is every record the hub lacks, holds under another digest, or holds under that digest and not yet whole. The last is what lets a machine that restarted between a record and its files find out what is missing: it sends the record again and the records answer names the files the hub lacks at that moment. A file sent again after its answer was lost is answered as the first time. Where a record's `whose` differs from the copy's, the hub stops serving the copy when the list arrives and serves nothing of that record until the new one is whole (the composite's section 3).
- **A stream is a writer in a project**, since a writer's numbers start again in another project. Its list entry gives the range of numbers the machine keeps, how many records lie in it, the digest of exactly those numbers (`streamDigest`), and the digest of whose the stream is. A journal drops by age and not by number, so neither a range nor a count says which records are kept; the digest does. The hub, for each stream: removes every record of a stream the list does not name, and every record below `from` or above `to`; where the entry's `whose` is not its copies', drops them at once and wants all, and takes a record of the stream only where the digest of its envelope's `whose` is the entry's (a copy kept aside would keep its old envelopes under numbers the new ones share); where the digest of the numbers it holds equals the entry's, wants nothing; where it holds as many as `count` or more and the digests differ, drops the stream's copy and wants all (`after: null`, `held: 0`); where it holds fewer, names the highest number it holds and how many it holds up to it (`after`, `held`). The machine sends what lies above `after` when it counts `held` records of its own up to there, and the whole stream when it does not. Every case ends with the two digests equal within three lists: a hole or a stranger below `after` shows as a count that disagrees or as a digest that still differs once the counts agree. The hub keeps a stream's record once by its number, so a record sent again changes nothing.
- **`status` rides every list**, for every kind: whether the kind is on at the machine, whether the machine is read-only, the version of the kind's published set its door takes (`null` where the kind has none), and the private counts, one for each set of owners. It is what the composite's section 9 calls the board's own record, made every kind's because section 5's rule 4 is every kind's. A kind that is off sends an empty list with `on: false`, and a list that says off and names a record is refused, since it says two things. A private count's `notices` are ids with no line.
- **`store-ask` says what to ask for**: `lists` when the hub holds nothing for the machine or has lost a kind, `presses` when one waits. The hub sends it in answer to `store-ready`, when a press arrives, and when it finds it holds nothing. Its `sites` are the hosted site's hosts, from the hub's own deploy settings (Z2 says what they are for); at most 8.
- **`cause` on `notify`** says which of the three moved the count, so the hub can leave a question's or a message's older push unsent to a subscription that reads the store's notice (the composite's section 8) and keep sending a live request's.
- **Notices before a baseline.** For each machine and kind the hub keeps whether it has a baseline: it has one from the moment every record a list wanted has arrived whole, and loses it only with the machine's copy. Until then it pushes for no notice and records every id it is sent, a private count's among them, as already pushed (section 8: what was already waiting is not announced). A link that drops between the first list and its records therefore announces nothing when the next link lists the same backlog. That is H1's to build and is said here because the machine relies on it: it sends the same ids every time and keeps nothing to know a first sync by.

### Z2 — the press (`src/store-press.ts`; two domains in `src/types.ts`)

```ts
SIGNING_DOMAINS.storePress = 'smns-store-press-v1';
SIGNING_DOMAINS.storeCert = 'smns-store-cert-v1';

export type PressLine = { key: string; [field: string]: unknown };
export type PressCertificate = { v: 1; org: string; member: MemberId; key: B64; from: string; until: string };
export type CertifiedKey = { certificate: PressCertificate; assertion: WebAuthnAssertion };
export type Press = {
  v: 1;
  key: string;                          // the press's own name at the hub and on the machine (a store key)
  org: string;
  machine: string;                      // the machine's ref
  member: MemberId;
  device: string;
  kind: string;
  record: string | null;                // null for an act that names no record (a reply, a channel act)
  bound: Record<string, unknown> | null; // what the owner was shown of the record; the kind's own shape
  lines: PressLine[];                   // 1 to STORE_PRESS_MAX_LINES, the door's own lines, no key twice
  bytes: Hex64[];                       // the files it brings, none twice
  signed: string;                       // the signer's clock
  certified?: CertifiedKey;
  sig: Sig;
};
export type UnsignedPress = Omit<Press, 'sig' | 'certified'>;
export type StoredPress = { press: Press; recorded: string };   // as the hub hands it: `recorded` is the hub's clock

export function pressFingerprint(press: UnsignedPress | Press): Hex64;                     // sha256Hex of the canonical text the signature covers
export function pressSigningInput(press: UnsignedPress | Press): Uint8Array<ArrayBuffer>;  // signingInput(storePress, press without sig and certified)
export function certificateDigest(certificate: PressCertificate): Promise<Uint8Array<ArrayBuffer>>; // SHA-256(signingInput(storeCert, certificate)): the assertion's challenge
export function signPress(press: UnsignedPress, key: SigningKey, certified?: CertifiedKey): Promise<Press>;
export const PRESS_SIGNERS: Record<DeviceClass, 'device' | 'certified'>;  // { 'native-mac': 'device', 'web-cards': 'certified' }
export type PressChecked = { ok: true; device: Device } | { ok: false; refusal: PressRefusal | 'too-new'; detail?: VerdictCode };
export type CertifiedChecked = { ok: true; device: Device } | { ok: false; code: VerdictCode };
export function checkCertified(certified: CertifiedKey, input: { state: OrgState; sites: readonly string[]; at: string; device?: string }): Promise<CertifiedChecked>;
export function checkPress(press: unknown, input: { state: OrgState; machine: string; sites: readonly string[]; now: number; arriving?: boolean }): Promise<PressChecked>;
export const PRESS_STATES = ['waiting', 'handed', 'answered'] as const;

// src/webauthn.ts
export function verifyAssertion(assertion: WebAuthnAssertion, passkey: Passkey, origin: string, challenge: Uint8Array): Promise<Verdict & { counter?: number }>;
```

- **Two keys, two names.** `press.key` names the press: the inbox's row, the cancel, the answer. Each line's `key` is the one its door applies it under. A press of one line may give both the same value and nothing requires it; a Send of fifty has fifty-one. Both are store keys.
- **A key does not say which press it is; its fingerprint does.** The signer chooses a press's key, and any listed signer could choose one already used. So the hub takes a key once a machine and refuses a second press under it at its intake (H1), and a machine remembers each key it answered with the press's fingerprint (`pressFingerprint`). A press handed under a known key with another fingerprint is neither applied nor answered with what the first was, which was cut for another act and perhaps for another member; it can exist only where the hub broke its own rule, and it ends when the hub expires it. This is the board's own rule for a line (a different line under a used key is refused) one level up.
- **`bound` and each line are the kind's**, signed with the rest and read by nothing here. What they hold is fixed by the kind's child with its door's holder (H3, H4, H5 with H6): for a task the revision is in the line already and `bound` is null; for a sheet `bound` is the keeper and generation the page was shown and each line carries its own question's bound in the set's next version.
- **Two times.** `signed` is inside the signature and is what rule 5 and a certificate's dates are judged by. `recorded` is the hub's and outside it; it is the pressed time a door is given (the composite's section 4). A hub that lies about it mislabels an act's age to an agent and can do nothing else with it.
- **The signer is one of two, by the device's class, and the table names every class** (the hub's holder's advice: a rule that names what it refuses would hand a class added later every leave). A `native-mac` device signs with its channel key (`sig.kid` is that key's id) and carries no `certified`. A `web-cards` device carries `certified` and `sig.kid` is its certificate's key's; its own channel key signs no press.
- **A certificate names no device** (Fleet View's writer's correction of 2026-12-03, taken): a browser whose storage was wiped signs in with a discoverable passkey and must fix the challenge before it knows which device it is. The device is the member's one listed `web-cards` device whose passkey's `credentialId` is the assertion's, which the assertion already binds. The state's rules hold device ids apart and not passkeys, so a credential two of the member's devices list resolves to neither, and so does a passkey that any other device in the org lists too, under whatever credential id: an assertion proves a passkey's key, and one key listed twice would certify for each listing. Pairing must not list one passkey twice. A press still names its device, which must be the one its certificate resolves to; the hub's sign-in answer tells the page which that is.
- **`checkCertified`, in order:** the certificate's shape and that `until` follows `from` by at most `STORE_CERT_MAX_MS` (`malformed`); its org is the state's (`malformed`); the member is listed (`not-listed`); exactly one `web-cards` device of the member has a passkey with the assertion's `credentialId`, no other device in the org lists that credential or that passkey's key, and where `device` is given it is that device (`unknown-signer`); the passkey's relying party is one of `sites`, as the whole string and never as a suffix (`origin`); `verifyAssertion` against that passkey, with origin `https://<rpId>` and the certificate's digest as challenge, user verification required, no counter (its own codes); `at` within the dates (`expired`). It answers the device.
- **The origin comes from the listed device, not from the machine's enrollment** (Fleet View's writer's input, taken): the relying party is in the state a root key signed, so no machine holds a setting for the site and the repository names no host. This settles the composite's delegated unknown, "how each machine learns the hosted site's origin".
- **Only a passkey of the hosted site certifies, and the verifier is told which hosts those are** (`sites`). The design ties a certificate to the passkey made when a browser was paired with the hosted site (its sections 5 and 12), and the dispatcher ruled the fork that way on 2026-12-03: every browser pairs once with the site, and one gesture on the old phone page must not become thirty days of acts with none. The relying party in the listed record says where a passkey was made and nothing of what it may do, so the leave is named: the hub reads its site's hosts from its deploy settings and tells each machine in `store-ask`; a list of none means no certificate is taken and only a native device presses. *Lost:* refusing the passkeys of the verifier's own hub host. The old page records whatever host it was opened under and one hub answers under several (`apps/desk-web/src/cards/start.ts`, `apps/desk-hub/deploy/config.ts`), so a phone paired under another of the hub's names than a Mac was enrolled under would have passed. A hub that lies about `sites` can at most let another listed passkey certify, which still takes that passkey's own gesture on a page of its own origin; whoever controls what the hub serves can already press as the owner (the composite's section 16). The rule is the same before and after the old page retires, so H9 has nothing of it to drop. A host is matched whole (the hub's holder's note): a relying party may be a parent domain of the page that made the passkey, and on a shared parent, as a hosting platform's is, a suffix match would take a passkey made on a sibling deployment or on staging. Each deployment therefore names only its own hosts.
- **`checkPress`, in order:** the shape and its bounds (`malformed`); the org and the machine (`not-here`); `signed` against `now` (`too-old`, `too-new`: thirty days back and a minute ahead, or for an arriving press a minute either way); the member and the device listed for it (`not-proven`, detail `not-listed`); the class's signer form (`not-proven`, `unknown-signer`); for a certified key that the certificate names the press's org and member (`not-proven`, `unknown-signer`), then `checkCertified` for the press's device at `press.signed`, and for an arriving press the certificate's dates at `now` as well (`not-proven`, the verdict's code); the signature over `pressSigningInput` (`not-proven`, `bad-signature`). It is the whole of section 5's rules 1 and 5. Rules 2 to 4 (a state read afresh, standing, read-only and the switch) need the machine's own state and are H2's, under the refusal names of Z3.
- **A certificate's dates are judged at the press's `signed`, not at the check** (the composite's section 5; Fleet View's writer's input said "now"). A press can wait for days past its certificate's end and still be the owner's. A certified key can therefore backdate a press into its dates, which is what the next rule closes where it can be closed.
- **An arriving press is held to the present, by the same function** (`arriving: true`; Fleet View's writer's addition, taken). When a page's press reaches the hub, H1 refuses it unless `signed` is within `STORE_CLOCK_MS` of the hub's clock and its certificate is good at that moment and at `signed` both, so that the hub takes no press its machine would refuse for its certificate's dates. The browser sets `signed`, so without this a browser whose certificate ended yesterday could keep pressing for thirty days with no new gesture. A hub that does not apply it can press anyway while a certificate holds (section 16), so the machine's own rule loses nothing by trusting no one for it.
- **At sign-in the hub runs `checkCertified` with `at` the present time, and that alone is not a sign-in.** A certificate and its assertion ride every press, so the hub, every machine and anyone who read a press hold a copy; the function proves that the passkey certified the key and nothing about who presents it. The site's sign-in therefore also has the certified key sign a challenge the hub made for that one sign-in, before any read is granted. That exchange is the sign-in's own (Fleet View's writer's, with H1) and no shape of this child's.

### Z3 — the answer (`src/store-answer.ts`)

```ts
export const PRESS_REFUSALS = ['malformed', 'not-here', 'not-proven', 'not-theirs', 'read-only', 'switched-off', 'old-door', 'file-missing', 'too-old'] as const;
export type PressRefusal = (typeof PRESS_REFUSALS)[number];
export const PRESS_ENDS = ['cancelled', 'expired', 'machine-gone'] as const;
export type PressEnd = (typeof PRESS_ENDS)[number];

type AnswerHead = { v: 1; key: string; at: string };
export type PressAnswer =
  | (AnswerHead & { part: 'refusal'; refusal: PressRefusal; detail?: string })
  | (AnswerHead & { part: 'receipt'; receipt: Record<string, unknown> })
  | (AnswerHead & { part: 'verdict'; line: string; verdict: Record<string, unknown> });
export type PressAnswerRef = { key: string; part: 'refusal' | 'receipt' | 'verdict'; line?: string };
export type HandedPress = { press: { key: string; [field: string]: unknown }; recorded: string };   // a press before the machine has checked it
export type StorePressesCall = { v: 1; after: { recorded: string; key: string } | null };   // null: from the oldest; else from the place of the last press given
export type StorePressesAnswer = { v: 1; presses: HandedPress[]; more: boolean };
export function answerRef(answer: PressAnswer): PressAnswerRef;
export type StoreAnswersCall = { v: 1; answers: PressAnswer[] };                  // 1 to STORE_RECORDS_MAX
export type StoreAnswersAnswer = { v: 1; confirmed: PressAnswerRef[]; gone: PressAnswerRef[] };

type FateHead = { key: string; state: 'answered'; at: string };
export type PressFate =
  | { key: string; state: 'waiting' | 'handed' }
  | (FateHead & { end: PressEnd })
  | (FateHead & { refusal: PressRefusal; detail?: string })
  | (FateHead & { receipt: Record<string, unknown>; verdicts: Record<string, Record<string, unknown>> });
```

- **A press is answered by its first `refusal` or `receipt`**, and neither changes: the same part again is confirmed and the first is kept. A `receipt` is the JSON object the door printed on its standard output for the call (the board's verdict for the line; a sheet's put result), never its error line, and it is carried word for word but for one thing: a receipt that names another session, as a sheet's "moved" and "fell back" do, has that name taken out by the machine where the member who pressed may not see that session (the composite's section 4; the endpoint cuts the same field today). The hub knows no kind and cannot cut it, so what a machine sends is already what a member may read. It is carried under a size and not a shape, since a door's entries may gain fields (the sheet's holder's advice: a put of fifty lines is about 15 KiB). A `verdict` is one line's, read later from the record by the line's key, taken once a line, only for a press answered by a receipt.
- **Every refusal ends the press.** A machine sends one only for what will not come right for that press: a shape, a proof, a standing, a setting the owner made, a file the hub does not have, an age. What may pass is never sent, and the press stays handed and is tried again until the hub expires it: the org's state not yet read afresh on this link, a door that is busy (a sheet's exit 75) or timed out, the spine yielded, a file's fetch that failed for the network, and a press signed ahead of the machine's clock (`checkPress`'s `too-new`): two clocks each within a minute of the hub's can stand more than a minute apart, and a clock catches up. `detail` is a verdict code or a door's short word, at most 64 characters.
- **`old-door`** is a kind's door older than the set version the press needs (the sheet's holder's answer: refused before the door, never sent as the phone's lines are). **`switched-off`** is also a kind the machine does not have.
- **The presses call is a sweep.** The hub hands presses in the order `(recorded, key)`, as many as fit a call and at most `STORE_RECORDS_MAX`, and says whether more remain; the machine asks for the next page with the place of the last press it was given (its `recorded` and its key, which the hub finds its way from whether or not it still holds that press), and starts again from `null` to try what it left unanswered. A page that promises more holds at least one press. A page's guard holds each press to its key and the hub's time and no more (`HandedPress`): a press out of shape, a later version's among them, is then refused `malformed` by itself, where a guard on the whole press would refuse the page and hand the same page for ever. Without the continuation a first page of presses whose door is busy would be handed over and over while later ones, whose doors are free, were never reached.
- **The confirmation is the answer to the answers call, and it disposes of every part sent, each once.** A part in `confirmed` is held by the hub, as the first or as the same again; the machine keeps it a week more and may then forget it. A part in `gone` will never be held: the hub no longer knows the press, or closed it itself (expired, cancelled, the machine gone) before the answer came, or the part is a second answer that differs from the first, or a verdict for a press that no receipt answered. The machine may forget it at once. So a machine sends a line's verdict only after its press's receipt was confirmed. A call sends no part twice and the answer names no part in both; a part the answer names in neither is not disposed of and is sent again, as is a whole call whose answer was lost. A `PressAnswerRef` carries `line` for a verdict and for nothing else.
- **The road's order is H2's to keep and is fixed here** (the composite's section 4). Before anything, the org's state read afresh on the present link (rule 2): until then no press is checked and none is answered, since a state of before could refuse for good a press by a device paired since. Then who (`checkPress`, then standing, the read-only setting and the switch), then the key (a known key, the same press by its fingerprint, is answered as it first was, before anything of the record is read), then the record (fetch and stage the bytes, standing once more, the door).
- **`PressFate` is what the hub holds of a press and a page reads** (H7 builds against it); how a member's route carries it is Z4, H1's. The hub's own ends are three: the owner's cancel while it waits, the 30 days, and a machine removed or silent past its bound.

### Fixtures and test support

- `org-protocol/vectors`: `STORE_FIXTURES` (`vectors/store.ts`): one taken value of each shape (the suites derive the refused ones: a key more, a key less, a value out of rule); `STORE_TRANSCRIPTS` and `pressTranscripts(stored, receipt)`: the five of acceptance 2, each `{ name, about, steps }` with a step `{ call, note, body, status, answer }`, the two that hand a press built around one the caller signs; `STORE_BROWSER` (`vectors/store-browser.json`) with `replayBrowserPresses` (`vectors/store-replay.ts`), which the suites run in Node and in workerd.
- `org-protocol/test-support`: `StoreSigner` (`test-support/store-signer.ts`): an org whose owner holds a Mac, a browser paired to the hosted site and a phone paired to the old page; it makes an unsigned press with defaults, signs it as a native device, makes a certificate with `SoftwareAuthenticator` (any origin, relying party or flags, so each refusal has its case) and signs a certified press. H1's scripted member and H2's suites use it.

### What H1 and H2 hold to

- **H1.** The read mark is no press and no shape of this child's (it is a member's route, Z4); since H5 has the MAWS app write it too, that route must take a native caller as well as the site's page. The store object asks the relay for the present `conn` once a list and never compares generations. It says `store` in a welcome only once its Registry answers the owners' read, as `projects` waits on its probe. A subscription's capabilities are a list kept in a side table by the subscription's endpoint, taken from the active service worker; a subscribe that sends none reads nothing new (the hub's holder's advice). Production and staging share one `wrangler.jsonc`, and a bucket is the account's: each deployment needs a bucket name of its own, written into the binding by the deploy tool, and its own list of the site's hosts, never another deployment's. A rollback across a new object class is refused by the platform, so the store ships with its switch. On the day this was written a row holds 8 MB, a statement is at most 100 KB and a query takes 100 bound parameters (the platform's limits page, updated 2026-11-13): so a body is bound as a parameter and never written into a statement, a list of 2,500 entries is taken in chunks, and the store's class is declared under `new_sqlite_classes`. A press's key is taken once a machine, and a second press under a held key is refused at the intake. An arriving press is checked with `arriving: true`, and a sign-in needs the certified key's own signature over a fresh challenge beside `checkCertified` (Z2).
- **H2.** `checkPress` is the proof and the age; the fresh state, the standing, the read-only setting and the switch are the machine's own, in a module beside `authorize.ts`, and a sheet's keeper and generation are judged by `sheet-standing` (the composite's H2 edge). `sites` is what the present link's `store-ask` named. Nothing is called before `store-ask` names the link, `store-ready` is sent only to a welcome that lists `store`, and no press is checked before the org's state was read afresh on that link. A line's verdict is sent only once its press's receipt was confirmed. The record of answered keys holds each press's fingerprint, and `too-new` is waited out, never answered.

## For the composite's writer

Sentences of the composite this child's work makes false or incomplete, each with the replacement proposed. The binding ones stand until the writer rules.

1. **Section 3, "The list names the generation of the machine's link to the hub, which the hub gave in its welcome"** (binding by its section's mark). *Proposed:* "The list names the machine's link to the hub: the relay's connection number, which is counted for the machine's ref, never falls, and is told in the hub's nudge. The hub checks it once a list." A generation is a name's and starts again at a rename.
2. **Section 3, "The socket gains one small frame in each direction, a nudge that says 'ask'".** *Proposed:* the machine's frame says it is ready (`store-ready`); the hub's says what to ask for and names the link (`store-ask`).
3. **Section 3, messages: "the range of sequence numbers it keeps … asks for the ones it lacks".** *Proposed:* a stream is a writer in a project; its entry adds a count and a digest of the numbers kept, and the hub wants what lies above the highest it holds, or all of a stream whose digest still disagrees. A message's numbers are not consecutive and a journal drops by age, so a range alone cannot say what is missing.
4. **Section 2, "A body too large for a row is kept with the bytes".** *Proposed:* struck. A record is at most 512 KiB and a row holds 8 MB.
5. **Grounding Baseline, "a row at most 2 MB by the platform's limit as the hub's design read it".** *Proposed:* 8 MB, as the platform's page reads on 2026-12-03.
6. **Section 4, "a key, which the surface makes at the press. It is the key the door applies the act under".** *Proposed:* the press's key names the press; each line's key is the door's.
7. **Section 5, rule 1, and section 12, "What a machine must newly learn is the hosted site's origin"; section 17's third unknown.** *Proposed:* the origin is `https://` and the relying party of the listed passkey, and a passkey certifies only where that relying party is one of the hosted site's hosts, which the hub tells each machine in its nudge (the dispatcher's ruling of 2026-12-03 on the fork, in its positive form). And in rule 1 (binding), "a certificate that names the org, the member, the device, that key and the dates": the certificate names no device (Fleet View's writer's correction); the device is the one listed device whose passkey made the assertion.
8. **Section 9, "One record for the board itself".** *Proposed:* a status on every kind's list (on, read-only, the set's version, the private counts).
9. **Section 8, "a subscription says what it reads, in a column the hub adds".** *Proposed:* a list of capabilities in a side table (the hub's holder's advice); the name for the store's notice is `store-notice`.
10. **H0's acceptance, "the refusals before the door and which of them end a press".** *Proposed:* every refusal that is sent ends its press; what may pass is not sent, a press signed ahead of the machine's clock among it.
16. **Section 4, "A press whose key is known is answered with what was first answered".** *Proposed:* add "where it is the same press, by the fingerprint of what was signed; the hub takes a key once a machine".
11. **Section 17, "The bound on a record's size, and on a list's".** *Proposed:* the table under Interfaces, with M1's measured numbers.
12. **Section 3, step 2, "It answers which records it lacks or holds under another digest".** *Proposed:* add "or holds and not yet whole".
13. **Section 4, "The machine asks for its presses and is given every one not yet answered".** *Proposed:* in pages, each asked for by the last key of the one before.
14. **Section 12, "by checking the same certificate a press carries, so that a stolen login alone reads nothing".** *Proposed:* add that the certified key signs a challenge of that sign-in, since the certificate itself rides every press.
15. **Section 5, "then the dates against the time the press was signed".** *Proposed:* add the hub's rule for an arriving press: signed within a minute of its arrival, its certificate good then.

## Outcomes & Retrospective

**Against the purpose.** The hub, the machine and the site now have one set of files to build against: Z1 in `store.ts` and `store-sync.ts`, Z2 in `store-press.ts`, Z3 in `store-answer.ts`, RL1's part in `relay.ts`, with fixtures, five transcripts and a signer for their suites. Acceptance 1 to 9 hold on the hosted gates at `13c28f7ec`. The design's one inference is shown: presses signed by Chromium's and by WebKit's WebCrypto, each with a key its page cannot export and with the package's own code running in the page, verify in Node and in workerd, and both engines wrote the same canonical text as Node, for a line with an astral character, an escape, a negative zero and exponents. The bounds rest on a measurement (a row of 8 MiB taken, the largest list 1,006,352 bytes).

**What remains, and whose.** WebKit here is Playwright's on Linux, not Safari on the owner's phone; the phone's own engine is seen when Fleet Web signs its first press, and the old phone page's channel key already signs under the same primitive there. The member's routes and the push payload are H1's with Fleet View's writer (Z4). The sign-in's proof of possession is the sign-in's. Each kind's lines, bound and receipt are its child's. Sixteen sentences of the composite are listed for its writer above; items 1 and 7 touch sentences its sections mark binding.

**Lessons.**

- *A contract is reviewed as a protocol, twice.* The buildability review found twelve things and the branch review fourteen more, with no overlap: the first walked the states two builders could disagree on (a list's fence, a stream's reconciliation, a press's sweep), the second what a guard admits that the next step cannot handle (a page blocked by one bad press, a batch over its call, a key that named two presses). Both were needed, and neither was a matter of code quality.
- *A rule that names what it refuses leaks.* "Not the hub's host" was the cheap form of "only the hosted site's passkeys" and missed a hub with two names. The positive form cost one frame field.
- *Every check on a hosted gate changes how the work is cut.* With nothing run locally, the red, the green and the browser's presses were each a gate run, and the presses came back through a log. The cost was three round trips; what it bought is that the committed presses were signed where the owner's machines were not involved at all.
- *The publish scan reads fixtures.* A random-looking UUID in a variable named `key` is a credential to it. Fixture keys here are the lowest UUID and words.
