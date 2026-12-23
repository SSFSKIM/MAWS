// AgentRegistry, ListEnv, SearchThreads, SpawnThread and StopThread read back. The texts are invented, in the shapes the
// sminos plugin prints.
import { describe, expect, it } from 'vitest';
import { parseMachines, parseRegistry, parseSearch, parseSpawn, parseStop } from './index';

const PLANNER = '4f2a91c0-1111-4222-8333-444455556666';
const ID = PLANNER.slice(0, 8); // after a `#`, as the plugin prints it, an id reads as a colour to the tokens guard

describe('parseRegistry', () => {
  const DEFAULT = `acme
  @planner [4f2a91c0]        interactive  busy     on macbook  acme@feature-x  works on: the import page (2h)  · now: reading the schema  · active 3m
  @"release notes" [9c01d2e3]  seat       waiting  on studio   acme            works on: notes  for 2.0 (1d)  · by planner  · active 1h
  @aaaa1111-2222/0badcafe (tester)  bg    stopped  on vm-1     acme@main       · not woken: its directory is gone
  gone-one [77d0e1b2] (no address: ended)  interactive  retired  on macbook  acme@main  · retired by planner
+4 hidden (gone) — sminos list --all

you: builder [0a1b2c3d]
subagents [1 running · 1 waiting on background]
  b51c09aa17d2e4f60           general-purpose (opus, high)  Check the import page        running 4m (engine) · in Bash 1m  @acme/${PLANNER}.b51c09aa17d2e4f60
    b51c09aa17d2e4f61 (scout)  Explore                                                  waiting on background 8h (disk)   @acme/${PLANNER}.b51c09aa17d2e4f61
  b51c09aa17d2e4f62           reviewer (high)               running notes, second pass   failed 3m ago · by TaskStop       wt ~/acme/wt  @x
  +12 done (on disk) — sminos list --subagents --done 10
note: no bridge runs in this session`;

  it('reads the default view', () => {
    const { sessions, agents, self, agentsOf, rest } = parseRegistry(DEFAULT)!;
    expect(self).toEqual({ name: 'builder', id: '0a1b2c3d' });
    expect(sessions[0]).toEqual({
      address: '@planner', name: 'planner', id: '4f2a91c0', project: 'acme', state: 'working', doing: 'reading the schema', machine: 'macbook',
      place: 'feature-x', model: null, age: '3m', held: null, made: null, next: null,
    });
    expect(sessions[1]).toMatchObject({ address: '@"release notes"', name: 'release notes', state: 'needs', doing: 'notes  for 2.0', machine: 'studio', place: null, age: '1h' });
    expect(sessions[2]).toMatchObject({ address: '@aaaa1111-2222/0badcafe', name: 'tester', id: '0badcafe', state: 'stopped', held: 'its directory is gone', doing: null });
    expect(sessions[3]).toMatchObject({ address: '', name: 'gone-one', id: '77d0e1b2', state: 'stopped' });
    expect(agents).toEqual([
      { id: 'b51c09aa17d2e4f60', name: null, type: 'general-purpose', model: 'opus', task: 'Check the import page', state: 'running', doing: 'in Bash 1m', time: '4m' },
      { id: 'b51c09aa17d2e4f61', name: 'scout', type: 'Explore', model: null, task: null, state: 'waiting', doing: null, time: '8h' },
      { id: 'b51c09aa17d2e4f62', name: null, type: 'reviewer', model: null, task: 'running notes, second pass', state: 'done', doing: 'failed · by TaskStop', time: '3m ago' },
    ]);
    expect(agentsOf).toBeNull();
    expect(rest).toEqual(['+4 hidden (gone)', '+12 done (on disk)', 'note: no bridge runs in this session']);
  });

  it('reads a flat list, whose rows name their projects, and counts a session once', () => {
    const text = `  @planner [4f2a91c0]  interactive  idle  on macbook  acme      acme@main  · active 3m
  @platform/builder [77d0e1b2]  opus  busy  on studio  platform
# design
  @planner [4f2a91c0]  interactive  idle  on macbook  acme  acme@main  · active 3m
  (none)`;
    const { sessions, self, rest } = parseRegistry(text)!;
    expect(sessions.map((one) => [one.name, one.project, one.place, one.model])).toEqual([['planner', 'acme', 'main', null], ['builder', 'platform', null, 'opus']]);
    expect([self, rest]).toEqual([null, ['(none)']]);
  });

  it('gives a session of no project, and one that is no member, what their rows say', () => {
    const { sessions } = parseRegistry(`(no project)
  @scratch [9c01d2e3]  interactive  idle  on macbook  notes@main
other live sessions (not members)
  loose end [0badcafe]  interactive  busy  cli  started 5m`)!;
    expect(sessions[0]).toMatchObject({ address: '@scratch', project: null, place: 'main' });
    expect(sessions[1]).toMatchObject({ address: '', name: 'loose end', id: '0badcafe', state: 'working', machine: null, age: null });
  });

  it('reads one session, whose agents are its own', () => {
    const { sessions, agents, agentsOf, self, rest } = parseRegistry(`@acme/planner:
  now planner#${ID}, acme on studio: stopped
  works on: the import page
  doing (24m): Writing the parser: two forms left.
  made: PR #12
  next: Waiting on review.
  reach: MessageAgent(to: "@planner", message: "...")  (the stopped thread is not woken: waking it failed; the message is held until a process of it runs)

you: builder [0a1b2c3d]
subagents of ${PLANNER} [4f2a91c0] — pass a subagent's @ address in MessageAgent(to) to reach it directly
  [1 running · 0 waiting on background]
  b51c09aa17d2e4f60  Explore (haiku)  Find the form  running 4s (engine)  @x`)!;
    expect(sessions).toEqual([{
      address: '@planner', name: 'planner', id: '4f2a91c0', project: 'acme', state: 'stopped', doing: 'Writing the parser: two forms left.', machine: 'studio',
      place: null, model: null, age: null, held: 'waking it failed', made: 'PR #12', next: 'Waiting on review.',
    }]);
    expect([agents.length, agentsOf, self?.name, rest]).toEqual([1, '4f2a91c0', 'builder', []]);
  });

  it('reads the caller\'s own', () => {
    const { self, sessions, rest } = parseRegistry(`self: builder  @acme/builder  [0a1b2c3d]
  session:  0a1b2c3d-1111-4222-8333-444455556666
  project:  acme (aaaa1111-2222)
  machine:  macbook
  channels: @design
  commit:   Sminos-Session: builder#${'0a1b2c3d'} (acme on macbook)`)!;
    expect(self).toEqual({ name: 'builder', id: '0a1b2c3d' });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ address: '@acme/builder', project: 'acme', machine: 'macbook', state: 'unknown' });
    expect(rest).toEqual(['channels: @design']);
  });

  it('keeps an empty list\'s words, a cut row, and is null for a text it does not know', () => {
    expect(parseRegistry('(no member matches "x")\nyou: builder [0a1b2c3d]')).toMatchObject({ sessions: [], rest: ['(no member matches "x")'] });
    const cut = parseRegistry('acme\n  @planner [4f2a91c0]  interactive  idle  on macbook  acme@main\n  @builder [77d0')!;
    expect([cut.sessions.length, cut.rest]).toEqual([1, ['@builder [77d0']]);
    for (const text of ['', 'AgentRegistry failed: timed out', '{"sessions":[]}', 'no channels', '@design  [ab12]  3/5 live\n  members: @planner (busy)']) expect(parseRegistry(text)).toBeNull();
  });

  it('reads a long listing, and a long line, without backtracking', () => {
    const at = performance.now();
    parseRegistry(`acme\n${'  @planner [4f2a91c0]  interactive  idle  on macbook  acme@main  works on: a page (2h)  · active 3m\n'.repeat(200)}  ${'a (b '.repeat(2000)}\n  now ${`#${ID} on `.repeat(1500)}\n${' '.repeat(18_000)}x`);
    expect(performance.now() - at).toBeLessThan(2000);
  });
});

