import { describe, expect, it } from 'vitest';
import { SessionRecordSchema, type SessionRecord } from './session';

const record = (): SessionRecord =>
  SessionRecordSchema.parse({
    appId: 'app-1',
    engineSessionId: 's1',
    projectId: null,
    directory: '/Users/new/Developer/GitHub/MAWS',
    additionalDirectories: [],
    worktree: null,
    branch: 'main',
    title: { text: 'Untitled', source: 'none' },
    pinned: false,
    archived: false,
    holder: { kind: 'self' },
    lastSeen: { messageUuid: null, at: null },
    unread: false,
    engineVersion: '2.1.283',
    gateway: { routed: false, baseUrl: null, autoModeServer: 'unknown' }, // C3: the X1 gateway extension
    model: { requested: null, resolved: 'claude-sonnet-5' },
    effort: null,
    permissionMode: { requested: 'default', effective: 'default', refusal: null },
    lineage: null, // E3 (X11)
    createdAt: '2026-09-28T10:00:00.000Z',
    updatedAt: '2026-09-28T10:00:00.000Z',
  });

describe('the session record’s permission mode', () => {
  it('rejects a silent downgrade and accepts the same downgrade with its refusal code', () => {
    const downgraded = { ...record(), permissionMode: { requested: 'auto', effective: 'default', refusal: null } };
    const result = SessionRecordSchema.safeParse(downgraded);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues.map((i) => i.path.join('.'))).toContain('permissionMode.refusal');
    expect(SessionRecordSchema.safeParse({ ...downgraded, permissionMode: { requested: 'auto', effective: 'default', refusal: 'auto_mode_model' } }).success).toBe(true);
  });

  it('rejects a refusal that did not happen and accepts the honoured request', () => {
    expect(SessionRecordSchema.safeParse({ ...record(), permissionMode: { requested: 'auto', effective: 'auto', refusal: 'auto_mode_model' } }).success).toBe(false);
    expect(SessionRecordSchema.safeParse({ ...record(), permissionMode: { requested: 'auto', effective: 'auto', refusal: null } }).success).toBe(true);
  });
});
