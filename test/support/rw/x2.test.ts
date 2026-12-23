import { expect, test } from 'vitest';
import { attachControl, fixture, sameSide } from './x2';
import { roster } from './scenarios';
import { Observation } from './observation';
import example from './example.json';

test('a switch is attached or detached by both sides\' word, never by one alone or by its name',async()=>{
  const barrier='1'.repeat(32)+':A/switch:macos/direct/quick#0';
  const armed=async(sub:string|undefined,reader:string|undefined)=>{
    const p=await attachControl({ask:async op=>({id:1,ok:true as const,
      ...(op==='start' ? {version:fixture,generation:1,cwd:'/w',project:'p'} : {reader})}),close:async()=>{}},
      {sminosHome:'/s',userData:'/u',claudeConfigDir:'/u/claude-config',machine:'B',rl10Path:'/u/rl10',member:'m',endpoint:{pid:2,build:'1'.repeat(16)}});
    return (await p.arm(barrier,'engine',null,sub)).reader;
  };
  expect(await armed('old','attached')).toBe('attached');
  expect(await armed(undefined,'detached')).toBe('detached');
  for (const [sub,reader] of [['old','detached'],[undefined,'attached'],['old',undefined],[undefined,undefined]] as const)
    await expect(armed(sub,reader)).rejects.toThrow(/disagree/);
});

test('a kept reader the page then replaced is the attempt\'s failure; a closed one still current is the rig\'s fault',()=>{
  const {collection,trial}=example;
  const cell=roster.find(c=>c.key==='A/switch:macos/direct/quick')!;
  // The page painted the update and the host wrote it, so only the reader says which kind of switch this was.
  const ended=(armed:'attached'|'detached',current:string|null)=>{
    let now=0;
    const o=new Observation(collection,cell,0,()=>now+=50);
    o.start();
    o.mark('warm');
    o.effect('observed',cell.scene.bytes);
    o.mark('current');
    sameSide(o,armed,'old',current);
    const {barrier}=o;
    return o.finish({barrier,clock:'host',owner:'A',result:'observed',reads:1,repeated:0,wireBytes:9000,marks:[['receive',900],['snapshot',904]],
      hops:{endpoint:'real',daemon:'real',bridge:'real',uplink:'real',inbox:'na'}},{...trial.probe,barrier,path:cell.path},'standin');
  };
  expect(ended('attached','old')).toMatchObject({outcome:'ok',violations:[]});
  expect(ended('detached','new')).toMatchObject({outcome:'ok',violations:[]});
  const replaced=ended('attached','new');
  expect(replaced).toMatchObject({outcome:'failed',violations:['gap']});
  expect(replaced.sender.marks.map(m=>m[0])).toEqual(['warm']);
  expect(ended('attached',null)).toMatchObject({outcome:'ok'}); // no reader left: judged with the host's word, elsewhere
  expect(()=>ended('detached','old')).toThrow(/reader/);
});
