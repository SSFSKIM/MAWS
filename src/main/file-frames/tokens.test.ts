// The table of file frames' tokens (UX wave U6b-2, docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md,
// Interfaces §C, "Who owns a token"): a token is issued to one page, answers its owner's web contents alone, is released
// by that page or at its end, and closes its source when it goes. Every name here is invented.
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { endableClientRef } from '@shared/ipc/client';
import { copySource, type ByteSource } from './source';
import { createFrameTokens, type FrameFixed } from './tokens';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

/** A source that records its close. */
function source(): ByteSource & { closed: number } {
  const made = {
    closed: 0,
    read: async () => ({ bytes: new Uint8Array(), size: 0, identity: 'one' }),
    close: async () => void made.closed++,
  };
  return made;
}
const fixed = (made: ByteSource = source(), name = 'report.pdf'): FrameFixed => ({ name, framed: 'pdf', mime: 'application/pdf', csp: null, source: made });
const page = (n: number) => endableClientRef(`page:${n}.1`);

describe('issue', () => {
  it('a token is drawn again while it holds no letter, or is already held', () => {
    const digits = '01234567890123456789012345678901';
    const a = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const b = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const draws = [digits, a, digits, a, b];
    const tokens = createFrameTokens(() => draws.shift()!);
    const first = tokens.issue(page(1), 1, fixed());
    const second = tokens.issue(page(1), 1, fixed());
    expect(first).toMatchObject({ token: a });
    expect(second).toMatchObject({ token: b });
    expect(draws).toEqual([]);
  });

  it('an issue whose page ended meanwhile records nothing', () => {
    const tokens = createFrameTokens(() => 'cccccccccccccccccccccccccccccccc');
    const owner = page(1);
    owner.end();
    const made = source();
    expect(tokens.issue(owner, 1, fixed(made))).toBe('gone');
    expect(tokens.get('cccccccccccccccccccccccccccccccc')).toBeNull();
    expect(tokens.ownerOf('cccccccccccccccccccccccccccccccc')).toBeNull();
    expect(made.closed).toBe(0); // the caller closes it
  });
});

describe('release', () => {
  it('a release by another page fails and the token still serves', () => {
    const tokens = createFrameTokens();
    const owner = page(1);
    const made = source();
    const issued = tokens.issue(owner, 1, fixed(made));
    if (typeof issued === 'string') throw new Error(issued);
    expect(tokens.release(issued.token, page(2))).toBe(false);
    expect(tokens.release(issued.token, endableClientRef('page:1.2'))).toBe(false); // the same window, reloaded
    expect(tokens.get(issued.token)).toBe(issued);
    expect(tokens.ownerOf(issued.token)).toBe(1);
    expect(made.closed).toBe(0);
  });

  it('a page’s end releases every token it owns and closes every copy', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'maws-frame-tokens-'));
    dirs.push(dir);
    await writeFile(join(dir, 'copy'), 'copied bytes');
    const handle = await open(join(dir, 'copy'), 'r');
    const tokens = createFrameTokens();
    const owner = page(1);
    const other = page(2);
    const copy = tokens.issue(owner, 1, fixed(copySource(handle, 12)));
    const local = source();
    const second = tokens.issue(owner, 1, fixed(local));
    const kept = tokens.issue(other, 2, fixed());
    if (typeof copy === 'string' || typeof second === 'string' || typeof kept === 'string') throw new Error('not issued');
    owner.end();
    expect(tokens.get(copy.token)).toBeNull();
    expect(tokens.get(second.token)).toBeNull();
    expect(local.closed).toBe(1);
    await expect.poll(() => handle.fd).toBe(-1); // the copy's descriptor closed: it has no name, so this is its end
    expect(tokens.get(kept.token)).toBe(kept);
    // and the page's place is free again: a new instance of the window issues afresh
    expect(typeof tokens.issue(endableClientRef('page:1.2'), 1, fixed())).toBe('object');
  });
});
