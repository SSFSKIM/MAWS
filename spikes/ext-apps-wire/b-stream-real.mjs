// Question 4 (spikes/ext-apps-wire/findings.md): what partial tool input the host sees while the model writes a long
// argument to the UI tool. One real turn through the owner's relay (haiku, --max-budget-usd 0.30), MAWS's launch with
// CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING=1 and --include-partial-messages.  -> fixtures/b-stream-real.jsonl
import {probeLaunch,MutableSdkServer,sdkTool} from './common.mjs';

const maws=new MutableSdkServer('maws',[sdkTool('ask')]);
const PROMPT='Call the tool mcp__probe__show_view exactly once, with title "sea" and content set to a numbered list of 40 lines, each line a different short sentence of about ten words about the sea. Call no other tool. After its result, reply with the single word done.';
await probeLaunch('b-stream-real',{question:'Q4: partial tool input on the wire while the model writes a long show_view argument (real model)',sdk:{maws},spendCap:'0.30'},async(p)=>{
 await p.waitConnected('probe');
 const after=p.seq;
 p.user(PROMPT);
 const r=await p.wait(f=>f.type==='result',{after,timeout:300000});
 p.note({event:'q4_turn',subtype:r.subtype,num_turns:r.num_turns,cost:r.total_cost_usd,loadavg:p.loadNow()});
 // the tool_use block's deltas as the host received them
 const rows=p.frames.filter(x=>x.seq>after&&x.frame.type==='stream_event');
 const starts=rows.filter(x=>x.frame.event?.type==='content_block_start'&&x.frame.event.content_block?.type==='tool_use');
 for(const s of starts){
  const idx=s.frame.event.index;const msg=s.frame.event;
  const deltas=rows.filter(x=>x.seq>s.seq&&x.frame.event?.type==='content_block_delta'&&x.frame.event.index===idx&&x.frame.event.delta?.type==='input_json_delta');
  const stop=rows.find(x=>x.seq>s.seq&&x.frame.event?.type==='content_block_stop'&&x.frame.event.index===idx);
  const t=x=>Date.parse(x.at);
  p.note({event:'q4_tool_input_stream',tool:msg.content_block.name,startSeq:s.seq,stopSeq:stop?.seq??null,deltaCount:deltas.length,totalChars:deltas.reduce((a,d)=>a+d.frame.event.delta.partial_json.length,0),firstDeltaMsAfterStart:deltas.length?t(deltas[0])-t(s):null,spanMs:deltas.length?t(deltas.at(-1))-t(deltas[0]):null,stopMsAfterLast:stop&&deltas.length?t(stop)-t(deltas.at(-1)):null,sizes:deltas.map(d=>d.frame.event.delta.partial_json.length),gapsMs:deltas.slice(1).map((d,i)=>t(d)-t(deltas[i])),firstFive:deltas.slice(0,5).map(d=>d.frame.event.delta.partial_json)});
 }
 const assistants=p.frames.filter(x=>x.seq>after&&x.frame.type==='assistant').map(x=>({seq:x.seq,blocks:(x.frame.message?.content??[]).map(b=>b.type)}));
 p.note({event:'q4_assistant_frames',assistants,frameTypes:[...new Set(p.frames.filter(x=>x.seq>after).map(x=>x.frame.type+(x.frame.subtype?'/'+x.frame.subtype:'')))]});
});
