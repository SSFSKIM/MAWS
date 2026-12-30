// What the endpoint and a device list of themselves, held to what a build from before `moreCapabilities` reads: 64
// names, the first ones.
import { CAPABILITIES_MAX } from 'org-protocol';
import { describe, expect, it } from 'vitest';
import { DEVICE_CAPABILITIES } from '../main/machines/remote/capabilities';
import { ENDPOINT_CAPABILITIES, FIRST_CAPABILITIES } from './capabilities';

describe('the endpoint’s capabilities', () => {
  it('keep the names an older app knows closed and first: a new one goes to LATER_CAPABILITIES', () => {
    expect(FIRST_CAPABILITIES).toHaveLength(62);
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
