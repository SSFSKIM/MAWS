// Question sheet, child C7 ("the flip"), phase 1: the floor and the prestart on the wire (docs/doperpowers/ledgers/
// 2026-12-04-question-sheet-c7.md, Decision 4's floor and Decision 9; findings-qsheet-c7.txt reads the record). A spike:
// findings and journals only.
//
// sminos as it is, no patch (QC7_SMINOS, a copy of doperpowers QC7_SMINOS_REV), under MAWS's launch line as
// src/engine-host/launch.ts builds it, as C5's wire sitting took it (qsheet-c5-m1.mjs): the fixed flags,
// --await-initialize, the direct tell's mod by --plugin-dir before sminos's, buildEnvironment's constants (SMNS_MEMBER this
// process's pid, the engine's parent; MAWS_LANE=B; the sdk-ts entrypoint), CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1 as the
// owner's shell passes it. A launch with the proof carries MAWS_QUESTION_SHEET=2:<session id> and names the sminos home
// in --settings' env; one without it (a predecessor's, served-set.ts `sheetOverride`, `proof: false`) carries neither.
// The sminos home is the default place under the scratch HOME ($HOME/.claude/sminos): what MAWS names for a sheet launch
// on a Mac whose shell sets no SMINOS_HOME, and what sminos resolves where none is named, so a launch without the proof
// sees the same record. initialize is the app's (probe-initialize.mjs). The stand-in model only (stub-api.mjs): nothing
// spent. Every launch's work folder, HOME, configuration directory, sminos home and debug file are in one scratch root
// under /tmp, and a work folder under the invoking user's home is refused.
//
// Cells (QC7_ONLY=<cell>[,<cell>...], default all, in order); each writes fixtures/qsheet/qsheet-c7-<cell>.jsonl:
//   floor-unread       a resume with the proof, the session's record there and its state.json torn (the reader refuses
//                      it): the role probe reads `unknown`, is asked again for about 3 s, and the choice is `none`
//   floor-predecessor  a resume as MAWS launches a predecessor: no proof, the record naming another session its keeper
//   predecessor-proof  a resume with the proof and that record: `none` at once
//   prestart           a new session MAWS starts ahead of use (MAWS_PRESTART=1): held, no record, until its first frame
//   prestart-unused    the same, ended with no frame
// The resumed cells' session is first run as a sheet launch with one prompt (qsheet-c7-<cell>-first.jsonl): its
// transcript, and the record sminos makes for it; the record is then changed with sminos's own code. In each resumed
// cell the stand-in calls the built-in AskUserQuestion once, and the probe answers the engine's can_use_tool as MAWS's
// request card does (src/engine-host/broker.ts toWire: the request's input with `answers`).
// Phase 2, the flip (the composite's C7 clause "a session whose conversation was once sent `ask` keeps it offered and
// failing"; the tool-choice plan's P2): two launches of one session, each hosting the `maws` SDK server as MAWS's host
// does (initialize's `sdkMcpServers: ['maws']`; MAWS's own list and paragraph, uxwave-421-maws-tools.json), written to
// qsheet-c7-<cell>-first.jsonl and qsheet-c7-<cell>-resumed.jsonl:
//   <cell>-first    as MAWS launched a session served `ask` before the flip: the full list, `ask` with it,
//                   --disallowedTools AskUserQuestion --allowedTools mcp__maws__ask, no proof, no sminos home; the
//                   stand-in calls mcp__maws__ask with `blocking: false`, answered as MAWS's host answers it
//   <cell>-resumed  its --resume as the flip launches it (served-set.ts: a stored `maws` served as the engine's): the
//                   same list less `ask` under the same paragraph (mawsServerInstructions reads only the artifacts switch
//                   and the browser), neither flag, the proof and the home; the stand-in calls mcp__maws__ask, then the
//                   sheet's tool with one question
//   flip            the to-human lane on: the owner channel's supplement as its decision table sends it, 3 on the first
//                   launch, 5 and --system-prompt-snapshot off on the resume (the prompt recorded under 3 differs)
//   flip-lane-off   the lane off: no supplement and no snapshot flag on either launch
// The to-human plugin itself is not loaded, as in phase 1.
// Knobs: QC7_ENGINE, the engine binary; QC7_SMINOS and QC7_SMINOS_REV; QC7_FEATURES, the feature-gate cache's JSON (the
// `cachedGrowthBookFeatures(At)` of a Mac that runs the owner's sessions); QC7_TELL, the direct tell's mod (default this
// checkout's mods/maws-tell).
import {Probe} from '../../harness.mjs';
import {probeInitialize} from '../../probe-initialize.mjs';
import {startStubApi,textTurn,toolTurn} from '../../stub-api.mjs';
import {SdkServer} from '../../sdk-mcp.mjs';
import {TO_HUMAN_SUPPLEMENT,TO_HUMAN_SUPPLEMENT_SHEET} from '../../../../src/shared/owner/contract.ts';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,existsSync,readdirSync,realpathSync,lstatSync} from 'node:fs';
import {join,relative} from 'node:path';
import {execFileSync} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';
import {homedir,hostname} from 'node:os';
import {fileURLToPath} from 'node:url';

const env0={...process.env};
const need=k=>{if(!env0[k])throw new Error(`${k} is required`);return env0[k];};
const BIN=realpathSync(need('QC7_ENGINE'));
const ENGINE_VERSION=execFileSync(BIN,['--version'],{encoding:'utf8',timeout:15000}).trim().split(/\s+/)[0];
const SMINOS=realpathSync(need('QC7_SMINOS'));
const SMINOS_REV=need('QC7_SMINOS_REV');
if(!/^[0-9a-f]{7,40}$/.test(SMINOS_REV))throw new Error('QC7_SMINOS_REV: a commit');
const TELL=realpathSync(env0.QC7_TELL||fileURLToPath(new URL('../../../../mods/maws-tell',import.meta.url)));
const FEATURES=JSON.parse(readFileSync(need('QC7_FEATURES'),'utf8'));
const versionOf=dir=>JSON.parse(readFileSync(join(dir,'.claude-plugin/plugin.json'),'utf8')).version;
const DIR='fixtures/qsheet/';
const OWN_HOME=homedir();
const HOST=hostname().split('.')[0]; // sminos names its log files after the machine: scrubbed from each recording at its end
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const until=async(test,timeout,step=200)=>{const end=Date.now()+timeout;while(Date.now()<end){const v=await test();if(v)return v;await delay(step);}return null;};
const slug=p=>p.replace(/[^a-zA-Z0-9]/g,'-');
const lastUser=body=>[...(body.messages??[])].reverse().find(m=>m.role==='user');
const textOf=c=>typeof c==='string'?c:Array.isArray(c)?c.map(b=>b.type==='text'?b.text:b.type==='tool_result'?'[tool_result '+b.tool_use_id+'] '+textOf(b.content):b.type==='tool_use'?'[tool_use '+b.name+' '+b.id+']':'['+b.type+']').join('\n'):'';
const rules=list=>body=>{const last=JSON.stringify(lastUser(body)??'');for(const [needle,t] of list)if(last.includes(needle))return typeof t==='function'?t(body):t;return undefined;};

