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

test('end retires a page before or after the invoke reply; a reset does not',async()=>{
  const app=new EventEmitter(),page={id:2,send(){}},handlers=new Map();
  const ipcMain={handle:(name:string,fn:unknown)=>handlers.set(name,fn)};
  const read=probe.observe({app,ipcMain});
  app.emit('web-contents-created',null,page);
  let watch='early';
  const send=(data:object)=>Reflect.apply(page.send,page,['maws:evt:laneA.plane',{watch,appSessionId:'s',...data},'A']);
  ipcMain.handle('maws:cmd:laneA.watch',()=>{
    if (watch==='early') send({ended:'gone'});
    return {ok:true,value:{watch}};
  });
  const open=()=>handlers.get('maws:cmd:laneA.watch')({sender:page},{appSessionId:'s'},'A');
  await open();
  expect(read(2,'s','A',null,true)).toBe(true);
  watch='later';
  await open();
  send({reset:true});
  expect(read(2,'s','A',null,true)).toBe(false);
  send({messages:[{sub:'replacement'},{sub:null}]});
  expect(read(2,'s','A',null)).toBe('replacement');
  send({ended:'gone'});
  expect(read(2,'s','A',null,true)).toBe(true);
});

test('only the pinned private daemon of the scratch main inherits the watch observer on replacement',()=>{
  const entry='/build/out/main/mawsd.js',userData='/scratch/profile';
  const opts={argv0:'mawsd',env:{MAWS_USER_DATA:userData,MAWS_E2E:'1'}};
  const args=['--disable-sigusr1',entry,'run','--private','--dir',userData+'/mawsd'];
  const child:{spawn:(binary:string,args:string[],options:unknown)=>string[]}={spawn:(_,argv)=>argv};
  probe.replacements(child,{entry,userData,executable:'/node',preload:'/watch.cjs'});
  expect(child.spawn('/node',args,opts)).toEqual(['--disable-sigusr1','--require','/watch.cjs',...args.slice(1)]);
  expect(child.spawn('/node',args,{...opts,argv0:'maws-supervisor'})).toBe(args);
  expect(child.spawn('/node',args,{...opts,env:{...opts.env,MAWS_E2E:'0'}})).toBe(args);
  expect(child.spawn('/node',args,{...opts,env:{...opts.env,MAWS_USER_DATA:'/other'}})).toBe(args);
  const unrelated=args.map(x=>x===entry ? '/other/mawsd.js':x);
  expect(child.spawn('/node',unrelated,opts)).toBe(unrelated);
});
