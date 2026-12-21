import { channel } from 'node:diagnostics_channel';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { afterEach, expect, test, vi } from 'vitest';
import { PeerRelayPool } from '../../src/endpoint/peer-relay';
import { NativeRoute } from '../support/rw/route';
import { startPeerRpcMeter, type RpcObserver } from '../support/rw/peer-rpc-meter';

const req = createRequire(import.meta.url);
const fixture = {bundle:'/scratch/out/main',hub:'http://127.0.0.1:1234',ref:'fixtureMachine1234',socket:'/scratch/peer'};
const opts = {host:'127.0.0.1',port:1234,path:'/machine/peer/'+fixture.ref,
  headers:{Upgrade:'websocket'},createConnection:() => undefined};
const barrier = (scene:string) => '0'.repeat(32)+':peer/'+scene+':macos/relay/quick#0';
const entry = fixture.bundle+'/mawsd.js';

vi.mock('ws', () => ({
  WebSocket: class extends EventEmitter {
    static OPEN = 1;
    readyState = 1;
    constructor(url:URL) {
      super();
      if (metered) req('../support/rw/paired-preload.cjs').dial({...opts,path:url.pathname},false);
      queueMicrotask(() => this.emit('message','{"t":"presence","online":true}',false));
    }
    terminate() { this.emit('close'); }
    close() { this.terminate(); }
  },
}));
vi.mock('org-protocol', async (original) => ({
  ...await original<typeof import('org-protocol')>(),
  connectPeerChannel: async () => transport,
}));

