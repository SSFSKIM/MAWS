// A follow-up to the wire spike (2026-11-21; the Apps design's U13): does a stdio MCP server the engine starts see a
// variable MAWS sets in the engine's environment, and does `${VAR}` in a server's configured `env` expand from it?
// No model turn; the scripted API is started and never asked.   node e-env.mjs   -> fixtures/e-env.jsonl
import {probeLaunch,stdioServer,textTurn,serverLog} from './common.mjs';
import {join} from 'node:path';
let log2;
await probeLaunch('e-env',{question:'U13: the engine environment as a stdio MCP server sees it; ${VAR} expansion in a configured env',script:[textTurn('E_DONE')],vars:{MAWS_SESSION_TOKEN:'tok-PROBE-123'},
 extra:run=>{log2=join(run.root,'probe2.log');return {probe2:{...stdioServer(log2),env:{DOOR_FROM_CONFIG:'${MAWS_SESSION_TOKEN}'}}};}},async(p,{logFile})=>{
 await p.waitConnected('probe');await p.waitConnected('probe2');
 const env=f=>serverLog(f).filter(r=>r.event==='env').map(({at,...r})=>r);
 p.note({event:'u13_env',inherited:env(logFile),configured:env(log2)});
 console.log(JSON.stringify({inherited:env(logFile),configured:env(log2)},null,1));
});
