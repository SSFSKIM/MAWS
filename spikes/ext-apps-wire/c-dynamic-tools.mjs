// Question 5 (spikes/ext-apps-wire/findings.md): dynamic tools on a `maws`-shaped SDK server and the runtime server
// set, against the scripted API (nothing spent); MAWS's launch with ENABLE_TOOL_SEARCH=true.  -> fixtures/c-dynamic-tools.jsonl
// Turn 1: the model calls alpha; inside alpha's call the host adds beta and sends notifications/tools/list_changed;
//   then, same turn, ToolSearch select:beta and a direct beta call. Turn 2: beta again. The host removes beta.
// Turn 3: beta, ToolSearch select:beta. The host adds an SDK server maws2 and a stdio server probe2 (mcp_set_servers).
// Turn 4: their tools. The host removes them. Turn 5: maws2's tool. Last, mcp_set_servers {} and the status after it.
import {probeLaunch,MutableSdkServer,sdkTool,success,toolTurn,textTurn,delay,stdioServer} from './common.mjs';
import {join} from 'node:path';

let p;
const maws=new MutableSdkServer('maws',[sdkTool('ask'),sdkTool('alpha')]);
// alpha's real body: add beta, then notify, then wait for the engine's re-list (or 5 s)
maws.tools[1].call=async()=>{
 maws.tools.push(sdkTool('beta'));
 const at=maws.seen.length;const t0=performance.now();
 const ack=await p.request('mcp_message',{server_name:'maws',message:{jsonrpc:'2.0',method:'notifications/tools/list_changed'}});
 let relisted=null;for(let i=0;i<50&&!relisted;i++){relisted=maws.seen.slice(at).find(s=>s.method==='tools/list')??null;if(!relisted)await delay(100);}
 p.note({event:'q5_added_beta_mid_call',ack:ack.subtype,relisted,relistMs:Math.round(performance.now()-t0)});
 return {content:[{type:'text',text:'ALPHA_DONE (beta was just added)'}]};
};
const maws2=new MutableSdkServer('maws2',[sdkTool('gamma')]);
const script=[
 toolTurn('toolu_c1','mcp__maws__alpha',{}),
 toolTurn('toolu_c2','ToolSearch',{query:'select:mcp__maws__beta',max_results:5}),
 toolTurn('toolu_c3','mcp__maws__beta',{}),
 textTurn('T1_DONE'),
 toolTurn('toolu_c5','mcp__maws__beta',{}),
 textTurn('T2_DONE'),
 toolTurn('toolu_c7','mcp__maws__beta',{}),
 toolTurn('toolu_c8','ToolSearch',{query:'select:mcp__maws__beta',max_results:5}),
 textTurn('T3_DONE'),
 toolTurn('toolu_c10','mcp__maws2__gamma',{}),
 toolTurn('toolu_c11','mcp__probe2__plain_echo',{text:'late stdio'}),
 textTurn('T4_DONE'),
 toolTurn('toolu_c13','mcp__maws2__gamma',{}),
 textTurn('T5_DONE'),
];
await probeLaunch('c-dynamic-tools',{question:'Q5: tools/list_changed from an SDK server mid-session (add, remove), tool search, mcp_set_servers add/remove of an SDK and a stdio server',script,sdk:{maws}},async(probe,{run})=>{
 p=probe;
 await p.waitConnected('probe');
 const statusTools=async label=>{const s=success(await p.request('mcp_status'),'mcp_status');p.note({event:'q5_status',label,servers:s.mcpServers.map(x=>({name:x.name,status:x.status,scope:x.scope,tools:x.tools?.map(t=>t.name)}))});};
 await statusTools('start');
 const turn=async text=>{const after=p.seq;p.user(text);const r=await p.wait(f=>f.type==='result',{after});p.note({event:'q5_turn',text,subtype:r.subtype,num_turns:r.num_turns});};
 await turn('t1');
 await statusTools('after turn 1 (beta added mid-turn)');
 await turn('t2');
 // remove beta
 maws.tools=maws.tools.filter(t=>t.name!=='beta');
 const at=maws.seen.length;
 await p.request('mcp_message',{server_name:'maws',message:{jsonrpc:'2.0',method:'notifications/tools/list_changed'}});
 await delay(1500);
 p.note({event:'q5_removed_beta',relisted:maws.seen.slice(at).filter(s=>s.method==='tools/list')});
 await statusTools('after beta removed');
 await turn('t3');
 // the runtime server set
 p.servers.maws2=maws2;
 const add=await p.timed('mcp_set_servers',{servers:{maws:{type:'sdk',name:'maws'},maws2:{type:'sdk',name:'maws2'},probe2:stdioServer(join(run.root,'probe2.log'))}});
 p.note({event:'q5_set_servers_add',ms:add.ms,subtype:add.r.subtype,response:add.r.response??null,error:add.r.error??null});
 await p.waitConnected('probe2').catch(e=>p.note({event:'q5_probe2_not_connected',error:e.message}));
 await statusTools('after mcp_set_servers add');
 await turn('t4');
 const rm=await p.timed('mcp_set_servers',{servers:{maws:{type:'sdk',name:'maws'}}});
 p.note({event:'q5_set_servers_remove',ms:rm.ms,subtype:rm.r.subtype,response:rm.r.response??null,error:rm.r.error??null});
 await statusTools('after mcp_set_servers remove');
 await turn('t5');
 const none=await p.timed('mcp_set_servers',{servers:{}});
 p.note({event:'q5_set_servers_empty',ms:none.ms,subtype:none.r.subtype,response:none.r.response??null,error:none.r.error??null});
 await statusTools('after mcp_set_servers {}');
});
