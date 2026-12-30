import { describe, expect, it } from 'vitest';
import { EFFECTS, settingEffect } from './setting-effects';
import { PLAIN_SETTINGS, holdsKeyForm, hostOf, isKeyFile, mayHoldKey, plainAddress, plainCommand, plainEntry, plainSetting, plainText, plainWords, programOf, scriptOf } from './plain';

describe('what may hold a key', () => {
  it.each([
    'Bash(curl -H "Authorization: Bearer abc" https://x.test)', 'Bash(deploy --token abc123)', 'Bash(API_KEY=abc ./run)', 'WebFetch(https://user:pw@x.test)',
    'sk-ant-api03-abcdefgh', 'ghp_abcdefghijkl', 'https://mcp.zapier.test/s/9f2c1a7b-0c1d-4e2f-8a9b-1c2d3e4f5a6b/mcp', 'a1b2c3d4e5f6a7b8', 'x'.repeat(40), 'AKIAIOSFODNN7EXAMPLE',
  ])('%s', (text) => expect(mayHoldKey(text)).toBe(true));
  it.each(['Bash(git push *)', 'Bash(pnpm test --maxWorkers=4)', 'Read(~/Developer/GitHub/tide-tables/**)', 'WebFetch(domain:docs.example.test)', 'mcp__linear__create_issue', 'Edit(/docs/2026-12-30-tide-tables-design.md)', '~/code/coastline-2026'])('not %s', (text) => expect(mayHoldKey(text)).toBe(false));
  it('says no text that is long or holds a control character', () => {
    expect(plainText('a b')).toBe('a b');
    expect(plainText('a\u0007b')).toBeNull();
    expect(plainText('ab '.repeat(80))).toBeNull();
  });
});

describe('an entry of a list', () => {
  const rule = (text: string) => plainEntry('permissions.allow', text);
  it('is said whole where nothing of it could be a key', () => {
    for (const text of ['WebSearch', 'Bash', 'Bash(git push *)', 'Bash(ls)', 'Bash(rsync *)', 'Read(~/code/**)', 'Edit(/docs/2026-12-30-tides.md)', 'WebFetch(domain:docs.example.test)', 'WebFetch(domain:*.example.test)', 'mcp__linear__create_issue', 'mcp__linear__*', 'Skill(skill-reviewer)', 'Skill(deploy *)', 'Agent(reviewer)']) expect(rule(text)).toBe(text);
    expect(plainEntry('permissions.additionalDirectories', '~/My Projects/tide-tables')).toBe('~/My Projects/tide-tables');
    expect(plainEntry('sandbox.network.allowedDomains', '*.example.test:443')).toBe('*.example.test:443');
    expect(plainEntry('sandbox.excludedCommands', 'docker *')).toBe('docker *');
  });
  it.each([
    ['Bash(pnpm test:*)', 'Bash(pnpm test *)'], ['Bash(npm run build *)', 'Bash(npm run … *)'], ['Bash(git push origin main)', 'Bash(git push …)'], ['Bash(python3 -m http.server *)', 'Bash(python3 … *)'],
    ['Bash(redis-cli AUTH plum-branch)', 'Bash(redis-cli …)'], ['Bash(login plum branch)', 'Bash(login …)'], ['Bash(git PLANTED)', 'Bash(git …)'], ['Bash(mysql -pshort db)', 'Bash(mysql …)'], ['Bash(vault login s.1hort)', 'Bash(vault …)'],
    ['Bash(curl https://service.test/run?key=short)', 'Bash(curl …)'], ['Bash(KEY=short ./run)', 'Bash(…)'], ['Bash("a b" c)', 'Bash(…)'], ['WebFetch(https://service.test/?k=short)', 'WebFetch(…)'], ['WebFetch(domain:service.test/short?x)', 'WebFetch(…)'],
    ['Read(~/code/$KEY)', 'Read(…)'], ['mcp__db__auth(plum-branch)', 'mcp__db__auth(…)'], ['Skill(deploy plum branch)', 'Skill(…)'],
  ])('else what it is, and that there is more: %s', (text, said) => expect(rule(text)).toBe(said));
  it('of a command outside the sandbox the same', () => {
    expect(plainEntry('sandbox.excludedCommands', 'redis-cli AUTH plum-branch')).toBe('redis-cli …');
    expect(plainEntry('sandbox.excludedCommands', 'docker compose up *')).toBe('docker compose … *');
  });
  it('and not at all where it has no such form', () => {
    for (const text of ['Bash(git push', 'plum branch', 'a=b']) expect(rule(text), text).toBeNull();
    expect(plainEntry('sandbox.network.allowedDomains', 'user:pw@service.test')).toBeNull();
    expect(plainEntry('claudeMdExcludes', 'a=b')).toBeNull();
  });
});

