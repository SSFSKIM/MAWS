// The helper's launch refusal, apart from paired.test.ts: it replaces child_process for the whole file.
import { PassThrough } from 'node:stream';
import { afterEach, expect, test, vi } from 'vitest';
import { serve } from './paired-target';

const child = vi.hoisted(() => ({execFileSync:vi.fn(),spawn:vi.fn()}));
vi.mock('node:child_process', async original => ({...await original<typeof import('node:child_process')>(),...child}));

afterEach(() => { vi.restoreAllMocks(); vi.resetAllMocks(); process.exitCode = undefined; });

test.each([
  ['wrong', () => '3 14\n'],
  ['missing', () => { throw Object.assign(new Error('ENOENT'),{code:'ENOENT'}); }],
])('a %s producer interpreter stops the helper before it reads the boot frame', async (_,probe) => {
  child.execFileSync.mockImplementation(probe);
  const stdin = new PassThrough();
  stdin.end('{"id":1,"op":"boot","input":{}}\n');
  vi.spyOn(process,'stdin','get').mockReturnValue(stdin as unknown as typeof process.stdin);
  const errors = vi.spyOn(process.stderr,'write').mockReturnValue(true);
  const replies = vi.spyOn(process.stdout,'write').mockReturnValue(true);
  await serve();
  expect(errors.mock.calls.join('')).toMatch(/Python 3\.12/);
  expect(process.exitCode).toBe(1);
  // Only a boot frame reaches the profile and the daemon launch.
  expect(stdin.readableDidRead).toBe(false);
  // Even a rejected Python can cache startup imports outside the scratch profile.
  for (const [,args] of child.execFileSync.mock.calls) expect(args).toContain('-B');
  expect(child.spawn).not.toHaveBeenCalled();
  expect(replies).not.toHaveBeenCalled();
});