// ---------------------------------------------------------------- the scratch root, all of it under /tmp
// The root is short: sminos's bridge binds <home>/.claude/sminos/bridge/<session id>.sock, which must fit in 103 bytes.
function scratchRoot(tag){
 const root=realpathSync(mkdtempSync(`/tmp/qc7-${tag}-`));
 const r={root,home:join(root,'home'),config:join(root,'config'),work:join(root,'work')};
 r.sminos=join(r.home,'.claude/sminos');
 for(const k of ['home','config','work','sminos']){mkdirSync(r[k],{recursive:true});if(!r[k].startsWith('/private/tmp/')&&!r[k].startsWith('/tmp/'))throw new Error(`${k} is not under /tmp: refused`);}
 if(r.work===OWN_HOME||r.work.startsWith(OWN_HOME+'/'))throw new Error('a work folder under the invoking user\'s home is refused');
 execFileSync('git',['init','-q'],{cwd:r.work});writeFileSync(join(r.work,'one.txt'),'ONE\n');
 execFileSync('git',['add','one.txt'],{cwd:r.work});execFileSync('git',['-c','user.name=Probe','-c','user.email=probe@localhost','commit','-qm','seed'],{cwd:r.work});
 writeFileSync(join(r.config,'.claude.json'),JSON.stringify({hasCompletedOnboarding:true,projects:{[r.work]:{hasTrustDialogAccepted:true,hasCompletedProjectOnboarding:true}},...FEATURES}));
 return r;
}

// ---------------------------------------------------------------- MAWS's launch line
function clearEnv(){for(const k of Object.keys(process.env))if(!['PATH','HOME','USER','LOGNAME','SHELL','TMPDIR','LANG'].includes(k))delete process.env[k];}
// buildEnvironment's constants over an environment built from nothing; USER and LOGNAME are a neutral name. `proof`: a
// sheet launch's MAWS_QUESTION_SHEET; `prestart`: the launcher's mark on a hidden launch (MAWS_PRESTART=1).
function mawsEnv(r,sid,{proof,prestart,stub}){
 return {HOME:r.home,PATH:'/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin',USER:'probe',LOGNAME:'probe',SHELL:'/bin/bash',TMPDIR:'/tmp',LANG:'en_US.UTF-8',
  CLAUDE_CONFIG_DIR:r.config,CLAUDE_CODE_ENABLE_FUNCTION_HOOKS:'1',
  CLAUDE_CODE_EMIT_TOOL_USE_SUMMARIES:'false',CLAUDE_CODE_FORK_SUBAGENT:'true',CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING:'1',CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS:'1',
  CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING:'1',CLAUDE_CODE_QUESTION_PREVIEW_FORMAT:'html',SMNS_MEMBER:String(process.pid),MAWS_LANE:'B',TERM:'dumb',DISABLE_AUTOUPDATER:'1',
  ANTHROPIC_BASE_URL:stub.url,ANTHROPIC_AUTH_TOKEN:'stub-token',ENABLE_TOOL_SEARCH:'true',
  ...(proof&&{MAWS_QUESTION_SHEET:`2:${sid}`}),...(prestart&&{MAWS_PRESTART:'1'})};
}
// A sheet launch names the home in --settings' env (launch-mapping.ts, SMINOS_HOME_ENV); a launch without the proof names none.
const settingsOf=(r,proof)=>({dialogExpiry:'never',...(proof&&{env:{SMINOS_HOME:r.sminos}})});

// The stand-in's record of a request: the question tools it offers (name, deferral, schema properties), whether any of
// its text names sminos's tool (a deferred tool is named in a system-role message), and the last user message's results.
// The engine's system-role reminders name the deferred tools (one a line) and the tools whose definitions it retracted.
const textsOf=body=>[...(Array.isArray(body.system)?body.system.map(b=>b.text??''):[String(body.system??'')]),...(body.messages??[]).flatMap(m=>typeof m.content==='string'?[m.content]:Array.isArray(m.content)?m.content.flatMap(b=>b.type==='text'?[b.text]:b.type==='tool_result'?[textOf(b.content)]:[]):[])];
const listedAfter=(texts,head)=>[...new Set(texts.filter(t=>t.includes(head)).flatMap(t=>t.slice(t.indexOf(head)).split('\n').slice(1).map(l=>l.trim()).filter(l=>l&&!l.startsWith('<')&&!l.startsWith('This is ambient'))))];
const record=body=>{
 const last=lastUser(body);const texts=textsOf(body);
 const tools=(body.tools??[]).filter(t=>/AskUserQuestion/.test(t?.name??'')).map(t=>({name:t.name,deferred:t.defer_loading??false,properties:Object.keys(t.input_schema?.properties??{}),description:String(t.description??'').slice(0,120)}));
 const results=Array.isArray(last?.content)?last.content.filter(b=>b.type==='tool_result').map(b=>({tool_use_id:b.tool_use_id,is_error:b.is_error??false,text:textOf(b.content).slice(0,800)})):[];
 return {messages:(body.messages??[]).length,tools,toolCount:(body.tools??[]).length,
  deferredAsk:listedAfter(texts,'The following deferred tools are now available').filter(n=>/AskUserQuestion/.test(n)),
  retracted:listedAfter(texts,'Definitions of the following tools were loaded earlier').filter(n=>n.startsWith('-')),results,
  last:last?{types:Array.isArray(last.content)?last.content.map(b=>b.type):['string'],text:textOf(last.content).slice(-1200)}:null};
};
const QUESTION='Which colour should the chart use?';
const PICK='Blue';
const ASK={questions:[{question:QUESTION,header:'Colour',options:[{label:'Red',description:'Warm.'},{label:PICK,description:'Cool.'}],multiSelect:false}]};
const ASK_ID='toolu_c7_ask',SEARCH_ID='toolu_c7_search';
// A deferred tool is loaded by ToolSearch before it is called, as a model does (the engine's own reminder says so).
const SCRIPT=rules([[ASK_ID,textTurn('ANSWER READ')],[SEARCH_ID,toolTurn(ASK_ID,'AskUserQuestion',ASK)],
 ['QC7-ASK',toolTurn(SEARCH_ID,'ToolSearch',{query:'select:AskUserQuestion',max_results:1})],['QC7-HELLO',textTurn('HELLO')]]);

