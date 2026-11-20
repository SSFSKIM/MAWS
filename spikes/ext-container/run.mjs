// Runs each suite in its own Electron launch and writes runs/<stamp>/results.json from their RESULT lines.
//   node run.mjs [--only=iso,caps] [--electron=44|45] [--shape=iframe|wcv] [--features=<enable-features>]
// Electron 44 is the repository's (the main checkout's node_modules, since a worktree has none); 45 is the one
// `npm install electron@45` put under scratch/deps (see findings.md, "Running"). Media: scratch/media/big.mp4 (a 3 GB
// H.264 file made locally with ffmpeg) must exist for the video rows.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { loadavg } from 'node:os';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const argv = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, ...v] = a.replace(/^--/, '').split('='); return [k, v.join('=') || true]; }));
const common = dirname(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: here, encoding: 'utf8' }).trim());
const electron = argv.electron === '45' ? createRequire(join(here, 'scratch/deps/package.json'))('electron') : createRequire(join(common, 'package.json'))('electron');
const plan = [['iso'], ['caps', 'iframe'], ['caps', 'wcv'], ['blast', 'iframe'], ['blast', 'wcv'], ['cost', 'iframe'], ['cost', 'wcv'], ['bridge'], ['overlay'], ['keys'], ['gpu', 'iframe'], ['gpu', 'wcv'], ['sameproc']];
const only = argv.only ? String(argv.only).split(',') : null;
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const out = join(here, 'runs', `${stamp}-e${argv.electron || '44'}${argv.tag ? '-' + argv.tag : ''}`);
mkdirSync(out, { recursive: true });
const rows = [];
for (const [suite, shape] of plan) {
  if (only && !only.includes(suite) && !only.includes(`${suite}:${shape}`)) continue;
  if (argv.shape && shape && argv.shape !== shape) continue;
  const args = [here, `--suite=${suite}`, `--out=${out}`, ...(shape ? [`--shape=${shape}`] : []), ...(argv.features ? [`--features=${argv.features}`] : []), ...(argv.switches ? [`--switches=${argv.switches}`] : [])];
  console.error(`== ${suite}${shape ? ':' + shape : ''} (load ${loadavg()[0].toFixed(1)})`);
  await new Promise((resolve) => {
    const child = spawn(electron, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const kill = setTimeout(() => { console.error('   timeout, killing'); child.kill('SIGKILL'); }, 15 * 60 * 1000);
    let buf = '';
    child.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.startsWith('RESULT ')) { const r = JSON.parse(line.slice(7)); rows.push({ suite, shape, ...r }); console.error(`   ${r.row}`); } } });
    child.stderr.on('data', (d) => { if (argv.verbose) process.stderr.write(d); });
    child.on('exit', () => { clearTimeout(kill); resolve(); });
  });
  writeFileSync(join(out, 'results.json'), JSON.stringify(rows, null, 1));
}
console.error(`wrote ${join(out, 'results.json')}`);
