import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect, afterEach } from 'vitest';
import { record, type Executor } from './observation';
import { createBackfillContext, recordToEvents } from '../../../src/engine-host/fs/backfill';
import type { SessionId, AgentId } from '../../../src/shared/graph/ids';
import { parseTranscriptRecord } from '../../../src/shared/wire/transcript';
import { armDisk } from './disk';

const app='app-a';
const engine='11111111-2222-3333-4444-555555555555';
const agent='a12345';
const ordinal=3;
const roots:string[]=[];
afterEach(()=>{for(const dir of roots.splice(0)) rmSync(dir,{recursive:true,force:true});});

type Watch=(request:unknown,onValue:(callback:(value:unknown)=>void)=>void)=>void;
function fixture(kind:string) {
  const scratch=mkdtempSync(join(tmpdir(),'rw-disk-'));
  roots.push(scratch);
  const watch:Watch=createRequire(import.meta.url)('./disk.cjs')(scratch);
  const child=kind==='child';
  const barrier='1'.repeat(32)+':A/'+kind+':local#3';
  const host:Executor & {wireBytes:number}={
    clock:'host',owner:'A',barrier,marks:[],result:'unknown',reads:1,repeated:0,wireBytes:921,
    hops:{bridge:'real',uplink:'na',daemon:'na',endpoint:'na',inbox:'na'},
  };
  const arm=()=>armDisk(scratch,barrier,app,engine,kind,ordinal,child?agent:undefined);
  function ask(change:Record<string,unknown>={},name=child?'fs.agentEvents':'session.events') {
    const input={appSessionId:app,...(child?{agentId:agent}:{afterSeq:null,limit:null,before:'cursor'}),...change};
    let respond:((value:unknown)=>void)|undefined;
    watch({t:'req',id:'1',name,input},accept=>{respond=accept;});
    return (events:unknown[],earlier?:string)=>respond?.({events,earlier,complete:true,...(!child && {lastSeq:0})});
  }
  function rows(start:number,count:number,o=ordinal) {
    const ctx=createBackfillContext({sessionId:engine as SessionId,
      agent:child?{agentId:agent as AgentId,parentToolUseId:null}:null});
    return Array.from({length:count},(_,i)=>{
      const n=start+i;
      const text=record(o,n);
      const assistant=!child && n%2===1;
      const role=assistant?'assistant':'user';
      return recordToEvents(parseTranscriptRecord({
        type:role,sessionId:engine,uuid:'row-'+n,parentUuid:i?'row-'+(n-1):null,
        ...(child && {agentId:agent,isSidechain:true}),
        message:assistant?{role,id:'msg_'+n,model:'mod-standin',content:[{type:'text',text}]}:{role,content:text},
      }),ctx);
    }).flat();
  }
  return {arm,ask,rows,host,scratch};
}

test('a split page requires one ordered walk through the returned cursors, not a bag of rows',()=>{
  const {arm,ask,rows,host}=fixture('older');
  const finish=arm();
  ask()(rows(24566,30),'cursor-b');
  ask({before:'cursor-b'})(rows(24555,11),'cursor-c');
  ask({before:'cursor-c'})(rows(24530,25));
  expect(finish(host)).toMatchObject({reads:4,result:'observed'});
  expect(finish.proven()).toBe(true);
  for (const flaw of ['disconnected','overlap','gap','stale','id']) {
    const bad=arm();
    const early=ask({before:'cursor-b'});
    ask()(rows(24560,24),'cursor-b');
    const answer=flaw==='stale'?early:ask({before:flaw==='disconnected'?'wrong':'cursor-b'});
    const part=rows(24544,flaw==='overlap'?17:flaw==='gap'?15:16);
    answer(flaw==='id'?part.map(e=>'messageUuid' in e && e.messageUuid==='row-24544'?{...e,messageUuid:'row-24560'}:e):part);
    expect(bad(host).result,flaw).toBe('unknown');
    expect(bad.proven()).toBe(false);
  }
});
