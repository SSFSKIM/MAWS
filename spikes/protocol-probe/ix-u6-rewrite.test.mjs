// The transcript index's U-6 (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, "Empirical unknowns", U-6;
// the probe scenarios/pass3/ix-u6-rewrite.mjs): what its record holds, read from the record alone. The record is made by
// one run on a VM made for probes (VM.md), a paid engine run made on the owner's word (2026-12-22); without it every test
// here that reads it is skipped. The findings file (findings-ix-u6-rewrite.txt) states the answer, and a test pins it. The probe's instrument, its emulated reader and its row comparison, is tested now on
// a scratch file, so the paid run does not depend on an untried one.
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {appendFileSync,existsSync,mkdtempSync,readFileSync,renameSync,rmSync,truncateSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {answerOf,compare,reader,snapshot} from './ix-u6-facts.mjs';

const dir=new URL('./fixtures/uxwave/',import.meta.url);
const RECORD=new URL('ix-u6-rewrite.json',dir);
const SKIP=existsSync(RECORD)?false:'U-6\'s record is not made yet: its probe is a paid engine run, made on the owner\'s word';
const record=SKIP?null:JSON.parse(readFileSync(RECORD,'utf8'));
const journal=launch=>readFileSync(new URL(`ix-u6-rewrite-${launch}.jsonl`,dir),'utf8');
const PHASES=['t1','t2','rewind','t3','interrupt','compact','t4','resume','t5'];
const OBSERVED=['label','launch','ms','present','ino','size','lines','unparsed','sameInode','sizeDelta','added','changed','removed','events'];

test('ix-u6: the record is of the tested engine, both launches and every phase, with the reader polling throughout, and holds no line\'s text',{skip:SKIP},()=>{
 assert.equal(record.engineVersion,'2.1.337'); // src/engine-host/engine-compat.ts TESTED_ENGINE_VERSION
 assert.deepEqual(record.launches.map(l=>l.launch),['l1','l2']);
 assert.deepEqual(record.phases.map(p=>p.label),PHASES);
 for(const p of record.phases)assert.deepEqual(Object.keys(p),OBSERVED,p.label); // sizes, inodes, counts, uuids and offsets only
 assert.ok(record.polls>record.phases.reduce((ms,p)=>ms+p.ms,0)/record.pollMs/4,'the reader polled through the run');
 for(const launch of ['l1','l2']){
  const text=journal(launch);
  assert.ok(!text.includes('sk-ant-'),launch);
  const rows=text.trim().split('\n').map(l=>JSON.parse(l));
  assert.equal(rows.find(r=>r.frame.event==='provenance').frame.engineVersion,'2.1.337',launch);
 }
});

test('ix-u6: each operation took place: the rewind was answered, the long reply streamed before its interrupt, and /compact wrote a boundary',{skip:SKIP},()=>{
 assert.deepEqual([record.requests.rewind.subtype,record.requests.rewind.rewound],['success',true]);
 assert.equal(record.requests.interrupt.streamedFirst,true);
 assert.equal(record.requests.compact.boundary,true);
});

test('ix-u6: the answer the record carries is the one its observations give',{skip:SKIP},()=>{
 assert.deepEqual(record.answer,answerOf(record));
});

test('ix-u6: the two ways of looking agree: rows changed or gone under the same inode, the file no smaller, were a rewrite or a shrink the reader saw',{skip:SKIP},()=>{
 for(const p of record.phases){
  if(!(p.present&&p.sameInode===true&&p.sizeDelta>=0&&p.changed.length+p.removed.length>0))continue;
  assert.ok(p.events.some(e=>e.kind==='rewritten-below-cursor'||e.kind==='shrunk'),p.label);
 }
});

// findings-ix-u6-rewrite.txt's verdict
test('ix-u6: 2.1.337 only appended: one inode, a larger file after every phase, and nothing below the cursor or under a uuid changed',{skip:SKIP},()=>{
 assert.deepEqual(record.answer,{
  rewrittenBelowCursorSameInode:false,phasesRewritingBelowCursor:[],phasesReplacing:[],phasesShrinking:[],
  phasesChangingRowsInPlace:[],rowRewrittenUnderItsUuid:false,
 });
 assert.equal(new Set(record.phases.map(p=>p.ino)).size,1);
 for(const p of record.phases)assert.ok(p.sizeDelta>0&&p.removed.length===0,p.label);
});

const scratch=mkdtempSync(join(tmpdir(),'ix-u6-reader-'));
after(()=>rmSync(scratch,{recursive:true,force:true}));
const line=(uuid,text)=>`${JSON.stringify({type:'user',uuid,message:{content:text}})}\n`;

test('ix-u6\'s instrument: the reader tells an append from a rewrite below its cursor, a shrink and a replacement, and the comparison names the rows',()=>{
 const file=join(scratch,'t.jsonl');
 writeFileSync(file,line('u1','one')+line('u2','two'));
 const watch=reader(file,0);
 const phase=(label,act)=>{watch.state.phase=label;const before=snapshot(file);act();watch.poll();return {label,...compare(before,snapshot(file)),events:watch.state.events.filter(e=>e.phase===label)};};
 const phases=[
  phase('read',()=>{}),
  phase('append',()=>appendFileSync(file,line('u3','three'))),
  // the same inode, no smaller: a row's line changed in place, and the next row's line moved
  phase('in-place',()=>writeFileSync(file,line('u1','ONE')+line('u2','two')+line('u3','three')+line('u4','four'))),
  phase('shrink',()=>truncateSync(file,line('u1','ONE').length)),
  phase('replace',()=>{writeFileSync(join(scratch,'next'),line('u1','ONE')+line('u5','five'));renameSync(join(scratch,'next'),file);}),
 ];
 watch.stop();
 assert.deepEqual(phases.map(p=>p.events.map(e=>e.kind)),[[],[],['rewritten-below-cursor'],['shrunk'],['replaced']]);
 assert.equal(phases[2].events[0].firstDifference,line('u1','').length-4); // the offset of the first changed byte, no text
 assert.deepEqual([phases[1].added,phases[1].changed,phases[1].sameInode],[1,[],true]);
 assert.deepEqual([phases[2].changed.map(r=>r.uuid),phases[2].removed,phases[2].sameInode,phases[2].sizeDelta>=0],[['u1'],[],true,true]);
 assert.deepEqual(phases[3].removed.map(r=>r.uuid),['u2','u3','u4']);
 assert.deepEqual([phases[4].sameInode,phases[4].removed.map(r=>r.uuid)],[false,[]]);
 assert.deepEqual(answerOf({phases}),{
  rewrittenBelowCursorSameInode:true,phasesRewritingBelowCursor:['in-place'],phasesReplacing:['replace'],phasesShrinking:['shrink'],
  phasesChangingRowsInPlace:['in-place'],rowRewrittenUnderItsUuid:true,
 });
});
