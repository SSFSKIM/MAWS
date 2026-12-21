import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SetupIntent } from '@shared/sessions/intent';
import { inChatFolder } from '@shared/machine/chat-folder';
import { runGit } from '../../../test/support/git-fixture';
import { sessionIdFor, summary } from '../../../test/support/index-fixture';
import { DOWN_RELAY } from '../../../test/support/session-host';
import { SessionHarness } from '../../../test/support/session-harness';
import { chatFolderName, chatFoldersParent, makeChatFolder, mayTrustUnasked } from './chat-folders';

const MESSAGE = { content: 'Reply OK', display: 'Reply OK' };

describe('a chat folder', () => {
  let root: string;
  let parent: string;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-chat-folder-')));
    parent = join(root, 'MAWS');
  });
  afterEach(() => {
    if (existsSync(parent)) chmodSync(parent, 0o755);
    rmSync(root, { recursive: true, force: true });
  });
  const own = (path: string) => ({ trustKey: path, keyKind: 'directory' as const, isHome: false });

  it('has its parent in the home for the machine’s own profile alone; any other profile and MAWS_E2E keep it inside the profile', () => {
    const profile = join(root, 'Library', 'Application Support', 'MAWS');
    const at = { profile, env: {}, home: root, platform: 'darwin' as const };
    expect(chatFoldersParent(at)).toBe(parent);
    expect(chatFoldersParent({ ...at, env: { MAWS_E2E: '1' } })).toBe(join(profile, 'MAWS'));
    expect(chatFoldersParent({ ...at, profile: join(root, 'scratch') })).toBe(join(root, 'scratch', 'MAWS'));
  });

  it('is named by the day and four letters, and passes over a taken name, whose folder stays as it was', async () => {
    expect(chatFolderName(new Date(2026, 11, 22), () => 0)).toBe('2026-12-22-aaaa');
    mkdirSync(join(parent, '2026-12-22-aaaa'), { recursive: true });
    writeFileSync(join(parent, '2026-12-22-aaaa', 'kept.txt'), 'kept');
    const names = ['2026-12-22-aaaa', '2026-12-22-bbbb'];
    expect(await makeChatFolder(parent, () => names.shift()!)).toBe(join(parent, '2026-12-22-bbbb'));
    expect(readdirSync(join(parent, '2026-12-22-aaaa'))).toEqual(['kept.txt']);
    const made = await Promise.all(Array.from({ length: 20 }, () => makeChatFolder(parent)));
    expect(new Set(made).size).toBe(20);
    expect(made.every(inChatFolder)).toBe(true);
  });

  it('is refused with a plain reason where the parent is a file, a link, or not writable, and makes nothing', async () => {
    writeFileSync(parent, '');
    await expect(makeChatFolder(parent)).rejects.toThrow(`${parent} is a file, not a folder`);
    rmSync(parent);
    mkdirSync(join(root, 'elsewhere'));
    symlinkSync(join(root, 'elsewhere'), parent);
    await expect(makeChatFolder(parent)).rejects.toThrow('is a link to another place');
    expect(readdirSync(join(root, 'elsewhere'))).toEqual([]);
    rmSync(parent);
    mkdirSync(parent, { mode: 0o555 });
    await expect(makeChatFolder(parent)).rejects.toThrow(`Could not make a folder for this chat in ${parent}: MAWS may not write there`);
    expect(readdirSync(parent)).toEqual([]);
  });

  describe('is trusted without asking only', () => {
    let made: string;
    beforeEach(async () => {
      made = await makeChatFolder(parent);
    });

    it('while a real, empty folder directly under the real parent, under its own key', async () => {
      expect(await mayTrustUnasked(made, parent, own(made))).toBe(true);
    });
    it('not once anything is in it', async () => {
      writeFileSync(join(made, '.mcp.json'), '{}');
      expect(await mayTrustUnasked(made, parent, own(made))).toBe(false);
    });
    it('not a link standing in its place, nor a file, nor nothing', async () => {
      rmSync(made, { recursive: true });
      expect(await mayTrustUnasked(made, parent, own(made))).toBe(false);
      mkdirSync(join(root, 'elsewhere'));
      symlinkSync(join(root, 'elsewhere'), made);
      expect(await mayTrustUnasked(made, parent, own(made))).toBe(false);
      rmSync(made);
      writeFileSync(made, '');
      expect(await mayTrustUnasked(made, parent, own(made))).toBe(false);
    });
    it('not through a parent that became a link', async () => {
      rmSync(made, { recursive: true });
      rmSync(parent, { recursive: true });
      mkdirSync(join(root, 'real', made.split('/').at(-1)!), { recursive: true });
      symlinkSync(join(root, 'real'), parent);
      expect(await mayTrustUnasked(made, parent, own(made))).toBe(false);
    });
    it('not the parent, a folder above it, one deeper, or one elsewhere', async () => {
      mkdirSync(join(made, 'deeper'));
      mkdirSync(join(root, 'beside'));
      for (const path of [parent, root, join(made, 'deeper'), join(root, 'beside'), `${made}/../${made.split('/').at(-1)!}`]) expect([path, await mayTrustUnasked(path, parent, own(path))]).toEqual([path, false]);
    });
    it('not under another key: a repository’s root (the parent kept in git), or the home’s', async () => {
      expect(await mayTrustUnasked(made, parent, { ...own(parent), keyKind: 'repo' })).toBe(false);
      expect(await mayTrustUnasked(made, parent, { ...own(made), keyKind: 'repo' })).toBe(false);
      expect(await mayTrustUnasked(made, parent, { ...own(made), isHome: true })).toBe(false);
    });
  });
});

