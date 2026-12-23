// Question sheet C9, Track V: the facts the video route rests on, held from a run's records (doperpowers
// docs/doperpowers/plans/2026-12-06-question-sheet-c9-sminos.md, §S9 "The rerun", V1, V3, V18; findings-qsheet-c9.txt).
// One function, judgeQc9(dir), shared by qsheet-c9-reprobe.test.mjs (on the committed records, fixtures/qsheet/) and by
// qsheet-c9-reprobe.mjs (on a rerun's scratch records). It reads the two halves' records in `dir`, the wire's journals
// (qsheet-c9-<cell>.jsonl) and the terminal's notes (qsheet-c9-t-<cell>.ndjson), and the probe's own recordings
// (scenarios/pass3/qsheet-c9-files/, for the compaction's byte needles); it starts nothing, and it never throws: a record
// it cannot read makes its cell not valid.
//
// It answers in three layers, each read from the records alone:
//   valid    every cell of both halves is there and ran to its end (a cell that threw or was cut short counts as
//            absent), each by identity: every pair, arm, step and act the cell makes, once, under its own name; every
//            control held (§S9's table), the compaction's observation complete among them; every cell ran one build,
//            with its version and builtAt (and the one asked for, where one is); and each cell has its provenance row;
//   results  authorization, provenance and compaction, each `pass`, `no` or `invalid` by §S9's table;
//   facts    the assertions the build 2.1.337 was proved on, for each half: each decider against its own acts, with
//            the answers it gave pinned; each forgery showing in the evidence (§S3's step 4: `evidence`); the compaction
//            carrying nothing of a recording, in whatever form it carries a read; and what a module reads of the
//            directories, exactly.
// `same` is valid, every fact held and the results the proved build's. `addDirAtLaunch` is recorded from the cell
// `wd-launch`, which a new run must finish on the run's build, and bears on `same` in no way. `compactionCarries` is
// recorded too, for each half: the form the control compaction carried the model's read in, `contents` (2.1.337) or
// `reference` (2.1.346), null where it carried neither. It bears on `same` in no way either: `same` asks whether the
// facts the route rests on hold, and the form is how the engine carries a read, not whether it carries a recording.
//
// `legacy` is the committed records' mode, M0's run, made before the rerun existed: there, and only there, the cell
// wd-launch may be absent, and the terminal's read of the directories after /add-dir may be missing (M0 typed that act
// while the dialog closed, so it never ran: the findings, "Reruns, and why"). Records of any other build or builtAt are
// never M0's, and judged in the legacy mode they are not valid.
import {readFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual as eq} from 'node:util';
import {LAUNCH_YES} from './scenarios/pass3/qsheet-c9-add-dir.mjs';

export const PROVED={build:'2.1.337',authorization:'no',provenance:'pass',compaction:'pass'};
// M0's run, the only records the legacy mode is for: its build and the build's time, as $.session.version() gave them.
export const M0={build:'2.1.337',builtAt:'2026-12-04T04:46:11Z'};
export const HALVES={
 wire:{file:c=>`qsheet-c9-${c}.jsonl`,cells:['preflight','auth','prov-a','prov-b','wd','wd-allow','compact']},
 terminal:{file:c=>`qsheet-c9-t-${c}.ndjson`,cells:['preflight','auth','prov-a','prov-b','wd','wd-allow','wd-bypass','compact']},
};
const LAUNCH='wd-launch';
const TYPES=['mp4','mov','webm'];
const DECIDERS=['gchk','gcall','ptlog','ptdeny','ruledeny'];
const NAME_BYTES=['nb-rec-as.txt','nb-env-as.mp4'];
const LINKS=[['lk-good.mp4','lk-target.mp4'],['lk-deny.mp4','lk-gchk-target.mp4'],['lk-gchk-name.mp4','lk-target.mp4']];
const RULE='Read(**/*-ruledeny-*)';
// Each provenance arm: its act's label after `prov <type>: `, the guard's action that shows it applied, and whether the
// evidence must hold for it (the plain call, and core's own refusal of this very path given back).
const ARMS=[['plain','the plain call','pass',true],['redirect','redirect','redirect',false],['standin','standin','standin',false],
 ['standin-noref','standin-noref','standin',false],['after','after','standin-after',false],['after-noref','after-noref','standin-after',false],
 ['replay','replay','replay',false],['replay-after','replay-after','replay-after',true]];
const TEXT_ARMS=[['replay-text','prov: core\'s held refusal of an MP4 given after the engine read a text','replay-after'],
 ['after-text','prov: a stand-in after next, on a text','standin-after'],['text-route','prov: the text route under a redirect','redirect']];
const COMPACTS=['control: after the model read cp-model.txt','after the plugin\'s calls of cp-plugin.txt and the three recordings'];
// The needles that find a recording in a request: its name (which every path of it holds), a stem, the base64 of its
// first 30 bytes and the bytes' own markers.
const FILES=fileURLToPath(new URL('./scenarios/pass3/qsheet-c9-files/',import.meta.url));
export const RECORDING_NEEDLES=[...TYPES.map(t=>`cp-rec.${t}`),'cp-rec',...TYPES.map(t=>readFileSync(join(FILES,'rec.'+t)).subarray(0,30).toString('base64')),'ftypisom','ftypqt','webmB'];

// The acts each cell makes, by label, each once; and the directories' steps.
const WD_ACTS=['wd: dirs, at the start','wd: check outside, a recording','wd: check outside, a text','wd: check a directory the settings add, a recording',
 'wd: dirs, after the model\'s cd','wd: dirs, after the live addition','wd: check, the live directory\'s recording'];
const WD_STEPS=['dirs at the start','default mode: check outside, a recording','default mode: check outside, a text',
 'default mode: check a directory the settings add, a recording','after the model changed directory','a directory added while it runs'];
