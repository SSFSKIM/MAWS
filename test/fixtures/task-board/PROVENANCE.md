# The Task Board's published set, pinned

`set/` is doperpowers' `sminos/types/tasks/`, the published set of the Task Board (contracts X1, X2, X3 and X6 of
`docs/doperpowers/specs/2026-11-27-task-board-design.md`), copied whole and byte for byte from the merge commit of
doperpowers pull request #698, the set's version 6 (the Task Board's B6, M1). The gate's runners have no sminos to read it from. Its own `README.md` says what each
file is. MAWS's model of the board (`src/shared/task-board/model.ts`), the check of a door line
(`src/shared/task-board/lines.ts`) and the test's stand-in for the board's verbs (`test/support/fake-sminos-board.mjs`)
are held to it by tests that walk its directories (`src/shared/task-board/*.test.ts`,
`test/support/fake-sminos-board.test.ts`); the live rigs read the notice by its grammar's own pattern
(`test/support/task-notice.ts`); `src/shared/task-board/pin.test.ts` recomputes its digest and fails if one byte of it
moves.

| Set | doperpowers merge commit | sminos | set version | digest |
|---|---|---|---|---|
| `set/` | `d1ec9a105b39457fea9ad06ceedfde7fe53da77d` (pull request #698) | 1.72.0 | 6 | `9cbf64870061c1c861455aba2790dfc24d40c2bd87fe6ce37d3ba0267c9326e7` |

The digest is `MANIFEST.json`'s: the SHA-256 of the lines `<sha256>  <path>\n` of every file of the set but
`MANIFEST.json`, sorted by path.

**Never edit a file of the copy.** `.gitattributes` keeps git from converting any of it, and the linter ignores it.
When the composite's writer publishes a new version of the set, copy the directory again from its merge commit itself,
never from a checkout's files on disk:

    rm -rf test/fixtures/task-board/set && mkdir -p test/fixtures/task-board/set
    git -C <doperpowers> archive <merge commit> sminos/types/tasks | tar -x --strip-components=3 -C test/fixtures/task-board/set

then move the row above to that commit, the sminos version it published, and the manifest's `version` and `digest`.
