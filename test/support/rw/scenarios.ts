// RW0 / X1. Order is wire order, not the order in which a runner should schedule work.
// bytes: minimum *logical* result at the priced paint, never the observed wire cost.
export const version = 'rw-x1.1';
export const attempts = 40;
export const streamMarkers = Array.from({ length: 10 }, (_, i) => 1000 + i * 360);
export const maxCalibrationAge = 60_000;
export const deadline = 60_000; // ms per attempt, including the observation after a cut
export const paths = ['local', 'signed-out', ...['macos', 'linux'].flatMap(os =>
  ['direct', 'relay'].flatMap(route => ['quick', 'impaired'].map(profile => [os, route, profile].join('/'))))];
// X1's quick and impaired routes: added each way on the selected carrier, on top of whatever latency it has.
export const addedMs = { quick: 20, impaired: 100 };
export const roundTripMs = (path: string) => 2 * addedMs[path.endsWith('/impaired') ? 'impaired' : 'quick'];

export type Owner = 'A' | 'B' | 'folder' | 'machine' | 'peer';
export interface Scene {
  id: string;
  owner: Owner;
  start: string;
  marks: string[];
  effect: string;
  bytes: number;
  signedOut?: boolean;
  quiet?: string;
  newCapability?: boolean;
  confirmation?: boolean;
}

export const catalog: Scene[] = [];
function group(owner: Owner) {
  return (name: string, start: string, marks: string, effect = 'observed', bytes = 0,
    options: Partial<Pick<Scene, 'signedOut' | 'quiet' | 'newCapability' | 'confirmation'>> = {}) =>
    catalog.push({ id: owner + '/' + name, owner, start, marks: marks.split(' '), effect, bytes, ...options });
}

const local = { signedOut: true };
const text = 8192;
for (const owner of ['A', 'B'] as const) {
  const add = group(owner);
  add('launch', 'launch', 'window readable current', 'observed', text, local);
  add('reopen', 'launch', 'window recent current', 'observed', text, { newCapability: true });
  add('switch', 'select', 'warm current', 'observed', text, local);
  add('reattach', 'select-detached', 'readable current', 'observed', text);
  for (const size of ['small', 'long']) add('cold-' + size, 'select', 'cold', 'observed', text, local);
  add('older', 'scroll', 'page', 'observed', text);
  add('search', 'submit', 'hit', 'observed', 256);
  add('child', 'expand', 'child', 'observed', 1024);
  add('stream', 'emit', 'latest', 'observed', 16, local);
  add('notice', 'request', 'attention', 'pending', 256, local);
  add('settle', 'other-answer', 'removed', 'settled');
  add('wake-attention', 'restore', 'coverage', 'pending', 256);
  add('short-drop', 'restore', 'controllable', 'observed', text);
  add('long-drop', 'restore', 'readable current page', 'observed', text);
  for (const [name, effect] of [['send', 'entered'], ['steer', 'steered'], ['answer', 'settled'], ['stop', 'interrupted']]) {
    const marks = 'feedback receipt displayed';
    add(name, 'press', marks, effect, 0, { ...local, confirmation: name === 'answer' });
    add(name + '-bulk', 'press', marks, effect, 0, { quiet: owner + '/' + name, confirmation: name === 'answer' });
  }
  const lifecycle = { newCapability: owner === 'A' };
  add('release', 'idle-expiry', 'displayed', 'released', 0, lifecycle);
  add('first-wake', 'press', 'feedback displayed', 'entered', 0, lifecycle);
  add('resume-send', 'confirm-resume', 'feedback displayed', 'entered', 0, { newCapability: true });
  add('lost-reply', 'press', 'feedback recovering displayed', 'entered');
  add('cut-before', 'press', 'feedback draft', 'not-sent');
  add('queued', 'queue', 'feedback queued displayed', 'entered', 0, { newCapability: true });
  add('queue-race', 'queue', 'feedback queued review', 'held', 0, { newCapability: true });
  add('draft-race', 'restore', 'conflict', 'preserved');
  add('old-peer', 'press', 'feedback unavailable', 'refused');
  add('upgrade', 'restore', 'current', 'observed', text);
  add('rollback', 'restore', 'current', 'observed', text);
  add('revoked', 'restore', 'denied', 'refused');
}

