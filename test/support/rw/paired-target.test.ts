// The helper's launch refusal, apart from paired.test.ts: it replaces child_process for the whole file.
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, expect, test, vi } from 'vitest';
import { serve } from './paired-target';

const child = vi.hoisted(() => ({execFileSync:vi.fn(),spawn:vi.fn()}));
vi.mock('node:child_process', async original => ({...await original<typeof import('node:child_process')>(),...child}));

afterEach(() => { vi.restoreAllMocks(); vi.resetAllMocks(); vi.unstubAllGlobals(); process.exitCode = undefined; });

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

test('one connection restages or runs a slot, never both, and a refusal says only its fixed reason', async () => {
  child.execFileSync.mockReturnValue('3 12\n');
  const home = realpathSync(mkdtempSync('/tmp/rw-'));
  const pin = '2'.repeat(40);
  vi.stubGlobal('__PAIRED_PIN__',pin);
  const pair = {generation:'1'.repeat(32),harness:pin,product:pin,sminos:pin,member:'fixture-member',ref:'abcdefghijklmnop',
    name:'rw-machine',platform:'macos',head:'h',pub:'p',address:'100.64.1.7',port:5678};
  writeFileSync(join(home,'target.json'),JSON.stringify({version:'rw-paired.1',role:'target',pair,out:'a'.repeat(64),
    roots:{scratch:'/tmp/rw-secret-root',harness:'/rig/harness',product:'/rig/build',sminos:'/rig/producer'}}),{mode:0o600});
  vi.spyOn(process,'cwd').mockReturnValue(home);
  const talk = async (...frames:object[]) => {
    const stdin = new PassThrough();
    stdin.end(frames.map((frame,i) => JSON.stringify({id:i+1,...frame})+'\n').join(''));
    vi.spyOn(process,'stdin','get').mockReturnValue(stdin as unknown as typeof process.stdin);
    const replies = vi.spyOn(process.stdout,'write').mockReturnValue(true);
    replies.mockClear();
    process.exitCode = undefined;
    await serve();
    return {code:process.exitCode,said:replies.mock.calls.map(([line]) => JSON.parse(String(line)))};
  };
  try {
    const input = {pair:{...pair,port:5679},generation:'3'.repeat(32)};
    expect(await talk({op:'restage',input},{op:'close'})).toEqual({code:undefined,
      said:[{id:1,ok:true,refused:'the two manifests name different pairs'},{id:2,ok:true}]});
    const after = await talk({op:'restage',input},{op:'boot',input:{}});
    expect(after).toMatchObject({code:1,said:[{id:1}]});
    expect(child.spawn).not.toHaveBeenCalled();
    vi.stubGlobal('__PAIRED_PIN__','9'.repeat(40)); // a helper built from another harness
    expect(await talk({op:'restage',input:{...input,pair}},{op:'close'})).toMatchObject({code:1,said:[]});
  } finally { rmSync(home,{recursive:true,force:true}); }
});
