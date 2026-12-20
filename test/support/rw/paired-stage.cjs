// Operator step, from a pinned harness checkout at ~/.rw-paired/maws.
// Compile the one stdio fixture with its own source-relative paths, never
// a script supplied by the client. No service or fixture starts here.
const { build } = require('esbuild');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { dirname, join, resolve } = require('node:path');
const root = resolve(__dirname,'../../..');
const pin = execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
build({
  entryPoints:[join(__dirname,'paired-target.ts')], platform:'node', bundle:true, format:'cjs',
  outfile:resolve(root,'../paired-target.cjs'), tsconfig:join(root,'tsconfig.base.json'),
  define:{__PAIRED_PIN__:JSON.stringify(pin)},footer:{js:'module.exports.serve().catch(() => { process.exitCode = 1; });'},
  plugins:[{name:'fixture-paths',setup(api) {
    api.onResolve({filter:/^esbuild$/},()=>({path:require.resolve('esbuild'),external:true}));
    api.onLoad({filter:/\/test\/support\/.*\.ts$/},({path})=>({
      loader:'ts',contents:'const __dirname = '+JSON.stringify(dirname(path))+';\n'+readFileSync(path,'utf8'),
    }));
  }}],
}).catch(()=>{process.exitCode=1;});
