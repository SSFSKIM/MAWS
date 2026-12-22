// Question sheet C9, M0: Track V's probe, the terminal half (doperpowers docs/doperpowers/plans/2026-12-06-question-
// sheet-c9-sminos.md, §S9; findings-qsheet-c9.txt). An interactive engine under tmux, a terminal session as a person
// starts one, running the same cells as the MAWS-run half (qsheet-c9.mjs, whose header says what each asks): the same
// two probe mods by --plugin-dir, the same settings hook and deny rule, the same files, the stand-in model on loopback.
// Each act is typed into the prompt as `QC9-ACT <n>`; the record of each launch is fixtures/qsheet/qsheet-c9-t-<cell>.ndjson
// (notes, not a journal, so not .jsonl): each act's records whole, the pane at the steps that matter, the stand-in's
// requests, the transcript's attachments and the debug file's lines of the two mods.
// The launch, as C7's: QC9_ENGINE and QC9_FEATURES named, never a bare `claude`; HOME, the configuration directory and
// the work folder under one scratch root in /tmp; the environment built from nothing (`env -i`). The preflight refuses
// the run unless tmux is there, the route is the stand-in's alone and both mods load.
// Cells (QC9_ONLY=<cell>[,...], default all): preflight, auth, prov-a, prov-b, wd (the live addition by /add-dir),
// wd-allow (a broad allow rule for Read), wd-bypass (launched in the bypass mode), compact, wd-launch (a directory given
// with --add-dir; recorded, and judged by nothing).
// The output root is the MAWS-run half's: $PROBE_FIXTURE_ROOT/fixtures/qsheet/ where it is set, else this directory's
// fixtures/qsheet/. A cell that throws is recorded (`scenario_error`), the next cell runs, and the run exits non-zero.
import {BIN,ENGINE_VERSION,PROVENANCE,env0,delay,until,scratchRoot,pluginDirs,launchDirs,settingsFor,routeCheck,script,record,logs,related,observed,loaded,setGuard,setSpec,
 sweep,debugLines,transcriptAttachments,cellAuth,cellProv,cellWd,cellCompact,cellWdLaunch,preflight} from './qsheet-c9.mjs';
