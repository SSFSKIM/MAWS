# The channel door's published set, pinned

`set/` is doperpowers' `sminos/types/channel-act/`, the published set of `sminos channel act` (contract V4 of
`docs/doperpowers/specs/2026-11-28-fleet-view-design.md`), copied whole and byte for byte from the merge commit of
doperpowers pull request #764, the set's version 3. Fleet View's `channel` kind holds a press's line and the door's
verdict to it (`src/shared/fleet/acts.ts`, FV2's F9 and F10 in
`docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md`). Its own `README.md` says what each file is and is
the authority on the door: the lines, the verdicts, a request's bound, its lifetime, and what a request's absence from
`channel show` does not prove. `src/shared/fleet/acts.test.ts` recomputes its digest and fails if one byte of it moves.

| Set | doperpowers merge commit | sminos | set version | digest |
|---|---|---|---|---|
| `set/` | `87ed8c43b523e82771aaa1167c4e1389e368cd15` (pull request #764) | 1.88.0 | 3 | `854cb3200e00f3d4a2d96743f52b6767da7594d0c43f4b7013947c08d5e50be0` |

The digest is `MANIFEST.json`'s: the SHA-256 of the lines `<sha256>  <path>\n` of every file of the set but
`MANIFEST.json`, sorted by path.

**Never edit a file of the copy.** `.gitattributes` keeps git from converting any of it. When a new version of the set
is published, copy the directory again from its merge commit itself, never from a checkout's files on disk:

    rm -rf src/shared/fleet/channel-act/set && mkdir -p src/shared/fleet/channel-act/set
    git -C <doperpowers> archive <merge commit> sminos/types/channel-act | tar -x --strip-components=3 -C src/shared/fleet/channel-act/set

then move the row above to that commit, the sminos version it published, and the manifest's `version` and `digest`.