const add = group('machine');
add('pair', 'enroll', 'verified', 'paired');
add('repair', 'repair', 'verified', 'repaired');
add('re-enroll', 'enroll', 'verified', 'replaced');
add('restart', 'launch', 'window projects ready', 'observed', 1024);
add('silent', 'launch', 'window projects missing', 'observed', 1024);
add('upload', 'attach', 'transferred', 'stored', 8 * 1024 * 1024);

for (const owner of ['folder', 'A', 'B'] as const) {
  const tool = group(owner);
  const options = owner === 'folder' ? { newCapability: true } : local;
  tool('browse', 'open', 'tree', 'observed', 4096, options);
  tool('file', 'open', 'file', 'observed', 4096, options);
  tool('diff', 'open', 'diff', 'observed', 4096, options);
  tool('save', 'save', 'saved', 'written', 0, options);
  tool('save-race', 'save', 'conflict', 'preserved', 0, options);
  tool('watch', 'change', 'updated', 'observed', 256, options);
  tool('terminal', 'key', 'echo', 'echoed', 1, options);
  tool('terminal-bulk', 'key', 'echo', 'echoed', 1, { quiet: owner + '/terminal', ...options });
  tool('preview', 'open', 'frame', 'observed', 32768, options);
  tool('preview-input', 'press', 'updated-frame', 'applied', 32768, options);
}
group('B')('browser', 'open', 'frame', 'observed', 32768);
group('B')('browser-input', 'press', 'updated-frame', 'applied', 32768);
group('folder')('chat', 'create', 'opened', 'started', 0, { newCapability: true });
const peer = group('peer');
peer('discover', 'presence-change', 'found', 'observed', 256);
peer('spawn', 'invoke', 'reported', 'started');
peer('open', 'select-spawned', 'cold', 'observed', text);
peer('deliver', 'invoke', 'submitted entered answered', 'answered');
peer('held', 'invoke', 'held', 'held');
peer('wake', 'invoke', 'reported', 'entered');
peer('stop', 'invoke', 'reported', 'stopped');
peer('retire', 'invoke', 'reported', 'retired');
peer('busy-stop', 'invoke', 'reported', 'stopped');
peer('busy-query', 'invoke', 'found', 'observed', 256);
peer('lost-reply', 'invoke', 'recovering reported', 'entered');


// A protocol is a *workload*, not necessarily a route through the current product.
// The local control invokes the corresponding authority on this Mac, never a peer RPC to self.
const tools = new Set(['browse', 'file', 'diff', 'save', 'save-race', 'watch', 'terminal', 'terminal-bulk']);
const safety = new Set(['upgrade', 'rollback', 'revoked', 'draft-race', 'save-race', 'queue-race', 'cut-before']);
const stress = new Set(['cold-long', 'cold-small', 'short-drop', 'long-drop', 'reopen', 'switch', 'stream', 'notice',
  'wake-attention', 'terminal', 'send', 'steer', 'answer', 'stop', 'lost-reply', 'busy-stop', 'busy-query']);
const analogues: Record<string, string> = {
  pair: 'register-local-account', repair: 'restart-local-service', 're-enroll': 'replace-local-account',
  'short-drop': 'resume-local-reader', 'long-drop': 'replace-local-reader', 'wake-attention': 'resume-local-feed',
  'lost-reply': 'query-local-claim', silent: 'local-projects', 'old-peer': 'reject-local-command',
  'cut-before': 'withdraw-local-command', queued: 'release-local-queue', 'queue-race': 'hold-local-queue',
};

