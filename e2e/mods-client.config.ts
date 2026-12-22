// The mod-client review's rig (docs/doperpowers/evidence/mods-client-review-2026-12/): one app, held open and driven over
// a local port by hand; no other group collects it.
import { defineConfig } from '@playwright/test';
import base from '../playwright.config';

export default defineConfig({ ...base, testDir: '.', testMatch: 'mods-client.rig.ts', testIgnore: [], workers: 1, retries: 0, reporter: 'line', outputDir: '/tmp/maws-mods-client-results' });
