# The Task Board's published set, pinned

`set/` is doperpowers' `sminos/types/tasks/`, the published set of the Task Board (contracts X1, X2, X3 and X6 of
`docs/doperpowers/specs/2026-11-27-task-board-design.md`), copied whole and byte for byte from the merge commit of
doperpowers pull request #792, the set's version 11 (the Task Board's B9, M1: a file a task's body or an agent's comment
links, copied to the board as `tasks/files/<id>.linked`, its record in `links`, and `examples/links.json`, the table of
the writer's reading; on the Task Board's B10, M1's version 10, what became of a notice, of which MAWS reads nothing yet;
after B8's versions 8 and 9). The gate's runners have no sminos to read it from. Its own `README.md` says what each
file is. MAWS's model of the board (`src/shared/task-board/model.ts`), the check of a door line
(`src/shared/task-board/lines.ts`) and the test's stand-in for the board's verbs (`test/support/fake-sminos-board.mjs`)
are held to it by tests that walk its directories (`src/shared/task-board/*.test.ts`,
`test/support/fake-sminos-board.test.ts`); the live rigs read the notice by its grammar's own pattern
(`test/support/task-notice.ts`); `src/shared/task-board/pin.test.ts` recomputes its digest and fails if one byte of it
moves.

| Set | doperpowers merge commit | the release that published it | set version | digest |
|---|---|---|---|---|
| `set/` | `12430dd0b32e53d0f2db7a79e6e525b991d61176` (pull request #792) | sminos 1.94.0, task 0.8.0 | 11 | `a39d8ca5b04093714a0038407e6a338de11200299b820c0d28cdf4231ad6cd03` |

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
