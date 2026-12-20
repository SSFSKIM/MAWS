import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { folderProbe, folderReads } from './machine-folder';
import { describe, expect, it } from 'vitest';
import { endpointReady, machineRoster, projectBytes, projectNames, replacementListed } from './machine';

describe('machine journeys: independent witnesses', () => {
  const target = { ref: 'reference', name: 'target' };
  const endpoint = {
    enrollment: 'org-listed', name: target.name, stateVersion: 8, hub: { connected: true },
    listener: { bound: true }, channels: { direct: 1, relayed: 0 },
  };
  const status = { machine: target.ref, pid: 31, endpoint: { present: true, detail: endpoint } };
  it('does not mistake a warm channel, a different machine, or the old service for the requested endpoint', () => {
    const ready = (patch = {}) => endpointReady({ ...status, ...patch }, target, 'direct', 30, 8);
    expect(ready()).toBe(true);
    expect(ready({ machine: 'other' })).toBe(false);
    expect(ready({ pid: 30 })).toBe(false);
    expect(endpointReady(status, target, 'relay')).toBe(false);
    expect(endpointReady(status, target, 'direct', undefined, 9)).toBe(false);
    expect(ready({ endpoint: { present: true, detail: { ...endpoint, refusing: 're-enroll' } } })).toBe(false);
    expect(ready({ endpoint: { present: true, detail: { ...endpoint, hub: { connected: false } } } })).toBe(false);
  });

  it('requires the owner on the requested link and the exact enrolled silent peer, not absence or an arbitrary down row', () => {
    const local = { ref: 'here', name: 'A', state: 'up', local: true };
    const other = { ...target, local: false, state: 'up', carrier: 'relay', owner: true, rights: ['machine-admin'] };
    const silent = { ref: 'silent', name: 'quiet', state: 'connecting', local: false };
    const matches = (...extra: typeof silent[]) => machineRoster([local, other, ...extra], target, 'relay', 'silent');
    expect(matches(silent)).toBe(true);
    expect(matches()).toBe(false);
    expect(matches({ ...silent, ref: 'elsewhere' })).toBe(false);
    expect(matches({ ...silent, state: 'up' })).toBe(false);
    expect(matches(silent, { ...other, ref: 'same-name' })).toBe(false);
    expect(machineRoster([local, { ...other, owner: false }], target, 'relay')).toBe(false);
    expect(machineRoster([local, other], target, 'direct')).toBe(false);
    expect(machineRoster([local], local, 'local')).toBe(true);
    expect(machineRoster([local], target, 'local')).toBe(false);
  });

  it('a same-name replacement must keep the binding AND the signed revocation and change the listed key', () => {
    const old = { ...target, pub: 'old' };
    const current = { ...target, pub: 'new', owners: ['member'] };
    const head = {
      machineNames: [target], machines: [current],
      revoked: [{ keyId: 'retired-id', holder: { machine: target.ref } }],
    };
    const valid = (patch = {}) => replacementListed({ ...head, ...patch }, old, 'retired-id', 'member');
    expect(valid()).toBe(true);
    expect(valid({ machines: [{ ...current, pub: old.pub }] })).toBe(false);
    expect(valid({ machines: [{ ...current, ref: 'other' }] })).toBe(false);
    expect(valid({ machines: [{ ...current, owners: ['elsewhere'] }] })).toBe(false);
    expect(valid({ revoked: [] })).toBe(false);
    expect(valid({ machineNames: [] })).toBe(false);
  });

  it('a partial or stale project list cannot claim the launch payload, even with the right byte count', () => {
    const names = projectNames(3);
    expect(Buffer.byteLength(names.join(''))).toBe(1024);
    expect(new Set(names).size).toBe(names.length);
    expect(projectBytes(3, [...names].reverse())).toBe(1024);
    expect(projectBytes(3, [names[1], ...names.slice(1)])).toBe(0);
    expect(projectBytes(3, projectNames(2))).toBe(0);
    expect(projectBytes(3, names.slice(1))).toBe(0);
  });
});

it('counts actual host reads including replay, not UI clicks or unrelated folders', () => {
  const root = mkdtempSync(join(tmpdir(), 'machine-test-'));
  try {
    const home = join(root, 'home');
    mkdirSync(join(home, 'Work-4', 'Inside-4'), { recursive: true });
    const preload = folderProbe(root, home, 4, 'barrier');
    const read = (...paths: string[]) => execFileSync(process.execPath, [
      '--require', preload, '-e',
      'const fs = require("node:fs/promises"); (async()=>{for (const path of process.argv.slice(1)) await fs.readdir(path,{withFileTypes:true})})();',
      ...paths,
    ]);
    read(home, home, root);
    expect(folderReads(root, 'barrier')).toEqual({ reads: 2, repeated: 1, entered: false });
    read(join(home, 'Work-4'));
    expect(folderReads(root, 'barrier')).toEqual({ reads: 3, repeated: 1, entered: true });
    expect(() => folderReads(root, 'unrelated')).toThrow();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
