// Claude Code's `mcp add-json`, `mcp remove` and `mcp login`, stood in for a scene (RW10 G11, P3), as 2.1.358 does them: an
// entry is read from standard input and kept in `.claude.json`, one of a name that is taken is refused, and a sign-in says
// its address on a terminal alone and waits on this machine's own loopback. Each run's words are in `mcp-calls.log` beside
// this, without what was on standard input. `mcp-hold`: a run waits while that file is there.
'use strict';
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');

const argv = process.argv.slice(3);
const [verb, name] = argv;
const file = join(process.env.CLAUDE_CONFIG_DIR, '.claude.json');
const config = () => JSON.parse(readFileSync(file, 'utf8'));
const say = (line) => appendFileSync(join(__dirname, 'mcp-calls.log'), `${line}\n`);
const fail = (why) => { process.stderr.write(`${why}\n`); process.exit(1); };
say(argv.join(' '));

const keep = (change) => {
  while (existsSync(join(__dirname, 'mcp-hold'))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  const all = config();
  all.mcpServers = all.mcpServers || {};
  change(all.mcpServers);
  writeFileSync(file, JSON.stringify(all, null, 2));
};
if (verb === 'add-json') {
  if (argv[2] !== '-') fail('the entry is on the command line');
  const entry = readFileSync(0, 'utf8');
  keep((servers) => { if (servers[name]) fail(`MCP server ${name} already exists in user config`); servers[name] = JSON.parse(entry); });
  process.stdout.write(`Added MCP server ${name} to user config\n`);
} else if (verb === 'remove') {
  keep((servers) => { if (!servers[name]) fail(`No MCP server found with name: "${name}"`); delete servers[name]; });
  process.stdout.write(`Removed MCP server "${name}" from user config\n`);
} else if (verb === 'login') {
  if (!process.stdout.isTTY || !process.stdin.isTTY) fail('it needs a terminal');
  if (!config().mcpServers[name]) fail(`No MCP server found with name: "${name}"`);
  const state = 'state-of-this-sign-in';
  const server = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url, 'http://localhost');
    if (pathname !== '/callback' || searchParams.get('state') !== state) return void response.writeHead(404).end();
    response.end('ok');
    const ok = searchParams.get('code') === 'agreed';
    say(`came ${ok ? 'with a code' : searchParams.get('error')}`);
    process.stdout.write(ok ? `Authenticated with "${name}".\n` : 'The sign-in failed\n');
    setTimeout(() => process.exit(ok ? 0 : 1), 50);
  });
  server.listen(20_001 + 2 * Math.floor(Math.random() * 4_000), '127.0.0.1', () => { // below what the system hands out itself, so the port beside it is free too
    const url = `https://sign.example/authorize?response_type=code&redirect_uri=${encodeURIComponent(`http://localhost:${server.address().port}/callback`)}&state=${state}`;
    process.stdout.write(`Visit this URL to authorize:\n  \x1b]8;;${url}\x07${url}\x1b]8;;\x07\n\nWaiting for authorization… (^C to cancel)\n`);
  });
} else fail(`error: unknown command '${verb}'`);
