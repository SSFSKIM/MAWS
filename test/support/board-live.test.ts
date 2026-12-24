// The Task Board's live run, what it decides without running anything (test/support/board-live.ts; docs/doperpowers/
// plans/2026-11-28-task-board-b2-local-page.md, M5's Decisions), where a wrong answer would reach a real home, a
// credential, the machine's name or its background service, or spend past the run's cap: the refusal of a real home, the
// commands and the environment a session gets, what its evidence leaves out, and the spend its cap watches.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  commandProblems, doorEnvProblems, logControlProblems, pluginDirs, redacted, reopenEvidence, scratchRefusal, spendBreach, spendOf, transcriptRows, within, writerAliases,
  type DoorEnvDeps, type LogEvent, type Row,
} from './board-live';

describe('no real home', () => {
  const real = ['/home/someone', '/home/someone/.claude', '/home/someone/.sminos'];
  const homes = { config: '/tmp/b2.x/home/.claude', sminos: '/tmp/b2.x/s', profile: '/tmp/b2.x/p', home: '/tmp/b2.x/home' };

  it('refuses a home outside the scratch root, a home that is or holds a real one, and a root inside a real home', () => {
    expect(scratchRefusal('/tmp/b2.x', { ...homes, sminos: '/home/someone/.sminos' }, real)).toMatch(/sminos .* not under the run’s scratch root/);
    expect(scratchRefusal('/tmp/b2.x', { ...homes, config: '/tmp/b2.x' }, real)).toMatch(/config .* not under/);
    expect(scratchRefusal('/home/someone/scratch', { config: '/home/someone/scratch/c' }, real)).toMatch(/overlap/);
    expect(scratchRefusal('/tmp/b2.x', homes, [...real, '/tmp/b2.x/s'])).toMatch(/overlap/);
  });

  it('reads a path as within a directory by its parts, not its letters', () => {
    expect(within('/tmp/b2.xy', '/tmp/b2.x')).toBe(false);
    expect(within('/tmp/b2.x/a', '/tmp/b2.x')).toBe(true);
    expect(within('/tmp/b2.x', '/tmp/b2.x')).toBe(true);
    expect(within('/tmp/b2.x', '/tmp/b2.x', false)).toBe(false);
  });
});

describe('the commands a session runs, the installed plugins’ own', () => {
  const clone = '/tmp/b2l.x/dp';
  const cache = (name: string, version: string) => `/tmp/b2l.x/home/.claude/plugins/cache/doperpowers/${name}/${version}`;
  const listing = [
    { id: 'sminos@doperpowers', scope: 'user', enabled: true, installPath: cache('sminos', '1.69.0') },
    { id: 'task@doperpowers', scope: 'user', enabled: true, installPath: cache('task', '0.5.0') },
  ];
  const marketplace = { plugins: [{ name: 'doperpowers', source: './' }, { name: 'sminos', source: './sminos' }, { name: 'task', source: './task' }, { name: 'ci-kit', source: { source: 'url', url: 'https://example.invalid/ci-kit.git' } }] };
  const wanted = [
    { command: 'sminos', dirs: pluginDirs(listing, marketplace, clone, 'sminos@doperpowers') },
    { command: 'task', dirs: pluginDirs(listing, marketplace, clone, 'task@doperpowers') },
  ];
  const real = (path: string) => path;
  const root = '/tmp/b2l.x';

  it('refuses a command outside both, a binary outside the scratch above all, and a command not found', () => {
    expect(commandProblems(['/usr/local/bin/sminos', `${clone}/task/bin/task`], wanted, real, root)).toEqual([expect.stringMatching(/^sminos at \/usr\/local\/bin\/sminos is outside the scratch/)]);
    expect(commandProblems([`${clone}/web/bin/sminos`, `${clone}/task/bin/task`], wanted, real, root)).toHaveLength(1);
    expect(commandProblems([`${clone}/sminos/bin/sminos`], wanted, real, root)).toEqual(["the session's shell found no task"]);
  });
});

