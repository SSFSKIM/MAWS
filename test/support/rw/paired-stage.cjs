/* global module */
// Bundles the two-Mac check's host half with its own source-relative paths: paired-stage.cjs two-macs-host.ts <outfile>
const { build } = module.require('esbuild');
const { readFileSync } = module.require('node:fs');
const { dirname, join, resolve } = module.require('node:path');
const process = module.require('node:process');
const { createRequire } = module.require('node:module');
const here = dirname(module.filename);
const root = resolve(here,'../../..');
const [entry,outfile] = process.argv.slice(2);
build({
  entryPoints:[join(here,entry)], platform:'node', bundle:true, format:'cjs',
  outfile, tsconfig:join(root,'tsconfig.base.json'),
  footer:{js:'module.exports.serve().catch(() => { process.exitCode = 1; });'},
  plugins:[{name:'fixture-paths',setup(api) {
    api.onResolve({filter:/^esbuild$/},()=>({path:createRequire(module.filename).resolve('esbuild'),external:true}));
    api.onLoad({filter:/\/test\/support\/.*\.ts$/},({path})=>({
      loader:'ts',contents:'const __dirname = '+JSON.stringify(dirname(path))+';\n'+readFileSync(path,'utf8'),
    }));
  }}],
}).catch(()=>{process.exitCode=1;});
