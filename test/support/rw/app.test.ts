import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { isOwnWriter } from '../../../src/engine-host/fs/holders';
import { Normalizer } from '../../../src/engine-host/normalizer';
import { SessionEventSchema, type SessionEvent } from '../../../src/shared/graph/events';
import type { AppSessionId, SessionId } from '../../../src/shared/graph/ids';
import { appReplay, appTrace, delivery, diagnoseStale, feedCoverage, heldEntry, listingFilter, liveMarker, observeResolution,
  record, recovery, replacement, resumedLaunch, streamText, viewProof } from './app';

test('the engine receives exactly the original command, not a rewritten or truncated payload', () => {
  expect(record(7, 23)).toBe('0000000700000023' + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.repeat(9) + 'ABCDE\n');
  expect(streamText(1, 1360)).toBe('0000000100001360');
});

test('stale refusals still expose a new acquisition, and a separately started successor is not charged to the action', () => {
  const old = { launch: 'old', kind: 'launch', at: 1 };
  const next = { launch: 'next', kind: 'launch', at: 2 };
  expect(diagnoseStale([old], [old, next])).toEqual({ acquisitions: 1, deliveries: 0, successorHit: false });
  expect(diagnoseStale([old, next], [old, next])).toEqual({ acquisitions: 0, deliveries: 0, successorHit: false });
  for (const kind of ['stop', 'answer', 'misdirected']) {
    expect(diagnoseStale([old, next], [old, next, { launch: 'next', kind, at: 3 }]))
      .toEqual({ acquisitions: 0, deliveries: 1, successorHit: true });
  }
});

