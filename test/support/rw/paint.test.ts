import { test, expect } from 'vitest';
import { runInNewContext } from 'node:vm';
import { frameProof, watchContent } from './paint';

test('an opaque dialog can obscure a visible layout box in either sampled frame',async()=>{
  const dialog={};
  const child={};
  let hits:object[]=[];
  const node={
    isConnected:true,checkVisibility:()=>true,contains:(other:object)=>other===child,
    getBoundingClientRect:()=>({left:0,top:0,bottom:10,right:10}),
    ownerDocument:{
      elementFromPoint:()=>hits.shift()??null,
      defaultView:{requestAnimationFrame:(cb:()=>void)=>{cb();return 1;},innerHeight:50,innerWidth:50},
    },
  };
  hits=[child,node];
  expect(await frameProof(node)).toBe(true);
  for (const sequence of [[dialog,node],[node,dialog],[dialog,dialog]]) {
    hits=sequence;
    expect(await frameProof(node)).toBe(false);
  }
});

test('the pre-document guard retains a one-frame leak after it vanishes, even with no composer',()=>{
  const frames:(()=>void)[]=[];
  const events:string[]=[];
  const root={innerText:'authorized'};
  const context={
    requestAnimationFrame:(fn:()=>void)=>frames.push(fn),
    document:{body:root,querySelector:()=>null},
    require:()=>({ipcRenderer:{send:(_channel:string,kind:string)=>events.push(kind)}}),
  };
  runInNewContext(watchContent('private-marker','session'),context);
  frames.shift()!();
  root.innerText='private-marker';
  frames.shift()!();
  root.innerText='cleared';
  frames.shift()?.();
  expect(events).toEqual(['armed','exposed']);
});
