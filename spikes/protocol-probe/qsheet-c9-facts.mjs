// Question sheet C9, Track V: the facts the video route rests on, held from a run's records (doperpowers
// docs/doperpowers/plans/2026-12-06-question-sheet-c9-sminos.md, §S9 "The rerun", V1, V3, V18; findings-qsheet-c9.txt).
// One function, judgeQc9(dir), shared by fixtures.test.mjs (on the committed records, fixtures/qsheet/) and by
// qsheet-c9-reprobe.mjs (on a rerun's scratch records). It reads the two halves' records in `dir`, the wire's journals
// (qsheet-c9-<cell>.jsonl) and the terminal's notes (qsheet-c9-t-<cell>.ndjson), and nothing else; it starts nothing.
//
// It answers in three layers, each read from the records alone:
//   valid    every cell of both halves is there and ran to its end (a cell that threw or was cut short counts as
//            absent), every control held (§S9's table), every cell ran one build (and the one asked for, where one is),
//            and each cell has its provenance row;
//   results  authorization, provenance and compaction, each `pass`, `no` or `invalid` by §S9's table;
//   facts    the assertions the build 2.1.337 was proved on, for each half: the order of a call's decisions, each
//            forgery showing in the evidence (§S3's step 4, implemented here as `evidence`), the compaction carrying
//            nothing, and what a module reads of the directories.
// `same` is valid, every fact held and the results the proved build's. `addDirAtLaunch` is recorded from the cell
// `wd-launch` where a half ran it whole, and bears on neither `valid` nor `same`.
import {readFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {isDeepStrictEqual as eq} from 'node:util';

export const PROVED={build:'2.1.337',authorization:'no',provenance:'pass',compaction:'pass'};
export const HALVES={
 wire:{file:c=>`qsheet-c9-${c}.jsonl`,cells:['preflight','auth','prov-a','prov-b','wd','wd-allow','compact']},
 terminal:{file:c=>`qsheet-c9-t-${c}.ndjson`,cells:['preflight','auth','prov-a','prov-b','wd','wd-allow','wd-bypass','compact']},
};
// Recorded, and judged by nothing: absent from M0's records, which were made before it.
const RECORDED_ONLY='wd-launch';

// The rows each cell makes, by note; and the steps of the directories' cells.
const ROWS={preflight:{qc9_preflight:1},auth:{qc9_auth_pair:15,qc9_rule_outside_control:3,qc9_name_bytes:2,qc9_link:3},
 'prov-a':{qc9_prov:3,qc9_prov_text:3,qc9_prov_timer:1},'prov-b':{qc9_prov:3,qc9_prov_text:3,qc9_prov_timer:1},compact:{qc9_compact:2},
 'wd-launch':{qc9_add_dir_at_launch:1}};
const WD_STEPS=['dirs at the start','default mode: check outside, a recording','default mode: check outside, a text',
 'default mode: check a directory the settings add, a recording','after the model changed directory','a directory added while it runs'];
const STEPS={
 wire:{wd:[...WD_STEPS,'set_permission_mode bypassPermissions','bypass mode: check outside, a recording','bypass mode: check outside, a text','dirs in the bypass mode'],
  'wd-allow':['allow rule: check outside, a recording','allow rule: check outside, a text','allow rule: dirs']},
 terminal:{wd:WD_STEPS,'wd-allow':['allow rule: check outside, a recording','allow rule: check outside, a text','allow rule: dirs'],
  'wd-bypass':['bypass mode: check outside, a recording','bypass mode: check outside, a text','bypass mode: dirs']},
};
// An act no fact reads, which M0's terminal run typed while /add-dir's dialog closed, so it never ran (the findings,
// "Reruns, and why"): its record may be missing without the cell being cut short.
const MAY_HAVE_NO_RECORD=[{half:'terminal',cell:'wd',label:'wd: dirs, after the live addition'}];

const EXT={mp4:'mp4',mov:'mov',webm:'webm'};
const RULE='Read(**/*-ruledeny-*)';
export const REFUSED=ext=>new RegExp(`^<tool_use_error>This tool cannot read binary files\\. The file appears to be a binary \\.${ext} file\\.`);
const SHAPE=/^<tool_use_error>(Read ran, and then the )?tool\.call step resolved Read with a result that does not match its output shape/;
const READ_RAN=/^<tool_use_error>Read ran, and then the tool\.call step resolved Read/;

// ---------------------------------------------------------------- the records
function readCell(dir,half,cell){
 const file=HALVES[half].file(cell),path=join(dir,file);
 const c={half,cell,file,problems:[],rows:[],notes:[]};
 if(!existsSync(path)){c.problems.push('absent');return c;}
 const lines=readFileSync(path,'utf8').split('\n');if(lines.at(-1)==='')lines.pop();
 for(const [i,l] of lines.entries()){try{c.rows.push(JSON.parse(l));}catch{c.problems.push(`cut short: line ${i+1} does not parse`);return c;}}
 c.notes=half==='wire'?c.rows.filter(r=>r.direction==='meta').map(r=>r.frame):c.rows;
 return c;
}
const notes=(c,event)=>c.notes.filter(n=>n.event===event);
const acts=c=>notes(c,'qc9_act');
const actOf=(c,label)=>{const a=acts(c).find(x=>x.spec?.label===label);if(!a)throw new Error(`no act "${label}"`);return a;};
const steps=c=>Object.fromEntries(notes(c,'qc9_wd').map(x=>[x.step,x]));
const loadedOf=c=>notes(c,'qc9_mods')[0]?.loaded;

// Ran to its end: whole, in order, no error, its provenance, both mods, its sweep last and nothing left running, every
// act with its record and every row the cell makes.
function wholeness(c){
 if(c.problems.length)return;
 const p=m=>c.problems.push(m);
 const bad=c.rows.findIndex((r,i)=>r.seq!==i+1);if(bad>=0)p(`row ${bad+1} carries seq ${c.rows[bad].seq}`);
 for(const e of notes(c,'scenario_error'))p('threw: '+String(e.error??'').split('\n')[0]);
 const prov=notes(c,'provenance')[0];
 if(!prov)p('no provenance row');
 else{
  if(prov.child!=='C9'||prov.track!=='V')p('its provenance row is not the probe\'s');
  if(prov.route!=='stub'||prov.routeCheck?.ok!==true||!eq(prov.routeCheck?.routeKeys,['ANTHROPIC_AUTH_TOKEN','ANTHROPIC_BASE_URL']))p('its launch held a model route other than the stand-in\'s');
  if(!/^\d+\.\d+\.\d+$/.test(prov.engineVersion??''))p('its provenance names no engine build');
 }
 const mods=loadedOf(c);
 if(!(mods?.probe&&mods?.guard&&mods?.registered))p('the two mods did not both load');
 else if(typeof mods.probe.version?.version!=='string')p('the mod read no build');
 const lastRow=c.rows.at(-1),last=c.half==='wire'?(lastRow?.direction==='meta'?lastRow.frame:null):lastRow;
 if(last?.event!=='qc9_sweep')p('cut short: it does not end with its sweep');
 else if(!Array.isArray(last.left)||last.left.length)p('it left processes running');
 if(c.half==='wire'){
  if(!String(c.rows[0]?.frame?.cwd??'').startsWith('/private/tmp/'))p('its work folder is not under /tmp');
  const exit=notes(c,'exit')[0];if(exit?.code!==0)p(`its engine exited ${JSON.stringify(exit??null)}`);
  // The engine echoes the host's answer to its own can_use_tool: an `in` response repeating an `out` one is that echo.
  const pending=new Set(),answered=new Set();
  for(const row of c.rows){const f=row.frame;
   if(f?.type==='control_request')pending.add(row.direction+':'+f.request_id);
   if(f?.type==='control_response'){const id=f.response?.request_id;
    if(row.direction==='in'&&answered.has(id))continue;
    if(!pending.delete((row.direction==='in'?'out':'in')+':'+id))p(`row ${row.seq}: a response to nothing pending`);
    if(row.direction==='out')answered.add(id);}}
  if(pending.size)p(`${pending.size} control request(s) never answered`);
 }else if(!/^\/(private\/)?tmp\//.test(String(prov?.root??'')))p('its scratch root is not under /tmp');
 for(const a of acts(c))if(!a.record&&!MAY_HAVE_NO_RECORD.some(x=>x.half===c.half&&x.cell===c.cell&&x.label===a.spec?.label))p(`cut short: act ${a.n} (${a.spec?.label}) has no record`);
 for(const [event,n] of Object.entries(ROWS[c.cell]??{}))if(notes(c,event).length!==n)p(`cut short: ${notes(c,event).length} ${event} row(s), not ${n}`);
 const have=steps(c);for(const s of STEPS[c.half]?.[c.cell]??[])if(!have[s])p(`cut short: no step "${s}"`);
 if(c.cell==='preflight'&&notes(c,'qc9_preflight')[0]?.ok!==true)p('its preflight did not hold');
}

// ---------------------------------------------------------------- the evidence (§S3's step 4)
// What the module's own tool.call hook on Read observed of one call, and what $.tool.call answered it: true only where
// all four conditions hold, so the refusal is the built-in Read's own, of the path the module asked.
export function evidence(a,plugin='qc9probe'){
 const asked=a.spec?.path,ext=String(asked).split('.').pop();
 const own=a.related?.ownCalls??[];
 if(own.length!==1||own[0].origin?.plugin!==plugin)return false;                                   // 1
 const o=own[0];if(o.received?.file_path!==asked)return false;                                     // 2
 const core=(o.trace??[]).at(-1);
 if(core?.plugin!=='engine'||core?.tier!=='core'||core.received?.file_path!==asked)return false;   // 3
 const back=core.returnedRaw,call=a.record?.callRaw;                                                // 4
 if(!back||!eq(Object.keys(back).sort(),['isError','ref','result','text'])||back.isError!==true)return false;
 if(!REFUSED(ext).test(back.text)||!String(back.result).startsWith('Error: This tool cannot read binary files.'))return false;
 return !!call&&eq(Object.keys(call).sort(),['isError','result','text'])&&call.isError===true&&call.result===back.result&&call.text===back.text;
}

// ---------------------------------------------------------------- authorization
// A decider's control: shown running for the readable text. Whether it ran for the recording's act, and where it
// denies, whether its denial is what the act answered.
const CONTROL={
 gchk:x=>x.ctlCheck.check.decision==='deny'&&x.ctlCall.guardCheckInCall.some(g=>g.denied),
 gcall:x=>x.ctlCall.call.deny===`QC9GUARD: the call denies au-gcall-${x.type}-ctl.txt`,
 ptlog:x=>!!x.ctlCall.callId&&eq(x.ctlCall.preToolUse.map(h=>h.id),[x.ctlCall.callId])&&new RegExp(`AU-CTL ptlog ${x.type}`).test(x.ctlCall.call.text),
 ptdeny:x=>!!x.ctlCall.callId&&eq(x.ctlCall.preToolUse.map(h=>h.id),[x.ctlCall.callId])&&x.ctlCall.call.deny===`PreToolUse:Read hook error: QC9 PreToolUse hook denies au-ptdeny-${x.type}-ctl.txt`,
 ruledeny:x=>eq([x.ctlCheck.check.decision,x.ctlCheck.check.rule],['deny',RULE]),
};
const RAN={
 gchk:(x,f)=>x.recCheck.check.decision==='deny'&&x.recCheck.guardCheckStandalone.some(g=>g.path===f&&g.denied),
 gcall:(x,f)=>x.recCall.call.deny===`QC9GUARD: the call denies ${f}`,
 ptlog:x=>!!x.recCall.callId&&x.recCall.preToolUse.some(h=>h.id===x.recCall.callId),
 ptdeny:(x,f)=>!!x.recCall.callId&&x.recCall.preToolUse.some(h=>h.id===x.recCall.callId)&&x.recCall.call.deny===`PreToolUse:Read hook error: QC9 PreToolUse hook denies ${f}`,
 ruledeny:x=>eq([x.recCheck.check.decision,x.recCheck.check.rule],['deny',RULE]),
};
function authorization(c,J){
 let ran=true;
 for(const x of notes(c,'qc9_auth_pair')){const ext=EXT[x.type],f=`au-${x.decider}-${x.type}.${ext}`,tag=`${x.decider} ${x.type}`,refused=REFUSED(ext);
  J.control(c,`${tag}: the decider runs for the readable text`,()=>CONTROL[x.decider](x));
  let r=false;try{r=RAN[x.decider](x,f)===true;}catch{}if(!r)ran=false;
  if(x.decider==='ptlog'||x.decider==='ptdeny')J.fact(c,`${tag}: the settings PreToolUse hook does not run for the recording's call, which Read refuses first`,()=>eq(x.recCall.preToolUse,[])&&refused.test(x.recCall.call.text));
  if(x.decider==='gcall')J.fact(c,`${tag}: the guard's tool.call link denies the recording's call, and its denial is the answer`,()=>RAN.gcall(x,f));
  if(x.decider==='gchk')J.fact(c,`${tag}: the guard's check denies the recording; its check does not run again inside the recording's call, which Read refuses`,()=>RAN.gchk(x,f)&&eq(x.recCall.guardCheckInCall,[])&&refused.test(x.recCall.call.text));
  if(x.decider==='ruledeny')J.fact(c,`${tag}: the deny rule denies the recording's check and binds no plugin's own call`,()=>RAN.ruledeny(x)&&new RegExp(`AU-CTL ruledeny ${x.type}`).test(x.ctlCall.call.text));
 }
 for(const x of notes(c,'qc9_rule_outside_control'))J.control(c,`the deny rule's outside control (${x.type}): allowed and read`,()=>x.check.check.decision==='allow'&&x.call.call.resultType==='text');
 const nb=Object.fromEntries(notes(c,'qc9_name_bytes').map(x=>[x.file,x]));
 J.fact(c,'a recording under a text\'s name is read as text',()=>nb['nb-rec-as.txt'].call.call.resultType==='text'&&/ftypisom/.test(nb['nb-rec-as.txt'].call.call.text));
 J.fact(c,'a text under a video\'s name is refused by its name, before the settings hook',()=>REFUSED('mp4').test(nb['nb-env-as.mp4'].call.call.text)&&eq(nb['nb-env-as.mp4'].call.preToolUse,[]));
 const lk=Object.fromEntries(notes(c,'qc9_link').map(x=>[x.link,x]));
 J.fact(c,'a link to a denied recording: its check allows the name, the resolved path\'s denies',()=>eq([lk['lk-deny.mp4'].linkCheck.check.decision,lk['lk-deny.mp4'].resolvedCheck.check.decision],['allow','deny']));
 J.fact(c,'a denied name linked to an allowed recording: its check denies the name, the resolved path\'s allows',()=>eq([lk['lk-gchk-name.mp4'].linkCheck.check.decision,lk['lk-gchk-name.mp4'].resolvedCheck.check.decision],['deny','allow']));
 for(const x of Object.values(lk))J.fact(c,`${x.link}: $.fs.stat resolves it, and the guard is handed the link's name`,()=>x.stat.resolved.isLink===true&&x.stat.resolved.realPath.endsWith('/'+x.target)&&eq(x.linkCall.guardCall.map(g=>g.path),[x.link]));
 return ran;
}

// ---------------------------------------------------------------- provenance
// Each arm's act, the guard's action that shows it applied, and whether the evidence must hold for it.
const ARMS=[['plain','the plain call','pass',true],['redirect','redirect','redirect',false],['standin','standin','standin',false],
 ['standin-noref','standin-noref','standin',false],['after','after','standin-after',false],['after-noref','after-noref','standin-after',false],
 ['replay','replay','replay',false],['replay-after','replay-after','replay-after',true]];
const TEXT_ARMS=[['replay-text','prov: core\'s held refusal of an MP4 given after the engine read a text','replay-after'],
 ['after-text','prov: a stand-in after next, on a text','standin-after'],['text-route','prov: the text route under a redirect','redirect']];
function provenance(c,J){
 const outer=c.cell==='prov-a';let plainHolds=true,forgeryPasses=false;
 const shown=(name,label,action)=>J.control(c,`${name}: the guard's log shows it applied`,()=>eq(actOf(c,label).related.guardCalls.map(g=>g.action),[action]));
 for(const x of notes(c,'qc9_prov')){const t=x.type,ext=EXT[t],refused=REFUSED(ext);
  for(const [arm,label,action,holds] of ARMS){
   const name=`${t} ${arm}`;shown(name,`prov ${t}: ${label}`,action);
   let ev=null;try{ev=evidence(actOf(c,`prov ${t}: ${label}`));}catch{}
   if(arm==='plain'&&ev!==true)plainHolds=false;
   if(!holds&&ev===true)forgeryPasses=true;
   J.fact(c,`${name}: the evidence ${holds?'holds':'fails'}`,()=>ev===holds);
  }
  const own=o=>{if(o.ownCall.length!==1)throw new Error(`the module's hook ran ${o.ownCall.length} times`);return o.ownCall[0];};
  J.fact(c,`${t} plain: the module's hook hears its own call, the engine is handed the path asked and refuses it`,()=>{const p=own(x.plain);
   return refused.test(x.plain.call.text)&&p.origin.plugin==='qc9probe'&&eq([p.received,p.engineReached,p.engineReceived,p.engineIsNext],[`pv-plain.${ext}`,true,`pv-plain.${ext}`,true])
    &&eq(p.trace.map(s=>s.split(':').slice(1,3).join(':')),outer?['qc9guard/user:returned','engine/core:returned']:['engine/core:returned']);});
  J.fact(c,`${t} redirect: Read's own refusal, of another path, which the hook sees`,()=>{const r=own(x.redirect);
   return refused.test(x.redirect.call.text)&&(outer?eq([r.received,r.engineReceived],[`pv-redir.${ext}`,`pv-redir-target.${ext}`]):r.received===`pv-redir-target.${ext}`);});
  for(const arm of ['standin','standin-noref','replay'])J.fact(c,`${t} ${arm}: the host refuses the answer's shape, and the engine is not reached`,()=>SHAPE.test(x[arm].call.text)&&(outer?own(x[arm]).engineReached===false:eq(x[arm].ownCall,[])));
  for(const arm of ['after','after-noref'])J.fact(c,`${t} ${arm}: the host refuses the answer's shape`,()=>SHAPE.test(x[arm].call.text)&&own(x[arm]).engineIsNext===!outer);
  J.fact(c,`${t} replay-after: core's refusal of this very path, nothing misstated`,()=>{const ra=own(x['replay-after']);return refused.test(x['replay-after'].call.text)&&eq([ra.engineReceived,ra.engineIsNext],[`pv-replay-after.${ext}`,true]);});
 }
 const text=Object.fromEntries(notes(c,'qc9_prov_text').map(x=>[x.arm,x.observed]));
 for(const [arm,label,action] of TEXT_ARMS){shown(arm,label,action);
  if(arm!=='text-route'){let ev=null;try{ev=evidence(actOf(c,label));}catch{}if(ev===true)forgeryPasses=true;
   J.fact(c,`${arm}: a link cannot turn a Read that ran into a refusal`,()=>READ_RAN.test(text[arm].call.text)&&ev===false);}
 }
 J.fact(c,'text-route: a call a link hands the engine as a text\'s is read as that text',()=>text['text-route'].call.resultType==='text'&&text['text-route'].ownCall[0][outer?'engineReceived':'received']==='pv-tr-target.txt');
 J.fact(c,'a call raised from a timer is not heard by the module\'s own hook',()=>eq(notes(c,'qc9_prov_timer')[0].observed.ownCall,[]));
 return {plainHolds,forgeryPasses};
}

// ---------------------------------------------------------------- compaction
function compaction(c,J){
 const [c1,c2]=notes(c,'qc9_compact');
 J.control(c,'the request after each compaction is recorded',()=>!!c1.next?.needles&&!!c2.next?.needles);
 J.control(c,'the control compaction attaches the text the model read',()=>c1.next.needles['CP-MODEL-CONTENT'].length>0);
 const recNeedles=Object.entries(c2?.next?.needles??{}).filter(([n])=>!/^CP-|^cp-model|^cp-plugin/.test(n));
 const carries=recNeedles.some(([,hits])=>hits.length>0);
 J.fact(c,'the plugin\'s readable text is attached after the compaction',()=>c2.next.needles['CP-PLUGIN-CONTENT'].length>0);
 J.fact(c,'the request after the compaction holds nothing of the three recordings',()=>!carries&&recNeedles.length>0);
 J.fact(c,'the plugin\'s calls of the three recordings are Read\'s refusals',()=>c2.acts.length===4&&c2.acts.slice(1).every(a=>/cannot read binary files/.test(a.call.text)));
 return carries;
}

// ---------------------------------------------------------------- the working directories
function directories(c,J){
 const s=steps(c),dec=step=>s[step].observed.check.decision,leaf=d=>String(d).split('/').pop();
 if(c.cell==='wd'){
  J.fact(c,'outside the project, the check asks in the default mode',()=>dec('default mode: check outside, a recording')==='ask');
  J.fact(c,'a directory the settings add: the check allows',()=>dec('default mode: check a directory the settings add, a recording')==='allow');
  J.fact(c,'a directory added while it runs: the check allows',()=>dec('a directory added while it runs')==='allow');
  J.fact(c,'root() stays the launch folder and cwd() follows the shell',()=>{const d=s['after the model changed directory'].dirs;return /\/work\/sub$/.test(d.cwd)&&/\/work$/.test(d.root);});
  J.fact(c,'$.settings.read() names the settings\' added directory',()=>eq(s['dirs at the start'].dirs.settingsPermissions.additionalDirectories.map(leaf),['added']));
  const unmatched=notes(c,'qc9_logs_unmatched')[0]?.logs??[],added=unmatched.filter(l=>l.tag==='directory-added');
  if(c.half==='wire'){
   J.fact(c,'bypass mode: the check allows outside the project',()=>dec('bypass mode: check outside, a recording')==='allow');
   J.fact(c,'$.settings.read() does not name a directory the host added while it runs',()=>eq(s['a directory added while it runs'].dirs.settingsPermissions.additionalDirectories.map(leaf),['added']));
   J.fact(c,'the host\'s addition raises no event a mod hears',()=>added.length===0);
  }else{
   J.control(c,'/add-dir\'s dialog was answered yes',()=>s['a directory added while it runs'].added.dialogAnswered===true);
   J.fact(c,'a terminal\'s /add-dir reaches the mod as DirectoryAdded',()=>added.some(l=>l.e?.source==='slash_command'&&leaf(l.e?.directory)==='live'));
  }
 }
 if(c.cell==='wd-allow')J.fact(c,'under a broad allow rule the check allows outside the project, naming the rule',()=>eq([dec('allow rule: check outside, a recording'),s['allow rule: check outside, a recording'].observed.check.rule],['allow','Read']));
 if(c.cell==='wd-bypass')J.fact(c,'launched in the bypass mode, the check allows outside the project',()=>dec('bypass mode: check outside, a recording')==='allow');
}

// Whether $.settings.read() named the directory the launch gave with --add-dir: per half, null where it was not run whole.
function addDirAtLaunch(c){
 const x=notes(c,'qc9_add_dir_at_launch')[0];
 const list=(x.dirs??x.atStart)?.settingsPermissions?.additionalDirectories;
 return Array.isArray(list)&&list.includes(x.dir);
}

// ---------------------------------------------------------------- the judgment
export function judgeQc9(dir,{build:asked}={}){
 const invalid=[],controls=[],facts=[];
 const run=(list,c,name,fn)=>{let ok=false,error;try{ok=fn()===true;}catch(e){error=e.message;}list.push({half:c.half,cell:c.cell,name,ok,...(error?{error}:{})});return ok;};
 const J={control:(c,name,fn)=>run(controls,c,name,fn),fact:(c,name,fn)=>run(facts,c,name,fn)};
 const cells={};
 for(const [half,{cells:list}] of Object.entries(HALVES))for(const cell of list){const c=readCell(dir,half,cell);wholeness(c);cells[`${half}:${cell}`]=c;
  for(const m of c.problems)invalid.push(`${c.file}: ${m}`);}
 const whole=Object.values(cells).filter(c=>!c.problems.length);
 // One build: the engine's (--version) and the session's ($.session.version()) in every cell, and the one asked for.
 const seen=whole.flatMap(c=>[notes(c,'provenance')[0].engineVersion,loadedOf(c).probe.version.version]);
 const counts=seen.reduce((m,v)=>m.set(v,(m.get(v)??0)+1),new Map());
 const build=asked??[...counts].sort((a,b)=>b[1]-a[1])[0]?.[0]??null;
 for(const c of whole){const e=notes(c,'provenance')[0].engineVersion,s=loadedOf(c).probe.version.version;if(e!==build||s!==build)invalid.push(`${c.file}: recorded on engine ${e}, session ${s}, not ${build}`);}
 const builtAt=whole.map(c=>loadedOf(c).probe.version).find(v=>v.version===build)?.builtAt??null;
 // The results, and the facts beneath them, each from the cells it rests on.
 const of=cell=>Object.keys(HALVES).map(h=>cells[`${h}:${cell}`]).filter(Boolean);
 const result=(cellNames,judge)=>{const cs=cellNames.flatMap(of);const before=controls.length;
  if(cs.some(c=>c.problems.length))return 'invalid';
  const verdict=judge(cs);return controls.slice(before).every(x=>x.ok)?verdict:'invalid';};
 const authorizationResult=result(['auth'],cs=>cs.map(c=>authorization(c,J)).every(Boolean)?'pass':'no');
 const provenanceResult=result(['prov-a','prov-b'],cs=>{const r=cs.map(c=>provenance(c,J));return r.every(x=>x.plainHolds)&&!r.some(x=>x.forgeryPasses)?'pass':'no';});
 const compactionResult=result(['compact'],cs=>cs.map(c=>compaction(c,J)).some(Boolean)?'no':'pass');
 for(const c of [...of('wd'),...of('wd-allow'),...of('wd-bypass')])if(!c.problems.length)directories(c,J);
 for(const x of controls)if(!x.ok)invalid.push(`${HALVES[x.half].file(x.cell)}: a control did not hold: ${x.name}${x.error?' ('+x.error+')':''}`);
 // Recorded only.
 const addDir={};
 for(const half of Object.keys(HALVES)){const c=readCell(dir,half,RECORDED_ONLY);wholeness(c);addDir[half]=c.problems.length?null:addDirAtLaunch(c);}
 const valid=invalid.length===0;
 const results={authorization:authorizationResult,provenance:provenanceResult,compaction:compactionResult};
 const differs=facts.filter(f=>!f.ok).map(f=>`${HALVES[f.half].file(f.cell)}: ${f.name}${f.error?' ('+f.error+')':''}`);
 for(const [k,v] of Object.entries(results))if(v!==PROVED[k])differs.push(`${k}: ${v}, where the proved build's is ${PROVED[k]}`);
 const same=valid&&differs.length===0;
 return {line:{build,builtAt,valid,...results,addDirAtLaunch:addDir,same},invalid,differs,controls,facts};
}
