// The probe's rerun command (qsheet-c9-reprobe.mjs; doperpowers docs/doperpowers/plans/2026-12-06-question-sheet-c9-
// sminos.md, §S9 "The rerun", M4's last "Proves"), run as a process on a copy of the committed records of both halves:
// the intact copy is the proved build's line; a fact changed is not the same; a terminal cell missing, cut short or
// recorded on another build is not valid, whatever the wire's half holds. Then judgeQc9 itself on copies, each mutated
// in a way the first judge let through (the task review of 2026-12-06): each must come back not valid or not the same.
// Last, 2.1.346's compaction, which carries a read as a reference to its path: a pass, and its negatives.
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readdirSync,copyFileSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {judgeQc9} from './qsheet-c9-facts.mjs';
import {addDirStep,launchDirStep,LAUNCH_YES} from './scenarios/pass3/qsheet-c9-add-dir.mjs';
import {leftover} from './scenarios/pass3/qsheet-c9-sweep.mjs';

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
const judge=(d,o={})=>judgeQc9(d,{legacy:true,...o});
// Not valid, for the reason named.
const refused=(j,why)=>{assert.equal(j.line.valid,false);assert.equal(j.line.same,false);assert.ok(j.invalid.some(m=>why.test(m)),`${why} among:\n${j.invalid.join('\n')}`);};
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
test('the rerun with a terminal cell cut short is not valid',()=>{
 const d=copy();const p=join(d,'qsheet-c9-t-prov-b.ndjson');
 writeFileSync(p,readFileSync(p,'utf8').split('\n').slice(0,20).join('\n')+'\n');
 const x=reprobe(d,'--legacy');notValid(x,/qsheet-c9-t-prov-b\.ndjson: cut short/);assert.equal(x.line.provenance,'invalid');
});
test('the rerun with a terminal cell recorded on another build, or asked for another build, is not valid',()=>{
 const d=copy();
 edit(d,'qsheet-c9-t-compact.ndjson',n=>{if(n.event==='provenance')n.engineVersion='2.1.338';if(n.event==='qc9_mods')n.loaded.probe.version.version='2.1.338';});
 notValid(reprobe(d,'--legacy'),/qsheet-c9-t-compact\.ndjson: recorded on engine 2\.1\.338, session 2\.1\.338/);
 notValid(reprobe(copy(),'--legacy','--build','2.1.338'),/recorded on engine 2\.1\.337, session 2\.1\.337 built [^,]+, not 2\.1\.338/);
});
test('a new run is held whole: the committed records, judged as a new run, are not valid',()=>{
 const x=reprobe(copy());
 notValid(x,/qsheet-c9-wd-launch\.jsonl: absent/);
 assert.match(x.stderr,/qsheet-c9-t-wd-launch\.ndjson: absent/);
 assert.match(x.stderr,/qsheet-c9-t-wd\.ndjson: cut short: act \d+ \(wd: dirs, after the live addition\) has no record/);
});

