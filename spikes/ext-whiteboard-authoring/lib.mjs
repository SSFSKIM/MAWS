// Shared harness: a local static server (the page, Excalidraw's own fonts from npm, a board's file map) and a headless
// Chromium that opens a board in the loader page. No request leaves localhost: anything else is aborted and recorded.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

export const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.join(ROOT, "node_modules/@excalidraw/excalidraw/dist/prod");
const TYPES = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".woff2": "font/woff2", ".json": "application/json" };

export function readBoard(dir) {
  const abs = path.resolve(ROOT, dir);
  const files = {};
  const el = path.join(abs, "elements");
  if (fs.existsSync(el)) for (const f of fs.readdirSync(el).sort()) files[`elements/${f}`] = fs.readFileSync(path.join(el, f), "utf8");
  return files;
}

export function startServer() {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    const send = (file) => { if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); } res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" }); fs.createReadStream(file).pipe(res); };
    if (u.pathname === "/") return send(path.join(ROOT, "page/index.html"));
    if (u.pathname.startsWith("/dist/")) return send(path.join(ROOT, u.pathname));
    if (u.pathname.startsWith("/assets/")) return send(path.join(ASSETS, u.pathname.slice(8)));
    if (u.pathname === "/board") {
      const dir = u.searchParams.get("dir");
      if (!path.resolve(ROOT, dir).startsWith(ROOT)) { res.writeHead(403); return res.end(); }
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ files: readBoard(dir) }));
    }
    res.writeHead(404); res.end();
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ server, url: `http://127.0.0.1:${server.address().port}` })));
}

export async function launch() {
  // The headless shell already in Playwright's cache (no browser download); its revision is newer than the one
  // playwright-core 1.63 names, and the protocol is compatible.
  const exe = path.join(process.env.HOME, "Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell");
  return chromium.launch({ headless: true, executablePath: fs.existsSync(exe) ? exe : undefined });
}

export async function openBoard(browser, base, dir, mode, { width = 1600, height = 1000 } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const blocked = [];
  const consoleErrors = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 300)); });
  page.on("pageerror", (e) => consoleErrors.push(String(e).slice(0, 300)));
  await page.route("**/*", (route) => { const u = route.request().url(); if (u.startsWith(base)) return route.continue(); blocked.push(u); return route.abort(); });
  await page.goto(`${base}/?board=${encodeURIComponent(dir)}&mode=${mode}`);
  const result = await page.evaluate(() => window.__wb.ready);
  return { context, page, result: { ...result, blocked, consoleErrors } };
}

// The view as a person sees it, fitted to the content. (exportToCanvas at scale 2 misplaces the mask under arrow
// labels in 0.18.1, so the export is not used for judging.)
export async function savePng(page, file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await page.waitForTimeout(300);
  await page.screenshot({ path: file });
}
