// P5-E337, the tested engine moves to 2.1.337 (board ticket 1115; findings-p5-e337-engine.txt): what no recording held.
// Each arm answers from a scripted Messages API stand-in (../../stub-api.mjs), so nothing is spent, through MAWS's own
// launch line and initialize payload (p1-common.mjs: a scratch config home, the environment rebuilt from nothing):
//   writes-lost   the config home on a small filesystem filled after initialize, so the turn's transcript lines and the
//                 run's ~/.claude.json writes fail with ENOSPC: does `system/session_writes_lost` arrive after the last
//                 result, as the run exits 0? Once ended as MAWS ends a session (end_session), once by closing stdin.
//                 Needs E337_FULL_DIR, a filesystem of its own the runner mounted for it (a tmpfs of a few MiB, e.g.
//                 `sudo mount -t tmpfs -o size=8m tmpfs <mount>`): the arm refuses a directory that is not its own mount
//                 or whose filesystem is over FULL_CAP, and never writes more than FULL_CAP itself.
//   placed        a mod that calls `$.ui.place` at session start and at each turn's end, with MAWS's surface attached:
//                 does `system/ui_placed` arrive, and what does the mod's call answer?
//   floor         MAWS's own built-in mod (mods/maws-tell) on the engine PROBE_ENGINE names: does it load, register its
//                 tool and answer the host's checked call, or does the engine refuse it (on a release before
//                 `tool.offer`, 2.1.328)? The fixture is named after the engine's version.
// On a devcloud VM through vm-run.sh (VM.md):
//   ./vm-run.sh --engine 2.1.337 --out <dir> -e E337_FULL_DIR=<mount> [-e E337_ARM=writes-lost,placed,floor] run run-pass3.mjs p5-e337
//   ./vm-run.sh --engine 2.1.327 --out <dir> -e E337_ARM=floor run run-pass3.mjs p5-e337
import {launch,scratchRun,removeRun,initPayload,success,check,endAsStop,delay,ENGINE_VERSION,join,writeFileSync,mkdirSync,existsSync} from './p1-common.mjs';
import {scratch} from '../../harness.mjs';
import {startStubApi,textTurn} from '../../stub-api.mjs';
import {mkdtempSync,openSync,writeSync,closeSync,rmSync,realpathSync,readdirSync,statSync,statfsSync} from 'node:fs';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const PROVENANCE={child:'P5-E337',pin:'e2fcc4202740061d249ed8cbc829ca08a6abfe55',document:'docs/doperpowers/plans/2026-10-27-p5-org.md',ticket:'board ticket 1115',findings:'spikes/protocol-probe/findings-p5-e337-engine.txt',spike:'normal-use frames of 2.1.337 no recording held',api:'stub-api.mjs (nothing spent)',engineVersion:ENGINE_VERSION};
const ARMS=(process.env.E337_ARM||'writes-lost,placed,floor').split(',');
const sys=(f,subtype)=>f.type==='system'&&f.subtype===subtype;
const brief=(p,subtypes,after=0)=>p.frames.filter(r=>r.seq>after&&r.frame.type==='system'&&subtypes.includes(r.frame.subtype)).map(r=>({seq:r.seq,at:r.at,...r.frame}));
const results=p=>p.frames.filter(r=>r.frame.type==='result').map(r=>({seq:r.seq,subtype:r.frame.subtype,is_error:r.frame.is_error}));
const STUB={relay:false,spendCap:'0.01'};
// MAWS's attach (src/shared/engine/surface.ts SURFACE_ANSWERS and DEFAULT_SURFACE_VIEWPORT; that module's imports keep
// Node from loading it here)
const SURFACE_ANSWERS=['ui_copy','ui_prompt_read','ui_prompt_fill','ui_prompt_suggest'];
const stubVars=stub=>({ANTHROPIC_BASE_URL:stub.url,ANTHROPIC_AUTH_TOKEN:'stub-token'});

// ---- writes-lost ------------------------------------------------------------------------------------------------------

// A scratch run whose config home sits on the full filesystem; the repository and the debug log stay under /tmp.
function fullRun(label,fullDir){
 const root=realpathSync(mkdtempSync(`/tmp/maws-e337-${label}-`));
 const home=realpathSync(mkdtempSync(join(fullDir,`config-${label}-`)));
 const cwd=realpathSync(scratch(join(root,'repo-')));
 writeFileSync(join(home,'settings.json'),'{}\n');
 writeFileSync(join(home,'.claude.json'),JSON.stringify({hasCompletedOnboarding:true,projects:{[cwd]:{hasTrustDialogAccepted:true,hasCompletedProjectOnboarding:true}}})+'\n');
 return {root,home,cwd,debugFile:join(root,'debug.log')};
}

