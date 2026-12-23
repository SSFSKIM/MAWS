import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect, afterEach } from 'vitest';
import { record, type Executor } from './observation';
import { createBackfillContext, recordToEvents } from '../../../src/engine-host/fs/backfill';
import type { SessionId, AgentId } from '../../../src/shared/graph/ids';
import { parseTranscriptRecord } from '../../../src/shared/wire/transcript';
import { prepareApp } from './app-host';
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

test('local older requires a complete ordered 32-row witness, retaining real bridge and read costs',()=>{
  const {arm,ask,rows,host}=fixture('older');
  const finish=arm();
  const page=rows(24440,150);
  ask()(page);
  ask({before:'second-cursor'})(page);
  ask()(rows(32704,32));
  const report=finish(host);
  expect(report).toMatchObject({...host,marks:[['receive',0],['snapshot',expect.any(Number)]],
    result:'observed',reads:4,repeated:1});
  expect(report.marks[1][1]).toBeGreaterThanOrEqual(0);
});

test('no credit for an anchor alone, an out-of-order range, duplicate identities or the wrong generation',()=>{
  const {arm,ask,rows,host}=fixture('older');
  const finish=arm();
  ask()(rows(32704,32));
  ask()(rows(24575,1));
  ask()(rows(24544,32).reverse());
  ask()(rows(24544,32).map(r=>({...r,messageUuid:'same'})));
  ask()(rows(24544,32,4));
  ask()(rows(24544,32).map(r=>({...r,sessionId:'other'})));
  ask({appSessionId:'other'})(rows(24544,32));
  ask({before:undefined})(rows(24544,32));
  const report=finish(host);
  expect(report.result).not.toBe('observed');
  expect(report.marks.some(([name])=>name==='snapshot')).toBe(false);
});

test('search correlates successful replies to the requesting arm, not merely a text hit',()=>{
  const {arm,ask,rows,host}=fixture('search');
  const early=ask();
  const finish=arm();
  early(rows(0,32));
  ask({seek:'row-8'})(rows(0,32));
  ask()(rows(8,32));
  const late=ask();
  expect(finish(host).result).toBe('unknown');
  const next=arm();
  late(rows(0,32));
  expect(next(host).result).toBe('unknown');
  const final=arm();
  ask({seek:'row-7'})(rows(0,32));
  expect(final(host).result).toBe('observed');
});

test('child requires the exact child disk page, never a session lifecycle answer or unrelated child',()=>{
  const {arm,ask,rows,host}=fixture('child');
  const finish=arm();
  ask({},'session.events')(rows(0,4));
  ask({agentId:'other'})(rows(0,4));
  ask()(rows(0,4).map(row=>({...row,agentId:null})));
  ask()(rows(1,3));
  expect(finish(host).result).toBe('unknown');
  const next=arm();
  ask()(rows(0,4));
  expect(next(host)).toMatchObject({result:'observed',reads:2,repeated:0,wireBytes:921});
});

test('a page cannot upgrade failed or skipped bridge proof, or borrow another ordinal',()=>{
  const {arm,ask,rows,host}=fixture('search');
  for (const invalid of [{...host,result:'failed'},{...host,hops:{...host.hops,bridge:'skipped' as const}}]) {
    const finish=arm();
    ask()(rows(0,32));
    expect(finish(invalid).result).not.toBe('observed');
  }
  const finish=arm();
  ask()(rows(0,32));
  expect(()=>finish({...host,barrier:host.barrier.replace('#3','#4')})).toThrow();
});

test('the app preload correlates fragmented successful replies with the requesting socket and id',()=>{
  const {scratch,arm,host,rows}=fixture('search');
  const {nodeArgs}=prepareApp(scratch,undefined,join(__dirname,'disk.cjs'));
  const finish=arm();
  const request={t:'req',id:'read',name:'session.events',input:{appSessionId:app,before:'older',afterSeq:null,limit:null}};
  const value={events:rows(6,3),complete:true,lastSeq:0};
  // Exercise the real preload, with the Socket's actual I/O replaced in memory.
  execFileSync(process.execPath,[...nodeArgs,'-e',`
    const {Socket}=require('node:net');
    const socket=new Socket();
    socket._write=(_data,_enc,done)=>done();
    socket.write(process.argv[1]+'\\n');
    const value=JSON.parse(process.argv[2]);
    for (const id of ['other','read']) {
      const reply=JSON.stringify({t:'res',ok:true,id,value})+'\\n';
      socket.emit('data',Buffer.from(reply.slice(0,5)));
      socket.emit('data',Buffer.from(reply.slice(5)));
    }
  `,JSON.stringify(request),JSON.stringify(value)]);
  expect(finish(host)).toMatchObject({result:'observed',reads:2,repeated:0});
});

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

test('a long drop keeps the original current snapshot, but bills page success only after the new arm',()=>{
  const {arm,ask,rows,host}=fixture('long-drop');
  const current:Executor={...host,result:'observed',marks:[['receive',0],['snapshot',300]]};
  const early=ask();
  const missing=arm();
  early(rows(24544,32));
  ask({before:undefined})(rows(24544,32));
  expect(missing(current)).toEqual(current);
  expect(missing.proven()).toBe(false);
  const success=arm();
  expect(success.proven()).toBe(false);
  ask()(rows(24544,32));
  expect(success(current)).toEqual({...current,reads:2});
  expect(success.proven()).toBe(true);
  const noCurrent=arm();
  ask()(rows(24544,32));
  expect(noCurrent(host)).toEqual({...host,reads:2});
  expect(noCurrent.proven()).toBe(false);
});
