// The probe's rerun command (qsheet-c9-reprobe.mjs; doperpowers docs/doperpowers/plans/2026-12-06-question-sheet-c9-
// sminos.md, §S9 "The rerun", M4's last "Proves"), run as a process on a copy of the committed records of both halves:
// the intact copy is the proved build's line; a fact changed is not the same; a terminal cell missing or recorded
// on another build is not valid, whatever the wire's half holds. Then judgeQc9 itself: each decider held to its own act
// (the task review of 2026-12-06). Last, 2.1.346's compaction, which carries a read as a reference to its path: a pass, and a recording
// so carried is not.
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readdirSync,copyFileSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {judgeQc9} from './qsheet-c9-facts.mjs';

const HERE=fileURLToPath(new URL('.',import.meta.url));
const RECORDS=join(HERE,'fixtures/qsheet');
const scratch=[];
after(()=>{for(const d of scratch)rmSync(d,{recursive:true,force:true});});
function copy(){
 const d=mkdtempSync(join(tmpdir(),'qc9-reprobe-test-'));scratch.push(d);
 for(const f of readdirSync(RECORDS))if(/^qsheet-c9-.*\.(jsonl|ndjson)$/.test(f))copyFileSync(join(RECORDS,f),join(d,f));
 return d;
}
// A record's rows, and its notes: the wire's journal keeps its notes in `frame` (direction meta), the terminal's are its rows.
const rowsOf=(dir,file)=>readFileSync(join(dir,file),'utf8').trim().split('\n').map(l=>JSON.parse(l));
const noteOf=(file,r)=>file.endsWith('.jsonl')?(r.direction==='meta'?r.frame:null):r;
function save(dir,file,rows){rows.forEach((r,i)=>{r.seq=i+1;});writeFileSync(join(dir,file),rows.map(r=>JSON.stringify(r)).join('\n')+'\n');}
function edit(dir,file,fn){const rows=rowsOf(dir,file);for(const r of rows){const n=noteOf(file,r);if(n)fn(n);}save(dir,file,rows);}
const act=(dir,file,label,fn)=>{let hit=0;edit(dir,file,n=>{if(n.event==='qc9_act'&&n.spec.label===label){fn(n);hit++;}});assert.equal(hit,1,label);};
function reprobe(dir,...extra){
 const r=spawnSync(process.execPath,[join(HERE,'qsheet-c9-reprobe.mjs'),'--records',dir,...extra],{encoding:'utf8'});
 const lines=r.stdout.trim().split('\n');
 assert.equal(lines.length,1,`one line on stdout:\n${r.stdout}\n${r.stderr}`);
 return {status:r.status,line:JSON.parse(lines[0]),stderr:r.stderr};
}
const PROVED_LINE={build:'2.1.337',builtAt:'2026-12-04T04:46:11Z',valid:true,authorization:'no',provenance:'pass',compaction:'pass',compactionCarries:{wire:'contents',terminal:'contents'},addDirAtLaunch:{wire:null,terminal:null},same:true};
const notValid=(x,why)=>{assert.equal(x.line.valid,false,why);assert.equal(x.line.same,false,why);assert.notEqual(x.status,0,why);assert.match(x.stderr,why);};
const judge=d=>judgeQc9(d,{legacy:true});
// Valid and not the same, for the fact named.
const differs=(j,why)=>{assert.deepEqual(j.invalid,[]);assert.equal(j.line.same,false);assert.ok(j.differs.some(m=>why.test(m)),`${why} among:\n${j.differs.join('\n')}`);};