describe('the door’s environment, as the barrier records it', () => {
  const want = {
    home: '/tmp/b2l.x/home', config: '/tmp/b2l.x/home/.claude', sminosHome: '/tmp/b2l.x/s', bin: '/tmp/b2l.x/bin', claude: '/tmp/b2l.x/bin/claude',
    modelEnv: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8641', ANTHROPIC_AUTH_TOKEN: 'marker', ANTHROPIC_MODEL: 'haiku', CLAUDE_CODE_SUBAGENT_MODEL: 'haiku' },
  };
  const door: Record<string, string> = {
    HOME: want.home, CLAUDE_CONFIG_DIR: want.config, SMINOS_HOME: want.sminosHome, CLAUDE_CODE_ENABLE_FUNCTION_HOOKS: '1', PATH: `${want.bin}:/usr/bin:/bin`, ...want.modelEnv,
  };
  const deps = (over: Partial<DoorEnvDeps> = {}): DoorEnvDeps => ({ real: (path) => path, exists: () => false, firstOnPath: (name, path) => (name === 'claude' && path.startsWith(want.bin) ? want.claude : '/usr/local/bin/claude'), ...over });

  it('names each key that is wrong, and never a value', () => {
    // a login profile's environment: the machine's PATH first, its gateway settings, a model of its own, a session's id
    const profiled: Record<string, string> = { ...door, PATH: `/usr/local/bin:${want.bin}:/usr/bin`, ANTHROPIC_BASE_URL: 'https://gateway.example.invalid', ANTHROPIC_MODEL: 'secret-model-name', CLODEX_SETTINGS: '/etc/clodex.json', CLAUDE_CODE_SESSION_ID: '1f' };
    delete profiled.ANTHROPIC_AUTH_TOKEN;
    const problems = doorEnvProblems(profiled, want, deps());
    expect(problems).toEqual([
      'ANTHROPIC_BASE_URL is not the run’s',
      'ANTHROPIC_AUTH_TOKEN is not the run’s',
      'ANTHROPIC_MODEL is not the run’s',
      'PATH’s first entry is not the scratch’s engine directory',
      'the first claude on PATH is not the scratch’s',
      'CLODEX_SETTINGS is set',
      'CLAUDE_CODE_SESSION_ID is set',
    ]);
    for (const value of ['gateway.example.invalid', 'secret-model-name', '/etc/clodex.json', '1f']) expect(problems.join('\n')).not.toContain(value);
  });

  it('wants the scratch’s homes, function hooks on, and no gateway settings file under that HOME', () => {
    const elsewhere: Record<string, string> = { ...door, HOME: '/Users/someone', SMINOS_HOME: '/Users/someone/.sminos', CLAUDE_CODE_ENABLE_FUNCTION_HOOKS: '' };
    delete elsewhere.CLAUDE_CONFIG_DIR;
    expect(doorEnvProblems(elsewhere, want, deps())).toEqual(['HOME is not the scratch’s', 'CLAUDE_CONFIG_DIR is not the scratch’s', 'SMINOS_HOME is not the scratch’s', 'CLAUDE_CODE_ENABLE_FUNCTION_HOOKS is not 1']);
    expect(doorEnvProblems(door, want, deps({ exists: (path) => path === `${want.home}/.claude/clodex-settings.json` }))).toEqual(['HOME holds .claude/clodex-settings.json']);
  });
});

describe('the engine daemon the wake goes through', () => {
  it('keeps no credential the run holds out of a copied log, the longest first, in one pass', () => {
    expect(redacted('auth marker-long-token ok; key sk-123', ['marker-long-token', 'sk-123', ''])).toBe('auth [redacted] ok; key [redacted]');
    // a secret inside another: the longer is taken whole, and nothing of it is left to read
    expect(redacted('token abc-def-ghi; short abc', ['abc', 'abc-def-ghi'])).toBe('token [redacted]; short [redacted]');
    expect(redacted('a.b*c (x)', ['.b*c', '(x)'])).toBe('a[redacted] [redacted]');
  });

  it('never asks the engine to stop its daemon: that verb also stops the account’s installed background service', () => {
    const sources = [
      ...['board-live.rig.ts', 'board-live.ts', 'live.ts'].map((name) => resolve(__dirname, '../../apps/sheet-page/e2e', name)),
      ...['board-live.ts', 'board-live-lifecycle.ts', 'live-waits.ts', 'sminos-board-barrier.sh'].map((name) => resolve(__dirname, name)),
    ];
    for (const file of sources) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/['"`]daemon['"`]\s*,\s*['"`]stop['"`]/);
      expect(text, file).not.toMatch(/daemon\s+stop\b/);
    }
  });
});

