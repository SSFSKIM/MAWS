// A tiny Anthropic Messages stand-in: no model is called. The reply depends on the last user text.
import http from 'node:http';
const port = Number(process.argv[2] ?? 48911);
const ev = (r, t, d) => r.write(`event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`);
const wait = (ms) => new Promise((f) => setTimeout(f, ms));
http.createServer((q, r) => {
  let b = ''; q.on('data', (c) => (b += c)); q.on('end', async () => {
    if (!q.url.includes('/messages') || q.method !== 'POST') { r.writeHead(q.url.includes('models') ? 200 : 404, { 'content-type': 'application/json' }); return r.end('{"data":[]}'); }
    if (q.url.includes('count_tokens')) { r.writeHead(200, { 'content-type': 'application/json' }); return r.end('{"input_tokens":10}'); }
    const j = JSON.parse(b); const la = j.messages.findLastIndex((m) => m.role === 'assistant'); const c = j.messages.slice(la + 1).flatMap((m) => (Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }]));
    const after = c.some((x) => x.type === 'tool_result'); const text = c.filter((x) => x.type === 'text').map((x) => x.text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')).join(' ').slice(0, 4000);
    const has = (n) => j.tools?.some((t) => t.name === n);
    const blocks = [];
    if (after || !j.tools?.length) blocks.push({ type: 'text', text: 'Done. Here is a reply with `code` and a [link](https://example.com/).\n\n```js\nconst a = 1\n```' });
    else if (/two reads/.test(text)) blocks.push({ type: 'text', text: 'Reading.' }, ...['a.txt', 'b.txt'].map((f) => ({ type: 'tool_use', name: 'Read', input: { file_path: process.cwd() + '/' + f } })), { type: 'tool_use', name: 'Bash', input: { command: 'echo hello from bash', description: 'Say hello' } });
    else if (/ask me/.test(text)) blocks.push({ type: 'tool_use', name: 'AskUserQuestion', input: { questions: [{ question: 'Which colour?', header: 'Colour', multiSelect: false, options: [{ label: 'Red', description: 'warm' }, { label: 'Blue', description: 'cool' }] }] } });
    else if (/agent please/.test(text)) blocks.push({ type: 'tool_use', name: 'Agent', input: { description: 'Probe agent', prompt: 'two reads', subagent_type: 'general-purpose' } });
    else blocks.push({ type: 'text', text: 'A short reply.' });
    console.log(new Date().toISOString(), j.model, JSON.stringify(text.slice(-80)), blocks.map((x) => x.name ?? 'text').join(','));
    r.writeHead(200, { 'content-type': 'text/event-stream' }); const id = 'msg_' + Math.random().toString(36).slice(2, 14);
    ev(r, 'message_start', { message: { id, type: 'message', role: 'assistant', model: j.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } });
    await wait(/slow/.test(text) ? 12000 : 800);
    for (const [i, x] of blocks.entries()) {
      ev(r, 'content_block_start', { index: i, content_block: x.type === 'text' ? { type: 'text', text: '' } : { type: 'tool_use', id: 'toolu_' + Math.random().toString(36).slice(2, 14), name: x.name, input: {} } });
      ev(r, 'content_block_delta', { index: i, delta: x.type === 'text' ? { type: 'text_delta', text: x.text } : { type: 'input_json_delta', partial_json: JSON.stringify(x.input) } });
      ev(r, 'content_block_stop', { index: i });
    }
    ev(r, 'message_delta', { delta: { stop_reason: blocks.some((x) => x.type === 'tool_use') ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 20 } }); ev(r, 'message_stop', {}); r.end();
  });
}).listen(port, '127.0.0.1', () => console.log('listening', port));