describe('a chat in no project', () => {
  let h: SessionHarness;
  let parent: string;
  beforeEach(async () => {
    h = await new SessionHarness().start();
    parent = join(h.home, 'MAWS');
  });
  afterEach(() => h.dispose());

  const folders = () => (existsSync(parent) ? readdirSync(parent).map((name) => join(parent, name)) : []);
  const intentOf = async (id: AppSessionId) => (await h.service.getIntent(id)) as SetupIntent;
  const chat = async () => {
    const { appSessionId } = await h.service.create({ projectId: null, location: null });
    await h.service.patch(appSessionId, { projectId: null });
    return appSessionId;
  };

  it('makes no folder before Send: chosen, moved to a project and back, discarded', async () => {
    const project = h.index.projects.add(h.work);
    const id = await chat();
    await h.service.patch(id, { projectId: project.id });
    await h.service.patch(id, { projectId: null, additionalDirectories: [h.home] }); // the home is not its folder, so it may be added
    await h.service.discard(id);
    expect(existsSync(parent)).toBe(false);
  });

  it('starts in a new empty folder, trusted with no question by its own launch, and stays in no project', async () => {
    const id = await chat();
    expect(await h.service.startSession(id, { message: MESSAGE, options: {} })).toEqual({ status: 'starting', appSessionId: id });
    expect(await h.settled(id)).toMatchObject({ phase: 'ready', outcome: { firstTurn: 'sent' } });
    const [folder, ...more] = folders();
    expect(more).toEqual([]);
    expect(h.host.launches).toHaveLength(1); // no bootstrap launch
    expect(h.host.launches[0]).toMatchObject({ appSessionId: id, cwd: folder, trust: { accepted: true, directory: folder } });
    expect(h.index.sessions.get(id)).toMatchObject({ directory: folder, projectId: null });
    expect(h.index.projects.list({ includeHidden: true })).toEqual([]);
  });

  it('gives two chats started at once a folder each', async () => {
    const ids = [await chat(), await chat()];
    await Promise.all(ids.map((id) => h.service.startSession(id, { message: MESSAGE, options: {} })));
    await Promise.all(ids.map((id) => h.settled(id)));
    expect(new Set(ids.map((id) => h.index.sessions.get(id)!.directory)).size).toBe(2);
    expect(folders()).toHaveLength(2);
  });

  it('refuses with the reason and hands the message back where no folder can be made; the next Send tries again', async () => {
    writeFileSync(parent, '');
    const id = await chat();
    expect(await h.service.startSession(id, { message: MESSAGE, options: {} })).toMatchObject({ status: 'invalid', field: 'location', message: expect.stringContaining('is a file, not a folder') });
    expect(await intentOf(id)).toMatchObject({ message: null, projectId: null, location: { path: h.home } });
    expect(h.host.launches).toEqual([]);
    rmSync(parent);
    await h.service.startSession(id, { message: MESSAGE, options: {} });
    expect(await h.settled(id)).toMatchObject({ phase: 'ready' });
  });

  it('makes nothing for a start its guards stop, and a failed one’s retry goes back to the same folder, asked as any folder', async () => {
    const id = await chat();
    h.host.relay = DOWN_RELAY;
    expect(await h.service.startSession(id, { message: MESSAGE, options: {} })).toMatchObject({ status: 'relay_unreachable' });
    expect(folders()).toEqual([]);
    h.host.script = () => ({ answer: { refused: 'binary_missing', message: 'no engine binary' } });
    await h.service.startSession(id, { message: null, options: { gateway: 'direct' } });
    expect(await h.settled(id)).toMatchObject({ phase: 'failed' });
    const [folder] = folders();
    expect(await intentOf(id)).toMatchObject({ projectId: null, location: { kind: 'directory', path: folder }, trust: 'unanswered', trustKey: null });
    h.host.script = () => ({});
    // the start that made the folder is over: this one asks, unless the engine had recorded the folder's trust
    expect(await h.service.startSession(id, { message: null, options: {} })).toMatchObject({ status: 'needs_trust', trust: { trustKey: folder } });
    h.trustDirectory(folder!);
    await h.service.startSession(id, { message: null, options: {} });
    expect(await h.settled(id, 2)).toMatchObject({ phase: 'ready' });
    expect(folders()).toEqual([folder]);
  });

  it('asks the normal question where the folder’s trust would be a parent’s (the parent kept in git), trusting nothing', async () => {
    mkdirSync(parent);
    await runGit(parent, ['init', '-q']);
    const id = await chat();
    expect(await h.service.startSession(id, { message: MESSAGE, options: {} })).toMatchObject({ status: 'needs_trust', trust: { trustKey: parent, keyKind: 'repo' } });
    expect(h.host.launches).toEqual([]);
  });

  it('launches untrusted a folder something was put in after it was made', async () => {
    h.dispose();
    let parentNow = '';
    h = await new SessionHarness({
      // the launch gate runs between the start's own check and the launch's
      launchGate: async () => {
        for (const name of existsSync(parentNow) ? readdirSync(parentNow) : []) writeFileSync(join(parentNow, name, '.mcp.json'), '{}');
        return null;
      },
    }).start();
    parentNow = join(h.home, 'MAWS');
    const id = await chat();
    await h.service.startSession(id, { message: MESSAGE, options: {} });
    expect(await h.settled(id)).toMatchObject({ phase: 'ready' });
    expect(h.host.launches.map((l) => l.trust)).toEqual([null]);
  });

  it('runs on when the engine could not record the trust; the next resume asks', async () => {
    h.host.script = () => ({ recorded: false });
    const id = await chat();
    await h.service.startSession(id, { message: MESSAGE, options: {} });
    expect(await h.settled(id)).toMatchObject({ phase: 'ready', outcome: { firstTurn: 'sent' } });
    h.host.exitNow(id);
    expect(await h.service.startSession(id, { message: null, options: {} })).toMatchObject({ status: 'needs_trust', trust: { trustKey: folders()[0] } });
  });

  it('cannot be asked for: a chat placed in an existing folder of that shape is asked as any folder', async () => {
    const placed = join(parent, '2026-12-22-aaaa');
    mkdirSync(placed, { recursive: true });
    const { appSessionId: id } = await h.service.create({ projectId: null, location: { kind: 'directory', path: placed } });
    expect(await h.service.startSession(id, { message: MESSAGE, options: {} })).toMatchObject({ status: 'needs_trust', trust: { trustKey: placed } });
    expect(folders()).toEqual([placed]);
  });

  it('keeps its folder and what is in it through archive and delete', async () => {
    const id = await chat();
    await h.service.startSession(id, { message: MESSAGE, options: {} });
    const engine = await h.settled(id);
    const [folder] = folders();
    writeFileSync(join(folder!, 'made.txt'), 'x');
    h.writeTranscript(folder!, (engine.outcome as { engineSessionId: string }).engineSessionId);
    await h.service.archive(id);
    expect(readdirSync(folder!)).toEqual(['made.txt']);
    await h.service.remove(id, true);
    expect(h.trashed.length).toBeGreaterThan(0);
    expect(readdirSync(folder!)).toEqual(['made.txt']);
  });

  it('leaves a session of the home where it is: its resume and a fork of it run in the home', async () => {
    h.trustDirectory(h.home);
    const sessionId = sessionIdFor(0xc4);
    const { record } = h.index.sessions.upsertFromSummary(summary({ sessionId, directory: h.home }));
    h.writeTranscript(h.home, sessionId);
    const fork = await h.service.fork(record.appId, { kind: 'inPlace' }, { message: null, rewindTo: null });
    expect(await h.settled(fork.appSessionId)).toMatchObject({ phase: 'ready' });
    await h.service.startSession(record.appId, { message: null, options: {} });
    expect(await h.settled(record.appId)).toMatchObject({ phase: 'ready' });
    expect(h.host.launches.map((l) => l.cwd)).toEqual([h.home, h.home]);
    expect(folders()).toEqual([]);
  });
});
