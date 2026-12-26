import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
const [slot, slots] = process.argv.slice(2).map(Number);
mkdirSync('ci-results', { recursive: true });
const sh = (c, a) => spawnSync(c, a, { encoding: 'utf8', timeout: 900_000, maxBuffer: 1 << 28, env: { ...process.env, CI: '1' } });
const run = (config, projects, files) => {
  rmSync('/tmp/o.json', { force: true });
  const r = sh('pnpm', ['exec', 'vitest', 'related', ...files, '--run', '--config', config, ...projects.flatMap((p) => ['--project', p]), '--fsModuleCache', '--passWithNoTests', '--maxWorkers=4', '--reporter=json', '--outputFile=/tmp/o.json']);
  if (!existsSync('/tmp/o.json')) return { error: (r.stdout + r.stderr).slice(-600) };
  const j = JSON.parse(readFileSync('/tmp/o.json', 'utf8')); const cwd = process.cwd().length + 1;
  return { tests: j.numTotalTests, failed: j.testResults.flatMap((f) => { const c = f.assertionResults.filter((a) => a.status === 'failed').map((a) => `${f.name.slice(cwd)} :: ${a.fullName}`); return c.length || f.status !== 'failed' ? c : [`${f.name.slice(cwd)} :: (file)`]; }) };
};
const all = readdirSync('.mutants').filter((f) => f.endsWith('.patch')).sort().filter((_, i) => i % slots === slot);
for (const name of all) {
  const files = [...readFileSync(`.mutants/${name}`, 'utf8').matchAll(/^\+\+\+ b\/(.+?)\s*$/gm)].map((m) => m[1]);
  if (sh('git', ['apply', `.mutants/${name}`]).status !== 0) { console.log(name, 'does not apply'); continue; }
  const t = Date.now();
  const rec = { name, files,
    plain: run('vitest.old.config.ts', ['renderer', 'artifacts-dom'], files),
    compiled: run('vitest.old.config.ts', ['renderer-compiled', 'artifacts-dom-compiled'], files),
    now: run('vitest.config.ts', ['renderer', 'renderer-compiled', 'artifacts-dom', 'artifacts-dom-compiled'], files) };
  sh('git', ['apply', '-R', `.mutants/${name}`]);
  writeFileSync(`ci-results/${name}.json`, JSON.stringify(rec, null, 1));
  console.log(name, ['plain', 'compiled', 'now'].map((k) => `${k} ${rec[k].error ? 'ERR' : rec[k].failed.length}/${rec[k].tests}`).join('  '), Math.round((Date.now() - t) / 1000) + 's');
}