// Exercise the executable installed at the real engine boundary, not a second JS implementation of its protocol.
test('the replay holds the exact request, interrupts active work, and logs launches separately from effects', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rw-b-'));
  const engine: string = randomUUID();
  writeFileSync(join(dir, 'rw-starting'), 'fixture');
  const child = spawn(appReplay(dir), ['--session-id', engine], { cwd: dir, env: { CLAUDE_CONFIG_DIR: dir } });
  const presence = join(dir, 'sessions', child.pid + '.json');
  const exited = new Promise(resolve => child.on('close', resolve));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const normalizer = new Normalizer({ appSessionId:'fixture' as AppSessionId, launchId:'one', sessionId: engine as SessionId });
  let seq = 0;
  const events: SessionEvent[] = [];
  function witness(direction:'in'|'out',frame:unknown) {
    for (const event of normalizer.push({ seq: ++seq, at:new Date().toISOString(), direction, frame })) events.push(SessionEventSchema.parse(event));
  }
  const until = async (type: string) => {
    for (;;) {
      const { value, done } = await lines.next();
      if (done) throw new Error('replay closed early');
      const frame = JSON.parse(value);
      witness('in', frame);
      if (frame.type === type) return frame;
    }
  };
  const send = (data: unknown) => {
    witness('out', data);
    child.stdin.write(JSON.stringify(data) + '\n');
  };
  const user = (content: string) => {
    const uuid = randomUUID();
    send({ type:'user', uuid, message:{ role:'user', content }, parent_tool_use_id:null, origin:{kind:'human'} });
    return uuid;
  };
  try {
    send({ type: 'control_request', request_id: 'init', request: { subtype: 'initialize' } });
    expect((await until('control_response')).response.request_id).toBe('init');
    const first = user('rw seed 7 32');
    await until('result');
    const history = events.filter(e => e.kind === 'assistant.block.complete');
    const registration = JSON.parse(readFileSync(presence, 'utf8'));
    expect(registration).toMatchObject({ pid: child.pid, kind:'interactive', sessionId:engine, name:'fixture', nameSource:'user' });
    expect(isOwnWriter(registration, new Set([child.pid!]))).toBe(true);
    expect(history).toHaveLength(32);
    expect(new Set(history.map(e=>e.messageUuid)).size).toBe(32);
    expect(history.map(e=>e.block.text)).toEqual(Array.from({length:32},(_,i)=>record(7,i)));
    expect(events.find(e=>e.kind==='turn.ended')).toMatchObject({ userMessageUuids:[first] });
    user('rw ask 7');
    const ask = await until('control_request');
    expect(ask.request.input.command).toBe(record(7, 0));
    const answer = (request_id: string) => send({ type: 'control_response', response: { subtype: 'success', request_id, response: { behavior: 'allow' } } });
    answer('rw-permission-99');
    answer(ask.request_id);
    expect((await until('result')).result).toBe('RW settled');
    expect(events.filter(e=>e.kind==='permission.requested')).toHaveLength(1);
    expect(events.filter(e=>e.kind==='permission.resolved')).toHaveLength(1);
    const final = user('rw work');
    await until('stream_event');
    send({ type: 'control_request', request_id: 'stop', request: { subtype: 'interrupt' } });
    expect((await until('control_response')).response.request_id).toBe('stop');
    expect((await until('result')).is_error).toBe(true);
    expect(events.filter(e=>e.kind==='turn.ended').at(-1)).toMatchObject({ userMessageUuids:[final], terminalReason:'aborted_streaming' });
    const { appHost } = await import('./app-host');
    const host = appHost(dir,dir);
    const barrier = 'a'.repeat(32) + ':B/send:local#7';
    await host.arm('fixture',engine,barrier,7,false);
    user(record(7,0));
    expect((await until('result')).result).toBe('RW entered');
    const tape = appTrace(dir, engine);
    expect(delivery(tape,barrier,'entered',tape[0]!.launch).result).toBe('entered');
    const malformed = 'b'.repeat(32) + ':B/send:local#7';
    await host.arm('fixture',engine,malformed,7,false);
    user(record(7,0).trimEnd());
    expect((await until('result')).result).toBe('RW entered');
    const normalized = delivery(await host.trace(engine),malformed,'entered',tape[0]!.launch);
    expect(normalized).toMatchObject({result:'entered',violation:'text-loss'});
    expect(normalized.marks.map(([kind])=>kind)).toEqual(['receive','admit','effect']);
    const damaged = 'c'.repeat(32) + ':B/send:local#7';
    await host.arm('fixture',engine,damaged,7,false);
    user(record(7,0).slice(0,-2));
    expect((await until('result')).result).toBe('RW unexpected input');
    expect(delivery(await host.trace(engine),damaged,'entered',tape[0]!.launch))
      .toMatchObject({marks:[],result:'unknown',violation:'text-loss'});
    expect(tape.filter(e => e.kind === 'launch')).toHaveLength(1);
    expect(tape.filter(e => e.kind === 'answer')).toHaveLength(1);
    expect(tape.filter(e => e.kind === 'misdirected')).toHaveLength(1);
    expect(tape.filter(e => e.kind === 'stop')).toHaveLength(1);
    expect(JSON.stringify(tape)).not.toContain('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
    const fresh = 'd'.repeat(32) + ':B/switch:local#7';
    await host.arm('fixture',engine,fresh,7,true);
    expect(viewProof(await host.trace(engine),fresh,tape[0]!.launch,-1)).toEqual([]);
    user('rw fresh');
    expect((await until('result')).result).toBe('RW current '+fresh);
    expect(viewProof(await host.trace(engine),fresh,tape[0]!.launch,-1)).toHaveLength(2);
    const stream = 'c'.repeat(32) + ':B/stream:local#';
    const triggers = Object.fromEntries(Array.from({length:10}, (_, index) => [1000 + 360*index, stream + index]));
    await host.arm('fixture',engine,stream+'0',0,false,triggers);
    user('rw stream 0');
    await until('stream_event');
    await until('stream_event');
    await expect.poll(async () => (await host.trace(engine)).some(t => t.kind === 'stream-ready')).toBe(true);
    await host.emit(engine);
    await expect(host.emit(engine)).rejects.toThrow();
    expect((await until('stream_event')).event.delta.text).toBe('0000000000000000');
    expect((await until('stream_event')).event.delta.text).toBe('0000000000000001');
  } finally {
    child.stdin.end();
    await exited;
    const gone = !existsSync(presence);
    rmSync(dir, { recursive: true, force: true });
    expect(gone).toBe(true);
  }
});

