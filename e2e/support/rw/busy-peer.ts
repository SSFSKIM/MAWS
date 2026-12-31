// RW10's writer uses a second, real endpoint. The receiver is the very same
// daemon serving A's terminal sessions, not a parallel two-machine scene.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect } from '@playwright/test';
import { REPO_ROOT } from '../launch';
import { q, type Ground } from '../remote-folder';
import { Machine, until, type Add } from './life-machine';
import type { TwoMachines } from './two-machines';

export async function writer(stage: TwoMachines, ground: Ground, add: Add, source: string) {
  const { b, producer: { cwd, project } } = stage;
  const jobs = join(dirname(cwd), 'jobs');
  const at = (name: string) => ground.read(join(jobs, name));
  const here = await Machine.enroll(stage.scratch, stage.scene.org, 'writer', process.env.RW_PRODUCT_ROOT ?? REPO_ROOT, add);
  const policy = ['daemon', 'policy', '--ceiling', 'auto', '--peer-rpc', 'on'];
  await here.ask(policy);
  const cli = (args: string, input = '') => ground.sh(`cd ${q(cwd)}
    printf %s ${q(input)} | env -i PATH=/usr/bin:/bin HOME=${q(dirname(cwd))} SMINOS_HOME=${q(b.sminosHome)} \
      CLAUDE_CONFIG_DIR=${q(b.claudeConfigDir)} MAWS_USER_DATA=${q(b.userData)} DAEMON_HOST=B \
      python3 -B ${q(join(source, 'sminos/skills/sminos/scripts/sminos.py'))} ${args}`);
  cli(policy.join(' '));
  writeFileSync(join(here.cwd, '.smns'), ground.read(join(cwd, '.smns'))!);
  await here.up(process.env.RW_SMINOS_ROOT!);
  const caller = await here.writer(add);
  const ask = (...args: string[]) => here.ask(args, caller).catch((error: { stdout?: string; stderr?: string }) => {
    console.log('RW_BUSY peer failed', args[0], error.stdout?.slice(-700), error.stderr?.slice(-700), at('helper.err')?.slice(-700));
    throw error;
  });
  await until('the writer can spawn on B in this checkout', async () => {
    const { hosts } = JSON.parse(await ask('env', '--json')) as { hosts: { ref: string; start: boolean; online: boolean; checkouts: { id: string; path: string }[] }[] };
    return hosts.some(h => h.ref === b.ref && h.online && h.start && h.checkouts.some(c => c.id === project && c.path === cwd));
  });
  await stage.scene.orgMoved();
  const spawn = async (alias: string, task: string) => {
    const result = JSON.parse(await ask('spawn', '--thread', '--within', '100', '--host', 'B', '--cwd', cwd, '--alias', alias, task));
    expect(result).toMatchObject({ outcome: 'started', machine: 'B', project, cwd, alias });
    await ask('thread-ack', result.request);
    return result as { session: string; address: string; request: string };
  };
  return async (mark: (name: string, at: number) => void) => {
    const from = performance.now();
    const seat = await spawn('reader', 'Check the new report.');
    const { session, address } = seat;
    const processOf = () => at('owned/' + session)?.split(' ')[0];
    const pid = processOf();
    expect(Number(pid)).toBeGreaterThan(1);
    expect(at('ready/' + pid + '.inbox')).not.toBeNull();
    const transcript = join(b.claudeConfigDir, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), session + '.jsonl');
    const count = (message: string) => (ground.read(transcript) ?? '').split('\n').filter(line => line.includes(message) && JSON.parse(line).type === 'user').length;
    await until('the spawn reached the requested process', () => count('Check the new report.') === 1);
    mark('peer spawn → inbox and entry', from);
    // X2's peer() would put a second, independently living bridge on the
    // job. Here its real holder and inbox must go away together at Stop.
    cli('record', JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', session_id: session, transcript_path: transcript, cwd }));
    const hold = q(join(jobs, 'process-gate'));
    ground.sh('touch ' + hold);
    let done = false;
    const waiting = () => at('launches')?.trim() === '2' && !done;
    const beside = spawn('other', 'hold-another-call').catch((error: unknown) => error).finally(() => { done = true; });
    try {
      await until('second launch in progress', waiting, 20_000);
      const text = 'Check the projections too.';
      const start = performance.now();
      const receipt = JSON.parse(await ask('say', '--to', address, '--json', text));
      await until('the peer received the message', () => count(text) === 1);
      mark('peer mail → entry', start);
      await until('entry reported back to the sender', async () => {
        const status = JSON.parse(await ask('fate', 'workstation/' + receipt.recorded[0].ref, '--json'));
        return status.messages.some((m: { to: { alias: string; step: string }[] }) => m.to.some(r => r.alias === 'reader' && r.step === 'entered'));
      });
      const stop = performance.now();
      await ask('stop-thread', '--mode', 'halt', address);
      await until('that holder stopped', () => !processOf() && !ground.read(join(b.claudeConfigDir, 'sessions', pid + '.json')));
      mark('peer Stop → holder gone', stop);
      expect(waiting(), 'both operations finished beside a separate held launch').toBe(true);
      expect(count(text)).toBe(1);
    } finally {
      ground.sh('rm -f ' + hold);
      await beside;
    }
    const other = await beside;
    if (other instanceof Error) throw other;
    expect(other).toMatchObject({ session: expect.not.stringMatching(new RegExp(session)) });
    const ledger = JSON.parse(ground.read(join(b.sminosHome, 'daemon/rpcs.json'))!);
    const calls = Object.values<{ peer: string; rpc: string; outcome: { state: string } }>(ledger)
      .filter(entry => entry.peer === here.ref).map(entry => [entry.rpc, entry.outcome?.state]).sort();
    expect(calls).toEqual([['peer.spawn', 'done'], ['peer.spawn', 'done'], ['peer.stop', 'done']]);
    expect(at('launches')?.trim()).toBe('2');
  };
}