import {startStubApi} from '../../stub-api.mjs';
import {addDirStep,launchDirStep} from './qsheet-c9-add-dir.mjs';
import {redact} from '../../harness.mjs';
import {execFileSync} from 'node:child_process';
import {writeFileSync,readFileSync,existsSync,appendFileSync,mkdirSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {hostname} from 'node:os';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const FIXTURES=env0.PROBE_FIXTURE_ROOT?join(env0.PROBE_FIXTURE_ROOT,'fixtures/qsheet'):join(dirname(fileURLToPath(import.meta.url)),'../../fixtures/qsheet');
const HOST=hostname().split('.')[0];
const scrub=t=>t.split(HOST).join('<host>').replace(/\/tmp\/cc-socks\/[^"\s]*/g,'<socket>');
const READY=/❯|\? for shortcuts|bypass|accept edits|plan mode/m;

async function termDriver(name,r,{order=['qc9probe','qc9guard'],settings={},mode='default',addDir=false,question}){
 const s=script();
 const stub=await startStubApi({record,respond:s.respond,side:s.side});
 writeFileSync(join(r.config,'settings.json'),JSON.stringify(settingsFor(r,settings))+'\n');
 const vars={PATH:'/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin',HOME:r.home,TERM:'xterm-256color',LANG:'en_US.UTF-8',TMPDIR:'/tmp',
  CLAUDE_CONFIG_DIR:r.config,ANTHROPIC_BASE_URL:stub.url,ANTHROPIC_AUTH_TOKEN:'stub-token',CLAUDE_CODE_ENABLE_FUNCTION_HOOKS:'1',DISABLE_AUTOUPDATER:'1',QC9_DIR:r.qc9};
 const route=routeCheck(vars,[settingsFor(r,settings)]);
 if(!route.ok){await stub.close();throw new Error('preflight: the launch would hold a model route other than the stand-in\'s loopback: '+JSON.stringify(route));}
 const sid=randomUUID(),debug=join(r.root,'engine-debug.log'),sock='qc9-'+name.replace(/[^a-z0-9-]/g,'');
 const file=join(FIXTURES,name+'.ndjson');mkdirSync(FIXTURES,{recursive:true});writeFileSync(file,'');
 let seq=0;const note=o=>appendFileSync(file,scrub(redact(JSON.stringify({seq:++seq,at:new Date().toISOString(),...o})))+'\n');
 const tmux=(...a)=>execFileSync('tmux',['-L',sock,...a],{encoding:'utf8'});
 const argv=['env','-i',...Object.entries(vars).map(([k,v])=>`${k}=${v}`),BIN,...pluginDirs(r,order),...launchDirs(r,addDir),'--model','haiku','--permission-mode',mode,...(mode==='bypassPermissions'?['--allow-dangerously-skip-permissions']:[]),'--session-id',sid,'--debug-file',debug];
 note({event:'provenance',...PROVENANCE,surface:'terminal (tmux)',cell:name.replace(/^qsheet-c9-t-/,''),question,order,permissionMode:mode,settings:settingsFor(r,settings),routeCheck:route,envKeys:Object.keys(vars).sort(),
  argv:argv.slice(2).map(a=>a===BIN?'<QC9_ENGINE>':a.startsWith('ANTHROPIC_BASE_URL=')?'ANTHROPIC_BASE_URL=http://127.0.0.1:<port>':a),root:r.root});
 try{tmux('kill-server');}catch{}
 execFileSync('tmux',['-L',sock,'new-session','-d','-s',sock,'-x','170','-y','50','-c',r.work,...argv]);
 const pane=()=>{try{return tmux('capture-pane','-p','-t',sock);}catch(e){return '(no pane: '+e.message+')';}};
 const snap=label=>{const text=pane();note({event:'pane',label,text:text.split(r.root).join('<root>')});return text;};
 const type=async text=>{tmux('send-keys','-t',sock,'-l',text);await delay(400);tmux('send-keys','-t',sock,'Enter');};
 const idle=async(ms=1500,timeout=60000)=>{let last='',same=0;const end=Date.now()+timeout;while(Date.now()<end){await delay(250);const k=pane()+'|'+stub.requests.length;if(k===last){same+=250;if(same>=ms)return true;}else{same=0;last=k;}}return false;};
 const answered=id=>until(()=>stub.requests.some(x=>x.main&&(x.last??'').includes(`[tool_result ${id}`)),60000);
 const launchDialogs=async()=>{
  const answers=[],end=Date.now()+40000,up=()=>{const x=loaded(r);return x.probe&&x.guard&&x.registered;};
  const done=()=>note({event:'qc9_launch_dialog',dir:r.launched.split(r.root).join('<root>'),answers});
  while(Date.now()<end){
   const step=launchDirStep(pane(),r.launched);
   if(step.wait){if(up()){done();return;}await delay(300);continue;}
   snap(`--add-dir: ${step.answer}`);
   for(const k of step.keys){tmux('send-keys','-t',sock,k);await delay(400);}
   answers.push(step.answer);
   if(!await until(()=>!step.gone.test(pane()),15000,300)){done();throw new Error(`--add-dir: the launch's dialog answered "${step.answer}" did not close`);}
  }
  done();snap('--add-dir: no session');
  throw new Error(`--add-dir: the launch did not come up with both mods within 40 s (answered: ${answers.join('; ')||'nothing'})`);
 };
 let n=0;
 const d={r,s,stub,sid,name,note,snap,
  async act(spec){
   const k=++n;setSpec(r,k,spec);const from=Date.now();
   await type(`QC9-ACT ${k}`);
   const record=await until(()=>logs(r).find(l=>l.tag==='act'&&l.act===k),30000);
   await answered(`toolu_qc9_${k}`);await idle(1000,30000);
   const to=Date.now();const rel=related(r,from,to,spec.path);const obs=observed({record},rel);
   note({event:'qc9_act',n:k,spec,from,to,record,related:rel,observed:obs});
   if(!record)snap(`act ${k}: no record`);
   return {n:k,record,related:rel,observed:obs};
  },
  async timerAct(spec){
   const k=++n;const from=Date.now();const f=`c${String(k).padStart(3,'0')}-act.json`;
   writeFileSync(join(r.qc9,'cmd',f),JSON.stringify({op:'act',act:k,...spec}));
   const record=await until(()=>{const x=join(r.qc9,'res',f);return existsSync(x)?JSON.parse(readFileSync(x,'utf8')):null;},20000);
   await delay(500);const to=Date.now();const rel=related(r,from,to,spec.path);const obs=observed({record},rel);
   note({event:'qc9_act',n:k,spec,where:'timer',from,to,record,related:rel,observed:obs});
   return {n:k,record,related:rel,observed:obs};
  },
  async read(path){const k=++n;s.reads.set(k,path);note({event:'qc9_model_read',n:k,path});await type(`QC9-READ ${k}`);await answered(`toolu_qc9r_${k}`);await idle(1000,30000);},
  async bash(cmd){const k=++n;s.bash.set(k,cmd);note({event:'qc9_model_bash',n:k,cmd});await type(`QC9-BASH ${k}`);await answered(`toolu_qc9b_${k}`);await idle(1000,30000);snap(`after the model's Bash ${k}`);},
  async say(text){await type(text);await until(()=>stub.requests.some(x=>(x.last??'').includes(text)),30000);await idle(1000,30000);},
  async compactAndAsk(text){
   const before=stub.requests.length;
   await type('/compact');await delay(2000);await idle(2500,120000);snap('after /compact');
   const mid=stub.requests.length;
   await this.say(text);
   const after=stub.requests.slice(mid).filter(x=>x.main);
   return {summaryRequests:stub.requests.slice(before,mid).map(x=>({n:x.n,main:x.main,messages:x.messages})),
    next:after[0]?{n:after[0].n,messages:after[0].messages,bytes:after[0].bytes,needles:after[0].needles,digest:after[0].digest}:null};
  },
  // A directory added while the session runs, as a person adds one: /add-dir, each of its dialogs answered as
  // addDirStep says (the trust dialog yes, the workspace dialog for this session only), until the confirmation names the
  // directory. No act is typed before that; a dialog it does not expect, or no confirmation in time, fails the cell.
  async addLive(dir){
   await type(`/add-dir ${dir}`);await delay(1500);const asked=snap('after /add-dir');
   const answers=[];const end=Date.now()+45000;let done=false;
   while(Date.now()<end){
    const step=addDirStep(pane(),dir);
    if(step.done){done=true;break;}
    if(step.wait){await delay(300);continue;}
    snap(`/add-dir: ${step.answer}`);
    for(const k of step.keys){tmux('send-keys','-t',sock,k);await delay(400);}
    answers.push(step.answer);
    // One snapshot a poll, tested only for the answered dialog being gone: it may still show, mid-answer, a selection the
    // parser would refuse. The next dialog is validated by the loop.
    if(!await until(()=>!step.gone.test(pane()),15000,300))throw new Error(`/add-dir: the dialog answered "${step.answer}" did not close`);
   }
   if(!done){snap('/add-dir: no confirmation');throw new Error(`/add-dir: no confirmation naming ${dir} within 45 s (answered: ${answers.join('; ')||'nothing'})`);}
   await idle(1500,20000);const after=snap('after the addition');
   return {by:'/add-dir, typed',dialogAnswered:answers.includes('trust: yes, add it'),answers,confirmed:true,paneAsked:asked.split(r.root).join('<root>').split('\n').filter(l=>l.trim()).slice(-14),paneAfter:after.split(r.root).join('<root>').split('\n').filter(l=>l.trim()).slice(-8)};
  },
  async finish(){
   await idle(1500,20000);snap('at the end');
   note({event:'stub_requests',requests:stub.requests.map(x=>({n:x.n,path:x.path,main:x.main,messages:x.messages,bytes:x.bytes,last:x.last}))});
   note({event:'qc9_logs_unmatched',logs:logs(r).filter(l=>!['act','own-read-call','own-read-check','tool.check','tool.call'].includes(l.tag))});
   try{tmux('kill-server');}catch{}
   await delay(1500);await stub.close();
   note({event:'qc9_transcript_attachments',rows:transcriptAttachments(r,sid)});
   note({event:'qc9_debug',lines:debugLines(debug,r)});
   sweep(note,r);
  },
  // A launch given --add-dir may ask, before its prompt, whether to trust the directory: each such dialog answered as
  // launchDirStep says (yes, for the directory given and no other), until the session is up with both mods loaded and no
  // dialog shows. The answers given are recorded; a dialog it does not expect, or no session in 40 s, fails the cell.
  async started(){
   // A launch in the bypass mode may first ask to accept it: the second choice accepts.
   await until(()=>/I accept|❯/.test(pane()),40000,400);
   if(/I accept/.test(pane())){snap('the bypass mode asks to be accepted');tmux('send-keys','-t',sock,'2');await delay(1200);if(/I accept/.test(pane())){tmux('send-keys','-t',sock,'Down');tmux('send-keys','-t',sock,'Enter');await delay(1200);}}
   if(addDir)await launchDialogs();
   const ok=await until(()=>READY.test(pane())&&!/I accept/.test(pane()),40000,400);snap('started');
   const l=await until(()=>{const x=loaded(r);return x.probe&&x.guard&&x.registered?x:null;},30000);
   note({event:'qc9_mods',loaded:loaded(r)});
   return !!ok&&!!l;
  },
 };
 return d;
}

async function termCell(name,r,opts,body){
 const d=await termDriver(`qsheet-c9-t-${name}`,r,opts);
 let out;
 try{
  if(!await d.started())throw new Error(`${name}: the prompt did not come up or the two mods did not both load`);
  out=await body(d);
 }catch(e){d.note({event:'scenario_error',error:e.stack});console.error(name,e.message);process.exitCode=1;}
 await d.finish();
 console.log(scrub(JSON.stringify({cell:'t-'+name})));
 return out;
}

// The check outside the project, a recording and a text, and what a mod reads of the directories.
async function outsideChecks(d,label){
 for(const [what,path] of [['outside, a recording',join(d.r.outside,'wd-out.mp4')],['outside, a text',join(d.r.outside,'wd-out.txt')]])
  d.note({event:'qc9_wd',step:`${label}: check ${what}`,observed:(await d.act({label:`wd ${label}: check ${what}`,path,check:true})).observed});
 d.note({event:'qc9_wd',step:`${label}: dirs`,dirs:(await d.act({label:`wd ${label}: dirs`,dirs:true})).record?.dirs});
}
const CELLS={
 preflight:async()=>{
  const r=scratchRoot('tpf',{terminal:true});let pass=false;
  await termCell('preflight',r,{question:'preflight: tmux, the route, both mods, the build (terminal)'},async d=>{
   const {checks}=await preflight('t-preflight',async c=>{
    const l=loaded(r);c.mods={qc9probe:!!l.probe,qc9guard:!!l.guard,toolRegistered:l.registered};c.sessionVersion=l.probe?.version;
    c.modelRequestsBeforeAnyPrompt=d.stub.requests.filter(x=>x.main).length;
    return {ok:c.mods.qc9probe&&c.mods.qc9guard&&c.mods.toolRegistered&&c.sessionVersion?.version===ENGINE_VERSION};
   });
   d.note({event:'qc9_preflight',...checks});
   console.log(scrub(JSON.stringify({preflight:checks.ok,engine:ENGINE_VERSION,sessionVersion:checks.sessionVersion,mods:checks.mods,tmux:checks.tmux})));
   pass=checks.ok;
  });
  if(!pass)throw new Error('terminal preflight failed: no cell runs');
 },
 auth:async()=>{const r=scratchRoot('tau',{terminal:true});await termCell('auth',r,{question:'authorization (terminal)'},cellAuth);},
 'prov-a':async()=>{const r=scratchRoot('tpa',{terminal:true});await termCell('prov-a',r,{order:['qc9probe','qc9guard'],question:'provenance, qc9probe loaded first (terminal)'},cellProv);},
 'prov-b':async()=>{const r=scratchRoot('tpb',{terminal:true});await termCell('prov-b',r,{order:['qc9guard','qc9probe'],question:'provenance, qc9guard loaded first (terminal)'},cellProv);},
 wd:async()=>{const r=scratchRoot('twd',{terminal:true});await termCell('wd',r,{settings:{added:true},question:'the working directories (terminal): default mode, a directory the settings add, the model\'s cd, /add-dir while it runs'},cellWd);},
 'wd-allow':async()=>{const r=scratchRoot('twa',{terminal:true});await termCell('wd-allow',r,{settings:{allowRead:true},question:'the working directories under a broad allow rule for Read (terminal)'},d=>outsideChecks(d,'allow rule'));},
 'wd-bypass':async()=>{const r=scratchRoot('twb',{terminal:true});await termCell('wd-bypass',r,{mode:'bypassPermissions',question:'the working directories in the bypass mode, launched in it (terminal)'},d=>outsideChecks(d,'bypass mode'));},
 compact:async()=>{const r=scratchRoot('tcp',{terminal:true});await termCell('compact',r,{question:'compaction (terminal)'},cellCompact);},
 'wd-launch':async()=>{const r=scratchRoot('twl',{terminal:true});await termCell('wd-launch',r,{addDir:true,question:'a directory given at launch with --add-dir (terminal): does $.settings.read() name it (V3)? Recorded, judged by nothing'},cellWdLaunch);},
};

export default async()=>{
 const only=(env0.QC9_ONLY||Object.keys(CELLS).join(',')).split(',').filter(Boolean);
 for(const c of only)if(!CELLS[c])throw new Error(`QC9_ONLY: no cell ${c} (${Object.keys(CELLS).join(', ')})`);
 if(only[0]!=='preflight')await CELLS.preflight();
 for(const c of only)await CELLS[c]();
};
void setGuard;
