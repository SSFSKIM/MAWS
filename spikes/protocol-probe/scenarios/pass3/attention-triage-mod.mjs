// The attention sidebar's terminal commands (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "Empirical
// unknowns"): what the engine does with mods/maws-triage. The arms, chosen by ATM_ARM:
//   terminal     the interactive engine in tmux: both commands idle, unreadable, while a turn runs, and after /clear; the
//                files handed over, the transcript's rows, what the model was sent
//   background   the same in a background job (`claude --bg`, then `claude attach`)
//   skills       one documented route for a person's own sessions, the mod's folder under `<config>/skills`, and its
//                removal: every file of the config home before, between and after, with a session at each point
//   marketplace  the other, `claude plugin marketplace add` and `plugin install`, and its removal, the same way
//   headless     the engine as MAWS runs it (stream-json, entrypoint sdk-ts) in a home that has the mod: is either
//                command listed, and what a prompt that types one does
// The engine writes type files into a mod folder it loads in place, so every arm loads a copy.
// No model: the engine's API is stub-api.mjs. The engine is PROBE_ENGINE; every home is a scratch one under ATM_ROOT, and
// the engine's environment holds nothing of the caller's. The working folder is under /tmp, never below the person's home:
// the engine reads CLAUDE.md and `.claude/skills` from every parent of it.
// Run: PROBE_ENGINE=<claude> ATM_ROOT=<dir> ATM_ARM=terminal node run-pass3.mjs attention-triage-mod
import {execFileSync,spawn} from 'node:child_process';
import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {delay,redact} from '../../harness.mjs';
import {startStubApi,textTurn,toolTurn} from '../../stub-api.mjs';

const MOD=fileURLToPath(new URL('../../../../mods/maws-triage',import.meta.url));
const FIXTURES=fileURLToPath(new URL('../../fixtures/uxwave/',import.meta.url));
const ZONE='Asia/Seoul';

