import { afterEach, expect, test, vi } from 'vitest';
import type { Native } from '../../../e2e/support/rw/native';
import { target, olderWindow } from '../../../e2e/support/rw/terminal';

const seat={engine:'engine',project:'project',cwd:'/fixture',alias:'seat'};
const ref='abcdef0123456789';
const evaluate=<T,A>(fn:(arg:A)=>T,arg:A)=>fn(arg);
const page={evaluate,async waitForFunction<T,A>(fn:(arg:A)=>T,arg:A) {
  // Playwright checks truthiness before awaiting the result: a Promise
  // ends this loop even when the IPC reply eventually says 'not listed'.
  const answer=evaluate(fn,arg);
  if (!answer) throw new Error('synchronous predicate');
  return {jsonValue:()=>answer};
}};
afterEach(()=>vi.unstubAllGlobals());

test('terminal discovery waits for the real local holder, not just the first asynchronous reply',async()=>{
  let attempts=0;
  vi.stubGlobal('window',{maws:{invoke:async (name:string)=>{
    if (name==='machine.identity') return {ok:true,value:{ref}};
    if (name!=='session.list') throw new Error('do not open a page to find its record');
    const row={engineSessionId:seat.engine,appId:'local',holder:{kind:attempts>=2?'terminal':'none'}};
    return {ok:true,value:{sessions:attempts++===0 ? [] : [row]}};
  }}});
  const local={app:{page},scene:null} as unknown as Native;
  await expect(target(local,seat,32)).resolves.toMatchObject({id:'local',address:ref+'/local'});
  expect(attempts).toBe(3);
});

test('a remote terminal waits for signed ownership of this exact seat',async()=>{
  let attempts=0;
  vi.stubGlobal('window',{maws:{invoke:async (name:string)=>{
    if (name!=='org.rows') throw new Error('unexpected request');
    const row={machine:ref,lane:'A',session:seat.engine,owners:[++attempts===1?'other':'member']};
    return {ok:true,value:{rows:[row]}};
  }}});
  const remote={app:{page},scene:{b:{ref},member:'member'}} as unknown as Native;
  await expect(target(remote,seat,32)).resolves.toMatchObject({id:seat.engine,address:ref+'/'+seat.engine});
  expect(attempts).toBe(2);
});

import { olderEnd, record } from './observation';

test('older navigation yields to real wheel input on every prepend and brackets both ends of a split window',async()=>{
  let frames=0, wheels=0, prepends=0;
  const frame=(fn:()=>void)=>{
    if (++frames>300) throw new Error('no wheel-driven progress');
    fn();
    return 0;
  };
  vi.stubGlobal('requestAnimationFrame',frame);
  let start=olderEnd+197;
  let offset=6000;
  const item=(i:number)=>{
    const top=(i-start)*100-offset;
    const node={
      textContent:record(0,i).trim(),isConnected:true,checkVisibility:()=>true,
      getBoundingClientRect:()=>({top,bottom:top+100,left:0,right:900,height:100}),
      ownerDocument:{defaultView:{innerWidth:900,innerHeight:600,requestAnimationFrame:frame},elementFromPoint:()=>node},
    };
    return node;
  };
  // In particular, the third top will have the *last* marker in view,
  // but the preceding 28 rows are still on another page.
  const root={
    get scrollTop(){return offset;},
    set scrollTop(value:number){if (Number.isFinite(value)) throw new Error('programmatic scroll cannot cancel a native anchor hold');},
    get scrollHeight(){return (32768-start)*100;},
    clientHeight:600,getBoundingClientRect:()=>({top:0,bottom:600,height:600}),
    querySelectorAll:()=>Array.from({length:7},(_,i)=>item(start+Math.floor(offset/100)+i)),
  };
  const row={waitFor:async()=>{},evaluate:(f:(node:unknown)=>unknown)=>f(item(olderEnd))};
  const list={
    hover:async()=>{},locator:()=>({filter:()=>({last:()=>row})}),
    evaluate:(fn:(node:unknown,arg:unknown)=>unknown,arg:unknown)=>fn(root,arg),
  };
  const fake={
    locator:()=>({locator:()=>({first:()=>list})}),
    mouse:{wheel:async(_:number,delta:number)=>{
      wheels++;
      if (wheels>90) throw new Error('unbounded wheel loop');
      offset=Math.min(root.scrollHeight-root.clientHeight,Math.max(0,offset+delta));
      if (offset===0) {
        // Real paging restores the previous anchor back below the new page.
        start-=100;
        offset=10000;
        prepends++;
      }
    }},
  };
  await olderWindow(fake as unknown as Parameters<typeof olderWindow>[0],0);
  expect(prepends).toBeGreaterThanOrEqual(3);
  expect(start).toBeLessThanOrEqual(olderEnd-31);
  expect(item(olderEnd).getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
  expect(item(olderEnd).getBoundingClientRect().bottom).toBeLessThanOrEqual(root.clientHeight);
});
