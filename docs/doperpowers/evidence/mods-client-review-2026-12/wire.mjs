// Drives the engine itself over stream-json as a desktop surface, to see what it sends whatever the client.
import { spawn } from 'node:child_process'; import { writeFileSync } from 'node:fs';
const D = process.env.HOME + '/.local/share/maws-mods-review'; const [,, name, mods, attachJson, ...cmds] = process.argv;
const cwd = D + '/ws'; const home = D + '/home';
writeFileSync(home + '/.claude.json', JSON.stringify({ hasCompletedOnboarding: true, projects: { [cwd]: { hasTrustDialogAccepted: true } } }));
const env = { PATH: process.env.PATH, HOME: process.env.HOME, USER: process.env.USER, TMPDIR: process.env.TMPDIR, CLAUDE_CONFIG_DIR: home, ANTHROPIC_BASE_URL: 'http://127.0.0.1:48911', ANTHROPIC_API_KEY: 'sk-test', CLAUDE_CODE_ENABLE_FUNCTION_HOOKS: '1', CLAUDE_CODE_ENTRYPOINT: process.env.EP ?? 'sdk-ts', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'bypassPermissions', '--debug-file', `${D}/${name}.debug.txt`, ...mods.split(',').flatMap((m) => ['--plugin-dir', `${D}/mods/${m}`])];
const p = spawn(process.env.HOME + '/.local/bin/claude', args, { cwd, env }); const log = []; let n = 0; const waits = new Map();
let buf = ''; p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let f; try { f = JSON.parse(l); } catch { continue; } log.push({ in: f }); if (f.type === 'control_response') waits.get(f.response.request_id)?.(f.response); if (f.type === 'control_request') { const s = f.request.subtype; const a = { ui_copy: { copied: true }, ui_prompt_read: { text: 'draft', cursor: 5 }, ui_prompt_fill: { filled: true }, ui_prompt_suggest: { shown: true }, ui_prompt_paint: { painted: true }, ui_read_selection: { text: 'picked' }, ui_view: { shown: true } }[s]; if (a) send({ type: 'control_response', response: { subtype: 'success', request_id: f.request_id, response: a } }); } if (f.type === 'result') waits.get('result')?.(f); } });
p.stderr.on('data', (d) => log.push({ err: String(d) }));
const send = (o) => { log.push({ out: o }); p.stdin.write(JSON.stringify(o) + '\n'); };
const ctl = (request, ms = 25000) => new Promise((f) => { const id = 'r' + ++n; const t = setTimeout(() => f({ timeout: true }), ms); waits.set(id, (x) => { clearTimeout(t); f(x); }); send({ type: 'control_request', request_id: id, request }); });
const say = (text) => new Promise((f) => { const t = setTimeout(() => f(null), 30000); waits.set('result', (x) => { clearTimeout(t); f(x); }); send({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null, session_id: '' }); });
const cl = { surface: 'desktop', client_id: 'probe' }; const vp = { columns: 100, rows: 30, isFullscreen: true };
await ctl({ subtype: 'initialize' }); console.log('attach', JSON.stringify(await ctl({ subtype: 'ui_attach', ...cl, viewport: vp, ...JSON.parse(attachJson) })).slice(0, 600));
for (const c of cmds) {
  if (c.startsWith('{')) { const r = await ctl({ ...cl, ...JSON.parse(c) }); console.log('CTL', c.slice(0, 110), '\n   =>', JSON.stringify(r.response ?? r).slice(0, 1500)); }
  else { const r = await say(c); console.log('SAY', c, '=>', JSON.stringify(r?.result ?? r)?.slice(0, 300)); }
}
await new Promise((f) => setTimeout(f, 800)); p.stdin.end(); setTimeout(() => p.kill(), 3000).unref();
writeFileSync(`${D}/${name}.wire.jsonl`, log.map((x) => JSON.stringify(x)).join('\n'));
const kinds = {}; for (const x of log) if (x.in) { const k = [x.in.type, x.in.subtype ?? x.in.request?.subtype].filter(Boolean).join('/'); kinds[k] = (kinds[k] ?? 0) + 1; } console.log(kinds); process.exit(0);
