import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { routeFailure, downOnly, fixtureRequest, producerPython } from './paired';

const roots: string[] = [];
function scratch() {
  const root = realpathSync(mkdtempSync('/tmp/rw-'));
  roots.push(root);
  return root;
}
afterEach(() => { vi.unstubAllEnvs(); });
afterEach(() => { for (const root of roots.splice(0)) rmSync(root,{recursive:true,force:true}); });

test('what a route did after the action is named: down, switched, redialed, silent, or not recovered', () => {
  const path='macos/direct/quick';
  const before={revision:3,up:10,down:20};
  const after={revision:3,up:11,down:28};
  const link={carrier:'direct' as string|null,stable:true,switched:false};
  expect(routeFailure(path,{before,after,link})).toBeNull();
  expect(routeFailure(path,{before,after,link:null})).toBe('link down');
  expect(routeFailure(path,{before,after,link:{...link,carrier:'relay'}})).toBe('carrier switched');
  expect(routeFailure(path,{before,after,link:{...link,switched:true}})).toBe('carrier switched');
  expect(routeFailure(path,{before,after,link:{...link,stable:false}})).toBe('redialed');
  expect(routeFailure(path,{before,after:{...after,revision:5},link})).toBe('redialed');
  expect(routeFailure(path,{before,after:{...after,down:20},link})).toBe('no traffic');
  // After a deliberate cut a new generation is what recovery is.
  const redialed={...after,revision:6};
  expect(routeFailure(path,{before,after:redialed,link:{...link,stable:false},recovered:true})).toBeNull();
  expect(routeFailure(path,{before,after:redialed,link,recovered:false})).toBe('recovery unconfirmed');
  expect(routeFailure(path,{before,after,link,recovered:true})).toBe('no traffic');
  expect(routeFailure(path,{before,after:redialed,link:null,recovered:false})).toBe('link down');
});

test('only a switch back to a reader the app kept may finish with nothing sent up, and it still needs its update down', () => {
  const path='macos/direct/quick';
  const before={revision:3,up:10,down:20};
  const link={carrier:'direct' as string|null,stable:true,switched:false};
  const down={revision:3,up:10,down:28}, up={revision:3,up:11,down:20};
  expect(downOnly('A/switch','attached')).toBe(true);
  expect(downOnly('B/switch','attached')).toBe(true);
  for (const [scene,reader] of [['A/switch','detached'],['A/switch',undefined],['A/short-drop','attached'],['B/send','attached']] as const)
    expect(downOnly(scene,reader)).toBe(false);
  expect(routeFailure(path,{before,after:down,link})).toBe('no traffic');
  expect(routeFailure(path,{before,after:down,link,downOnly:true})).toBeNull();
  expect(routeFailure(path,{before,after:up,link,downOnly:true})).toBe('no traffic');
  expect(routeFailure(path,{before,after:{...down,revision:4},link,downOnly:true})).toBe('redialed');
});

// Stand-ins answer the version probe only; each sits in its own directory, as `python3`.
function interpreter(dir:string,body:string) {
  mkdirSync(dir);
  writeFileSync(join(dir,'python3'),'#!/bin/sh\n'+body+'\n',{mode:0o700});
  return join(dir,'python3');
}

test('the producer interpreter is the first fixed candidate that really is Python 3.12', () => {
  const root = scratch();
  const wrong = interpreter(join(root,'wrong'),'echo 3 14');
  const good = interpreter(join(root,'good'),'echo 3 12');
  const later = interpreter(join(root,'later'),'echo 3 12');
  expect(producerPython([good,later])).toBe(good);
  expect(producerPython([wrong,good])).toBe(good);
  expect(producerPython([join(root,'absent/python3'),good])).toBe(good);
});

test('a wrong, failing or missing interpreter is refused, and the probe writes nothing', () => {
  const root = scratch();
  const older = interpreter(join(root,'older'),'echo 3 11');
  const newer = interpreter(join(root,'newer'),'echo 3 14');
  const failing = interpreter(join(root,'failing'),'echo 3 12; exit 1');
  const before = readdirSync(root,{recursive:true}).sort();
  for (const candidate of [older,newer,failing,join(root,'absent/python3')])
    expect(() => producerPython([candidate])).toThrow(/Python 3\.12/);
  expect(readdirSync(root,{recursive:true}).sort()).toEqual(before);
});

const framework = '/Library/Frameworks/Python.framework/Versions/3.12/bin/python3';
test('`python3` on the helper PATH is kept when it is 3.12', () => {
  const root = scratch();
  interpreter(join(root,'bin'),'echo 3 12');
  vi.stubEnv('PATH',join(root,'bin'));
  expect(producerPython()).toBe('python3');
});

test.skipIf(process.platform !== 'darwin' || !existsSync(framework))(
  'a newer `python3` on the helper PATH gives way to the installed macOS 3.12', () => {
    const root = scratch();
    interpreter(join(root,'bin'),'echo 3 14');
    vi.stubEnv('PATH',join(root,'bin'));
    expect(producerPython()).toBe(framework);
  });

test('fixture service restricts directory and engine verbs to this generated checkout and replay seats', () => {
  const cwd = '/tmp/rw2-pilot/work';
  const seats = new Set(['first']);
  const check = (name:string,input:unknown) => fixtureRequest(name,input,cwd,seats,new Set(['project']));
  expect(() => check('session.projects.add',{directory:cwd})).not.toThrow();
  expect(() => check('session.projects.add',{directory:'/outside/fixture'})).toThrow();
  expect(() => check('session.stop',{appSessionId:'foreign',reason:'stop'})).toThrow();
  expect(() => check('session.start',{appSessionId:'first',message:{content:'any',display:'any'},options:{command:'execute'}})).toThrow();
  expect(() => check('session.create',{projectId:'project',location:{kind:'directory',path:'/tmp/other'}})).toThrow();
  expect(() => check('machine.identity',undefined)).not.toThrow();
  expect(() => check('machine.identity',undefined)).not.toThrow();
  expect(() => check('daemon.endpoint',{command:'enroll'})).toThrow();
  expect(() => check('constructor',{})).toThrow();
});
