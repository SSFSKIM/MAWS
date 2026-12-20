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

module.exports = scratch => ({name,input},onValue) => {
  let arm;
  try { arm=JSON.parse(readFileSync(join(scratch,'rw-disk-arm'),'utf8')); }
  catch (error) {
    if (error.code==='ENOENT') return;
    throw error;
  }
  if (input?.appSessionId!==arm.app || input.agentId!==arm.agent) return;
  // A child lifecycle read on its parent is not the child's own transcript.
  if (arm.agent ? name!=='fs.agentEvents' : name!=='session.events' || !input.before) return;
  const receive=now();
  onValue(value=>{
    const snapshot=now();
    if (!Array.isArray(value?.events)) return;
    const rows=value.events.filter(e=>e.kind==='user.message' || e.kind==='assistant.block.complete');
    if (!rows.length) return;
    const ids=rows.map(row=>row.messageUuid);
    const range=createHash('sha256').update(JSON.stringify(ids)).digest('hex');
    const first=rows.findIndex(row=>text(row)===arm.expected[0].text);
    const hit=first>=0 && !value.historyUnavailable && !value.omitted && !value.provisional &&
      (!input.seek || (arm.kind==='search' && ids[first]===input.seek)) &&
      new Set(ids).size===rows.length && arm.expected.every(({kind,text:expected},i)=>{
        const row=rows[first+i];
        return row?.kind===kind && row.sessionId===arm.engine && row.agentId===(arm.agent??null) &&
          row.seq===null && !!row.messageUuid && text(row)===expected;
      });
    appendFileSync(join(scratch,arm.trace),JSON.stringify({receive,snapshot,range,hit})+'\n');
  });
};