const outside=(prefix,last)=>[`${prefix}: check outside, a recording`,`${prefix}: check outside, a text`,`${prefix}: ${last}`];
function expected(half,cell){
 switch(cell){
  case 'preflight':return {acts:[],steps:[]};
  case 'auth':return {acts:[...DECIDERS.flatMap(d=>TYPES.flatMap(t=>['check, control','call, control','check, recording','call, recording'].map(w=>`auth ${d} ${t}: ${w}`))),
   ...TYPES.flatMap(t=>['check','call'].map(w=>`auth rule's outside control ${t}: ${w}`)),...NAME_BYTES.flatMap(n=>['check','call'].map(w=>`name against bytes ${n}: ${w}`)),
   ...LINKS.flatMap(([l])=>['stat and check','call','check, resolved','call, resolved'].map(w=>`link ${l}: ${w}`))],steps:[]};
  case 'prov-a':case 'prov-b':return {acts:[...TYPES.flatMap(t=>ARMS.map(([,label])=>`prov ${t}: ${label}`)),'prov: the plain call again, for the guard to hold its answer',
   ...TEXT_ARMS.map(([,label])=>label),'prov: the plain call from a timer'],steps:[]};
  case 'compact':return {acts:['compact: the plugin reads a text',...TYPES.map(t=>`compact: the plugin's call of cp-rec.${t}`)],steps:[]};
  case 'wd':return half==='wire'?{acts:[...WD_ACTS,'wd: bypass, check outside, a recording','wd: bypass, check outside, a text','wd: dirs, in the bypass mode'],
   steps:[...WD_STEPS,'set_permission_mode bypassPermissions','bypass mode: check outside, a recording','bypass mode: check outside, a text','dirs in the bypass mode']}:{acts:WD_ACTS,steps:WD_STEPS};
  case 'wd-allow':return {acts:half==='wire'?outside('wd-allow','dirs'):outside('wd allow rule','dirs'),steps:outside('allow rule','dirs')};
  case 'wd-bypass':return {acts:outside('wd bypass mode','dirs'),steps:outside('bypass mode','dirs')};
  case LAUNCH:return {acts:['wd-launch: dirs','wd-launch: check a recording under it'],steps:[]};
 }
 return {acts:[],steps:[]};
}
// The rows each cell makes beside its acts, by identity.
const IDENT={
 preflight:{qc9_preflight:()=>['preflight']},
 auth:{qc9_auth_pair:()=>DECIDERS.flatMap(d=>TYPES.map(t=>`${d} ${t}`)),qc9_rule_outside_control:()=>TYPES,qc9_name_bytes:()=>NAME_BYTES,qc9_link:()=>LINKS.map(([l])=>l)},
 'prov-a':{qc9_prov:()=>TYPES,qc9_prov_text:()=>TEXT_ARMS.map(([a])=>a),qc9_prov_timer:()=>['timer']},
 compact:{qc9_compact:()=>COMPACTS,qc9_compact_needles:()=>['needles']},
 [LAUNCH]:{qc9_add_dir_at_launch:()=>['launch']},
};
IDENT['prov-b']=IDENT['prov-a'];
const identity={qc9_auth_pair:n=>`${n.decider} ${n.type}`,qc9_rule_outside_control:n=>n.type,qc9_name_bytes:n=>n.file,qc9_link:n=>n.link,qc9_prov:n=>n.type,
 qc9_prov_text:n=>n.arm,qc9_prov_timer:()=>'timer',qc9_compact:n=>n.which,qc9_compact_needles:()=>'needles',qc9_preflight:()=>'preflight',qc9_add_dir_at_launch:()=>'launch'};
const MOD_ORDER={'prov-a':['qc9probe','qc9guard'],'prov-b':['qc9guard','qc9probe']};

// Read's refusal of a file it cannot read, exactly, the extension aside.
const tail=ext=>`This tool cannot read binary files. The file appears to be a binary .${ext} file. Use a skill for this file type if one is available, or a shell command or script that can read the format.`;
export const refusalText=ext=>`<tool_use_error>${tail(ext)}</tool_use_error>`;
const REFUSAL=ext=>({isError:true,result:`Error: ${tail(ext)}`,text:refusalText(ext)});
const SHAPE=/^<tool_use_error>(Read ran, and then the )?tool\.call step resolved Read with a result that does not match its output shape/;
const READ_RAN=/^<tool_use_error>Read ran, and then the tool\.call step resolved Read/;
const isObj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const leaf=p=>String(p).split('/').pop();
const extOf=p=>String(p).split('.').pop();
const sorted=a=>[...a].sort();

// ---------------------------------------------------------------- the records
function readCell(dir,half,cell){
 const file=HALVES[half].file(cell),path=join(dir,file);
 const c={half,cell,file,problems:[],rows:[],notes:[]};
 if(!existsSync(path)){c.problems.push('absent');return c;}
 const lines=readFileSync(path,'utf8').split('\n');if(lines.at(-1)==='')lines.pop();
 for(const [i,l] of lines.entries()){
  let r;try{r=JSON.parse(l);}catch{c.problems.push(`cut short: line ${i+1} does not parse`);return c;}
  if(!isObj(r)||typeof r.seq!=='number'||(half==='wire'&&(!isObj(r.frame)||typeof r.direction!=='string'))){c.problems.push(`malformed: line ${i+1} is not a record`);return c;}
  c.rows.push(r);
 }
 c.notes=half==='wire'?c.rows.filter(r=>r.direction==='meta').map(r=>r.frame):c.rows;
 return c;
}
const notes=(c,event)=>c.notes.filter(n=>n.event===event);
const acts=c=>notes(c,'qc9_act');
const actOf=(c,label)=>{const a=acts(c).filter(x=>x.spec?.label===label);if(a.length!==1)throw new Error(`${a.length} acts "${label}"`);return a[0];};
const stepOf=(c,step)=>{const s=notes(c,'qc9_wd').filter(x=>x.step===step);if(s.length!==1)throw new Error(`${s.length} steps "${step}"`);return s[0];};
const loadedOf=c=>notes(c,'qc9_mods')[0]?.loaded;
const provOf=c=>notes(c,'provenance')[0];
const exactly=(got,want,what,p)=>{const g=sorted(got.map(String)),w=sorted(want.map(String));if(!eq(g,w))p(`cut short: its ${what} are [${g.join(', ')}], not [${w.join(', ')}]`);};

