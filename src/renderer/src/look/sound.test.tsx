// When a look is heard, and what its notes are; the sound itself is for ears.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { item } from '../../../../test/support/builders';
import type { FakeClient } from '../../../../test/support/fake-client';
import { useAttention } from '../stores/attention';
import { useSettings } from '../stores/settings';
import { SILENT, useLookChoices } from './choices';
import type { LookPlayer } from './sound';
import { pitchOf } from './sound';
import type { Worn } from './worn';

const player: { [K in keyof LookPlayer]: ReturnType<typeof vi.fn> } = { volume: vi.fn(), cue: vi.fn(), ambience: vi.fn(), close: vi.fn() };
vi.mock('./sound', async (real) => ({ ...(await real<typeof import('./sound')>()), createLookPlayer: () => player }));
vi.mock('../ipc/client', async (real) => {
  const { fakeClient } = await import('../../../../test/support/fake-client');
  const fake = fakeClient();
  return { ...(await real<typeof import('../ipc/client')>()), ipc: fake.client, fake };
});
const { LookSound } = await import('./LookSound');
const { fake } = (await import('../ipc/client')) as unknown as { fake: FakeClient };

const A = 'app-a' as AppSessionId;
const sound = { ambience: { layers: [{ wave: 'pink', drone: true }] }, cues: { send: { layers: [] }, done: { layers: [] }, error: { layers: [] } } };
const worn = { session: A, look: { mod: 'pond', mode: null, sound }, mode: 'light', tokens: {}, all: {}, messages: {}, refused: null, unknown: [] } as Worn;
const happens = (event: Record<string, unknown>, id = A) => fake.event('session.eventBatch', { appSessionId: id, events: [{ agentId: null, at: new Date().toISOString(), ...event }] });
const audible = (on: boolean) =>
  useSettings.setState({ state: { settings: { ...SETTINGS_DEFAULTS_V21, notifications: { ...SETTINGS_DEFAULTS_V21.notifications, sound: on } }, resolvedTheme: 'light' } as never });

beforeEach(() => {
  for (const spy of Object.values(player)) spy.mockClear();
  vi.stubGlobal('AudioContext', class { resume = () => Promise.resolve(); });
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  audible(true);
  useLookChoices.setState({ known: true, off: new Set(), sound: { ...SILENT, on: true } });
});
afterEach(() => {
  cleanup();
  useAttention.setState({ bySession: new Map() } as never);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a look is heard', () => {
  it('not until the person turns it on, and not while MAWS’s own sounds are off', () => {
    useLookChoices.setState({ sound: SILENT });
    render(<LookSound worn={worn} />);
    expect(player.volume).not.toHaveBeenCalled();
    act(() => useLookChoices.setState({ sound: { ...SILENT, on: true } }));
    expect(player.ambience).toHaveBeenLastCalledWith(sound.ambience);
    act(() => audible(false));
    expect(player.close).toHaveBeenCalledTimes(1);
  });

  it('for what just happened in its own session, while the person is in the window', () => {
    render(<LookSound worn={worn} />);
    happens({ kind: 'user.message', isSynthetic: false });
    happens({ kind: 'turn.ended', isError: false, isEchoReceipt: false });
    expect(player.cue.mock.calls).toEqual([[sound.cues.send], [sound.cues.done]]);
    player.cue.mockClear();
    happens({ kind: 'turn.ended', isError: true, isEchoReceipt: false, at: '2020-01-01T00:00:00Z' }); // read back from the record
    happens({ kind: 'turn.ended', isError: true, isEchoReceipt: false, agentId: 'child' });
    happens({ kind: 'turn.ended', isError: true, isEchoReceipt: false }, 'app-b' as AppSessionId);
    vi.mocked(document.hasFocus).mockReturnValue(false);
    happens({ kind: 'turn.ended', isError: true, isEchoReceipt: false });
    expect(player.cue).not.toHaveBeenCalled();
  });

  it('with no ambience while a request waits, and with cues alone where the person asked', () => {
    render(<LookSound worn={worn} />);
    act(() => useAttention.setState({ bySession: new Map([[A, [item(A, 'permission', '2026-12-22T10:00:00.000Z')]]]) } as never));
    expect(player.ambience).toHaveBeenLastCalledWith(null);
    act(() => useAttention.setState({ bySession: new Map() } as never));
    expect(player.ambience).toHaveBeenLastCalledWith(sound.ambience);
    act(() => useLookChoices.getState().setSound({ ambience: false }));
    expect(player.ambience).toHaveBeenLastCalledWith(null);
  });
});

it('a pitch is a note’s name, hertz, or a rest', () => {
  expect(pitchOf('A4')).toBeCloseTo(440);
  expect(pitchOf('C5')).toBeCloseTo(523.25, 1);
  expect(pitchOf('Bb2')).toBeCloseTo(116.54, 1);
  expect(pitchOf(220)).toBe(220);
  expect(pitchOf(0)).toBe(0);
  for (const wrong of ['H4', 'c5', 12, 99_999, null]) expect(pitchOf(wrong)).toBeNull();
});
