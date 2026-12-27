// What a slot leaves running: found by the exact roots it wrote down, ended, and never anyone else's.
import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { begin, beside, clear, own, startOf, strangers } from './leftovers';

const dirs:string[]=[], children:ChildProcess[]=[];
afterEach(()=>{
  delete process.env.RW_LEDGER;
  for (const child of children.splice(0)) child.kill('SIGKILL');
  for (const dir of dirs.splice(0)) rmSync(dir,{recursive:true,force:true});
});
const scratch=(prefix:string)=>{ const dir=mkdtempSync(prefix); dirs.push(dir); return dir; };
const ledgerIn=()=>join(realpathSync(scratch(join(tmpdir(),'rw-left-'))),'running');
async function sleeper({args=[],...opts}:{args?:string[];env?:Record<string,string>;cwd?:string}) {
  const env={PATH:process.env.PATH!,...opts.env};
  const child=spawn(process.execPath,['-e','console.log(1);setInterval(()=>{},1000)','--',...args],{stdio:['ignore','pipe','ignore'],...opts,env});
  children.push(child);
  await new Promise(done=>child.stdout!.once('data',done));
  return child;
}
const gone=(child:ChildProcess)=>expect.poll(()=>child.signalCode).toBe('SIGKILL');
const quick={graceMs:0,killMs:10_000};

test('everything a slot started is ended by its own roots and ledger, and a look-alike is only reported', async () => {
  const ledger=ledgerIn();
  expect(await clear(ledger,quick)).toEqual({ended:[],left:[]}); // no slot has run
  begin(ledger);
  process.env.RW_LEDGER=ledger;
  const root=own(scratch('/tmp/mrb-')), home=own(scratch('/tmp/mws-'));
  delete process.env.RW_LEDGER;
  const foreign=scratch('/tmp/mrb-');
  expect(own(foreign)).toBe(foreign); // outside a slot nothing is written down
  const mine=[await sleeper({args:['--dir',join(root,'p/mawsd')]}),await sleeper({env:{SMINOS_HOME:home}}),
    await sleeper({env:{RW_LEDGER:ledger}})];
  if (process.platform==='darwin') mine.push(await sleeper({cwd:root}));
  const other=await sleeper({args:['--dir',join(foreign,'p/mawsd')]});
  const reader=await sleeper({args:[ledger]}); // someone looking at the ledger is not of the slot

  const {ended,left}=await clear(ledger,quick);
  expect(left).toEqual([]);
  for (const child of mine) {
    expect(ended.some(line=>line.startsWith(child.pid+' '))).toBe(true);
    await gone(child);
  }
  expect(ended).toHaveLength(mine.length);
  expect([other.exitCode,other.signalCode,reader.exitCode,reader.signalCode]).toEqual([null,null,null,null]);
  expect(strangers().filter(line=>line.includes(foreign))).toEqual([expect.stringMatching(new RegExp('^'+other.pid+' '))]);
  // Its scratch went with it, and only its own.
  expect([root,home,ledger,foreign].map(path=>existsSync(path))).toEqual([false,false,false,true]);
},60_000);

test('what a slot runs beside is told through its ledger, never its environment, where it would name others\' roots', async () => {
  const ledger=ledgerIn();
  expect(beside(undefined)).toEqual([]);
  begin(ledger,[]);
  expect(beside(ledger)).toEqual([]);
  await clear(ledger,quick);
  const theirs=scratch('/tmp/mrb-');
  const other=await sleeper({args:[theirs]});
  begin(ledger,[other.pid+' node '+theirs]);
  expect(beside(ledger)).toEqual([other.pid+' node '+theirs]);
  // Listed there, it is still not the slot's.
  expect(await clear(ledger,quick)).toEqual({ended:[],left:[]});
  expect([other.exitCode,other.signalCode,existsSync(theirs)]).toEqual([null,null,true]);
},60_000);

test('what exits by itself in the grace is not killed, and what cannot be ended stays on record', async () => {
  const ledger=ledgerIn();
  begin(ledger);
  const root=scratch('/tmp/mrb-');
  appendFileSync(ledger,root+'\n');
  const stuck=await sleeper({args:[root]});
  const {ended,left}=await clear(ledger,{graceMs:0,killMs:300,kill:()=>{}});
  expect(left).toEqual([expect.stringMatching(new RegExp('^'+stuck.pid+' .*'+root))]);
  expect(ended).toEqual(left);
  expect([existsSync(ledger),existsSync(root),stuck.signalCode]).toEqual([true,true,null]); // the next call asks again
  setTimeout(()=>stuck.kill('SIGTERM'),200);
  expect(await clear(ledger,{graceMs:20_000,killMs:0})).toEqual({ended:[],left:[]});
  await expect.poll(()=>stuck.signalCode).toBe('SIGTERM'); // it is out of `ps` before Node has taken its exit
},60_000);

test('a ledger is refused while its runner lives, and when it names anything but a scratch root', async () => {
  const ledger=ledgerIn();
  const runner=await sleeper({});
  writeFileSync(ledger,'runner '+runner.pid+' '+startOf(runner.pid!)+'\n');
  await expect(clear(ledger,quick)).rejects.toThrow(/another call/);
  expect(()=>begin(ledger)).toThrow();
  runner.kill('SIGKILL');
  await gone(runner);
  expect(await clear(ledger,quick)).toEqual({ended:[],left:[]});
  for (const line of ['/tmp','/tmp/mrb-abc123/p','/Users/someone','/tmp/mrb-']) {
    writeFileSync(ledger,'runner 1 long ago\n'+line+'\n');
    await expect(clear(ledger,quick)).rejects.toThrow(/scratch root/);
  }
},60_000);
