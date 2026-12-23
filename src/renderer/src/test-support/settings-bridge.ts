// A bridge for the Settings tab's tests (C11 M5): `settings.set` goes through the real merge and the command validator, lands in
// the settings store as main's `settings.changed` would, and is logged; the reads the sections make are answered from
// small literals a test may replace.
import { vi } from 'vitest';
import { validateCommandInput } from '@shared/ipc/validate';
import type { BinaryInfo } from '@shared/ipc/schema/engine';
import type { CommandName, PreloadBridge, Settings, SettingsPatch } from '@shared/ipc/schema';
import { applySettingsPatch, SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { useSettings } from '../stores/settings';
import { ARTIFACT_KINDS } from '@shared/artifacts/entity'; // P3-D
import { TEST_MACHINE } from '../../../../test/support/machine';
import { daemonStatus } from './host-status'; // P5 O15 M2

export const BINARY: BinaryInfo = { path: '/Users/owner/.local/share/claude/versions/2.1.287', testedVersion: '2.1.283', version: '2.1.287', ok: true, error: null }; // W13: the installed one

export const VOICE_HELPER = '/Applications/MAWS.app/Contents/Resources/voice-helper/maws-voice-helper'; // E9

export interface SettingsBridge {
  bridge: PreloadBridge; // P5 O6 M2: installed as `window.maws`, main's side, on `TEST_MACHINE`
  sets: SettingsPatch[];
  calls: { name: string; input: unknown }[];
  answers: Record<string, (input: unknown) => unknown>; // command → the value it answers (throw to answer an error)
}

export function settingsBridge(initial: Settings = SETTINGS_DEFAULTS_V21): SettingsBridge {
  let settings = structuredClone(initial);
  const publish = () => useSettings.setState({ state: { settings, resolvedTheme: settings.theme === 'dark' ? 'dark' : 'light' } });
  publish();
  const sets: SettingsPatch[] = [];
  const calls: { name: string; input: unknown }[] = [];
  const answers: SettingsBridge['answers'] = {
    'engine.binaryInfo': () => BINARY,
    // C12 start: main is the only sender of engine.configure; the tab awaits main's push and re-reads the binary
    'settings.engineApplied': () => undefined,
    // C12 end
    'plugins.list': () => ({ plugins: [] }), // P4-A2: the launch profile (Settings › Sessions) lists the user's plugins
    'fs.state': () => ({ configHome: '/Users/owner/.claude', watching: true, projects: 0, sessions: 0, bound: 0, followed: [], holders: [], lastScanAt: null, lastScan: null }),
    'engine.models': () => ({
      models: [
        { value: 'default', displayName: 'Default (recommended)' },
        { value: 'sonnet', displayName: 'Sonnet 5' },
        { value: 'haiku', displayName: 'Haiku' },
        { value: 'claude/astra', displayName: 'astra' },
      ],
      source: 'cached',
      at: null,
    }),
    'engine.relayHealth': () => ({ url: 'http://127.0.0.1:8641', ok: true, status: 200, latencyMs: 2, checkedAt: new Date().toISOString(), error: null }),
    'layout.pickFiles': () => ({ files: [] }),
    'layout.captureChords': () => undefined,
    // E9 start: Settings › Voice's probe (never prompts) and the denial rows' System Settings button
    'voice.status': (input) => ({
      helper: { state: 'ready', path: VOICE_HELPER },
      backend: 'helper',
      permission: { microphone: 'authorized', speech: 'authorized' },
      systemLocale: 'ko-KR',
      locale: (input as { locale: string | null }).locale ?? 'ko-KR',
      supportsOnDevice: true,
      locales: ['ko-KR', 'en-US', 'fr-FR'],
    }),
    'voice.openPrivacySettings': () => undefined,
    // E9 end
    // E10 start: the Background supervisor (Settings › Supervisor) connects the hosts store (P5 O15 M2: main on `mawsd`, the
    // supervisor not yet reported); a test replaces these to show a running one
    'engine.hostState': () => ({ state: 'ready', pid: 1111, restarts: 0, revision: 1 }),
    'pty.hostState': () => ({ state: 'ready', pid: 2222, restarts: 0, revision: 1 }),
    'host.status': () => ({ transport: 'daemon', state: 'ready', supervisor: null, appBuildId: 'b', appWire: 'w', mainBuild: { version: '0.0.0', commit: 'ac8724a6', builtAt: '2026-10-08T09:05:53.000Z' }, matches: null, reason: null, waitingLiveSessions: null, lastExit: null, daemon: daemonStatus(), daemonUnavailable: null }),
    'host.restart': () => undefined,
    // E10 end
    // E4a start: Settings › Browser's profile select (E4b writes the profiles; none by default)
    'browser.profiles.list': () => ({ profiles: [] }),
    // E4a end
    // P3-D start: Settings › Artifacts reads the library's design systems and Spaces (none by default)
    'library.list': () => ({ rows: [], counts: Object.fromEntries(ARTIFACT_KINDS.map((kind) => [kind, 0])) }),
    'library.spaces': () => ({ spaces: [] }),
    // P3-D end
    'triage.terminalMod': () => ({ state: 'off', folder: '/Users/owner/.claude/skills/maws-triage' }), // the attention sidebar: /complete and /snooze in terminals
    'org.status': () => ({ state: 'none' }), // P5 O8 M1: Settings › Org reads this Mac's place in the org (none by default)
    // UX wave U7b (O-47): Settings › Usage, the usage panel, reads ClaudeUsage's status and asks for its control route
    'settings.claudeUsage.status': () => ({ installed: true, running: true, bundleId: 'com.haegi.ClaudeUsage', dataDirPresent: true, checkedAt: new Date().toISOString() }),
    'settings.usageControls': () => ({ available: false, reason: 'no_route', state: null }),
  };
  const bridge = {
    invoke: vi.fn(async (name: string, input: unknown) => {
      calls.push({ name, input });
      const checked = validateCommandInput(name as CommandName, input);
      if (!checked.ok) return checked;
      if (name === 'settings.set') {
        sets.push(input as SettingsPatch);
        settings = applySettingsPatch(settings, input as SettingsPatch);
        publish();
        return { ok: true, value: { settings, resolvedTheme: 'light' } };
      }
      const answer = answers[name];
      if (!answer) return { ok: false, error: { code: 'internal', message: `no answer for ${name}` } };
      try {
        return { ok: true, value: answer(input) };
      } catch (error) {
        return { ok: false, error: { code: 'internal', message: (error as Error).message } };
      }
    }),
    on: () => () => {},
    pathForFile: () => '',
    localMachine: TEST_MACHINE,
  } as unknown as PreloadBridge;
  return { bridge, sets, calls, answers };
}
