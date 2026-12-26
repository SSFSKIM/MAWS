// The models the engine lists for a profile that has said nothing of its own: MAWS's built-in list (`BUILTIN_MODELS`,
// src/shared/sessions/models.ts) stands in until a launch lists them, and its test reads this recording. An initialize
// and an end, no turn: a scratch home, no settings read, no model named by the environment, and an address that answers
// nothing, so no request is made. PROBE_BIN names the engine; run it again on a release that names a new model.
import {mkdtempSync,mkdirSync} from 'node:fs';
import {run,root} from '../../harness.mjs';
import {execFileSync} from 'node:child_process';

export default async()=>{
 const home=mkdtempSync('/tmp/maws-probe-models-');mkdirSync(home+'/.claude');
 const env={HOME:home,CLAUDE_CONFIG_DIR:home+'/.claude',ANTHROPIC_BASE_URL:'http://127.0.0.1:9',ANTHROPIC_AUTH_TOKEN:'none',DISABLE_AUTOUPDATER:'1',CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1'};
 for(const name of Object.keys(process.env))if(/^ANTHROPIC_(MODEL|DEFAULT_|CUSTOM_MODEL|SMALL_FAST)/.test(name))delete process.env[name];
 await run('uxwave-builtin-models',async p=>{
  p.note({event:'provenance',charter:'docs/charter.md',child:'UX wave',pin:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),spike:'the models a fresh profile lists'});
  const {response}=await p.init();
  p.note({event:'models',engineVersion:response.claude_code_version,listed:response.models.map(m=>[m.value,m.resolvedModel])});
 },{dir:'fixtures/uxwave/',bin:process.env.PROBE_BIN||'claude',noModel:true,dropInheritedClaude:true,env});
};