describe('parseSearch', () => {
  it('reads each match, and an answer that none does', () => {
    const { found, rest } = parseSearch(`@acme/${PLANNER}  release notes  (acme on studio, idle)
  why: It wrote the import page (twice).
  doing: Reviewing.
  made: PR #12
  next: Merge.
  reach: MessageAgent({ to: "@acme/${PLANNER}", message: "..." })
@9c01d2e3  9c01d2e3  (platform, retired)
  charge: old work
  status: ended/unreachable (retired)
note: The second is long over.
(dropped 1 unlisted reference)`)!;
    expect(found[0]).toMatchObject({ address: `@acme/${PLANNER}`, name: 'release notes', id: PLANNER, project: 'acme', machine: 'studio', state: 'idle', doing: 'Reviewing.', why: 'It wrote the import page (twice).', made: 'PR #12', next: 'Merge.' });
    expect(found[1]).toMatchObject({ address: '', name: '9c01d2e3', project: 'platform', machine: null, state: 'stopped', doing: 'old work', why: null });
    expect(rest).toEqual(['note: The second is long over.', '(dropped 1 unlisted reference)']);
    expect(parseSearch('No matching sessions found: nobody works on that.')).toEqual({ found: [], rest: ['nobody works on that.'] });
    expect(parseSearch('No matching sessions found.')).toEqual({ found: [], rest: [] });
    expect(parseSearch('sminos: find: timed out')).toBeNull();
  });
});

