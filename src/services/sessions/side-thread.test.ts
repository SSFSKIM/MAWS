// A side thread opened from a comment or from answered side questions (E3 execution document, Design §3, §5 and §9):
// C10's fork path with a guard of its own (a running turn does not refuse it), lineage from the intent, the anchored
// first message, the thread named by its anchor, and `side.thread.opened` in the parent's stream; and C10's own Fork
// now carrying `fork` lineage.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as z from 'zod';
import { anchoredMessage, commentsMessage, promotionMessage, readAnchoredMessage } from '@shared/anchor/message';
import { AnchorSchema, type Anchor } from '@shared/anchor/anchor';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import type { LaunchSpec } from '@shared/engine/launch-spec';
import { sessionIdFor, summary } from '../../../test/support/index-fixture';
import { SessionHarness } from '../../../test/support/session-harness';
import { InvalidSideInput } from '@shared/anchor/invalid';
import { ScreenshotRefused } from '@shared/anchor/screenshot';
import { FULL_MAWS_TOOL_SET, type MawsToolSet } from '@shared/maws/tool-set'; // board ticket 421

vi.mock('electron', () => {
  throw new Error('SessionService must not load Electron');
});

const GIF = Buffer.from('GIF89a, an invented frame'); // typed by its magic bytes alone (screenshot.ts)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const SID = sessionIdFor(0x5e);
const TURN = { id: 'x', origin: 'human', startedAt: '', acceptedAt: null, userMessageUuids: [] } as never;