describe('the spend, watched against the cap', () => {
  const call = (id: string, model: string | undefined, usage: Record<string, number>): Row => ({ type: 'assistant', message: { id, model, content: [], usage } });

  it('prices each Haiku call by its own model, once at its last row, a long Haiku 5.5 prompt at its longer rate', () => {
    const spend = spendOf([
      call('a', 'claude-haiku-4-5-20251001', { input_tokens: 1_000_000, output_tokens: 0 }),
      call('a', 'claude-haiku-4-5-20251001', { input_tokens: 1_000_000, output_tokens: 1_000_000 }), // its last row: US$1 + US$5
      call('b', 'claude-haiku-5-5', { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 100_000, cache_read_input_tokens: 0 }), // a prompt of 100,000: US$0.0125
      call('c', 'claude-haiku-5-5', { input_tokens: 0, output_tokens: 1_000_000, cache_read_input_tokens: 200_000 }), // a long prompt: 0.2 x 0.05 + 2.5
      call('d', '<synthetic>', { input_tokens: 0, output_tokens: 0 }),
    ]);
    expect(spend.calls).toBe(3);
    expect(spend.unpriced).toEqual([]);
    expect(spend.usd).toBeCloseTo(6 + 0.0125 + 0.01 + 2.5, 6);
    expect(spendBreach(spend, 10)).toBeNull();
    expect(spendBreach(spend, 5)).toMatch(/passed the run's cap of US\$5/);
  });

  it('fails closed: a billed call of another family, an unknown Haiku, or no model named stops the run whatever its size', () => {
    const spend = spendOf([
      call('a', 'claude-sonnet-5-5', { input_tokens: 1, output_tokens: 1 }),
      call('b', undefined, { input_tokens: 1, output_tokens: 0 }),
      call('c', '<synthetic>', { input_tokens: 3, output_tokens: 0 }),
      call('e', 'claude-haiku-9', { input_tokens: 1, output_tokens: 0 }),
    ]);
    expect(spend.unpriced.sort()).toEqual(['(no model named)', '<synthetic>', 'claude-haiku-9', 'claude-sonnet-5-5']);
    expect(spendBreach(spend, 100)).toMatch(/cannot price/);
  });

  it('counts a complete row that does not parse as past the cap; only a last line still being written is left out, and only while live', () => {
    const good = JSON.stringify(call('a', 'claude-haiku-4-5', { input_tokens: 1, output_tokens: 1 }));
    expect(transcriptRows(`${good}\n${good}\n`, true)).toMatchObject({ broken: 0 });
    expect(transcriptRows(`${good}\n{"type":"assist`, true)).toMatchObject({ broken: 0, rows: [{ type: 'assistant' }] });
    expect(transcriptRows(`${good}\n{"type":"assist`, false).broken).toBe(1);
    expect(transcriptRows(`not json\n${good}\n`, true).broken).toBe(1);
    expect(spendBreach(spendOf([], 1), 100)).toMatch(/do not parse/);
    expect(spendOf([], 0).broken).toBe(0);
  });
});

describe('the log’s writer ids in evidence that leaves the machine: aliased, never raw', () => {
  const HOST = 'harbour-mini.example';
  const human = `${HOST}/human`;
  const asker = `${HOST}/5eed0000-0000-4000-8000-0000000000b6`;
  const log: LogEvent[] = [
    { writer: asker, seq: 2, kind: 'say', text: 'joined' },
    { writer: human, seq: 1, kind: 'human', notice: 'tasks', text: 'a notice' },
  ];

  it('writes a reopen step’s evidence with no raw writer id and no machine name, its aliases those of the diagnostics', () => {
    const writers = writerAliases();
    const sendings = { t1: { 't1.1': JSON.stringify({ state: 'sent', how: 'notice', writer: human, project: 'local-work' }) } };
    const ownLine = { writer: human, seq: 3, text: 'the run’s own line' };
    const written = reopenEvidence(writers, { sendings, log }, { sendings, log: [...log, { writer: human, seq: 3, kind: 'human', text: ownLine.text }] }, ownLine);
    expect(written).not.toContain(HOST);
    expect(written).not.toContain(human);
    expect(written).not.toContain(asker);
    expect(JSON.parse(written).ownLine).toEqual({ writer: 'human-writer', seq: 3, text: ownLine.text });
    expect(writers.text(logControlProblems(log, log, ownLine)[0]!)).toBe('the log reader did not see the rig’s own message human-writer#3: what it reads proves nothing about a notice');
  });
});