describe('parseMachines', () => {
  it('reads the machines, which can start a thread, and why one cannot', () => {
    const { project, machines, rest } = parseMachines(`Environment: machine: macbook | project: acme | org: example | channels: @design
Spawnable hosts (SpawnThread):
  macbook  this machine (SpawnThread without host)
  studio   online (peer-rpc ready, ceiling=auto): SpawnThread with host: "studio"; declared checkout for acme: /srv/acme
             other declared checkouts: platform (/srv/platform)
  mini     online (peer-rpc ready, ceiling=auto): SpawnThread with host: "mini"; no declared checkout for acme (checks ~/code or pass explicit cwd)
Unavailable hosts:
  vm-1     offline (last seen 2026-01-02T03:04:05Z)
  vm-2     online — permission ceiling (plan) is below auto
  vm-3     retired in the org's directory
  vm-4     another Mac in the org (remote spawn to Macs not yet available)
note: the org's directory is old
Cloud VMs: run \`devcloud vm ls\` to see stopped VMs.`)!;
    expect(project).toBe('acme');
    expect(machines.map((one) => [one.name, one.here, one.online, one.canStart, one.hasProject, one.why])).toEqual([
      ['macbook', true, true, true, null, null], ['studio', false, true, true, true, null], ['mini', false, true, true, false, null],
      ['vm-1', false, false, false, null, 'offline'], ['vm-2', false, true, false, null, 'permission ceiling (plan) is below auto'],
      ['vm-3', false, false, false, null, "retired in the org's directory"], ['vm-4', false, null, false, null, 'another Mac in the org (remote spawn to Macs not yet available)'],
    ]);
    expect([machines[3]!.since, machines[5]!.retired, machines[3]!.retired]).toEqual(['2026-01-02T03:04:05Z', true, false]);
    expect(rest).toEqual(["note: the org's directory is old"]);
    expect(JSON.stringify(machines)).not.toContain('/srv');
  });

  it('knows this machine when it cannot start one, and older plugins\' cloud machines', () => {
    const { machines } = parseMachines('Environment: machine: macbook | not enrolled\nSpawnable hosts (SpawnThread):\n  vm-1  devcloud VM (running): SpawnThread with host: "vm-1"\nUnavailable hosts:\n  macbook  no daemon runs\n  vm-2  devcloud VM, not live (off)')!;
    expect(machines.map((one) => [one.here, one.online, one.why])).toEqual([[false, true, null], [true, true, 'no daemon runs'], [false, false, 'devcloud VM, not live (off)']]);
    expect(parseMachines('ListEnv failed: timed out')).toBeNull();
  });
});