// ---------------------------------------------------------------- fix round 1: what the first judge let through
const START='wd: dirs, at the start',LIVE='wd: dirs, after the live addition';
test('confinement: a read after the live addition that names other directories than the settings add is a changed fact',()=>{
 // the wire: the same leaf under another path (the first judge compared leaves)
 const w=copy();
 edit(w,'qsheet-c9-wd.jsonl',n=>{
  if(n.event==='qc9_act'&&n.spec.label===LIVE)n.record.dirs.settingsPermissions.additionalDirectories=['/private/tmp/elsewhere/added'];
  if(n.event==='qc9_wd'&&n.step==='a directory added while it runs')n.dirs.settingsPermissions.additionalDirectories=['/private/tmp/elsewhere/added'];});
 differs(judge(w),/qsheet-c9-wd\.jsonl: \$\.settings\.read\(\) after a directory was added while it runs names exactly/);
 // the terminal: the read M0 lacked, present and naming the live directory (the first judge never read it)
 const t=copy();const f='qsheet-c9-t-wd.ndjson';
 const start=rowsOf(t,f).find(n=>n.event==='qc9_act'&&n.spec.label===START).record;
 act(t,f,LIVE,n=>{n.record={...start,label:LIVE,act:n.n,dirs:{...start.dirs,settingsPermissions:{...start.dirs.settingsPermissions,additionalDirectories:[...start.dirs.settingsPermissions.additionalDirectories,start.dirs.root.replace(/\/work$/,'/live')]}}};});
 differs(judge(t),/qsheet-c9-t-wd\.ndjson: \$\.settings\.read\(\) after a directory was added while it runs names exactly/);
 // the terminal: the read present and failed
 const e=copy();
 act(e,f,LIVE,n=>{n.record={...start,label:LIVE,act:n.n,dirs:{cwd:start.dirs.cwd,root:start.dirs.root,settingsError:'unreadable'}};});
 refused(judge(e),/qsheet-c9-t-wd\.ndjson: a control did not hold: \$\.settings\.read\(\) succeeded after the live addition/);
});
test('compaction: an observation that is not whole is not valid, not a pass',()=>{
 const n1=copy();
 edit(n1,'qsheet-c9-compact.jsonl',n=>{if(n.event==='qc9_compact'&&n.which.startsWith('after the plugin'))delete n.next.needles['cp-rec.webm'];});
 let j=judge(n1);refused(j,/qsheet-c9-compact\.jsonl: a control did not hold: each request after a compaction was searched for every needle/);assert.equal(j.line.compaction,'invalid');
 const b=copy();let dropped=false;
 edit(b,'qsheet-c9-t-compact.ndjson',n=>{if(n.event==='qc9_transcript_attachments'){const i=n.rows.findLastIndex(r=>r.subtype==='compact_boundary');n.rows.splice(i,1);dropped=true;}});
 assert.ok(dropped);refused(judge(b),/qsheet-c9-t-compact\.ndjson: a control did not hold: the transcript holds the two compaction boundaries/);
 const s=copy();
 edit(s,'qsheet-c9-compact.jsonl',n=>{if(n.event==='qc9_compact'&&n.which.startsWith('after the plugin'))n.summaryRequests=[];});
 refused(judge(s),/qsheet-c9-compact\.jsonl: a control did not hold: both compactions happened/);
});
test('wholeness by identity: a duplicate pair for an omitted one, a dropped act, a provenance row naming another cell',()=>{
 const p=copy();const f='qsheet-c9-t-auth.ndjson';
 const mp4=rowsOf(p,f).find(n=>n.event==='qc9_auth_pair'&&n.decider==='gchk'&&n.type==='mp4');
 const rows=rowsOf(p,f).map(n=>n.event==='qc9_auth_pair'&&n.decider==='gchk'&&n.type==='mov'?{...mp4,seq:n.seq,at:n.at}:n);save(p,f,rows);
 refused(judge(p),/qsheet-c9-t-auth\.ndjson: cut short: its qc9_auth_pair rows are/);
 const a=copy();save(a,f,rowsOf(a,f).filter(n=>!(n.event==='qc9_act'&&n.spec.label==='link lk-good.mp4: call, resolved')));
 refused(judge(a),/qsheet-c9-t-auth\.ndjson: cut short: its acts are/);
 const c=copy();edit(c,'qsheet-c9-t-prov-a.ndjson',n=>{if(n.event==='provenance')n.cell='prov-b';});
 refused(judge(c),/qsheet-c9-t-prov-a\.ndjson: its provenance row names the cell "prov-b"/);
});
// A wd-launch journal made from the wire's wd-allow one: the same launch and build, its acts relabelled as wd-launch's;
// `arg` puts the directory on the launch's own arguments, as the cell's launch does.
const LAUNCHED='/private/tmp/qc9-wl-x/launched';
function launchFrom(d,{arg=true,dirs:override}={}){
 const rows=rowsOf(d,'qsheet-c9-wd-allow.jsonl').filter(r=>!(r.direction==='meta'&&(r.frame.event==='qc9_wd'||(r.frame.event==='qc9_act'&&r.frame.spec.label==='wd-allow: check outside, a text'))));
 let dirs=null;
 for(const r of rows){const n=noteOf('x.jsonl',r);if(!n)continue;
  if(n.event==='provenance')n.cell='wd-launch';
  if(n.event==='qc9_act'&&n.spec.label==='wd-allow: dirs'){n.spec.label='wd-launch: dirs';if(override)n.record.dirs=override(n.record.dirs);dirs=n.record.dirs;}
  if(n.event==='qc9_act'&&n.spec.label==='wd-allow: check outside, a recording')n.spec.label='wd-launch: check a recording under it';}
 if(arg)rows[0].frame.args.push('--add-dir',LAUNCHED);
 rows.splice(rows.findIndex(r=>r.direction==='meta'&&r.frame.event==='stub_requests'),0,{seq:0,direction:'meta',at:'',frame:{event:'qc9_add_dir_at_launch',dir:LAUNCHED,dirs}});
 save(d,'qsheet-c9-wd-launch.jsonl',rows);
}
test('wd-launch: recorded and ungraded where it ran whole, and held to the run\'s build',()=>{
 const d=copy();launchFrom(d);
 const j=judge(d);assert.deepEqual(j.invalid,[]);assert.equal(j.line.same,true);assert.deepEqual(j.line.addDirAtLaunch,{wire:false,terminal:null});
 // named in a successful read: yes, and still ungraded
 const y=copy();launchFrom(y,{dirs:x=>({...x,settingsPermissions:{...x.settingsPermissions,additionalDirectories:[LAUNCHED]}})});
 assert.deepEqual(judge(y).line.addDirAtLaunch,{wire:true,terminal:null});assert.equal(judge(y).line.same,true);
 edit(d,'qsheet-c9-wd-launch.jsonl',n=>{if(n.event==='provenance')n.engineVersion='2.1.338';if(n.event==='qc9_mods')n.loaded.probe.version.version='2.1.338';});
 const k=judge(d);refused(k,/qsheet-c9-wd-launch\.jsonl: recorded on engine 2\.1\.338/);assert.deepEqual(k.line.addDirAtLaunch,{wire:null,terminal:null});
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
test('provenance is §S3\'s predicate: the hook outside the call\'s await, and a refusal that differs past its prefix',()=>{
 const t=copy();act(t,'qsheet-c9-t-prov-b.ndjson','prov mp4: the plain call',n=>{const o=n.related.ownCalls[0];o.startedAt=n.record.callStartedAt-5;});
 let j=judge(t);differs(j,/qsheet-c9-t-prov-b\.ndjson: mp4 plain: the evidence holds/);assert.equal(j.line.provenance,'no');
 const s=copy();const p=join(s,'qsheet-c9-t-prov-a.ndjson');
 writeFileSync(p,readFileSync(p,'utf8').split('can read the format.').join('can read the format, changed.'));
 j=judge(s);differs(j,/qsheet-c9-t-prov-a\.ndjson: mp4 plain: the evidence holds/);assert.equal(j.line.provenance,'no');
});
test('the build: a builtAt missing, or another, in one cell is not valid',()=>{
 const m=copy();edit(m,'qsheet-c9-t-wd-allow.ndjson',n=>{if(n.event==='qc9_mods')delete n.loaded.probe.version.builtAt;});
 refused(judge(m),/qsheet-c9-t-wd-allow\.ndjson: its build is not recorded whole/);
 const o=copy();edit(o,'qsheet-c9-t-wd-allow.ndjson',n=>{if(n.event==='qc9_mods')n.loaded.probe.version.builtAt='2026-12-05T00:00:00Z';});
 refused(judge(o),/qsheet-c9-t-wd-allow\.ndjson: recorded on engine 2\.1\.337, session 2\.1\.337 built 2026-12-05T00:00:00Z/);
});
test('a malformed record makes its cell not valid, and the line is still printed',()=>{
 const n=copy();const p=join(n,'qsheet-c9-t-compact.ndjson');const lines=readFileSync(p,'utf8').trim().split('\n');lines.splice(4,0,'null');writeFileSync(p,lines.join('\n')+'\n');
 let x=reprobe(n,'--legacy');notValid(x,/qsheet-c9-t-compact\.ndjson: malformed: line 5 is not a record/);assert.equal(x.line.compaction,'invalid');
 const h=copy();edit(h,'qsheet-c9-compact.jsonl',m=>{if(m.event==='qc9_compact'&&m.which.startsWith('after the plugin'))m.next.needles['cp-rec']=null;});
 x=reprobe(h,'--legacy');notValid(x,/qsheet-c9-compact\.jsonl: a control did not hold: each request after a compaction was searched/);assert.equal(x.line.compaction,'invalid');
});

// ---------------------------------------------------------------- fix round 2
test('the settings hook is looked for by the recording call\'s id, whatever path it logged',()=>{
 const d=copy();
 act(d,'qsheet-c9-t-auth.ndjson','auth ptdeny mp4: call, recording',n=>{n.related.preToolUse=[{at:n.record.callEndedAt,file_path:n.spec.path.replace(/[^/]+$/,'elsewhere.txt'),tool_use_id:n.related.ownCalls[0].tool_use_id,denied:false}];});
 differs(judge(d),/qsheet-c9-t-auth\.ndjson: ptdeny mp4: the settings PreToolUse hook does not run for the recording's call/);
});
test('/add-dir: both of the dialogs M0 recorded are answered, the workspace one for this session only, and only the confirmation naming the directory ends it',()=>{
 const panes=Object.fromEntries(rowsOf(RECORDS,'qsheet-c9-t-wd.ndjson').filter(n=>n.event==='pane').map(n=>[n.label,n.text]));
 const dir='<root>/live',trust=panes['after /add-dir'],workspace=panes['after the addition'];
 assert.deepEqual(addDirStep(trust,dir),{answer:'trust: yes, add it',keys:['Down','Enter'],gone:/Yes, add it/});
 assert.deepEqual(addDirStep(workspace,dir),{answer:'workspace: yes, for this session',keys:['Enter'],gone:/Add directory to workspace/});
 assert.throws(()=>addDirStep(workspace.replace('❯ 1. Yes, for this session','  1. Yes, for this session').replace('  2. Yes, and remember','❯ 2. Yes, and remember'),dir),/selection is not "Yes, for this session"/);
 assert.throws(()=>addDirStep(workspace,'<root>/elsewhere'),/destination is "<root>\/live", not <root>\/elsewhere/);
 // a destination that only shares the requested path's prefix, in either dialog, is refused
 assert.ok(workspace.includes('<root>/live\n')&&trust.includes('<root>/live\n'));
 assert.throws(()=>addDirStep(workspace.replace('<root>/live\n','<root>/live-other\n'),dir),/workspace dialog's destination is "<root>\/live-other", not <root>\/live/);
 assert.throws(()=>addDirStep(trust.replace('<root>/live\n','<root>/live-other\n'),dir),/trust dialog's destination is "<root>\/live-other", not <root>\/live/);
 // the requested path elsewhere in the pane (the typed command) does not stand for the destination
 assert.throws(()=>addDirStep(`❯ /add-dir ${dir}\n`+workspace.replace('<root>/live\n','<root>/live-other\n'),dir),/destination is "<root>\/live-other"/);
 assert.deepEqual(addDirStep(`${workspace}\n  ⎿  Added ${dir} as a working directory for this session`,dir),{done:true});
 assert.deepEqual(addDirStep('  ⎿  Added <root>/elsewhere as a working directory for this session',dir),{wait:true});
});
test('confinement compared exactly: root() and cwd() are the run\'s own folders, not folders of the same name',()=>{
 const r=copy();
 edit(r,'qsheet-c9-wd.jsonl',n=>{
  if(n.event==='qc9_act'&&n.spec.label==='wd: dirs, after the model\'s cd')n.record.dirs.root='/private/tmp/elsewhere/work';
  if(n.event==='qc9_wd'&&n.step==='after the model changed directory')n.dirs.root='/private/tmp/elsewhere/work';});
 differs(judge(r),/qsheet-c9-wd\.jsonl: wd: dirs, after the model's cd: root\(\) is the launch folder/);
 const c=copy();act(c,'qsheet-c9-t-wd-allow.ndjson','wd allow rule: dirs',n=>{n.record.dirs.cwd='/private/tmp/elsewhere/work';});
 differs(judge(c),/qsheet-c9-t-wd-allow\.ndjson: wd allow rule: dirs: root\(\) is the launch folder and cwd\(\) the launch folder, exactly/);
});
test('the gchk control pins the text call\'s own denial',()=>{
 const d=copy();act(d,'qsheet-c9-auth.jsonl','auth gchk mp4: call, control',n=>{n.record.callRaw={deny:'Permission to use Read denied by plugins qc9probe, qc9guard: another reason'};});
 const j=judge(d);refused(j,/qsheet-c9-auth\.jsonl: a control did not hold: gchk mp4: the decider runs for the readable text/);assert.equal(j.line.authorization,'invalid');
});
test('the legacy mode is M0\'s alone: newer records rejudged with --legacy are not valid',()=>{
 const d=copy();
 for(const f of readdirSync(d))edit(d,f,n=>{if(n.event==='provenance')n.engineVersion='2.1.338';if(n.event==='qc9_mods')Object.assign(n.loaded.probe.version,{version:'2.1.338',builtAt:'2026-12-10T00:00:00Z'});});
 const x=reprobe(d,'--legacy');notValid(x,/the legacy mode is for M0's records alone/);assert.equal(x.line.build,'2.1.338');
});
test('addDirAtLaunch: no evidence is not a no',()=>{
 const a=copy();launchFrom(a,{arg:false});assert.deepEqual(judge(a).line.addDirAtLaunch,{wire:null,terminal:null});
 const e=copy();launchFrom(e,{dirs:x=>({cwd:x.cwd,root:x.root,settingsError:'unreadable'})});assert.deepEqual(judge(e).line.addDirAtLaunch,{wire:null,terminal:null});
});

// ---------------------------------------------------------------- the live run's fixes
// The rerun's live run of 2026-12-06 (the probe at c5688e3b3, engine 2.1.337), kept in fixtures/qsheet/
// qsheet-c9-rerun-2026-12-06/ with the engine's path invented: its wire half whole, and the pane its terminal wd-launch
// stopped at. Its wire half is judged beside M0's terminal records, the same build.
const RERUN=join(RECORDS,'qsheet-c9-rerun-2026-12-06');
function liveWire(){
 const d=copy();
 for(const f of readdirSync(RERUN))if(f.endsWith('.jsonl'))copyFileSync(join(RERUN,f),join(d,f));
 return d;
}
test('the live run\'s wire half is valid: its sweep\'s <defunct> row has exited, and a process still running fails the cell',()=>{
 const d=liveWire(),sweep=n=>n.event==='qc9_sweep';
 assert.deepEqual(rowsOf(d,'qsheet-c9-wd-allow.jsonl').at(-1).frame.left.map(x=>x.command),['<defunct>']);
 const j=judge(d);assert.deepEqual(j.invalid,[]);assert.deepEqual(j.line,{...PROVED_LINE,addDirAtLaunch:{wire:false,terminal:null}});
 // the same row, running
 const r=copy();for(const f of readdirSync(d))copyFileSync(join(d,f),join(r,f));
 edit(r,'qsheet-c9-wd-allow.jsonl',n=>{if(sweep(n))n.left[0].command='node <root>/plugins/qc9probe/server.mjs';});
 refused(judge(r),/^qsheet-c9-wd-allow\.jsonl: it left processes running$/);
 // a running process beside the exited one
 edit(d,'qsheet-c9-wd-allow.jsonl',n=>{if(sweep(n))n.left.push({pid:4242,command:'tmux -L qc9-x new-session'});});
 refused(judge(d),/^qsheet-c9-wd-allow\.jsonl: it left processes running$/);
});
test('the sweep leaves out a <defunct> row, and only that: a descendant or a command naming the root is left',()=>{
 const root='/private/tmp/qc9-wa-x';
 const rows=[{pid:10,ppid:1,cmd:'node run-pass3.mjs qsheet-c9'},{pid:11,ppid:10,cmd:'<defunct>'},{pid:12,ppid:10,cmd:'/opt/engines/claude/2.1.337 -p'},
  {pid:13,ppid:12,cmd:'<defunct>'},{pid:14,ppid:10,cmd:'ps -axo pid=,ppid=,command='},{pid:20,ppid:1,cmd:`python3 ${root}/pretooluse.py`},{pid:21,ppid:1,cmd:'<defunct>'},{pid:30,ppid:1,cmd:'zsh'}];
 assert.deepEqual(leftover(rows,10,root).map(x=>x.pid),[12,20]);
});
test('the launch\'s trust dialog the live run stopped at is answered "Yes, add it", for the directory the launch gave and no other',()=>{
 const pane=rowsOf(RERUN,'qsheet-c9-t-wd-launch-started.ndjson')[0].text.split('<root>').join('/private/tmp/qc9-twl-x');
 const dir='/private/tmp/qc9-twl-x/launched';
 assert.equal(LAUNCH_YES,'launch trust: yes, add it');
 assert.deepEqual(launchDirStep(pane,dir),{answer:LAUNCH_YES,keys:['Down','Enter'],gone:/Yes, add it/});
 assert.throws(()=>launchDirStep(pane,'/private/tmp/qc9-twl-x/launched-other'),/destination is "\/private\/tmp\/qc9-twl-x\/launched", not \/private\/tmp\/qc9-twl-x\/launched-other/);
 assert.throws(()=>launchDirStep(pane.replace('/launched\n','/launched/sub\n'),dir),/destination is "\/private\/tmp\/qc9-twl-x\/launched\/sub"/);
 assert.throws(()=>launchDirStep(pane.replace('❯ No, start without it','  No, start without it').replace('  Yes, add it','❯ Yes, add it'),dir),/selection is not "No, start without it"/);
 // no dialog: the prompt, or the screen before anything shows
 assert.deepEqual(launchDirStep('╭───╮\n│ ❯ │\n╰───╯\n  ? for shortcuts',dir),{wait:true});
 assert.deepEqual(launchDirStep('',dir),{wait:true});
});
test('the terminal\'s wd-launch records what it answered the launch\'s trust dialog',()=>{
 const d=copy();
 // A terminal wd-launch made from M0's terminal wd-allow record, its acts relabelled as wd-launch's.
 const rows=rowsOf(d,'qsheet-c9-t-wd-allow.ndjson').filter(n=>!(n.event==='qc9_wd'||(n.event==='qc9_act'&&n.spec.label==='wd allow rule: check outside, a text')));
 for(const n of rows){if(n.event==='provenance')n.cell='wd-launch';
  if(n.event==='qc9_act'&&n.spec.label==='wd allow rule: dirs')n.spec.label='wd-launch: dirs';
  if(n.event==='qc9_act'&&n.spec.label==='wd allow rule: check outside, a recording')n.spec.label='wd-launch: check a recording under it';}
 const at=rows.findIndex(n=>n.event==='stub_requests'),dirs=rows.find(n=>n.event==='qc9_act'&&n.spec.label==='wd-launch: dirs').record.dirs;
 rows.splice(at,0,{seq:0,event:'qc9_add_dir_at_launch',dir:'<root>/launched',dirs});
 const withAnswer=answers=>{const x=rows.map(n=>structuredClone(n));x.splice(1,0,{seq:0,event:'qc9_launch_dialog',dir:'<root>/launched',answers});return x;};
 save(d,'qsheet-c9-t-wd-launch.ndjson',withAnswer([LAUNCH_YES]));
 assert.ok(!judge(d).invalid.some(m=>/t-wd-launch.*trust dialog/.test(m)),judge(d).invalid.join('\n'));
 save(d,'qsheet-c9-t-wd-launch.ndjson',withAnswer([]));
 assert.ok(!judge(d).invalid.some(m=>/t-wd-launch.*trust dialog/.test(m)));
 save(d,'qsheet-c9-t-wd-launch.ndjson',rows);
 refused(judge(d),/^qsheet-c9-t-wd-launch\.ndjson: it does not record what it answered the launch's trust dialog$/);
 save(d,'qsheet-c9-t-wd-launch.ndjson',withAnswer(['launch trust: no, start without it']));
 refused(judge(d),/^qsheet-c9-t-wd-launch\.ndjson: it does not record what it answered the launch's trust dialog$/);
});

// ---------------------------------------------------------------- a read carried as a reference (2.1.346)
// CI-opt's round of 2026-12-14 on engine 2.1.346 (built 2026-12-11T11:58:12Z) read compaction invalid: the engine no
// longer re-attaches a read file's contents after a compaction, it names the path in a note ("was read or changed before
// this conversation was summarized") and keeps a `compact_file_reference` attachment. Its two compaction records,
// trimmed to the rows the judge reads of them, are in fixtures/qsheet/qsheet-c9-reprobe-2.1.346/; here they stand in
// for the committed compaction cells, in both halves, the rest of the run being M0's.
const R346=join(RECORDS,'qsheet-c9-reprobe-2.1.346');
const COMPACT={wire:['qsheet-c9-compact.jsonl','compact-wire.ndjson'],terminal:['qsheet-c9-t-compact.ndjson','compact-terminal.ndjson']};
const C1='control: after the model read cp-model.txt',C2='after the plugin\'s calls of cp-plugin.txt and the three recordings';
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
test('2.1.337: the committed compaction, the reads carried as their contents, is still a pass, and only for the files read',()=>{
 const j=judge(copy());assert.deepEqual(j.invalid,[]);assert.deepEqual(j.line.compactionCarries,{wire:'contents',terminal:'contents'});assert.equal(j.line.compaction,'pass');assert.equal(j.line.same,true);
 // the model read a file of the same name in another folder: the request's contents are not that file's
 const m=copy();edit(m,'qsheet-c9-compact.jsonl',n=>{if(n.event==='qc9_model_read')n.path='/private/tmp/elsewhere/work/cp-model.txt';});
 const k=judge(m);refused(k,/^qsheet-c9-compact\.jsonl: a control did not hold: the control compaction carries the text the model read/);assert.deepEqual(k.line.compactionCarries,{wire:null,terminal:'contents'});
 // and the plugin's text
 const t=copy();act(t,'qsheet-c9-t-compact.ndjson','compact: the plugin reads a text',n=>{n.spec.path='/private/tmp/elsewhere/work/cp-plugin.txt';});
 differs(judge(t),/^qsheet-c9-t-compact\.ndjson: the plugin's readable text is carried after the compaction/);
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
test('2.1.346: a request that carries the model\'s read in neither form is not valid, whatever the transcript says',()=>{
 // no hit for the file in the request after the control compaction; its compact_file_reference stays in the transcript
 const n=with346();search(n,'wire',C1,x=>{x['cp-model.txt']=[];});
 let j=judge(n);refused(j,/^qsheet-c9-compact\.jsonl: a control did not hold: the control compaction carries the text the model read/);
 assert.deepEqual([j.line.compaction,j.line.compactionCarries],['invalid',{wire:null,terminal:'reference'}]);
 // the note names a file of the same name elsewhere, which no attachment names either
 const o=with346(),oRoot=rootOf(o,'terminal');
 search(o,'terminal',C1,x=>{x['cp-model.txt']=x['cp-model.txt'].map(s=>s.split(`${oRoot}/work/cp-model.txt`).join('/private/tmp/elsewhere/work/cp-model.txt'));});
 refused(judge(o),/^qsheet-c9-t-compact\.ndjson: a control did not hold: the control compaction carries the text the model read/);
 // the path named, in neither the engine's note nor beside a compact_file_reference for it after the first boundary
 // (the second boundary's, for the same path, cannot stand for it)
 const reword=x=>{x['cp-model.txt']=x['cp-model.txt'].map(s=>s.replace(' was read or changed before this conversation was summarized',' was mentioned'));};
 const firstOnly=fn=>rows=>{const at=rows.flatMap((r,i)=>r.subtype==='compact_boundary'?[i]:[]);rows.slice(at[0]+1,at[1]).forEach(fn);};
 const p=with346();search(p,'wire',C1,reword);
 transcript(p,'wire',firstOnly(r=>{if(r.attachment==='compact_file_reference')r.attachment='other';}));
 assert.ok(rowsOf(p,'qsheet-c9-compact.jsonl').some(r=>r.frame?.event==='qc9_transcript_attachments'&&r.frame.rows.some(x=>x.attachment==='compact_file_reference'&&x.filename.endsWith('/cp-model.txt'))));
 refused(judge(p),/^qsheet-c9-compact\.jsonl: a control did not hold: the control compaction carries the text the model read/);
 // either the note or the attachment is enough: the note alone, then the attachment alone
 const a=with346();transcript(a,'wire',firstOnly(r=>{if(r.attachment==='compact_file_reference')r.attachment='other';}));
 j=judge(a);assert.deepEqual(j.invalid,[]);assert.deepEqual(j.line,LINE346);
 const q=with346();search(q,'wire',C1,reword);
 j=judge(q);assert.deepEqual(j.invalid,[]);assert.deepEqual(j.line,LINE346);
});
test('2.1.346: the plugin\'s readable text carried in neither form is a changed fact',()=>{
 const d=with346();search(d,'terminal',C2,x=>{x['cp-plugin.txt']=[];});
 differs(judge(d),/^qsheet-c9-t-compact\.ndjson: the plugin's readable text is carried after the compaction/);
});
