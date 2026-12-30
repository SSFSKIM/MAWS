import { describe, expect, it } from 'vitest';
import { holdsKeyForm, hostOf, isKeyFile, mayHoldKey, plainAddress, plainEntry, plainSetting, plainText, programOf, scriptOf } from './plain';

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
  const rules = (texts: string[]) => texts.filter((text) => plainEntry('permissions.allow', text) === null);
  it('is said in the forms that have no room for a key', () => {
    expect(rules(['WebSearch', 'Bash', 'Bash(git push *)', 'Bash(pnpm test:*)', 'Bash(python3 -m http.server *)', 'Bash(ls -la)', 'Read(~/code/**)', 'Edit(/docs/2026-12-30-tides.md)', 'WebFetch(domain:docs.example.test)', 'WebFetch(domain:*.example.test)', 'mcp__linear__create_issue', 'mcp__linear__*', 'Skill(skill-reviewer)', 'Agent(reviewer)']))
      .toEqual(['Bash(python3 -m http.server *)']); // what follows an option may be its value
    expect(plainEntry('permissions.additionalDirectories', '~/My Projects/tide-tables')).toBe('~/My Projects/tide-tables');
    expect(plainEntry('sandbox.network.allowedDomains', '*.example.test:443')).toBe('*.example.test:443');
    expect(plainEntry('sandbox.excludedCommands', 'docker *')).toBe('docker *');
  });
  it('and in no other', () => {
    const texts = ['Bash(curl https://service.test/run?key=short)', 'Bash(curl -u account:short https://service.test)', 'Bash(mysql -pshort db)', 'Bash(redis-cli -a short)', 'Bash(KEY=short ./run)', 'Bash(curl -H "X-Key: short" *)', 'Bash(vault login s.1hort)', 'WebFetch(https://service.test/?k=short)', 'WebFetch(domain:service.test/short?x)', 'Bash(echo "short" | x)', 'Read(~/code/$KEY)'];
    expect(rules(texts)).toEqual(texts);
    expect(plainEntry('sandbox.network.allowedDomains', 'user:pw@service.test')).toBeNull();
    expect(plainEntry('claudeMdExcludes', 'a=b')).toBeNull();
  });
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
    for (const address of ['https://mcp.linear.test/mcp?a=1', 'https://u@x.test/', 'https://x.test/s/a1b2c3d4e5f6a7b8c9/mcp', 'https://x.test/#k']) expect(plainAddress(address), address).toBe(false);
  });
});

describe('a command', () => {
  it('is told by its program', () => {
    expect(programOf('uvx mcp-server-tiles --key abc')).toBe('uvx');
    expect(programOf('/opt/homebrew/bin/node x.js')).toBe('node');
    expect(programOf('"/Applications/My App/bin/tool" run')).toBe('tool');
    for (const command of ['TOKEN=abc run', '$(cat key) x', '', '{"a":1}']) expect(programOf(command), command).toBeNull();
  });
  it('and by the file below Claude’s folder it names', () => {
    const folders = ['/home/dev/.claude', '~/.claude'];
    expect(scriptOf('bash ~/.claude/hooks/notify.sh done', folders)).toBe('hooks/notify.sh');
    expect(scriptOf('"$HOME/.claude/statusline.py"', folders)).toBe('statusline.py');
    expect(scriptOf('/home/dev/.claude/../.ssh/id_rsa', folders)).toBeNull();
    expect(scriptOf('say done', folders)).toBeNull();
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