describe('side threads', () => {
  let h: SessionHarness;
  let anchor: Anchor;
  beforeEach(async () => {
    h = await new SessionHarness().start();
    anchor = { kind: 'file-line', locator: `${h.work}/src/x.ts#L42`, label: 'src/x.ts:42', path: `${h.work}/src/x.ts`, line: 42 };
  });
  afterEach(() => h.dispose());

  const parentRecord = (title: string | null = 'Plan') => {
    h.trustDirectory(h.work);
    const record = h.index.sessions.upsertFromSummary(summary({ sessionId: SID, directory: h.work, customTitle: title })).record;
    h.writeTranscript(h.work, SID);
    return record;
  };
  const sent = (appSessionId: string) => h.host.calls.filter((c) => c.name === 'session.send' && (c.input as { appSessionId: string }).appSessionId === appSessionId).map((c) => (c.input as { content: unknown }).content);
  const parentEvents = (parent: AppSessionId) =>
    h.events.filter((e) => e.name === 'session.eventBatch' && (e.payload as { appSessionId: string }).appSessionId === parent).flatMap((e) => (e.payload as { events: SessionEvent[] }).events);

  it('forks a parent mid-turn (C10’s Fork still refuses it busy), with lineage, the anchored first message and the thread named by its label', async () => {
    const parent = parentRecord();
    h.host.reserve(parent.appId, { cwd: h.work, turn: TURN });
    expect(await h.service.fork(parent.appId, { kind: 'inPlace' }, { message: null, rewindTo: null })).toMatchObject({ status: 'refused', reason: 'busy' });

    const withShot = { ...anchor, screenshot: { path: '/elsewhere/shot.png', width: 2, height: 2 } }; // a producer's stray field: never used
    const outcome = await h.service.openSideThread(parent.appId, { kind: 'comment', anchor: withShot, text: '  Why is this null-checked twice? ', screenshot: null });
    expect(outcome).toMatchObject({ status: 'starting' });
    const child = outcome.appSessionId;
    expect(await h.settled(child)).toMatchObject({ phase: 'ready', outcome: { firstTurn: 'sent' } });

    const spec = h.host.launches.find((s: LaunchSpec) => s.appSessionId === child)!;
    expect(spec).toMatchObject({ cwd: h.work, resume: { sessionId: SID, fork: true }, inheritGrantsFrom: parent.appId });
    const text = anchoredMessage({ anchor, text: 'Why is this null-checked twice?', destination: 'thread', screenshot: false });
    expect(sent(child)).toEqual([[{ type: 'text', text }]]);
    const lineage = { kind: 'side-thread', parentAppSessionId: parent.appId, parentEngineSessionId: SID, anchor, openedBy: 'comment' };
    expect(h.index.sessions.get(child)!.lineage).toEqual(lineage);
    expect(h.host.calledWith('session.renameSession')).toEqual([{ appSessionId: child, title: 'src/x.ts:42' }]);
    // M5: until the engine's title is read back, the record is titled by the same name, never by the anchored prompt
    expect(h.index.sessions.get(child)!.title).toEqual({ text: 'src/x.ts:42', source: 'none' });

    const opened = parentEvents(parent.appId);
    expect(opened).toEqual([
      {
        id: `${parent.appId}:side-thread:${child}:opened`, sessionId: SID, at: h.index.sideThreads.get(child)!.openedAt, seq: null, agentId: null, parentToolUseId: null,
        kind: 'side.thread.opened', childAppSessionId: child, childEngineSessionId: h.index.sessions.get(child)!.engineSessionId, anchor, openedBy: 'comment',
      },
    ]);
    expect(h.index.sideThreads.of(parent.appId).map((row) => row.childAppSessionId)).toEqual([child]);
    expect(h.host.calledWith('session.send').filter((c) => (c as { appSessionId: string }).appSessionId === parent.appId)).toEqual([]); // the main conversation got nothing
  });

  // Board ticket 421 (docs/doperpowers/plans/2026-11-23-tool-choice.md, D1): a side thread is a fork of its parent's
  // conversation, so it keeps the parent's set of MAWS's tools, and a parent with none gives it the full set
  it('board ticket 421: a thread takes its parent’s set of MAWS’s tools, and the full set from a parent with none', async () => {
    const set: MawsToolSet = { artifacts: true, documents: false, dashboards: true, auxiliary: false, question: 'maws' };
    h.trustDirectory(h.work);
    const withSet = randomUUID() as AppSessionId;
    const engineId = sessionIdFor(0x5f);
    h.index.sessions.createForLaunch({
      appSessionId: withSet, directory: h.work, additionalDirectories: [], worktree: null, model: { requested: null, resolved: null }, effort: null,
      permissionMode: { requested: 'default', effective: 'default', refusal: null }, mawsTools: set,
    });
    h.index.sessions.bindEngineId(withSet, engineId);
    h.writeTranscript(h.work, engineId);
    const kept = await h.service.openSideThread(withSet, { kind: 'comment', anchor, text: 'Why?', screenshot: null });
    expect(await h.settled(kept.appSessionId)).toMatchObject({ phase: 'ready' });
    expect(h.host.launches.find((s: LaunchSpec) => s.appSessionId === kept.appSessionId)!.mawsTools).toEqual(set);
    expect(h.index.sessions.get(kept.appSessionId)!.mawsTools).toEqual(set);
    const plain = parentRecord();
    // C7: a thread of a session MAWS never launched is a new conversation to it, served the engine's question tool
    const found = await h.service.openSideThread(plain.appId, { kind: 'comment', anchor, text: 'Why?', screenshot: null });
    expect(await h.settled(found.appSessionId)).toMatchObject({ phase: 'ready' });
    expect(h.index.sessions.get(found.appSessionId)!.mawsTools).toEqual({ ...FULL_MAWS_TOOL_SET, question: 'engine' });
    h.index.sessions.setRoute(plain.appId, 'direct'); // MAWS launched it: its full set is its own (the question sheet's C7)
    const full = await h.service.openSideThread(plain.appId, { kind: 'comment', anchor, text: 'Why?', screenshot: null });
    expect(await h.settled(full.appSessionId)).toMatchObject({ phase: 'ready' });
    expect(h.host.launches.find((s: LaunchSpec) => s.appSessionId === full.appSessionId)).not.toHaveProperty('mawsTools');
    expect(h.index.sessions.get(full.appSessionId)).not.toHaveProperty('mawsTools');
  });

  it('continues answered side questions as a thread titled "Side question", with the promotion as its first prompt', async () => {
    const parent = parentRecord();
    const exchanges = [{ question: 'What word did I ask you to remember?', response: 'ZEBRA' }];
    const outcome = await h.service.openSideThread(parent.appId, { kind: 'btw', exchanges, text: 'Spell it backwards.' });
    const child = outcome.appSessionId;
    await h.settled(child);
    // ticket 733a: the thread's session did not exist when the promotion was composed, so its segment's id is random
    const id = /<pasted_content id=\\"([0-9a-f]{4})\\">/.exec(JSON.stringify(sent(child)))?.[1] ?? '';
    expect(sent(child)).toEqual([[{ type: 'text', text: promotionMessage(exchanges, 'Spell it backwards.', id) }]]);
    expect(h.index.sessions.get(child)!.lineage).toEqual({ kind: 'side-thread', parentAppSessionId: parent.appId, parentEngineSessionId: SID, openedBy: 'btw' });
    expect(h.host.calledWith('session.renameSession')).toEqual([{ appSessionId: child, title: 'Side question' }]);
    expect(h.index.sessions.get(child)!.title).toEqual({ text: 'Side question', source: 'none' }); // M5
    expect(parentEvents(parent.appId)).toEqual([expect.objectContaining({ kind: 'side.thread.opened', anchor: null, openedBy: 'btw' })]);
  });

  it('refuses a promotion larger than a send may be before anything is created', async () => {
    const parent = parentRecord();
    const exchanges = Array.from({ length: 11 }, (_, i) => ({ question: `q${i}`, response: 'r'.repeat(100_000) }));
    const refused = h.service.openSideThread(parent.appId, { kind: 'btw', exchanges, text: null });
    await expect(refused).rejects.toBeInstanceOf(InvalidSideInput);
    await expect(refused).rejects.toMatchObject({ path: [] }); // the `from` input as a whole
    expect(await h.service.listIntents()).toEqual([]);
    expect(h.host.launches).toEqual([]);
  });

  it('sends a screenshot under userData as the image before the text; one outside every root is refused with its reason', async () => {
    const parent = parentRecord();
    mkdirSync(join(h.userData, 'captures'));
    const shot = join(h.userData, 'captures', 'shot.png');
    writeFileSync(shot, PNG);
    const outcome = await h.service.openSideThread(parent.appId, { kind: 'comment', anchor, text: 'Look', screenshot: { path: shot, width: 1, height: 1 } });
    await h.settled(outcome.appSessionId);
    expect(sent(outcome.appSessionId)).toEqual([
      [
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG.toString('base64') } },
        { type: 'text', text: anchoredMessage({ anchor, text: 'Look', destination: 'thread', screenshot: true }) },
      ],
    ]);

    const away = join(h.root, 'away.png');
    writeFileSync(away, PNG);
    const launches = h.host.launches.length;
    const refused = h.service.openSideThread(parent.appId, { kind: 'comment', anchor, text: 'Look', screenshot: { path: away, width: 1, height: 1 } });
    await expect(refused).rejects.toBeInstanceOf(ScreenshotRefused);
    await expect(refused).rejects.toMatchObject({ path: ['screenshot'] });
    await expect(refused).rejects.toThrow('screenshot: not under an allowed root');
    expect(h.host.launches).toHaveLength(launches);
    expect(await h.service.listIntents()).toEqual([]);
  });

  // UX wave U5a (docs/doperpowers/plans/2026-11-12-ux-wave-U5a-comment-card.md, Interfaces §B.1, decision 11): a pass of
  // several comments opens one thread; the first comment stays in `anchor`, `text` and `screenshot`, the others in `more`
  describe('from several comments (UX wave U5a)', () => {
    const shotsUnderUserData = () => {
      mkdirSync(join(h.userData, 'browser', 'crops'), { recursive: true });
      const png = join(h.userData, 'browser', 'crops', 'a.png');
      const gif = join(h.userData, 'browser', 'crops', 'c.gif');
      writeFileSync(png, PNG);
      writeFileSync(gif, GIF);
      return { png: { path: png, width: 1, height: 1 }, gif: { path: gif, width: 1, height: 1 } };
    };
    const others = (): Anchor[] => [
      { ...anchor, locator: `${h.work}/src/y.ts#L7`, label: 'src/y.ts:7', path: `${h.work}/src/y.ts`, line: 7 },
      { ...anchor, locator: `${h.work}/src/z.ts#L9`, label: 'src/z.ts:9', path: `${h.work}/src/z.ts`, line: 9 },
    ];

    it('sends the screenshots in the comments’ order before one text, keeps the first comment’s anchor and titles the thread "… and 2 more"', async () => {
      const parent = parentRecord();
      const { png, gif } = shotsUnderUserData();
      const [second, third] = others();
      const outcome = await h.service.openSideThread(parent.appId, {
        kind: 'comment', anchor, text: 'First.', screenshot: png,
        more: [{ anchor: second!, text: ' Second. ', screenshot: null }, { anchor: third!, text: 'Third.', screenshot: gif }],
      });
      const child = outcome.appSessionId;
      expect(await h.settled(child)).toMatchObject({ phase: 'ready', outcome: { firstTurn: 'sent' } });
      const text = commentsMessage([{ anchor, text: 'First.', screenshot: true }, { anchor: second!, text: 'Second.', screenshot: false }, { anchor: third!, text: 'Third.', screenshot: true }], 'thread');
      expect(sent(child)).toEqual([
        [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG.toString('base64') } },
          { type: 'image', source: { type: 'base64', media_type: 'image/gif', data: GIF.toString('base64') } },
          { type: 'text', text },
        ],
      ]);
      expect(h.index.sessions.get(child)!.lineage).toEqual({ kind: 'side-thread', parentAppSessionId: parent.appId, parentEngineSessionId: SID, anchor, openedBy: 'comment' });
      expect(h.host.calledWith('session.renameSession')).toEqual([{ appSessionId: child, title: 'src/x.ts:42 and 2 more' }]);
      expect(h.index.sessions.get(child)!.title).toEqual({ text: 'src/x.ts:42 and 2 more', source: 'none' });
      expect(parentEvents(parent.appId)).toEqual([expect.objectContaining({ kind: 'side.thread.opened', childAppSessionId: child, anchor, openedBy: 'comment' })]); // the first comment's label alone
    });

    it('refuses a screenshot of a later comment outside every root, naming its place in `more`, before anything is created', async () => {
      const parent = parentRecord();
      const { png } = shotsUnderUserData();
      const away = join(h.root, 'away.png');
      writeFileSync(away, PNG);
      const [second, third] = others();
      const refused = h.service.openSideThread(parent.appId, {
        kind: 'comment', anchor, text: 'First.', screenshot: png,
        more: [{ anchor: second!, text: 'Second.', screenshot: null }, { anchor: third!, text: 'Third.', screenshot: { path: away, width: 1, height: 1 } }],
      });
      await expect(refused).rejects.toBeInstanceOf(ScreenshotRefused);
      await expect(refused).rejects.toMatchObject({ path: ['more', 1, 'screenshot'] });
      await expect(refused).rejects.toThrow('screenshot: not under an allowed root');
      expect(h.host.launches).toEqual([]);
      expect(await h.service.listIntents()).toEqual([]);
    });
  });

  it('names the thread in the index when the engine refuses the rename', async () => {
    const parent = parentRecord();
    h.host.renameError = 'rename refused';
    const outcome = await h.service.openSideThread(parent.appId, { kind: 'comment', anchor, text: 'Why?', screenshot: null });
    await h.settled(outcome.appSessionId);
    expect(h.index.sessions.get(outcome.appSessionId)!.title).toEqual({ text: 'src/x.ts:42', source: 'user' });
  });

  // E11 (tracker row E3 "quit before finishBinding leaves a side thread unrenamed"): binding recovery at launch
  describe('a quit after the first message reached C3 and before the thread was bound', () => {
    const quitBeforeBinding = async (keep: boolean, more?: { anchor: Anchor; text: string; screenshot: null }[]) => {
      const parent = parentRecord();
      h.hangPut = (intent) => intent.progress.send !== null; // the app dies as it records the handoff
      const outcome = await h.service.openSideThread(parent.appId, { kind: 'comment', anchor, text: 'Why?', screenshot: null, ...(more !== undefined && { more }) });
      const child = outcome.appSessionId;
      await h.until(() => h.gateReached);
      expect(h.host.calledWith('session.renameSession')).toEqual([]);
      expect(h.index.sideThreads.get(child)).toBeNull();
      await h.restart({ keep });
      return { parent: parent.appId, child };
    };

    it('renames the thread and records and shows its opened row once the next start hands it off', async () => {
      const { parent, child } = await quitBeforeBinding(false);
      expect(h.host.calledWith('session.renameSession')).toEqual([{ appSessionId: child, title: 'src/x.ts:42' }]);
      expect(h.index.sideThreads.of(parent).map((row) => row.childAppSessionId)).toEqual([child]);
      expect(parentEvents(parent)).toContainEqual(expect.objectContaining({ kind: 'side.thread.opened', childAppSessionId: child, id: `${parent}:side-thread:${child}:opened` }));
      expect(await h.service.listIntents()).toEqual([]);
      expect(h.host.disk.queues.get(child)).toHaveLength(1); // sent once, before the quit (C3's queue)
      expect(sent(child)).toEqual([]); // and not again
    });

    it('titles a thread of several comments "… and N more" there too (UX wave U5a, decision 11)', async () => {
      const { child } = await quitBeforeBinding(false, [{ anchor: { ...anchor, label: 'src/y.ts:7' }, text: 'And this?', screenshot: null }]);
      expect(h.host.calledWith('session.renameSession')).toEqual([{ appSessionId: child, title: 'src/x.ts:42 and 1 more' }]);
    });

    it('does the same for a thread a kept supervisor still runs', async () => {
      const { parent, child } = await quitBeforeBinding(true);
      expect(h.host.calledWith('session.renameSession')).toEqual([{ appSessionId: child, title: 'src/x.ts:42' }]);
      expect(h.index.sideThreads.of(parent).map((row) => row.childAppSessionId)).toEqual([child]);
      expect(await h.service.listIntents()).toEqual([]);
    });
  });

  it('refuses a parent that is gone or was never bound, as a fork is refused', async () => {
    const parent = parentRecord();
    expect(await h.service.openSideThread('5d1b5a0e-1111-4222-8333-444444444444' as AppSessionId, { kind: 'comment', anchor, text: 'x', screenshot: null })).toMatchObject({ status: 'refused', reason: 'unknown_session' });
    h.index.sessions.unbindEngineId(parent.appId);
    expect(await h.service.openSideThread(parent.appId, { kind: 'comment', anchor, text: 'x', screenshot: null })).toMatchObject({ status: 'refused', reason: 'no_engine_session' });
    expect(h.host.launches).toEqual([]);
    expect(await h.service.listIntents()).toEqual([]);
  });

  // P3-F L242: a blank chat (H's no-message Start: a pinned engine id and no transcript yet) has no conversation to fork;
  // `--resume <pin> --fork-session` would fail after the start answered, so the card would read a send that never was
  it('refuses a parent with a pinned engine id and no transcript yet (a blank chat), Side and Fork alike, before anything is created', async () => {
    h.trustDirectory(h.work);
    const blank = h.index.sessions.upsertFromSummary(summary({ sessionId: SID, directory: h.work, customTitle: 'Blank' })).record; // no transcript
    const refused = { status: 'refused', reason: 'no_engine_session', message: 'the session has no engine conversation to fork yet' };
    expect(await h.service.openSideThread(blank.appId, { kind: 'comment', anchor, text: 'Why?', screenshot: null })).toMatchObject(refused);
    expect(await h.service.fork(blank.appId, { kind: 'inPlace' }, { message: null, rewindTo: null })).toMatchObject(refused);
    expect(h.host.launches).toEqual([]);
    expect(h.host.calledWith('session.send')).toEqual([]);
    expect(await h.service.listIntents()).toEqual([]);
    h.writeTranscript(h.work, SID); // the engine wrote its first turn: the same parent forks
    const outcome = await h.service.openSideThread(blank.appId, { kind: 'comment', anchor, text: 'Why?', screenshot: null });
    expect(outcome).toMatchObject({ status: 'starting' });
    expect(await h.settled(outcome.appSessionId)).toMatchObject({ phase: 'ready' });
  });

  it('C10’s Fork carries fork lineage on its record', async () => {
    const parent = parentRecord();
    const outcome = await h.service.fork(parent.appId, { kind: 'inPlace' }, { message: null, rewindTo: null });
    await h.settled(outcome.appSessionId);
    expect(h.index.sessions.get(outcome.appSessionId)!.lineage).toEqual({ kind: 'fork', parentAppSessionId: parent.appId, parentEngineSessionId: SID, openedBy: 'fork' });
    expect(parentEvents(parent.appId)).toEqual([]); // a fork is no side thread: no row in the parent
  });

  // UX wave U5b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U5b-review-source-control.md, §A and §K; decision 25): a
  // thread opened from a comment on a commit's diff. Both builds that bind hold a stored lineage's anchor to a strict
  // schema with no `commit`, so the lineage keeps neither the commit nor its repository-relative path; the commit stays in
  // the first message's lead and tag.
  describe('from a comment on a commit’s diff (UX wave U5b-2)', () => {
    // The anchor schema's keys as build 2c7044231 has them (`git show 2c7044231:src/shared/anchor/anchor.ts`), held here
    const KEYS_2C7044231 = ['kind', 'locator', 'label', 'pageUrl', 'path', 'line', 'screenshot', 'side', 'prNumber', 'css', 'role', 'name', 'a11y', 'box', 'artifactId', 'threadId', 'artifactKind', 'artifactTarget'] as const;
    const Older = z.strictObject(AnchorSchema.pick(Object.fromEntries(KEYS_2C7044231.map((key) => [key, true])) as Record<(typeof KEYS_2C7044231)[number], true>).shape);
    const SHA = '3f9a1c27b84e5d60a1f2c3b4d5e6f708192a3b4c';
    const onCommit = (): Anchor => ({ kind: 'file-line', locator: `src/x.ts#L42@${SHA}`, label: 'x.ts:42 · 3f9a1c2', path: 'src/x.ts', line: 42, side: 'new', commit: SHA });
    const inLineage = { kind: 'file-line', locator: `src/x.ts#L42@${SHA}`, label: 'x.ts:42 · 3f9a1c2', line: 42, side: 'new' };
    const lineageOf = (child: AppSessionId) => h.index.sessions.get(child)!.lineage as { anchor?: unknown } | null;

    it('stores a lineage whose anchor has no commit and no path on the record the index answers, its opened event the same, and the full hash in the first message’s tag', async () => {
      const parent = parentRecord();
      const outcome = await h.service.openSideThread(parent.appId, { kind: 'comment', anchor: onCommit(), text: 'Why this order?', screenshot: null });
      const child = outcome.appSessionId;
      expect(await h.settled(child)).toMatchObject({ phase: 'ready', outcome: { firstTurn: 'sent' } });
      const kept = lineageOf(child)!.anchor;
      expect(kept).toEqual(inLineage);
      expect(Older.safeParse(kept).success).toBe(true);
      expect(parentEvents(parent.appId)).toEqual([expect.objectContaining({ kind: 'side.thread.opened', childAppSessionId: child, anchor: inLineage })]);
      const [[first]] = sent(child) as [[{ type: 'text'; text: string }]];
      expect(first.text).toBe(anchoredMessage({ anchor: onCommit(), text: 'Why this order?', destination: 'thread', screenshot: false }));
      expect(first.text).toContain(` commit="${SHA}"/>`);
      expect(readAnchoredMessage(first.text)!.comments[0]!.anchor.commit).toBe(SHA);
    });

    it('writes the same lineage to the setup intent on disk, and the record made from it after a quit holds it too', async () => {
      const parent = parentRecord();
      h.hangPut = (intent) => intent.progress.send !== null; // the app dies as it records the handoff: the intent before it is on disk
      const outcome = await h.service.openSideThread(parent.appId, { kind: 'comment', anchor: onCommit(), text: 'Why this order?', screenshot: null });
      const child = outcome.appSessionId;
      await h.until(() => h.gateReached);
      const stored = JSON.parse(readFileSync(join(h.userData, 'sessions', 'intents', `${child}.json`), 'utf8')) as { lineage: { anchor: unknown } };
      expect(stored.lineage.anchor).toEqual(inLineage);
      expect(Older.safeParse(stored.lineage.anchor).success).toBe(true);
      await h.restart({ keep: false });
      expect(lineageOf(child)!.anchor).toEqual(inLineage);
      expect(Older.safeParse(lineageOf(child)!.anchor).success).toBe(true);
    });
  });

  // P2-E1 start (2026-10-09): the artifact scope beside the launch spec (D10)
  describe('the artifact scope (P2-E1 G4)', () => {
    const launchOf = (appSessionId: string) => h.host.calledWith('session.launch').filter((input) => (input as { spec: LaunchSpec }).spec.appSessionId === appSessionId) as { spec: LaunchSpec; artifactScope?: AppSessionId[] }[];

    it('a side thread launches with its ancestors nearest first, a thread of a thread through its parent thread to the root; a fork with none', async () => {
      const parent = parentRecord();
      const first = await h.service.openSideThread(parent.appId, { kind: 'comment', anchor, text: 'Why?', screenshot: null });
      await h.settled(first.appSessionId);
      h.writeTranscript(h.work, h.index.sessions.get(first.appSessionId)!.engineSessionId!); // the thread's first turn (P3-F L242)
      expect(launchOf(first.appSessionId).map((input) => input.artifactScope)).toEqual([[parent.appId]]);
      const nested = await h.service.openSideThread(first.appSessionId, { kind: 'btw', exchanges: [{ question: 'Q?', response: 'A' }], text: 'More.' });
      await h.settled(nested.appSessionId);
      expect(launchOf(nested.appSessionId).map((input) => input.artifactScope)).toEqual([[first.appSessionId, parent.appId]]);
      const fork = await h.service.fork(parent.appId, { kind: 'inPlace' }, { message: null, rewindTo: null });
      await h.settled(fork.appSessionId);
      expect(launchOf(fork.appSessionId)).toEqual([{ spec: expect.anything() }]); // no artifactScope key at all
    });

    it("a side thread's resume launches with its scope again; a root's resume with none", async () => {
      const parent = parentRecord();
      const thread = await h.service.openSideThread(parent.appId, { kind: 'comment', anchor, text: 'Why?', screenshot: null });
      await h.settled(thread.appSessionId);
      h.host.table.clear(); // both exited
      expect(await h.service.startSession(thread.appSessionId, { message: null, options: {} })).toMatchObject({ status: 'starting' });
      expect(await h.settled(thread.appSessionId, 2)).toMatchObject({ phase: 'ready' });
      expect(launchOf(thread.appSessionId).map((input) => input.artifactScope)).toEqual([[parent.appId], [parent.appId]]);
      await h.service.startSession(parent.appId, { message: null, options: {} });
      expect(await h.settled(parent.appId)).toMatchObject({ phase: 'ready' });
      expect(launchOf(parent.appId)).toEqual([{ spec: expect.anything() }]);
    });
  });
  // P2-E1 end
});
