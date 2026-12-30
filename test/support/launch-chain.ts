// The only boundary between the node and renderer projects in launch-chain.test.ts.
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';

export type Input = 'batch' | 'big' | 'packed' | 'long' | 'rewind' | 'retract' | 'exit' | 'send' | 'complete';
export type Fault = 'fail' | 'late' | 'repeat';
export interface LaunchChain {
  bridge: PreloadBridge;
  id: AppSessionId;
  launch: string;
  build: string;
  events: SessionEvent[];
  transcript: SessionEvent[];
  sides: SessionEvent[];
  start(long: boolean): Promise<void>;
  write(input: Input): void;
  restart(kind: 'same' | 'changed' | 'older' | 'mawsd' | 'next', long?: boolean, whileReserved?: () => Promise<void>): Promise<void>;
  readonly journalReads: number;
  cut(): void;
  back(channel: boolean): void;
  /** Wire faults are one-shot. A late reply stays on the wire until release. */
  fault(name: string, kind: Fault): void;
  seam(tries: number, fail: boolean): void;
  release(): void;
  readonly pending: string[];
  io(): Promise<void>;
  readonly reads: string[];
  close(): Promise<void>;
}
export type MakeChain = (remote: boolean, seed: number) => LaunchChain;