// ---------------------------------------------------------------- the command (M4's "Proves")
test('the rerun on the committed records of both halves prints the proved build\'s line and exits 0',()=>{
 const d=copy();
 for(const extra of [[],['--build','2.1.337']]){const x=reprobe(d,'--legacy',...extra);assert.deepEqual(x.line,PROVED_LINE,x.stderr);assert.equal(x.status,0);}
});
test('the rerun with one fact changed is valid and not the same, and exits non-zero',()=>{
 // the terminal half: the settings PreToolUse hook now runs for an MP4's call
 const t=copy();
 act(t,'qsheet-c9-t-auth.ndjson','auth ptlog mp4: call, recording',n=>{n.related.preToolUse=[{at:n.record.callEndedAt,file_path:n.spec.path,tool_use_id:n.related.ownCalls[0].tool_use_id,denied:false}];});
 let x=reprobe(t,'--legacy');
 assert.deepEqual([x.line.valid,x.line.same,x.line.authorization],[true,false,'no']);assert.notEqual(x.status,0);
 assert.match(x.stderr,/not the same: qsheet-c9-t-auth\.ndjson: ptlog mp4: the settings PreToolUse hook does not run/);
 // the wire half: a recording's name in the request after the compaction
 const w=copy();
 edit(w,'qsheet-c9-compact.jsonl',n=>{if(n.event==='qc9_compact'&&n.which.startsWith('after the plugin'))n.next.needles['cp-rec']=['…cp-rec.mp4…'];});
 x=reprobe(w,'--legacy');
 assert.deepEqual([x.line.valid,x.line.same,x.line.compaction],[true,false,'no']);assert.notEqual(x.status,0);
});
test('the rerun with a terminal cell missing is not valid',()=>{
 const d=copy();rmSync(join(d,'qsheet-c9-t-wd-bypass.ndjson'));
 notValid(reprobe(d,'--legacy'),/qsheet-c9-t-wd-bypass\.ndjson: absent/);
});
test('the rerun with a terminal cell recorded on another build, or asked for another build, is not valid',()=>{
 const d=copy();
 edit(d,'qsheet-c9-t-compact.ndjson',n=>{if(n.event==='provenance')n.engineVersion='2.1.338';if(n.event==='qc9_mods')n.loaded.probe.version.version='2.1.338';});
 notValid(reprobe(d,'--legacy'),/qsheet-c9-t-compact\.ndjson: recorded on engine 2\.1\.338, session 2\.1\.338/);
 notValid(reprobe(copy(),'--legacy','--build','2.1.338'),/recorded on engine 2\.1\.337, session 2\.1\.337 built [^,]+, not 2\.1\.338/);
});

