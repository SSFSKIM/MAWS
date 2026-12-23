// The viewers' pure decisions: which version a picker choice, a link or a row's Open shows, and whether Open as file is
// offered.
import { describe, expect, it } from 'vitest';
import type { ArtifactVersion } from '@shared/artifacts/version';
import { record } from '../../../../../../test/support/builders';
import { placeOfNumber, placeOfOpenAt, selectionAt, selectionOf, selectionOfOpen, selectionOfVersionId, underSession, versionsInOrder } from './model';

const version = (id: number, seq: number): ArtifactVersion => ({ id, seq, at: seq * 1000, actor: { kind: 'human' }, kind: 'auto', assetRefs: [] });

describe('versions', () => {
  // M6b fix wave 3: a choice is kept as an identity: the last place follows the latest, any other its revision; a number
  // asked for is placed once, a revision kept as it is
  it('keeps a choice as the latest or a revision, so a new version is followed and an older choice stays put', () => {
    const list = versionsInOrder([version(1, 4), version(2, 9), version(3, 14)]);
    expect(selectionAt(list, 1)).toEqual({ revision: 4 });
    expect(selectionAt(list, 3)).toBe('latest');
    expect(selectionAt(list, 5)).toBe('latest');
    expect(selectionOf(list, { version: 2 })).toEqual({ revision: 9 });
    expect(selectionOf(list, { version: 3 })).toBe('latest');
    expect(selectionOf(list, { revision: 5 })).toEqual({ revision: 5 });
    expect(selectionOf(list, 'latest')).toBe('latest');
  });

  // P4-B4: a link's `#v<id>` names a retained version by its id (what artifact_read lists): that version, kept by its
  // revision even when it is the latest now; an id the artifact does not retain opens the latest, as a plain open does
  it('places a retained version named by its id at its revision, and an id not retained at the latest', () => {
    const list = versionsInOrder([version(7, 4), version(9, 9), version(8, 14)]);
    expect(selectionOfVersionId(list, 9)).toEqual({ revision: 9 });
    expect(selectionOfVersionId(list, 8)).toEqual({ revision: 14 });
    expect(selectionOfVersionId(list, 2)).toBe('latest');
    // an open's ask (the request's, a card's showVersion): the place's version over `at`, else `at`
    expect(selectionOfOpen(list, { revision: 4 }, { version: 9 })).toEqual({ revision: 9 });
    expect(selectionOfOpen(list, { revision: 4 }, { block: 'b1' })).toEqual({ revision: 4 });
    expect(selectionOfOpen(list, 'latest')).toBe('latest');
  });

  // M6b fix wave 1 (Decision Log 39c): a version number from outside (a legacy anchor's or a transcript row's `n`) is
  // X12's where the import kept it (an `import` version labelled `v<n>`), so a thinned history cannot drift it; the place
  // otherwise.
  it('finds a number at the imported version X12 numbered so, even where the history before it thinned; the place otherwise', () => {
    const imported = (id: number, seq: number, n: number): ArtifactVersion => ({ ...version(id, seq), kind: 'import', label: `v${n}` });
    const thinned = versionsInOrder([imported(1, 4, 1), imported(3, 12, 3), version(4, 20), version(5, 30)]); // X12's v2 gone
    expect(placeOfNumber(thinned, 3)).toBe(2);
    expect(placeOfNumber(thinned, 1)).toBe(1);
    expect(placeOfNumber(thinned, 4), 'past the imported versions: the place').toBe(4);
    const named = versionsInOrder([version(1, 4), { ...version(2, 9), label: 'v1' }]); // the owner's name on an agent's version
    expect(placeOfNumber(named, 1), 'only an imported version answers by its label').toBe(1);
  });

  // M6b fix wave 2: an open's ask: the latest, a revision's version (the next kept one when thinning dropped it), a number
  it('places an open’s ask: the latest, a revision (the next kept version after a thinned one), a number', () => {
    const thinned = versionsInOrder([version(1, 4), version(3, 12), version(4, 20)]); // revision 9's version thinned
    expect(placeOfOpenAt(thinned, 'latest')).toBeNull();
    expect(placeOfOpenAt(thinned, { revision: 12 })).toBe(2);
    expect(placeOfOpenAt(thinned, { revision: 9 })).toBe(2);
    expect(placeOfOpenAt(thinned, { revision: 99 })).toBeNull();
    expect(placeOfOpenAt(thinned, { version: 2 })).toBe(2);
  });
});

// Whether Open as file is offered: a path under one of the session's folders, the record's word (the read itself is the
// files service's). UX wave U8c-2, M3 (§G): the launch folder and the working folder a fact names count too.
describe('underSession', () => {
  it('holds a normal path under the directory, an additional directory or the worktree, at a segment boundary', () => {
    const session = record('a', { directory: '/repo', additionalDirectories: ['/docs'], worktree: { path: '/wt', branch: 'w' } });
    for (const path of ['/repo/a.ts', '/docs/x.md', '/wt/b.ts', '/repo']) expect(underSession(path, session), path).toBe(true);
    for (const path of ['/repo2/a.ts', '/elsewhere/a.ts', '/repo/../etc/x', 'repo/a.ts']) expect(underSession(path, session), path).toBe(false);
    expect(underSession('/repo/a.ts', undefined)).toBe(false);
  });

  it('holds a path under the working folder or the launch folder a fact names', () => {
    const cd = record('a', { directory: '/repo', agentFolder: { checkout: '/repo-wt', cwd: '/repo-wt', branch: 'w', linked: true } });
    expect(underSession('/repo-wt/src/a.ts', cd)).toBe(true);
    const tool = record('a', { directory: '/repo/.claude/worktrees/w1', worktree: { path: '/repo/.claude/worktrees/w1', branch: 'w1' }, launchFolder: '/repo/packages/app' });
    expect(underSession('/repo/packages/app/index.ts', tool)).toBe(true);
    expect(underSession('/repo/README.md', tool)).toBe(false);
  });
});
