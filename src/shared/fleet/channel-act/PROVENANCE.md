# The channel door's published set, pinned

`set/` is doperpowers' `sminos/types/channel-act/`, the published set of `sminos channel act` (contract V4 of
`docs/doperpowers/specs/2026-11-28-fleet-view-design.md`), which Fleet View's `channel` kind holds a press's line and
the door's verdict to (`src/shared/fleet/acts.ts`, FV2's F9 and F10 in
`docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md`). Its own `README.md` says what each file is.
`src/shared/fleet/acts.test.ts` recomputes its digest and fails if one byte of it moves.

| Set | doperpowers commit | sminos | set version | digest |
|---|---|---|---|---|
| `set/` | `eb3f5b5ad8d15d48580535e6c75fbe232854f770` (pull request #758), with the set's own number made 3 | 1.87.0 | 3 | `88115023cecd38b12ed12db8e51916b45283c16d0cee4798b7e93ea62ae90811` |

**Not yet a byte-for-byte copy.** FV2 takes an act on a thread only from a door that says set 3 (doperpowers #763: set
2's lines, with a bound request written in a form a carrier below set 2 skips), which is not merged at this writing.
So the copy is set 2 as published at that commit, with the set's own number moved to 3 where it appears and nothing
else: `const` of `set` in `schema/verdict.schema.json`, `set` in `examples/verdicts.json`'s `--set` line, the `--set`
line `README.md` quotes, and `MANIFEST.json`'s `version`, file hashes and `digest`. When #763 merges, the copy moves to
set 3 as published, from its merge commit, and this row with it.

The digest is `MANIFEST.json`'s: the SHA-256 of the lines `<sha256>  <path>\n` of every file of the set but
`MANIFEST.json`, sorted by path.

**Never edit a file of the copy.** `.gitattributes` keeps git from converting any of it. When a new version of the set
is published, copy the directory again from its merge commit itself, never from a checkout's files on disk:

    rm -rf src/shared/fleet/channel-act/set && mkdir -p src/shared/fleet/channel-act/set
    git -C <doperpowers> archive <merge commit> sminos/types/channel-act | tar -x --strip-components=3 -C src/shared/fleet/channel-act/set

then move the row above to that commit, the sminos version it published, and the manifest's `version` and `digest`.
