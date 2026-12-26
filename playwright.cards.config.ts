import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// Only the on-demand picture journey. Neither the default suite nor an e2e group collects *.rig.ts.
export default defineConfig({ ...base, testMatch: 'cards-shots.rig.ts', testIgnore: [], reporter: 'list', retries: 0, timeout: 900_000, expect: { timeout: 30_000 } });
