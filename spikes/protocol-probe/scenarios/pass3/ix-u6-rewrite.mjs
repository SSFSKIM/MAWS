// The transcript index's U-6 (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, "Empirical unknowns", U-6;
// M1a): does the pinned engine ever rewrite a transcript below a reader's cursor, under the same inode, without the file
// getting smaller? B-8's fingerprint guards that case; this says whether it happens. And does it ever write a record's
// line again under its own uuid (B-9's lost set)?
//
// One session, launched as MAWS launches it (uxwave-common-arrivals.mjs), through the operations that could rewrite its
// transcript, then resumed once. Beside it a reader is emulated as the chain follower reads: every POLL_MS it stats the
// file and, while the inode is the same and the size not smaller than its cursor, hashes the bytes below its cursor; a
// hash that moved is a rewrite below the cursor (`rewritten-below-cursor`), another inode a replacement, a smaller size a
// shrink. At each operation's end the file is also compared row by row with the last one: rows whose uuid stayed and
// whose line changed, and rows that went. The operations (each a phase of the record):
//   l1 (a new session): t1 and t2, two one-word turns; rewind, `rewind_conversation` to t2's prompt as MAWS's
//   session.rewind sends it (src/engine-host/rewind.ts); t3; interrupt, a long answer interrupted once its first text
//   streams (a partial reply the engine may drop); compact, `/compact`; t4.
//   l2 (`--resume` of it): resume, the launch alone (what a resume writes before any prompt); t5.
// The record (fixtures/uxwave/ix-u6-rewrite.json) holds sizes, inodes, hashes, counts and uuids only, never a line's
// text; the harness's journals beside it hold the wire as every probe's do. ix-u6-rewrite.test.mjs reads the record.
// Run on a VM made for probes, never on a machine a person works on (VM.md):
//   ./vm-run.sh --engine 2.1.337 --prefix ixu6 --out /tmp/ixu6-fixtures run run-pass3.mjs ix-u6-rewrite
import {mawsLaunch,turn,prompt,idle,waitFor,delay,cost,FIXTURES,ENGINE_VERSION} from './uxwave-common-arrivals.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';
import {answerOf,compare,reader,snapshot} from '../../ix-u6-facts.mjs';

const TAG='ix-u6-rewrite';
const POLL_MS=25;
const SPEND='0.50'; // each launch's cap (--max-budget-usd)
const SPEC='docs/doperpowers/specs/2026-12-12-transcript-index-design.md';

export default async()=>{
 const record={probe:'transcript index U-6',spec:SPEC,engineVersion:ENGINE_VERSION,model:'haiku',pollMs:POLL_MS,launches:[],phases:[],requests:{}};
 let watch=null,last=null,transcriptFile=null;
 const phase=async(label,launch,fn)=>{
  watch.state.phase=label;
  const startedAt=Date.now();
  await fn();
  await delay(1000);watch.poll(); // what the operation wrote last is read before the phase closes
  const now=snapshot(transcriptFile);
  record.phases.push({label,launch,ms:Date.now()-startedAt,...compare(last??{present:false},now),events:watch.state.events.filter(e=>e.phase===label)});
  last=now;
 };
 const {sessionId,cwd}=await mawsLaunch(`${TAG}-l1`,{model:'haiku',spendCap:SPEND,provenance:{probe:record.probe,spec:SPEC,launch:'l1'}},async(p,{transcript})=>{
  transcriptFile=transcript;watch=reader(transcript,POLL_MS);
  let t2=null;
  await phase('t1','l1',async()=>{await turn(p,'Reply with only the word ONE.');await idle(p,60000,2000);});
  await phase('t2','l1',async()=>{t2=await turn(p,'Reply with only the word TWO.');await idle(p,60000,2000);});
  await phase('rewind','l1',async()=>{
   const reply=await p.request('rewind_conversation',{target_message_uuid:t2.uuid,last_seen_user_message_uuid:t2.uuid,interrupt_if_running:false},15000).catch(e=>({error:e.message}));
   record.requests.rewind={subtype:reply.subtype??null,rewound:reply.response?.rewound??null,error:reply.error??null};
   await delay(2000);
  });
  await phase('t3','l1',async()=>{await turn(p,'Reply with only the word THREE.');await idle(p,60000,2000);});
  await phase('interrupt','l1',async()=>{
   const s=prompt(p,'Write the numbers from one to three hundred in words, one per line, and nothing else.');
   const streaming=await waitFor(p,f=>f.type==='stream_event'&&f.event?.type==='content_block_delta',{after:s.seq,timeout:60000});
   const reply=await p.request('interrupt',{},15000).catch(e=>({error:e.message}));
   record.requests.interrupt={streamedFirst:streaming!==null,subtype:reply.subtype??null,error:reply.error??null};
   await waitFor(p,f=>f.type==='result',{after:s.seq,timeout:60000});await idle(p,60000,2000);
  });
  await phase('compact','l1',async()=>{const r=await turn(p,'/compact',300000);record.requests.compact={result:r.result?.frame?.subtype??null,boundary:p.frames.some(x=>x.seq>r.seq&&x.frame.type==='system'&&x.frame.subtype==='compact_boundary')};await idle(p,90000,3000);});
  await phase('t4','l1',async()=>{await turn(p,'Reply with only the word FOUR.');await idle(p,60000,2000);});
  record.launches.push({launch:'l1',cost:cost(p)});
 });
 await mawsLaunch(`${TAG}-l2`,{model:'haiku',spendCap:SPEND,resume:sessionId,cwd,provenance:{probe:record.probe,spec:SPEC,launch:'l2'}},async p=>{
  await phase('resume','l2',async()=>{await delay(3000);});
  await phase('t5','l2',async()=>{await turn(p,'Reply with only the word FIVE.');await idle(p,60000,2000);});
  record.launches.push({launch:'l2',cost:cost(p)});
 });
 watch.stop();
 record.polls=watch.state.polls;
 record.answer=answerOf(record);
 mkdirSync(FIXTURES,{recursive:true});
 writeFileSync(FIXTURES+TAG+'.json',JSON.stringify(record,null,1)+'\n');
 console.log(TAG,JSON.stringify(record.answer));
};
