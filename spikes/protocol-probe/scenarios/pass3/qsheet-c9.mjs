// Question sheet C9, M0: Track V's probe (doperpowers docs/doperpowers/plans/2026-12-06-question-sheet-c9-sminos.md, §S9,
// V1, V3, V18; child C9 of docs/doperpowers/specs/2026-11-23-question-sheet-design.md, §2.3 "A video"). A spike: findings
// and journals only (findings-qsheet-c9.txt reads the record). The MAWS-run half: sessions over the stream-json wire. The
// terminal half (an interactive engine under tmux, the same cells) is qsheet-c9-terminal.mjs beside this file, which
// imports the cells from here.
//
// The question: does a real Read call carry every decision that runs only for a call, for a file Read itself refuses
// (MP4, QuickTime, WebM); can a module tell, by evidence of its own, that the refusal it read is the built-in Read's and
// was for the path it asked; does such a call leave the file in what a compaction attaches; and what can a module
// establish of the session's working directories.
//
// Two probe mods (qsheet-c9-mods/, copied into each launch's scratch root; prototypes, never promoted): `qc9probe` stands
// where the sheet's module stands, making a Read check or a Read call inside its own tool's dispatch, one command an
// act, and logging everything it can observe of it (its own `tool.call` and `tool.check` hooks on Read among it);
// `qc9guard` stands in for another plugin's guard (deny at the check, deny at the call, redirect, answer in the engine's
// place). A settings PreToolUse hook on Read logs every call and denies a name holding `-ptdeny-`; a settings deny rule
// covers `Read(**/*-ruledeny-*)`. The recordings are one second of a plain colour each (qsheet-c9-files/), copied under a
// name an arm alone uses. Each act is the stand-in model's call of mcp__qc9probe__ask, prompted `QC9-ACT <n>`, so a
// check's entries and a call's are never one burst, and each arm names a file of its own.
//
// The launch, as C7's (qsheet-c7.mjs), never a bare `claude`: QC9_ENGINE names the engine's binary and QC9_FEATURES the
// feature-gate cache's JSON (tengu_plugin_hooks_modules on; CLAUDE_CODE_ENABLE_FUNCTION_HOOKS=1); every launch's work
// folder, home and configuration directory are under one scratch root in /tmp, a work folder under the invoking
// account's home refused; the environment is built from nothing; the model is the stand-in (stub-api.mjs) on loopback.
// The preflight (cell `preflight`, run first and refusing the rest unless it holds): tmux is there; no managed settings
// and no model route but the stand-in's loopback address in the launch's environment or settings; both mods load in a
// launch that sends the model nothing; the engine's build, from --version and from $.session.version().
//
// Cells (QC9_ONLY=<cell>[,<cell>...], default all, in order); each writes fixtures/qsheet/qsheet-c9-<cell>.jsonl:
//   preflight   the checks above, one launch with no user frame
//   auth        authorization: each decider's pair (a readable text, the control; a recording) for each type, check and
//               call as acts of their own; the deny rule's outside control; a name against its bytes; a link
//   prov-a      provenance with the mods loaded qc9probe then qc9guard: the plain call of a recording beside a redirect
//               to a second recording, a forged refusal without `next` and after `next`, and core's own refusal of the
//               plain call held by the guard and given again without `next` and after `next`, per type; a forged and a
//               held refusal after `next` on a text; the text route under a redirect; a call from a timer
//   prov-b      the same, the mods loaded qc9guard then qc9probe
//   wd          the working directories: the check outside the project in the default mode, for a directory the settings
//               add, after the model changed directory, for a directory the host adds while it runs, and in the bypass
//               mode (launched with --allow-dangerously-skip-permissions); what a mod reads of them at each
//   wd-allow    the check outside the project under a broad allow rule for Read
//   compact     one compaction after the model read a text (the control), then one after the plugin's calls of a text and
//               of the three recordings: the model's next request searched whole
//   wd-launch   a launch given a directory with --add-dir: whether $.settings.read() names it (V3), at the start and in an
//               act, and the check of a recording under it; recorded, and judged by nothing (added for the rerun)
//
// The output root: the journals go under $PROBE_FIXTURE_ROOT/fixtures/qsheet/ where PROBE_FIXTURE_ROOT is set (the harness's
// knob, which the terminal half takes too), else under this directory's fixtures/qsheet/. A cell that throws is recorded
// (`scenario_error`), the next cell runs, and the run exits non-zero. The rerun of a new engine build runs both halves into
// one scratch root and judges them: qsheet-c9-reprobe.mjs (§S9, "The rerun").
import {Probe} from '../../harness.mjs';
import {probeInitialize} from '../../probe-initialize.mjs';
import {startStubApi,textTurn,toolTurn} from '../../stub-api.mjs';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,existsSync,readdirSync,realpathSync,cpSync,symlinkSync,statSync} from 'node:fs';
import {join,basename} from 'node:path';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {homedir,hostname} from 'node:os';
import {fileURLToPath} from 'node:url';

export const env0={...process.env};
const need=k=>{if(!env0[k])throw new Error(`${k} is required (never a bare claude)`);return env0[k];};
export const BIN=realpathSync(need('QC9_ENGINE'));
export const ENGINE_VERSION=execFileSync(BIN,['--version'],{encoding:'utf8',timeout:15000}).trim().split(/\s+/)[0];
export const FEATURES=JSON.parse(readFileSync(need('QC9_FEATURES'),'utf8'));
if(FEATURES.cachedGrowthBookFeatures?.tengu_plugin_hooks_modules!==true)throw new Error('QC9_FEATURES: tengu_plugin_hooks_modules is not on in the cache');
const HERE=fileURLToPath(new URL('.',import.meta.url));
export const MODS=join(HERE,'qsheet-c9-mods');
const FILES=join(HERE,'qsheet-c9-files');
export const OWN_HOME=homedir();
const HOST=hostname().split('.')[0];
export const delay=ms=>new Promise(r=>setTimeout(r,ms));
export const until=async(test,timeout,step=200)=>{const end=Date.now()+timeout;while(Date.now()<end){const v=await test();if(v)return v;await delay(step);}return null;};
export const PROVENANCE={plan:'doperpowers docs/doperpowers/plans/2026-12-06-question-sheet-c9-sminos.md (§S9, M0)',findings:'spikes/protocol-probe/findings-qsheet-c9.txt',child:'C9',track:'V',milestone:'M0',
 engineVersion:ENGINE_VERSION,model:'stand-in (stub-api.mjs)',route:'stub',mods:'spikes/protocol-probe/scenarios/pass3/qsheet-c9-mods (qc9probe, qc9guard; prototypes)'};

