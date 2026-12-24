// The name every kind's linked-directory mirror writer gives an artifact's files (the P3-L document, Decision Log 12).
// The writers and their registry are src/engine-host/library/mirror.test.ts's.
import { describe, expect, it } from 'vitest';
import type { Artifact } from '@shared/artifacts/entity';
import { mirrorSlug } from './mirror';

const ID = '1a2b3c4d-0000-4000-8000-000000000000';
const artifact = (over: Partial<Artifact> = {}): Artifact => ({
  id: ID, kind: 'html', title: 'Launch plan', createdBy: { kind: 'human' }, createdAt: 1, updatedAt: 1, lastViewedAt: null, pinned: false, agentEditsAsSuggestions: false, ...over,
});

describe('mirrorSlug', () => {
  it('is the title made path-safe, suffixed with the id’s first 8 characters', () => {
    expect(mirrorSlug(artifact())).toBe('Launch-plan-1a2b3c4d');
    expect(mirrorSlug(artifact({ title: 'a/b\\c:d*e?f"g<h>i|j\u0007k  l' }))).toBe('a-b-c-d-e-f-g-h-i-j-k-l-1a2b3c4d');
    expect(mirrorSlug(artifact({ title: '..hidden' }))).toBe('hidden-1a2b3c4d'); // never a dot file
    expect(mirrorSlug(artifact({ title: '  ' }))).toBe('untitled-1a2b3c4d');
    expect(mirrorSlug(artifact({ title: '회의록 2026' }))).toBe('회의록-2026-1a2b3c4d');
    expect(mirrorSlug(artifact({ title: 'é' }))).toBe('é-1a2b3c4d'); // NFC, one name whatever the input form
    expect([...mirrorSlug(artifact({ title: '가'.repeat(200) })).replace(/-1a2b3c4d$/, '')]).toHaveLength(64);
  });
});
