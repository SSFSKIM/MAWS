// The runner of the two-Mac check, on a clock of its own: which slots it starts, and why it stops.
import { expect, test } from 'vitest';
import { runSlots, timeLimit } from './run-slots';

const slotMinutes=17;
const work=Array.from({length:6},(_,ordinal)=>({key:'A/send:macos/direct/quick',ordinal}));

type End=Partial<Awaited<ReturnType<Parameters<typeof runSlots>[1]['run']>>>;
/** A call over six slots on a clock of its own: 3 minutes a slot, and the Mac's load as `load` has it. */
async function call(minutes:number,ends:End[],{load=()=>0,sweeps=[],slot=slotMinutes}:{load?:(now:number)=>number;sweeps?:{ended?:string[];left?:string[]}[];slot?:number}={}) {
  let now=0;
  const ran:string[]=[], said:string[]=[];
  let swept=0;
  const outcome=await runSlots(work,{minutes,slot,now:()=>now,say:line=>{ said.push(line); },
    load:()=>load(now),sleep:async ms=>{ now+=ms; },
    clear:async()=>({ended:[],left:[],...sweeps[swept++]}),
    run:async item=>{
      ran.push(item.key);
      now+=3*60_000;
      return {line:item.key,fault:false,refused:false,load:false,cleanup:false,...ends[ran.length-1]};
    }});
  return {...outcome,ran:ran.length,said,now,swept};
}
const fault={fault:true}, loaded={load:true};

test('no slot starts that the time left cannot finish, and only a harness fault is counted', async () => {
  const short=await call(slotMinutes+4,[]);
  expect(short).toMatchObject({faults:0,exit:0,ran:2});
  expect(short.said.at(-1)).toMatch(/time limit.*4/);
  expect(await call(600,[{},fault])).toMatchObject({faults:1,exit:1,ran:6});
  // Two in a row are the rig's, and each one uses up its slot.
  const twice=await call(600,[fault,{},fault,fault]);
  expect(twice).toMatchObject({faults:3,exit:1,ran:4});
  expect(twice.said.at(-1)).toMatch(/two harness faults in a row.*2/);
  // Refused before its claim: every later slot would be, and none has been used up.
  expect(await call(600,[{},{fault:true,refused:true}])).toMatchObject({faults:1,exit:1,ran:2});
});

test('a call says why it stopped, on its last slot too, and holds back only the time its own slots may take', async () => {
  expect((await call(600,[{},{},fault])).stop).toBeUndefined(); // gone through, one fault and all
  expect(await call(slotMinutes+4,[])).toMatchObject({ran:2,stop:timeLimit});
  expect(await call(slotMinutes+4,[],{slot:8})).toMatchObject({ran:5,stop:timeLimit});
  expect(await call(600,[{},{},{},{},{},{cleanup:true}])).toMatchObject({exit:1,ran:6,stop:expect.stringMatching(/cleanup failed/)});
  expect(await call(600,[{},{},{},{},fault,fault])).toMatchObject({exit:1,ran:6,stop:expect.stringMatching(/two harness faults/)});
  expect(await call(600,[],{sweeps:[{},{},{},{},{},{},{left:['7 zsh /tmp/mrb-abc123']}]})).toMatchObject({exit:1,ran:6,stop:expect.stringMatching(/still running/)});
  expect(await call(600,[{fault:true,refused:true}])).toMatchObject({exit:1,ran:1,stop:'refused'});
});

test('a loaded Mac is waited out before a slot is claimed, for as long as the call could still finish one', async () => {
  const minute=60_000;
  const waited=await call(60,[],{load:now=>now<10*minute ? 9 : 1});
  expect(waited).toMatchObject({faults:0,exit:0,ran:6,now:(10+6*3)*minute});
  expect(waited.said.filter(line=>/waiting for quiet: load 9/.test(line))).toHaveLength(1);
  // It never comes: no slot is used up, and the call does not end as if its rounds were done.
  const never=await call(60,[],{load:()=>9});
  expect(never).toMatchObject({faults:0,exit:3,ran:0});
  expect(never.now).toBeLessThanOrEqual((60-slotMinutes)*minute);
  expect(never.said.at(-1)).toMatch(/stopped: the Mac stayed loaded.*6 slots/);
});

test('two slots in a row lost to load end the call, and a load void is no answer to a harness fault', async () => {
  const twice=await call(600,[{},loaded,{},loaded,loaded]);
  expect(twice).toMatchObject({faults:0,exit:3,ran:5});
  expect(twice.said.at(-1)).toMatch(/stopped: the Mac was too loaded for two slots in a row; 1 slot/);
  expect(await call(600,[fault,loaded,fault])).toMatchObject({faults:2,exit:1,ran:3});
  expect(await call(600,[loaded,fault,loaded])).toMatchObject({faults:1,exit:3,ran:3});
});

test('no slot starts beside what another left running, and a failed cleanup ends the call', async () => {
  // Asked before the first slot, for a call that was killed, and after each one.
  expect(await call(600,[])).toMatchObject({exit:0,ran:6,swept:7});
  const ended=await call(600,[],{sweeps:[{},{ended:['12 mawsd /tmp/mrb-abc123']}]});
  expect(ended).toMatchObject({exit:0,ran:6});
  expect(ended.said).toContain('ended what the last slot left running: 12 mawsd /tmp/mrb-abc123');
  const resumed=await call(600,[],{sweeps:[{left:['12 mawsd /tmp/mrb-abc123']}]});
  expect(resumed).toMatchObject({faults:0,exit:1,ran:0});
  expect(resumed.said.at(-1)).toMatch(/stopped: still running from the last slot: 12 mawsd.*6 slots/);
  expect(await call(600,[],{sweeps:[{},{},{left:['7 zsh /tmp/mrb-abc123']}]})).toMatchObject({exit:1,ran:2});
  const unclean=await call(600,[{},{cleanup:true}]);
  expect(unclean).toMatchObject({faults:0,exit:1,ran:2,swept:3});
  expect(unclean.said.at(-1)).toMatch(/stopped: .*cleanup failed.*4 slots/);
});