export function protocolOf(scene: Scene) {
  const name = scene.id.split('/')[1];
  if (name === 'preview' || name === 'preview-input') return 'forward';
  if (name === 'browser' || name === 'browser-input') return 'agent-browser';
  if (scene.id === 'peer/open') return 'terminal-session';
  if (scene.id === 'peer/discover') return 'presence';
  if (scene.owner === 'peer') return ['deliver', 'held', 'wake', 'lost-reply'].includes(name) ? 'project-log' : 'peer-rpc';
  if (scene.owner === 'folder' || tools.has(name)) return 'workspace';
  return { A: 'terminal-session', B: 'app-session', machine: 'machine' }[scene.owner];
}

const firstProof = new Set(['launch', 'switch', 'reopen', 'cold-long', 'cold-small', 'reattach', 'notice', 'settle',
  'wake-attention', 'send', 'steer', 'answer', 'stop', 'stream', 'short-drop', 'long-drop', 'lost-reply', 'cut-before',
  'release', 'first-wake', 'resume-send', 'queued', 'queue-race', 'draft-race', 'old-peer', 'terminal']);

export const roster = catalog.flatMap(scene => {
  const name = scene.id.split('/')[1];
  const protocol = protocolOf(scene);
  const proof = (scene.owner === 'A' || scene.owner === 'B') ? firstProof.has(name.replace(/-bulk$/, ''))
    : scene.owner === 'machine' && ['silent', 'upload'].includes(name);
  const count = safety.has(name) ? 2 : attempts;
  const control = scene.id === 'peer/open' ? 'open-local-peer'
    : analogues[name] ?? (scene.owner === 'peer' ? 'local-daemon-' + name : 'same-operation');
  const remoteOnly = scene.owner === 'A' &&
    (['search', 'draft-race'].includes(name) || (tools.has(name) && !name.startsWith('terminal')));
  return paths.filter(path => {
    if (path === 'signed-out') return scene.signedOut;
    if (scene.owner === 'peer' && scene.id !== 'peer/open' && path.includes('/direct/')) return false;
    return !path.endsWith('impaired') || stress.has(name.replace(/-bulk$/, ''));
  }).map(path => ({
    key: scene.id + ':' + path, path, scene, protocol, control, count, proof,
    absenceEligible: !!scene.newCapability || (remoteOnly && path.includes('/')),
    sender: scene.owner === 'peer' && scene.id !== 'peer/open' ? 'peer' : 'mac',
  }));
});
export type Cell = typeof roster[number];

// The small baseline (owner ruling 2026-12-22): these cells at half the attempts. RW3 and RW8 measured them on one Mac,
// and the two-Mac check takes the same ones.
const smallAttempts = 20;
const smallJourneys = ['cold-long', 'switch', 'send', 'stop', 'short-drop'];
export const smallRoster: Cell[] = roster.filter(({ scene, path }) => (scene.owner === 'A' || scene.owner === 'B') &&
  smallJourneys.includes(scene.id.split('/')[1]) && ['macos/direct/quick', 'macos/relay/quick'].includes(path))
  .map(cell => ({ ...cell, count: smallAttempts }));

// One attempt of every cell per round. The producer alternates and the route changes every other slot;
// rotating the four pairs (mod 4) and the five journeys (mod 5) together puts each cell at each of the
// round's 20 places exactly once over the 20 rounds, so drift on a machine is shared by every cell.
export function smallSchedule() {
  const journeys=[...new Set(smallRoster.map(c=>c.scene.id.split('/')[1]))];
  const pairs=[['A','direct'],['B','relay'],['A','relay'],['B','direct']];
  const turn=<T,>(list:T[],by:number)=>list.map((_,i)=>list[(i+by)%list.length]);
  return Array.from({length:smallAttempts},(_,ordinal)=>turn(journeys,ordinal).flatMap(name=>
    turn(pairs,ordinal).map(([owner,route])=>({key:`${owner}/${name}:macos/${route}/quick`,ordinal})))).flat();
}