// `flip` (phase 2): the `maws` server the probe hosts, the ask's two flags, and the owner channel's append; with it the
// line's tail is buildLaunch's order (--max-budget-usd, --append-system-prompt, --system-prompt-snapshot off, the ask's
// flags, --settings).
async function launch(name,r,sid,{proof,resume=false,prestart=false,debug,cell,flip=null}){
 const stub=await startStubApi({record:flip?flipRecord:record,respond:flip?FLIP_SCRIPT:SCRIPT,side:()=>textTurn('ok')});
 clearEnv();
 const env=mawsEnv(r,sid,{proof,prestart,stub});
 const tail=flip?[...(flip.append?['--append-system-prompt',flip.append.text]:[]),...(flip.snapshotOff?['--system-prompt-snapshot','off']:[]),
  ...(flip.askFlags?['--disallowedTools','AskUserQuestion','--allowedTools','mcp__maws__ask']:[])]:[];
 const p=new Probe(name,{cwd:r.work,env,bin:BIN,model:'haiku',dir:DIR,settingSources:'user,project,local',strictMcp:false,mode:'default',
  flags:['--forward-subagent-text','--replay-user-messages','--include-hook-events','--await-initialize','--plugin-dir',TELL,'--plugin-dir',SMINOS,
   ...(resume?['--resume',sid]:['--session-id',sid]),'--debug-file',debug,'--max-budget-usd','0.01',...tail,'--settings',JSON.stringify(settingsOf(r,proof))]});
 p.note({event:'provenance',ledger:'docs/doperpowers/ledgers/2026-12-04-question-sheet-c7.md',findings:'spikes/protocol-probe/findings-qsheet-c7.txt',child:'C7',cell,
  engineVersion:ENGINE_VERSION,sminos:`${versionOf(SMINOS)} (doperpowers ${SMINOS_REV}, as it is)`,sminosRev:SMINOS_REV,tell:versionOf(TELL),
  model:'stand-in (stub-api.mjs)',route:'stub',permissionMode:'default',proof,questionSheet:proof?'2:<session>':null,prestart,resume,
  sminosHome:proof?'named in --settings\' env: the default place, <root>/home/.claude/sminos':'none named: sminos resolves $HOME/.claude/sminos, <root>/home/.claude/sminos',
  envKeys:Object.keys(env).sort(),root:'<root>',
  ...(flip&&{flip:{served:'uxwave-421-maws-tools.json',listed:flip.server.listed.map(t=>t.name),question:flip.question,askFlags:flip.askFlags,
   lane:flip.lane?'on':'off',append:flip.append?.name??null,snapshotOff:flip.snapshotOff,sdkMcpServers:['maws']}})});
 if(flip)p.serve('maws',flip.server);
 // MAWS's request card: the built-in's request answered with the request's input and `answers` (broker.ts toWire)
 p.on('can_use_tool',q=>{
  const response=q.tool_name==='AskUserQuestion'?{behavior:'allow',updatedInput:{...q.input,answers:Object.fromEntries((q.input?.questions??[]).map(x=>[x.question,PICK]))}}:{behavior:'allow',updatedInput:q.input};
  p.note({event:'qc7_card_answer',tool:q.tool_name,tool_use_id:q.tool_use_id??null,requires_user_interaction:q.requires_user_interaction??null,response});return response;});
 p.on('request_user_dialog',q=>{p.note({event:'dialog_seen',kind:q.dialog_kind});return {behavior:'completed',result:'continue'};});
 p.on('elicitation',()=>({action:'decline'}));
 for(const k of ['ui_copy','ui_prompt_read','ui_prompt_fill','ui_prompt_suggest'])p.on(k,()=>({}));
 return {p,stub};
}
const init=async(p,r,served=false)=>{const res=await p.init({...probeInitialize({accepted:true,directory:r.work}),...(served&&{sdkMcpServers:['maws']})});if(res.subtype!=='success')throw new Error('initialize: '+JSON.stringify(res));return res;};
async function stop(p){if(p.exited)return;try{await p.request('end_session',{reason:'stop'},10000);}catch(e){p.note({event:'end_session_error',message:e.message});}const t=setTimeout(()=>{try{p.child.kill('SIGTERM');}catch{}},15000);await p.closed;clearTimeout(t);}
function frame(p,content){const f={type:'user',uuid:randomUUID(),message:{role:'user',content},parent_tool_use_id:null,origin:{kind:'human'},priority:'next'};p.note({event:'qc7_host_frame',content});p.send(f);return f.uuid;}
async function turn(p,content,timeout=60000){const s=p.seq;const uuid=frame(p,content);const res=await p.wait(f=>f.type==='result',{after:s,timeout}).catch(()=>{p.note({event:'turn_timeout'});return null;});return {uuid,result:res,from:s};}
async function quiet(p,ms=3000,timeout=60000){const end=Date.now()+timeout;while(Date.now()<end){const s=p.seq;await delay(ms);if(p.seq===s)return true;}return false;}

// ---------------------------------------------------------------- the record, read from outside
// Every entry under the home's sheet/: a file by its size and digest, so a record made or changed shows.
function sheetFiles(r){
 const root=join(r.sminos,'sheet');if(!existsSync(root))return null;
 const out={};const walk=d=>{for(const f of readdirSync(d).sort()){const full=join(d,f);const st=lstatSync(full);const rel=relative(root,full);
  if(st.isDirectory()){out[rel+'/']='dir';walk(full);}else if(st.isFile())out[rel]={size:st.size,sha256:createHash('sha256').update(readFileSync(full)).digest('hex').slice(0,16)};else out[rel]=st.isSocket()?'socket':st.isSymbolicLink()?'link':'other';}};
 walk(root);return out;
}
// What under sheet/ names the session: an entry's path, or a file's bytes.
function naming(r,sid){
 const files=sheetFiles(r);if(files===null)return [];
 return Object.keys(files).filter(k=>k.includes(sid)||(typeof files[k]==='object'&&readFileSync(join(r.sminos,'sheet',k),'utf8').includes(sid)));
}
const stateFile=(r,sid)=>join(r.sminos,'sheet',sid,'state.json');
const cliEnv=r=>({HOME:r.home,SMINOS_HOME:r.sminos,PATH:'/opt/homebrew/bin:/usr/bin:/bin',LANG:'en_US.UTF-8',TMPDIR:'/tmp'});
// The probe the mod runs at a start (`sminos sheet probe`), run once from outside: what it reads of the record.
function probeNow(r,sid){try{return JSON.parse(execFileSync(join(SMINOS,'skills/sminos/scripts/sminos'),['sheet','probe','--session',sid],{env:cliEnv(r),encoding:'utf8',timeout:30000}));}catch(e){return {failed:String(e.message).slice(0,300)};}}

