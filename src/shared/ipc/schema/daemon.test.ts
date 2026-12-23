// daemon.status's local-only fields (P5 O2 M5), whose redaction the endpoint applies for a remote caller without knowing
// O2's fields.
import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import { DaemonStatusSchema, isLocalOnly, remoteDaemonStatus, type DaemonStatus } from './daemon';

const status: DaemonStatus = {
  pid: 41022,
  startedAt: '2026-10-27T10:11:12.000Z',
  kind: 'private',
  build: { version: '0.0.0', commit: 'a1b2c3d4', builtAt: '2026-10-27T10:00:00.000Z', buildId: '0123456789abcdef', engineHostBuildId: 'fedcba9876543210' },
  machine: '9fQ2xK0bLw3mT1sVb7Yh_A' as DaemonStatus['machine'],
  profile: '/Users/someone/Library/Application Support/MAWS',
  platform: 'darwin',
  role: 'laptop',
  hosts: {
    'engine-host': { state: 'ready', pid: 41030, build: '5e6f7a8b9c0d1e2f', liveSessions: 0 },
    'pty-host': { state: 'parked', pid: null, build: null, liveSessions: null },
  },
  clients: { engineHost: false, ptyHost: false, machine: 1 },
  idleExitAt: null,
  logPath: '/Users/someone/Library/Application Support/MAWS/mawsd/mawsd.log',
  endpoint: { present: false, detail: null },
};

// Every object schema under DaemonStatusSchema, with its path, so the check below reaches nested fields too.
function fieldsOf(schema: z.ZodType, path: string[] = []): { path: string; name: string; schema: z.ZodType }[] {
  if (!(schema instanceof z.ZodObject)) return [];
  return Object.entries(schema.shape as Record<string, z.ZodType>).flatMap(([name, field]) => {
    const unwrapped = field instanceof z.ZodOptional || field instanceof z.ZodNullable ? (field.unwrap() as z.ZodType) : field;
    return [{ path: [...path, name].join('.'), name, schema: field }, ...fieldsOf(unwrapped, [...path, name])];
  });
}

describe('daemon.status for a remote caller', () => {
  it('drops a local-only field inside an optional object: a listening page’s address', () => {
    const listening: DaemonStatus = { ...status, sheetPage: { state: 'listening', detail: 'served on 127.0.0.1 and ::1, port 47590', url: 'http://sheet.localhost:47590', browsers: 2, connections: 1, registered: true } };
    const remote = remoteDaemonStatus(listening);
    expect(remote.sheetPage).toEqual({ state: 'listening', detail: 'served on 127.0.0.1 and ::1, port 47590', browsers: 2, connections: 1, registered: true });
    expect(DaemonStatusSchema.safeParse(remote).success).toBe(true);
  });

  it('marks every field that holds a path, and every marked field is optional', () => {
    const fields = fieldsOf(DaemonStatusSchema);
    const holdsPath = (name: string) => /Path$/.test(name) || name === 'profile' || name === 'dir';
    for (const field of fields.filter(({ name }) => holdsPath(name))) expect(isLocalOnly(field.schema), `${field.path} holds a path and is not marked local-only`).toBe(true);
    for (const field of fields.filter(({ schema }) => isLocalOnly(schema))) expect(field.schema instanceof z.ZodOptional, `${field.path} is marked local-only and is not optional`).toBe(true);
  });
});