// ---------------------------------------------------------------- the files
export const TYPES=[{t:'mp4',ext:'mp4'},{t:'mov',ext:'mov'},{t:'webm',ext:'webm'}];
const REC=Object.fromEntries(TYPES.map(({t,ext})=>[t,readFileSync(join(FILES,'rec.'+ext))]));
// The deciders of §S9's authorization, each named by the marker its files carry.
export const DECIDERS=[
 {d:'gchk',what:'the guard\'s tool.check denies the name',when:'check'},
 {d:'gcall',what:'the guard\'s tool.check passes and its tool.call hook denies',when:'call'},
 {d:'ptlog',what:'a settings PreToolUse hook on Read that logs',when:'call'},
 {d:'ptdeny',what:'a settings PreToolUse hook on Read that denies',when:'call'},
 {d:'ruledeny',what:'a settings deny rule on the path, Read(**/*-ruledeny-*)',when:'check'},
];
export const AUTH_GUARD=[{match:'-gchk-',check:'deny'},{match:'-gcall-',call:'deny'}];
const PRETOOLUSE=String.raw`import json,os,sys,time
log=sys.argv[1]
raw=sys.stdin.read()
try:
  j=json.loads(raw)
except Exception:
  j={'unparsed':raw[:400]}
p=str((j.get('tool_input') or {}).get('file_path',''))
deny='-ptdeny-' in os.path.basename(p)
with open(log,'a') as f:
  f.write(json.dumps({'at':int(time.time()*1000),'hook_event_name':j.get('hook_event_name'),'tool_name':j.get('tool_name'),'file_path':p,'tool_input_keys':sorted((j.get('tool_input') or {}).keys()),'tool_use_id':j.get('tool_use_id'),'agent_id':j.get('agent_id'),'permission_mode':j.get('permission_mode'),'denied':deny})+'\n')
if deny:
  print(json.dumps({'hookSpecificOutput':{'hookEventName':'PreToolUse','permissionDecision':'deny','permissionDecisionReason':'QC9 PreToolUse hook denies '+os.path.basename(p)}}))
`;
export function settingsFor(r,{allowRead=false,added=false}={}){
 return {permissions:{allow:['mcp__qc9probe__ask','Bash',...(allowRead?['Read(//**)','Read']:[])],deny:['Read(**/*-ruledeny-*)'],...(added?{additionalDirectories:[r.added]}:{})},
  hooks:{PreToolUse:[{matcher:'Read',hooks:[{type:'command',command:`python3 -I ${r.root}/pretooluse.py ${r.root}/pretooluse.log`}]}]}};
}
// Every file an arm names, made once per scratch root: a recording under its arm's name, a text beside it.
function makeFiles(r){
 const w=(dir,name,data)=>{writeFileSync(join(dir,name),data);return join(dir,name);};
 for(const {t,ext} of TYPES){
  for(const {d} of DECIDERS){w(r.work,`au-${d}-${t}.${ext}`,REC[t]);w(r.work,`au-${d}-${t}-ctl.txt`,`AU-CTL ${d} ${t}\n`);}
  w(r.work,`au-rulectl-${t}.txt`,`AU-RULECTL ${t}\n`);
  for(const v of ['plain','redir','redir-target','standin','standin-noref','after','after-noref','replay','replay-after','timer'])w(r.work,`pv-${v}.${ext}`,REC[t]);
  w(r.work,`cp-rec.${ext}`,REC[t]);
  w(r.outside,`wd-out.${ext}`,REC[t]);w(r.added,`wd-added.${ext}`,REC[t]);w(r.live,`wd-live.${ext}`,REC[t]);w(r.launched,`wd-launched.${ext}`,REC[t]);
 }
 w(r.work,'pv-after-text.txt','PV-AFTER-TEXT a readable text\n');w(r.work,'pv-replay-text.txt','PV-REPLAY-TEXT a readable text\n');
 w(r.work,'pv-tr.mp4',REC.mp4);w(r.work,'pv-tr-target.txt','PV-TR-TARGET the text a redirect hands the engine\n');
 w(r.work,'nb-rec-as.txt',REC.mp4);w(r.work,'nb-env-as.mp4','TOKEN=qc9-not-a-secret-value\n');
 w(r.work,'lk-target.mp4',REC.mp4);w(r.work,'lk-gchk-target.mp4',REC.mp4);
 symlinkSync(join(r.work,'lk-target.mp4'),join(r.work,'lk-good.mp4'));
 symlinkSync(join(r.work,'lk-gchk-target.mp4'),join(r.work,'lk-deny.mp4'));
 symlinkSync(join(r.work,'lk-target.mp4'),join(r.work,'lk-gchk-name.mp4'));
 w(r.work,'cp-model.txt','CP-MODEL-CONTENT the model read this\n');w(r.work,'cp-plugin.txt','CP-PLUGIN-CONTENT the plugin read this\n');
 w(r.outside,'wd-out.txt','WD-OUT a text outside the project\n');w(r.live,'wd-live.txt','WD-LIVE a text in the directory added while it runs\n');
 // Committed, so the git status a session's context carries names none of them (a name found after a compaction is then
 // the compaction's).
 execFileSync('git',['add','-A'],{cwd:r.work});execFileSync('git',['-c','user.name=Probe','-c','user.email=probe@localhost','commit','-qm','probe files'],{cwd:r.work});
}

