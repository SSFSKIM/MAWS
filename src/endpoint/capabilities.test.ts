// What the endpoint and a device list of themselves, held to what a build from before `moreCapabilities` reads: 64
// names, the first ones.
import { CAPABILITIES_MAX } from 'org-protocol';
import { describe, expect, it } from 'vitest';
import { DEVICE_CAPABILITIES } from '../main/machines/remote/capabilities';
import { ENDPOINT_CAPABILITIES, FIRST_CAPABILITIES } from './capabilities';

/** The names an app from before `moreCapabilities` may know, written out: a rename or a swap would cost it one as an addition would. */
const CLOSED = `
  agent-scope artifact-undelete artifacts asset-holds attempt browser-screencast bytes call-session channel
  client-port engine-models events-budget executor.machine executor.pty-host fates feeds first-answer folder-terminals
  folders folders.git folders.start folders.trust folders.write git-reads ledger-names light-opening
  machine-restart machine-says outside-files paced places places.ended places.find pong-clock pressed-wakes project-acts read-open
  ready-mark removal request-bound-answer results run-acts save-parts search-ended search-places send-now
  session-acts sheet sheet-cards spawn-home speculative-acquire stated store-question store-task streams
  summaries terminal-media terminal-records terminal-requests terminal-tools turn-bound-stop upload-blocks
  waited-sends whose-session
`.trim().split(/\s+/).map((name) => `rl2.${name}`);

describe('the endpoint’s capabilities', () => {
  it('keep the names an older app knows closed and first: a new one goes to LATER_CAPABILITIES', () => {
    expect([...FIRST_CAPABILITIES].sort()).toEqual(CLOSED);
    expect(FIRST_CAPABILITIES.length).toBeLessThanOrEqual(CAPABILITIES_MAX);
    expect(ENDPOINT_CAPABILITIES.slice(0, FIRST_CAPABILITIES.length)).toEqual(FIRST_CAPABILITIES);
  });

  it('name each thing once', () => {
    expect(new Set(ENDPOINT_CAPABILITIES).size).toBe(ENDPOINT_CAPABILITIES.length);
  });
});

it('a device lists no more than an older endpoint reads: past that, close its older names as the endpoint’s are', () => {
  expect(DEVICE_CAPABILITIES.length).toBeLessThanOrEqual(CAPABILITIES_MAX);
});