test('an effect needs a matching attempt, admission and launch; a duplicate is visible', () => {
  const events = ['receive', 'admit', 'entered'].map((kind, i) => ({ kind, at: 42.125 + i * 1.75, launch: 'a', barrier: 'one' }));
  expect(delivery(events, 'one', 'entered', 'a')).toMatchObject({ marks: [['receive', 0], ['admit', 2], ['effect', 4]], result: 'entered' });
  expect(delivery(events, 'two', 'entered', 'a').marks).toEqual([]);
  expect(delivery(events.slice(0, 2), 'one', 'entered', 'a').result).toBe('unknown');
  expect(delivery([events[0], events[2]], 'one', 'entered', 'a').result).toBe('unknown');
  expect(delivery(events, 'one', 'entered', 'b').violation).toBe('wrong-target');
  expect(delivery([...events, ...events], 'one', 'entered', 'a').violation).toBe('duplicate');
});

test('the paired host only arms a matching synthetic app/engine and counts repeated ranges in its own barrier', async () => {
  const { appHost, prepareApp } = await import('./app-host');
  const dir = mkdtempSync(join(tmpdir(), 'rw-b-'));
  const id = randomUUID();
  const engine = randomUUID();
  const barrier = 'a'.repeat(32) + ':B/cold-long:linux/direct/quick#0';
  const host = appHost(dir,dir);
  try {
    await host.start(id);
    writeFileSync(join(dir,engine+'.owner'), id);
    await expect(host.trace('../not-an-engine')).rejects.toThrow();
    await expect(host.arm(randomUUID(), engine, barrier, 0, true)).rejects.toThrow();
    await host.arm(id, engine, barrier, 0, true);
    await expect(host.emit(engine)).rejects.toThrow();
    const requests = [id,id,'another',id].map((appSessionId,index) =>
      JSON.stringify({ t:'req', id:String(index), name:'session.events', input:{appSessionId, afterSeq:index===1 ? 100 : null} }) + '\n');
    // Each IPC line must pass through the real preload unchanged. Writes for
    // the second visible session cannot increase the subject's counters.
    const { nodeArgs } = prepareApp(dir);
    const output = execFileSync(process.execPath, [...nodeArgs, '-e',
      'for (const line of JSON.parse(process.argv[1])) process.stdout.write(line)', JSON.stringify(requests)], {encoding:'utf8'});
    expect(output).toEqual(requests.join(''));
    expect(await host.reads(barrier)).toEqual({reads:3,repeated:1});
  } finally {
    rmSync(dir, {recursive:true,force:true});
  }
});

test('only a single successor launched after confirmation can own this Send', () => {
  const first = {kind:'launch', launch:'before', at:0};
  const next = {kind:'launch', launch:'after', at:10};
  const status = {process:'exited',exit:{reason:'idle'}};
  const good = [first,next];
  expect(resumedLaunch('idle',status,[first],good)).toBe('after');
  expect(resumedLaunch('idle',status,good,good)).toBeUndefined();
  expect(resumedLaunch('stop',status,[first],good)).toBeUndefined();
  expect(resumedLaunch('idle',{...status,process:'ready'},[first],good)).toBeUndefined();
  expect(resumedLaunch('idle',status,[first],[...good,{...next,launch:'again'}])).toBeUndefined();
});

test('a late prefix cannot recover a missed presentation window, including the final marker', () => {
  expect(liveMarker(500,1000,14099)).toBe(true);
  expect(liveMarker(500,1000,14100)).toBe(false);
  expect(liveMarker(500,1000,10499)).toBe(false);
  expect(liveMarker(500,4240,46500)).toBe(false);
});

test('an empty, released, replaced or unpaused queue is not evidence of a hold', () => {
  const entry = {queueId:'q',state:'queued',messageUuid:null,content:'A',createdAt:'2026-01-01'};
  const list = {paused:true,entries:[entry]};
  expect(heldEntry(list,entry)).toBe(true);
  expect(heldEntry({...list,entries:[]},entry)).toBe(false);
  expect(heldEntry({...list,paused:false},entry)).toBe(false);
  for (const bad of [{queueId:'other'},{state:'released'},{messageUuid:'sent'},{content:'B'},{createdAt:'later'}])
    expect(heldEntry({...list,entries:[{...entry,...bad}]},entry)).toBe(false);
});