function setup(){
 const BIN=process.env.PROBE_ENGINE,ROOT=process.env.ATM_ROOT;
 if(!BIN||!ROOT)throw new Error('PROBE_ENGINE and ATM_ROOT are needed');
 mkdirSync(ROOT,{recursive:true});
 const root=realpathSync(mkdtempSync(ROOT+'/run-'));const config=join(root,'config'),home=join(root,'home');const work=realpathSync(mkdtempSync('/tmp/maws-atm-work-'));
 for(const d of [config,home])mkdirSync(d);
 writeFileSync(join(config,'.claude.json'),JSON.stringify({hasCompletedOnboarding:true,theme:'light',projects:{[work]:{hasTrustDialogAccepted:true,hasCompletedProjectOnboarding:true}}},null,2));
 const env=api=>({PATH:'/usr/bin:/bin:/usr/sbin:/sbin',HOME:home,CLAUDE_CONFIG_DIR:config,TZ:ZONE,LANG:'en_US.UTF-8',TERM:'xterm-256color',SHELL:'/bin/sh',TMPDIR:root,...(api?{ANTHROPIC_BASE_URL:api,ANTHROPIC_AUTH_TOKEN:'stub'}:{}),DISABLE_AUTOUPDATER:'1',CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL:'1',CLAUDE_CODE_DAEMON_COLD_START:'transient',CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1'});
 const version=execFileSync(BIN,['--version'],{env:env(),encoding:'utf8'}).trim();
 // every path of the run is written as <config>, <work>, <home>, and the mod's folder as <mod>
 const clean=text=>[[config,'<config>'],[work,'<work>'],[home,'<home>'],[root,'<root>']].reduce((t,[from,to])=>t.split(from).join(to),text);
 return {BIN,root,remove:()=>{for(const d of [root,work])rmSync(d,{recursive:true,force:true});},config,home,work,env,version,clean:v=>JSON.parse(redact(clean(JSON.stringify(v))))};
}
const copyMod=to=>{cpSync(MOD,to,{recursive:true});return to;};
const skillsFolder=s=>join(s.config,'skills/maws-triage');
const rowsOf=file=>readFileSync(file,'utf8').trim().split('\n').map(l=>JSON.parse(l));
// The rows the finding is about: prompts, answers and commands whole, the engine's own bookkeeping by its type alone.
const kept=row=>row.type==='user'||row.type==='assistant'||row.type==='system'?row:{type:row.type,...(row.attachment?{attachment:row.attachment.type}:{}),...(row.timestamp?{timestamp:row.timestamp}:{})};
const transcripts=config=>{const dir=join(config,'projects');if(!existsSync(dir))return [];return readdirSync(dir).flatMap(s=>readdirSync(join(dir,s)).filter(n=>n.endsWith('.jsonl')).map(n=>join(dir,s,n))).sort((a,b)=>statSync(a).birthtimeMs-statSync(b).birthtimeMs);};
const acts=config=>{const dir=join(config,'maws/triage');return existsSync(dir)?readdirSync(dir).map(n=>({name:n,mtimeMs:statSync(join(dir,n)).mtimeMs,mode:(statSync(join(dir,n)).mode&0o777).toString(8),body:readFileSync(join(dir,n),'utf8')})).sort((a,b)=>a.mtimeMs-b.mtimeMs):[];};
// what a request says of the commands: its tools, and every text that names one
const record=body=>({tools:(body.tools??[]).map(t=>t.name),texts:[...(Array.isArray(body.system)?body.system:[{text:String(body.system??'')}]).map(b=>['system',b.text]),...body.messages.flatMap(m=>(typeof m.content==='string'?[{type:'text',text:m.content}]:m.content).map(b=>[m.role,b.type==='text'?b.text:JSON.stringify(b)]))].filter(([,t])=>/snooze|complete\b|maws/i.test(t)&&/\/complete|\/snooze|snooze|maws/i.test(t)).map(([role,text])=>({role,text:text.length>400?text.slice(Math.max(0,text.search(/snooze|maws/i)-150),text.search(/snooze|maws/i)+250):text}))});

async function terminal(s,flags,{script,steps,api:given}){
 const api=given??await startStubApi({script,record});const name='atm-'+process.pid;
 const tmux=(...a)=>execFileSync('tmux',['-L',name,'-f','/dev/null',...a],{encoding:'utf8',env:{...s.env(),PATH:process.env.PATH}});
 const pane=()=>tmux('capture-pane','-p','-t',name);
 const until=async(test,ms=60000)=>{const end=Date.now()+ms;while(Date.now()<end){const v=test();if(v)return v;await delay(250);}return null;};
 const type=async(text)=>{tmux('send-keys','-t',name,'-l',text);await delay(700);tmux('send-keys','-t',name,'Enter');};
 const out=[];let requestsSeen=0;const lines=new Map(transcripts(s.config).map(f=>[f,rowsOf(f).length]));
 const step=async(label,extra={})=>{
  await delay(1500);const rows=transcripts(s.config).flatMap(f=>{const all=rowsOf(f);const from=lines.get(f)??0;lines.set(f,all.length);return all.slice(from).map(kept);});
  out.push({step:label,at:new Date().toISOString(),...extra,rows,acts:acts(s.config),requests:api.requests.slice(requestsSeen),pane:pane()});requestsSeen=api.requests.length;
 };
 tmux('new-session','-d','-s',name,'-x','150','-y','45','-c',s.work,...Object.entries(s.env(api.url)).flatMap(([k,v])=>['-e',k+'='+v]),s.BIN,...(given?[]:['--model','claude-haiku-4-5']),...flags);
 try{
  if(!await until(()=>/❯/.test(pane()),90000))throw new Error('no prompt: '+pane());
  await delay(3000);await steps({type,step,until,pane,tmux:(...a)=>tmux(...a.slice(0,1),'-t',name,...a.slice(1)),api});
 }catch(e){out.push({step:'error',error:e.message,pane:pane()});}
 finally{try{tmux('kill-server');}catch{}await delay(3000);if(!given)await api.close();}
 return out;
}

const SLOW=toolTurn('toolu_slow','Bash',{command:"perl -e 'select(undef,undef,undef,14)'; echo waited",description:'Wait'});
async function terminalArm(s){
 const steps=await terminal(s,['--plugin-dir',copyMod(join(s.root,'maws-triage')),'--allowedTools','Bash'],{script:[SLOW,textTurn('the turn is over'),textTurn('second answer')],steps:async({type,step,until,pane,tmux,api})=>{
  await step('ready');
  tmux('send-keys','-l','/snoo');await delay(1500);await step('typeahead');tmux('send-keys','C-u');await delay(500);
  await type('/snooze 2h');await step('idle, before any prompt: /snooze 2h');
  await type('/snooze soon');await step('idle: /snooze soon');
  await type('go');await until(()=>api.mainTurns()>=1);await delay(2500);
  await type('/snooze tomorrow 9am');await delay(1500);await step('turn running: /snooze tomorrow 9am',{mainTurnsAnswered:api.mainTurns()});
  await type('/complete');await delay(1500);await step('turn running: /complete',{mainTurnsAnswered:api.mainTurns()});
  await until(()=>api.mainTurns()>=2);await delay(2500);await step('the turn ended');
  await type('/snooze');await step('idle: /snooze');
  await type('/complete the report');await step('idle: /complete the report');
  await type('again');await until(()=>api.mainTurns()>=3);await delay(2000);await step('a later prompt');
  await type('/clear');await delay(2500);await step('/clear');
  await type('/complete');await step('after /clear: /complete');
 }});
 return {steps};
}

// The files an install could touch, with their hashes; a small JSON file is kept whole. The rest of the config home is
// the engine's bookkeeping of any run (`.claude.json`, backups, sessions, projects) and names the machine.
const tree=dir=>{const out={};const walk=d=>{for(const e of readdirSync(d,{withFileTypes:true})){const p=join(d,e.name);if(e.isDirectory()){walk(p);if(readdirSync(p).length===0)out[p.slice(dir.length+1)+'/']='empty folder';}else{let b;try{b=readFileSync(p);}catch{continue;} /* a session on its way out removes its own */out[p.slice(dir.length+1)]=e.name.endsWith('.json')&&b.length<6000?b.toString():createHash('sha256').update(b).digest('hex').slice(0,12);}}};walk(dir);return Object.fromEntries(Object.entries(out).filter(([k])=>dir.endsWith('/market')||/^(settings|plugins|skills)/.test(k)));};
const diff=(a,b)=>({added:Object.fromEntries(Object.entries(b).filter(([k])=>!(k in a))),removed:Object.keys(a).filter(k=>!(k in b)),changed:Object.fromEntries(Object.entries(b).filter(([k,v])=>k in a&&a[k]!==v).map(([k,v])=>[k,{before:a[k],after:v}]))});
const quiet={script:[],steps:text=>async({type,step})=>{await type('/snooze 45m');await delay(2500);await step(text);}};
const cliOf=s=>(...args)=>{let out,code=0;try{out=execFileSync(s.BIN,args,{env:s.env(),cwd:s.work,encoding:'utf8',stdio:['ignore','pipe','pipe']});}catch(e){out=(e.stdout??'')+(e.stderr??'');code=e.status;}return {run:'claude '+args.join(' '),code,out};};
// a person's own settings, to see them kept; the first command migrates them once, so it runs before the first tree
function ownSettings(s){writeFileSync(join(s.config,'settings.json'),JSON.stringify({model:'haiku',enabledPlugins:{'other@elsewhere':false}},null,2)+'\n');cliOf(s)('plugin','list');}
const mine=out=>{const all=JSON.parse(out);return all.filter(p=>!p.id.endsWith('@builtin'));};
async function skillsArm(s){
 ownSettings(s);const cli=cliOf(s),steps=[];let last=tree(s.config);
 const act=(run,fn)=>{fn();const now=tree(s.config);steps.push({run,files:diff(last,now)});last=now;};
 const list=()=>steps.push({run:'claude plugin list --json',plugins:mine(cli('plugin','list','--json').out)});
 act('copy mods/maws-triage to <config>/skills/maws-triage',()=>copyMod(skillsFolder(s)));list();
 const installed=await terminal(s,[],{script:[textTurn('an answer')],steps:async({type,step,until,api})=>{
  await type('/snooze 45m');await delay(2500);await step('a session: /snooze 45m');
  await type('hello');await until(()=>api.mainTurns()>=1);await delay(1500);await step('a prompt, for what the model is sent');
  rmSync(skillsFolder(s),{recursive:true});await delay(4000);await type('/snooze 45m');await delay(2500);await step('the folder removed under the running session: /snooze 45m');
  copyMod(skillsFolder(s));await delay(4000);await type('/snooze 45m');await delay(2500);await step('and copied back: /snooze 45m');rmSync(skillsFolder(s),{recursive:true});await delay(2000);
 }});
 last=tree(s.config);act('copy it again',()=>copyMod(skillsFolder(s)));
 const again=await terminal(s,[],{...quiet,steps:quiet.steps('a second session: /snooze 45m')});
 const used=diff(last,tree(s.config));last=tree(s.config);
 act('remove <config>/skills/maws-triage',()=>rmSync(skillsFolder(s),{recursive:true}));list();
 const after=await terminal(s,[],{...quiet,steps:quiet.steps('a session after the removal: /snooze 45m')});
 return {steps,installed,again,writtenIntoTheFolder:Object.keys(used.added).filter(k=>k.startsWith('skills/')),after,left:leftOf(s)};
}
const leftOf=s=>tree(s.config);
async function marketplaceArm(s){
 // the marketplace MAWS would keep: a folder with one entry whose source is the mod beside it
 const market=join(s.root,'market');mkdirSync(join(market,'.claude-plugin'),{recursive:true});copyMod(join(market,'maws-triage'));
 writeFileSync(join(market,'.claude-plugin/marketplace.json'),JSON.stringify({name:'maws',owner:{name:'MAWS'},plugins:[{name:'maws-triage',source:'./maws-triage',description:'/complete and /snooze for MAWS'}]},null,2));
 ownSettings(s);const steps=[];let last=tree(s.config);const run=cliOf(s);
 const cli=(...args)=>{const {out,...rest}=run(...args);const now=tree(s.config);steps.push({...rest,...(args.includes('--json')?{plugins:mine(out)}:{out}),files:diff(last,now)});last=now;};
 cli('plugin','marketplace','add',market);cli('plugin','install','maws-triage@maws','--scope','user');cli('plugin','list','--json');
 const before=tree(market);const installed=await terminal(s,[],{...quiet,steps:quiet.steps('installed: /snooze 45m')});
 const writtenIntoTheFolder=Object.keys(diff(before,tree(market)).added);last=tree(s.config);
 cli('plugin','uninstall','maws-triage@maws','--scope','user');cli('plugin','marketplace','remove','maws');cli('plugin','list','--json');
 const after=await terminal(s,[],{...quiet,steps:quiet.steps('removed: /snooze 45m')});
 return {steps,installed,writtenIntoTheFolder,after,left:leftOf(s)};
}

async function backgroundArm(s){
 copyMod(skillsFolder(s));writeFileSync(join(s.config,'settings.json'),JSON.stringify({model:'claude-haiku-4-5',permissions:{allow:['Bash']}}));
 const api=await startStubApi({script:[SLOW,textTurn('the turn is over')],record});
 const sh=(...args)=>{try{return execFileSync(s.BIN,args,{env:s.env(api.url),cwd:s.work,encoding:'utf8',stdio:['ignore','pipe','pipe']});}catch(e){return (e.stdout??'')+(e.stderr??'');}};
 const started=sh('--bg','go');const short=/\b([0-9a-f]{8})\b/.exec(started)?.[1];let steps=[],stopped;
 try{
  if(!short)throw new Error('no job: '+started);
  steps=await terminal(s,['attach',short],{api,steps:async({type,step,until})=>{
   await until(()=>api.mainTurns()>=1);await type('/snooze 2h');await delay(2500);await step('turn running: /snooze 2h',{mainTurnsAnswered:api.mainTurns()});
   await until(()=>api.mainTurns()>=2);await delay(3000);await type('/complete');await delay(2500);await step('idle: /complete');
  }});
 }finally{stopped=[...(short?[sh('stop',short)]:[]),sh('daemon','stop','--any')];await api.close();}
 return {started,steps,stopped,roster:sh('daemon','status')};
}

async function headlessArm(s){
 copyMod(skillsFolder(s));
 const api=await startStubApi({script:[textTurn('an answer')],record});const frames=[];
 const child=spawn(s.BIN,['-p','--input-format','stream-json','--output-format','stream-json','--verbose','--model','claude-haiku-4-5','--setting-sources','user,project,local','--replay-user-messages'],{cwd:s.work,env:{...s.env(api.url),CLAUDE_CODE_ENTRYPOINT:'sdk-ts'},stdio:['pipe','pipe','pipe']});
 let buffer='';child.stdout.setEncoding('utf8');child.stdout.on('data',d=>{buffer+=d;let i;while((i=buffer.indexOf('\n'))>=0){const l=buffer.slice(0,i);buffer=buffer.slice(i+1);if(l.trim())frames.push(JSON.parse(l));}});
 let stderr='';child.stderr.on('data',d=>{stderr+=d;});
 const send=f=>child.stdin.write(JSON.stringify(f)+'\n');const until=async(test,ms=60000)=>{const end=Date.now()+ms;while(Date.now()<end){const v=frames.filter(test);if(v.length)return v;await delay(200);}return [];};
 send({type:'control_request',request_id:'init',request:{subtype:'initialize'}});await until(f=>f.type==='control_response');
 const names=frames.find(f=>f.type==='control_response')?.response?.response?.commands?.map(c=>c.name)??[];
 const prompt=async text=>{const from=frames.length;send({type:'user',message:{role:'user',content:text},parent_tool_use_id:null});await until(f=>f.type==='result'&&frames.indexOf(f)>=from);return {text,frames:frames.slice(from).filter(f=>f.type!=='stream_event')};};
 const prompts=[await prompt('hello'),await prompt('/complete'),await prompt('/snooze 2h')];
 child.stdin.end();await new Promise(r=>child.on('close',r));await api.close();
 return {listed:{initialize:names.filter(n=>/snooze|complete/.test(n)),initializeCount:names.length,init:frames.filter(f=>f.type==='system'&&f.subtype==='init').map(f=>({slash:f.slash_commands?.filter(n=>/snooze|complete/.test(n)),slashCount:f.slash_commands?.length,skills:f.skills?.filter(n=>/snooze|complete/.test(n)),plugins:f.plugins?.filter(p=>!p.source.endsWith('@builtin'))})).slice(0,1)},prompts,acts:acts(s.config),requests:api.requests,stderr};
}

export default async()=>{
 const arm=process.env.ATM_ARM;const run={terminal:terminalArm,background:backgroundArm,skills:skillsArm,marketplace:marketplaceArm,headless:headlessArm}[arm];if(!run)throw new Error('ATM_ARM=terminal, background, skills, marketplace or headless');
 const s=setup();const result=s.clean({provenance:{probe:'attention sidebar, the terminal commands',arm,engineVersion:s.version,mod:'mods/maws-triage',zone:ZONE,api:'stub-api.mjs'},...await run(s)});
 const file=(process.env.ATM_OUT||FIXTURES)+`attention-triage-${arm}-${s.version.split(' ')[0]}.json`;
 writeFileSync(file,JSON.stringify(result,null,1)+'\n');s.remove();console.log(file);
};
