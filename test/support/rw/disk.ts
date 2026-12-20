import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { requireEvidence } from './evidence.ts';
import { olderEnd, record, type Executor } from './observation.ts';
import { attempts } from './scenarios.ts';

type Read = {receive:number;snapshot:number;range:string;hit:boolean};

// Local A reads the disk-backed history via the engine host, not a snapshot
// on its live bridge. Keep the bridge witness and its costs; only the disk
// request and reply share the clock used for the receive-to-snapshot interval.
export function armDisk(scratch:string,barrier:string,app:string,engine:string,kind:string,ordinal:number,agent?:string) {
  requireEvidence(['older','long-drop','search','child'].includes(kind) && (kind==='child' ? !!agent : agent===undefined) &&
    app && engine && Number.isInteger(ordinal) && ordinal>=0 && ordinal<attempts &&
    /^[a-f0-9]{32}:/.test(barrier) && barrier.slice(33)==='A/'+kind+':local#'+ordinal,'wrong local history arm');
  const trace='rw-disk-'+randomUUID();
  const file=join(scratch,trace);
  const arm=join(scratch,'rw-disk-arm');
  const older=kind==='older' || kind==='long-drop';
  const start=older?olderEnd-31:kind==='search'?7:0;
  const expected=Array.from({length:older?32:kind==='search'?1:4},(_,i)=>({
    kind:agent || (start+i)%2===0 ? 'user.message':'assistant.block.complete',
    text:record(ordinal,start+i),
  }));
  writeFileSync(file,'',{flag:'wx',mode:0o600});
  writeFileSync(arm+'.new',JSON.stringify({app,engine,agent,kind,expected,trace}),{mode:0o600});
  renameSync(arm+'.new',arm);
  let verified=false;
  function finish(host:Executor):Executor {
    requireEvidence(host.barrier===barrier && host.clock==='host' && host.owner==='A' &&
      JSON.parse(readFileSync(arm,'utf8')).trace===trace,'unmatched local history witness');
    unlinkSync(arm);
    const pages:Read[]=readFileSync(file,'utf8').split('\n').filter(Boolean).map(line=>JSON.parse(line));
    const result={...host,reads:host.reads+pages.length,
      repeated:host.repeated+pages.length-new Set(pages.map(p=>p.range)).size};
    const proof=host.hops.bridge==='real' && pages.find(p=>p.hit);
    // The long gap has two milestones. Its current snapshot was witnessed
    // independently on the bridge, before this page was armed.
    if (kind==='long-drop') {
      verified=!!proof && host.result==='observed' && host.marks.some(([name])=>name==='snapshot');
      return result;
    }
    const marks:Executor['marks']=[];
    const proven=host.result==='unknown' && proof;
    verified=!!proven;
    if (pages.length) {
      const receive=Math.min(...pages.map(p=>p.receive));
      marks.push(['receive',0]);
      if (proven) marks.push(['snapshot',Math.ceil((proven.snapshot-receive)/1000)]);
    }
    return {...result,marks,result:proven?'observed':host.result==='failed'?'failed':'unknown'};
  }
  return Object.assign(finish,{proven:()=>verified});
}
