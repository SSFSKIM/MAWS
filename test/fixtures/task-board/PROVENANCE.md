# The Task Board's published set, pinned

`set/` is doperpowers' `sminos/types/tasks/`, the published set of the Task Board (contracts X1, X2, X3 and X6 of
`docs/doperpowers/specs/2026-11-27-task-board-design.md`), copied whole and byte for byte from the merge commit of
doperpowers pull request #747, the set's version 8 (the Task Board's B8, M1: a task's deferral, the door's `defer` and
`undefer`, the readers' judged `deferred`, and the notice's fourth form). The gate's runners have no sminos to read it from. Its own `README.md` says what each
file is. MAWS's model of the board (`src/shared/task-board/model.ts`), the check of a door line
(`src/shared/task-board/lines.ts`) and the test's stand-in for the board's verbs (`test/support/fake-sminos-board.mjs`)
are held to it by tests that walk its directories (`src/shared/task-board/*.test.ts`,
`test/support/fake-sminos-board.test.ts`); the live rigs read the notice by its grammar's own pattern
(`test/support/task-notice.ts`); `src/shared/task-board/pin.test.ts` recomputes its digest and fails if one byte of it
moves.

| Set | doperpowers merge commit | the release that published it | set version | digest |
|---|---|---|---|---|
| `set/` | `868b637f0e1a8eeb48e61e98921b21c96a6933c0` (pull request #747) | sminos 1.79.0, task 0.6.3 | 8 | `e6aa0063ec784e88f82d027e030aac5a989d22744e1a63381dd8077fd161173c` |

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