const cleanup: (() => void)[] = [];
let metered=false;
afterEach(() => {
  for (const f of cleanup.splice(0).reverse()) f();
  metered=false;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

let transport: EventEmitter & {send:ReturnType<typeof vi.fn>};
function subject(launch = entry, ready = fixture.ref) {
  const argv=process.argv;
  process.argv=['node',launch,'run','--private'];
  cleanup.push(()=>{ process.argv=argv; });
  vi.stubEnv('MAWS_E2E','1');
  vi.stubEnv('MAWS_E2E_PEER_METER','1');
  const route = new NativeRoute('macos/relay/quick');
  // Synthetic ingress on the real route counters. No network.
  const ingress = route as unknown as {generation:number;sent:number;received:number};
  const pool = new PeerRelayPool();
  cleanup.push(() => pool.closeAll('closed'));
  transport = Object.assign(new EventEmitter(),{
    onClose(fn:()=>void) { transport.on('close',fn); },
    close() { transport.emit('close'); },
    onMessage(fn:()=>void) {
      transport.on('message',fn);
      queueMicrotask(()=>transport.emit('message',{t:'peer-ready',ref:ready,stateVersion:1,capabilities:['peer-rpc']}));
    },
    send:vi.fn(async () => {
      ingress.sent++;
      setTimeout(()=>{ ingress.received++; transport.emit('message',{t:'pong'}); },41);
    }),
  });
  const target = {ref:fixture.ref,hub:{hub:fixture.hub,credentials:{}}} as Parameters<PeerRelayPool['use']>[0];
  const call = (wait=Promise.resolve()) => pool.use(target,
    {signal:new AbortController().signal,deadlineMs:Date.now()+30_000},async () => {
      ingress.generation ||= 1;
      ingress.sent+=10;
      await wait;
      ingress.received+=12;
    });
  return {route,call};
}

function observe(config=fixture):RpcObserver {
  const observer = req('../support/rw/peer-rpc-preload.cjs').start(config);
  metered=true;
  cleanup.push(()=>{ try { observer.end(); } catch { /* an invalid slot is already closed */ } });
  return observer;
}

test.each(['off','packaged','not-private'])('no production diagnostics: %s',async reason=>{
  const s = subject(reason==='packaged'?'/app.asar/out/main/mawsd.js':entry);
  if (reason==='off') vi.stubEnv('MAWS_E2E_PEER_METER',undefined);
  if (reason==='not-private') process.argv[3]='--unit';
  const events = channel('maws.rw.peer-rpc');
  const seen = vi.fn();
  events.subscribe(seen);
  try {
    await s.call();
    expect(seen).not.toHaveBeenCalled();
    expect(transport.send).not.toHaveBeenCalled();
  } finally { events.unsubscribe(seen); }
});

test('only the bound daemon websocket dial takes the shaper; no app, RL1, or ordinary HTTP request',()=>{
  subject();
  const dial=req('../support/rw/paired-preload.cjs').dial;
  observe();
  for (const path of ['/machine/socket','/api/machines/'+fixture.ref+'/socket'])
    expect(dial({...opts,path},false).createConnection).toBe(opts.createConnection);
  expect(dial({...opts,headers:{}},false).createConnection).toBe(opts.createConnection);
  expect(dial(opts,false).createConnection).not.toBe(opts.createConnection);
});

test.each([{path:opts.path+'?other'},{host:'other.invalid'},{port:1235},{path:'/machine/peer/wrong'}])(
  'a different peer dial poisons the slot: %j',delta=>{
    subject();
    const observer=observe();
    expect(()=>req('../support/rw/paired-preload.cjs').dial({...opts,...delta},false)).toThrow();
    expect(()=>observer.read()).toThrow();
  });

test('five application pongs precede busy work; overlap is witnessed on pool entry, not after the queue',async()=>{
  vi.useFakeTimers();
  const {route,call}=subject();
  const observer=observe();
  const meter=startPeerRpcMeter(route,barrier('busy-stop'),observer);
  await call();
  const measuring=meter.calibrate();
  await vi.advanceTimersByTimeAsync(205);
  await measuring;
  expect(transport.send.mock.calls).toEqual(Array.from({length:5},()=>[{t:'ping'}]));
  let release!:()=>void;
  const blocked=call(new Promise<void>(ok=>{ release=ok; }));
  expect(meter.read()).toEqual({barrier:barrier('busy-stop'),path:route.path,rtt:[41,41,41,41,41],ageMs:205});
  const foreground=call();
  expect(observer.read()).toEqual({ready:true,idle:false,calls:3,overlap:true,entryGapMs:0});
  release();
  await Promise.all([foreground,blocked]);
  expect(await meter.end()).toEqual({wireBytes:34,calls:3,overlap:true,entryGapMs:0});
});

test.each(['duplicate','timeout','close','competing RPC','second probe'])('reject and poison a probe on %s',async cause=>{
  vi.useFakeTimers();
  const {call}=subject();
  const observer=observe();
  await call();
  if (cause==='timeout') transport.send.mockResolvedValueOnce(undefined);
  const failed=expect(observer.ping()).rejects.toThrow();
  if (cause==='close') transport.emit('close');
  if (cause==='duplicate') {
    transport.emit('message',{t:'pong'});
    transport.emit('message',{t:'pong'});
  }
  if (cause==='timeout') await vi.advanceTimersByTimeAsync(15_000);
  if (cause==='competing RPC') await call();
  if (cause==='second probe') await expect(observer.ping()).rejects.toThrow();
  await failed;
  expect(()=>observer.read()).toThrow();
});

test('wrong peer-ready cannot expose a ping',async()=>{
  const {call}=subject(entry,'anotherMachine123');
  const observer=observe();
  await expect(call()).rejects.toThrow('peer-ready');
  await expect(observer.ping()).rejects.toThrow();
  expect(transport.send).not.toHaveBeenCalled();
});

test('cold subject has no probes, and must open exactly one new generation',async()=>{
  const {route,call}=subject();
  const meter=startPeerRpcMeter(route,barrier('spawn'),observe());
  expect(meter.read()).toBeNull();
  await call();
  expect(await meter.end()).toEqual({wireBytes:22,calls:1,overlap:false});
  expect(transport.send).not.toHaveBeenCalled();
});

test('TLS keeps the original host and verification settings; a redial invalidates this slot',()=>{
  subject();
  const observer=observe({...fixture,hub:'https://stage.invalid'});
  const tls=vi.spyOn(req('node:tls'),'connect').mockImplementation(()=>undefined);
  const dial=req('../support/rw/paired-preload.cjs').dial;
  const request={...opts,host:'stage.invalid',port:443};
  const bound=dial(request,true);
  expect(bound.headers).toBe(opts.headers);
  bound.createConnection({rejectUnauthorized:true});
  expect(tls).toHaveBeenCalledExactlyOnceWith({rejectUnauthorized:true,path:fixture.socket,servername:'stage.invalid'});
  expect(()=>dial(request,true)).toThrow();
  expect(()=>observer.read()).toThrow();
});

test.each(['control','expired','no overlap','unrelated call','generation change'])('warm meter: %s',async cause=>{
  vi.useFakeTimers();
  const {route,call}=subject();
  const control=cause==='control';
  const meter=startPeerRpcMeter(route,barrier(control?'spawn':cause==='no overlap'?'busy-query':'stop'),observe());
  await call();
  const measuring=meter.calibrate();
  await vi.advanceTimersByTimeAsync(205);
  await measuring;
  if (cause==='expired') {
    await vi.advanceTimersByTimeAsync(59_900);
    expect(()=>meter.read()).toThrow();
    return;
  }
  if (cause==='no overlap') await call();
  expect(meter.read()?.rtt).toHaveLength(5);
  if (control) {
    expect(await meter.end()).toEqual({wireBytes:0,calls:1,overlap:false});
    return;
  }
  await call();
  if (cause==='unrelated call') await call();
  if (cause==='generation change') (route as unknown as {generation:number}).generation++;
  await expect(meter.end()).rejects.toThrow();
});

async function warm(scene='stop') {
  vi.useFakeTimers();
  const {route,call}=subject();
  const meter=startPeerRpcMeter(route,barrier(scene),observe());
  await call();
  const measuring=meter.calibrate();
  await vi.advanceTimersByTimeAsync(205);
  await measuring;
  return {route,call,meter};
}

test('measure the full entry gap for the controller to compare against actual gate start',async()=>{
  const {call,meter}=await warm('busy-query');
  let release!:()=>void;
  const blocked=call(new Promise<void>(ok=>{ release=ok; }));
  await vi.advanceTimersByTimeAsync(2400);
  meter.read();
  const foreground=call();
  release();
  await Promise.all([foreground,blocked]);
  expect(await meter.end({outcome:'failed',retries:0})).toMatchObject({overlap:true,entryGapMs:2400});
});

test('preserve the foreground overlap when recovery runs after the busy gate',async()=>{
  const {call,meter}=await warm('busy-stop');
  let release!:()=>void;
  const blocked=call(new Promise<void>(ok=>{ release=ok; }));
  await vi.advanceTimersByTimeAsync(1999);
  meter.read();
  const foreground=call();
  release();
  await Promise.all([foreground,blocked]);
  await call();
  expect(await meter.end({outcome:'failed',retries:1})).toEqual({wireBytes:56,calls:4,overlap:true,entryGapMs:1999});
});

test.each(['failed','ok'])('retain one-way wire after foreground closure only on failure (%s)',async outcome=>{
  const {call,meter,route}=await warm();
  meter.read();
  await expect(call(Promise.reject(new Error('no answer')))).rejects.toThrow('no answer');
  (route as unknown as {generation:number}).generation++;
  const result=meter.end({outcome,retries:0});
  if (outcome==='failed') expect(await result).toEqual({wireBytes:10,calls:2,overlap:false});
  else await expect(result).rejects.toThrow();
});

test.each([0,1,2])('same-target redial counts only within the failed sender retry budget (%i)',async retries=>{
  const {call,meter,route}=await warm();
  meter.read();
  await expect(call(Promise.reject(new Error('no answer')))).rejects.toThrow('no answer');
  transport.removeAllListeners();
  await call();
  (route as unknown as {generation:number}).generation+=2;
  const result=meter.end({outcome:'timeout',retries});
  if (!retries) await expect(result).rejects.toThrow();
  else expect(await result).toEqual({wireBytes:32,calls:3,overlap:false});
});

test.each(['missing invocation','missing traffic','preflight closure','unrelated call','unverified success'])(
  'failure accounting cannot excuse %s',async cause=>{
    const {call,meter,route}=await warm();
    if (cause==='preflight closure') transport.emit('close');
    meter.read();
    if (cause==='preflight closure') await expect(call()).rejects.toThrow();
    else if (cause!=='missing invocation') await call();
    if (cause==='missing traffic') {
      const ingress=route as unknown as {sent:number;received:number};
      ingress.sent-=10;
      ingress.received-=12;
    }
    if (cause==='unrelated call' || cause==='unverified success') await call();
    await expect(meter.end({outcome:cause==='unverified success'?'ok':'failed',retries:cause==='unverified success'?2:0})).rejects.toThrow();
  });

test('a failed cold dial before peer-ready can count, but missing daemon instrumentation cannot',async()=>{
  const {call,route}=subject(entry,'anotherMachine123');
  const meter=startPeerRpcMeter(route,barrier('spawn'),observe());
  expect(meter.read()).toBeNull();
  await expect(call()).rejects.toThrow('peer-ready');
  // Only handshake traffic; the application exchange was never reached.
  Object.assign(route,{generation:2,sent:32,received:6});
  expect(await meter.end({outcome:'failed',retries:0})).toEqual({wireBytes:38,calls:1,overlap:false});

  const noMeter=startPeerRpcMeter(route,barrier('spawn'),observe());
  Object.assign(route,{generation:0});
  noMeter.read();
  Object.assign(route,{generation:2,sent:64,received:12});
  await expect(noMeter.end({outcome:'failed',retries:0})).rejects.toThrow();
});

test('verified recovery on the calibrated session counts both exchanges',async()=>{
  const {call,meter}=await warm();
  meter.read();
  await call();
  await call();
  expect(await meter.end({outcome:'ok',retries:1})).toEqual({wireBytes:44,calls:3,overlap:false});
});
