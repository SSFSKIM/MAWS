// The yes/no fields of two runs' iso and caps rows side by side, printing only those that differ (process ids are
// compared as a sharing pattern, not as numbers): node compare.mjs <run dir A> <run dir B>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const load = (d) => JSON.parse(readFileSync(join(d, 'results.json'), 'utf8')).filter((r) => /^(iso|caps)\./.test(r.row));
const flat = (o, p = '', out = {}) => { for (const [k, v] of Object.entries(o ?? {})) { if (/load1|Ms|ms$|quotaGB|windowBounds|firstFew|maxStartGB|requests|decoded|dropped|advancedS|^at$|frame$|metadataMs/.test(k)) continue; if (v && typeof v === 'object' && !Array.isArray(v)) flat(v, `${p}${k}.`, out); else out[p + k] = v; } return out; };
// process ids -> the pattern of which entries share a process
const pattern = (r) => { const pids = {}; const walk = (o, p) => { for (const [k, v] of Object.entries(o)) { if (/pid$|Pid$|^app|^host$|Process$/.test(k) && typeof v === 'number') pids[p + k] = v; else if (Array.isArray(v) && v.every((x) => typeof x === 'number')) v.forEach((x, i) => (pids[`${p}${k}[${i}]`] = x)); else if (v && typeof v === 'object') walk(v, `${p}${k}.`); } }; walk(r, ''); const ids = [...new Set(Object.values(pids))]; return Object.fromEntries(Object.entries(pids).map(([k, v]) => [k, `p${ids.indexOf(v)}`])); };
const [a, b] = process.argv.slice(2).map(load);
const byRow = (rows) => { const m = new Map(); for (const r of rows) m.set(m.has(r.row) ? `${r.row}#${r.host ?? 2}` : r.row, r); return m; };
const A = byRow(a), B = byRow(b);
let diffs = 0;
for (const [row, ra] of A) {
  const rb = B.get(row); if (!rb) { console.log(`${row}: only in A`); continue; }
  const fa = { ...flat(ra), ...pattern(ra) }, fb = { ...flat(rb), ...pattern(rb) };
  for (const k of new Set([...Object.keys(fa), ...Object.keys(fb)])) { if (/(^|\.)(pid|rph|hostPid|appA|appB|host|hosts|originApp|opaqueApp)/.test(k) && !k.startsWith('p')) continue; if (JSON.stringify(fa[k]) !== JSON.stringify(fb[k])) { diffs++; console.log(`${row} ${k}: ${JSON.stringify(fa[k])} | ${JSON.stringify(fb[k])}`); } }
}
console.log(`${diffs} differences over ${A.size} rows`);