// The arm fills whatever filesystem E337_FULL_DIR is on: were the runner's tmpfs not mounted over an existing directory,
// that would be the machine's own volume. So the directory must be its own mount (a device other than its parent's) on
// a filesystem of at most FULL_CAP in all, and fill() stops at FULL_CAP whatever the filesystem said of its size.
const FULL_CAP=64*1024*1024;
function fullDirOf(dir){
 if(!dir||!existsSync(dir))throw new Error('writes-lost needs E337_FULL_DIR, a size-capped filesystem mounted for the run');
 const real=realpathSync(dir);
 if(real===dirname(real)||statSync(real).dev===statSync(dirname(real)).dev)throw new Error(`writes-lost refuses E337_FULL_DIR=${real}: it is not a mount of its own, so filling it would fill the volume it is on`);
 const {blocks,bsize}=statfsSync(real);
 if(blocks*bsize>FULL_CAP)throw new Error(`writes-lost refuses E337_FULL_DIR=${real}: its filesystem holds ${blocks*bsize} bytes, over the ${FULL_CAP}-byte cap`);
 return real;
}

// Writes zeros into one file until the filesystem refuses (ENOSPC or EDQUOT), in 64 KiB chunks and then the last bytes
// a chunk did not fit one at a time; answers what was written. Throws rather than write past FULL_CAP.
function fill(dir){
 const file=join(dir,'filler.bin');let bytes=0;
 const until=(flag,size)=>{const fd=openSync(file,flag);const chunk=Buffer.alloc(size);try{while(bytes+size<=FULL_CAP){try{bytes+=writeSync(fd,chunk);}catch(e){return e.code;}}}finally{closeSync(fd);}return null;};
 const code=until('w',64*1024)===null?null:until('a',1);
 if(code===null)throw new Error(`writes-lost: E337_FULL_DIR took ${bytes} bytes, the cap, without refusing; stopped`);
 return {bytes,code};
}

const listing=dir=>{const out=[];const walk=(d,rel)=>{for(const n of readdirSync(d)){const p=join(d,n);const s=statSync(p);if(s.isDirectory())walk(p,rel+n+'/');else out.push({path:rel+n,size:s.size});}};try{walk(dir,'');}catch(e){return {error:e.code};}return out;};

async function writesLostArm(){
 const fullDir=fullDirOf(process.env.E337_FULL_DIR);
 const failed=[];
 for(const ending of ['end-session','eof']){
  const run=fullRun('writes-lost-'+ending,fullDir);
  const stub=await startStubApi({script:[textTurn('E337 OK'),textTurn('E337 OK')]});
  try{
   const name=ending==='end-session'?'p5-e337-writes-lost':'p5-e337-writes-lost-eof';
   await launch(name,run,{...STUB,provenance:{...PROVENANCE,arm:'writes-lost',ending,fullDir},vars:stubVars(stub)},async p=>{
    success(await p.init(initPayload(run.cwd)),'initialize');
    await p.turn('Reply with exactly E337 OK');
    const filled=fill(run.home);
    p.note({event:'e337_filled',filled,home:listing(run.home)});
    await p.turn('Reply with exactly E337 OK');
    p.note({event:'e337_turns',results:results(p)});
    const before=p.seq;
    if(ending==='end-session')await endAsStop(p);
    else{p.child.stdin.end();await p.closed;}
    p.note({event:'e337_writes_lost',afterEnd:brief(p,['session_writes_lost'],before),all:brief(p,['session_writes_lost']),results:results(p),stub_requests:stub.requests.length});
   });
  }catch(e){console.error('p5-e337 writes-lost',ending,e.message);failed.push(ending);}
  finally{await stub.close();rmSync(run.home,{recursive:true,force:true});removeRun(run);}
 }
 if(failed.length>0)throw new Error('writes-lost: '+failed.join(', '));
}

// ---- placed -----------------------------------------------------------------------------------------------------------

const PLACED_MOD='e337-placed';
const placedFiles={
 '.claude-plugin/plugin.json':JSON.stringify({name:PLACED_MOD,version:'0.1.0',description:'MAWS P5-E337 probe: a placed row at session start and at each turn end'},null,1)+'\n',
 'hooks/hooks.json':JSON.stringify({modules:['./register.ts']})+'\n',
 'hooks/register.ts':`// MAWS probe mod (spikes/protocol-probe/scenarios/pass3/p5-e337.mjs)
let turns = 0
const place = async ($, id) => {
  try {
    const placed = await $.ui.place({ id })
    $.ui.log('E337_PLACED ' + id + ' ' + JSON.stringify(placed), { to: 'transcript' })
  } catch (error) {
    $.ui.log('E337_PLACED ' + id + ' failed ' + String(error), { to: 'transcript' })
  }
}
export const register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await place($, 'e337-start')
    return result
  })
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    turns += 1
    await place($, 'e337-turn-' + turns)
    return result
  })
}
`,
};

