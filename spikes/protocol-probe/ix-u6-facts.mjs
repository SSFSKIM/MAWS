// The transcript index's U-6 (docs/doperpowers/specs/2026-12-12-transcript-index-design.md; the probe
// scenarios/pass3/ix-u6-rewrite.mjs): its two questions answered from the record's observations, by what the emulated
// reader saw and by what the row-by-row comparison at each phase's end saw. The probe writes this answer into its record
// and ix-u6-rewrite.test.mjs derives it again from the observations, so the two cannot drift. Imports nothing that
// starts an engine, so its reader is tested on a scratch file (ix-u6-rewrite.test.mjs) before a paid run depends on it.
import {closeSync,existsSync,fstatSync,openSync,readFileSync,readSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex').slice(0,16);

// The bytes [0, length) of the file as one open handle sees them, with that handle's inode and size
function readPrefix(file,length){
 const fd=openSync(file,'r');
 try{const st=fstatSync(fd);const n=Math.min(length,st.size);const buf=Buffer.alloc(n);let got=0;while(got<n){const r=readSync(fd,buf,got,n-got,got);if(r===0)break;got+=r;}return {ino:st.ino,size:st.size,bytes:buf.subarray(0,got)};}
 finally{closeSync(fd);}
}

// The emulated reader: a cursor at the end of what it read, and the hash of the bytes below it, polled every `pollMs`
// (0: only when `poll` is called)
export function reader(file,pollMs){
 const state={file,ino:null,cursor:0,hash:sha(Buffer.alloc(0)),polls:0,phase:'start',events:[]};
 const event=(kind,extra)=>state.events.push({kind,phase:state.phase,at:Date.now(),...extra});
 const poll=()=>{
  if(!existsSync(file))return;
  let seen;try{seen=readPrefix(file,Number.MAX_SAFE_INTEGER);}catch{return;}
  state.polls++;
  if(state.ino===null){state.ino=seen.ino;}
  else if(seen.ino!==state.ino){event('replaced',{fromIno:state.ino,toIno:seen.ino,cursor:state.cursor,size:seen.size});state.ino=seen.ino;}
  else if(seen.size<state.cursor){event('shrunk',{cursor:state.cursor,size:seen.size});}
  else if(sha(seen.bytes.subarray(0,state.cursor))!==state.hash){event('rewritten-below-cursor',{cursor:state.cursor,size:seen.size,firstDifference:firstDifference(seen.bytes,state)});}
  state.cursor=seen.size;state.hash=sha(seen.bytes);state.last=seen.bytes;
 };
 const timer=pollMs>0?setInterval(poll,pollMs):null;
 return {state,poll,stop:()=>{if(timer!==null)clearInterval(timer);}};
}
// Where the bytes below the cursor first differ from the last ones read: an offset, no text
function firstDifference(bytes,state){const old=state.last??Buffer.alloc(0);const n=Math.min(old.length,bytes.length,state.cursor);for(let i=0;i<n;i++)if(old[i]!==bytes[i])return i;return n;}

// The file's rows by uuid, each as its line's hash; with its inode and size
export function snapshot(file){
 if(!existsSync(file))return {present:false};
 const bytes=readFileSync(file);const st=statSync(file);
 const rows=new Map();let lines=0,unparsed=0;
 for(const line of bytes.toString('utf8').split('\n')){if(line.length===0)continue;lines++;let row;try{row=JSON.parse(line.replace(/^\0+/,''));}catch{unparsed++;continue;}if(typeof row.uuid==='string'&&!rows.has(row.uuid))rows.set(row.uuid,{hash:sha(Buffer.from(line)),type:row.type});}
 return {present:true,ino:st.ino,size:st.size,lines,unparsed,rows};
}
export function compare(before,after){
 if(!after.present)return {present:false,ino:null,size:null,lines:0,unparsed:0,sameInode:null,sizeDelta:null,added:0,changed:[],removed:[]};
 if(!before.present)before={present:true,ino:null,size:0,rows:new Map()}; // the file's first phase: everything in it is added
 const changed=[],removed=[];
 for(const [uuid,row] of before.rows){const now=after.rows.get(uuid);if(now===undefined)removed.push({uuid,type:row.type});else if(now.hash!==row.hash)changed.push({uuid,type:row.type});}
 const added=[...after.rows.keys()].filter(uuid=>!before.rows.has(uuid)).length;
 return {present:true,ino:after.ino,size:after.size,lines:after.lines,unparsed:after.unparsed,sameInode:before.ino===null?null:after.ino===before.ino,sizeDelta:after.size-before.size,added,changed,removed};
}

/** Whether the engine rewrote below a reader's cursor under the same inode, and whether it wrote a row again under its uuid. */
export function answerOf(record){
 const events=record.phases.flatMap(p=>p.events);
 const phasesWith=kind=>[...new Set(events.filter(e=>e.kind===kind).map(e=>e.phase))];
 return {
  rewrittenBelowCursorSameInode:events.some(e=>e.kind==='rewritten-below-cursor'),
  phasesRewritingBelowCursor:phasesWith('rewritten-below-cursor'),
  phasesReplacing:phasesWith('replaced'),
  phasesShrinking:phasesWith('shrunk'),
  // a phase that ended with rows changed or gone while the inode stayed and the file did not get smaller
  phasesChangingRowsInPlace:record.phases.filter(p=>p.present&&p.sameInode===true&&p.sizeDelta>=0&&p.changed.length+p.removed.length>0).map(p=>p.label),
  rowRewrittenUnderItsUuid:record.phases.some(p=>p.changed.length>0),
 };
}
