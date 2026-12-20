import { expect, test } from 'vitest';
import { peerSlot, schedule, slot } from './collection';
import { localTrial } from './peer-local';
import example from './example.json';

const {collection}=example;
const s=peerSlot(collection,'peer/stop:local',3);
const barrier=collection+':peer/stop:local#3';
const trial={
  outcome:'ok',end:15,violations:[],
  sender:{...example.trial.sender,barrier,clock:'peer',start:'invoke',result:'stopped',marks:[['reported',15]],
    hops:{window:'na',route:'na'}},
  executor:{...example.trial.executor,barrier,owner:'peer',result:'stopped',
    hops:{endpoint:'na',daemon:'real',bridge:'na',inbox:'na',uplink:'na'}},
  probe:{barrier,path:'local',ageMs:0,rtt:[]},
};

function rig(result:unknown=trial,ready=barrier) {
  const order:string[]=[];
  return {order,async ask(op:string,input:Record<string,unknown>={}) {
    order.push(op);
    expect(input.barrier).toBe(barrier);
    if (op==='arm') return {ok:true,id:1,barrier:ready,ready:true,version:'rw-x2.2'};
    if (op!=='trigger') throw new Error('unexpected control');
    return {ok:true,id:2,trial:result};
  },async close(){order.push('close');},async admit(){order.push('admit');},endLoad(){order.push('end');}};
}

test('peer schedule rotates matched controls and never claims a Mac peer/open',()=>{
  const work=schedule('peer');
  expect(work.filter(x=>x.key.endsWith(':local'))).toHaveLength(400);
  expect(work).toHaveLength(1520);
  for(const row of work) expect(peerSlot(collection,row.key,row.ordinal).cell.sender).toBe('peer');
  const first=(i:number)=>work.find(x=>x.ordinal===i && x.key.startsWith('peer/stop:'))?.key;
  expect(first(0)).not.toBe(first(1));
});

test('admit after ready, preserve the peer clock and end sampling before cleanup',async()=>{
  const r=rig();
  expect(await localTrial(s,r)).toEqual(trial);
  expect(r.order).toEqual(['arm','admit','trigger','end','close']);
});

test('a stale arm or failed admission cannot act; a failed observation is still evidence',async()=>{
  const stale=rig(trial,barrier+'0');
  await expect(localTrial(s,stale)).rejects.toThrow();
  expect(stale.order).toEqual(['arm','close']);
  const refused=rig();
  await expect(localTrial(s,{...refused,admit:async()=>{throw new Error('busy');}})).rejects.toThrow('busy');
  expect(refused.order).toEqual(['arm','close']);
  const lost={...trial,outcome:'failed',sender:{...trial.sender,result:'unknown',marks:[]}};
  expect(await localTrial(s,rig(lost))).toEqual(lost);
});

test('a peer control cannot impersonate the remote path, a Mac action or a real daemon',async()=>{
  for(const wrong of [slot(collection,'peer/open:local',3),peerSlot(collection,'peer/stop:linux/relay/quick',3)]) {
    const r=rig();
    await expect(localTrial(wrong,r)).rejects.toThrow();
    expect(r.order).toEqual(['close']);
  }
  for(const bad of [
    {...trial,executor:{...trial.executor,hops:{...trial.executor.hops,daemon:'standin'}}},
    {...trial,executor:{...trial.executor,barrier:barrier+'0'}},
    {...trial,diagnostics:{arbitrary:'not publishable'}},
  ]) {
    const r=rig(bad);
    await expect(localTrial(s,r)).rejects.toThrow();
    expect(r.order).toEqual(['arm','admit','trigger','end','close']);
  }
});
