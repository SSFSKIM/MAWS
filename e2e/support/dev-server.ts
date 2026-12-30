// A dev server as one is written for its own machine: the page names `localhost`, its API is on another port and lets that
// origin alone read it, and a sign-in on another site comes back to `localhost`. It says each line it was asked, and the
// name it was asked by, in `asked`.
export const DEV_SERVER = `import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';
let loads = 0;
const [, , port, asked, apiPort, signIn] = process.argv;
const api = createServer((req, res) => {
  appendFileSync(asked, req.headers.host + ' ' + req.url + '\\n');
  res.setHeader('Access-Control-Allow-Origin', 'http://localhost:' + port);
  res.end('for ' + req.headers.origin);
}).listen(Number(apiPort), '127.0.0.1');
api.on('upgrade', (req, socket) => {
  appendFileSync(asked, req.headers.host + ' ' + req.url + '\\n');
  const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  const text = Buffer.from('live for ' + req.headers.origin);
  socket.write('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: ' + accept + '\\r\\n\\r\\n');
  socket.write(Buffer.concat([Buffer.from([0x81, text.length]), text]));
  socket.on('error', () => {});
});
createServer((req, res) => {
  appendFileSync(asked, req.headers.host + ' ' + req.url + '\\n');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (req.url === '/front') {
    return res.end('<title>Front end</title><h1>Served from ' + process.cwd() + '</h1><p>Load ' + ++loads + '.</p><p>Signed in: ' + (req.headers.cookie ?? 'nobody') + '</p><p id="api"></p><p id="live"></p><a id="sign-in" href="/sign-in">Sign in</a><script>'
      + 'const say = (id) => (text) => { document.getElementById(id).textContent = text; };'
      + 'fetch("http://localhost:' + apiPort + '/data").then((r) => r.text()).then((t) => say("api")("API " + t), (e) => say("api")(String(e)));'
      + 'new WebSocket("ws://localhost:' + apiPort + '/live").onmessage = (m) => say("live")("Socket " + m.data);'
      + '</script>');
  }
  if (req.url === '/sign-in') return res.writeHead(302, { 'Set-Cookie': 'round=trip; Path=/; HttpOnly; Max-Age=86400', Location: signIn }).end();
  if (req.url === '/form') {
    let sent = '';
    req.on('data', (chunk) => { sent += chunk; });
    return req.on('end', () => res.end('<title>Sent</title><p>Sent ' + req.method + ' ' + req.headers['content-type'] + ' ' + sent.trim() + '</p>'));
  }
  if (req.url.startsWith('/back?')) return res.end('<title>Signed in</title><p>Back with ' + (req.headers.cookie ?? 'no cookie') + '</p>');
  res.end('<title>Dev server</title><h1>Served from ' + process.cwd() + '</h1><p>' + req.url + '</p><a id="next" href="http://localhost:' + port + '/next">next</a>');
}).listen(Number(port), '127.0.0.1', () => console.log('ready at http://localhost:' + port + '/'));
`;