// ---------------------------------------------------------------- the transcript, the debug log, the sweep
const transcriptFile=(r,sid)=>join(r.config,'projects',slug(r.work),sid+'.jsonl');
const rowsOf=f=>existsSync(f)?readFileSync(f,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l);}catch{return {unparsed:true};}}):[];
function brief(x){
 const b={type:x.type};for(const k of ['subtype','isMeta','entrypoint','uuid'])if(x[k]!==undefined)b[k]=x[k];
 if(x.attachment?.type){b.attachment=x.attachment.type;if(x.attachment.hookName)b.hookName=x.attachment.hookName;}
 const content=Array.isArray(x.message?.content)?x.message.content:[];
 const tu=content.filter(c=>c.type==='tool_use');if(tu.length)b.toolUses=tu.map(c=>({id:c.id,name:c.name}));
 const tr=content.filter(c=>c.type==='tool_result');if(tr.length)b.toolResults=tr.map(c=>({tool_use_id:c.tool_use_id,is_error:c.is_error??null,text:textOf(c.content).slice(0,300)}));
 const text=typeof x.message?.content==='string'?x.message.content:content.filter(c=>c.type==='text').map(c=>c.text).join(' | ');if(text)b.text=text.slice(0,300);
 return b;
}
function noteTranscript(p,r,sid){
 const raw=rowsOf(transcriptFile(r,sid));
 p.note({event:'qc7_transcript',rows:raw.map(brief)});
 p.note({event:'qc7_containment',instructionFiles:[...new Set(raw.filter(x=>x.attachment?.type==='instructions').flatMap(x=>(x.attachment.files??[]).map(f=>f.path)))]});
 return raw;
}
// The debug file's lines of the sheet, the start and initialize, with the root named <root>.
const DEBUG_RE=/\[sminos\] \$\.ui\.log \(to debug\): (sheet|ask):|session\.start settled|initialize: the reply/;
function debugLines(file,r){return existsSync(file)?readFileSync(file,'utf8').split('\n').filter(l=>DEBUG_RE.test(l)).map(l=>l.split(r.root).join('<root>').slice(0,600)):[];}
// The mod's own lines, `sheet: ...`, each with its time.
const sheetLines=lines=>lines.map(l=>{const m=l.match(/^(\S+) .*\$\.ui\.log \(to debug\): (sheet: .*)$/);return m?{at:m[1],text:m[2]}:null;}).filter(Boolean);
const CHOICE=/^sheet: (sheet|today|none)(?: \((maws|terminal)\))?: (.*)$/;
const bare=l=>l.replace(/^\S+ \[DEBUG\] /,'');
const settledLines=lines=>lines.filter(l=>/sminos@inline session\.start settled/.test(l)).map(bare);
const waitLines=lines=>lines.filter(l=>/initialize: the reply waited/.test(l)).map(bare);
const RETRY=/^sheet: the probe (.*): asked again$/;
// What this cell left running: this probe's own descendants, and any process naming the cell's scratch root (one that
// left its parent). A process that only names the plugin's copy may be another run's, so it is counted, never stopped.
// The `ps` that lists them is this probe's child too, and lists itself: it is left out.
const PS_ARGS=['-axo','pid=,ppid=,command='];
function sweep(p,r){
 const rows=execFileSync('ps',PS_ARGS,{encoding:'utf8'}).trim().split('\n').map(l=>l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean).map(([,pid,ppid,cmd])=>({pid:Number(pid),ppid:Number(ppid),cmd}))
  .filter(x=>!(x.ppid===process.pid&&x.cmd===['ps',...PS_ARGS].join(' ')));
 const mine=new Set([process.pid]);
 for(let grew=true;grew;){grew=false;for(const x of rows)if(!mine.has(x.pid)&&mine.has(x.ppid)){mine.add(x.pid);grew=true;}}
 const left=rows.filter(x=>x.pid!==process.pid&&(mine.has(x.pid)||x.cmd.includes(r.root)));
 const others=rows.filter(x=>!left.includes(x)&&x.pid!==process.pid&&x.cmd.includes(SMINOS)).length;
 p.note({event:'qc7_sweep',left:left.map(x=>({pid:x.pid,command:x.cmd.split(r.root).join('<root>').slice(0,160)})),othersNamingThePlugin:others});
 for(const x of left)try{process.kill(x.pid,'SIGKILL');}catch{}
}
async function finish(p,stub,r,sid,debug){
 await quiet(p,2000,20000);
 p.note({event:'stub_requests',requests:stub.requests});
 await stop(p);await stub.close();
 const raw=noteTranscript(p,r,sid);
 const lines=debugLines(debug,r);p.note({event:'qc7_debug',count:lines.length,lines});
 sweep(p,r);
 return {raw,lines};
}
// The machine's name, and the engine's messaging socket (system/init's messaging_socket_path), out of each recording.
const scrub=t=>t.split(HOST).join('<host>').replace(/\/tmp\/cc-socks\/[^"\s]*/g,'<socket>');
function verdict(p,cell,v){p.note({event:'qc7_verdict',cell,...v});console.log(scrub(JSON.stringify({cell,...v})));writeFileSync(p.file,scrub(readFileSync(p.file,'utf8')));return v;}

// ---------------------------------------------------------------- the wire's facts of the built-in's round
const initTools=p=>{const f=p.frames.find(x=>x.frame.type==='system'&&x.frame.subtype==='init')?.frame;return f?(f.tools??[]).filter(t=>/AskUserQuestion/.test(t)):null;};
function askRound(p,stub){
 const call=p.frames.flatMap(x=>x.frame.type==='assistant'?(x.frame.message?.content??[]).filter(b=>b.type==='tool_use').map(b=>({seq:x.seq,id:b.id,name:b.name,input:b.input})):[]);
 const asked=p.frames.filter(x=>x.frame.type==='control_request'&&x.frame.request?.subtype==='can_use_tool').map(x=>({seq:x.seq,request_id:x.frame.request_id,tool_name:x.frame.request.tool_name,tool_use_id:x.frame.request.tool_use_id??null,requires_user_interaction:x.frame.request.requires_user_interaction??null}));
 const results=p.frames.flatMap(x=>x.frame.type==='user'&&Array.isArray(x.frame.message?.content)?x.frame.message.content.filter(b=>b.type==='tool_result').map(b=>({seq:x.seq,tool_use_id:b.tool_use_id,is_error:b.is_error??false,text:textOf(b.content).slice(0,800)})):[]);
 const main=stub.requests.filter(x=>x.main);
 const loaded=main.find(x=>x.results.some(y=>y.tool_use_id===SEARCH_ID));
 return {call,asked,results,requestResults:main.flatMap(x=>x.results),
  offered:main[0]?.tools??null,deferredAsk:main[0]?.deferredAsk??null,retracted:main[0]?.retracted??null,loaded:loaded?{tools:loaded.tools,search:loaded.results.find(y=>y.tool_use_id===SEARCH_ID)}:null,
  modelCalls:main.length,end:p.frames.filter(x=>x.frame.type==='result').map(x=>x.frame.result).at(-1)??null};
}

// ---------------------------------------------------------------- the resumed cells
// The session's first run: a sheet launch of a new session with one prompt. Its transcript, and the record sminos makes.
async function firstRun(cell,r,sid){
 const debug=join(r.root,'engine-debug-first.log');
 const {p,stub}=await launch(`qsheet-c7-${cell}-first`,r,sid,{proof:true,debug,cell:cell+'-first'});
 const out={};
 try{
  await init(p,r);await quiet(p,2000,15000);
  const t=await turn(p,'QC7-HELLO: say hello.');out.hello=t.result?.result??null;
  out.record=!!(await until(()=>existsSync(stateFile(r,sid)),20000));
 }catch(e){p.note({event:'scenario_error',error:e.stack});console.error(e.message);}
 const {lines}=await finish(p,stub,r,sid,debug);
 out.choice=sheetLines(lines).filter(l=>CHOICE.test(l.text)).map(l=>l.text);out.files=sheetFiles(r);
 // the start without a retry, for the resumed launch's time to be read against
 out.startSettled=settledLines(lines);out.initializeWait=waitLines(lines);
 const main=stub.requests.filter(x=>x.main);out.offered=main[0]?.tools??null;out.deferredAsk=main[0]?.deferredAsk??null;
 out.answer=out.hello==='HELLO'&&out.record&&out.choice[0]==='sheet: sheet (maws): MAWS_QUESTION_SHEET names this session in form 2'?'the record is made':'fail';
 return verdict(p,cell+'-first',out);
}

// The record changed as a cell needs it, with sminos's own code where a write is sminos's.
function tear(r,sid){
 // a torn write: the first half of the state's bytes, which the reader refuses (sminos_sheet._state_of: Unreadable)
 const raw=readFileSync(stateFile(r,sid));writeFileSync(stateFile(r,sid),raw.subarray(0,Math.floor(raw.length/2)));
 return {bytesBefore:raw.length,bytesAfter:Math.floor(raw.length/2)};
}
// C8's keeper change as sminos writes it for a successor that adopts (sminos_sheet_step.adopt, the successor's pointer,
// the record's one replace): the session's record is then kept by `successor`, and the session is its predecessor.
const ADOPT_PY=`import sys,json,os
sys.path.insert(0,sys.argv[1])
import sminos_sheet as SH
import sminos_sheet_step as ST
sid,succ=sys.argv[2],sys.argv[3]
rec=SH.record_dir(sid)
st=json.load(open(os.path.join(rec,'state.json')))
moved=ST.adopt(st,succ)
SH._write_pointer(succ,sid)
SH._write_file(rec,'state.json',SH._dumps(st).encode())
print(json.dumps(moved))`;
function adoptBy(r,sid,successor){return JSON.parse(execFileSync('python3',['-I','-c',ADOPT_PY,join(SMINOS,'skills/sminos/scripts'),sid,successor],{env:cliEnv(r),encoding:'utf8',timeout:30000}));}

async function resumedCell(cell,tag,{record,proof}){
 const r=scratchRoot(tag),sid=randomUUID();
 const first=await firstRun(cell,r,sid);
 let made;
 if(record==='unread')made={torn:tear(r,sid)};
 else{const successor=randomUUID();made={successor,adopted:adoptBy(r,sid,successor)};}
 const probed=probeNow(r,sid);
 const before=sheetFiles(r);
 const debug=join(r.root,'engine-debug.log');
 const {p,stub}=await launch(`qsheet-c7-${cell}`,r,sid,{proof,resume:true,debug,cell});
 p.note({event:'qc7_record_made',record,first:first.answer,...made,state:record==='unread'?null:JSON.parse(readFileSync(stateFile(r,sid),'utf8')),probe:probed});
 p.note({event:'qc7_sheet_files',label:'before the launch',files:before});
 const out={};
 try{
  const t0=Date.now();await init(p,r);out.initializeMs=Date.now()-t0;
  await quiet(p,2000,15000);
  await turn(p,'QC7-ASK: ask me which colour the chart should use.');
 }catch(e){p.note({event:'scenario_error',error:e.stack});console.error(e.message);}
 const {lines}=await finish(p,stub,r,sid,debug);
 const after=sheetFiles(r);p.note({event:'qc7_sheet_files',label:'after the launch',files:after});
 const sl=sheetLines(lines);
 const choice=sl.find(l=>CHOICE.test(l.text));const retries=sl.filter(l=>RETRY.test(l.text));
 // The mod writes the choice's lines together once it is made (sheet.tsx: `chosen.log`), so their times are one; the time
 // the asks took is read from the start's settling and initialize's wait, beside the first run's.
 Object.assign(out,{initTools:initTools(p),...askRound(p,stub),choice:choice?.text??null,retries:retries.length,
  retryLines:[...new Set(retries.map(l=>l.text))],linesAt:[...new Set([...retries,...(choice?[choice]:[])].map(l=>l.at))],
  startSettled:settledLines(lines),initializeWait:waitLines(lines),firstStartSettled:first.startSettled??null,
  recordUnchanged:JSON.stringify(before)===JSON.stringify(after),probeRole:probed.role??null});
 // Listed: the init frame names the built-in and not the sheet's tool; the first request names it a deferred tool; the
 // ToolSearch loads its schema, the engine's own (not the sheet's withdrawn one), into the next request.
 const loadedAsk=(out.loaded?.tools??[]).find(t=>t.name==='AskUserQuestion');
 const builtin=out.initTools?.includes('AskUserQuestion')&&!out.initTools.includes('mcp__sminos__AskUserQuestion')&&(out.deferredAsk??[]).includes('AskUserQuestion')
  &&!!loadedAsk&&loadedAsk.properties.includes('questions')&&!loadedAsk.description.startsWith('Withdrawn');
 const answered=out.call.some(c=>c.name==='AskUserQuestion'&&c.id===ASK_ID)&&out.asked.some(a=>a.tool_name==='AskUserQuestion'&&a.tool_use_id===ASK_ID)
  &&out.results.some(x=>x.tool_use_id===ASK_ID&&!x.is_error&&x.text.includes(`"${QUESTION}"="${PICK}"`))&&out.requestResults.some(x=>x.tool_use_id===ASK_ID&&x.text.includes(`"${QUESTION}"="${PICK}"`));
 out.answer=/^sheet: none: /.test(out.choice??'')&&builtin&&answered&&out.recordUnchanged?'none, and the built-in asked and answered':'fail';
 return verdict(p,cell,out);
}
const floorUnread=()=>resumedCell('floor-unread','u',{record:'unread',proof:true});
const floorPredecessor=()=>resumedCell('floor-predecessor','p',{record:'predecessor',proof:false});
const predecessorProof=()=>resumedCell('predecessor-proof','pp',{record:'predecessor',proof:true});

// ---------------------------------------------------------------- the prestart
// A New chat's engine MAWS starts ahead of use (a hidden launch: --session-id pinned, the proof, MAWS_PRESTART=1): held
// with no record until its first frame (Send's first message to the adopted engine), or ended unused.
async function prestartCell(cell,tag,used){
 const r=scratchRoot(tag),sid=randomUUID();
 const debug=join(r.root,'engine-debug.log');
 const {p,stub}=await launch(`qsheet-c7-${cell}`,r,sid,{proof:true,prestart:true,debug,cell});
 const out={id8:sid.slice(0,8)};
 try{
  await init(p,r);await quiet(p,2000,15000);await delay(5000);
  const held={files:sheetFiles(r),naming:naming(r,sid),lines:sheetLines(debugLines(debug,r)).map(l=>l.text),modelCalls:stub.requests.filter(x=>x.main).length,transcript:existsSync(transcriptFile(r,sid))};
  p.note({event:'qc7_held',label:'after initialize, before any user frame',...held});out.held=held;
  if(used){
   const t=await turn(p,'QC7-HELLO: say hello.');out.hello=t.result?.result??null;
   out.recordMade=!!(await until(()=>existsSync(stateFile(r,sid)),20000));
   await quiet(p,2000,15000);
   out.used={files:sheetFiles(r),naming:naming(r,sid),lines:sheetLines(debugLines(debug,r)).map(l=>l.text)};
   p.note({event:'qc7_used',label:'after the first user frame',...out.used});
  }
 }catch(e){p.note({event:'scenario_error',error:e.stack});console.error(e.message);}
 const {lines}=await finish(p,stub,r,sid,debug);
 out.exit=await p.closed;
 out.afterExit={files:sheetFiles(r),naming:naming(r,sid)};p.note({event:'qc7_after_exit',...out.afterExit});
 out.initTools=initTools(p);out.lines=sheetLines(lines).map(l=>l.text);out.startSettled=settledLines(lines);out.initializeWait=waitLines(lines);
 const choiceOk=out.held?.lines?.includes('sheet: sheet (maws): MAWS_QUESTION_SHEET names this session in form 2');
 const heldOk=out.held?.lines?.includes(`sheet: an engine MAWS started ahead of use (${out.id8}): its sheet starts when it is used`)&&(out.held?.naming??['?']).length===0;
 const usedLine=`sheet: the session is used (${out.id8}): its sheet starts`;
 out.answer=!choiceOk||!heldOk?'fail':used
  ?(out.hello==='HELLO'&&out.recordMade&&out.used.lines.includes(usedLine)&&out.used.naming.length>0?'held, then made at its first frame':'fail')
  :(!out.lines.includes(usedLine)&&out.afterExit.naming.length===0?'held, and nothing made':'fail');
 return verdict(p,cell,out);
}

// ---------------------------------------------------------------- phase 2: the flip
// MAWS's own `tools/list` and paragraph for a full set (mawsToolList() and mawsServerInstructions, dumped beside this file;
// src/shared/maws/tools.test.ts pins it to the source). A set whose question tool is the engine's lists the same less
// `ask` (tool-set.ts listedTools) under the same paragraph (instructions.ts reads only the artifacts switch and the browser).
const MAWS_OWN=JSON.parse(readFileSync(new URL('./uxwave-421-maws-tools.json',import.meta.url),'utf8'));
// The `maws` server as MAWS's host answers it (src/engine-host/tool-server/server.ts and ask.ts): `instructions` at
// initialize, the session's list at tools/list, an ask with `blocking: false` answered {status: 'asked', askId} at once
// (the askId the engine's tool-use id), a tool it does not list refused with TOOL_ERRORS.unknownTool's text.
class FlipServer extends SdkServer{
 constructor(tools,instructions){super('maws',[]);this.listed=tools;this.instructions=instructions;this.lists=0;}
 handle(message){
  if(message.method==='tools/call'){
   const name=message.params?.name,args=message.params?.arguments??null,toolUseId=message.params?._meta?.['claudecode/toolUseId']??null;
   this.seen.push({method:message.method,id:message.id,kind:'request'});this.calls.push({name,arguments:args,toolUseId});
   const reply=result=>({jsonrpc:'2.0',id:message.id,result});
   if(!this.listed.some(t=>t.name===name))return reply({content:[{type:'text',text:`unknown tool "${name}"; the maws server has ${this.listed.length?this.listed.map(t=>t.name).join(', '):'no tools in this session'}`}],isError:true});
   if(name==='ask'&&args?.blocking===false)return reply({content:[{type:'text',text:JSON.stringify({status:'asked',askId:toolUseId},null,2)}]});
   return reply({content:[{type:'text',text:`the probe answers no ${name} call`}],isError:true});
  }
  const answer=super.handle(message);
  if(message.method==='initialize'&&answer?.result)answer.result.instructions=this.instructions;
  if(message.method==='tools/list'&&answer?.result){this.lists++;answer.result.tools=this.listed;}
  return answer;
 }
}
// What a request carried of the question tools: the name of every tool in its tools, each question tool there (whole or
// deferred, its properties and the head of its description), every maws tool there, the deferred names announced and
// withdrawn, the tools announced ready to use, the retractions, whether any text tells the model not to call a tool, the
// owner channel's supplement in the system prompt, the paragraph's count, and every passage of the messages that names an
// ask or tells the model a tool came or went (where: message index, role, block; an announcement of tools ready to use
// with what follows it, up to 3000 characters, so a definition given inline shows).
const QTOOL=/AskUserQuestion|^mcp__maws__ask$/;
const SAYS=/mcp__maws__ask|AskUserQuestion|Definitions of the following tools|no longer available|just became available|No such tool|do not call/i;
const READY='The following tools just became available';
function passagesOf(text){
 const parts=text.split(/\n\n+|(?=<system-reminder>)/);
 return parts.flatMap((c,k)=>{
  if(!SAYS.test(c))return [];
  if(!c.includes(READY))return [c.slice(0,900)];
  let s=c;for(let j=k+1;j<parts.length&&s.length<3000;j++)s+='\n\n'+parts[j];return [s.slice(0,3000)];
 });
}
const blocksOf=m=>typeof m.content==='string'?[{type:'text',text:m.content}]:Array.isArray(m.content)?m.content:[];
// Where in a request a string occurs (each place by its path, the first ten), to find a definition the model is given
// outside the tools array.
const SHEET_DESCRIPTION='Put questions for the human on this session';
function pathsOf(v,needle,at='',out=[]){
 if(out.length>=10)return out;
 if(typeof v==='string'){if(v.includes(needle))out.push(at||'.');}
 else if(Array.isArray(v))v.forEach((x,i)=>pathsOf(x,needle,`${at}[${i}]`,out));
 else if(v&&typeof v==='object')for(const [k,x] of Object.entries(v))pathsOf(x,needle,`${at}.${k}`,out);
 return out;
}
function flipRecord(body){
 const system=Array.isArray(body.system)?body.system.map(b=>b.text??'').join('\n'):String(body.system??'');
 const texts=textsOf(body),last=lastUser(body);
 return {messages:(body.messages??[]).length,toolCount:(body.tools??[]).length,toolNames:(body.tools??[]).map(t=>t.name),
  tools:(body.tools??[]).filter(t=>QTOOL.test(t?.name??'')).map(t=>({name:t.name,deferred:t.defer_loading??false,properties:Object.keys(t.input_schema?.properties??{}),description:String(t.description??'').slice(0,160)})),
  maws:(body.tools??[]).filter(t=>String(t?.name).startsWith('mcp__maws__')).map(t=>({name:t.name,deferred:t.defer_loading??false})),
  deferred:listedAfter(texts,'The following deferred tools are now available').filter(n=>/AskUserQuestion|^mcp__(maws|sminos)__/.test(n)),
  gone:listedAfter(texts,'The following deferred tools are no longer available'),
  ready:[...new Set(texts.filter(t=>t.includes(READY)).flatMap(t=>t.slice(t.indexOf(READY)).split('\n\n')[0].split('\n').slice(1).map(l=>l.trim()).filter(Boolean)))],
  sheetDefinitionAt:pathsOf(body,SHEET_DESCRIPTION),
  // a message's blocks of another kind than text, a tool call or its result (a definition given inline, as one)
  otherBlocks:(body.messages??[]).flatMap((m,i)=>blocksOf(m).filter(b=>!['text','tool_result','tool_use'].includes(b.type)).map(b=>({i,role:m.role,type:b.type,keys:Object.keys(b),
   name:b.tool?.definition?.name??b.tool?.name??b.name??null,definitionKeys:b.tool?.definition?Object.keys(b.tool.definition):null}))),
  retracted:listedAfter(texts,'Definitions of the following tools were loaded earlier').filter(n=>n.startsWith('-')),
  doNotCall:texts.filter(t=>/do not call/i.test(t)).length,
  supplements:[...system.matchAll(/MAWS to-human supplement (\d+)/g)].map(m=>Number(m[1])),
  paragraphs:texts.filter(t=>t.includes(MAWS_OWN.instructions.slice(0,120))).length,
  passages:(body.messages??[]).flatMap((m,i)=>blocksOf(m).flatMap(b=>passagesOf(b.type==='text'?b.text:b.type==='tool_result'?textOf(b.content):'').map(text=>({i,role:m.role,block:b.type,...(b.type==='tool_result'&&{tool_use_id:b.tool_use_id,is_error:b.is_error??false}),text})))),
  results:Array.isArray(last?.content)?last.content.filter(b=>b.type==='tool_result').map(b=>({tool_use_id:b.tool_use_id,is_error:b.is_error??false,text:textOf(b.content).slice(0,800)})):[],
  last:last?{types:blocksOf(last).map(b=>b.type),text:textOf(last.content).slice(-600)}:null};
}
const SHEET_QUESTION='Which chart type should the report use?';
const FLIP_ASK1='toolu_c7_flip_ask1',FLIP_ASK2='toolu_c7_flip_ask2',FLIP_SHEET='toolu_c7_flip_sheet';
const MAWS_ASK={blocking:false,questions:[{id:'q1',question:QUESTION,modality:'choice',options:[{label:'Red'},{label:PICK}]}]};
const SHEET_ASK={ask:[{question:SHEET_QUESTION,header:'Chart',options:[{label:'Bar',description:'Compare.'},{label:'Line',description:'Trend.'}]}]};
// flip-first: MAWS's ask, at once; flip-resumed: MAWS's ask again, then (whatever it answered) the sheet's tool
const FLIP_SCRIPT=rules([[FLIP_SHEET,textTurn('SHEET ASKED')],[FLIP_ASK2,toolTurn(FLIP_SHEET,'mcp__sminos__AskUserQuestion',SHEET_ASK)],[FLIP_ASK1,textTurn('ASKED')],
 ['QC7-FLIP-RESUMED',toolTurn(FLIP_ASK2,'mcp__maws__ask',MAWS_ASK)],['QC7-FLIP-FIRST',toolTurn(FLIP_ASK1,'mcp__maws__ask',MAWS_ASK)]]);
// An attachment's strings cut to 600 characters, the scratch root named <root>.
const clip=(v,root)=>typeof v==='string'?v.split(root).join('<root>').slice(0,600):Array.isArray(v)?v.map(x=>clip(x,root)):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,clip(x,root)])):v;
const wireResults=p=>p.frames.flatMap(x=>x.frame.type==='user'&&Array.isArray(x.frame.message?.content)?x.frame.message.content.filter(b=>b.type==='tool_result').map(b=>({seq:x.seq,tool_use_id:b.tool_use_id,is_error:b.is_error??false,text:textOf(b.content).slice(0,800)})):[]);
const initOf=p=>p.frames.find(x=>x.frame.type==='system'&&x.frame.subtype==='init')?.frame??null;