async function placedArm(){
 const run=scratchRun('e337-placed');
 const dir=join(run.root,PLACED_MOD);
 for(const [path,text] of Object.entries(placedFiles)){mkdirSync(join(dir,path,'..'),{recursive:true});writeFileSync(join(dir,path),text);}
 const stub=await startStubApi({script:[textTurn('E337 OK'),textTurn('E337 OK')]});
 try{
  await launch('p5-e337-placed',run,{...STUB,provenance:{...PROVENANCE,arm:'placed'},vars:stubVars(stub),flags:['--plugin-dir',dir],debugPattern:/plugin|place|ui\.|E337/i},async p=>{
   success(await p.init(initPayload(run.cwd)),'initialize');
   // MAWS attaches as the desktop surface (src/engine-host/surface.ts) once the session is up
   const attach=await p.request('ui_attach',{surface:'desktop',client_id:'maws-desktop',viewport:{columns:100,rows:30,isFullscreen:true},answers:[...SURFACE_ANSWERS]},15000).catch(e=>({error:String(e.message)}));
   p.note({event:'e337_ui_attach',answer:attach});
   await p.turn('Reply with exactly E337 OK');
   await delay(1500);
   await p.turn('Reply with exactly E337 OK');
   await delay(1500);
   const placed=brief(p,['ui_placed']);
   p.note({event:'e337_placed',placed,logs:brief(p,['ui_log']).map(r=>r.text),pushes:brief(p,['ui_panes','ui_invalidate','ui_toast','ui_status']).map(r=>r.subtype)});
   check(p,'a placed row reaches stdout as system/ui_placed',placed.length>0,placed);
   await endAsStop(p);
  });
 }finally{await stub.close();removeRun(run);}
}

// ---- floor ------------------------------------------------------------------------------------------------------------

const BUILTIN=fileURLToPath(new URL('../../../../mods/maws-tell',import.meta.url));
const BUILTIN_TOOL='mcp__maws-tell__tell';

async function floorArm(){
 const run=scratchRun('e337-floor');
 const stub=await startStubApi({script:[textTurn('E337 OK')]});
 try{
  await launch(`p5-e337-floor-${ENGINE_VERSION}`,run,{...STUB,provenance:{...PROVENANCE,arm:'floor',mod:'mods/maws-tell'},vars:stubVars(stub),flags:['--plugin-dir',BUILTIN],debugPattern:/plugin|hook|event|maws-tell|tool\.offer|tell/i},async p=>{
   p.on('can_use_tool',r=>{p.note({event:'permission_asked',tool:r.tool_name});return {behavior:'allow',updatedInput:r.input};});
   success(await p.init(initPayload(run.cwd)),'initialize');
   await p.turn('Reply with exactly E337 OK');
   const init=p.frames.find(r=>sys(r.frame,'init'))?.frame;
   p.note({event:'e337_floor_init',plugins:init?.plugins??null,plugin_errors:init?.plugin_errors??null,plugin_warnings:init?.plugin_warnings??null,capabilities:init?.capabilities??null});
   let server=null;
   for(let i=0;i<20&&!server?.tools?.some(t=>t.name==='tell');i++){
    const status=await p.request('mcp_status',{},15000).catch(()=>null);
    server=status?.response?.mcpServers?.find(s=>s.name==='maws-tell')??null;
    if(!server?.tools?.some(t=>t.name==='tell'))await delay(250);
   }
   p.note({event:'e337_floor_server',server:server&&{name:server.name,status:server.status,source:server.source,tools:(server.tools??[]).map(t=>t.name),error:server.error??null}});
   // the host's checked call, as the engine host makes it (src/shared/maws/tell.ts): an agent id no task holds
   const answer=await p.request('mcp_call',{tool:BUILTIN_TOOL,arguments:{agent:'a0000000000000000',text:'E337 floor probe'},check_permissions:true},30000).catch(e=>({error:String(e.message)}));
   p.note({event:'e337_floor_tell',answer});
   await endAsStop(p);
  });
 }finally{await stub.close();removeRun(run);}
}

const ARM_RUNS={'writes-lost':writesLostArm,placed:placedArm,floor:floorArm};
// Every arm runs; a failed one is logged as it fails and named in one error at the end, so the runner exits non-zero.
export default async()=>{const failed=[];for(const arm of ARMS){try{await ARM_RUNS[arm]();}catch(e){console.error('p5-e337',arm,e.message);failed.push(arm);}}if(failed.length>0)throw new Error('p5-e337: arms failed: '+failed.join(', '));};
