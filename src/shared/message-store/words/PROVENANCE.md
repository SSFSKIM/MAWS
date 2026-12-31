# The words door's published set, pinned

`set/` is doperpowers' `sminos/types/words/`, the published set of `sminos words act` and of `press?` (the hosted
store's H6, gate G-words), copied whole and byte for byte from the merge commit of doperpowers pull request #1131, the
set's version 2. The `message` kind holds a reply press's line and the door's verdict to it
(`src/shared/message-store/reply.ts`, MS10 and MS12 in `docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md`).
Its own `README.md` says what each file is and is the authority on the door: the line, the verdicts, the exits, and
`press?`. `src/shared/message-store/reply.test.ts` recomputes its digest and fails if one byte of it moves.

| Set | doperpowers merge commit | sminos | set version | digest |
|---|---|---|---|---|
| `set/` | `90410d2b7083d90aedfec1728ff3a14707cf1320` (pull request #1131) | 1.166.9 | 2 | `694037acaf3b50231970489cd04c6630e17374aa22d2c2757a282d966a90245c` |

The digest is `MANIFEST.json`'s: the SHA-256 of the lines `<sha256>  <path>\n` of every file of the set but
`MANIFEST.json`, sorted by path.

**Never edit a file of the copy.** `.gitattributes` keeps git from converting any of it. When a new version of the set
is published, copy the directory again from its merge commit itself, never from a checkout's files on disk:

    rm -rf src/shared/message-store/words/set && mkdir -p src/shared/message-store/words/set
    git -C <doperpowers> archive <merge commit> sminos/types/words | tar -x --strip-components=3 -C src/shared/message-store/words/set

then move the row above to that commit, the sminos version it published, and the manifest's `version` and `digest`.
