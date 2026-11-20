// Questions 1 to 3 (spikes/ext-apps-wire/findings.md): tool UI metadata, mcp_read_resource, mcp_call; against the
// scripted API, nothing spent. One launch per mode:
//   node a-ui-meta.mjs off   MAWS's launch as it is          -> fixtures/a-ui-meta-off.jsonl
//   node a-ui-meta.mjs on    plus CLAUDE_CODE_MCP_APPS_HOST=1 -> fixtures/a-ui-meta-on.jsonl
// Idle (no turn): mcp_status, mcp_read_resource on every resource and on refused cases, mcp_call on each tool. Then one
// turn whose scripted model calls show_view, the app-only app_refresh, slow_tool (6 s; during it the host calls
// mcp_call and mcp_read_resource) and the SDK server's widget tool.
import {probeLaunch,MutableSdkServer,sdkTool,success,toolTurn,textTurn,delay} from './common.mjs';

const mode=process.argv[2]??'off';
const summarise=c=>({uri:c.uri,mimeType:c.mimeType,textChars:c.text?.length??null,blobChars:c.blob?.length??null,_meta:c._meta??null,textHead:c.text?.slice(0,120)??null,blob:c.blob&&c.blob.length<200?c.blob:undefined});
const UI_META={ui:{resourceUri:'ui://maws/widget.html',visibility:['model','app']},'anthropic/alwaysLoad':true};
const maws=new MutableSdkServer('maws',[
 sdkTool('ask'),
 sdkTool('widget',{_meta:UI_META},()=>({content:[{type:'text',text:'WIDGET_TEXT'}],structuredContent:{probe:'WIDGET_STRUCTURED'},_meta:{'probe/resultMeta':'WIDGET_RESULT_META'}})),
 sdkTool('widget_app_only',{_meta:{ui:{resourceUri:'ui://maws/widget.html',visibility:['app']}}}),
]);
const script=[
 toolTurn('toolu_a1','mcp__probe__show_view',{title:'t',content:'hello view'}),
 toolTurn('toolu_a2','mcp__probe__app_refresh',{page:2}),
 toolTurn('toolu_a3','mcp__probe__slow_tool',{ms:6000}),
 toolTurn('toolu_a4','mcp__maws__widget',{x:1}),
 toolTurn('toolu_a5','mcp__maws__widget_app_only',{x:2}),
 textTurn('A_DONE'),
];
await probeLaunch(`a-ui-meta-${mode}`,{question:'Q1-Q3: where tool _meta.ui reaches the host, the app-only tool, result structuredContent/_meta, mcp_read_resource, mcp_call idle and mid-turn; CLAUDE_CODE_MCP_APPS_HOST '+mode,script,appsHost:mode==='on',sdk:{maws},settings:{permissions:{deny:['mcp__probe__plain_echo']}}},async(p)=>{
 const row=await p.waitConnected('probe');
 const status=success(await p.request('mcp_status'),'mcp_status');
 p.note({event:'q1_mcp_status',servers:status.mcpServers.map(s=>({name:s.name,status:s.status,scope:s.scope,tools:s.tools,capabilities:s.capabilities??null,keys:Object.keys(s).sort()}))});
 // Q2, idle reads
 const reads=[];
 for(const [serverName,uri] of [['probe','ui://probe/view.html'],['probe','ui://probe/view.html'],['probe','ui://probe/blob.bin'],['probe','ui://probe/big-1m.html'],['probe','ui://probe/big-6m.html'],['probe','ui://probe/big-11m.html'],['probe','ui://probe/missing.html'],['probe','file:///probe/plain.txt'],['maws','ui://maws/widget.html'],['nosuch','ui://x/y.html']]){
  const {ms,r}=await p.timed('mcp_read_resource',{serverName,uri});
  reads.push({serverName,uri,ms,subtype:r.subtype,error:r.error??null,contents:r.response?.contents?.map(summarise)??null,responseKeys:r.response?Object.keys(r.response):null});
 }
 p.note({event:'q2_idle_reads',loadavg:p.loadNow(),reads});
 // Q3, idle calls
 const calls=[];
 for(const [tool,args] of [['mcp__probe__app_refresh',{page:1}],['mcp__probe__show_view',{content:'from host'}],['mcp__probe__plain_echo',{text:'x'}],['mcp__maws__widget',{x:1}],['mcp__maws__widget_app_only',{x:1}]]){
  const {ms,r}=await p.timed('mcp_call',{tool,arguments:args});
  calls.push({tool,ms,subtype:r.subtype,error:r.error??null,response:r.response??null});
 }
 p.note({event:'q3_idle_calls',loadavg:p.loadNow(),calls,permissionAsked:[...p.asked]});
 // the two mcp_call options the initialize answer advertises (mcp_call_check_permissions_v1, mcp_call_result_not_for_model_v1);
 // the scratch settings deny mcp__probe__plain_echo
 const optioned=[];
 for(const [tool,args,opts] of [['mcp__probe__plain_echo',{text:'denied?'},{}],['mcp__probe__plain_echo',{text:'denied?'},{check_permissions:true}],['mcp__probe__app_refresh',{page:3},{check_permissions:true}],['mcp__probe__show_view',{content:'checked'},{check_permissions:true}],['mcp__probe__show_view',{content:'not for model'},{result_not_for_model:true}]]){
  const before=p.asked.length;
  const {ms,r}=await p.timed('mcp_call',{tool,arguments:args,...opts});
  optioned.push({tool,opts,ms,subtype:r.subtype,error:r.error??null,response:r.response??null,permissionAskedDuring:p.asked.slice(before)});
 }
 p.note({event:'q3_idle_calls_options',calls:optioned});
 // the turn
 const after=p.seq;
 p.user('Show me the probe view.');
 await p.wait(f=>f.type==='assistant'&&f.message?.content?.some(b=>b.type==='tool_use'&&b.name==='mcp__probe__slow_tool'),{after});
 await delay(1000);
 const midSeq=p.seq;
 const [c1,c2,rd]=await Promise.all([p.timed('mcp_call',{tool:'mcp__probe__app_refresh',arguments:{page:9}}),p.timed('mcp_call',{tool:'mcp__probe__show_view',arguments:{content:'mid-turn'}}),p.timed('mcp_read_resource',{serverName:'probe',uri:'ui://probe/view.html'})]);
 const resultSeen=p.frames.some(r=>r.seq>after&&r.frame.type==='result');
 p.note({event:'q3_mid_turn',startedAtSeq:midSeq,turnResultSeenBeforeAnswers:resultSeen,loadavg:p.loadNow(),calls:[{tool:'app_refresh',ms:c1.ms,subtype:c1.r.subtype,error:c1.r.error??null,structured:c1.r.response?.structuredContent??null},{tool:'show_view',ms:c2.ms,subtype:c2.r.subtype,error:c2.r.error??null}],read:{ms:rd.ms,subtype:rd.r.subtype,error:rd.r.error??null}});
 const result=await p.wait(f=>f.type==='result',{after});
 p.note({event:'turn_result',subtype:result.subtype,num_turns:result.num_turns,permissionAsked:[...p.asked]});
});
