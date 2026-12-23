import type { WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import type { CommandName } from '@shared/ipc/schema';
import { contextOf, fakePage } from '../../../../test/support/fake-page';

vi.mock('electron', () => ({ ipcMain: { handle: () => {} }, BrowserWindow: { fromWebContents: () => null } }));

const { CommandFailure } = await import('../../ipc/router');
const { registerBrowserImportHandlers } = await import('./register');
const { ImportRefused } = await import('./service');

const INSPECTION_ID = '22222222-2222-4222-8222-222222222222';
const CHROME_DIR = '/Users/someone/Library/Application Support/Google/Chrome';

function setup() {
  const handlers = new Map<CommandName, (input: unknown, context: unknown) => Promise<unknown>>();
  const sender = fakePage() as unknown as WebContents;
  const service = { inspect: vi.fn(async () => ({ inspectionId: INSPECTION_ID })), start: vi.fn() };
  registerBrowserImportHandlers({
    service: service as never,
    profiles: {} as never,
    extensions: { setExtension: vi.fn() },
    remove: vi.fn(),
    chooseDirectory: vi.fn(),
    emit: vi.fn(),
    env: {},
    home: '/Users/someone',
    register: (name, handler) => void handlers.set(name, handler as never),
  });
  const failure = async (name: CommandName, input?: unknown) => {
    const error = await handlers.get(name)!(input, contextOf(sender)).then(() => null, (thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(CommandFailure);
    return (error as InstanceType<typeof CommandFailure>).error;
  };
  return { failure, service };
}

describe('browser.import.* handlers (E4b Interfaces "IPC"; Design §2, §15)', () => {
  it('refuses a folder that is not absolute and normal, or a bad profile directory, before anything reads the disk', async () => {
    const { failure, service } = setup();
    for (const userDataDir of ['relative/Chrome', `${CHROME_DIR}/../Chrome`, `${CHROME_DIR}//x`]) {
      expect(await failure('browser.import.inspect', { userDataDir, profileDir: 'Default' })).toMatchObject({ code: 'invalid_input' });
      expect(await failure('browser.import.profiles', { userDataDir })).toMatchObject({ code: 'invalid_input' });
    }
    for (const profileDir of ['../Default', 'a/b', '']) {
      expect(await failure('browser.import.inspect', { userDataDir: CHROME_DIR, profileDir })).toMatchObject({ code: 'invalid_input' });
      expect(await failure('browser.import.remove', { profileDir })).toMatchObject({ code: 'invalid_input' });
    }
    expect(service.inspect).not.toHaveBeenCalled();
  });

  it('answers a refusal as invalid_input with its sentence', async () => {
    const { failure, service } = setup();
    service.start.mockImplementationOnce(() => {
      throw new ImportRefused('running');
    });
    expect(await failure('browser.import.start', { inspectionId: INSPECTION_ID, categories: { history: true, cookies: false, extensions: false }, extensionIds: [], allowUnverifiedExtensions: false })).toEqual({
      code: 'invalid_input',
      message: 'an import is running',
    });
  });

  it('answers any other failure as internal with its message redacted, never quoting a value', async () => {
    const { failure, service } = setup();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      service.inspect.mockRejectedValueOnce(new Error('could not read https://bank.example.test/account?token=e4b-sentinel-x value=e4b-sentinel-y'));
      const error = await failure('browser.import.inspect', { userDataDir: CHROME_DIR, profileDir: 'Default' });
      expect(error.code).toBe('internal');
      expect(error.message).toBe('could not read bank.example.test value=<redacted>');
      expect(warn.mock.calls.flat().join(' ')).not.toContain('e4b-sentinel');
    } finally {
      warn.mockRestore();
    }
  });
});