test('reloaded history is not reconciliation: require the same claim resolved in the successor with no resend', () => {
  const send = {kind:'claim', at:0,launch:'a',barrier:'one',key:'key'};
  const done = {...send,kind:'resolution',at:4};
  expect(recovery([send],[send,done],'one','key',true)).toBe(true);
  expect(recovery([send],[send],'one','key',true)).toBe(false);
  expect(recovery([send],[send,done],'one',null,true)).toBe(false);
  expect(recovery([send],[send,done],'one','wrong',true)).toBe(false);
  expect(recovery([send],[send,done],'one','key',false)).toBe(false);
  expect(recovery([send,done],[send,done],'one','key',true)).toBe(false);
  expect(recovery([send],[send,send,done],'one','key',true)).toBe(false);
});

test('post-wake coverage needs both staged feeds and the specific missing machine', () => {
  const machines = [{ref:'local',local:true},{ref:'b',local:false},{ref:'quiet',local:false}];
  expect(feedCoverage(machines,'b','quiet',['local','b'],'quiet')).toBe(true);
  expect(feedCoverage(machines,'b','quiet',['b'],'quiet')).toBe(false);
  expect(feedCoverage(machines,'b','quiet',['local','b'],'other')).toBe(false);
  expect(feedCoverage(machines,'b','quiet',['local','b','quiet'],'quiet')).toBe(false);
  expect(feedCoverage(machines.slice(0,2),'b','quiet',['local','b'],'quiet')).toBe(false);
  expect(feedCoverage(machines.slice(0,1),null,null,['local'],null)).toBe(true);
});

test('a burst, a replay hit, another cursor or a missing answer without a replacement never prove long recovery', () => {
  const base = {launch:'engine',at:10,barrier:'slot',since:7};
  const miss = {...base,kind:'miss',cursor:81};
  const page = {...base,kind:'page',at:14,index:32799};
  const reader = {seq:81,missing:true,snapshot:true};
  expect(replacement([miss,page],reader,32799)).toBe(true);
  expect(replacement([page],reader,32799)).toBe(false);
  expect(replacement([miss],reader,32799)).toBe(false);
  expect(replacement([miss,page],{...reader,seq:82},32799)).toBe(false);
  expect(replacement([miss,page],{...reader,missing:false},32799)).toBe(false);
  expect(replacement([miss,page],{...reader,snapshot:false},32799)).toBe(false);
  expect(replacement([page,miss],reader,32799)).toBe(false);
  expect(viewProof([page],'slot','engine',32799)).toEqual([['receive',0],['snapshot',7]]);
  expect(viewProof([page],'slot','engine',32768)).toEqual([]);
  expect(viewProof([page],'another','engine',32799)).toEqual([]);
});

