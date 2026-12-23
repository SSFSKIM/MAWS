import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const opened = vi.hoisted(() => [] as string[]);
vi.mock('electron', () => ({
  shell: {
    openExternal: async (url: string) => {
      opened.push(url);
    },
  },
}));

import type { MachineRef } from '@shared/machine/ref';
import { bindLocalMachine } from './machine/local';
import { FORWARDED_ELSEWHERE, forwardedElsewhere, openExternalUrl, openForMachine, SCHEMES_ONLY } from './open-external';

describe('openExternalUrl', () => {
  beforeEach(() => {
    opened.length = 0;
    vi.restoreAllMocks();
    vi.stubEnv('MAWS_E2E', undefined);
    vi.stubEnv('MAWS_E2E_OPEN_LOG', undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('refuses every other scheme and malformed input', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'vscode://x', 'not a url']) expect(openExternalUrl(url), url).toBe(false);
    expect(opened).toEqual([]);
  });

  // P5 O7 M3: a loopback link of a session on another machine opens through a forward, never here
  it('tells a loopback link of another machine’s session from one of this Mac’s, and from any other link', () => {
    const local = 'LocalMachineRef0000000' as MachineRef;
    const other = 'OtherMachineRef0000000' as MachineRef;
    bindLocalMachine(local);
    expect(forwardedElsewhere('http://localhost:5173/', other)).toBe(true);
    expect(forwardedElsewhere('http://0.0.0.0:8000/x', other)).toBe(true);
    expect(forwardedElsewhere('http://localhost:5173/', local)).toBe(false);
    expect(forwardedElsewhere('https://example.com:8443/', other)).toBe(false);
    // a default port, written or implied, and a loopback host no forward reaches are refused all the same
    for (const url of ['http://localhost/', 'http://localhost:80/', 'https://127.0.0.1:443/', 'http://[::1]:8080/', 'http://127.0.0.2:3000/', 'ws://localhost:3000/', 'http://[::ffff:0.0.0.0]:3000/', 'http://[::ffff:0:0]:3000/', 'http://[::ffff:127.0.0.1]:3000/', 'http://[::ffff:7f00:1]:3000/']) expect(forwardedElsewhere(url, other), url).toBe(true);
    expect(forwardedElsewhere('http://[::1]:8080/', local)).toBe(false);
  });

  // P5 O7 M5c: a URL a machine's services asked this device to open (a connector's consent page), through the client port
  it('opens a machine’s consent page here, and answers why for its loopback URL and another scheme', () => {
    const local = 'LocalMachineRef0000000' as MachineRef;
    const other = 'OtherMachineRef0000000' as MachineRef;
    bindLocalMachine(local);
    expect(openForMachine('https://auth.example/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A5%2Fcallback', other)).toEqual({ opened: true });
    expect(openForMachine('http://127.0.0.1:8080/authorize', other)).toEqual({ opened: false, reason: FORWARDED_ELSEWHERE });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(openForMachine('file:///etc/passwd', other)).toEqual({ opened: false, reason: SCHEMES_ONLY });
    expect(opened).toEqual(['https://auth.example/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A5%2Fcallback']);
  });
});
