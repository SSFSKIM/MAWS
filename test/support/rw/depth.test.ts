import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { absenceProof, depthProbe, depthExecutor, seedCheckout, marker, matchesFrame, startPreview, workspaceWitness, type Request } from './depth';
import { browserReplay } from './depth-browser';
import { makeEcho, readEcho } from './depth-echo';
import { writeDepthPreload, armDepth, readDepth } from './depth-preload';
import { Observation, record } from './observation';
import { roster } from './scenarios';
import { validateCommandInput } from '../../../src/shared/ipc/validate';

const scratch: string[] = [];
function dir() {
  const cwd = mkdtempSync(join(tmpdir(), 'rw-depth-'));
  scratch.push(cwd);
  return cwd;
}
afterEach(() => { for (const cwd of scratch.splice(0)) rmSync(cwd, { recursive: true, force: true }); });

test('the depth fixture is a real 64 KiB Git patch, not a 64 KiB body plus headers', () => {
  const cwd = dir();
  const fixture = seedCheckout(cwd, 7, true);
  const patch = execFileSync('git', ['diff', 'HEAD'], { cwd, env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1' } });
  expect(patch.length).toBe(65536);
  expect(patch.toString()).toContain('+' + record(7, 15));
  expect(fixture.names).toHaveLength(128);
  expect(Buffer.byteLength(fixture.names.join('\n') + '\n')).toBe(4096);
  expect(readFileSync(fixture.file).length).toBe(65536);
  expect(() => seedCheckout(cwd, 8, false)).toThrow();
});

test('same byte count, stale file, wrong checkout or repeated read cannot pass as a fresh hit', () => {
  const cwd = dir();
  const f = seedCheckout(cwd, 1, false);
  const w = workspaceWitness('file', { cwd, session: 's', ordinal: 1 });
  const input = { appSessionId: 's', path: f.file };
  const read = (fields: Request, content: string) => w.begin('files.read', fields)?.({ content });
  read({ ...input, path: '/different' }, f.body);
  expect(w.marks).toEqual([]);
  read(input, f.body.slice(0, -1) + '!');
  expect(w.marks.map(([k]) => k)).toEqual(['receive']);
  read(input, f.body);
  expect(w.marks.map(([k]) => k)).toEqual(['receive', 'snapshot']);
  expect([w.reads, w.repeated]).toEqual([2, 1]);
});

test('a conflict receipt needs a stale base and an unchanged rival version on disk', () => {
  const cwd = dir();
  const f = seedCheckout(cwd, 0, false);
  const w = workspaceWitness('save-race', { cwd, session: 's', ordinal: 0 });
  writeFileSync(f.file, f.rival);
  const end = w.begin('files.write', { appSessionId: 's', path: f.file, expectedHash: f.hash, content: f.edit })!;
  writeFileSync(f.file, f.edit);
  end({ status: 'conflict' });
  expect(w.marks.map(([k]) => k)).not.toContain('verified');
  expect(w.violation).toBe('text-loss');
});

test('a partial upload is not a stored attachment', () => {
  const cwd = dir();
  const w = workspaceWitness('upload', { cwd, session: 's', ordinal: 1 });
  w.begin('files.upload', { appSessionId: 's', part: { index: 0, last: false } })!({ status:'ok', paths:[] });
  expect(w.marks.map(([k]) => k)).toEqual(['receive', 'admit']);
});

test('only a request to the armed origin changes the painted frame; stale, cropped and corrupt pixels fail', async () => {
  const page = await startPreview('fixture');
  try {
    page.release();
    const first = await fetch(page.url + 'frame');
    expect(first.status).toBe(200);
    const bytes = Buffer.from(await first.arrayBuffer());
    expect(bytes.length).toBe(32768);
    expect(bytes).toEqual(marker('fixture', false));
    expect(matchesFrame(bytes, bytes)).toBe(true);
    expect(matchesFrame(bytes.subarray(4), bytes)).toBe(false);
    const altered = Buffer.from(bytes);
    altered.fill(112, 4096, 8192);
    expect(matchesFrame(altered, bytes)).toBe(false);
    const denied = await fetch(page.url + 'input', {method: 'POST', headers:{ origin:'null' }});
    expect(denied.ok).toBe(false);
    expect(page.inputs).toBe(0);
    const clicked = await fetch(page.url + 'input', {method:'POST', headers:{origin:new URL(page.url).origin}});
    const next = Buffer.from(await clicked.arrayBuffer());
    expect(matchesFrame(next, bytes)).toBe(false);
    expect(matchesFrame(next, marker('fixture', true))).toBe(true);
    expect(page.inputs).toBe(1);
    expect(page.marks.map(([k]) => k)).toEqual(['receive', 'admit', 'effect']);
  } finally { await page.close(); }
});

test('the daemon preload observes the handler, not an arbitrary file with the right bytes', () => {
  const cwd = dir();
  const f = seedCheckout(cwd, 4, false);
  const preload = writeDepthPreload(cwd, 'file', 'slot');
  writeFileSync(join(cwd, 'services.js'), `
    exports.startSpine = ({bus}) => {
      bus.register('files.read', async ({path}) => ({content:require('fs').readFileSync(path,'utf8')}));
      bus.register('machine.folders.list', async () => ({entries:[]}));
    };
  `);
  writeFileSync(join(cwd, 'daemon.cjs'), `
    const handlers = new Map();
    require('./services.js').startSpine({bus:{register:handlers.set.bind(handlers)}});
    handlers.get('files.read')({appSessionId:'s',path:process.argv[2]});
  `);
  const run = () => execFileSync(process.execPath, ['--require', preload, join(cwd,'daemon.cjs'), f.file], {cwd});
  run();
  expect(readDepth(cwd, 'slot').marks).toEqual([]);
  armDepth(cwd, {cwd, session:'s', ordinal:4});
  run();
  expect(readDepth(cwd, 'slot').marks.map(([k]) => k)).toEqual(['receive','snapshot']);
  expect(() => readDepth(cwd, 'stale')).toThrow();
});

test('real raw PTY produces a single host echo and identifies duplicate input', () => {
  const cwd = dir();
  const echo = makeEcho(cwd, 'slot', 5);
  const run = execFileSync('python3',['-I','-S','-c',`
import os, pty, sys, select
pid, fd = pty.fork()
if pid == 0: os.execv(sys.executable,[sys.executable,'-I','-S',sys.argv[1]])
def until(mark):
  data=b''
  while mark not in data:
    if not select.select([fd],[],[],3)[0]: raise RuntimeError('no echo')
    data += os.read(fd,1024)
  return data
out=until(b'READY')
os.write(fd,sys.argv[2].encode())
out+=until(sys.argv[3].encode())
os.write(fd,sys.argv[2].encode()+b'\\x04')
os.waitpid(pid,0)
sys.stdout.buffer.write(out)
`, echo.script,echo.key,echo.line], {cwd,timeout:6000});
  expect(run.toString()).toContain(echo.line);
  expect(readEcho(cwd,'slot').violation).toBe('duplicate');
  expect(() => readEcho(cwd,'other')).toThrow();
});

test('the second writer can win after save dispatch, preserving what the editor did not send', () => {
  const cwd = dir();
  const f = seedCheckout(cwd, 1, false);
  const w = workspaceWitness('save-race', {cwd, session:'s', ordinal:1});
  const done = w.begin('files.write', {path:f.file, appSessionId:'s',content:f.edit,expectedHash:f.hash})!;
  expect(readFileSync(f.file,'utf8') === f.rival).toBe(true);
  done({status:'conflict'});
  expect(w.marks.map(([name])=>name)).toEqual(['audit','verified']);
  expect(w.violation).toBeUndefined();
});

test('the file read cannot attest to the checkout diff', () => {
  const cwd = dir();
  const f = seedCheckout(cwd, 1, false);
  const w = workspaceWitness('diff', {cwd, session:'s', ordinal:1});
  w.begin('files.read', {path:f.file, appSessionId:'s'})?.({content:f.body});
  expect(w.marks).toEqual([]);
});

test('marker response is tied to the intended forward, not any other origin on the machine', async () => {
  const server = await startPreview('barrier');
  try {
    server.release();
    const reply = await fetch(server.url+'frame');
    await reply.arrayBuffer();
    expect(server.origin).toBe(new URL(server.url).origin);
  } finally {await server.close();}
});

test('the isolated browser replay advertises its own PID only while running', async () => {
  const cwd = realpathSync(dir());
  const engine = randomUUID();
  const bin = browserReplay(cwd);
  writeFileSync(join(cwd,'depth-session'),JSON.stringify({config:cwd,id:'app'}));
  const settings = JSON.stringify({env:{CUA_BROWSER_BACKENDS:join(cwd,'none')}});
  const child = spawn(bin,['--session-id',engine,'--settings',settings],{cwd,env:{CLAUDE_CONFIG_DIR:cwd}});
  const presence = join(cwd,'sessions',child.pid+'.json');
  const closed = once(child,'close');
  try {
    child.stdin.write(JSON.stringify({type:'control_request',request_id:'init',request:{subtype:'initialize'}})+'\n');
    const started = await Promise.race([once(child.stdout,'data').then(()=>true),closed.then(()=>false)]);
    expect(started).toBe(true);
    expect(JSON.parse(readFileSync(presence,'utf8'))).toEqual({pid:child.pid,sessionId:engine,kind:'interactive',status:'idle',cwd,
      name:'app',nameSource:'user',entrypoint:'sdk-ts'});
  } finally {
    child.stdin.end();
    await closed;
  }
  expect(existsSync(presence)).toBe(false);
});

test('a missing preview-input callback cannot inherit the setup frame or omit the failed trial', () => {
  const cell = roster.find(c=>c.key==='B/browser-input:macos/direct/quick')!;
  const o = new Observation('a'.repeat(32),cell,0,()=>30);
  o.start();
  const host = depthExecutor(cell,o.barrier,{marks:[],reads:1,repeated:0});
  const trial = o.finish({...host,wireBytes:0},{barrier:o.barrier,path:cell.path,ageMs:0,rtt:[41,41,40,41,40]},'real');
  expect(trial.outcome).toBe('failed');
  expect(trial.executor.result).toBe('unknown');
  expect(trial.executor.hops.endpoint).toBe('failed');
});

test('paired controls bind the operation to the host slot; callers cannot choose a path or supply results', async () => {
  const { depthHost } = await import('./depth-paired');
  const scratch = dir(), cwd = dir();
  const cell = roster.find(c=>c.key==='B/watch:macos/direct/quick')!;
  const host = depthHost({scratch,cwd,cell,ordinal:4,barrier:'a'.repeat(32)+':'+cell.key+'#4',claudeConfigDir:dir()});
  await expect(host.depth({op:'seed',cwd:scratch} as never)).rejects.toThrow();
  await expect(host.depth({op:'echo'})).rejects.toThrow();
  await host.depth({op:'seed'});
  const file = join(cwd,record(4,0).slice(0,27)+'.txt');
  expect(readFileSync(file,'utf8').startsWith(record(4,0))).toBe(true);
  await expect(host.depth({op:'arm',session:'../other'})).rejects.toThrow();
  await host.depth({op:'arm',session:'s'});
  await host.depth({op:'change'});
  expect(readFileSync(file,'utf8').startsWith(record(4,256))).toBe(true);
  await host.close();
  await expect(host.depth({op:'change'})).rejects.toThrow();
});

test('a host preview serves only the assigned fixture and closes with its attempt', async () => {
  const { depthHost } = await import('./depth-paired');
  const cell = roster.find(c=>c.key==='A/preview:macos/relay/quick')!;
  const barrier = 'b'.repeat(32)+':'+cell.key+'#1';
  const host = depthHost({scratch:dir(),cwd:dir(),cell,ordinal:1,barrier,claudeConfigDir:dir()});
  try {
    const {url} = await host.depth({op:'preview'});
    await host.depth({op:'release'});
    const frame = await fetch(url+'frame');
    expect(Buffer.from(await frame.arrayBuffer())).toEqual(marker(barrier,false));
    const result = await host.depth({op:'report'});
    expect(result.evidence?.marks.map(([k])=>k)).toEqual(['receive','snapshot']);
    expect(result.barrier).toBe(barrier);
  } finally {await host.close();}
});

test('a late overwrite after a genuine conflict response still counts as text loss', async () => {
  const { depthHost } = await import('./depth-paired');
  const cell = roster.find(c=>c.key==='B/save-race:macos/direct/quick')!;
  const barrier = 'c'.repeat(32)+':'+cell.key+'#0';
  const scratch = dir(), cwd = dir();
  const host = depthHost({scratch,cwd,cell,ordinal:0,barrier,claudeConfigDir:dir()});
  await host.depth({op:'seed'});
  await host.depth({op:'change'});
  await host.depth({op:'arm',session:'s'});
  writeFileSync(join(scratch,'depth-result'),JSON.stringify({
    barrier,marks:[['audit',1],['verified',2]],reads:0,repeated:0,workspace:false,
  }));
  expect((await host.depth({op:'report'})).evidence?.violation).toBeUndefined();
  writeFileSync(join(cwd,record(0,0).slice(0,27)+'.txt'),'overwritten');
  expect((await host.depth({op:'report'})).evidence?.violation).toBe('text-loss');
  await host.close();
});

test('a storage claim about a missing file does not become an effect or change the service reply', () => {
  const cwd = dir();
  const w = workspaceWitness('upload',{cwd,session:'s',ordinal:0});
  const finish = w.begin('files.upload',{appSessionId:'s'})!;
  expect(() => finish({status:'ok',paths:[join(cwd,'.claude','desk-uploads','s','missing')]})).not.toThrow();
  expect(w.marks.map(([name])=>name)).not.toContain('effect');
  expect(w.violation).toBe('text-loss');
});


test('the reference lacks each sessionless file, terminal and preview API for precisely the missing session', () => {
  for (const [kind,command] of Object.entries({
    browse:'files.list',file:'files.read',watch:'files.watch',save:'files.write','save-race':'files.write',
    terminal:'pty.spawn','terminal-bulk':'pty.spawn',preview:'browser.tabs.open','preview-input':'browser.tabs.open',
  })) {
    const probe = depthProbe(kind,'/checkout',1);
    expect(probe.name).toBe(command);
    const denied = validateCommandInput(probe.name,probe.input);
    expect(denied.ok).toBe(false);
    expect(absenceProof(probe,denied)).toBe(true);
    expect(absenceProof(probe,{ok:false,error:{code:'timeout'}})).toBe(false);
    expect(absenceProof(probe,{ok:false,error:{code:'invalid_input',issues:[{path:['path']}]}})).toBe(false);
    const supported = validateCommandInput(probe.name,{...probe.input,appSessionId:randomUUID()});
    expect(supported.ok).toBe(true);
    expect(absenceProof(probe,supported)).toBe(false);
  }
});

test('Git and chat do not need an appSessionId in the IPC schema; acceptance is not evidence of absence', () => {
  const diff = depthProbe('diff','/checkout',0);
  const chat = depthProbe('chat','/checkout',0);
  for (const probe of [diff,chat]) {
    const reply = validateCommandInput(probe.name,probe.input);
    expect(reply.ok).toBe(true);
    expect(absenceProof(probe,reply)).toBe(false);
    expect(absenceProof(probe,{ok:false,error:{code:'host_unavailable'}})).toBe(false);
  }
  expect(chat.input).toEqual({projectId:null,location:{kind:'directory',path:'/checkout'}});
  const act = {ok:false,error:{code:'internal',issues:{refusal:'act-required'}}};
  expect(absenceProof(chat,act)).toBe(true);
  expect(absenceProof(diff,act)).toBe(false);
});

test('each A capability is probed against that engine, never a B checkout or an unrelated refusal', () => {
  const seat = randomUUID();
  for (const kind of ['browse','file','watch','save','save-race','diff']) {
    const probe = depthProbe(kind,'/checkout',1,seat);
    expect(validateCommandInput(probe.name,probe.input).ok).toBe(true);
    if (kind==='diff') expect(probe.session).toBe(seat);
    else expect(probe.input).toMatchObject({appSessionId:seat});
    expect(absenceProof(probe,{ok:false,error:{code:'internal',issues:{refusal:'no-target'}}})).toBe(true);
    expect(absenceProof(probe,{ok:false,error:{code:'internal',issues:{refusal:'offline'}}})).toBe(false);
  }
});

test('a new chat needs the created intent in the selected folder, not an arbitrary tab or a reused chat', () => {
  const w = workspaceWitness('chat',{cwd:'/checkout',project:'project',ordinal:0});
  const request = {projectId:'project',location:null};
  const intent = {projectId:'project',appSessionId:'new',location:{kind:'directory',path:'/checkout'}};
  w.begin('session.create',{...request,projectId:'other'})?.({appSessionId:'new',intent});
  expect(w.marks).toEqual([]);
  const finish = w.begin('session.create',request)!;
  finish({appSessionId:'new',intent});
  expect(w.marks.map(([name]) => name)).toEqual(['receive','admit','effect']);
  expect(w.created).toBe('new');
  w.begin('session.create',request)?.({appSessionId:'new',intent});
  expect(w.violation).toBe('duplicate');
  const wrong = workspaceWitness('chat',{cwd:'/elsewhere',project:'project',ordinal:0});
  wrong.begin('session.create',request)?.({appSessionId:'new',intent});
  expect(wrong.marks.map(([name])=>name)).not.toContain('effect');
  expect(wrong.violation).toBe('wrong-target');
});

test('folder setup creates a distinct sessionless checkout and cannot borrow a background session', async () => {
  const {depthHost} = await import('./depth-paired');
  for (const kind of ['chat','file','diff','terminal','preview']) {
    const cell = roster.find(c=>c.key==='folder/'+kind+':local')!;
    const cwd=dir(), scratch=dir(), barrier='a'.repeat(32)+':'+cell.key+'#0';
    const host = depthHost({scratch,cwd,cell,ordinal:0,barrier,claudeConfigDir:dir()});
    try {
      const {folder} = await host.depth({op:'folder'});
      expect(folder).toBe(join(cwd,'rw-folder-0'));
      expect(existsSync(folder!)).toBe(true);
      await expect(host.depth({op:'arm',session:'background'})).rejects.toThrow();
      if (kind==='file' || kind==='diff') expect(readFileSync(join(folder!,record(0,0).slice(0,27)+'.txt')).length).toBe(65536);
      if (kind==='terminal') {
        await host.depth({op:'echo'});
        expect(existsSync(join(folder!,'depth-echo.py'))).toBe(true);
      }
      if (kind==='preview') expect((await host.depth({op:'preview'})).url).toMatch(/^http:\/\/127\.0\.0\.1:/);
    } finally { await host.close(); }
  }
});

test('the depth preload binds local chat creation to the daemon’s exact persisted intent', () => {
  const cwd = dir();
  const preload = writeDepthPreload(cwd,'chat','key');
  writeFileSync(join(cwd,'services.js'), `
    exports.startSpine = ({bus}) => {
      bus.register('session.create', async ({projectId}) => ({
        appSessionId:'fresh',intent:{projectId,appSessionId:'fresh',location:{kind:'directory',path:process.cwd()}}
      }));
    };
  `);
  writeFileSync(join(cwd,'daemon.cjs'), `
    const handlers = new Map();
    require('./services.js').startSpine({bus:{register:handlers.set.bind(handlers)}});
    handlers.get('session.create')({projectId:'mine',location:null});
  `);
  armDepth(cwd,{cwd:realpathSync(cwd),project:'mine',ordinal:0});
  execFileSync(process.execPath,['--require',preload,join(cwd,'daemon.cjs')],{cwd});
  const report = readDepth(cwd,'key');
  expect(report.created).toBe('fresh');
  expect(report.marks.map(([name])=>name)).toEqual(['receive','admit','effect']);
});