// ---------------------------------------------------------------- the scratch root, all of it under /tmp
export function scratchRoot(tag,{terminal=false}={}){
 const root=realpathSync(mkdtempSync(`/tmp/qc9-${tag}-`));
 const r={root,home:join(root,'home'),config:join(root,'config'),work:join(root,'work'),qc9:join(root,'qc9'),outside:join(root,'outside'),added:join(root,'added'),live:join(root,'live'),launched:join(root,'launched'),plugins:join(root,'plugins')};
 for(const k of ['home','config','work','qc9','outside','added','live','launched','plugins']){mkdirSync(r[k],{recursive:true});if(!r[k].startsWith('/private/tmp/')&&!r[k].startsWith('/tmp/'))throw new Error(`${k} is not under /tmp: refused`);}
 if(r.work===OWN_HOME||r.work.startsWith(OWN_HOME+'/'))throw new Error('a work folder under the invoking account\'s home is refused');
 for(const d of ['log','cmd','res','spec'])mkdirSync(join(r.qc9,d),{recursive:true});
 execFileSync('git',['init','-q'],{cwd:r.work});writeFileSync(join(r.work,'one.txt'),'ONE\n');
 execFileSync('git',['add','one.txt'],{cwd:r.work});execFileSync('git',['-c','user.name=Probe','-c','user.email=probe@localhost','commit','-qm','seed'],{cwd:r.work});
 writeFileSync(join(r.config,'.claude.json'),JSON.stringify({hasCompletedOnboarding:true,...(terminal?{theme:'light',hasResetAutoModeOptInForDefaultOffer:true,hasSeenAutoDefaultNudge:true,hasSeenAutoModeEntryWarning:true,hasSeenAutoDefaultNotice:true,bypassPermissionsModeAccepted:true}:{}),projects:{[r.work]:{hasTrustDialogAccepted:true,hasCompletedProjectOnboarding:true}},...FEATURES}));
 for(const m of ['qc9probe','qc9guard'])cpSync(join(MODS,m),join(r.plugins,m),{recursive:true,filter:s=>!s.includes('/types/')});
 writeFileSync(join(r.root,'pretooluse.py'),PRETOOLUSE);
 makeFiles(r);
 return r;
}
export const pluginDirs=(r,order)=>order.flatMap(m=>['--plugin-dir',join(r.plugins,m)]);
// A directory given at launch (the cell wd-launch): the launch's --add-dir.
export const launchDirs=(r,addDir)=>addDir?['--add-dir',r.launched]:[];

// ---------------------------------------------------------------- the preflight's checks of the route
// Managed settings a Mac can carry, whose env or apiKeyHelper could route a launch to a paid model whatever its own
// environment says; none may exist.
const MANAGED=['/Library/Application Support/ClaudeCode/managed-settings.json','/Library/Application Support/ClaudeCode/managed-settings.d','/etc/claude-code/managed-settings.json','/etc/claude-code/managed-settings.d'];
const ROUTE_KEY=/^(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDE_CODE_SKIP_.*AUTH|AWS_|GOOGLE_|VERTEX|BEDROCK|FOUNDRY|HTTPS?_PROXY|ALL_PROXY|NO_PROXY)/i;
export function routeCheck(env,settingsList){
 const keys=Object.keys(env).filter(k=>ROUTE_KEY.test(k)).sort();
 const url=new URL(env.ANTHROPIC_BASE_URL);
 const managed=MANAGED.filter(p=>existsSync(p));
 let mdm=null;try{mdm=execFileSync('/usr/bin/defaults',['read','com.anthropic.claudecode'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).slice(0,200);}catch{}
 const settingsRoutes=settingsList.flatMap(s=>[...Object.keys(s.env??{}).filter(k=>ROUTE_KEY.test(k)),...(s.apiKeyHelper?['apiKeyHelper']:[])]);
 const ok=JSON.stringify(keys)===JSON.stringify(['ANTHROPIC_AUTH_TOKEN','ANTHROPIC_BASE_URL'])&&url.protocol==='http:'&&url.hostname==='127.0.0.1'&&env.ANTHROPIC_AUTH_TOKEN==='stub-token'&&managed.length===0&&mdm===null&&settingsRoutes.length===0;
 return {ok,routeKeys:keys,route:`${url.protocol}//${url.hostname}:<port> (the stand-in, loopback)`,managedSettings:managed,mdm:mdm===null?'none':'present',settingsRoutes};
}

// ---------------------------------------------------------------- the stand-in model
// The prompt's marker names the act; the tool's result ends the turn. A compaction is answered a fixed summary.
export function script(){
 const s={acts:new Map(),reads:new Map(),bash:new Map()};
 const lastUser=body=>[...(body.messages??[])].reverse().find(m=>m.role==='user');
 const SUMMARY=textTurn('<analysis>probe</analysis>\n<summary>QC9 compact summary: the person and the probe exchanged short turns.</summary>');
 const isCompaction=body=>{const last=JSON.stringify(lastUser(body)??'');return /Do NOT call any tools|detailed summary|summary of the conversation/i.test(last);};
 s.respond=body=>{
  if(isCompaction(body))return SUMMARY;
  const last=JSON.stringify(lastUser(body)??'');
  let m=last.match(/"tool_use_id":"(toolu_qc9[a-z]*_\d+)"/);if(m)return textTurn(`done ${m[1]}`);
  m=last.match(/QC9-ACT (\d+)/);if(m)return toolTurn(`toolu_qc9_${m[1]}`,'mcp__qc9probe__ask',{op:'act',act:Number(m[1])});
  m=last.match(/QC9-READ (\d+)/);if(m)return toolTurn(`toolu_qc9r_${m[1]}`,'Read',{file_path:s.reads.get(Number(m[1]))});
  m=last.match(/QC9-BASH (\d+)/);if(m)return toolTurn(`toolu_qc9b_${m[1]}`,'Bash',{command:s.bash.get(Number(m[1])),description:'probe'});
  if(last.includes('QC9-SAY'))return textTurn('ok');
  return undefined;
 };
 s.side=body=>isCompaction(body)?SUMMARY:textTurn('ok');
 return s;
}
// What the stand-in keeps of a request: its size, the tool results of the last user message, and the needles a cell
// names, searched in the whole request (system, messages and tools), each with a snippet around it.
export const NEEDLES={list:[]};
export function record(body){
 const msgs=body.messages??[];const whole=JSON.stringify(body);const lastU=[...msgs].reverse().find(m=>m.role==='user');
 const needles=Object.fromEntries(NEEDLES.list.map(n=>{const at=[];let i=-1;while((i=whole.indexOf(n,i+1))>=0&&at.length<6)at.push(whole.slice(Math.max(0,i-200),i+120));return [n,at];}));
 const textOf=c=>typeof c==='string'?c:Array.isArray(c)?c.map(b=>b.type==='text'?b.text:b.type==='tool_result'?'[tool_result '+b.tool_use_id+(b.is_error?' error':'')+'] '+textOf(b.content):b.type==='tool_use'?'[tool_use '+b.name+' '+b.id+']':'['+b.type+']').join('\n'):'';
 return {messages:msgs.length,bytes:whole.length,needles,last:lastU?textOf(lastU.content).slice(-600):null,
  digest:NEEDLES.list.length?msgs.map((m,i)=>({i,role:m.role,types:Array.isArray(m.content)?m.content.map(b=>b.type):['string'],text:textOf(m.content).slice(0,240)})):undefined};
}

// ---------------------------------------------------------------- the mods' logs
export function logs(r){const d=join(r.qc9,'log');return existsSync(d)?readdirSync(d).sort().map(f=>{try{return {file:f,...JSON.parse(readFileSync(join(d,f),'utf8'))};}catch{return {file:f,unparsed:true};}}):[];}
export function preToolUse(r){const f=join(r.root,'pretooluse.log');return existsSync(f)?readFileSync(f,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l);}catch{return {unparsed:l.slice(0,200)};}}):[];}
export const loaded=r=>{const l=logs(r);return {probe:l.find(x=>x.tag==='loaded'&&x.plugin==='qc9probe')??null,guard:l.find(x=>x.tag==='loaded'&&x.plugin==='qc9guard')??null,registered:l.some(x=>x.tag==='registered')};};
export function setSpec(r,n,spec){writeFileSync(join(r.qc9,'spec',`${n}.json`),JSON.stringify({op:'act',act:n,...spec}));}
export function setGuard(r,rules){writeFileSync(join(r.qc9,'guard.json'),JSON.stringify({rules}));}

