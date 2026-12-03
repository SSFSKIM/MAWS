# The hosted store, H0 — the store's contracts: execution (2026-12-03)

> **Composite:** `docs/doperpowers/specs/2026-12-03-hosted-store-design.md`, child **H0** (The store's contracts). **Parent pin:** `6efed69ad` (master, the merge of #1001; the owner's approved baseline is `62385ec88`). **Ticket:** MAWS #1003. The child's section in the composite ("### H0: The store's contracts") is its spec; its design is the composite's sections 1, 3, 4 and 5 (binding where marked), section 8's notice, section 12's table and section 17's two unknowns that are H0's. This document restates none of it.
>
> **Written against:** MAWS master at `6efed69ad`. Every fact below about what exists was read there and names its file and symbol.
>
> **Advice taken, and from whom.** All of it advice; each decision below is this document's and says why. *Fleet View's writer* (who builds the hosted site and its sign-in): the certified key, its certificate that names no device, and what a machine checks for a browser's press. *The hub's holder:* the fence on the relay's connection number, the push capability as a list, the press rule naming its classes and the passkey's relying party. *The sheet's holder:* a sheet press's fate comes back under the press; a press that meets an older door is refused before it. *B4.1's grounding:* sizes, and that the app's wire takes additions only.

## Purpose

