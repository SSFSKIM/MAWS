import { describe, expect, it } from 'vitest';
import { ArtifactSchema } from './entity';

const ID = '3f2b8a1c-5d4e-4f6a-8b7c-9d0e1f2a3b4c';

describe('the artifact entity (X23)', () => {
  const artifact = {
    id: ID,
    kind: 'document',
    title: 'Quarterly plan',
    createdBy: { kind: 'human' },
    createdAt: 1_760_000_000_000,
    updatedAt: 1_760_000_100_000,
    lastViewedAt: null,
    pinned: false,
    agentEditsAsSuggestions: false, // M4 (Decision Log 31a)
  };

  it('refuses an unknown kind, a non-UUID id, a handle outside the old tool’s id grammar, and an unknown key', () => {
    expect(ArtifactSchema.safeParse(artifact).success).toBe(true); // the control
    expect(ArtifactSchema.safeParse({ ...artifact, kind: 'spreadsheet' }).success).toBe(false);
    expect(ArtifactSchema.safeParse({ ...artifact, id: 'report' }).success).toBe(false);
    expect(ArtifactSchema.safeParse({ ...artifact, handle: '../escape' }).success).toBe(false);
    expect(ArtifactSchema.safeParse({ ...artifact, deletedAt: 5 }).success).toBe(false);
  });
});