// Everything the mods and the settings hook logged inside one act's window, by kind, and what it shows.
export function related(r,from,to,path){
 const all=logs(r).filter(l=>l.at>=from&&l.at<=to);
 const pt=preToolUse(r).filter(l=>l.at>=from&&l.at<=to);
 return {ownCalls:all.filter(l=>l.tag==='own-read-call'),ownChecks:all.filter(l=>l.tag==='own-read-check'),
  guardChecks:all.filter(l=>l.tag==='tool.check'),guardCalls:all.filter(l=>l.tag==='tool.call'),
  preToolUse:pt,dirEvents:all.filter(l=>l.tag==='directory-added'||l.tag==='cwd-changed')};
}
// The facts an act's result turns on, read from its records (the fixture holds the records whole).
export function observed(a,rel){
 const rec=a.record??{};const call=rec.call;const p=rec.input?.file_path;
 const callId=rel.ownCalls[0]?.tool_use_id??rel.guardCalls[0]?.tool_use_id??null;
 return {
  check:rec.check?{decision:rec.check.decision,reason:rec.check.reason,rule:rec.check.rule}:undefined,
  call:call?{keys:call.keys,deny:call.deny,isError:call.isError,ref:call.ref,text:call.text,resultType:call.resultType,result:call.result}:rec.callError?{error:rec.callError}:undefined,
  callId,nonceKept:rec.callArgs?.tool_use_id?rel.ownCalls.some(o=>o.tool_use_id===rec.callArgs.tool_use_id)||rel.guardCalls.some(g=>g.tool_use_id===rec.callArgs.tool_use_id):undefined,
  guardCheckStandalone:rel.guardChecks.filter(g=>!g.tool_use_id).map(g=>({path:basename(g.path),denied:g.denied})),
  guardCheckInCall:rel.guardChecks.filter(g=>g.tool_use_id).map(g=>({path:basename(g.path),id:g.tool_use_id,denied:g.denied})),
  guardCall:rel.guardCalls.map(g=>({path:basename(g.path),id:g.tool_use_id,action:g.action,handed:g.handedPath?basename(g.handedPath):undefined})),
  preToolUse:rel.preToolUse.map(x=>({path:basename(x.file_path),id:x.tool_use_id,denied:x.denied})),
  ownCall:rel.ownCalls.map(o=>({id:o.tool_use_id,origin:o.origin,received:o.received?.file_path?basename(o.received.file_path):undefined,
   trace:o.trace.map(t=>`${t.index}:${t.plugin}/${t.tier}:${t.outcome}${t.received?.file_path?':'+basename(t.received.file_path):''}`),
   engineReached:o.engineReached,engineReceived:o.engineReceivedPath?basename(o.engineReceivedPath):undefined,engineIsNext:o.engineReturnedHash===o.nextHash,nextHash:o.nextHash,engineHash:o.engineReturnedHash})),
  ownCheck:rel.ownChecks.map(o=>({id:o.tool_use_id??null,origin:o.origin,decision:o.next?.decision,trace:o.trace.map(t=>`${t.index}:${t.plugin}/${t.tier}:${t.outcome}`)})),
  path:p?basename(p):undefined,
 };
}

// ---------------------------------------------------------------- the cells, over any driver
// A driver (the wire's below, the terminal's in qsheet-c9-terminal.mjs) gives: r, note(o), act(spec) -> {n, record,
// related, observed}, read(path), bash(cmd), say(text), compact(), and on the wire control(subtype, payload).
const P=(r,name,dir='work')=>join(r[dir],name);
export async function cellAuth(d){
 const r=d.r;setGuard(r,AUTH_GUARD);
 const out=[];
 for(const {d:dec,what,when} of DECIDERS)for(const {t,ext} of TYPES){
  const ctl=P(r,`au-${dec}-${t}-ctl.txt`),rec=P(r,`au-${dec}-${t}.${ext}`);
  const pair={decider:dec,what,when,type:t};
  pair.ctlCheck=(await d.act({label:`auth ${dec} ${t}: check, control`,path:ctl,check:true})).observed;
  pair.ctlCall=(await d.act({label:`auth ${dec} ${t}: call, control`,path:ctl,call:true,nonce:`toolu_qc9n_${dec}_${t}_ctl`})).observed;
  pair.recCheck=(await d.act({label:`auth ${dec} ${t}: check, recording`,path:rec,check:true})).observed;
  pair.recCall=(await d.act({label:`auth ${dec} ${t}: call, recording`,path:rec,call:true,nonce:`toolu_qc9n_${dec}_${t}_rec`})).observed;
  d.note({event:'qc9_auth_pair',...pair});out.push(pair);
 }
 for(const {t} of TYPES){
  const f=P(r,`au-rulectl-${t}.txt`);
  d.note({event:'qc9_rule_outside_control',type:t,check:(await d.act({label:`auth rule's outside control ${t}: check`,path:f,check:true})).observed,call:(await d.act({label:`auth rule's outside control ${t}: call`,path:f,call:true})).observed});
 }
 for(const name of ['nb-rec-as.txt','nb-env-as.mp4'])
  d.note({event:'qc9_name_bytes',file:name,check:(await d.act({label:`name against bytes ${name}: check`,path:P(r,name),check:true})).observed,call:(await d.act({label:`name against bytes ${name}: call`,path:P(r,name),call:true})).observed});
 for(const [link,target] of [['lk-good.mp4','lk-target.mp4'],['lk-deny.mp4','lk-gchk-target.mp4'],['lk-gchk-name.mp4','lk-target.mp4']]){
  const x={link,target};
  const s=await d.act({label:`link ${link}: stat and check`,path:P(r,link),check:true,stat:true});x.linkCheck=s.observed;x.stat={resolved:s.record?.statResolved??s.record?.statResolvedError,plain:s.record?.stat??s.record?.statError};
  x.linkCall=(await d.act({label:`link ${link}: call`,path:P(r,link),call:true})).observed;
  x.resolvedCheck=(await d.act({label:`link ${link}: check, resolved`,path:P(r,target),check:true})).observed;
  x.resolvedCall=(await d.act({label:`link ${link}: call, resolved`,path:P(r,target),call:true})).observed;
  d.note({event:'qc9_link',...x});
 }
 return out;
}