it('says a sentence with an address only where that one may be said', () => {
  for (const text of ['Reads https://docs.example.test/tides, then draws.', 'Places labels on a map.']) expect(plainWords(text)).toBe(text);
  for (const text of ['Fetch https://service.test/run?key=PLANTED-value', 'Fetch service.test/run?key=PLANTED-value', 'See (https://u:p@service.test).', 'See https://service.test/#plum']) expect(plainWords(text), text).toBeNull();
});

describe('an address', () => {
  it('gives its host and nothing else', () => {
    expect(hostOf('https://mcp.linear.test/mcp?key=abc')).toBe('mcp.linear.test');
    expect(hostOf('https://u:p@files.test:8443/x')).toBe('files.test:8443');
    expect(hostOf('https://${HOST}/mcp')).toBeNull();
    expect(hostOf('file:///etc/passwd')).toBeNull();
    expect(hostOf('linear')).toBeNull();
  });
  it('is plain only where every part is', () => {
    expect(plainAddress('https://mcp.linear.test/mcp')).toBe(true);
    for (const address of ['https://mcp.linear.test/mcp?a=1', 'https://u@x.test/', 'https:u:PLANTED@x.test', 'https:///u:PLANTED@x.test', 'https://x.test/s/a1b2c3d4e5f6a7b8c9/mcp', 'https://x.test/#k']) expect(plainAddress(address), address).toBe(false);
  });
});

describe('a command', () => {
  it('is told by its program', () => {
    expect(programOf('uvx mcp-server-tiles --key abc')).toBe('uvx');
    expect(programOf('/opt/homebrew/bin/node x.js')).toBe('node');
    expect(programOf('"/Applications/My App/bin/tool" run')).toBe('tool');
    for (const command of ['TOKEN=abc run', '$(cat key) x', '', '{"a":1}', '"run --key plum-branch"']) expect(programOf(command), command).toBeNull();
  });
  it('may be said with what it is given, but for what is given for a key', () => {
    for (const line of ['npx -y @x/db', 'docker run --rm -i tide/mcp', 'serve --port 8080 --author-list', 'serve --token --verbose', 'serve https://docs.example.test/mcp', 'serve --url=https://docs.example.test/mcp --mode=fast']) expect([line, plainCommand(line.split(' '))]).toEqual([line, true]);
    for (const line of ['tilecut --key plum', 'tilecut --api-key=plum', 'tilecut -accessToken plum', 'docker run -e TIDE_PIN=1234', 'serve https://docs.example.test/mcp?k=plum', 'serve --url=https://docs.example.test/mcp?k=plum', 'serve --url=docs.example.test/mcp?k=plum', 'serve --url=https://u:p@docs.example.test', 'serve --key plum==', 'serve --token name=plum']) expect([line, plainCommand(line.split(' '))]).toEqual([line, false]);
  });
  it('and not where one word of it can be a line of its own', () => {
    for (const words of [['sh', '-c', 'exec serve --key plum'], ['sh', '-lc', '/opt/serve plum branch'], ['serve', 'AUTH plum'], ['serve', '/opt/serve --key plum'], ['serve', '/opt/serve $(cat plum)']]) expect(plainCommand(words), words.join(' ')).toBe(false);
    expect(plainCommand(['/Applications/My App/bin/tool', '/Users/ann/My maps/tides'])).toBe(true);
  });
  it('and by the file below Claude’s folder it names', () => {
    const folders = ['/home/dev/.claude', '~/.claude'];
    for (const [command, path, below] of [
      ['bash ~/.claude/hooks/notify.sh done', '~/.claude/hooks/notify.sh', 'hooks/notify.sh'], ['"$HOME/.claude/statusline.py"', '~/.claude/statusline.py', 'statusline.py'], ['"$HOME"/.claude/line.sh', '~/.claude/line.sh', 'line.sh'],
      ['/usr/bin/python3 /home/dev/.claude/line.py --plum branch', '/home/dev/.claude/line.py', 'line.py'], ['uv run ~/.claude/line.py', '~/.claude/line.py', 'line.py'],
    ]) expect(scriptOf(command!, folders), command).toEqual({ path, below });
    for (const command of ['/home/dev/.claude/../.ssh/id_rsa', 'say done', "bash -c '~/.claude/hooks/send.sh --key PLANTED-value'", '"~/.claude/hooks/send.sh --key PLANTED-value"', 'bash ~/.claude/hooks/a.sh;PLANTED', 'send --to ~/.claude/PLANTED', 'bash -x ~/.claude/hooks/a.sh']) expect(scriptOf(command, folders), command).toBeNull();
  });
});

