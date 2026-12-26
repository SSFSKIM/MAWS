// THROWAWAY (rw5-open-probe, never landed). The probe's tables from its results:
//   node e2e/support/open-probe/report.mjs <file with OPENPROBE lines, or .jsonl>…   (the rows of every file together)
import { readFileSync } from 'node:fs';
import process from 'node:process';

const rows = process.argv.slice(2).flatMap((path) => readFileSync(path, 'utf8').split('\n').flatMap((line) => {
  const at = line.indexOf('OPENPROBE {');
  const json = at >= 0 ? line.slice(at + 10) : line.startsWith('{') ? line : null;
  try { return json ? [JSON.parse(json)] : []; } catch { return []; }
}));
const q = (list, p) => { const s = list.filter((v) => typeof v === 'number').sort((a, b) => a - b); return s.length === 0 ? null : s[Math.max(0, Math.ceil(s.length * p) - 1)]; };
const f = (v, d = 0) => (v === null || v === undefined ? '-' : v.toFixed(d));
const table = (head, body) => { console.log(`| ${head.join(' | ')} |\n|${head.map(() => ' --- ').join('|')}|`); for (const row of body) console.log(`| ${row.join(' | ')} |`); console.log(''); };
const groups = (list, key) => { const m = new Map(); for (const row of list) { const k = key(row); if (!m.has(k)) m.set(k, []); m.get(k).push(row); } return m; };
const kept = (list) => list.filter((r) => (r.drops ?? []).length === 0);
const pair = (list, name) => `${f(q(list.map((r) => r[name]), 0.5))} / ${f(q(list.map((r) => r[name]), 0.9))}`;

for (const r of rows.filter((r) => r.row === 'shape')) console.log(`shape ${r.shape}: echo ${r.echoMs.join(', ')} ms; ${r.transferBytes} bytes in ${r.transferMs} ms = ${r.mbit} Mbit/s`);
for (const [k, list] of groups(rows.filter((r) => r.row === 'launch' && r.rtt.length), (r) => `${r.path} ${r.shape}`)) console.log(`link ping ${k}: p50 ${f(q(list.flatMap((r) => r.rtt), 0.5), 1)} ms, p90 ${f(q(list.flatMap((r) => r.rtt), 0.9), 1)}`);
for (const [k, list] of groups(rows.filter((r) => r.row === 'seeded'), (r) => r.kind)) console.log(`journal ${k}: ${f(q(list.map((r) => r.journalBytes), 0.5) / 1e6, 2)} MB, ${f(q(list.map((r) => r.rows), 0.5))} rows`);
console.log('');

const open = rows.filter((r) => r.row === 'open');
if (open.length) {
  const order = ['0.3MB', '3MB', '30MB', '3MB+2MB-result', '3MB+20k-asks'];
  const cells = [...groups(open, (r) => `${r.path}|${r.shape}|${r.kind}`)].sort(([a], [b]) => { const [p, s, k] = a.split('|'); const [p2, s2, k2] = b.split('|'); return p.localeCompare(p2) || s2.localeCompare(s) || order.indexOf(k) - order.indexOf(k2); });
  table(['path', 'profile', 'launch', 'n', 'dropped', 'marker frame p50 / p90 ms', 'controls p50 / p90 ms', 'KB to the app p50', 'messages up / down p50', 'turns p50', 'long tasks ms p50'], cells.map(([key, list]) => {
    const ok = kept(list);
    const [p, s, k] = key.split('|');
    return [p, s, k, ok.length, list.length - ok.length, pair(ok, 'frame'), pair(ok, 'controls'), f(q(ok.map((r) => r.downBytes && r.downBytes / 1000), 0.5)), `${f(q(ok.map((r) => r.messages?.up), 0.5))} / ${f(q(ok.map((r) => r.messages?.down), 0.5))}`, f(q(ok.map((r) => r.messages?.turns), 0.5)), f(q(ok.map((r) => r.longTaskMs), 0.5))];
  }));
}
const act = (row, names) => { for (const name of names) { const cells = groups(rows.filter((r) => r.row === row), (r) => `${r.path}|${r.shape}`); for (const [key, list] of cells) { const ok = kept(list); acts.push([row, name, ...key.split('|'), ok.length, list.length - ok.length, f(q(ok.map((r) => r[name]), 0.5)), f(q(ok.map((r) => r[name]), 0.9))]); } } };
const acts = [];
act('switch', ['frame', 'controls']); act('send', ['message', 'reply']); act('stop', ['notStop', 'controls']); act('drop', ['frame', 'controls', 'current']);
if (acts.length) table(['act', 'mark', 'path', 'profile', 'n', 'dropped', 'p50 ms', 'p90 ms'], acts);
const frames = groups(rows.filter((r) => r.row === 'frames'), (r) => `${r.path}|${r.shape}|${r.what}`);
if (frames.size) table(['path', 'profile', 'what', 'n', 'window ms', 'frames p50', 'over 25 ms p50 / p90', 'over 50 ms p50 / p90', 'longest p50 / p90 ms', 'long tasks p50 / p90', 'long task ms p50 / p90', 'scrolled p50 px', 'at the top at the end'], [...frames].map(([key, list]) => { const ok = kept(list); return [...key.split('|'), ok.length, f(q(ok.map((r) => r.ms), 0.5)), f(q(ok.map((r) => r.frames), 0.5)), pair(ok, 'over25'), pair(ok, 'over50'), pair(ok, 'longest'), pair(ok, 'longTasks'), pair(ok, 'longTaskMs'), f(q(ok.map((r) => r.scrollFrom - r.scrollTo), 0.5)), `${ok.filter((r) => r.scrollTo < 5).length}/${ok.length}`]; }));
const memory = groups(rows.filter((r) => r.row === 'memory'), (r) => `${r.path}|${r.shape}|${r.what}`);
if (memory.size) table(['path', 'profile', 'what', 'n', 'window private MB', 'window heap MB', 'main private MB', 'main heap MB', 'main external MB'], [...memory].map(([key, list]) => { const ok = kept(list); return [...key.split('|'), ok.length, ...['windowPrivateMb', 'windowHeapMb', 'mainPrivateMb', 'mainHeapMb', 'mainExternalMb'].map((n) => f(q(ok.map((r) => r[n]), 0.5), 1))]; }));
const dropped = rows.filter((r) => (r.drops ?? []).length > 0);
if (dropped.length) { console.log('dropped:'); for (const r of dropped) console.log(`- ${r.row} ${r.path ?? ''} ${r.shape ?? ''} ${r.kind ?? ''}: ${r.drops.join('; ')}`); }
