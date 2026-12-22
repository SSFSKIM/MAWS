// vitest's global setup: bundles the hub's suites' Worker (desk-hub's own helper) and Fleet Web's two Workers once per
// run, for the suites to load into one Miniflare (site.ts).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';
import { bundleHub } from '../../../desk-hub/test/support/bundle';
import { bundleFleet, type FleetScripts } from './site';

declare module 'vitest' {
  export interface ProvidedContext {
    fleetScripts: FleetScripts;
  }
}

export default async function setup(project: TestProject) {
  const dir = mkdtempSync(join(tmpdir(), 'fleet-web-test-'));
  project.provide('hubScript', await bundleHub(join(dir, 'hub.js')));
  project.provide('fleetScripts', await bundleFleet(dir));
  return () => rmSync(dir, { recursive: true, force: true });
}
