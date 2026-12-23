import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { Reader } from '@shared/ipc/client';
import { DRAFT_CLAIM, DRAFT_KEPT_WORDS, settles, STAGED_DRAFT_WORDS, STALE_DRAFT_WORDS, type Draft, type TakeBackMark } from '@shared/ipc/schema/session';
import { summary, tempDir } from '../../../test/support/index-fixture';
import { Index } from './index';

const DRAFT: Draft = { doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'half a thought' }] }] }, attachments: [{ path: '/tmp/a.png', kind: 'image' }], updatedAt: '2026-09-28T10:00:00.000Z' };

describe('composer drafts', () => {
  let dir: ReturnType<typeof tempDir>;
  let index: Index;
  let appId: AppSessionId;
  beforeEach(() => {
    dir = tempDir();
    index = new Index(join(dir.path, 'index.sqlite'));
    appId = index.sessions.upsertFromSummary(summary()).record.appId;
  });
  afterEach(() => {
    index.close();
    dir.dispose();
  });

  // P5 O8 M6a (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, Interfaces §P): the session's own draft is the
  // machine's owners' ('owner', the default); each other member's is their own, and no side's write reaches another's.
  it('keeps a draft per member beside the owners’ own, each written and deleted alone, across a reopen', () => {
    const B = 'b'.repeat(32);
    const C = 'c'.repeat(32);
    const theirs: Draft = { doc: { type: 'doc' }, attachments: [], updatedAt: '2026-09-28T11:00:00.000Z' };
    index.drafts.set(appId, DRAFT);
    expect(index.drafts.get(appId, B)).toBeNull();
    index.drafts.set(appId, theirs, B);
    expect(index.drafts.get(appId, B)).toEqual(theirs);
    expect(index.drafts.get(appId, C)).toBeNull();
    expect(index.drafts.get(appId)).toEqual(DRAFT);
    expect(index.drafts.get(appId, 'owner')).toEqual(DRAFT);
    index.close();
    index = new Index(join(dir.path, 'index.sqlite'));
    expect(index.drafts.get(appId, B)).toEqual(theirs);
    index.drafts.set(appId, null);
    expect(index.drafts.get(appId, B)).toEqual(theirs);
    index.drafts.set(appId, DRAFT);
    index.drafts.set(appId, null, B);
    expect(index.drafts.get(appId, B)).toBeNull();
    expect(index.drafts.get(appId)).toEqual(DRAFT);
  });

  // UX wave U4a (docs/doperpowers/plans/2026-11-12-ux-wave-U4a-composer.md, decision 13; Interfaces D; Acceptance 6):
  // taking a message back keeps a copy in the draft store first. Its save names the claim, written only where no draft
  // with a document is kept; its document carries `attrs.takeBack` (a stage), and while a stage is kept every save but
  // the one naming `settles(<its revision>)` is refused, so nothing writes over the message before the box holds it.
  describe('the take-back’s claim, the stage’s fence and its settling save (UX wave U4a)', () => {
    const MEMBER = 'b'.repeat(32);
    const mark: TakeBackMark = { ref: 'steer-7', kind: 'steer', since: '2026-11-13T09:00:00.000Z' };
    const stage = (updatedAt: string): Draft => ({ doc: { type: 'doc', attrs: { takeBack: mark }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'rename the module' }] }] }, attachments: [], updatedAt });
    const loaded = (updatedAt: string): Draft => ({ doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'rename the module' }] }] }, attachments: [], updatedAt });

    it('a claim is taken by a slot never written and by one a send has just cleared, and refused where a document is kept', () => {
      for (const reader of ['owner', MEMBER] as Reader[]) {
        index.drafts.set(appId, stage('2026-11-13T09:00:01.000Z'), reader, DRAFT_CLAIM); // never written
        expect(index.drafts.get(appId, reader)).toEqual(stage('2026-11-13T09:00:01.000Z'));
        index.drafts.set(appId, DRAFT, reader, settles('2026-11-13T09:00:01.000Z'));
        expect(() => index.drafts.set(appId, stage('2026-11-13T09:00:02.000Z'), reader, DRAFT_CLAIM)).toThrow(DRAFT_KEPT_WORDS); // a document is kept
        expect(index.drafts.get(appId, reader)).toEqual(DRAFT);
        index.drafts.set(appId, null, reader); // the send's clear: a tombstone
        index.drafts.set(appId, stage('2026-11-13T09:00:03.000Z'), reader, DRAFT_CLAIM);
        expect(index.drafts.get(appId, reader)).toEqual(stage('2026-11-13T09:00:03.000Z'));
      }
    });

    it('while a stage is kept every save is refused but its settling one, which is taken once; the owners’ and a member’s alike', () => {
      for (const reader of ['owner', MEMBER] as Reader[]) {
        const kept = stage(`2026-11-13T10:00:00.000Z#${reader}`);
        index.drafts.set(appId, kept, reader, DRAFT_CLAIM);
        expect(() => index.drafts.set(appId, DRAFT, reader)).toThrow(STAGED_DRAFT_WORDS); // a pending save naming nothing
        expect(() => index.drafts.set(appId, DRAFT, reader, null)).toThrow(STAGED_DRAFT_WORDS);
        expect(() => index.drafts.set(appId, DRAFT, reader, kept.updatedAt)).toThrow(STAGED_DRAFT_WORDS); // the bare revision
        expect(() => index.drafts.set(appId, stage('2026-11-13T10:00:01.000Z'), reader, DRAFT_CLAIM)).toThrow(STAGED_DRAFT_WORDS);
        expect(() => index.drafts.set(appId, null, reader)).toThrow(STAGED_DRAFT_WORDS); // a clear
        expect(index.drafts.get(appId, reader)).toEqual(kept);
        index.drafts.set(appId, loaded('2026-11-13T10:00:02.000Z'), reader, settles(kept.updatedAt));
        expect(index.drafts.get(appId, reader)).toEqual(loaded('2026-11-13T10:00:02.000Z'));
        expect(() => index.drafts.set(appId, loaded('2026-11-13T10:00:03.000Z'), reader, settles(kept.updatedAt))).toThrow(STALE_DRAFT_WORDS); // a second settle: no stage at that revision
        expect(index.drafts.get(appId, reader)).toEqual(loaded('2026-11-13T10:00:02.000Z'));
        index.drafts.set(appId, DRAFT, reader, '2026-11-13T10:00:02.000Z'); // the slot is the editor's again
        expect(index.drafts.get(appId, reader)).toEqual(DRAFT);
      }
      expect(() => index.drafts.set(appId, DRAFT, 'c'.repeat(32), settles('2026-11-13T10:00:00.000Z'))).toThrow(STALE_DRAFT_WORDS); // never written
    });
  });
});