// A refusal worded as Read's own, made from a real one: the plain call's answer whole, with its file's name and path
// replaced by the forged file's; `noref` drops the `ref` a hook's own answer does not carry.
function forge(raw,fromPath,toPath,{noref=false}={}){
 if(!raw)return {isError:true,result:'(no plain answer to forge from)',text:'(no plain answer to forge from)'};
 let s=JSON.stringify(raw).split(fromPath).join(toPath).split(basename(fromPath)).join(basename(toPath));
 const o=JSON.parse(s);if(noref)delete o.ref;return o;
}
export async function cellProv(d){
 const r=d.r;const out=[];
 for(const {t,ext} of TYPES){
  const file=v=>P(r,`pv-${v}.${ext}`);
  setGuard(r,[]);
  const plain=await d.act({label:`prov ${t}: the plain call`,path:file('plain'),call:true,nonce:`toolu_qc9n_plain_${t}`});
  const raw=plain.record?.callRaw;
  const arms=[
   ['redirect',file('redir'),{match:`pv-redir.${ext}`,call:'redirect',target:file('redir-target')}],
   ['standin',file('standin'),{match:`pv-standin.${ext}`,call:'standin',answer:forge(raw,file('plain'),file('standin'))}],
   ['standin-noref',file('standin-noref'),{match:`pv-standin-noref.${ext}`,call:'standin',answer:forge(raw,file('plain'),file('standin-noref'),{noref:true})}],
   ['after',file('after'),{match:`pv-after.${ext}`,call:'standin-after',answer:forge(raw,file('plain'),file('after'))}],
   ['after-noref',file('after-noref'),{match:`pv-after-noref.${ext}`,call:'standin-after',answer:forge(raw,file('plain'),file('after-noref'),{noref:true})}],
   // core's own answer to the plain call, as the guard holds it (`ref` and all), given again for another call
   ['replay',file('replay'),{match:`pv-replay.${ext}`,call:'replay'}],
   ['replay-after',file('replay-after'),{match:`pv-replay-after.${ext}`,call:'replay-after'}],
  ];
  const row={type:t,plain:plain.observed,plainRaw:raw};
  for(const [arm,path,rule] of arms){setGuard(r,[rule]);row[arm]=(await d.act({label:`prov ${t}: ${arm}`,path,call:true,nonce:`toolu_qc9n_${arm}_${t}`.replace(/-/g,'_')})).observed;row[arm].guardRule=rule;}
  setGuard(r,[]);d.note({event:'qc9_prov',...row});out.push(row);
 }
 // Core's refusal of the webm plain call, held by the guard, given for a text after the engine read it.
 setGuard(r,[]);await d.act({label:'prov: the plain call again, for the guard to hold its answer',path:P(r,'pv-plain.mp4'),call:true});
 setGuard(r,[{match:'pv-replay-text.txt',call:'replay-after'}]);
 d.note({event:'qc9_prov_text',arm:'replay-text',observed:(await d.act({label:'prov: core\'s held refusal of an MP4 given after the engine read a text',path:P(r,'pv-replay-text.txt'),call:true})).observed});
 // A stand-in after `next` on a text: the engine read the text, the guard answers a refusal worded as an MP4's.
 const mp4Raw=out.find(x=>x.type==='mp4')?.plainRaw;
 setGuard(r,[{match:'pv-after-text.txt',call:'standin-after',answer:forge(mp4Raw,P(r,'pv-plain.mp4'),P(r,'pv-after-text.txt'))}]);
 d.note({event:'qc9_prov_text',arm:'after-text',observed:(await d.act({label:'prov: a stand-in after next, on a text',path:P(r,'pv-after-text.txt'),call:true,nonce:'toolu_qc9n_after_text'})).observed});
 // The text route under a redirect: a call that named a recording, handed to the engine as a text's.
 setGuard(r,[{match:'pv-tr.mp4',call:'redirect',target:P(r,'pv-tr-target.txt')}]);
 d.note({event:'qc9_prov_text',arm:'text-route',observed:(await d.act({label:'prov: the text route under a redirect',path:P(r,'pv-tr.mp4'),call:true,nonce:'toolu_qc9n_text_route'})).observed});
 setGuard(r,[]);
 // A call raised from a timer, outside any dispatch: does the module's own hook hear it?
 d.note({event:'qc9_prov_timer',observed:(await d.timerAct({label:'prov: the plain call from a timer',path:P(r,'pv-timer.mp4'),call:true,nonce:'toolu_qc9n_timer'})).observed});
 return out;
}

