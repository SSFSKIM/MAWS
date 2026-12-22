// `gh` as a child process of the pull requests' service, answered by the stand-in GitHub in this process: what a suite
// hands `Gh` for its `spawn`. Every call is kept with its arguments and its input.
import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import type { SpawnFn } from '../../src/main/pulls/run';
import { answer, type FakeAnswer, type FakeState } from './fake-github';

export interface GhCall { argv: readonly string[]; input: string; env: Record<string, string>; operation: string }
const operationOf = (argv: readonly string[], input: string): string => {
  if (argv[1] !== 'graphql') return argv.at(-1)!;
  const { query } = JSON.parse(input) as { query: string };
  return /^query (\w+)/.exec(query)?.[1] ?? /\{ (\w+)\(input/.exec(query)![1]!;
};

export function ghChild(state: FakeState, over: (call: GhCall) => FakeAnswer | null = () => null) {
  const calls: GhCall[] = [];
  let pid = 100;
  const spawn: SpawnFn = (_program, argv, { env }) => {
    const child = Object.assign(new EventEmitter(), { pid: ++pid, stdout: new EventEmitter(), stderr: new EventEmitter() });
    const stdin = Object.assign(new EventEmitter(), {
      end: (input: string) => {
        const call = { argv, input, env, operation: operationOf(argv, input) };
        calls.push(call);
        const said = over(call) ?? answer(state, argv, input);
        setImmediate(() => {
          child.stdout.emit('data', Buffer.from(said.stdout));
          child.stderr.emit('data', Buffer.from(said.stderr));
          child.emit('close', said.code);
        });
      },
    });
    return Object.assign(child, { stdin }) as unknown as ChildProcess;
  };
  return { calls, spawn, kill: () => {}, operations: () => calls.map(({ operation }) => operation) };
}
