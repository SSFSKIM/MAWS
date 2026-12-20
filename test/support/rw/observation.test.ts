import { expect, test } from 'vitest';
import example from './example.json';
import { roster } from './scenarios';
import { Observation } from './observation';

const { collection, key, index, trial } = example;
const cell = roster.find(row => row.key === key)!;
const { probe, executor } = trial;

function send() {
  let time = 500;
  const o = new Observation(collection, cell, index, () => time);
  o.start();
  time += 14;
  o.mark('feedback');
  time += 56;
  o.mark('receipt');
  return { o, advance: (delta:number) => { time += delta; } };
}

test('sender keeps its own origin across reconnect and joins an independently tagged X1 effect', () => {
  const { o, advance } = send();
  advance(24.5);
  o.mark('displayed');
  o.effect('entered', 0);
  advance(5.5);
  expect(o.finish(executor, probe, 'real')).toEqual({...trial,end:95});
  expect(() => o.finish({...executor, barrier:'old'}, probe, 'real')).toThrow(/barrier/);
  expect(() => o.finish(executor, {...probe, barrier:'old'}, 'real')).toThrow(/barrier/);
});

test('no effect from an ACK, no use of late host evidence as an observation, stalls counted once', () => {
  const { o, advance } = send();
  advance(3500);
  const failed = o.finish(executor, probe, 'real');
  expect(failed.outcome).not.toBe('ok');
  expect(failed.sender.result).toBe('unknown');
  expect(failed.sender.interventions.stalls).toBe(1);
  expect(failed.sender.marks.map(m => m[0])).toEqual(['feedback','receipt']);
  expect(() => o.start()).toThrow();
});

test('missing host evidence cannot become a completed action even with a painted result', () => {
  const { o } = send();
  o.mark('displayed');
  o.effect('entered', 0);
  const pending = {...executor, result:'unknown', marks:executor.marks.slice(0,2)};
  const failed = o.finish(pending, probe, 'real');
  expect(failed.outcome).not.toBe('ok');
  expect(failed.sender.marks.at(-1)?.[0]).toBe('receipt');
  expect(failed.violations).toContain('false-state');
});

test('do not report sender progress on a callback without real visible feedback', () => {
  const o = new Observation(collection,cell,index);
  o.start();
  o.mark('callback');
  expect(() => o.mark('receipt')).toThrow();
  expect(o.finish(executor,probe,'real').outcome).not.toBe('ok');
});

import { record, windowRows, newEntry } from './observation';

test('a repeated Send marker cannot match the seed, a duplicate, another launch row, or a partial page', () => {
  const row = (j:number) => ({id:'r'+j,text:record(4,j).slice(0,-1)});
  const seed = Array.from({length:32},(_,i) => row(i));
  expect(windowRows(seed,4,31)).toBe(true);
  expect(windowRows(seed.slice(1),4,31)).toBe(false);
  expect(windowRows([...seed.slice(0,8),row(6),...seed.slice(9)],4,31)).toBe(false);
  const matched = {...row(0),id:'next'};
  expect(newEntry(seed,4)).toBe(false);
  expect(newEntry([row(31),matched],4)).toBe(true);
  expect(newEntry([row(31),row(0)],4,seed.map(r=>r.id))).toBe(false);
  expect(newEntry([row(31),matched,{...matched,id:'again'}],4)).toBe(false);
});

test('actual trigger snapshots calibration and wire origin once, including across restart', () => {
  let runs=0;
  const o = new Observation(collection,cell,index);
  o.onStart(()=>runs++);
  expect(runs).toBe(0);
  o.start();
  expect(runs).toBe(1);
  expect(()=>o.start()).toThrow();
  expect(runs).toBe(1);
});

