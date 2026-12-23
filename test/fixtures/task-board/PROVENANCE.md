# The Task Board's published set, pinned

`set/` is doperpowers' `sminos/types/tasks/`, the published set of the Task Board (contracts X1, X2, X3 and X6 of
`docs/doperpowers/specs/2026-11-27-task-board-design.md`), copied whole and byte for byte from the merge commit of
doperpowers pull request #968, the set's version 12 (the hosted store's H6, doperpowers #723: the time an act was pressed,
`press`, on a line and on each record the act makes; the deferral a `defer` and an `undefer` were drawn over; and `sminos
task kept`, of which MAWS reads nothing yet; after B9's version 11, B10's 10 and B8's 8 and 9). The gate's runners have no sminos to read it from. Its own `README.md` says what each
file is. MAWS's model of the board (`src/shared/task-board/model.ts`), the check of a door line
(`src/shared/task-board/lines.ts`) and the test's stand-in for the board's verbs (`test/support/fake-sminos-board.mjs`)
are held to it by tests that walk its directories (`src/shared/task-board/*.test.ts`,
`test/support/fake-sminos-board.test.ts`); the live rigs read the notice by its grammar's own pattern
(`test/support/task-notice.ts`); `src/shared/task-board/pin.test.ts` recomputes its digest and fails if one byte of it
moves.

| Set | doperpowers merge commit | the release that published it | set version | digest |
|---|---|---|---|---|
| `set/` | `4aa97b7cb91e54b8098a3f618418030dbd8fd5ad` (pull request #968) | sminos 1.132.0, task 0.8.1 | 12 | `ced5bb212cb806b1c46115e67a35da1d8c39a155635385fac187b0b96b799c74` |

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
