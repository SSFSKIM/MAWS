// UX wave U11's skill actions (docs/doperpowers/ledgers/2026-11-18-ux-wave-U11-skill-actions.md): when the first
// message "New skill…" fills in calls skill-creator, and where its chat works. Every name here is invented, skill-creator's excepted (the official plugin the first message calls).
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PreloadBridge } from '@shared/ipc/schema';
import type { CustomizationSkill } from '@shared/ipc/schema/customization';
import { TEST_MACHINE } from '../../../../test/support/machine';
import { creatorInvocation, startNewSkill } from './skill-actions';
import * as creatorActions from '../keymap/actions-runtime';

const creator: CustomizationSkill = { name: 'skill-creator', description: 'Makes skills', source: 'plugin', path: '/config/plugins/cache/official/skill-creator/1/skills/skill-creator/SKILL.md', plugin: 'skill-creator@official', pluginName: 'skill-creator' };
const notes: CustomizationSkill = { name: 'harbour-notes', description: 'Notes', source: 'user', path: '/config/skills/harbour-notes/SKILL.md', plugin: null };

describe('New skill…’s first message', () => {
  it('calls skill-creator only when its plugin’s skill is listed by its manifest name, its plugin is enabled here, and it is not off for the chats MAWS starts', () => {
    const here = new Set(['skill-creator@official']);
    expect(creatorInvocation([notes, creator], new Set(), here)).toBe('skill-creator:skill-creator');
    expect(creatorInvocation([notes, creator], new Set(), new Set())).toBeNull(); // installed, but disabled for this place
    expect(creatorInvocation([notes, creator], new Set(), null)).toBeNull(); // the plugin list not read yet
    expect(creatorInvocation([notes, creator], new Set(['skill-creator@official']), here)).toBeNull(); // off in Settings › Sessions
    expect(creatorInvocation([notes, creator], null, here)).toBeNull(); // which plugins are off is not read yet
    expect(creatorInvocation([notes, { ...creator, pluginName: null }], new Set(), here)).toBeNull(); // the manifest's name unread
    expect(creatorInvocation([notes, { ...creator, source: 'user', plugin: null, pluginName: undefined }], new Set(), here)).toBeNull(); // a person's own skill of that name is no plugin's
    expect(creatorInvocation([notes], new Set(), here)).toBeNull();
  });
});

describe('New skill… in a place no project has', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as { maws?: PreloadBridge }).maws;
  });

  it('makes no project of a chat’s own folder: the new chat works in it', async () => {
    const invoke = vi.fn(async () => ({ ok: false, error: { code: 'internal', message: 'not asked for' } }));
    window.maws = { localMachine: TEST_MACHINE, invoke: invoke as unknown as PreloadBridge['invoke'], on: (() => () => undefined) as PreloadBridge['on'], pathForFile: () => '' };
    const create = vi.spyOn(creatorActions, 'createSession').mockResolvedValue(null);
    const own = '/Users/someone/MAWS/2026-12-22-a2b7';
    await startNewSkill({ projectId: null, cwd: own }, 'text');
    expect(invoke).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith(null, expect.objectContaining({ location: { kind: 'directory', path: own } }));
  });
});