test('train delay includes scheduled trigger lateness but excludes the post-paint final audit', () => {
  let now = 10200;
  const lane = roster.find(c=>c.key==='A/stream:local')!;
  const o = new Observation(collection,lane,0,()=>now);
  o.startAt(10000);
  now+=50;
  o.mark('latest');
  o.effect('observed',16);
  now+=65_000;
  const t = o.finish({
    ...executor,barrier:o.barrier,marks:[['receive',0],['snapshot',1]],result:'observed',
    hops:{endpoint:'na',daemon:'na',bridge:'real',uplink:'na',inbox:'na'},
  },{barrier:o.barrier,path:'local',rtt:[],ageMs:0},'na');
  expect(t.outcome).toBe('ok');
  expect(t.end).toBe(250);
  expect(t.sender.marks).toEqual([['latest',250]]);
});

test('freeze the meter once at the last foreground mark, before later verification or pressure drain', () => {
  let t = 0;
  const calls:number[] = [];
  const o = new Observation(collection,cell,index,()=>t);
  o.onEnd(()=>calls.push(t));
  o.start();
  o.mark('feedback');
  t = 50;
  o.mark('receipt');
  expect(calls).toEqual([]);
  t = 78;
  o.mark('displayed');
  t = 765;
  o.stop();
  expect(calls).toEqual([78]);
});

test('evidence of a missing displayed page cannot retain an unpriced partial mark',()=>{
  const cold = roster.find(c=>c.key==='A/cold-small:local')!;
  const o = new Observation(collection,cold,index);
  o.start();
  o.mark('cold');
  o.fail();
  const result=o.finish({...executor,barrier:o.barrier,marks:[['receive',0],['snapshot',0]],result:'observed',
    hops:{endpoint:'na',daemon:'na',bridge:'real',uplink:'na',inbox:'na'}},
    {barrier:o.barrier,path:'local',ageMs:0,rtt:[]},'na');
  expect(result.outcome).toBe('failed');
  expect(result.sender.marks).toEqual([]);
});

import { reconciled } from './observation';
test('a new sender must resolve its unique original key, not just reload history or resend',()=>{
  const key={writer:'local',seq:7};
  const record={key,state:'entered',uuid:'row'};
  expect(reconciled([key],[record],true)).toBe(true);
  expect(reconciled([key],[],true)).toBe(false);
  expect(reconciled([key],[record],false)).toBe(false);
  expect(reconciled([], [record],true)).toBe(false);
  expect(reconciled([key],[{...record,state:'submitted'}],true)).toBe(false);
  expect(reconciled([key],[{...record,key:{...key,seq:9}}],true)).toBe(false);
  expect(reconciled([key],[record,{...record,key:{...key,seq:9}}],true)).toBe(false);
});

test('an unwitnessed page loses only the suffix, not a corroborated long-gap current snapshot',()=>{
  const lane=roster.find(c=>c.key==='A/long-drop:local')!;
  let t=0;
  const o=new Observation(collection,lane,0,()=>t);
  o.start();
  o.mark('readable');
  t=25;
  o.mark('current');
  o.effect('observed',8192);
  t=55;
  o.mark('page');
  o.unproven('page');
  const result=o.finish({...executor,barrier:o.barrier,marks:[['receive',0],['snapshot',1]],result:'observed',
    hops:{endpoint:'na',daemon:'na',bridge:'real',uplink:'na',inbox:'na'}},
    {barrier:o.barrier,path:'local',ageMs:0,rtt:[]},'na');
  expect(result.outcome).toBe('failed');
  expect(result.sender.marks).toEqual([['readable',0],['current',25]]);
  expect(result.executor.marks).toEqual([['receive',0],['snapshot',1]]);
});

test('a written stream marker is not presented when the installed probe saw no matching page',()=>{
  const lane=roster.find(c=>c.key==='A/stream:local')!;
  const o=new Observation(collection,lane,0);
  o.start();
  o.mark('latest');
  o.effect('observed',16);
  o.unproven('latest');
  const result=o.finish({...executor,barrier:o.barrier,marks:[['receive',0],['snapshot',0]],result:'observed',
    hops:{endpoint:'na',daemon:'na',bridge:'real',uplink:'na',inbox:'na'}},
    {barrier:o.barrier,path:'local',ageMs:0,rtt:[]},'na');
  expect(result.outcome).toBe('failed');
  expect(result.sender.marks).toEqual([]);
  expect(result.sender.result).toBe('unknown');
  expect(result.executor.result).toBe('observed');
});