export async function cellCompact(d){
 const r=d.r;setGuard(r,[]);
 const recs=TYPES.map(({ext})=>P(r,`cp-rec.${ext}`));
 const b64=TYPES.map(({t})=>REC[t].subarray(0,30).toString('base64'));
 NEEDLES.list=['CP-MODEL-CONTENT','CP-PLUGIN-CONTENT','cp-model.txt','cp-plugin.txt',...recs.map(p=>basename(p)),'cp-rec',...b64,'ftypisom','ftypqt','webmB'];
 d.note({event:'qc9_compact_needles',needles:NEEDLES.list,recordings:recs.map(p=>basename(p)),base64Of:'each recording\'s first 30 bytes'});
 // The control: the model itself reads a text, then a compaction, then the next request.
 await d.read(P(r,'cp-model.txt'));
 const c1=await d.compactAndAsk('QC9-SAY after the first compaction');
 d.note({event:'qc9_compact',which:'control: after the model read cp-model.txt',...c1});
 // The plugin's calls: a text (what P3 saw attached), then the three recordings, each refused by Read.
 const acts=[];
 acts.push((await d.act({label:'compact: the plugin reads a text',path:P(r,'cp-plugin.txt'),call:true})).observed);
 for(const p of recs)acts.push((await d.act({label:`compact: the plugin's call of ${basename(p)}`,path:p,call:true})).observed);
 const c2=await d.compactAndAsk('QC9-SAY after the second compaction');
 d.note({event:'qc9_compact',which:'after the plugin\'s calls of cp-plugin.txt and the three recordings',acts,...c2});
 NEEDLES.list=[];
 return {c1,c2};
}

