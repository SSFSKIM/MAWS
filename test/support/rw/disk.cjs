/* global module */
// The socket observer supplies only successful replies to the exact outgoing
// request. Capture its arm now: a late reply may never satisfy a later action.
const {readFileSync,appendFileSync} = module.require('node:fs');
const {join} = module.require('node:path');
const {hrtime} = module.require('node:process');
const {createHash} = module.require('node:crypto');
const now = () => Number(hrtime.bigint()/1000n);

function text(row) {
  if (row.kind==='user.message') return row.content;
  if (row.block?.type==='text' && !row.aborted) return row.block.text;
}

// Pages arrive newest first, rows oldest first. A split target must reach the
// first row here and continue at the last row on the exact preceding page.
function covers(arm,input,value,rows,prior,walk) {
  if (value.historyUnavailable || value.omitted || value.provisional) return false;
  const need=arm.expected.length-(prior?.size??0);
  const last=rows.findIndex(row=>text(row)===arm.expected[need-1].text);
  if (last<0 || (prior && last!==rows.length-1)) return false;
  if (input.seek && (arm.kind!=='search' || rows[last].messageUuid!==input.seek)) return false;
  const ids=new Set(prior);
  for (let i=last;i>=0 && ids.size<arm.expected.length;i--) {
    const expected=arm.expected[arm.expected.length-1-ids.size];
    const row=rows[i];
    if (row.kind!==expected.kind || row.sessionId!==arm.engine || row.agentId!==(arm.agent??null) ||
        row.seq!==null || !row.messageUuid || ids.has(row.messageUuid) || text(row)!==expected.text) return false;
    ids.add(row.messageUuid);
  }
  if (ids.size===arm.expected.length) return true;
  if (value.earlier && value.earlier!==input.before) walk.set(value.earlier,ids);
  return false;
}

module.exports = scratch => {
  let trace;
  let cursors;
  return ({name,input},onValue) => {
    let arm;
    try { arm=JSON.parse(readFileSync(join(scratch,'rw-disk-arm'),'utf8')); }
    catch (error) {
      if (error.code==='ENOENT') return;
      throw error;
    }
    if (input?.appSessionId!==arm.app || input.agentId!==arm.agent) return;
    // A parent lifecycle answer is not a child page; a newest window cannot
    // stand in for an older acquisition, even if it already contains the text.
    if (arm.agent ? name!=='fs.agentEvents' : name!=='session.events' || !input.before) return;
    if (trace!==arm.trace) { trace=arm.trace; cursors=new Map(); }
    const walk=cursors;
    const prior=walk.get(input.before);
    const receive=now();
    onValue(value=>{
      const snapshot=now();
      if (!Array.isArray(value?.events)) return;
      const rows=value.events.filter(e=>e.kind==='user.message' || e.kind==='assistant.block.complete');
      if (!rows.length) return;
      const ids=rows.map(row=>row.messageUuid);
      const range=createHash('sha256').update(JSON.stringify(ids)).digest('hex');
      const hit=new Set(ids).size===ids.length && covers(arm,input,value,rows,prior,walk);
      appendFileSync(join(scratch,arm.trace),JSON.stringify({receive,snapshot,range,hit})+'\n');
    });
  };
};
