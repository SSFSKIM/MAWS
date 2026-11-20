// Question 6 (spikes/ext-apps-wire/findings.md): routes that put a view's state in front of the model without the user
// writing a message, against the scripted API (nothing spent; each request records what the model receives).
//   -> fixtures/d-context-routes.jsonl
// Idle: a non-querying `user` frame as MAWS's bash echo writes it (shouldQuery:false, origin human), then one marked
// isSynthetic:true. Turn 1 ("What is selected?"): a UserPromptSubmit hook callback answers additionalContext; the
// scripted model calls slow_tool twice (during the first the host writes a third non-querying frame, during the second a fourth marked isSynthetic) and then plain_echo, whose
// PostToolUse hook callback answers additionalContext. Turn 2: what of all that is still in the conversation.
import {probeLaunch,toolTurn,textTurn,delay,MutableSdkServer,sdkTool} from './common.mjs';
import {randomUUID} from 'node:crypto';

const maws=new MutableSdkServer('maws',[sdkTool('ask')]);
const script=[
 toolTurn('toolu_d1','mcp__probe__slow_tool',{ms:4000}),
 toolTurn('toolu_d1b','mcp__probe__slow_tool',{ms:3000}),
 toolTurn('toolu_d2','mcp__probe__plain_echo',{text:'x'}),
 textTurn('D_T1_DONE'),
 textTurn('D_T2_DONE'),
];
let n=0;
const hooks={UserPromptSubmit:[{hookCallbackIds:['ups-1']}],PostToolUse:[{matcher:'mcp__probe__plain_echo',hookCallbackIds:['ptu-1']}]};
await probeLaunch('d-context-routes',{question:'Q6: UserPromptSubmit/PostToolUse hook additionalContext, non-querying user frames (plain, isSynthetic, mid-turn): what reaches the model',script,sdk:{maws},hooks},async(p)=>{
 p.hookCalls=[];
 p.on('hook_callback',r=>{
  n+=1;p.hookCalls.push({callback_id:r.callback_id,event:r.input?.hook_event_name,tool:r.input?.tool_name??null,prompt:r.input?.prompt??null});
  if(r.callback_id==='ups-1')return {hookSpecificOutput:{hookEventName:'UserPromptSubmit',additionalContext:`VIEW_STATE_UPS_${n} selected=row-7`}};
  if(r.callback_id==='ptu-1')return {hookSpecificOutput:{hookEventName:'PostToolUse',additionalContext:`VIEW_STATE_PTU_${n} selected=row-8`}};
  return {};
 });
 await p.waitConnected('probe');
 const echo=async(content,extra={})=>{const after=p.seq;p.send({type:'user',uuid:randomUUID(),shouldQuery:false,parent_tool_use_id:null,origin:{kind:'human'},message:{role:'user',content},...extra});const r=await p.wait(f=>f.type==='result',{after,timeout:15000}).catch(e=>({timeout:e.message}));p.note({event:'q6_echo_receipt',content,extra,receipt:r.timeout?r:{subtype:r.subtype,num_turns:r.num_turns,terminal_reason:r.terminal_reason??null}});};
 await echo('VIEW_STATE_ECHO_PLAIN selected=row-1');
 await echo('VIEW_STATE_ECHO_SYNTH selected=row-2',{isSynthetic:true});
 const after=p.seq;
 p.user('What is selected?');
 await p.wait(f=>f.type==='assistant'&&f.message?.content?.some(b=>b.type==='tool_use'&&b.name==='mcp__probe__slow_tool'),{after});
 await delay(800);
 p.send({type:'user',uuid:randomUUID(),shouldQuery:false,parent_tool_use_id:null,origin:{kind:'human'},message:{role:'user',content:'VIEW_STATE_ECHO_MIDTURN selected=row-3'}});
 p.note({event:'q6_midturn_echo_sent'});
 await p.wait(f=>f.type==='assistant'&&f.message?.content?.some(b=>b.type==='tool_use'&&b.id==='toolu_d1b'),{after});
 await delay(800);
 p.send({type:'user',uuid:randomUUID(),shouldQuery:false,isSynthetic:true,parent_tool_use_id:null,origin:{kind:'human'},message:{role:'user',content:'VIEW_STATE_ECHO_MIDTURN_SYNTH selected=row-4'}});
 p.note({event:'q6_midturn_synthetic_echo_sent'});
 const r1=await p.wait(f=>f.type==='result',{after});
 p.note({event:'q6_turn',turn:1,subtype:r1.subtype,num_turns:r1.num_turns});
 await delay(1000);
 const after2=p.seq;
 p.user('And now?');
 const r2=await p.wait(f=>f.type==='result'&&f.num_turns>0,{after:after2});
 p.note({event:'q6_turn',turn:2,subtype:r2.subtype,num_turns:r2.num_turns});
 p.note({event:'q6_hook_calls',calls:p.hookCalls});
});
