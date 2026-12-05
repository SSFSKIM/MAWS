// Renders Fleet's app icon's PNGs (public/icons/) from its one source, public/icons/icon.svg, in Playwright's Chromium:
// iOS takes only a PNG for its Home Screen icon (`apple-touch-icon`, 180 px), and the manifest names 192 and 512 px ones,
// the 512 also as the maskable icon (the source keeps its mark inside the safe zone). Run by hand after changing the SVG
// (`node apps/fleet-web/scripts/icons.mjs`); the PNGs are committed, as desk-web's are (apps/desk-web/scripts/icons.mjs).
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const RENDERED = [
  [180, 'apple-touch-icon.png'],
  [192, 'icon-192.png'],
  [512, 'icon-512.png'],
];

const icons = join(import.meta.dirname, '..', 'public', 'icons');
const svg = readFileSync(join(icons, 'icon.svg'), 'utf8');
const browser = await chromium.launch();
try {
  for (const [size, name] of RENDERED) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await page.setContent(`<!doctype html><style>html,body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
    await page.screenshot({ path: join(icons, name), omitBackground: false });
    await page.close();
    console.log(`rendered ${name} (${size} px)`);
  }
} finally {
  await browser.close();
}
