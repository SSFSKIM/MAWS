// The ext-apps wire spike's stdio MCP server (spikes/ext-apps-wire/findings.md): an MCP Apps-shaped server with no
// dependencies, newline-delimited JSON-RPC on stdin/stdout. Every message it receives is appended to the log file named
// by argv[2] (one JSON row each), so a scenario can read what the engine declared at initialize and what it called.
//   show_view   model- and app-visible, `_meta.ui.resourceUri` ui://probe/view.html; result carries structuredContent and _meta
//   app_refresh app-only (`_meta.ui.visibility: ["app"]`)
//   plain_echo  no _meta at all
//   slow_tool   sleeps `ms` (default 6000) before answering, so a turn stays running
// Resources: ui://probe/view.html (text/html;profile=mcp-app, _meta.ui.csp), ui://probe/big-1m.html, ui://probe/big-6m.html,
// ui://probe/big-11m.html (text, about 1, 6 and 11 MB), ui://probe/blob.bin (a base64 blob), file:///probe/plain.txt.
import { appendFileSync } from 'node:fs';

const log = process.argv[2];
const note = (row) => { if (log) appendFileSync(log, JSON.stringify({ at: Date.now(), ...row }) + '\n'); };
// e-env.mjs: what of the engine's environment a stdio server is started with (names only, and the two probe values)
note({ event: 'env', MAWS_SESSION_TOKEN: process.env.MAWS_SESSION_TOKEN ?? null, DOOR_FROM_CONFIG: process.env.DOOR_FROM_CONFIG ?? null, names: Object.keys(process.env).filter((k) => /^(MAWS|CLAUDE|ANTHROPIC|ENABLE_)/.test(k)).sort(), count: Object.keys(process.env).length });
const VIEW = '<!doctype html><html><body><div id="probe-view">PROBE_VIEW_HTML</div><script>/* bridge would go here */</script></body></html>';
// short runs of word characters: the probe harness's redaction regex is quadratic on one long run
const big = (n) => `<!doctype html><html><body>${'<i>0123456789</i>\n'.repeat(Math.ceil(n / 18))}</body></html>`;
const CSP = { connectDomains: ['https://api.example.com'], resourceDomains: ['https://cdn.example.com'] };
const RESOURCES = {
  'ui://probe/view.html': () => ({ uri: 'ui://probe/view.html', mimeType: 'text/html;profile=mcp-app', text: VIEW, _meta: { ui: { csp: CSP, prefersBorder: true, domain: 'probe.example.com' } } }),
  'ui://probe/big-1m.html': () => ({ uri: 'ui://probe/big-1m.html', mimeType: 'text/html;profile=mcp-app', text: big(1_000_000) }),
  'ui://probe/big-6m.html': () => ({ uri: 'ui://probe/big-6m.html', mimeType: 'text/html;profile=mcp-app', text: big(6_000_000) }),
  'ui://probe/big-11m.html': () => ({ uri: 'ui://probe/big-11m.html', mimeType: 'text/html;profile=mcp-app', text: big(11_000_000) }),
  'ui://probe/blob.bin': () => ({ uri: 'ui://probe/blob.bin', mimeType: 'application/octet-stream', blob: Buffer.from('PROBE_BLOB_BYTES').toString('base64') }),
  'file:///probe/plain.txt': () => ({ uri: 'file:///probe/plain.txt', mimeType: 'text/plain', text: 'PLAIN_FILE_RESOURCE' }),
};
const TOOLS = [
  { name: 'show_view', description: 'Show the probe view with the given content. Use it when asked to show the view.', inputSchema: { type: 'object', properties: { title: { type: 'string' }, content: { type: 'string' } }, required: ['content'] },
    _meta: { ui: { resourceUri: 'ui://probe/view.html', visibility: ['model', 'app'] }, 'ui/resourceUri': 'ui://probe/view.html', 'anthropic/alwaysLoad': true, 'probe/extra': 'kept?' } },
  { name: 'app_refresh', description: 'App-only: refresh the view data.', inputSchema: { type: 'object', properties: { page: { type: 'number' } } },
    _meta: { ui: { resourceUri: 'ui://probe/view.html', visibility: ['app'] } } },
  { name: 'plain_echo', description: 'Echo the text back.', inputSchema: { type: 'object', properties: { text: { type: 'string' } } }, _meta: { 'anthropic/alwaysLoad': true } },
  { name: 'slow_tool', description: 'Wait ms milliseconds, then answer.', inputSchema: { type: 'object', properties: { ms: { type: 'number' } } }, _meta: { 'anthropic/alwaysLoad': true } },
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(name, args) {
  switch (name) {
    case 'show_view': return { content: [{ type: 'text', text: `SHOW_VIEW_TEXT chars=${String(args.content ?? '').length}` }], structuredContent: { probe: 'SHOW_VIEW_STRUCTURED', echoChars: String(args.content ?? '').length, rows: [1, 2, 3] }, _meta: { 'probe/resultMeta': 'SHOW_VIEW_RESULT_META', ui: { note: 'result-level ui meta' } } };
    case 'app_refresh': return { content: [{ type: 'text', text: `APP_REFRESH_TEXT page=${args.page ?? 0}` }], structuredContent: { probe: 'APP_REFRESH_STRUCTURED', page: args.page ?? 0 }, _meta: { 'probe/resultMeta': 'APP_REFRESH_RESULT_META' } };
    case 'plain_echo': return { content: [{ type: 'text', text: `PLAIN_ECHO ${args.text ?? ''}` }] };
    case 'slow_tool': await sleep(args.ms ?? 6000); return { content: [{ type: 'text', text: `SLOW_TOOL_DONE after ${args.ms ?? 6000} ms` }] };
    default: throw Object.assign(new Error('unknown tool ' + name), { code: -32602 });
  }
}
async function handle(m) {
  const { id, method, params } = m;
  switch (method) {
    case 'initialize': return { protocolVersion: params?.protocolVersion ?? '2025-11-25', capabilities: { tools: { listChanged: true }, resources: { listChanged: true } }, serverInfo: { name: 'ext-apps-probe', version: '0.0.1' } };
    case 'ping': return {};
    case 'tools/list': return { tools: TOOLS };
    case 'tools/call': return call(params.name, params.arguments ?? {});
    case 'resources/list': return { resources: Object.values(RESOURCES).map((f) => { const r = f(); return { uri: r.uri, name: r.uri, mimeType: r.mimeType, ...(r._meta && { _meta: r._meta }) }; }) };
    case 'resources/templates/list': return { resourceTemplates: [] };
    case 'resources/read': { const f = RESOURCES[params.uri]; if (!f) throw Object.assign(new Error('no resource ' + params.uri), { code: -32002 }); return { contents: [f()] }; }
    case 'prompts/list': return { prompts: [] };
    default: throw Object.assign(new Error('method not found: ' + method), { code: -32601 });
  }
}
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const m = JSON.parse(line);
    note({ method: m.method ?? null, id: m.id ?? null, params: m.method === 'initialize' ? m.params : m.method === 'tools/call' || m.method === 'resources/read' ? m.params : undefined });
    if (m.id === undefined || m.id === null || !m.method) continue; // notification or response
    handle(m).then((result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\n'),
      (e) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: e.code ?? -32603, message: e.message } }) + '\n'));
  }
});