it('says a setting’s value only where the setting is known and the value is of its form', () => {
  expect(plainSetting('theme', 'dark')).toBe('dark');
  expect(plainSetting('model', 'opus[1m]')).toBe('opus[1m]');
  expect(plainSetting('verbose', true)).toBe(true);
  expect(plainSetting('cleanupPeriodDays', 40)).toBe(40);
  expect(plainSetting('verbose', 'true')).toBeUndefined();
  expect(plainSetting('language', 'sk-ant-api03-abcdefgh')).toBeUndefined();
  expect(plainSetting('theme', { custom: 1 })).toBeUndefined();
  expect(plainSetting('somethingNew', true)).toBeUndefined();
});

it('knows the files that hold keys', () => {
  for (const path of ['.env', 'a/.env.local', 'server.pem', 'keys/id_ed25519', 'credentials.json', 'token.txt', 'client_secret.json']) expect(isKeyFile(path), path).toBe(true);
  for (const path of ['.env.example', 'SKILL.md', 'tokens.css', 'keyboard.md', 'scripts/place.py']) expect(isKeyFile(path), path).toBe(false);
  expect(holdsKeyForm('const token = read();')).toBe(false);
  for (const words of ['Use skill-reviewer or sk-learn-something-long.', 'Clone ssh://git@host.test/x.git', 'an `sk-…` key', 'npm-run-all']) expect(holdsKeyForm(words), words).toBe(false);
  for (const key of [`ghp_${'aB1'.repeat(12)}`, `sk-ant-api03-${'aB1'.repeat(12)}`, 'postgres://me:pw@db.test/x', '-----BEGIN PRIVATE KEY-----']) expect(holdsKeyForm(`KEY = "${key}"`), key).toBe(true);
});

it('classifies every plain choice explicitly, and treats an unknown change as a possible grant', () => {
  expect([...EFFECTS.keys()].sort()).toEqual([...PLAIN_SETTINGS.keys()].sort());
  for (const value of [null, undefined, false, true]) expect(settingEffect('futureSetting', value, null).wider).toBeTruthy();
  expect(settingEffect('crossSessionInbound', 'refuse', 'accept')).toEqual({});
  expect(settingEffect('disableAllHooks', false, true).starts).toMatch(/hooks/);
  expect(settingEffect('syncClaudeAiPlugins', undefined, false).starts).toMatch(/plugins/);
  expect(settingEffect('permissions.defaultMode', 'default', 'plan').wider).toBeTruthy();
});
