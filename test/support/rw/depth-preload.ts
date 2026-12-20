// Used only by the isolated Node daemon's --require. Observe the built services.js
// entry's injected bus, not the sender's replies. Keep target selectors in scratch.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildSync } from 'esbuild';
import type { Arm, Evidence } from './depth';

export function writeDepthPreload(scratch: string, kind:string, barrier:string) {
  const outfile = join(scratch, 'depth.cjs');
  buildSync({
    entryPoints: [join(__dirname,'depth-service.ts')], bundle:true, platform:'node', format:'cjs', outfile,
    footer:{js:`module.exports.install(...${JSON.stringify([scratch,kind,barrier])});`},
  });
  return outfile;
}

export function armDepth(scratch:string, arm:Arm) {
  writeFileSync(join(scratch,'depth-arm'),JSON.stringify(arm),{flag:'wx', mode:0o600});
}

export function readDepth(scratch:string, barrier:string) {
  const w = JSON.parse(readFileSync(join(scratch,'depth-result'),'utf8')) as Evidence & {barrier:string; workspace:boolean};
  if (w.barrier !== barrier) throw new Error('incorrect depth barrier');
  return w;
}
