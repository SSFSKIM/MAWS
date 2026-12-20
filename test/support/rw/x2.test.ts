import { test, expect } from 'vitest';
import { launchEnvironment } from '../../../e2e/support/scratch-env';
import { control, verifyPin, cutAfterEntry, waitForSnapshot } from './x2';
import { resolve } from 'node:path';
import { spawn, execFileSync } from 'node:child_process';

test('restart cannot inherit an ambient endpoint or service home', () => {
  const poison = { SMINOS_RL10: '/not-a-profile', SMINOS_HOME: '/inert', DAEMON_HOME: '/ignored' };
  const env = launchEnvironment(poison, '/scratch', '/s');
  expect(env.SMINOS_HOME).toBe('/s');
  expect(env.DAEMON_HOME).toBeUndefined();
  expect(launchEnvironment(env, '/scratch', '/s').SMINOS_RL10).toBeUndefined();
});

test('a different checkout cannot stand in for the declared pin', () => {
  const root = resolve(__dirname, '../../..');
  const head = execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
  expect(() => verifyPin(root, head.slice(0,8))).toThrow();
  expect(() => verifyPin(root, '0'.repeat(40))).toThrow();
});

test('serialized control rejects stale replies and drops private error text', async () => {
  const child = spawn(process.execPath, ['-e', `
    require('node:readline').createInterface({input:process.stdin}).on('line', l => {
      const {id,op}=JSON.parse(l);
      if(op === 'close') return process.exit();
      console.log(JSON.stringify({id:id+1,ok:true,error:'private'}));
    })`]);
  const c = control(child);
  try { await expect(c.ask('status')).rejects.toThrow(/^invalid X2 reply$/); }
  finally { await c.close().catch(() => {}); }
  expect(child.exitCode).not.toBeNull();
});

test('release follows the actual hold, not subscription or requested hold', async () => {
  const events:string[] = [];
  let held = false;
  await waitForSnapshot({
    status: async () => { events.push('read'); const was = held; held = true; return {held:was,entered:0}; },
    release: async () => { events.push('release'); },
  }, async () => { events.push('screen'); });
  expect(events).toEqual(['read','read','screen','release']);
});

test('loss must occur after a confirmed single entry and before releasing its reply', async () => {
  const events:string[] = [];
  const x = {
    status:async () => ({held:true,entered:1}),
    release:async () => {events.push('release');},
  };
  await cutAfterEntry(x, () => events.push('cut'));
  expect(events).toEqual(['cut','release']);
  await expect(cutAfterEntry({...x,status:async()=>({held:true,entered:2})}, () => events.push('oops'))).rejects.toThrow();
  expect(events).not.toContain('oops');
});

test('local wire witness counts both sides of a real profile socket and survives disconnect', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { createServer } = await import('node:net');
  const root = mkdtempSync('/tmp/wire-');
  const endpoint = resolve(root,'machine.sock');
  const server = createServer(socket => socket.once('data', () => socket.end('world')));
  try {
    await new Promise<void>(ok=>server.listen(endpoint,ok));
    const child = spawn(process.execPath,['-r',resolve(__dirname,'local-wire.cjs'),'-e',`
      const net=require('node:net');
      const c=net.connect(process.argv[1],()=>c.write('abc'));
      c.resume();
      c.once('close',()=>console.log(global.__rwWire()));
    `,endpoint]);
    let data='';
    child.stdout.on('data', b=>{ data+=b; });
    await new Promise<void>(ok=>child.once('close',()=>ok()));
    expect(data.trim()).toBe('8');
  } finally {
    server.close();
    rmSync(root,{recursive:true,force:true});
  }
});