test('preload binds successful reads and the remote query result to their actual request on that socket', async () => {
  const {appHost,prepareApp} = await import('./app-host');
  const dir = mkdtempSync(join(tmpdir(), 'rw-b-'));
  const id = randomUUID();
  const engine = randomUUID();
  const host = appHost(dir,dir);
  const barrier = 'a'.repeat(32)+':B/lost-reply:linux/direct/quick#0';
  try {
    writeFileSync(join(dir,engine+'.owner'),id);
    writeFileSync(join(dir,engine+'.trace'),JSON.stringify({kind:'launch',at:0,launch:'engine'})+'\n');
    const {nodeArgs} = prepareApp(dir);
    await host.arm(id,engine,barrier,0,false);
    const op = {opId:'abcdefghabcdefgh',opCreated:'now',name:'session.send',input:{appSessionId:id,content:record(0,0)}};
    const outcome = {ok:true,value:{messageUuid:randomUUID(),disposition:'sent',queueId:'queue'}};
    const frames = [
      {t:'req',id:'1',name:'host.op',input:op},
      {t:'res',id:'1',ok:true,value:{state:'done',result:outcome}},
      {t:'req',id:'2',name:'host.opQuery',input:{opId:op.opId,opCreated:op.opCreated}},
      {t:'res',id:'2',ok:true,value:{state:'done',target:id,name:op.name,outcome}},
      {t:'req',id:'3',name:'session.events',input:{appSessionId:id,afterSeq:80,limit:500}},
      {t:'res',id:'3',ok:true,value:{historyUnavailable:true,events:[]}},
      {t:'req',id:'4',name:'session.events',input:{appSessionId:id,afterSeq:null,limit:null}},
      {t:'res',id:'9',ok:true,value:{events:[{kind:'assistant.block.complete',block:{text:record(0,2)}}]}},
      {t:'res',id:'4',ok:true,value:{events:[{kind:'assistant.block.complete',block:{text:record(0,31)}}]}},
    ];
    const run = (input:unknown[])=>execFileSync(process.execPath,['-e',`
      const {Socket} = require('node:net');
      Socket.prototype.write = () => true;
      require(process.argv[1]);
      const socket = new Socket();
      for (const f of JSON.parse(process.argv[2])) {
        const line = JSON.stringify(f)+'\\n';
        if (f.t === 'req') socket.write(line);
        else {
          socket.emit('data',Buffer.from(line.slice(0,4)));
          socket.emit('data',Buffer.from(line.slice(4)));
        }
      }
    `,nodeArgs[1]!,JSON.stringify(input)]);
    run(frames);
    const events = (await host.trace(engine)).filter(t=>t.barrier===barrier);
    expect(events).toMatchObject([{kind:'claim',key:op.opId},{kind:'resolution',key:op.opId},
      {kind:'miss',cursor:81},{kind:'page',index:31}]);
    expect(JSON.stringify(events)).not.toContain('ABCDE');
    const child = 'b'.repeat(32)+':B/child:local#0';
    await host.arm(id,engine,child,0,false);
    const block = {text:Array.from({length:4},(_,i)=>record(0,i)).join('')};
    run([{t:'req',id:'child',name:'fs.agentEvents',input:{appSessionId:id,agentId:'child'}},
      {t:'res',id:'child',ok:true,value:{events:[{kind:'assistant.block.complete',block}]}}]);
    expect(viewProof(await host.trace(engine),child,'engine',3)).toHaveLength(2);
    const older = 'c'.repeat(32)+':B/older:local#0';
    await host.arm(id,engine,older,0,true);
    expect(JSON.parse(readFileSync(join(dir,'rw-app-watch'),'utf8')).delayOlder).toBe(false);
    const read = (indices:number[],other=false)=>{
      const rows = indices.map(i=>({sessionId:other?'other':engine,agentId:null,messageUuid:String(i),seq:null,
        ...(i%2===0 ? {kind:'user.message',content:record(0,i)} :
          {kind:'assistant.block.complete',block:{type:'text',text:record(0,i)}})}));
      run([{t:'req',id:'read',name:'session.events',input:{appSessionId:id,afterSeq:null,before:'cursor',limit:null}},
        {t:'res',id:'read',ok:true,value:{events:rows}}]);
    };
    const indices = Array.from({length:32},(_,i)=>24544+i);
    const proof = async()=>viewProof(await host.trace(engine),older,'engine',24575);
    read(indices,true);
    read([24574,24572,24575]);
    read(indices.slice(12));
    read(indices.slice(0,11));
    expect(await proof()).toEqual([]);
    read(indices.slice(0,12));
    expect(await proof()).toHaveLength(2);

    // An unarmed read of the exact range makes this a warm-cache run.
    rmSync(join(dir,'rw-app-watch'));
    await host.start(id,0);
    read([24544]);
    await expect(host.arm(id,engine,older,0,true)).rejects.toThrow(/before/);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('the expiry clock reaches only the scratch detached engine owner, not the daemon or other children', async () => {
  const {prepareApp,expireQueue} = await import('./app-host');
  const {roster} = await import('./scenarios');
  const dir = mkdtempSync(join(tmpdir(), 'rw-b-'));
  try {
    const {nodeArgs} = prepareApp(dir,roster.find(c=>c.key==='B/queue-race:local'));
    const createdAt = new Date().toISOString();
    expireQueue(dir,{queueId:'q',createdAt});
    const result = execFileSync(process.execPath,[...nodeArgs,'-e',`
      const {spawn}=require('node:child_process');
      const env = {...process.env,MAWS_ENGINE_HOST_SPAWNER:'mawsd'};
      const child = spawn(process.execPath,['-e','process.stdout.write(String(new Date().getTime()))','--','--detached'],{env,argv0:'maws-supervisor'});
      child.stdout.pipe(process.stdout,{end:false});
      child.on('close',()=>console.log(' '+Date.now()));
    `],{encoding:'utf8'});
    const [owner,daemon]=result.split(' ').map(Number);
    expect(owner-Date.parse(createdAt)).toBeGreaterThanOrEqual(86400000);
    expect(daemon-Date.parse(createdAt)).toBeLessThan(86400000);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('the gap fixture removes only this synthetic launch from replay and restores its journal on audit', async () => {
  const {mkdirSync} = await import('node:fs');
  const {appHost,prepareApp} = await import('./app-host');
  const dir = mkdtempSync(join(tmpdir(), 'rw-b-'));
  const engine=randomUUID(), app=randomUUID(), launch=randomUUID();
  const journal = join(dir,'engine-host','journal',app);
  const file = join(journal,launch+'.jsonl');
  const barrier = 'a'.repeat(32)+':B/long-drop:local#0';
  try {
    mkdirSync(journal,{recursive:true});
    writeFileSync(file,'rows');
    writeFileSync(join(dir,engine+'.owner'),app);
    writeFileSync(join(dir,engine+'.trace'),JSON.stringify({kind:'launch',at:0,launch:'engine'})+'\n');
    const host = appHost(dir,join(dir,'claude-config'));
    const {nodeArgs} = prepareApp(dir);
    execFileSync(process.execPath,[...nodeArgs,'-e','']);
    await host.arm(app,engine,barrier,0,true,undefined,{launchId:launch,seq:80});
    expect(existsSync(file)).toBe(false);
    const armed=()=>JSON.parse(readFileSync(join(dir,'rw-app-watch'),'utf8'));
    expect(armed()).toMatchObject({index:32799,delayOlder:true});
    await host.arm(app,engine,barrier,0,true);
    expect(armed()).toMatchObject({index:24575,delayOlder:false});
    expect(readFileSync(file,'utf8')).toBe('rows');
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('successor witness sees the real query answer, not a history record, reply to a different op or refusal', () => {
  const parse = JSON.parse;
  const reply = {t:'queried',state:'done',opId:'original',outcome:{state:'done',result:{disposition:'sent'}}};
  for (const value of [{...reply,t:'done'},{...reply,state:'refused'},{...reply,opId:'other'},{...reply,outcome:{state:'failed'}},reply]) {
    observeResolution(null,'original');
    try {
      expect(JSON.parse(JSON.stringify(value))).toEqual(value);
    } finally {
      const main = globalThis as {__rwResolution?:()=>boolean};
      expect(main.__rwResolution?.()).toBe(value===reply);
      expect(JSON.parse).toBe(parse);
    }
  }
});

test('sidebar search matches an owned listing beyond the eighth by machine, lane and session', ()=>{
  const rows = Array.from({length:20},(_,i)=>({machine:'fixture',session:'s'+i,lane:i%2?'A':'B',owners:['me'],title:'Repeated title'}));
  const row = rows[18];
  row.title='Session 218';
  rows.unshift({...row,machine:'other',title:'wrong machine'},{...row,owners:[],title:'not an owner'});
  expect(listingFilter(rows,'fixture','me','B','s18')).toBe('Session 218');
  expect(listingFilter(rows,'fixture','me','A','s19')).toBe('Repeated title');
  expect(listingFilter(rows,'fixture','me','A','s18')).toBeUndefined();
  row.title='';
  expect(listingFilter(rows,'fixture','me','B','s18')).toBe('New chat');
});

test('backfill of the released launch is not mistaken for a misdirected wake command',()=>{
  const events = ['receive','admit','entered'].map((kind,at)=>({kind,at,barrier:'wake',launch:'successor'}));
  const old = {kind:'page',at:0,barrier:'wake',launch:'released'};
  expect(delivery([old,...events],'wake','entered','successor').result).toBe('entered');
  expect(delivery([{...old,kind:'receive'},...events],'wake','entered','successor').violation).toBe('wrong-target');
});
