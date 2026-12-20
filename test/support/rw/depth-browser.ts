import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OWN_ENTRYPOINT } from '../../../src/shared/engine/entrypoint';
import { CUA_ENGINE_STUB } from '../cua-engine';
import { FIXTURE_ENGINE_VERSION } from '../engine-pin';

// Keep the connector a descendant of the actual engine PID. Advertise its
// session to the isolated observer until that same replay leaves.
export function browserReplay(scratch:string) {
  const preload = join(scratch,'depth-presence.cjs');
  writeFileSync(preload,`const fs = require('node:fs');
const {join} = require('node:path');
Object.assign(process.env, {
  MAWS_CUA_STUB_VERSION:${JSON.stringify(FIXTURE_ENGINE_VERSION)},
  MAWS_CUA_STUB_READY:'1', MAWS_CUA_CONNECTOR_RETRY:'1',
  MAWS_CUA_CONNECTOR_CONTROL:'1', MAWS_CUA_CONNECTOR_LIFE_MS:'600000',
});
if (!process.argv.includes('--version')) {
  const {config,id} = JSON.parse(fs.readFileSync(join(__dirname,'depth-session'),'utf8'));
  const index = process.argv.findIndex(a=>a==='--session-id' || a==='--resume');
  const sessionId = process.argv[index+1];
  if (index<0 || !sessionId || !id || !config || config !== process.env.CLAUDE_CONFIG_DIR)
    throw new Error('browser requires isolated replay');
  const file = join(config,'sessions',process.pid+'.json');
  fs.mkdirSync(join(config,'sessions'),{recursive:true});
  fs.writeFileSync(file+'.tmp',JSON.stringify({
    pid:process.pid,sessionId,cwd:process.cwd(),kind:'interactive',status:'idle',
    name:id,nameSource:'user',entrypoint:${JSON.stringify(OWN_ENTRYPOINT)},
  }));
  fs.renameSync(file+'.tmp',file);
  process.once('exit',()=>fs.rmSync(file,{force:true}));
}
`, {flag:'wx'});
  const quote = (s:string) => "'"+s.replaceAll("'","'\\''")+"'";
  const bin = join(scratch,'depth-engine');
  writeFileSync(bin, `#!/bin/sh
exec ${quote(process.execPath)} --require ${quote(preload)} ${quote(CUA_ENGINE_STUB)} "$@"
`,{flag:'wx', mode:0o700});
  return bin;
}
