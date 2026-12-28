// What a slot of the one-Mac run leaves running (README.md, "On one Mac"). The Mac is shared, and every e2e run on it
// makes its scratch under the same /tmp prefixes, so a prefix proves nothing. A slot writes each scratch root down as it
// makes it, and a process is the slot's only when its arguments, environment or working directory name one of those
// exact roots, or it was started with the slot's own ledger. Nothing else is signalled; `strangers` reports it.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { requireEvidence } from './evidence.ts';

// `rw2-` is the producer's own (Python's mkdtemp): written down by the two-Mac host alone, which asks it for its directory.
const shared=/\/tmp\/(?:(?:mrb|mws)-[A-Za-z0-9]{6}|rw2-[a-z0-9_]{8})(?![A-Za-z0-9])/;
const root=new RegExp('^'+shared.source+'$');
const plain=(path:string)=>path.replace(/^\/private(?=\/tmp\/)/,'');

/** Writes down a scratch root just made, when a one-Mac slot is making it. */
export function own(path:string) {
  if (process.env.RW_LEDGER) appendFileSync(process.env.RW_LEDGER,plain(path)+'\n');
  return path;
}

type Running={pid:number;started:string;text:string;cwd:string};
const read=(file:string,args:string[],failed?:(stdout:string)=>string)=>{
  try {
    return execFileSync(file,args,{encoding:'utf8',stdio:['ignore','pipe','ignore'],maxBuffer:2**28,timeout:60_000,
      env:{PATH:'/usr/bin:/bin:/usr/sbin',LC_ALL:'C'}});
  } catch (error) {
    const {status,stdout}=error as {status?:number;stdout?:string};
    if (status!==1 || !failed) throw error;
    return failed(stdout ?? '');
  }
};

function table() {
  const all=new Map<number,Running>();
  // Arguments, then the environment. A system binary's is withheld; such a child, a shell's `sleep`, is found by its cwd.
  for (const line of read('ps',[process.platform==='darwin' ? '-axEww' : 'axeww','-o','pid=,lstart=,command=']).split('\n')) {
    const m=/^\s*(\d+)\s+((?:\S+\s+){4}\S+)\s+(.*)$/.exec(line);
    if (m && Number(m[1])!==process.pid) all.set(Number(m[1]),{pid:Number(m[1]),started:m[2]!,text:m[3]!,cwd:''});
  }
  return all;
}

function processes() {
  const before=table(), cwds=new Map<number,string>();
  if (process.platform==='darwin') {
    let pid=0;
    // lsof exits 1 for a process that went while it looked, with the rest listed
    for (const line of read('lsof',['-nP','-d','cwd','-Fpn'],stdout=>stdout).split('\n')) {
      if (line.startsWith('p')) pid=Number(line.slice(1));
      if (line.startsWith('n')) cwds.set(pid,line.slice(1));
    }
  }
  const now=[...table().values()];
  for (const p of now) if (before.get(p.pid)?.started===p.started) p.cwd=cwds.get(p.pid) ?? '';
  return now;
}

const label=({pid,text,cwd}:Running,named=shared)=>
  `${pid} ${basename(text.split(' ')[0]!)} ${(named.exec(text) ?? named.exec(cwd))?.[0] ?? ''}`.trim();

export const startOf=(pid:number)=>table().get(pid)?.started;

const note='beside ';
/** The other runs' processes there when the slot began. In its environment, their roots would make it look like theirs. */
export const beside=(ledger=process.env.RW_LEDGER):string[]=>
  ledger ? JSON.parse(readFileSync(ledger,'utf8').split('\n').find(line=>line.startsWith(note))!.slice(note.length)) : [];

/** Opens the ledger of the slot about to start. It has to be the only one: `clear` removes the last slot's. */
export function begin(ledger:string,others:string[]=[]) {
  const self=read('ps',['-o','lstart=','-p',String(process.pid)]).trim();
  writeFileSync(ledger,'runner '+process.pid+' '+self+'\n'+note+JSON.stringify(others)+'\n',{flag:'wx',mode:0o600});
}

/**
 * Ends what the ledger's slot still has running, after a grace to end by itself, and removes its scratch and the ledger.
 * What is `left` could not be ended, and the ledger stays for the next call.
 */
export async function clear(ledger:string,{graceMs=5_000,killMs=20_000,kill=(pid:number)=>{ process.kill(pid,'SIGKILL'); }}={}) {
  if (!existsSync(ledger)) return {ended:[],left:[]};
  const [,runner,started]=/^runner (\d+) (.+)$/m.exec(readFileSync(ledger,'utf8')) ?? [];
  requireEvidence(Number(runner)===process.pid || !runner || startOf(Number(runner))!==started,
    'another call is running this collection (pid '+runner+')');
  const ended=new Map<number,string>();
  const from=performance.now();
  for (;;) {
    // Read again each time: a slot that outlived its runner may still be making scratch.
    const roots=readFileSync(ledger,'utf8').split('\n').slice(1).filter(line=>line && !line.startsWith(note));
    requireEvidence(roots.every(path=>root.test(path)),'the ledger names something other than a scratch root');
    const named=roots.length ? new RegExp('(?:'+roots.join('|')+')(?![A-Za-z0-9])') : /(?!)/;
    const mine=processes().filter(p=>named.test(p.text) || named.test(p.cwd) || (p.text+' ').includes(' RW_LEDGER='+ledger+' '));
    if (!mine.length) {
      for (const path of roots) rmSync(path,{recursive:true,force:true,maxRetries:5,retryDelay:100});
      rmSync(ledger);
      return {ended:[...ended.values()],left:[]};
    }
    const spent=performance.now()-from;
    if (ended.size && spent>graceMs+killMs) return {ended:[...ended.values()],left:mine.map(p=>label(p,named))};
    if (spent>=graceMs) for (const p of mine) {
      ended.set(p.pid,label(p,named));
      try { kill(p.pid); } catch { /* gone meanwhile, or not ours to end: the next look says which */ }
    }
    await wait(200);
  }
}

/** Other runs' processes on the same prefixes, for the record of the slot measured beside them. After `clear`, none is ours. */
export const strangers=()=>processes().filter(p=>shared.test(p.text) || shared.test(p.cwd)).map(p=>label(p));