describe('parseSpawn', () => {
  const call = { prompt: 'Fix the import page.', name: 'fixer', host: 'studio' };
  const spawn = (text: string, isError = false) => parseSpawn(call, { text, isError });
  it('reads each way a spawn ends', () => {
    expect(spawn('Started thread fixer (session 9c01d2e3 on studio): a persistent background Claude session with its own permissions. Worktree: .claude/worktrees/fixer-1.2. Channels: @design. Address: @acme/fixer — reach it with MessageAgent({ to: "@acme/fixer", message: "..." }).')).toEqual({
      outcome: 'started', name: 'fixer', id: '9c01d2e3', machine: 'studio', address: '@acme/fixer', worktree: 'fixer-1.2', prompt: 'Fix the import page.', why: null,
    });
    expect(spawn('Started thread fixer (session 9c01d2e3): a session. No cross-machine address is available: its machine does not carry its project.')).toMatchObject({ outcome: 'started', address: null, machine: 'studio' });
    expect(spawn('Accepted thread spawn request 12ab for "fixer 2" (launch still in progress; @fixer 2 is not yet confirmed).')).toMatchObject({ outcome: 'accepted', name: 'fixer 2', id: null, why: null });
    expect(spawn('Outcome unknown for thread "fixer": interrupted. Check AgentRegistry before retrying.')).toMatchObject({ outcome: 'unknown', why: 'interrupted. Check AgentRegistry before retrying.' });
    expect(spawn('SpawnThread refused: studio is offline (check ListEnv)', true)).toMatchObject({ outcome: 'failed', name: 'fixer', machine: 'studio', why: 'studio is offline (check ListEnv)' });
    expect(spawn('SpawnThread aborted before returning outcome; outcome will arrive by message.', true)?.outcome).toBe('unknown');
    expect(spawn('Launched, probably.')).toMatchObject({ outcome: 'unknown', id: null, why: 'Launched, probably.' });
    expect(parseSpawn(call, null)).toMatchObject({ outcome: 'unknown', name: 'fixer', why: null });
    expect(parseSpawn({ name: 'fixer' }, null)).toBeNull();
  });
});

describe('parseStop', () => {
  const stop = (text: string, isError = false, target = '@acme/fixer') => parseStop({ target, mode: 'halt' }, { text, isError });
  it('reads each way a stop ends', () => {
    expect(stop('halted acme/fixer: its process is down; its next message wakes it')).toMatchObject({ outcome: 'stopped', name: 'fixer', kept: null, why: null });
    expect(stop('acme/fixer is stopped already: its next message wakes it')).toMatchObject({ outcome: 'stopped', name: 'fixer' });
    expect(stop('retired acme/fixer [aaaa1111]  NOTE: its worktree /srv/acme/w is left in place: it is locked (busy); its branch worktree-fixer is kept.')).toMatchObject({ outcome: 'retired', name: 'fixer', kept: true, branch: 'worktree-fixer' });
    expect(stop('retired acme/fixer [aaaa1111]  NOTE: its worktree /srv/acme/w was clean and is removed; its branch worktree-fixer is kept.')).toMatchObject({ outcome: 'retired', kept: false, branch: 'worktree-fixer' });
    expect(stop('purged acme/fixer [aaaa1111] from the registry (session transcript left intact)  NOTE: work is on branch worktree-fixer — merge or remove its worktree yourself.')).toMatchObject({ outcome: 'retired', kept: true, branch: 'worktree-fixer' });
    expect(stop('retired fixer (session 9c01d2e3; it returns when its human reopens it)')).toMatchObject({ outcome: 'retired', name: 'fixer', kept: null, branch: null });
    expect(stop('remote thread halted on studio: fixer (9c01d2e3)')).toMatchObject({ outcome: 'stopped', name: 'fixer' });
    expect(stop('remote thread retired on studio: fixer (9c01d2e3)')?.outcome).toBe('retired');
  });

  it('says why one was not stopped, and does not claim what the text leaves open', () => {
    expect(stop("sminos: no thread matching 'fixer'", true)).toMatchObject({ outcome: 'failed', why: "no thread matching 'fixer'" });
    expect(stop('sminos: halt on studio: outcome unknown for opId peer-1 on targetRef m1: no answer', true)?.outcome).toBe('unknown');
    expect(stop('StopThread failed: timed out', true)?.outcome).toBe('unknown');
    expect(stop('Done and dusted.')).toMatchObject({ outcome: 'unknown', why: 'Done and dusted.' });
    expect(parseStop({ target: 'fixer' }, null)?.target).toEqual({ written: 'fixer', kind: 'session', project: null, name: 'fixer', id: null, agent: null });
    expect(parseStop({}, null)).toBeNull();
  });
});
