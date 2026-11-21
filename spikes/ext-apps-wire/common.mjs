// The ext-apps wire spike's shared pieces (spikes/ext-apps-wire/findings.md). Every launch is MAWS's, through the
// protocol probe's p1-common `launch` (src/engine-host/launch.ts ENGINE_FLAGS, `--settings {"dialogExpiry":"never"}`,
// buildEnvironment's constants, ENABLE_TOOL_SEARCH=true, the scratch CLAUDE_CONFIG_DIR it creates and deletes), plus the
// pieces p1-common leaves out that MAWS sets: the `maws` SDK server's flags, CLAUDE_CODE_EMIT_TOOL_USE_SUMMARIES=false,
// CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING=1, CLAUDE_CODE_QUESTION_PREVIEW_FORMAT=html. The probe's stdio server
// (./probe-server.mjs) is a user-scope server in the scratch `.claude.json`, so the launch line is MAWS's unchanged.
// Model turns go to the scripted Messages API stand-in (../protocol-probe/stub-api.mjs, nothing spent, every request
// recorded) unless a scenario asks for the relay.
import {launch,scratchRun,removeRun,initPayload,success,check,endAsStop,delay,BIN,ENGINE_VERSION,join,writeFileSync,existsSync} from '../protocol-probe/scenarios/pass3/p1-common.mjs';
import {SdkServer} from '../protocol-probe/sdk-mcp.mjs';
import {startStubApi,toolTurn,textTurn} from '../protocol-probe/stub-api.mjs';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
export {success,check,delay,toolTurn,textTurn,BIN,ENGINE_VERSION};

export const HERE=fileURLToPath(new URL('.',import.meta.url));
const SERVER=join(HERE,'probe-server.mjs');
export const FIXTURE_DIR='../ext-apps-wire/fixtures/'; // relative to the protocol probe's root, as the harness wants it
export const stdioServer=log=>({type:'stdio',command:process.execPath,args:[SERVER,log]});
const MAWS_VARS={CLAUDE_CODE_EMIT_TOOL_USE_SUMMARIES:'false',CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING:'1',CLAUDE_CODE_QUESTION_PREVIEW_FORMAT:'html',MAWS_LANE:'B'};
const MAWS_FLAGS=['--disallowedTools','AskUserQuestion','--allowedTools','mcp__maws__ask'];
const PROVENANCE={charter:'docs/charter.md',child:'ext-apps-wire spike (extension app system design)',pin:'8551ab5a303b84e3c2e0ca55dba4e7fd90065dcc',document:'spikes/ext-apps-wire/findings.md',spike:'ext-apps-wire'};
const load=()=>execFileSync('sysctl',['-n','vm.loadavg'],{encoding:'utf8'}).trim();

// An SDK-hosted server shaped like MAWS's `maws` (initialize answers `tools.listChanged: true`), whose tool list is
// mutable and listed with each tool's `_meta`, and whose calls may be async (`call` returning a promise).
export class MutableSdkServer extends SdkServer{
 constructor(name,tools){super(name,tools);}
 async handleAsync(message){
  if(message.method==='tools/list'&&message.id!==undefined){this.seen.push({method:'tools/list',id:message.id,kind:'request',tools:this.tools.map(t=>t.name)});return {jsonrpc:'2.0',id:message.id,result:{tools:this.tools.map(({call:_c,...t})=>t)}};}
  if(message.method==='tools/call'&&message.id!==undefined){
   const tool=this.tools.find(t=>t.name===message.params?.name);
   this.seen.push({method:'tools/call',id:message.id,kind:'request',name:message.params?.name});this.calls.push({name:message.params?.name,arguments:message.params?.arguments??null});
   if(!tool)return {jsonrpc:'2.0',id:message.id,error:{code:-32602,message:'unknown tool '+message.params?.name}};
   return {jsonrpc:'2.0',id:message.id,result:await tool.call(message.params.arguments??{})};
  }
  return super.handle(message);
 }
}
export const sdkTool=(name,extra={},call=()=>({content:[{type:'text',text:name.toUpperCase()+'_DONE'}]}))=>({name,description:`Probe tool ${name}.`,inputSchema:{type:'object',properties:{x:{type:'number'}}},...extra,call});

// What one Messages API request carried, kept to what the questions read: every tool with its deferral (MCP tools with
// description and schema), and every message block, whole when it names a probe marker or an MCP tool, else a head.
const WATCH=/VIEW_STATE|mcp__|deferred|PROBE|SHOW_VIEW|APP_REFRESH|ALPHA|BETA|GAMMA|system-reminder|ui:\/\//;
const textOf=c=>typeof c==='string'?c:Array.isArray(c)?c.map(b=>b?.type==='text'?b.text:'').join(''):'';
export function record(body){
 const system=textOf(body.system);
 const block=b=>{
  if(b.type==='text')return WATCH.test(b.text)?{type:'text',chars:b.text.length,text:b.text.slice(0,20000)}:{type:'text',chars:b.text.length,head:b.text.slice(0,160)};
  if(b.type==='tool_use')return {type:'tool_use',id:b.id,name:b.name,input:b.input};
  if(b.type==='tool_result')return {type:'tool_result',tool_use_id:b.tool_use_id,is_error:b.is_error??false,content:typeof b.content==='string'?b.content.slice(0,4000):(b.content??[]).map(c=>c.type==='text'?{type:'text',text:c.text.slice(0,4000)}:c.type==='tool_reference'?c:{type:c.type})};
  return {type:b.type,...(b.type==='tool_reference'&&{tool_name:b.tool_name})};
 };
 const messages=(body.messages??[]).map((m,i)=>({i,role:m.role,blocks:(typeof m.content==='string'?[{type:'text',text:m.content}]:m.content??[]).map(block)}));
 const tools=(body.tools??[]).map(t=>({name:t.name,defer_loading:t.defer_loading??null,...(String(t.name).startsWith('mcp__')&&{description:t.description,input_schema:t.input_schema,...(t._meta&&{_meta:t._meta})})}));
 const around=(re)=>{const out=[];let m;const g=new RegExp(re.source,'g');while((m=g.exec(system))&&out.length<4){out.push(system.slice(Math.max(0,m.index-300),m.index+500));g.lastIndex=m.index+500;}return out;};
 return {model:body.model,systemChars:system.length,systemMcp:around(/mcp__|deferred|ui:\/\/|ToolSearch/),systemMentions:{mcpApp:/mcp-app|MCP App/i.test(system),uiScheme:system.includes('ui://'),deferred:/deferred/i.test(system)},messages,tools};
}

