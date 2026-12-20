import { afterEach, expect, test, vi } from 'vitest';
import type { Native } from '../../../e2e/support/rw/native';
import { target } from '../../../e2e/support/rw/terminal';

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
