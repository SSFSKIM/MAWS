# The question sheet's published set, pinned

`set/` is doperpowers' `sminos/types/sheet/`, the published set of the question sheet (contracts X1, X2, X3, X4 and X7
of `docs/doperpowers/specs/2026-11-23-question-sheet-design.md`), copied whole and byte for byte from the head of
doperpowers pull request #795 (the question sheet's C9, Track V: version 6, a question's `videos` and the record's `videos/`)
before it merged: **a rehearsal's copy** (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, M5), which the pin
replaces with the merge commit's copy, whose digest must be this one. The gate's runners have no
sminos to read it from. Its own `README.md` says what each file is. MAWS's reader (`src/shared/sheet/read.ts`, `src/services/sheet/reader.ts`) and the parsers of a stored call
and of a delivery are held to it by tests that walk its directories (`src/shared/sheet/*.test.ts`,
`src/services/sheet/reader.test.ts`); `src/shared/sheet/pin.test.ts` recomputes its digest and fails if one byte of
it moves.

| Set | doperpowers commit | sminos | set version | digest |
|---|---|---|---|---|
| `set/` | `99aafc4ac5da316af0c01dba1ca1c5111fff720f` (pull request #795's head, a rehearsal's copy: not a merge commit) | 1.95.0 | 6 | `ddf10ae2461b20fa27f9414bf4be2b3446401aa1aa3719ebcc89912c30dd2e96` |

The digest is `MANIFEST.json`'s: the SHA-256 of the lines `<sha256>  <path>\n` of every file of the set but
`MANIFEST.json`, sorted by path.

**Never edit a file of the copy**, not even its invented paths (`/Users/me/...`) or its missing final newlines;
`.gitattributes` keeps git from converting any of it, and the linter ignores it. When the composite's writer rules a
change to the set, copy the directory again from the new merge commit itself, never from a checkout's files on disk:

    rm -rf test/fixtures/sheet/set && T="$(mktemp -d)"
    git -C <doperpowers> archive <merge commit> sminos/types/sheet | tar -x -C "$T"
    cp -R "$T/sminos/types/sheet" test/fixtures/sheet/set

then move the row above to that commit, the sminos version it published, and the manifest's `version` and `digest`.

# The MAWS-run ring's transcripts (C5, M5)

`transcripts/maws-ring*.jsonl` are transcripts of the question sheet's ring (`docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md`,
§Y), built from the wire sitting's recordings of the real engine and sminos (`spikes/protocol-probe/fixtures/qsheet/qsheet-c5-m1-w1.jsonl` and
`-w2.jsonl`): from the meta rows in which the sitting kept the session's transcript (`qc5_transcript`, `qc5_transcript_whole`) and the
ring's own records (`qc5_ring_records`), the assistant messages from the sitting's `in` frames. Each file is a chain the chain follower reads
as `session.events` would; `src/renderer/src/lane-a/sheet-ring-routes.test.ts` says what each is for.

| File | What it is |
|---|---|
| `maws-ring.jsonl` | W1's transcript: the ring filled, its context bound to it through a `budget_usd` attachment, as the engine wrote it |
| `maws-ring-direct.jsonl` | the same, the attachment taken out and the context made the ring's direct child |
| `maws-ring-terminal.jsonl` | the same session under a terminal's entrypoint (`cli`, prompts `typed`): the ring's own text typed alone, an invented reply, then the ring's text with the tool's envelope attached (B6a) |
| `maws-ring-unbound.jsonl` | the asking turn under MAWS's entrypoint, then the plain sentence and the ring's own text with no context bound, each with an invented reply |
| `maws-ring-dropped.jsonl` | W2's whole transcript (two rings dropped, then the person's message carrying the dismissal), its listings kept as bare attachments, and an invented unrelated hook warning beside the first drop's, with its own `promptSubmitEnding` (B6b) |

Invented, so a case can tell them apart from what was recorded: the uuids `c5000000-0000-4000-8000-0000000000…`, the replies `NOTED` and
`NOTHING HERE`, their timestamps, and the warning's reason `the review gate held it`. Left out of every record: the engine's request
bookkeeping (`turnAttributionKey`, `promptId`, `turnPromptId`, `requestRef`, `requestDigest`, `shapeHash`, `wireToolInputs`,
`toolInputStreamMs`, `apiBlockIndex`, `requestedModel`, `promptCacheRequested`, `effort`, `perTurnEffort`, `madeBy`, `turnPosition`,
`permissionMode`), and from each assistant message everything but its `id`, `type`, `role`, `model`, `content` and `stop_reason`. Nothing else
was edited; a new recording is derived again the same way, never by editing these files.
