import { test, expect } from 'vitest';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { channel } from 'node:diagnostics_channel';

const probe = createRequire(import.meta.url)('./watch.cjs');
test('only a watch invocation marks the synchronous bridge GET, never ordinary state traffic',()=>{
  const sent:string[]=[];
  class Request {
    method='GET'; path='/events'; socketPath='/fixture';
    setHeader(name:string,value:string) { sent.push(name+':'+value); }
    end() {}
  }
  const off=probe.decorate(Request.prototype);
  try {
    const get=()=>new Request().end();
    get();
    channel('maws.lane-a.watch').runStores({watch:'one'},get);
    get();
    expect(sent).toEqual(['X-MAWS-RW-Watch:one']);
  } finally { off(); }
});

test('a plane on a different window, machine, agent, response watch or subscription cannot prove a page', async()=>{
  const app=new EventEmitter();
  const page={id:1,send(){}};
  const handlers = new Map();
  const ipcMain={handle:(key:string,fn:unknown)=>handlers.set(key,fn)};
  const read=probe.observe({app,ipcMain});
  app.emit('web-contents-created',null,page);
  ipcMain.handle('maws:cmd:laneA.watch',()=>({ok:true,value:{watch:'mine'}}));
  await handlers.get('maws:cmd:laneA.watch')({sender:page},{appSessionId:'s'},'A');
  const emit=(watch:string,sub:string)=>Reflect.apply(page.send,page,['maws:evt:laneA.plane',{watch,appSessionId:'s',messages:[{sub}]},'A']);
  emit('other','one');
  expect(read(1,'s','A',null)).toBeNull();
  emit('mine','two');
  expect(read(1,'s','A',null)).toBe('two');
  expect(read(2,'s','A',null)).toBeNull();
  expect(read(1,'s','B',null)).toBeNull();
  expect(read(1,'s','A','child')).toBeNull();
  emit('mine','next');
  expect(read(1,'s','A',null)).toBe('next');
  Reflect.apply(page.send,page,['maws:evt:laneA.plane',{watch:'mine',appSessionId:'s',reset:true},'A']);
  expect(read(1,'s','A',null)).toBeNull();
});
