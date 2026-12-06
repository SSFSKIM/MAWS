# The Task Board's published set, pinned

`set/` is doperpowers' `sminos/types/tasks/`, the published set of the Task Board (contracts X1, X2, X3 and X6 of
`docs/doperpowers/specs/2026-11-27-task-board-design.md`), copied whole and byte for byte from the merge commit of
doperpowers pull request #780, the set's version 9 (the Task Board's B8, M4: a session's done and any session's reopen,
who closed a task on its closing, its outcome and its `closings`, the door's `dismiss`, and the notice's fifth and sixth
forms; after M1's version 8, the deferral). The gate's runners have no sminos to read it from. Its own `README.md` says what each
file is. MAWS's model of the board (`src/shared/task-board/model.ts`), the check of a door line
(`src/shared/task-board/lines.ts`) and the test's stand-in for the board's verbs (`test/support/fake-sminos-board.mjs`)
are held to it by tests that walk its directories (`src/shared/task-board/*.test.ts`,
`test/support/fake-sminos-board.test.ts`); the live rigs read the notice by its grammar's own pattern
(`test/support/task-notice.ts`); `src/shared/task-board/pin.test.ts` recomputes its digest and fails if one byte of it
moves.

| Set | doperpowers merge commit | the release that published it | set version | digest |
|---|---|---|---|---|
| `set/` | `3c11754243c394f63c484bed6293d8348dfa7cbb` (pull request #780) | sminos 1.90.0, task 0.7.0 | 9 | `34033dc1b63778cda1faef795e83fdadc8ade5aa728caefa2dcd75356eb4facc` |

A rig that runs the installed sminos holds it to the set's version (a reader's `set`) and to this digest (its plugin's
`types/tasks/MANIFEST.json`), never to a plugin's version: a later release may change only help text and ship the same
set under the same digest.

The digest is `MANIFEST.json`'s: the SHA-256 of the lines `<sha256>  <path>\n` of every file of the set but
`MANIFEST.json`, sorted by path.

**Never edit a file of the copy.** `.gitattributes` keeps git from converting any of it, and the linter ignores it.
When the composite's writer publishes a new version of the set, copy the directory again from its merge commit itself,
never from a checkout's files on disk:

    rm -rf test/fixtures/task-board/set && mkdir -p test/fixtures/task-board/set
    git -C <doperpowers> archive <merge commit> sminos/types/tasks | tar -x --strip-components=3 -C test/fixtures/task-board/set

then move the row above to that commit, the release that published it, and the manifest's `version` and `digest`.