test('each decider against its own act: the guard\'s link log for another call, a check\'s denial not what it answered, the deny rule\'s recording',()=>{
 const f='qsheet-c9-auth.jsonl';
 const g=copy();act(g,f,'auth gcall mp4: call, recording',n=>{n.related.guardCalls[0].tool_use_id='toolu_plugin_another_call';});
 differs(judge(g),/qsheet-c9-auth\.jsonl: gcall mp4: the recording's check allows; the guard's link denies the recording's own call/);
 const k=copy();act(k,f,'auth gchk mp4: check, recording',n=>{n.record.check.reason='QC9GUARD: the check denies another file';});
 differs(judge(k),/qsheet-c9-auth\.jsonl: gchk mp4: the guard's check denies the recording and that denial is the check's answer/);
 const r=copy();act(r,f,'auth ruledeny mp4: call, recording',n=>{n.record.callRaw={result:{type:'text'},text:'1\tread after all\n2\t'};});
 differs(judge(r),/qsheet-c9-auth\.jsonl: ruledeny mp4: the deny rule denies the recording's check; the recording's own call is Read's refusal/);
});

// ---------------------------------------------------------------- a read carried as a reference (2.1.346)
// CI-opt's round of 2026-12-14 on engine 2.1.346 (built 2026-12-11T11:58:12Z) read compaction invalid: the engine no
// longer re-attaches a read file's contents after a compaction, it names the path in a note ("was read or changed before
// this conversation was summarized") and keeps a `compact_file_reference` attachment. Its two compaction records,
// trimmed to the rows the judge reads of them, are in fixtures/qsheet/qsheet-c9-reprobe-2.1.346/; here they stand in
// for the committed compaction cells, in both halves, the rest of the run being M0's.
const R346=join(RECORDS,'qsheet-c9-reprobe-2.1.346');
const COMPACT={wire:['qsheet-c9-compact.jsonl','compact-wire.ndjson'],terminal:['qsheet-c9-t-compact.ndjson','compact-terminal.ndjson']};
const C2='after the plugin\'s calls of cp-plugin.txt and the three recordings';
function with346(){
 const d=copy();
 for(const [file,trimmed] of Object.values(COMPACT)){
  const got=rowsOf(R346,trimmed),one=e=>{const x=got.filter(n=>n.event===e);assert.ok(x.length>0,e);return x;};
  const compacts=Object.fromEntries(one('qc9_compact').map(n=>[n.which,n]));
  edit(d,file,n=>{
   if(n.event==='qc9_model_read')n.path=one('qc9_model_read')[0].path;
   if(n.event==='qc9_act'&&n.spec.label==='compact: the plugin reads a text')n.spec.path=one('qc9_act')[0].spec.path;
   if(n.event==='qc9_compact'){const x=compacts[n.which];n.summaryRequests=x.summaryRequests;n.next=x.next;if(x.compactResult)n.compactResult=x.compactResult;}
   if(n.event==='qc9_transcript_attachments')n.rows=one('qc9_transcript_attachments')[0].rows;
  });
 }
 return d;
}
// The 2.1.346 run's root in a half, and an edit of one compaction's search or of the transcript's rows.
const rootOf=(d,half)=>rowsOf(d,COMPACT[half][0]).map(r=>noteOf(COMPACT[half][0],r)).find(n=>n?.event==='qc9_model_read').path.replace(/\/work\/cp-model\.txt$/,'');
const search=(d,half,which,fn)=>edit(d,COMPACT[half][0],n=>{if(n.event==='qc9_compact'&&n.which===which)fn(n.next.needles);});
const transcript=(d,half,fn)=>edit(d,COMPACT[half][0],n=>{if(n.event==='qc9_transcript_attachments')fn(n.rows);});
const afterSecond=rows=>rows.findLastIndex(r=>r.subtype==='compact_boundary')+1;
const LINE346={...PROVED_LINE,compactionCarries:{wire:'reference',terminal:'reference'}};

test('2.1.346: a compaction that carries the reads as references to their paths is a pass, and the line says so',()=>{
 const d=with346();
 const j=judge(d);assert.deepEqual(j.invalid,[]);assert.deepEqual(j.differs,[]);assert.deepEqual(j.line,LINE346);
 for(const half of ['wire','terminal'])assert.deepEqual(j.facts.filter(f=>f.half===half&&f.cell==='compact').map(f=>[f.name,f.ok]),[
  ['the plugin\'s readable text is carried after the compaction, as its contents or as a reference naming its path',true],
  ['the request after the compaction holds nothing of the three recordings: no name, path or bytes',true],
  ['no attachment after the compaction names a recording, as its contents or as a reference',true],
  ['the plugin\'s calls of the three recordings are Read\'s refusals',true]]);
 const x=reprobe(d,'--legacy');assert.deepEqual(x.line,LINE346,x.stderr);assert.equal(x.status,0);
});
test('2.1.346: a recording carried as a reference fails the cell, named in the request or in an attachment',()=>{
 // the wire: the engine's note names a recording in the request after the compaction
 const w=with346(),wr=rootOf(w,'wire');
 // the block as the request's JSON holds it, as 2.1.346 writes it for a text
 const note=p=>JSON.stringify({type:'text',text:`<system-reminder>\nNote: the file "${p}" was read or changed before this conversation was summarized. Its contents are not included here; use the Read tool if you need them.\n</system-reminder>\n`});
 search(w,'wire',C2,n=>{n['cp-rec.mp4']=[note(`${wr}/work/cp-rec.mp4`)];n['cp-rec']=[note(`${wr}/work/cp-rec.mp4`)];});
 let j=judge(w);
 assert.deepEqual(j.invalid,[]);assert.deepEqual([j.line.compaction,j.line.same],['no',false]);
 assert.ok(j.differs.some(m=>/^qsheet-c9-compact\.jsonl: the request after the compaction holds nothing of the three recordings/.test(m)),j.differs.join('\n'));
 // the terminal: a compact_file_reference names a recording after the compaction, the request searched clean
 const t=with346(),tr=rootOf(t,'terminal');
 transcript(t,'terminal',rows=>{rows.splice(afterSecond(rows),0,{type:'attachment',attachment:'compact_file_reference',filename:`${tr}/work/cp-rec.webm`});});
 j=judge(t);
 assert.deepEqual(j.invalid,[]);assert.deepEqual([j.line.compaction,j.line.same],['no',false]);
 assert.deepEqual(j.differs.filter(m=>m.startsWith('qsheet-c9-t-compact')),['qsheet-c9-t-compact.ndjson: no attachment after the compaction names a recording, as its contents or as a reference']);
 const x=reprobe(t,'--legacy');assert.deepEqual([x.line.valid,x.line.compaction,x.line.same],[true,'no',false]);assert.notEqual(x.status,0);
});