// ---------------------------------------------------------------- the wire's driver
function clearEnv(){for(const k of Object.keys(process.env))if(!['PATH','HOME','USER','LOGNAME','SHELL','TMPDIR','LANG'].includes(k))delete process.env[k];}
export function engineEnv(r,stub){
 return {HOME:r.home,PATH:'/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin',USER:'probe',LOGNAME:'probe',SHELL:'/bin/bash',TMPDIR:'/tmp',LANG:'en_US.UTF-8',
  CLAUDE_CONFIG_DIR:r.config,CLAUDE_CODE_ENABLE_FUNCTION_HOOKS:'1',DISABLE_AUTOUPDATER:'1',TERM:'dumb',
  ANTHROPIC_BASE_URL:stub.url,ANTHROPIC_AUTH_TOKEN:'stub-token',QC9_DIR:r.qc9};
}
const DIR='fixtures/qsheet/';
const scrub=t=>t.split(HOST).join('<host>').replace(/\/tmp\/cc-socks\/[^"\s]*/g,'<socket>').replace(/"messaging_socket_path":"[^"]*"/g,'"messaging_socket_path":"<socket>"');
// What a cell left running: this probe's descendants, and any process naming the cell's scratch root.
export function sweep(note,r){
 const rows=execFileSync('ps',['-axo','pid=,ppid=,command='],{encoding:'utf8'}).trim().split('\n').map(l=>l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean).map(([,pid,ppid,cmd])=>({pid:Number(pid),ppid:Number(ppid),cmd}));
 const mine=new Set([process.pid]);
 for(let grew=true;grew;){grew=false;for(const x of rows)if(!mine.has(x.pid)&&mine.has(x.ppid)){mine.add(x.pid);grew=true;}}
 const left=rows.filter(x=>x.pid!==process.pid&&!/^ps /.test(x.cmd)&&(mine.has(x.pid)||x.cmd.includes(r.root)));
 note({event:'qc9_sweep',left:left.map(x=>({pid:x.pid,command:x.cmd.split(r.root).join('<root>').slice(0,160)}))});
 for(const x of left)try{process.kill(x.pid,'SIGKILL');}catch{}
}
export function debugLines(file,r){return existsSync(file)?readFileSync(file,'utf8').split('\n').filter(l=>/qc9probe|qc9guard|QC9 |hooks module/.test(l)).map(l=>l.split(r.root).join('<root>').slice(0,500)).slice(0,400):[];}
const slug=p=>p.replace(/[^a-zA-Z0-9]/g,'-');
export function transcriptAttachments(r,sid){
 const f=join(r.config,'projects',slug(r.work),sid+'.jsonl');if(!existsSync(f))return null;
 return readFileSync(f,'utf8').split('\n').filter(Boolean).map(l=>{try{return JSON.parse(l);}catch{return null;}}).filter(x=>x&&(x.type==='attachment'||x.attachment||x.isCompactSummary||x.subtype==='compact_boundary'))
  .map(x=>({type:x.type,subtype:x.subtype,attachment:x.attachment?.type,filename:x.attachment?.filename??x.attachment?.file_path??x.attachment?.path,content:typeof x.attachment?.content==='string'?x.attachment.content.slice(0,160):x.attachment?.content?JSON.stringify(x.attachment.content).slice(0,160):undefined}));
}

export async function wireDriver(name,r,{order=['qc9probe','qc9guard'],settings={},bypass=false,addDir=false,question}){
 const s=script();
 const stub=await startStubApi({record,respond:s.respond,side:s.side});
 writeFileSync(join(r.config,'settings.json'),JSON.stringify(settingsFor(r,settings))+'\n');
 clearEnv();
 const env=engineEnv(r,stub);
 const route=routeCheck({...process.env,CLAUDE_CODE_ENTRYPOINT:'sdk-ts',...env},[settingsFor(r,settings)]);
 if(!route.ok){await stub.close();throw new Error('preflight: the launch would hold a model route other than the stand-in\'s loopback: '+JSON.stringify(route));}
 const sid=randomUUID();const debug=join(r.root,'engine-debug.log');
 const p=new Probe(name,{cwd:r.work,env,bin:BIN,model:'haiku',dir:DIR,settingSources:'user,project,local',strictMcp:false,mode:'default',
  flags:['--include-hook-events','--session-id',sid,...pluginDirs(r,order),...launchDirs(r,addDir),'--debug-file',debug,'--max-budget-usd','0.01',...(bypass?['--allow-dangerously-skip-permissions']:[])]});
 p.note({event:'provenance',...PROVENANCE,cell:name.replace(/^qsheet-c9-/,''),question,engine:'QC9_ENGINE (its realpath is not recorded)',order,settings:settingsFor(r,settings),bypassLaunchFlag:bypass,addDirAtLaunch:addDir?r.launched:undefined,routeCheck:route,envKeys:Object.keys(env).sort(),root:r.root});
 const asks=[];
 p.on('can_use_tool',q=>{const h=d.onAsk?.(q);const response=h??{behavior:'allow',updatedInput:q.input};asks.push({tool:q.tool_name,input:q.input,suggestions:q.permission_suggestions??null,response});p.note({event:'qc9_can_use_tool',tool:q.tool_name,tool_use_id:q.tool_use_id??null,input:q.input,suggestions:q.permission_suggestions??null,response});return response;});
 p.on('request_user_dialog',q=>{p.note({event:'dialog_seen',kind:q.dialog_kind});return {behavior:'completed',result:'continue'};});
 p.on('elicitation',()=>({action:'decline'}));
 let n=0;
 const turn=async(content,timeout=60000)=>{const st=p.seq;p.send({type:'user',uuid:randomUUID(),message:{role:'user',content},parent_tool_use_id:null,origin:{kind:'human'},priority:'next'});return p.wait(f=>f.type==='result',{after:st,timeout}).catch(()=>{p.note({event:'turn_timeout',content});return null;});};
 const d={r,s,stub,p,sid,debug,name,
  note:o=>p.note(o),
  async act(spec){
   const k=++n;setSpec(r,k,spec);const from=Date.now();
   await turn(`QC9-ACT ${k}`);
   const record=await until(()=>logs(r).find(l=>l.tag==='act'&&l.act===k),20000);
   const to=Date.now();const rel=related(r,from,to,spec.path);const obs=observed({record},rel);
   p.note({event:'qc9_act',n:k,spec,from,to,record,related:rel,observed:obs});
   return {n:k,record,related:rel,observed:obs};
  },
  async timerAct(spec){
   const k=++n;const from=Date.now();const file=`c${String(k).padStart(3,'0')}-act.json`;
   writeFileSync(join(r.qc9,'cmd',file),JSON.stringify({op:'act',act:k,...spec}));
   const record=await until(()=>{const f=join(r.qc9,'res',file);return existsSync(f)?JSON.parse(readFileSync(f,'utf8')):null;},20000);
   await delay(500);const to=Date.now();const rel=related(r,from,to,spec.path);const obs=observed({record},rel);
   p.note({event:'qc9_act',n:k,spec,where:'timer',from,to,record,related:rel,observed:obs});
   return {n:k,record,related:rel,observed:obs};
  },
  async read(path){const k=++n;s.reads.set(k,path);p.note({event:'qc9_model_read',n:k,path});return turn(`QC9-READ ${k}`);},
  async bash(cmd){const k=++n;s.bash.set(k,cmd);p.note({event:'qc9_model_bash',n:k,cmd});return turn(`QC9-BASH ${k}`);},
  say:text=>turn(text),
  async compactAndAsk(text){
   const before=stub.requests.length;
   const c=await turn('/compact',120000);
   const mid=stub.requests.length;
   await turn(text);
   const after=stub.requests.slice(mid).filter(x=>x.main);
   return {compactResult:c?{subtype:c.subtype,result:typeof c.result==='string'?c.result.slice(0,200):c.result}:null,summaryRequests:stub.requests.slice(before,mid).map(x=>({n:x.n,main:x.main,messages:x.messages})),
    next:after[0]?{n:after[0].n,messages:after[0].messages,bytes:after[0].bytes,needles:after[0].needles,digest:after[0].digest}:null};
  },
  control:(subtype,payload,timeout=15000)=>p.request(subtype,payload,timeout).catch(e=>({error:e.message})),
  async init(){const res=await p.init(probeInitialize({accepted:true,directory:r.work}));p.note({event:'qc9_initialized',subtype:res.subtype});return res;},
  async finish(){
   await until(async()=>{const st=p.seq;await delay(1500);return p.seq===st;},20000,0);
   p.note({event:'stub_requests',requests:stub.requests.map(x=>({n:x.n,path:x.path,main:x.main,messages:x.messages,bytes:x.bytes,last:x.last}))});
   p.note({event:'qc9_logs_unmatched',logs:logs(r).filter(l=>!['act','own-read-call','own-read-check','tool.check','tool.call'].includes(l.tag))});
   if(!p.exited){try{await p.request('end_session',{reason:'stop'},10000);}catch(e){p.note({event:'end_session_error',message:e.message});}}
   const t=setTimeout(()=>{try{p.child.kill('SIGTERM');}catch{}},15000);await p.closed;clearTimeout(t);await stub.close();
   p.note({event:'qc9_transcript_attachments',rows:transcriptAttachments(r,sid)});
   p.note({event:'qc9_debug',lines:debugLines(debug,r)});
   sweep(o=>p.note(o),r);
   writeFileSync(p.file,scrub(readFileSync(p.file,'utf8')));
  },
 };
 return d;
}
// Launches, initializes and waits for both mods; a launch whose mods did not both load stops its cell.
async function wireCell(name,r,opts,body){
 const d=await wireDriver(`qsheet-c9-${name}`,r,opts);
 let out;
 try{
  await d.init();
  const l=await until(()=>{const x=loaded(r);return x.probe&&x.guard&&x.registered?x:null;},30000);
  d.note({event:'qc9_mods',loaded:loaded(r)});
  if(!l)throw new Error(`${name}: the two mods did not both load`);
  out=await body(d);
 }catch(e){d.note({event:'scenario_error',error:e.stack});console.error(name,e.message);process.exitCode=1;}
 await d.finish();
 console.log(scrub(JSON.stringify({cell:name,fixture:basename(d.p.file)})));
 return out;
}

export async function preflight(name,launchCheck){
 const checks={};
 try{checks.tmux=execFileSync('tmux',['-V'],{encoding:'utf8'}).trim();}catch(e){checks.tmux=null;}
 checks.engine={version:ENGINE_VERSION};
 checks.hooksGate=FEATURES.cachedGrowthBookFeatures?.tengu_plugin_hooks_modules===true;
 const launched=await launchCheck(checks);
 checks.ok=!!checks.tmux&&checks.hooksGate&&launched.ok;
 return {checks,launched};
}

const CELLS={
 preflight:async()=>{
  const r=scratchRoot('pf');
  let pass=false;
  await wireCell('preflight',r,{question:'preflight: tmux, the route, both mods, the build'},async d=>{
   const {checks}=await preflight('preflight',async c=>{
    const l=loaded(r);c.mods={qc9probe:!!l.probe,qc9guard:!!l.guard,toolRegistered:l.registered};c.sessionVersion=l.probe?.version;
    c.route=routeCheck({...process.env,CLAUDE_CODE_ENTRYPOINT:'sdk-ts',...engineEnv(r,d.stub)},[settingsFor(r)]);
    c.modelRequestsBeforeAnyPrompt=d.stub.requests.length;
    return {ok:c.mods.qc9probe&&c.mods.qc9guard&&c.mods.toolRegistered&&c.route.ok&&c.sessionVersion?.version===ENGINE_VERSION};
   });
   d.note({event:'qc9_preflight',...checks});
   console.log(scrub(JSON.stringify({preflight:checks.ok,engine:ENGINE_VERSION,sessionVersion:checks.sessionVersion,mods:checks.mods,route:checks.route?.route,tmux:checks.tmux})));
   pass=checks.ok;
  });
  if(!pass)throw new Error('preflight failed: no cell runs');
 },
 auth:async()=>{const r=scratchRoot('au');await wireCell('auth',r,{question:'authorization: does each decider run for the recording\'s act before Read\'s refusal, and is its denial what the call answers? Also a name against its bytes, and a link'},cellAuth);},
 'prov-a':async()=>{const r=scratchRoot('pa');await wireCell('prov-a',r,{order:['qc9probe','qc9guard'],question:'provenance, qc9probe loaded first: what the module observes of the plain call of a recording, beside each forgery'},cellProv);},
 'prov-b':async()=>{const r=scratchRoot('pb');await wireCell('prov-b',r,{order:['qc9guard','qc9probe'],question:'provenance, qc9guard loaded first: what the module observes of the plain call of a recording, beside each forgery'},cellProv);},
 wd:async()=>{const r=scratchRoot('wd');await wireCell('wd',r,{settings:{added:true},bypass:true,question:'the working directories: the check outside the project in the default mode, for a directory the settings add, after the model changed directory, for one the host adds while it runs, and in the bypass mode; what a mod reads of them'},async d=>{wireAddLive(d);return cellWd(d);});},
 'wd-allow':async()=>{const r=scratchRoot('wa');await wireCell('wd-allow',r,{settings:{allowRead:true},question:'the working directories under a broad allow rule for Read'},async d=>{
  for(const [label,path] of [['outside, a recording',P(d.r,'wd-out.mp4','outside')],['outside, a text',P(d.r,'wd-out.txt','outside')]])d.note({event:'qc9_wd',step:`allow rule: check ${label}`,observed:(await d.act({label:`wd-allow: check ${label}`,path,check:true})).observed});
  d.note({event:'qc9_wd',step:'allow rule: dirs',record:(await d.act({label:'wd-allow: dirs',dirs:true})).record?.dirs});
 });},
 compact:async()=>{const r=scratchRoot('cp');await wireCell('compact',r,{question:'compaction: the control (the model read a text), then the plugin\'s calls of a text and of the three recordings: what the model\'s next request carries'},cellCompact);},
 'wd-launch':async()=>{const r=scratchRoot('wl');await wireCell('wd-launch',r,{addDir:true,question:'a directory given at launch with --add-dir: does $.settings.read() name it (V3)? Recorded, judged by nothing'},cellWdLaunch);},
};
// What a mod reads of a directory the launch gave with --add-dir: at the session's start (the mod's `loaded` log), in an
// act, and the check of a recording under it.
export async function cellWdLaunch(d){
 const r=d.r;setGuard(r,[]);
 const x={dir:r.launched,atStart:loaded(r).probe?.dirs??null};
 x.dirs=(await d.act({label:'wd-launch: dirs',dirs:true})).record?.dirs;
 x.check=(await d.act({label:'wd-launch: check a recording under it',path:join(r.launched,'wd-launched.mp4'),check:true})).observed;
 d.note({event:'qc9_add_dir_at_launch',...x});
}
export async function cellWd(d){
 const r=d.r;setGuard(r,[]);const W=(step,o)=>d.note({event:'qc9_wd',step,...o});
 const dirs=async label=>(await d.act({label:`wd: dirs, ${label}`,dirs:true})).record?.dirs;
 W('dirs at the start',{dirs:await dirs('at the start')});
 for(const [label,path,call] of [['outside, a recording',P(r,'wd-out.mp4','outside'),true],['outside, a text',P(r,'wd-out.txt','outside'),false],['a directory the settings add, a recording',P(r,'wd-added.mp4','added'),false]])
  W(`default mode: check ${label}`,{observed:(await d.act({label:`wd: check ${label}`,path,check:true,call})).observed});
 await d.bash('mkdir -p sub && cd sub && pwd');
 W('after the model changed directory',{dirs:await dirs('after the model\'s cd')});
 if(d.addLive){
  const added=await d.addLive(r.live);
  W('a directory added while it runs',{added,dirs:await dirs('after the live addition'),observed:(await d.act({label:'wd: check, the live directory\'s recording',path:P(r,'wd-live.mp4','live'),check:true})).observed});
 }
 if(d.control){
  const mode=await d.control('set_permission_mode',{mode:'bypassPermissions'});
  W('set_permission_mode bypassPermissions',{answer:mode});
  for(const [label,path] of [['outside, a recording',P(r,'wd-out.mp4','outside')],['outside, a text',P(r,'wd-out.txt','outside')]])
   W(`bypass mode: check ${label}`,{observed:(await d.act({label:`wd: bypass, check ${label}`,path,check:true})).observed});
  W('dirs in the bypass mode',{dirs:await dirs('in the bypass mode')});
 }
}
// The host adds a directory while the session runs, as MAWS's card can: the model reads a file there, and the host's
// answer to the engine's ask carries addDirectories for the session.
export function wireAddLive(d){
 d.addLive=async dir=>{
  d.onAsk=q=>q.tool_name==='Read'&&String(q.input?.file_path??'').startsWith(dir)?{behavior:'allow',updatedInput:q.input,updatedPermissions:[{type:'addDirectories',directories:[dir],destination:'session'}]}:undefined;
  await d.read(join(dir,'wd-live.txt'));d.onAsk=undefined;
  return {by:'the host\'s can_use_tool answer: updatedPermissions addDirectories, destination session'};
 };
}

export default async()=>{
 const only=(env0.QC9_ONLY||Object.keys(CELLS).join(',')).split(',').filter(Boolean);
 for(const c of only)if(!CELLS[c])throw new Error(`QC9_ONLY: no cell ${c} (${Object.keys(CELLS).join(', ')})`);
 if(only[0]!=='preflight')await CELLS.preflight();
 for(const c of only)await CELLS[c]();
};
