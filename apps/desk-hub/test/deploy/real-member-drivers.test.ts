// The real-member runs' drivers (deploy/keep-a1.ts, deploy/sweep-leftovers.ts): never production, members' emails masked
// in what they print, and sweep-leftovers taking only the reach run's own machines, its credential revoked however the
// unlisting ends.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRODUCTION_HOST } from '../../deploy/config.ts';
import { keepA1Mode, maskEmails } from '../../deploy/keep-a1.ts';
import { LEFTOVER, sweepMode, sweepName } from '../../deploy/sweep-leftovers.ts';

const deploy = join(import.meta.dirname, '../../deploy');
const staging = JSON.parse(readFileSync(join(deploy, 'staging.json'), 'utf8')) as { worker: string; host: string };
const production = { worker: 'desk-hub', host: PRODUCTION_HOST };
const B = '2efcca5d0c0e4d6f9a1b3c5d7e9f0a1b';
const good = { 'device-keys': '/k/keys.json', vm: 'dc-o8-m6b-1a2b', 'direct-url': 'ws://100.64.0.7', member: B, control: '/c/keep-a1.control' };
const there = (path: string) => path === good.control;

describe('keep-a1’s command line', () => {
  it('is refused for production’s config, by worker or by host, before any other argument is read', () => {
    expect(keepA1Mode(good, production, there)).toEqual({ refused: expect.stringMatching(/names production .* staging alone/) });
    expect(keepA1Mode(good, { ...staging, worker: 'desk-hub' }, there)).toEqual({ refused: expect.stringMatching(/names production/) });
    expect(keepA1Mode({}, { ...staging, host: PRODUCTION_HOST }, there)).toEqual({ refused: expect.stringMatching(/names production/) });
  });
});

describe('keep-a1’s printed lines', () => {
  it('mask every member email the head lists, however short, and print as given before the head is read', () => {
    const line = '> adraft ask jo@ex.io, or kjo@ex.io (cc owner@example.invalid)';
    expect(maskEmails([], line)).toBe(line);
    expect(maskEmails(['jo@ex.io', 'owner@example.invalid', 'kjo@ex.io', ''], line)).toBe('> adraft ask <a member’s email>, or <a member’s email> (cc <a member’s email>)');
  });
});

describe('sweep-leftovers’s command line', () => {
  it('sweeps only the reach run’s scene and probe machines, each once', () => {
    expect(sweepMode({ 'device-keys': '/k' }, ['o18-a1-5eb586', 'o18-pa-3c09d1', 'o18-a1-5eb586'], staging)).toEqual({ names: ['o18-a1-5eb586', 'o18-pa-3c09d1'] });
    for (const name of ['o18-a1-5eb586', 'o18-a2-000000', 'o18-a3-abcdef', 'o18-b1-123456', 'o18-pb-ffffff', 'hr-p-5eb586', 'hr-q-000000']) expect(LEFTOVER.test(name), name).toBe(true);
  });

  it('is refused for production, without the admin device, with no name, or with any other machine’s name', () => {
    expect(sweepMode({ 'device-keys': '/k' }, ['o18-a1-5eb586'], production)).toEqual({ refused: expect.stringMatching(/names production/) });
    expect(sweepMode({}, ['o18-a1-5eb586'], staging)).toEqual({ refused: expect.stringMatching(/--device-keys/) });
    expect(sweepMode({ 'device-keys': '/k' }, [], staging)).toEqual({ refused: expect.stringMatching(/name the reach run/) });
    for (const name of ['macbook', 'mini', 'o10-acceptance-1', 'o18-a4-5eb586', 'o18-a1-5EB586', 'o18-a1-5eb58', 'o18-a1-5eb5867', 'o18-l1-5eb586', ' o18-a1-5eb586', 'hr-r-5eb586', 'hr-p-5eb58', 'o18-p-5eb586']) {
      expect(sweepMode({ 'device-keys': '/k' }, ['o18-a1-5eb586', name], staging), name).toEqual({ refused: expect.stringContaining(name) });
    }
  });
});

describe('sweep-leftovers’s steps for a name', () => {
  const sweep = async (unlist: () => Promise<string>, revoke: () => Promise<void>) => {
    const lines: string[] = [];
    const revoked: string[] = [];
    const held = await sweepName('o18-a1-5eb586', { unlist, revoke: async (name) => (revoked.push(name), revoke()) }, (line) => lines.push(line));
    return { held, lines, revoked };
  };

  it('revokes the hub credential when the unlisting fails, and says both failed or held', async () => {
    expect(await sweep(() => Promise.reject(new Error('the head did not verify')), async () => {})).toEqual({
      held: false,
      lines: ['o18-a1-5eb586: FAILED taking it out of the org state: the head did not verify', 'o18-a1-5eb586: its hub credential revoked'],
      revoked: ['o18-a1-5eb586'],
    });
    expect(await sweep(async () => 'already out', () => Promise.reject(new Error('revoking o18-a1-5eb586: 500')))).toEqual({
      held: false,
      lines: ['o18-a1-5eb586: already out', 'o18-a1-5eb586: FAILED revoking its hub credential: revoking o18-a1-5eb586: 500'],
      revoked: ['o18-a1-5eb586'],
    });
    expect(await sweep(async () => 'taken out, its key retired (version 9)', async () => {})).toMatchObject({ held: true, lines: ['o18-a1-5eb586: taken out, its key retired (version 9)', 'o18-a1-5eb586: its hub credential revoked'] });
  });
});
