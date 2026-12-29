import { expect, type Locator } from '@playwright/test';
import { frameProof } from '../../../test/support/rw/paint';
import type { AppHost } from './app-host';
import type { DepthRequest, DepthReply } from '../../../test/support/rw/depth-paired';
import type { Observation } from '../../../test/support/rw/observation';
import type { NativeRoute } from '../../../test/support/rw/route';
import type { Cell } from '../../../test/support/rw/scenarios';
import type { Producer } from '../../../test/support/rw/x2';
import type { MawsLaunch } from '../launch';
import type { ProfileDaemon } from '../profile-daemon';
import type { RemoteScene } from '../remote-scene';

export class CapabilityMissing extends Error {}

export interface Native {
  cell: Cell;
  ordinal: number;
  barrier: string;
  scratch: string;
  cwd: string;
  project: string;
  session: string;
  scene: {
    member: string;
    silent?: RemoteScene['silent'];
    b: Pick<RemoteScene['b'],'ref'>;
    sminos: Pick<RemoteScene['sminos'],'list'>;
    org: Pick<RemoteScene['org'],'revokeClient'>;
  } | null;
  route: NativeRoute | null;
  producer: Producer;
  appHost?: AppHost;
  depth?(op:DepthRequest): Promise<DepthReply>;
  defer?(step:()=>Promise<unknown>):void;
  saySide?():Promise<void>; // a B switch's reader, which the page is asked for once its action is over
  diagnostics?(summary:{lagMs?:(number|null)[];normalized?:number;wire?:{audit:number;drain:number;allPipes:number};automaticWake?:boolean;reader?:'attached'|'detached';entered?:number;refused?:string}):void;
  localScene?: RemoteScene;
  localHost?: ProfileDaemon;
  host: Pick<ProfileDaemon,'request' | 'claudeConfigDir'>;
  readonly app: MawsLaunch;
  second(): Promise<MawsLaunch>;
  restart(beforeLaunch?: () => void | Promise<void>): Promise<MawsLaunch>;
  transition(): Promise<void>;
  cut(): void;
  restore(): void;
  dropReplies(): void;
  observe: Observation;
  stream: Observation[];
  recalibrate?(): Promise<void>;
  pressure(): Promise<void>;
}

// A resolved action or DOM insertion can precede presentation. Require the same
// element at the same visible position across two compositor opportunities.
// Both look about every frame. Playwright's own waits don't: after some 300 ms `waitFor` looks every 500 ms (an `expect`
// every 500, then 1000), and a time measured across one is late by up to that.
const looks = {intervals:[0,16,32],timeout:60_000};
export async function painted(locator:Locator) {
  await expect.poll(async () => await locator.isVisible() &&
    await locator.evaluate(frameProof,undefined,{timeout:1000}).catch(()=>false), {...looks,message:String(locator)+' is drawn'}).toBe(true);
}
export async function gone(locator:Locator) {
  await expect.poll(async () => !await locator.isVisible(), {...looks,message:String(locator)+' is gone'}).toBe(true);
}
