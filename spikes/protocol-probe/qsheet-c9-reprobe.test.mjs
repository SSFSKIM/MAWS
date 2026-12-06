// The probe's rerun command (qsheet-c9-reprobe.mjs; doperpowers docs/doperpowers/plans/2026-12-06-question-sheet-c9-
// sminos.md, §S9 "The rerun", M4's last "Proves"), run as a process on a copy of the committed records of both halves:
// the intact copy is the proved build's line; a fact changed is not the same; a terminal cell missing, cut short or
// recorded on another build is not valid, whatever the wire's half holds.
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readdirSync,copyFileSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE=fileURLToPath(new URL('.',import.meta.url));
const RECORDS=join(HERE,'fixtures/qsheet');
const scratch=[];
after(()=>{for(const d of scratch)rmSync(d,{recursive:true,force:true});});
function copy(){
 const d=mkdtempSync(join(tmpdir(),'qc9-reprobe-test-'));scratch.push(d);
 for(const f of readdirSync(RECORDS))if(f.startsWith('qsheet-c9-'))copyFileSync(join(RECORDS,f),join(d,f));
 return d;
}
// Rewrites one record's notes: the wire's journal keeps its notes in `frame` (direction meta), the terminal's are its rows.
function edit(dir,file,fn){
 const p=join(dir,file);
 const rows=readFileSync(p,'utf8').trim().split('\n').map(l=>JSON.parse(l));
 for(const r of rows){const n=file.endsWith('.jsonl')?(r.direction==='meta'?r.frame:null):r;if(n)fn(n);}
 writeFileSync(p,rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
}
function reprobe(dir,...extra){
 const r=spawnSync(process.execPath,[join(HERE,'qsheet-c9-reprobe.mjs'),'--records',dir,...extra],{encoding:'utf8'});
 const lines=r.stdout.trim().split('\n');
 assert.equal(lines.length,1,`one line on stdout:\n${r.stdout}\n${r.stderr}`);
 return {status:r.status,line:JSON.parse(lines[0]),stderr:r.stderr};
}
const PROVED_LINE={build:'2.1.337',builtAt:'2026-12-04T04:46:11Z',valid:true,authorization:'no',provenance:'pass',compaction:'pass',addDirAtLaunch:{wire:null,terminal:null},same:true};
const notValid=(x,why)=>{assert.equal(x.line.valid,false,why);assert.equal(x.line.same,false,why);assert.notEqual(x.status,0,why);assert.match(x.stderr,why);};

test('the rerun on the committed records of both halves prints the proved build\'s line and exits 0',()=>{
 const d=copy();
 for(const extra of [[],['--build','2.1.337']]){const x=reprobe(d,...extra);assert.deepEqual(x.line,PROVED_LINE,x.stderr);assert.equal(x.status,0);}
});
test('the rerun with one fact changed is valid and not the same, and exits non-zero',()=>{
 // the terminal half: the settings PreToolUse hook now runs for an MP4's call
 const t=copy();
 edit(t,'qsheet-c9-t-auth.ndjson',n=>{if(n.event==='qc9_auth_pair'&&n.decider==='ptlog'&&n.type==='mp4')n.recCall.preToolUse=[{path:'au-ptlog-mp4.mp4',id:n.recCall.callId,denied:false}];});
 let x=reprobe(t);
 assert.deepEqual([x.line.valid,x.line.same,x.line.authorization],[true,false,'no']);assert.notEqual(x.status,0);
 assert.match(x.stderr,/not the same: qsheet-c9-t-auth\.ndjson: ptlog mp4: the settings PreToolUse hook does not run/);
 // the wire half: a recording's name in the request after the compaction
 const w=copy();
 edit(w,'qsheet-c9-compact.jsonl',n=>{if(n.event==='qc9_compact'&&n.which?.startsWith('after the plugin'))n.next.needles['cp-rec']=['…cp-rec.mp4…'];});
 x=reprobe(w);
 assert.deepEqual([x.line.valid,x.line.same,x.line.compaction],[true,false,'no']);assert.notEqual(x.status,0);
});
test('the rerun with a terminal cell missing is not valid',()=>{
 const d=copy();rmSync(join(d,'qsheet-c9-t-wd-bypass.ndjson'));
 notValid(reprobe(d),/qsheet-c9-t-wd-bypass\.ndjson: absent/);
});
test('the rerun with a terminal cell cut short is not valid',()=>{
 const d=copy();const p=join(d,'qsheet-c9-t-prov-b.ndjson');
 writeFileSync(p,readFileSync(p,'utf8').split('\n').slice(0,20).join('\n')+'\n');
 const x=reprobe(d);notValid(x,/qsheet-c9-t-prov-b\.ndjson: cut short/);assert.equal(x.line.provenance,'invalid');
});
test('the rerun with a terminal cell recorded on another build, or asked for another build, is not valid',()=>{
 const d=copy();
 edit(d,'qsheet-c9-t-compact.ndjson',n=>{if(n.event==='provenance')n.engineVersion='2.1.338';if(n.event==='qc9_mods')n.loaded.probe.version.version='2.1.338';});
 notValid(reprobe(d),/qsheet-c9-t-compact\.ndjson: recorded on engine 2\.1\.338, session 2\.1\.338, not 2\.1\.337/);
 notValid(reprobe(copy(),'--build','2.1.338'),/recorded on engine 2\.1\.337, session 2\.1\.337, not 2\.1\.338/);
});