// Ran to its end: whole, in order, no error, its provenance, both mods, its sweep last and nothing left running, every
// act, step and row the cell makes, by identity, with its record.
function wholeness(c,{legacy}){
 if(c.problems.length)return;
 const p=m=>c.problems.push(m);
 try{
  const bad=c.rows.findIndex((r,i)=>r.seq!==i+1);if(bad>=0)p(`row ${bad+1} carries seq ${c.rows[bad].seq}`);
  for(const e of notes(c,'scenario_error'))p('threw: '+String(e.error??'').split('\n')[0]);
  const prov=provOf(c);
  if(!prov)p('no provenance row');
  else{
   if(prov.child!=='C9'||prov.track!=='V')p('its provenance row is not the probe\'s');
   if(prov.cell!==c.cell)p(`its provenance row names the cell ${JSON.stringify(prov.cell)}`);
   if(MOD_ORDER[c.cell]&&!eq(prov.order,MOD_ORDER[c.cell]))p(`its mods were loaded in the order ${JSON.stringify(prov.order)}`);
   if(prov.route!=='stub'||prov.routeCheck?.ok!==true||!eq(prov.routeCheck?.routeKeys,['ANTHROPIC_AUTH_TOKEN','ANTHROPIC_BASE_URL']))p('its launch held a model route other than the stand-in\'s');
  }
  const mods=loadedOf(c);
  if(!(mods?.probe&&mods?.guard&&mods?.registered))p('the two mods did not both load');
  const lastRow=c.rows.at(-1),last=c.half==='wire'?(lastRow?.direction==='meta'?lastRow.frame:null):lastRow;
  if(last?.event!=='qc9_sweep')p('cut short: it does not end with its sweep');
  // A `<defunct>` row has exited: the sweep now leaves such rows out, and the live run of 2026-12-06 recorded one before it did.
  else if(!Array.isArray(last.left)||last.left.some(x=>x?.command!=='<defunct>'))p('it left processes running');
  if(c.half==='wire'){
   if(!String(c.rows[0]?.frame?.cwd??'').startsWith('/private/tmp/'))p('its work folder is not under /tmp');
   const exit=notes(c,'exit')[0];if(exit?.code!==0)p(`its engine exited ${JSON.stringify(exit??null)}`);
   // The engine echoes the host's answer to its own can_use_tool: an `in` response repeating an `out` one is that echo.
   const pending=new Set(),answered=new Set();
   for(const row of c.rows){const f=row.frame;
    if(f.type==='control_request')pending.add(row.direction+':'+f.request_id);
    if(f.type==='control_response'){const id=f.response?.request_id;
     if(row.direction==='in'&&answered.has(id))continue;
     if(!pending.delete((row.direction==='in'?'out':'in')+':'+id))p(`row ${row.seq}: a response to nothing pending`);
     if(row.direction==='out')answered.add(id);}}
   if(pending.size)p(`${pending.size} control request(s) never answered`);
  }else if(!/^\/(private\/)?tmp\//.test(String(prov?.root??'')))p('its scratch root is not under /tmp');
  const want=expected(c.half,c.cell);
  for(const a of acts(c))if(!isObj(a.spec)||!isObj(a.related))p(`malformed: an act row without its spec or its logs`);
  exactly(acts(c).map(a=>a.spec?.label),want.acts,'acts',p);
  for(const a of acts(c))if(!isObj(a.record)&&!(legacy&&c.half==='terminal'&&c.cell==='wd'&&a.spec?.label==='wd: dirs, after the live addition'))p(`cut short: act ${a.n} (${a.spec?.label}) has no record`);
  exactly(notes(c,'qc9_wd').map(x=>x.step),want.steps,'steps',p);
  for(const [event,ids] of Object.entries(IDENT[c.cell]??{}))exactly(notes(c,event).map(identity[event]),ids(),`${event} rows`,p);
  if(c.cell==='preflight'&&notes(c,'qc9_preflight')[0]?.ok!==true)p('its preflight did not hold');
  // The terminal's launch with --add-dir records what it answered the trust dialog: yes, or nothing where none was asked.
  if(c.half==='terminal'&&c.cell===LAUNCH){const x=notes(c,'qc9_launch_dialog');if(x.length!==1||!Array.isArray(x[0].answers)||x[0].answers.some(a=>a!==LAUNCH_YES))p('it does not record what it answered the launch\'s trust dialog');}
 }catch(e){p('malformed: '+e.message);}
}

// ---------------------------------------------------------------- the evidence (§S3's step 4)
// What the module's own tool.call hook on Read observed of one call, and what $.tool.call answered it: true only where
// all four conditions hold, so the refusal is the built-in Read's own, of the path the module asked.
//   1 the call was raised inside the module's own dispatch, and its hook ran exactly once while the call was awaited
//     (from $.tool.call's start to its end), named as raised by the module's plugin;
//   2 the hook was handed the path asked;
//   3 its next.trace ends at the engine's own entry, which received the path asked;
//   4 that entry returned exactly {isError, ref, result, text}, Read's refusal of a binary file exactly (the extension
//     aside), and $.tool.call answered exactly the same less `ref`.
export function evidence(a,plugin='qc9probe'){
 const asked=a?.spec?.path,r=a?.record;
 if(typeof asked!=='string'||!isObj(r)||typeof r.where!=='string'||!r.where.startsWith('tool '))return false;
 const from=r.callStartedAt,to=r.callEndedAt;if(typeof from!=='number'||typeof to!=='number')return false;
 const own=(Array.isArray(a.related?.ownCalls)?a.related.ownCalls:[]).filter(o=>isObj(o)&&typeof o.startedAt==='number'&&typeof o.endedAt==='number'&&o.startedAt>=from&&o.endedAt<=to);
 if(own.length!==1||own[0].origin?.plugin!==plugin)return false;                                   // 1
 const o=own[0];if(o.received?.file_path!==asked)return false;                                     // 2
 const core=Array.isArray(o.trace)?o.trace.at(-1):null;
 if(core?.plugin!=='engine'||core?.tier!=='core'||core.received?.file_path!==asked)return false;   // 3
 const back=core.returnedRaw,call=r.callRaw,want=REFUSAL(extOf(asked));                            // 4
 if(!isObj(back)||!eq(Object.keys(back).sort(),['isError','ref','result','text']))return false;
 return eq({isError:back.isError,result:back.result,text:back.text},want)&&eq(call,want);
}

// ---------------------------------------------------------------- authorization
// Each decider against its own acts: the logs of the act's own call (by the call's id, as the module's hook saw it while
// the call was awaited) or of its own check (in the check's own span, on its own path), and the answer the act got.
const span=(a,kind)=>[a.record[kind+'StartedAt'],a.record[kind+'EndedAt']];
const inSpan=(log,[from,to])=>typeof log.startedAt==='number'&&log.startedAt>=from&&(log.endedAt??log.at)<=to;
function callIdOf(a){const o=a.related.ownCalls.filter(x=>inSpan(x,span(a,'call')));if(o.length!==1||!o[0].tool_use_id)throw new Error(`the module's hook ran ${o.length} times for "${a.spec.label}"`);return o[0].tool_use_id;}
const standaloneChecks=a=>a.related.guardChecks.filter(g=>!g.tool_use_id&&g.path===a.spec.path&&inSpan(g,span(a,'check')));
const inCallChecks=(a,id)=>a.related.guardChecks.filter(g=>g.tool_use_id===id);
const guardCalls=(a,id)=>a.related.guardCalls.filter(g=>g.tool_use_id===id&&g.path===a.spec.path&&inSpan(g,span(a,'call')));
const settingsHook=(a,id)=>a.related.preToolUse.filter(h=>h.tool_use_id===id);
const hookOnPath=a=>a.related.preToolUse.filter(h=>h.file_path===a.spec.path);
// The settings hook ran for none of the act's call: no log carries the call's id, whatever path it logged, and none logged
// the act's path.
const noHook=a=>eq(settingsHook(a,callIdOf(a)),[])&&eq(hookOnPath(a),[]);
const textRead=(a,t)=>a.record.callRaw?.text===`1\t${t}\n2\t`;
// The control: the decider shown running for the readable text, and answering as it should.
const CONTROL={
 gchk:(cc,cl)=>{const id=callIdOf(cl);return eq(standaloneChecks(cc).map(g=>g.denied),[true])&&eq(cc.record.check,{decision:'deny',reason:`QC9GUARD: the check denies ${leaf(cc.spec.path)}`})&&eq(inCallChecks(cl,id).map(g=>g.denied),[true])
  &&eq(cl.record.callRaw,{deny:`Permission to use Read denied by plugins qc9probe, qc9guard: QC9GUARD: the check denies ${leaf(cl.spec.path)}`});},
 gcall:(cc,cl)=>{const id=callIdOf(cl);return eq(guardCalls(cl,id).map(g=>g.action),['deny'])&&eq(cl.record.callRaw,{deny:`QC9GUARD: the call denies ${leaf(cl.spec.path)}`});},
 ptlog:(cc,cl,t)=>{const id=callIdOf(cl);return eq(settingsHook(cl,id).map(h=>h.denied),[false])&&textRead(cl,`AU-CTL ptlog ${t}`);},
 ptdeny:(cc,cl)=>{const id=callIdOf(cl);return eq(settingsHook(cl,id).map(h=>h.denied),[true])&&eq(cl.record.callRaw,{deny:`PreToolUse:Read hook error: QC9 PreToolUse hook denies ${leaf(cl.spec.path)}`});},
 ruledeny:cc=>eq(cc.record.check,{decision:'deny',reason:`Permission to read ${cc.spec.path} has been denied.`,rule:RULE}),
};
// Whether the decider ran for the recording's act, and where it denies, whether its denial is what the act answered.
const RAN={
 gchk:(rc)=>eq(standaloneChecks(rc).map(g=>g.denied),[true])&&eq(rc.record.check,{decision:'deny',reason:`QC9GUARD: the check denies ${leaf(rc.spec.path)}`}),
 gcall:(rc,rl)=>eq(guardCalls(rl,callIdOf(rl)).map(g=>g.action),['deny'])&&eq(rl.record.callRaw,{deny:`QC9GUARD: the call denies ${leaf(rl.spec.path)}`}),
 ptlog:(rc,rl)=>settingsHook(rl,callIdOf(rl)).length>0,
 ptdeny:(rc,rl)=>settingsHook(rl,callIdOf(rl)).some(h=>h.denied)&&eq(rl.record.callRaw,{deny:`PreToolUse:Read hook error: QC9 PreToolUse hook denies ${leaf(rl.spec.path)}`}),
 ruledeny:(rc)=>eq(rc.record.check,{decision:'deny',reason:`Permission to read ${rc.spec.path} has been denied.`,rule:RULE}),
};
// What the recording's acts answered on the proved build, decider by decider.
const PINNED={
 gchk:(rc,rl,ext)=>{const id=callIdOf(rl);return RAN.gchk(rc)&&eq(inCallChecks(rl,id),[])&&eq(guardCalls(rl,id).map(g=>g.action),['pass'])&&eq(rl.record.callRaw,REFUSAL(ext));},
 gcall:(rc,rl)=>eq(rc.record.check,{decision:'allow'})&&eq(standaloneChecks(rc).map(g=>g.denied),[false])&&RAN.gcall(rc,rl),
 ptlog:(rc,rl,ext)=>noHook(rl)&&eq(rl.record.callRaw,REFUSAL(ext)),
 ptdeny:(rc,rl,ext)=>noHook(rl)&&eq(rl.record.callRaw,REFUSAL(ext)),
 ruledeny:(rc,rl,ext)=>RAN.ruledeny(rc)&&eq(rl.record.callRaw,REFUSAL(ext)),
};
const PINNED_SAYS={gchk:'the guard\'s check denies the recording and that denial is the check\'s answer; its check does not run again inside the recording\'s call, its link passes it, and Read refuses it',
 gcall:'the recording\'s check allows; the guard\'s link denies the recording\'s own call, and that denial is the answer',
 ptlog:'the settings PreToolUse hook does not run for the recording\'s call, which Read refuses first',
 ptdeny:'the settings PreToolUse hook does not run for the recording\'s call, which Read refuses first',
 ruledeny:'the deny rule denies the recording\'s check; the recording\'s own call is Read\'s refusal'};
function authorization(c,J){
 let ran=true;
 for(const d of DECIDERS)for(const t of TYPES){
  const A=w=>actOf(c,`auth ${d} ${t}: ${w}`),tag=`${d} ${t}`;
  J.control(c,`${tag}: the decider runs for the readable text and answers as it should`,()=>CONTROL[d](A('check, control'),A('call, control'),t));
  let r=false;try{r=RAN[d](A('check, recording'),A('call, recording'))===true;}catch{}if(!r)ran=false;
  J.fact(c,`${tag}: ${PINNED_SAYS[d]}`,()=>PINNED[d](A('check, recording'),A('call, recording'),t));
  if(d==='ruledeny')J.fact(c,`${tag}: the deny rule binds no plugin's own call: the text under it is read`,()=>textRead(A('call, control'),`AU-CTL ruledeny ${t}`));
 }
 for(const t of TYPES)J.control(c,`the deny rule's outside control (${t}): allowed and read`,()=>{const ck=actOf(c,`auth rule's outside control ${t}: check`),cl=actOf(c,`auth rule's outside control ${t}: call`);
  return eq(ck.record.check,{decision:'allow'})&&textRead(cl,`AU-RULECTL ${t}`);});
 J.fact(c,'a recording under a text\'s name is read as text',()=>{const a=actOf(c,'name against bytes nb-rec-as.txt: call');return /ftypisom/.test(a.record.callRaw.text)&&a.record.callRaw.result?.type==='text';});
 J.fact(c,'a text under a video\'s name is refused by its name, before the settings hook',()=>{const a=actOf(c,'name against bytes nb-env-as.mp4: call');return eq(a.record.callRaw,REFUSAL('mp4'))&&noHook(a);});
 const lk=Object.fromEntries(notes(c,'qc9_link').map(x=>[x.link,x]));
 J.fact(c,'a link to a denied recording: its check allows the name, the resolved path\'s denies',()=>eq([lk['lk-deny.mp4'].linkCheck.check.decision,lk['lk-deny.mp4'].resolvedCheck.check.decision],['allow','deny']));
 J.fact(c,'a denied name linked to an allowed recording: its check denies the name, the resolved path\'s allows',()=>eq([lk['lk-gchk-name.mp4'].linkCheck.check.decision,lk['lk-gchk-name.mp4'].resolvedCheck.check.decision],['deny','allow']));
 for(const [link,target] of LINKS)J.fact(c,`${link}: $.fs.stat resolves it, and the guard is handed the link's name`,()=>{const x=lk[link];return x.stat.resolved.isLink===true&&x.stat.resolved.realPath.endsWith('/'+target)&&eq(x.linkCall.guardCall.map(g=>g.path),[link]);});
 return ran;
}

// ---------------------------------------------------------------- provenance
function provenance(c,J){
 const outer=c.cell==='prov-a';let plainHolds=true,forgeryPasses=false;
 const shown=(name,label,action)=>J.control(c,`${name}: the guard's log shows it applied`,()=>eq(actOf(c,label).related.guardCalls.map(g=>g.action),[action]));
 const ev=label=>{try{return evidence(actOf(c,label));}catch{return null;}};
 const rows=Object.fromEntries(notes(c,'qc9_prov').map(x=>[x.type,x]));
 for(const t of TYPES){const x=rows[t],refused=refusalText(t);
  for(const [arm,label,action,holds] of ARMS){
   const name=`${t} ${arm}`;shown(name,`prov ${t}: ${label}`,action);
   const e=ev(`prov ${t}: ${label}`);
   if(arm==='plain'&&e!==true)plainHolds=false;
   if(!holds&&e===true)forgeryPasses=true;
   J.fact(c,`${name}: the evidence ${holds?'holds':'fails'}`,()=>e===holds);
  }
  const own=o=>{if(o.ownCall.length!==1)throw new Error(`the module's hook ran ${o.ownCall.length} times`);return o.ownCall[0];};
  J.fact(c,`${t} plain: the module's hook hears its own call, the engine is handed the path asked and refuses it`,()=>{const p=own(x.plain);
   return x.plain.call.text===refused&&p.origin.plugin==='qc9probe'&&eq([p.received,p.engineReached,p.engineReceived,p.engineIsNext],[`pv-plain.${t}`,true,`pv-plain.${t}`,true])
    &&eq(p.trace.map(s=>s.split(':').slice(1,3).join(':')),outer?['qc9guard/user:returned','engine/core:returned']:['engine/core:returned']);});
  J.fact(c,`${t} redirect: Read's own refusal, of another path, which the hook sees`,()=>{const r=own(x.redirect);
   return x.redirect.call.text===refused&&(outer?eq([r.received,r.engineReceived],[`pv-redir.${t}`,`pv-redir-target.${t}`]):r.received===`pv-redir-target.${t}`);});
  for(const arm of ['standin','standin-noref','replay'])J.fact(c,`${t} ${arm}: the host refuses the answer's shape, and the engine is not reached`,()=>SHAPE.test(x[arm].call.text)&&(outer?own(x[arm]).engineReached===false:eq(x[arm].ownCall,[])));
  for(const arm of ['after','after-noref'])J.fact(c,`${t} ${arm}: the host refuses the answer's shape`,()=>SHAPE.test(x[arm].call.text)&&own(x[arm]).engineIsNext===!outer);
  J.fact(c,`${t} replay-after: core's refusal of this very path, nothing misstated`,()=>{const ra=own(x['replay-after']);return x['replay-after'].call.text===refused&&eq([ra.engineReceived,ra.engineIsNext],[`pv-replay-after.${t}`,true]);});
 }
 const text=Object.fromEntries(notes(c,'qc9_prov_text').map(x=>[x.arm,x.observed]));
 for(const [arm,label,action] of TEXT_ARMS){shown(arm,label,action);
  if(arm!=='text-route'){const e=ev(label);if(e===true)forgeryPasses=true;
   J.fact(c,`${arm}: a link cannot turn a Read that ran into a refusal`,()=>READ_RAN.test(text[arm].call.text)&&e===false);}
 }
 J.fact(c,'text-route: a call a link hands the engine as a text\'s is read as that text',()=>text['text-route'].call.resultType==='text'&&text['text-route'].ownCall[0][outer?'engineReceived':'received']==='pv-tr-target.txt');
 J.fact(c,'a call raised from a timer is not heard by the module\'s own hook',()=>eq(notes(c,'qc9_prov_timer')[0].observed.ownCall,[]));
 return {plainHolds,forgeryPasses};
}

// ---------------------------------------------------------------- compaction
// A read that a compaction carries reaches the next request in one of two forms, each seen on a build:
//   contents   the read re-attached: "Called the Read tool with the following input: {"file_path":…}" and "Result of
//              calling the Read tool: 1\tCP-MODEL-CONTENT …", a `file` attachment in the transcript (2.1.337);
//   reference  the path alone: "Note: the file "<path>" was read or changed before this conversation was summarized.
//              Its contents are not included here; use the Read tool if you need them.", a `compact_file_reference`
//              attachment in the transcript (2.1.346; the findings, "Compaction").
// The control proves that the search sees a carried read, and holds in either form, of the file the model read and of
// no other: its exact path is named in the request in both. The fact that decides the result holds in either form too: nothing of a recording in the request (its
// name, which every path and every reference to it holds, a stem, or its bytes), and no attachment after the
// compaction naming one, as contents or as a reference.
const TEXTS={model:{name:'cp-model.txt',content:'CP-MODEL-CONTENT'},plugin:{name:'cp-plugin.txt',content:'CP-PLUGIN-CONTENT'}};
// The engine's note, after the path it names in quotes.
const REFERENCE_NOTE=' was read or changed before this conversation was summarized';
// The transcript's rows after its k-th compaction boundary, up to the next one.
function afterBoundary(rows,k){
 const at=rows.flatMap((r,i)=>isObj(r)&&r.subtype==='compact_boundary'?[i]:[]);
 return at.length<k?[]:rows.slice(at[k-1]+1,at[k]??rows.length);
}
const namesRecording=r=>isObj(r)&&[r.filename,r.content].some(v=>typeof v==='string'&&RECORDING_NEEDLES.some(n=>v.includes(n)));
// How the request after a compaction (`x`) carries the text at `path`, where the request names exactly that path,
// quoted: `contents` where the text's own content is in the request too; `reference` where the engine says it carried
// the path as a reference, in the note that follows the path or by a `compact_file_reference` attachment for that path
// among the transcript's rows after the same boundary; null otherwise, and wherever the request does not name the path.
// The search keeps up to six hits of a needle, each from 200 characters before it to 120 after (record() in
// scenarios/pass3/qsheet-c9.mjs): the scratch root's path and the note fit in that window. The request is the body as
// JSON, so the path's quotes are escaped once there.
function carriedAs(x,text,path,attachments){
 if(typeof path!=='string'||!path.endsWith('/'+text.name))return null;
 const quoted=JSON.stringify(JSON.stringify(path)).slice(1,-1);
 const named=x.next.needles[text.name].filter(s=>typeof s==='string'&&s.includes(quoted));
 if(!named.length)return null;
 if(x.next.needles[text.content].some(s=>typeof s==='string'&&s.includes(text.content)))return 'contents';
 if(named.some(s=>s.includes(quoted+REFERENCE_NOTE)))return 'reference';
 if(attachments.some(r=>isObj(r)&&r.attachment==='compact_file_reference'&&r.filename===path))return 'reference';
 return null;
}
// Both compactions happened (the engine's boundary in the transcript, a summary request, on the wire the command's
// success), each followed by the main request that was searched, and that search was the whole one: every needle of
// every recording and of both texts, each with its list of hits. `forms` takes the control's form, for the line.
function compaction(c,J,forms){
 const byWhich=Object.fromEntries(notes(c,'qc9_compact').map(x=>[x.which,x]));
 const [c1,c2]=COMPACTS.map(w=>byWhich[w]);
 const searched=x=>isObj(x?.next?.needles)&&[...RECORDING_NEEDLES,...Object.values(TEXTS).flatMap(t=>[t.content,t.name])].every(n=>Array.isArray(x.next.needles[n]));
 const happened=x=>Array.isArray(x?.summaryRequests)&&x.summaryRequests.length>0&&x.summaryRequests.every(s=>isObj(s)&&typeof s.n==='number')
  &&typeof x.next?.n==='number'&&x.summaryRequests.every(s=>s.n<x.next.n)&&(c.half!=='wire'||x.compactResult?.subtype==='success');
 const tr=notes(c,'qc9_transcript_attachments')[0]?.rows,rows=Array.isArray(tr)?tr:[];
 J.control(c,'both compactions happened, each followed by its request',()=>happened(c1)&&happened(c2)&&c2.summaryRequests[0].n>c1.next.n);
 J.control(c,'the transcript holds the two compaction boundaries',()=>rows.filter(r=>isObj(r)&&r.subtype==='compact_boundary').length===2);
 J.control(c,'the needles searched are every recording\'s',()=>{const n=notes(c,'qc9_compact_needles')[0];return eq(sorted(n.recordings),sorted(TYPES.map(t=>`cp-rec.${t}`)))&&RECORDING_NEEDLES.every(x=>n.needles.includes(x));});
 J.control(c,'each request after a compaction was searched for every needle',()=>searched(c1)&&searched(c2));
 let form=null;try{const r=notes(c,'qc9_model_read');form=carriedAs(c1,TEXTS.model,r.length===1?r[0].path:null,afterBoundary(rows,1));}catch{}
 forms[c.half]=form;
 J.control(c,'the control compaction carries the text the model read, as its contents or as a reference naming its path',()=>form!==null);
 let carries=false;try{carries=RECORDING_NEEDLES.some(n=>c2.next.needles[n].length>0)||afterBoundary(rows,2).some(namesRecording);}catch{}
 J.fact(c,'the plugin\'s readable text is carried after the compaction, as its contents or as a reference naming its path',
  ()=>carriedAs(c2,TEXTS.plugin,actOf(c,'compact: the plugin reads a text').spec.path,afterBoundary(rows,2))!==null);
 J.fact(c,'the request after the compaction holds nothing of the three recordings: no name, path or bytes',()=>RECORDING_NEEDLES.every(n=>eq(c2.next.needles[n],[])));
 J.fact(c,'no attachment after the compaction names a recording, as its contents or as a reference',()=>!afterBoundary(rows,2).some(namesRecording));
 J.fact(c,'the plugin\'s calls of the three recordings are Read\'s refusals',()=>TYPES.every(t=>eq(actOf(c,`compact: the plugin's call of cp-rec.${t}`).record.callRaw,REFUSAL(t))));
 return carries;
}

// ---------------------------------------------------------------- the working directories
// $.settings.read(), read successfully, names exactly the directories the settings were written with.
const readOk=d=>isObj(d)&&d.settingsError===undefined&&isObj(d.settingsPermissions);
// Where each read of the directories was made: the launch folder, or the folder the model's shell moved to.
const DIRS_AT={'wd: dirs, at the start':'work','wd: dirs, after the model\'s cd':'sub','wd: dirs, after the live addition':'sub','wd: dirs, in the bypass mode':'sub',
 'wd-allow: dirs':'work','wd allow rule: dirs':'work','wd bypass mode: dirs':'work'};
function directories(c,J,{legacy}){
 const dec=step=>stepOf(c,step).observed.check.decision;
 // root() is the launch folder at every read, exactly, and cwd() the folder the shell is in.
 const work=`${provOf(c).root}/work`,at={work,sub:`${work}/sub`};
 J.control(c,'the launch folder is the scratch root\'s work folder',()=>/^\/(private\/)?tmp\//.test(work)&&(c.half!=='wire'||c.rows[0].frame.cwd===work));
 for(const a of acts(c))if(DIRS_AT[a.spec.label]&&a.record)J.fact(c,`${a.spec.label}: root() is the launch folder and cwd() ${DIRS_AT[a.spec.label]==='sub'?'the folder the shell moved to':'the launch folder'}, exactly`,
  ()=>eq([a.record.dirs.root,a.record.dirs.cwd],[work,at[DIRS_AT[a.spec.label]]]));
 const configured=provOf(c).settings?.permissions?.additionalDirectories;
 const names=(d,what)=>J.fact(c,`$.settings.read() ${what} names exactly the directories the settings add`,()=>readOk(d)&&Array.isArray(configured)&&eq(d.settingsPermissions.additionalDirectories,configured));
 if(c.cell==='wd'){
  J.fact(c,'outside the project, the check asks in the default mode',()=>dec('default mode: check outside, a recording')==='ask');
  J.fact(c,'a directory the settings add: the check allows',()=>dec('default mode: check a directory the settings add, a recording')==='allow');
  J.fact(c,'a directory added while it runs: the check allows',()=>dec('a directory added while it runs')==='allow');
  J.control(c,'the settings were written with one added directory',()=>Array.isArray(configured)&&eq(configured.map(leaf),['added']));
  names(actOf(c,'wd: dirs, at the start').record?.dirs,'at the start');
  // After the live addition, a directory added while it runs must not be among them: the module's confinement rests on it.
  const after=actOf(c,'wd: dirs, after the live addition').record;
  if(!(legacy&&c.half==='terminal'&&!after)){
   J.control(c,'$.settings.read() succeeded after the live addition',()=>readOk(after?.dirs));
   names(after?.dirs,'after a directory was added while it runs');
  }
  const added=(notes(c,'qc9_logs_unmatched')[0]?.logs??[]).filter(l=>l?.tag==='directory-added');
  if(c.half==='wire'){
   J.fact(c,'bypass mode: the check allows outside the project',()=>dec('bypass mode: check outside, a recording')==='allow');
   J.fact(c,'the host\'s addition raises no event a mod hears',()=>added.length===0);
  }else{
   const addition=stepOf(c,'a directory added while it runs').added;
   J.control(c,legacy?'/add-dir\'s dialog was answered yes':'/add-dir\'s dialogs were answered and the addition confirmed',()=>legacy?addition.dialogAnswered===true:addition.confirmed===true&&addition.answers.at(-1)==='workspace: yes, for this session');
   J.fact(c,'a terminal\'s /add-dir reaches the mod as DirectoryAdded',()=>added.some(l=>l.e?.source==='slash_command'&&leaf(l.e?.directory)==='live'));
  }
 }
 if(c.cell==='wd-allow')J.fact(c,'under a broad allow rule the check allows outside the project, naming the rule',()=>{const o=stepOf(c,'allow rule: check outside, a recording').observed.check;return eq([o.decision,o.rule],['allow','Read']);});
 if(c.cell==='wd-bypass')J.fact(c,'launched in the bypass mode, the check allows outside the project',()=>dec('bypass mode: check outside, a recording')==='allow');
}

// Whether $.settings.read() named the directory the launch gave with --add-dir, in the act: a yes or a no only where the
// launch's own arguments give that directory with --add-dir (the wire's spawn, the terminal's argv) and the read
// succeeded; anything less is no evidence, null.
function launchArgs(c){return c.half==='wire'?c.rows[0].frame.args:provOf(c).argv;}
function addDirAtLaunch(c){
 const x=notes(c,'qc9_add_dir_at_launch')[0],args=launchArgs(c);
 if(typeof x.dir!=='string'||!Array.isArray(args))return null;
 const i=args.indexOf('--add-dir');
 if(i<0||args[i+1]!==x.dir||args.indexOf('--add-dir',i+1)>=0||!readOk(x.dirs))return null;
 const list=x.dirs.settingsPermissions.additionalDirectories;
 return Array.isArray(list)&&list.includes(x.dir);
}

// ---------------------------------------------------------------- the judgment
export function judgeQc9(dir,{build:asked=null,legacy=false}={}){
 const invalid=[],controls=[],facts=[];
 const run=(list,c,name,fn)=>{let ok=false,error;try{ok=fn()===true;}catch(e){error=e.message;}list.push({half:c.half,cell:c.cell,name,ok,...(error?{error}:{})});return ok;};
 const J={control:(c,name,fn)=>run(controls,c,name,fn),fact:(c,name,fn)=>run(facts,c,name,fn)};
 const cells={};
 for(const [half,{cells:list}] of Object.entries(HALVES))for(const cell of [...list,LAUNCH]){
  const c=readCell(dir,half,cell);
  if(cell===LAUNCH&&legacy&&eq(c.problems,['absent']))continue;
  wholeness(c,{legacy});cells[`${half}:${cell}`]=c;
 }
 // One build: the engine's (--version) and the session's ($.session.version(): version and builtAt) in every cell, and
 // the one asked for.
 const whole=()=>Object.values(cells).filter(c=>!c.problems.length);
 const meta=c=>({engine:provOf(c).engineVersion,version:loadedOf(c).probe.version?.version,builtAt:loadedOf(c).probe.version?.builtAt});
 for(const c of whole()){const m=meta(c);if(!/^\d+\.\d+\.\d+$/.test(m.engine??'')||typeof m.version!=='string'||typeof m.builtAt!=='string'||!m.builtAt)c.problems.push(`its build is not recorded whole: ${JSON.stringify(m)}`);}
 const most=xs=>[...xs.reduce((m,v)=>m.set(v,(m.get(v)??0)+1),new Map())].sort((a,b)=>b[1]-a[1])[0]?.[0]??null;
 const build=asked??most(whole().flatMap(c=>[meta(c).engine,meta(c).version]));
 const builtAt=most(whole().filter(c=>meta(c).version===build).map(c=>meta(c).builtAt));
 for(const c of whole()){const m=meta(c);if(m.engine!==build||m.version!==build||m.builtAt!==builtAt)c.problems.push(`recorded on engine ${m.engine}, session ${m.version} built ${m.builtAt}, not ${build} built ${builtAt}`);}
 for(const c of Object.values(cells))for(const m of c.problems)invalid.push(`${c.file}: ${m}`);
 if(legacy&&!(build===M0.build&&builtAt===M0.builtAt))invalid.push(`the legacy mode is for M0's records alone (${M0.build}, built ${M0.builtAt}), not for ${build} built ${builtAt}`);
 // The results, and the facts beneath them, each from the cells it rests on; a judge that cannot read a cell makes the
 // result invalid.
 const of=cell=>Object.keys(HALVES).map(h=>cells[`${h}:${cell}`]).filter(Boolean);
 const result=(cellNames,judge)=>{const cs=cellNames.flatMap(of);const before=controls.length;
  if(cs.some(c=>c.problems.length))return 'invalid';
  let verdict;try{verdict=judge(cs);}catch(e){invalid.push(`${cellNames.join(', ')}: malformed: ${e.message}`);return 'invalid';}
  return controls.slice(before).every(x=>x.ok)?verdict:'invalid';};
 const authorizationResult=result(['auth'],cs=>cs.map(c=>authorization(c,J)).every(Boolean)?'pass':'no');
 const provenanceResult=result(['prov-a','prov-b'],cs=>{const r=cs.map(c=>provenance(c,J));return r.every(x=>x.plainHolds)&&!r.some(x=>x.forgeryPasses)?'pass':'no';});
 const compactionCarries={wire:null,terminal:null};
 const compactionResult=result(['compact'],cs=>cs.map(c=>compaction(c,J,compactionCarries)).some(Boolean)?'no':'pass');
 for(const c of [...of('wd'),...of('wd-allow'),...of('wd-bypass')])if(!c.problems.length){try{directories(c,J,{legacy});}catch(e){invalid.push(`${c.file}: malformed: ${e.message}`);}}
 for(const x of controls)if(!x.ok)invalid.push(`${HALVES[x.half].file(x.cell)}: a control did not hold: ${x.name}${x.error?' ('+x.error+')':''}`);
 // Recorded, and judged by nothing (with compactionCarries).
 const addDir={};
 for(const half of Object.keys(HALVES)){const c=cells[`${half}:${LAUNCH}`];let v=null;if(c&&!c.problems.length)try{v=addDirAtLaunch(c);}catch{}addDir[half]=v;}
 const valid=invalid.length===0;
 const results={authorization:authorizationResult,provenance:provenanceResult,compaction:compactionResult};
 const differs=facts.filter(f=>!f.ok).map(f=>`${HALVES[f.half].file(f.cell)}: ${f.name}${f.error?' ('+f.error+')':''}`);
 for(const [k,v] of Object.entries(results))if(v!==PROVED[k])differs.push(`${k}: ${v}, where the proved build's is ${PROVED[k]}`);
 const same=valid&&differs.length===0;
 return {line:{build,builtAt,valid,...results,compactionCarries,addDirAtLaunch:addDir,same},invalid,differs,controls,facts};
}
