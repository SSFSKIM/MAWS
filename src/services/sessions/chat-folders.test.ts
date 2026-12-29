import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineRef } from '@shared/machine/ref';
import type { SetupIntent } from '@shared/sessions/intent';
import { PEER_CAPABILITIES } from '@shared/host/socket-protocol';
import { RELAY_URL } from '../../engine-host/relay-url';
import { inChatFolder } from '@shared/machine/chat-folder';
import { runGit } from '../../../test/support/git-fixture';
import { sessionIdFor, summary } from '../../../test/support/index-fixture';
import { DOWN_RELAY } from '../../../test/support/session-host';
import { SessionHarness } from '../../../test/support/session-harness';
import { chatFolderName, chatFoldersParent, makeChatFolder, mayTrustUnasked, type MadeFolder } from './chat-folders';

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
    expect(await makeChatFolder(parent, () => names.shift()!)).toMatchObject({ path: join(parent, '2026-12-22-bbbb') });
    expect(readdirSync(join(parent, '2026-12-22-aaaa'))).toEqual(['kept.txt']);
    const made = await Promise.all(Array.from({ length: 20 }, async () => (await makeChatFolder(parent)).path));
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
    let made: MadeFolder;
    let path: string;
    beforeEach(async () => {
      made = await makeChatFolder(parent);
      path = made.path;
    });
    const may = (cwd = path, trust: Parameters<typeof mayTrustUnasked>[2] = own(cwd)) => mayTrustUnasked(made, cwd, trust);

    it('while the real, empty folder this start made, under its own key', async () => {
      expect(await may()).toBe(true);
    });
    it('not once anything is in it', async () => {
      writeFileSync(join(path, '.mcp.json'), '{}');
      expect(await may()).toBe(false);
    });
    it('not another empty folder of its name in its place, nor a link, a file or nothing there', async () => {
      renameSync(path, join(root, 'moved'));
      expect(await may()).toBe(false);
      mkdirSync(path);
      expect(await may()).toBe(false);
      rmSync(path, { recursive: true });
      symlinkSync(join(root, 'moved'), path);
      expect(await may()).toBe(false);
      rmSync(path);
      writeFileSync(path, '');
      expect(await may()).toBe(false);
    });
    it('not under another parent in the parent’s place, a link or a folder it was moved into', async () => {
      const name = path.split('/').at(-1)!;
      mkdirSync(join(root, 'real'));
      renameSync(path, join(root, 'real', name));
      rmSync(parent, { recursive: true });
      symlinkSync(join(root, 'real'), parent);
      expect(await may()).toBe(false);
      rmSync(parent);
      renameSync(join(root, 'real'), parent);
      expect(await may()).toBe(false); // the very folder, below a parent it was not made in
    });
    it('not the parent, a folder above it, one deeper, one elsewhere, or another chat’s', async () => {
      mkdirSync(join(path, 'deeper'));
      const other = (await makeChatFolder(parent)).path;
      for (const at of [parent, root, join(path, 'deeper'), other]) expect([at, await may(at)]).toEqual([at, false]);
    });
    it('not under another key: a repository’s root (the parent kept in git), or the home’s', async () => {
      expect(await may(path, { ...own(parent), keyKind: 'repo' })).toBe(false);
      expect(await may(path, { ...own(path), keyKind: 'repo' })).toBe(false);
      expect(await may(path, { ...own(path), isHome: true })).toBe(false);
    });
    it('not where the folder could not be told when it was made', async () => {
      made = { ...made, folder: null };
      expect(await may()).toBe(false);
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
    await h.service.patch(id, { projectId: null, additionalDirectories: [h.home] });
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

  // RW9 F1: the placeholder of a chat in no project stays on the intent when another machine is chosen for it
  it('makes none for a chat that starts on another machine', async () => {
    const id = await chat();
    await h.service.patch(id, { elsewhere: { machine: 'studio-machine-ref-1' as MachineRef, name: 'Studio', checkout: null, key: null } });
    expect(await h.service.startSession(id, { message: MESSAGE, options: {} })).toMatchObject({ status: 'invalid', field: 'elsewhere' });
    expect(folders()).toEqual([]);
    expect(h.host.launches).toEqual([]);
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
    expect(await intentOf(id)).toMatchObject({ message: null, projectId: null, location: { path: join(parent, '.new-chat') } });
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

  // the review of 2026-12-22: only the No project choice makes a folder, and only for a first message
  it('makes none for a start that names the home itself, which is asked and runs as any folder, nor for one with no message', async () => {
    const { appSessionId: named } = await h.service.create({ projectId: null, location: { kind: 'directory', path: h.home } });
    expect(await h.service.startSession(named, { message: MESSAGE, options: {} })).toMatchObject({ status: 'needs_trust', trust: { trustKey: h.home, isHome: true } });
    await h.service.startSession(named, { message: null, options: { trust: 'accepted' } });
    expect(await h.settled(named)).toMatchObject({ phase: 'ready' });
    expect(h.host.launches.map((l) => l.cwd)).toEqual([h.home]);
    expect(await h.service.startSession(await chat(), { message: null, options: { requireEmptyMessage: true } })).toMatchObject({ status: 'invalid', field: 'location', message: 'This chat starts with its first message' });
    expect(folders()).toEqual([]);
  });

  // the review of 2026-12-22: a base URL the home's local settings name is no word on a launch in the chat's own folder
  it('is judged on its own folder’s settings, not the home’s', async () => {
    h.host.capabilities = PEER_CAPABILITIES.engineHost;
    mkdirSync(join(h.home, '.claude'), { recursive: true });
    writeFileSync(join(h.home, '.claude', 'settings.local.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://inference.example.invalid' } }));
    writeFileSync(join(h.trust.configHome, 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: RELAY_URL } }));
    const id = await chat();
    await h.service.patch(id, { model: 'claude/astra' }); // a gateway model, which the home's base URL would refuse
    expect(await h.service.startSession(id, { message: MESSAGE, options: { route: 'machine' } })).toEqual({ status: 'starting', appSessionId: id });
    expect(await h.settled(id)).toMatchObject({ phase: 'ready' });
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
