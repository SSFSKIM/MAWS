import { mkdtempSync,rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test,expect } from 'vitest';
import { schedule, save, slot, opened } from './collection';
import { roster } from './scenarios';
import example from './example.json';

test('rotate paths, schedule faults twice and only start each stream once', () => {
  const work = schedule();
  const count = (key:string) => work.filter(r=>r.key===key).map(r=>r.ordinal);
  expect(count('A/stream:macos/relay/quick')).toEqual([0,10,20,30]);
  expect(count('A/cut-before:local')).toEqual([0,1]);
  expect(count('peer/open:local')).toHaveLength(40);
  expect(count('peer/deliver:local')).toHaveLength(0);
  const first = (n:number) => work.find(r=>r.key.startsWith('B/send:') && r.ordinal===n);
  expect(first(0)?.key).not.toEqual(first(1)?.key);
  expect(work.length).toBe(roster.filter(c=>c.sender==='mac').reduce((sum,c) =>
    sum+(c.scene.id.endsWith('/stream') ? c.count/10 : c.count),0));
});

test('a failed attempt cannot be erased by resuming or by an unrelated barrier', () => {
  const path = mkdtempSync(join(tmpdir(),'rw-'));
  try {
    const {collection,key,trial}=example;
    const s=slot(collection,key,0);
    expect(opened(path,s)).toBe(false);
    expect(()=>save(path,s,[{...trial,extra:'private'}])).toThrow();
    expect(()=>save(path,slot(collection,key,1),[trial])).toThrow();
    save(path,s,[{...trial,outcome:'failed'}]);
    expect(opened(path,s)).toBe(true);
    expect(()=>save(path,s,[trial])).toThrow();
    expect(()=>slot(collection,'A/stream:local',1)).toThrow();
    expect(()=>slot(collection,'peer/wake:local',0)).toThrow();
    expect(()=>slot(collection,'A/send:local',40)).toThrow();
  } finally { rmSync(path,{recursive:true,force:true}); }
});