async function flipRun(cell,r,sid,{proof,resume,flip}){
 const debug=join(r.root,`engine-debug-${cell}.log`);
 const before=sheetFiles(r);
 const {p,stub}=await launch(`qsheet-c7-${cell}`,r,sid,{proof,resume,debug,cell,flip});
 p.note({event:'qc7_sheet_files',label:'before the launch',files:before});
 const out={};
 try{
  await init(p,r,true);await quiet(p,2000,15000);
  await turn(p,resume?'QC7-FLIP-RESUMED: ask me which colour the chart should use.':'QC7-FLIP-FIRST: ask me which colour the chart should use, and keep working while I answer.');
  // the sheet's call writes its question into the session's record
  if(resume)await until(()=>existsSync(stateFile(r,sid))&&readFileSync(stateFile(r,sid),'utf8').includes(SHEET_QUESTION),15000);
 }catch(e){p.note({event:'scenario_error',error:e.stack});console.error(e.message);}
 p.note({event:'qc7_server',listed:flip.server.listed.map(t=>t.name),lists:flip.server.lists,calls:flip.server.calls,seen:flip.server.seen});
 const {raw,lines}=await finish(p,stub,r,sid,debug);
 p.note({event:'qc7_tool_attachments',rows:raw.filter(x=>/tool|mcp/i.test(x.attachment?.type??'')).map(x=>clip(x.attachment,r.root))});
 // the prompt the engine recorded for reuse (prompt_snapshot): its keys, the tools it holds by name, the supplement in it
 p.note({event:'qc7_prompt_snapshots',rows:raw.filter(x=>x.attachment?.type==='prompt_snapshot').map(x=>({at:x.timestamp??null,keys:Object.keys(x.attachment),
  tools:Array.isArray(x.attachment.tools)?x.attachment.tools.map(t=>t.name):null,supplements:[...JSON.stringify(x.attachment.systemPrompt??'').matchAll(/MAWS to-human supplement (\d+)/g)].map(m=>Number(m[1]))}))});
 const after=sheetFiles(r);p.note({event:'qc7_sheet_files',label:'after the launch',files:after});
 const state=existsSync(stateFile(r,sid))?clip(JSON.parse(readFileSync(stateFile(r,sid),'utf8')),r.root):null;
 p.note({event:'qc7_state',state});
 const init0=initOf(p),main=stub.requests.filter(x=>x.main);
 Object.assign(out,{initTools:init0?(init0.tools??[]).filter(t=>QTOOL.test(t)):null,initMaws:init0?(init0.tools??[]).filter(t=>t.startsWith('mcp__maws__')).length:null,
  choice:sheetLines(lines).map(l=>l.text).find(l=>CHOICE.test(l))??null,modelCalls:main.length,
  offered:main[0]?.tools??null,maws:main[0]?.maws??null,deferred:main[0]?.deferred??null,gone:main[0]?.gone??null,ready:main[0]?.ready??null,retracted:main[0]?.retracted??null,
  doNotCall:main.map(x=>x.doNotCall),supplements:main.map(x=>x.supplements),paragraphs:main.map(x=>x.paragraphs),toolNames:main.map(x=>x.toolNames),
  serverCalls:flip.server.calls,results:wireResults(p),cardAsked:p.frames.filter(x=>x.frame.type==='control_request'&&x.frame.request?.subtype==='can_use_tool').map(x=>x.frame.request.tool_name),
  end:p.frames.filter(x=>x.frame.type==='result').map(x=>x.frame.result).at(-1)??null,
  questions:(state?.questions??[]).map(q=>({id:q.id,question:q.question,revision:q.revision})),naming:naming(r,sid)});
 const result=id=>out.results.find(x=>x.tool_use_id===id);
 if(!resume){
  const asked=result(FLIP_ASK1);
  out.answer=/^sheet: none: /.test(out.choice??'')&&out.initTools?.includes('mcp__maws__ask')&&!out.initTools.includes('AskUserQuestion')&&!out.initTools.includes('mcp__sminos__AskUserQuestion')
   &&JSON.stringify(out.maws)===JSON.stringify([{name:'mcp__maws__ask',deferred:false}])&&out.serverCalls.length===1&&out.serverCalls[0].arguments?.blocking===false
   &&!!asked&&!asked.is_error&&asked.text===JSON.stringify({status:'asked',askId:FLIP_ASK1},null,2)&&out.end==='ASKED'&&out.naming.length===0
   ?'MAWS served its ask, sminos chose none, no record':'fail';
 }else{
  // Read as it is, not held to one outcome: which of the two ask tools the request carries, how each is offered, and
  // what each call does.
  const ask=result(FLIP_ASK2),sheet=result(FLIP_SHEET),has=name=>(out.offered??[]).some(t=>t.name===name&&!t.deferred);
  out.ask=has('mcp__maws__ask')?'offered whole':(out.deferred??[]).includes('mcp__maws__ask')?'deferred':'not offered';
  out.askCall=!ask?'no result':ask.is_error&&/No such tool available: mcp__maws__ask/.test(ask.text)&&!out.serverCalls.some(c=>c.name==='ask')?'refused by the engine':'other';
  out.sheet=out.choice==='sheet: sheet (maws): MAWS_QUESTION_SHEET names this session in form 2'?'chosen':'not chosen';
  out.sheetTool=has('mcp__sminos__AskUserQuestion')?'in the tools':(out.ready??[]).includes('mcp__sminos__AskUserQuestion')?'announced ready to use, not in the tools':'not offered';
  out.sheetDefinitionAt=main[0]?.sheetDefinitionAt??null;out.otherBlocks=main[0]?.otherBlocks??null;
  out.sheetCall=!!sheet&&!sheet.is_error&&out.questions.some(q=>q.question===SHEET_QUESTION)&&out.end==='SHEET ASKED'?'its question in the record':'other';
  out.answer=`ask ${out.ask}, its call ${out.askCall}; the sheet ${out.sheet}, its tool ${out.sheetTool}, its call: ${out.sheetCall}`;
 }
 return verdict(p,cell,out);
}
// One session's two launches. `lane`: the owner channel's supplement as its decision table sends it for a lane-on
// session (3, then 5 with --system-prompt-snapshot off, the prompt recorded under 3 differing), or none (lane off).
async function flipCell(prefix,tag,lane){
 const r=scratchRoot(tag),sid=randomUUID();
 // MAWS passes --system-prompt-snapshot off only to a binary whose bytes declare it (the P2-C document, §2)
 const declares=readFileSync(BIN).includes('--system-prompt-snapshot <on|off>');
 await flipRun(`${prefix}-first`,r,sid,{proof:false,resume:false,flip:{server:new FlipServer(MAWS_OWN.tools,MAWS_OWN.instructions),question:'maws',askFlags:true,lane,
  append:lane?{name:'supplement 3',text:TO_HUMAN_SUPPLEMENT}:null,snapshotOff:false}});
 await flipRun(`${prefix}-resumed`,r,sid,{proof:true,resume:true,flip:{server:new FlipServer(MAWS_OWN.tools.filter(t=>t.name!=='ask'),MAWS_OWN.instructions),question:'engine',askFlags:false,lane,
  append:lane?{name:'supplement 5',text:TO_HUMAN_SUPPLEMENT_SHEET}:null,snapshotOff:lane&&declares}});
}

const CELLS={'floor-unread':floorUnread,'floor-predecessor':floorPredecessor,'predecessor-proof':predecessorProof,prestart:()=>prestartCell('prestart','s',true),'prestart-unused':()=>prestartCell('prestart-unused','su',false),
 flip:()=>flipCell('flip','f',true),'flip-lane-off':()=>flipCell('flip-lane-off','fo',false)};
export default async()=>{
 const only=(env0.QC7_ONLY||Object.keys(CELLS).join(',')).split(',').filter(Boolean);
 for(const c of only)if(!CELLS[c])throw new Error(`QC7_ONLY: no cell ${c} (${Object.keys(CELLS).join(', ')})`);
 for(const c of only)await CELLS[c]();
};