// Long strings in a fixture (the 1, 6 and 11 MB resources) are cut after the run, their length kept in the marker.
function truncateFixture(file,limit=24000){
 const cut=v=>typeof v==='string'?(v.length>limit?`${v.slice(0,200)}…[ext-apps-wire: truncated, ${v.length} chars]`:v):Array.isArray(v)?v.map(cut):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,cut(x)])):v;
 const rows=readFileSync(file,'utf8').split('\n').filter(Boolean).map(l=>JSON.stringify(cut(JSON.parse(l))));
 writeFileSync(file,rows.join('\n')+'\n');
}
export const serverLog=file=>existsSync(file)?readFileSync(file,'utf8').split('\n').filter(Boolean).map(JSON.parse):[];

// One MAWS launch with the probe server at user scope. `appsHost`: CLAUDE_CODE_MCP_APPS_HOST=1; `stub`: the scripted
// API (an array of turns) or null for the relay; `sdk`: {name: MutableSdkServer} the host serves (declared at initialize).
export async function probeLaunch(name,{question,script=null,appsHost=false,sdk={},vars={},hooks,spendCap='0.01',settings={},extra=()=>({})},body){
 const run=scratchRun('eaw-'+name,{settings});
 const logFile=join(run.root,'probe-server.log');
 const globalPath=join(run.home,'.claude.json');
 const g=JSON.parse(readFileSync(globalPath,'utf8'));g.mcpServers={probe:stdioServer(logFile),...extra(run)};writeFileSync(globalPath,JSON.stringify(g)+'\n');
 const stub=script?await startStubApi({script,record}):null;
 const loadBefore=load();
 let p;
 try{
  p=await launch(name,run,{dir:FIXTURE_DIR,relay:!stub,spendCap:stub?'0.01':spendCap,provenance:{...PROVENANCE,question},flags:[...(Object.keys(sdk).includes('maws')?MAWS_FLAGS:[])],
   vars:{...MAWS_VARS,...(appsHost&&{CLAUDE_CODE_MCP_APPS_HOST:'1'}),...(stub&&{ANTHROPIC_BASE_URL:stub.url,ANTHROPIC_AUTH_TOKEN:'stub-token'}),...vars}},async(p,ctx)=>{
   p.note({event:'load_average',phase:'before',loadavg:loadBefore});
   const servers={...sdk};
   p.servers=servers;
   p.on('mcp_message',async r=>{const s=servers[r.server_name];if(!s)return {mcp_response:{jsonrpc:'2.0',id:r.message?.id??0,error:{code:-32601,message:`the probe serves no MCP server named "${r.server_name}"`}}};const a=await s.handleAsync(r.message);return {mcp_response:a??{jsonrpc:'2.0',result:{},id:0}};});
   p.asked=[];
   p.on('can_use_tool',r=>{p.asked.push(r.tool_name);p.note({event:'permission_asked',tool:r.tool_name});return {behavior:'allow',updatedInput:r.input};});
   const init=await p.init({...initPayload(run.cwd),...(Object.keys(sdk).length&&{sdkMcpServers:Object.keys(sdk)}),...(hooks&&{hooks})});
   p.note({event:'initialize_answer_summary',subtype:init.subtype,keys:Object.keys(init.response??{}).sort(),capabilities:init.response?.capabilities??null});
   p.waitConnected=async(server,ms=30000)=>{const t0=Date.now();for(;;){const s=success(await p.request('mcp_status'),'mcp_status');const row=s.mcpServers.find(x=>x.name===server);if(row?.status==='connected')return row;if(Date.now()-t0>ms)throw new Error(server+' never connected: '+JSON.stringify(row));await delay(500);}};
   p.timed=async(subtype,payload,timeout=60000)=>{const t0=performance.now();let r;try{r=await p.request(subtype,payload,timeout);}catch(e){r={subtype:'timeout',error:e.message};}return {ms:Math.round(performance.now()-t0),r};};
   p.loadNow=load;
   try{await body(p,{...ctx,run,stub,logFile});}
   finally{
    if(stub)p.note({event:'stub_requests',requests:stub.requests});
    p.note({event:'probe_server_log',rows:serverLog(logFile)});
    for(const [n,s] of Object.entries(servers))p.note({event:'sdk_server_seen',server:n,seen:s.seen,calls:s.calls});
    p.note({event:'load_average',phase:'after',loadavg:load()});
   }
   await endAsStop(p);
  });
 }finally{if(stub)await stub.close();removeRun(run);const file=join(HERE,'fixtures',name+'.jsonl');if(existsSync(file))truncateFixture(file);}
 return p;
}