The hub and each Mac are about to be built by different hands (H1, MAWS #1004; H2, MAWS #1005), and Fleet Web by a third. After this child the three build against one set of files in `apps/org-protocol/`: every shape the store's two sides exchange is a type with a guard that refuses a key it does not know, with fixtures both sides replay, and the one thing the design only inferred is shown: a press signed by a real browser's WebCrypto verifies, unchanged, in Node and in the Worker's runtime.

**How to see it working.** `ci-gate --gates static,unit,e2e:desk-web` on the branch's head is GREEN. In its `unit` log the `org-protocol` project runs the `store-*` suites, among them the committed presses that Chromium and WebKit signed, verified in Node and again in workerd, and the measurement that the bounds rest on. In its `e2e:desk-web` log `store-press.spec.ts` signs a press in each browser with a key the page cannot export and verifies it in Node.

**What it must not be.** Not a second definition of a kind's own content: a record's body, a press's lines and a door's answer are carried and never read here (the composite's section 1: "the engine on either side knows nothing more of a kind"). Not a change to any shape in use: the org's state, a device's entry, RL1's existing frames and the app's wire read as before.

## Progress

- [x] (2026-12-03) This document written against `6efed69ad`.
- [ ] The document's buildability review (one `doperpowers:adversarial-reviewer` round), folded.
- [ ] The shapes sent for advice to the sheet's holder, the hub's holder and Fleet View's writer (through the dispatcher), before the merge.
- [ ] M1 — the contracts, their guards, fixtures and proofs.
- [ ] The branch review (doperpowers:review-code, medium), triaged.
- [ ] The pull request opened; the merge is the landing architect's.

## Acceptance

The composite's H0 acceptance, cut into clauses. Each is seen in a named suite; "refuses" means the guard answers false.

1. **The record.** `isStoreEnvelope` takes the fixtures' envelopes and refuses each with one key more, one key less or one value out of rule; `recordDigest` changes when the envelope's `whose` changes and the body does not; the digest of the pinned fixture equals the hexadecimal written in the suite (computed outside the package). *(store-record)*
2. **The sync.** The list in both forms, the hub's two answers, the records call and its answer, the bytes answer and the refusal body each have a guard held to exact keys. The four transcripts the composite names (a list answered twice, a record sent for an older list, a call under an older link, an answer not confirmed) and a fifth (a press handed twice) are fixtures in which every body passes the guard of its call and every refusal is one `STORE_REFUSALS` names. *(store-sync, store-fixtures)*
3. **The press.** A press signed by a native device's channel key and one signed by a certified key both pass `checkPress`; each of these is refused with the refusal and detail written beside it in the suite: one key more; another org; another machine; signed 31 days ago; signed two minutes ahead; a member the state does not list; a device listed for another member; a `web-cards` device signing with its own channel key; a `native-mac` device carrying a certificate; a certificate whose assertion is over another certificate, from another origin, for another relying party, without user verification, or by a credential that is no listed passkey of the member; a certified press that names another of the member's devices than its certificate's; a certificate longer than 30 days; a press signed outside its certificate's dates; a certificate from a passkey of the verifier's own hub host; a changed line under an unchanged signature. *(store-press)*
4. **Three runtimes.** `vectors/store-browser.json` holds at least one press signed in Chromium and one in WebKit, each by a key made non-extractable in the page, with the canonical text the page signed. Each verifies in Node and in workerd, and the canonical text Node computes from the press equals the page's. `apps/desk-web/e2e/store-press.spec.ts` makes fresh ones in both browsers on every run and verifies them in Node. *(store-browser, store-workerd, the desk-web spec)*
5. **The answer.** The three parts of an answer, the confirmation and the fate have guards held to exact keys; every refusal name of the composite's section 4 is in `PRESS_REFUSALS`; a fate with both an end and a receipt is refused. *(store-answer)*
6. **The notice, the nudges and the names.** `isStoreNotice`, `isStoreReady` and `isStoreAsk` are held to exact keys; `RL1_CAPABILITIES.store` and `PUSH_CAPABILITIES.storeNotice` exist; a `notify` frame with a `cause` of the three named passes `isNotify`, one with another value does not, and one with none passes as before. *(store-sync, relay)*
7. **The class table.** `PRESS_SIGNERS` names each device class's one signer form. For a `web-cards` device the suite shows the four things together: its certified press is taken for every kind name; `signerFor` still gives it no key for a `hub/` writer; `isDevice` still refuses it a step-up key, so it endorses nothing; and `verifyWebAuthn` over an action answers as before the change (the committed vectors replay with no failure). *(store-class, vectors)*
8. **No state changes shape.** An org state that lists a browser paired to the hosted site (a `web-cards` device, `webcrypto`, a passkey whose relying party is another host than the hub's) is taken by `isSignedOrgState` and `stateInvariants`; and `git diff 6efed69ad -- apps/org-protocol/src/shapes.ts apps/org-protocol/src/org-state.ts` is empty, so the reader of before this child is the reader that took it. *(store-class; the diff is Concrete Steps')*
9. **The bounds.** In workerd, a SQLite row holds a text of `STORE_CALL_MAX_BYTES` and returns it equal; the largest list the guards admit serializes within `STORE_CALL_MAX_BYTES`; the suite prints the largest row text the runner took and the time the largest list took to check, and those numbers are written beside the constants under Interfaces. *(store-workerd)*

## Execution

**Verification.** One buildability review of this section by the `doperpowers:adversarial-reviewer` agent before the build. The branch is reviewed through doperpowers:review-code at **medium** (the composite's Verification names H0's rung). The shapes go for advice to the sheet's holder, the hub's holder and Fleet View's writer before the merge (the composite's H0 edge), through the dispatching session.

**Constraints that bind the milestone.**

- **Nothing of MAWS is built, installed or run on the authoring MacBook.** Every check is a hosted gate: `ci-gate` from the worktree tests the committed head on GitHub Actions. So the red and the green of each test-first cycle are gate runs, and a file that is committed must already be the whole of what the gate needs.
- **No new dependency.** A changed lockfile needs an install, which this machine does not run. The package's own `esbuild` and `miniflare`, and desk-web's `@playwright/test` and `vite`, are what the proofs use.
- **The package is runtime-neutral** (`apps/org-protocol/tsconfig.json`, `types/neutral-runtime.d.ts`; the lint rule on `apps/org-protocol/src/**` refuses `node:*`): WebCrypto and plain TypeScript, `.ts` import extensions, erasable syntax only.
- **A guard refuses a key it does not know** (the package's rule, `shapes.ts`'s header: a signed document has one meaning to every verifier). The one exception is inherited: `isNotify` reads the keys it names and passes over others, which is what lets today's hub take a `notify` that carries `cause`.
- **Additions only.** No field of `OrgState`, `Device`, `Listing`, `Action` or an existing RL1 frame changes or becomes required; `shapes.ts` and `org-state.ts` are not edited (acceptance 8). `src/shared/ipc/wire.ts` is not touched.
- **MAWS is public.** No host name, address, account or path of the owner's in code, fixtures, this document or the pull request. A fixture's hosts end in `.test`.
- **Binding inheritance:** the composite's section 1 (one structure; a kind's content is the kind's), section 3 (the machine pushes what it holds, the hub asks for what it lacks), section 4 (a press is the act as the door will take it, with what the owner was shown; the bound is judged where the line is applied) and section 5 (what a machine checks). **Contracts owned:** Z1, Z2, Z3.

### M1 — The contracts, their guards, fixtures and proofs

**What exists at its end.** The modules, fixtures and suites of Interfaces, exported from `org-protocol`, `org-protocol/vectors` and `org-protocol/test-support`; the desk-web spec; acceptance 1 to 9 green on the hosted gates.

**What it touches.** `apps/org-protocol/src/` (new: `store.ts`, `store-sync.ts`, `store-press.ts`, `store-answer.ts`; edited: `relay.ts`, `webauthn.ts`, `types.ts` for two signing domains, `index.ts`), `apps/org-protocol/vectors/` (new: `store.ts`, `store-browser.json`; edited: `index.ts`), `apps/org-protocol/test-support/` (new: `store-signer.ts`; edited: `index.ts`), `apps/org-protocol/test/` (new suites and `support/store-workerd-entry.ts`), `apps/desk-web/e2e/store-press.spec.ts` with its page entry, and `apps/desk-web/playwright.config.ts` for one WebKit project that runs that spec alone.

**Decisions that are this milestone's.**

- **The order of work.** (1) The suites for the guards and the checks, with the modules as stubs that answer false or throw, committed and seen RED on `unit` for the reason each test names. (2) The modules, seen GREEN on `static,unit`. (3) The desk-web spec and an empty `store-browser.json`, seen GREEN on `e2e:desk-web` while `store-browser` is RED for want of presses; the spec prints each browser's press on one line that begins `STORE-BROWSER-PRESS `; those lines, read from the gate's log, become the file. (4) `static,unit,e2e:desk-web` GREEN at the head.
- **The browser signs with the package's own code.** The spec bundles `e2e/store-press.entry.ts` (which imports `org-protocol`) with vite's `build` in library mode, writing nothing to disk, adds it to a page served from a routed `https://store-press.test/` (a secure context with no network), and calls it. The page makes the key with `generateSigningKey(false)`, signs with `signPress`, and returns the press, the public point and the canonical text. Signing bytes that Node canonicalized would prove the curve and nothing of the canonical form, which is the part an engine could write differently. *Lost:* a browser mode for the package's own vitest (a new dependency and a browser in the `unit` job, which starts none).
- **The committed browser presses are made on the gate's runner, not on a person's machine.** They are what lets workerd verify a browser's signature: the `unit` job has workerd and no browser, the desk-web job a browser and no workerd. The file's `about` says how it is made again. A press in it stays valid while `pressSigningInput` is unchanged; a change to that function is a change of the signing domain's version.
- **The measurement is a probe Worker of the package's own**, with one SQLite object, in Miniflare as `test/workerd.test.ts` starts it. The hub has no store object to measure (that is H1), and workerd is what both the hub's suites and its local runner (`apps/desk-hub/local/run.ts`, `wrangler dev`) run on. The suite asserts only capacity (acceptance 9) and prints times: a raw time bound outside a measured job breaks the gate's promise (`.github/workflows/gate.yml`, the `ci-kit-vm-contract` comment).
- **`verifyWebAuthn` is cut in two, behaviour unchanged.** `verifyAssertion` takes any challenge and does every check but the counter; `verifyWebAuthn` calls it with the action's digest and then judges the counter. A certificate's check passes no counter: a passkey the owner's account syncs reports zero (Fleet View's writer's input), and a certificate is not replayable into anything but itself.
- **Fixtures are a TypeScript module and one JSON file.** `vectors/store.ts` builds its records with the package's own digest, so a fixture cannot disagree with the function, and one digest is pinned as a literal computed outside the package so the function cannot drift unseen. Its consumers are the hub's suites, the endpoint's and the site's, all TypeScript; sminos reads none of these shapes.
- **What a suite must pin beyond acceptance:** that a guard refuses a value with a prototype other than `Object`'s; that `checkPress` reads `certified` only for the class the table gives it; that a stream entry whose count is above what its range can hold is refused, and one whose `from` is above its `to` is refused (a stream with nothing kept is left out of the list).

**What it does not touch.** `apps/desk-hub/` and `src/endpoint/`, `src/mawsd/` (H1, H2). The hub's routes for a member, and the push payload (Z4, H1's with Fleet View's writer). Any kind's body, lines, bound or door answer (H3 to H5, H6). `apps/desk-web/src/`. The org state's guards.

**What it proves.** Acceptance 1 to 9.

## Concrete Steps

All from the worktree, `.claude/worktrees/hosted-store-h0`, on branch `hosted-store-h0`. `ci-gate` tests the committed head and needs it pushed nowhere first: it pushes a `ci/` ref itself.

    ci-gate --gates unit                      # while iterating on the package's suites
    ci-gate --gates static,unit               # typecheck, lint and the suites
    ci-gate --gates static,unit,e2e:desk-web  # the head, before review and before the pull request

Expected, last line: `GREEN <run-url>`. A `FAIL <gate> log=<path>` line names the saved log of a failed gate.

Reading the browser's presses out of a green `e2e:desk-web` (step 3 of the order of work):

    gh run view <run-id> --repo <owner>/<repo> --log | grep -o 'STORE-BROWSER-PRESS .*' | sed 's/^STORE-BROWSER-PRESS //'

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
export type StoreStub = { stub: 'too-large'; title: string; state: string };

export function recordDigest(envelope: StoreEnvelope, body: StoreBody): Hex64;   // sha256Hex(canonicalize({ body, envelope }))
export function recordBytes(envelope: StoreEnvelope, body: StoreBody): number;   // UTF-8 length of that canonical text
export function whoseDigest(whose: StoreWhose): Hex64;                           // sha256Hex(canonicalize(whose))
export const PUSH_CAPABILITIES = { storeNotice: 'store-notice' } as const;
```

- **`whose` is on the envelope, with the session and its owners written by the machine**, so the hub needs no table of kinds: `of: 'machine'` is read against the org's state, `of: 'session'` against `owners` (sorted, distinct, at least one: `isAudience`). The session rides there because the read mark and the removal of a session's messages are by session.
- **A notice's `id` is a store key and its `line` at most 240 characters**; a private record's notice is an id with no line and rides the list's status, below.
- **A stub is a body**, since only a page reads it (H7); its envelope is the record's own, with `bytes` empty.
- **The digest is synchronous and hexadecimal** (`sha256Hex`, which the package already has for a writer stream's name): a list of 2,500 records is digested in one pass with no promise each, and a file's id beside it is hexadecimal too.

Bounds, each a named constant:

| constant | value | from |
|---|---|---|
| `STORE_CALL_MAX_BYTES` | 1,048,576 | one JSON call or answer of a machine; what the hub already allows a signed org state (`STATE_LIMIT`, `apps/desk-hub/src/worker.ts`) and RL1 a frame |
| `STORE_RECORD_MAX_BYTES` | 524,288 | `recordBytes`; a larger record arrives as a stub. Half a call, so a record and its call's wrapper always fit; a sixteenth of the platform's row (8 MB a string or a row, Cloudflare's Durable Objects limits page as read on 2026-12-03; the composite's grounding had October's 2 MB) |
| `STORE_LIST_MAX_ENTRIES` | 2,500 | a whole list; at the longest id and digests an entry is under 370 bytes, so the largest list is under a call |
| `STORE_LIST_MAX_STREAMS` | 2,000 | a stream list, by the same sum |
| `STORE_RECORDS_MAX` | 64 | records in one records call, their sum within a call |
| `STORE_RECORD_MAX_FILES` | 64 | files one record names |
| `STORE_FILE_MAX_BYTES` | 67,108,864 | the board's own bound on a video (the composite's grounding) |
| `STORE_PRESS_MAX_BYTES` | 262,144 | the UTF-8 length of a press's canonical text |
| `STORE_PRESS_MAX_LINES` | 50 | the composite's section 4 |
| `STORE_PRESS_MAX_FILES` | 32 | files one press brings |
| `STORE_ANSWER_MAX_BYTES` | 65,536 | a receipt's or a verdict's canonical text |
| `STORE_PRESS_MAX_AGE_MS` | 30 days | section 5, rule 5; also the longest certificate (`STORE_CERT_MAX_MS`) |
| `STORE_CLOCK_MS` | 60,000 | how far ahead a press may be signed (`FRESH_MS`) |

A machine whose list would pass `STORE_LIST_MAX_ENTRIES` sends none, and its copy stands (the composite's rule for a board too large for its reader). The measured numbers of acceptance 9 are written here when M1 has them: *pending*.

### Z1 — the sync (`src/store-sync.ts`, and two frames in `src/relay.ts`)

```ts
export const STORE_PATHS = { list: '/machine/store/list', records: '/machine/store/records', bytes: '/machine/store/bytes/', presses: '/machine/store/presses', answers: '/machine/store/answers' } as const;
export const storeBytesPath: (sha256: Hex64) => string;

export type StorePrivate = { owners: MemberId[]; count: number; notices: string[] };
export type StoreStatus = { on: boolean; readOnly: boolean; set: number | null; private: StorePrivate[] };
export type StoreEntry = { id: string; digest: Hex64; whose: Hex64 };
export type StoreStream = { project: string; writer: string; whose: Hex64; from: number; to: number; count: number };
type ListHead = { v: 1; link: number; list: number; kind: string; status: StoreStatus };
export type StoreList = (ListHead & { form: 'whole'; entries: StoreEntry[] }) | (ListHead & { form: 'streams'; streams: StoreStream[] });
export type StoreStreamWant = { project: string; writer: string; after: number | null; held: number };
type AnswerHead = { v: 1; link: number; list: number; kind: string };
export type StoreListAnswer = (AnswerHead & { form: 'whole'; want: string[] }) | (AnswerHead & { form: 'streams'; want: StoreStreamWant[] });

export type StoreRecordsCall = { v: 1; link: number; list: number; kind: string; records: StoreRecord[] };
export type StoreRecordTaken = { id: string; taken: true; digest: Hex64; lacks: Hex64[] } | { id: string; taken: false; why: 'other-digest' | 'not-listed' | 'too-large' };
export type StoreRecordsAnswer = { v: 1; link: number; list: number; kind: string; records: StoreRecordTaken[] };
export type StoreBytesAnswer = { v: 1; sha256: Hex64; size: number };

export const STORE_REFUSALS = { 'bad-shape': 400, 'not-found': 404, 'stale-link': 409, 'stale-list': 409, 'list-reused': 409, 'not-wanted': 409, 'too-large': 413, 'hash-mismatch': 422 } as const;
export type StoreRefused = { error: keyof typeof STORE_REFUSALS; message?: string };

// src/relay.ts
RL1_CAPABILITIES.store = 'store';
export type StoreReadyFrame = { t: 'store-ready' };                                           // machine to hub
export type StoreAskFrame = { t: 'store-ask'; link: number; lists: boolean; presses: boolean }; // hub to machine
export type NotifyCause = 'question' | 'message' | 'request';
export type NotifyFrame = { t: 'notify'; session: string; project: string; kind: NotifyKind; pending: number; cause?: NotifyCause };
```

The calls. Each is a POST of JSON under the machine's credential unless it says otherwise; a refusal is `StoreRefused` with the status `STORE_REFUSALS` gives its name.

| call | body → answer | refused |
|---|---|---|
| `STORE_PATHS.list` | `StoreList` → `StoreListAnswer` | `stale-link`: `link` is not the machine's present, welcomed connection. `stale-list`: `list` is below the last taken for this kind on this link. `list-reused`: the last taken number, with other content. |
| `STORE_PATHS.records` | `StoreRecordsCall` → `StoreRecordsAnswer` | `stale-list`: `(link, list)` is not the latest list taken for the kind. Each record is taken or not by itself. |
| `PUT storeBytesPath(sha)` | the file's bytes → `StoreBytesAnswer` | `not-wanted`: no record the hub holds for the machine lacks it. `hash-mismatch`. `too-large`. |
| `STORE_PATHS.presses` | `{ v: 1 }` → `StorePressesAnswer` (Z3) | |
| `GET storeBytesPath(sha)` | → the bytes of a file that a press not yet answered names | `not-found` |
| `STORE_PATHS.answers` | `StoreAnswersCall` → `StoreAnswersAnswer` (Z3) | |

- **`link` is the relay's connection number, not RL1's generation** (the hub's holder's advice, taken). A generation is counted for a machine's name and starts again after a rename (`apps/desk-hub/src/objects/relay.ts`, its header); the relay's `conn` is counted for the ref and never falls. The hub tells it in `store-ask`, so the welcome keeps its shape; a machine sends `store-ready` once welcomed with `store`, and makes no call before a `store-ask` has named its link.
- **The fence is asked once a list** (the same advice): the hub checks `link` against the relay when a list arrives. Records name the list they answer and are checked against the latest list taken; bytes are checked against what the held records lack. So an upload under way survives a short drop of the socket, and a call from a link before the present one can put back nothing a newer list dropped: its list is refused, and its records name a list that is no longer the latest. The presses call and the answers call name no link: a press handed to an older process is handed again and applied once by its key, and an answer is the door's whichever process carries it.
- **The same list again is answered again** from what the hub lacks at that moment; the hub keeps the last list's number and the digest of its canonical text for each kind, which is what tells a resend from `list-reused`.
- **A stream is a writer in a project**, since a writer's numbers start again in another project. Its list entry gives the range the machine keeps and how many records lie in it. The hub removes every record of a stream the list does not name and every record below `from`. Where its own count in the range equals `count` it wants nothing. Where it holds more it drops the stream's copy and wants all (`after: null`, `held: 0`). Where it holds fewer it names the highest number it holds and how many it holds up to it (`after`, `held`): the machine sends what lies above `after` when it counts `held` records of its own up to there, and the whole stream when it does not, which is how a hole in the middle is filled. The hub keeps a stream's record once by its number, so a record sent again changes nothing.
- **`status` rides every list**, for every kind: whether the kind is on at the machine, whether the machine is read-only, the version of the kind's published set its door takes (`null` where the kind has none), and the private counts, one for each set of owners. It is what the composite's section 9 calls the board's own record, made every kind's because section 5's rule 4 is every kind's. A kind that is off sends an empty list with `on: false`. A private count's `notices` are ids with no line.
- **`store-ask` says what to ask for**: `lists` when the hub holds nothing for the machine or has lost a kind, `presses` when one waits. The hub sends it in answer to `store-ready`, when a press arrives, and when it finds it holds nothing.
- **`cause` on `notify`** says which of the three moved the count, so the hub can leave a question's or a message's older push unsent to a subscription that reads the store's notice (the composite's section 8) and keep sending a live request's.
- **Notices in the first lists.** The hub pushes for no notice on a record that answers the first list it ever took for that machine and kind; it records the ids as seen (section 8: what was already waiting is not announced). That is H1's to build and is said here because the machine relies on it: it sends the same ids every time and keeps nothing to know a first sync by.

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

export function pressSigningInput(press: UnsignedPress | Press): Uint8Array<ArrayBuffer>;  // signingInput(storePress, press without sig and certified)
export function certificateDigest(certificate: PressCertificate): Promise<Uint8Array<ArrayBuffer>>; // SHA-256(signingInput(storeCert, certificate)): the assertion's challenge
export function signPress(press: UnsignedPress, key: SigningKey, certified?: CertifiedKey): Promise<Press>;
export const PRESS_SIGNERS: Record<DeviceClass, 'device' | 'certified'>;  // { 'native-mac': 'device', 'web-cards': 'certified' }
export type PressChecked = { ok: true; device: Device } | { ok: false; refusal: PressRefusal; detail?: VerdictCode };
export type CertifiedChecked = { ok: true; device: Device } | { ok: false; code: VerdictCode };
export function checkCertified(certified: CertifiedKey, input: { state: OrgState; hubHost: string; at: string; device?: string }): Promise<CertifiedChecked>;
export function checkPress(press: unknown, input: { state: OrgState; machine: string; hubHost: string; now: number }): Promise<PressChecked>;
export const PRESS_STATES = ['waiting', 'handed', 'answered'] as const;

// src/webauthn.ts
export function verifyAssertion(assertion: WebAuthnAssertion, passkey: Passkey, origin: string, challenge: Uint8Array): Promise<Verdict & { counter?: number }>;
```

- **Two keys, two names.** `press.key` names the press: the inbox's row, the cancel, the answer. Each line's `key` is the one its door applies it under. A press of one line may give both the same value and nothing requires it; a Send of fifty has fifty-one. Both are store keys.
- **`bound` and each line are the kind's**, signed with the rest and read by nothing here. What they hold is fixed by the kind's child with its door's holder (H3, H4, H5 with H6): for a task the revision is in the line already and `bound` is null; for a sheet `bound` is the keeper and generation the page was shown and each line carries its own question's bound in the set's next version.
- **Two times.** `signed` is inside the signature and is what rule 5 and a certificate's dates are judged by. `recorded` is the hub's and outside it; it is the pressed time a door is given (the composite's section 4). A hub that lies about it mislabels an act's age to an agent and can do nothing else with it.
- **The signer is one of two, by the device's class, and the table names every class** (the hub's holder's advice: a rule that names what it refuses would hand a class added later every leave). A `native-mac` device signs with its channel key (`sig.kid` is that key's id) and carries no `certified`. A `web-cards` device carries `certified` and `sig.kid` is its certificate's key's; its own channel key signs no press.
- **A certificate names no device** (Fleet View's writer's correction of 2026-12-03, taken): a browser whose storage was wiped signs in with a discoverable passkey and must fix the challenge before it knows which device it is. The device is the member's listed `web-cards` device whose passkey's `credentialId` is the assertion's, which the assertion already binds. A press still names its device, and that must be the device its certificate resolves to.
- **`checkCertified`, in order:** the certificate's shape and that `until` follows `from` by at most `STORE_CERT_MAX_MS` (`malformed`); its org is the state's (`malformed`); the member is listed (`not-listed`); a `web-cards` device of the member has a passkey with the assertion's `credentialId`, and where `device` is given it is that device (`unknown-signer`); the passkey's relying party is not `hubHost` (`origin`); `verifyAssertion` against that passkey, with origin `https://<rpId>` and the certificate's digest as challenge, user verification required, no counter (its own codes); `at` within the dates (`expired`). It answers the device.
- **The origin comes from the listed device, not from the machine's enrollment** (Fleet View's writer's input, taken): the relying party is in the state a root key signed, so no machine holds a setting for the site and the repository names no host. This settles the composite's delegated unknown, "how each machine learns the hosted site's origin".
- **A passkey of the verifier's own hub host certifies nothing.** Those are the passkeys of the old phone page, made for one gesture an act; without this line every phone already paired would gain presses under a certificate the owner never knowingly made (the hub's holder's advice). Every verifier knows its hub's host: a machine from its enrollment, the hub from itself. It is a refusal by name and so narrower than the rule above asks; it stands until the old page retires (H9). *This is the one decision here that changes who may act; it is with the dispatcher as a fork, with this as the recommendation and "any listed passkey certifies" as the other.*
- **`checkPress`, in order:** the shape and its bounds (`malformed`); the org and the machine (`not-here`); `signed` against `now` (`too-old`, `too-new`); the member and the device listed for it (`not-proven`, detail `not-listed`); the class's signer form (`not-proven`, `unknown-signer`); for a certified key that the certificate names the press's org and member, then `checkCertified` at `press.signed` for the press's device (`not-proven`, the verdict's code); the signature over `pressSigningInput` (`not-proven`, `bad-signature`). It is the whole of section 5's rules 1 and 5. Rules 2 to 4 (a state read afresh, standing, read-only and the switch) need the machine's own state and are H2's, under the refusal names of Z3.
- **A certificate's dates are judged at the press's `signed`, not at the check** (the composite's section 5; Fleet View's writer's input said "now"). A press can wait for days past its certificate's end and still be the owner's. A stolen certified key can therefore backdate a press into its dates, and gains at most rule 5's 30 days.
- **The hub's sign-in check is `checkCertified` with `at` the present time**: the same function a machine runs.

### Z3 — the answer (`src/store-answer.ts`)

```ts
export const PRESS_REFUSALS = ['malformed', 'not-here', 'not-proven', 'not-theirs', 'read-only', 'switched-off', 'old-door', 'file-missing', 'too-old', 'too-new'] as const;
export type PressRefusal = (typeof PRESS_REFUSALS)[number];
export const PRESS_ENDS = ['cancelled', 'expired', 'machine-gone'] as const;
export type PressEnd = (typeof PRESS_ENDS)[number];

type AnswerHead = { v: 1; key: string; at: string };
export type PressAnswer =
  | (AnswerHead & { part: 'refusal'; refusal: PressRefusal; detail?: string })
  | (AnswerHead & { part: 'receipt'; receipt: Record<string, unknown> })
  | (AnswerHead & { part: 'verdict'; line: string; verdict: Record<string, unknown> });
export type PressAnswerRef = { key: string; part: 'refusal' | 'receipt' | 'verdict'; line?: string };
export type StorePressesAnswer = { v: 1; presses: StoredPress[]; more: boolean };
export type StoreAnswersCall = { v: 1; answers: PressAnswer[] };                  // 1 to STORE_RECORDS_MAX
export type StoreAnswersAnswer = { v: 1; confirmed: PressAnswerRef[]; gone: PressAnswerRef[] };

type FateHead = { key: string; state: 'answered'; at: string };
export type PressFate =
  | { key: string; state: 'waiting' | 'handed' }
  | (FateHead & { end: PressEnd })
  | (FateHead & { refusal: PressRefusal; detail?: string })
  | (FateHead & { receipt: Record<string, unknown>; verdicts: Record<string, Record<string, unknown>> });
```

- **A press is answered by its first `refusal` or `receipt`**, and neither changes: the same part again is confirmed and the first is kept. A `receipt` is the door's own answer to the call, word for word, as a JSON object (the board's verdict for the line; a sheet's put result). A `verdict` is one line's, read later from the record by the line's key, taken once a line, only for a press answered by a receipt.
- **Every refusal ends the press.** A machine sends one only for what will not come right for that press: a shape, a proof, a standing, a setting the owner made, a file the hub does not have, an age. What may pass is never sent, and the press stays handed and is tried again until the hub expires it: the org's state not yet read afresh on this link, a door that is busy or timed out, the spine yielded, a file's fetch that failed for the network. `detail` is a verdict code or a door's short word, at most 64 characters.
- **`old-door`** is a kind's door older than the set version the press needs (the sheet's holder's answer: refused before the door, never sent as the phone's lines are). **`switched-off`** is also a kind the machine does not have.
- **The confirmation is the answer to the answers call**: a part named in `confirmed` is held by the hub, and the machine keeps it a week more and may then forget it; one in `gone` names a press the hub no longer holds, and the machine may forget it at once. A call whose answer was lost is sent again whole.
- **The road's order is H2's to keep and is fixed here** (the composite's section 4): who (`checkPress`, then rules 2 to 4), then the key (a known key is answered as it first was, before anything of the record is read), then the record (fetch and stage the bytes, standing once more, the door).
- **`PressFate` is what the hub holds of a press and a page reads** (H7 builds against it); how a member's route carries it is Z4, H1's. The hub's own ends are three: the owner's cancel while it waits, the 30 days, and a machine removed or silent past its bound.

### Fixtures and test support

- `org-protocol/vectors`: `STORE_FIXTURES` (`vectors/store.ts`): for each guard its taken values and its refused ones, each with the reason; `STORE_TRANSCRIPTS`: the five of acceptance 2, each `{ name, about, steps }` with a step `{ call, body, status, answer }`; and `STORE_BROWSER` (`vectors/store-browser.json`).
- `org-protocol/test-support`: `StoreSigner` (`test-support/store-signer.ts`): makes an unsigned press with defaults, signs it as a native device, makes a certificate with `SoftwareAuthenticator` (any origin, relying party or flags, so each refusal has its case) and signs a certified press. H1's scripted member and H2's suites use it.

### What H1 and H2 hold to

- **H1.** The read mark is no press and no shape of this child's (it is a member's route, Z4); since H5 has the MAWS app write it too, that route must take a native caller as well as the site's page. The store object asks the relay for the present `conn` once a list and never compares generations. It says `store` in a welcome only once its Registry answers the owners' read, as `projects` waits on its probe. A subscription's capabilities are a list kept in a side table by the subscription's endpoint, taken from the active service worker; a subscribe that sends none reads nothing new (the hub's holder's advice). Production and staging share one `wrangler.jsonc`, and a bucket is the account's: each deployment needs a bucket name of its own, written into the binding by the deploy tool. A rollback across a new object class is refused by the platform, so the store ships with its switch. A row holds 8 MB and a query 100 bound parameters on the day this was written.
- **H2.** `checkPress` is the proof and the age; the fresh state, the standing, the read-only setting and the switch are the machine's own, in a module beside `authorize.ts`, and a sheet's keeper and generation are judged by `sheet-standing` (the composite's H2 edge). `hubHost` is the host of the enrolled hub's URL (`#webOrigin` in `src/endpoint/endpoint.ts` reads the same URL). Nothing is called before `store-ask` names the link, and `store-ready` is sent only to a welcome that lists `store`.

## For the composite's writer

Sentences of the composite this child's work makes false or incomplete, each with the replacement proposed. The binding ones stand until the writer rules.

1. **Section 3, "The list names the generation of the machine's link to the hub, which the hub gave in its welcome"** (binding by its section's mark). *Proposed:* "The list names the machine's link to the hub: the relay's connection number, which is counted for the machine's ref, never falls, and is told in the hub's nudge. The hub checks it once a list." A generation is a name's and starts again at a rename.
2. **Section 3, "The socket gains one small frame in each direction, a nudge that says 'ask'".** *Proposed:* the machine's frame says it is ready (`store-ready`); the hub's says what to ask for and names the link (`store-ask`).
3. **Section 3, messages: "the range of sequence numbers it keeps … asks for the ones it lacks".** *Proposed:* a stream is a writer in a project; its entry adds a count, and the hub wants what lies above the highest it holds, or all of a stream whose count disagrees. A message's numbers are not consecutive, so a range alone cannot say what is missing.
4. **Section 2, "A body too large for a row is kept with the bytes".** *Proposed:* struck. A record is at most 512 KiB and a row holds 8 MB.
5. **Grounding Baseline, "a row at most 2 MB by the platform's limit as the hub's design read it".** *Proposed:* 8 MB, as the platform's page reads on 2026-12-03.
6. **Section 4, "a key, which the surface makes at the press. It is the key the door applies the act under".** *Proposed:* the press's key names the press; each line's key is the door's.
7. **Section 5, rule 1, and section 12, "What a machine must newly learn is the hosted site's origin"; section 17's third unknown.** *Proposed:* the origin is `https://` and the relying party of the listed passkey; no machine learns a setting. And, pending the dispatcher's fork: a passkey whose relying party is the verifier's own hub certifies nothing.
8. **Section 9, "One record for the board itself".** *Proposed:* a status on every kind's list (on, read-only, the set's version, the private counts).
9. **Section 8, "a subscription says what it reads, in a column the hub adds".** *Proposed:* a list of capabilities in a side table (the hub's holder's advice); the name for the store's notice is `store-notice`.
10. **H0's acceptance, "the refusals before the door and which of them end a press".** *Proposed:* every refusal that is sent ends its press; what may pass is not sent.
11. **Section 17, "The bound on a record's size, and on a list's".** *Proposed:* the table under Interfaces, with M1's measured numbers.

## Outcomes & Retrospective

Pending: written when the branch review has been triaged.
