// node judge.mjs <boardDir> [<boardDir> ...]: open each board under the loaders of its variant (a board directory's
// name starts with A- or B-), save the export as shots/<board>.<mode>.png and the checks as results/<board>.<mode>.json.
import fs from "node:fs";
import path from "node:path";
import { ROOT, startServer, launch, openBoard, savePng } from "./lib.mjs";

const dirs = process.argv.slice(2);
const { server, url } = await startServer();
const browser = await launch();
fs.mkdirSync(path.join(ROOT, "results"), { recursive: true });
for (const dir of dirs) {
  const name = path.basename(dir);
  const modes = name.startsWith("A-") ? ["A-raw", "A-repair"] : ["B"];
  for (const mode of modes) {
    const t0 = Date.now();
    const { context, page, result } = await openBoard(browser, url, dir, mode);
    if (!result.fatal) await savePng(page, path.join(ROOT, "shots", `${name}.${mode}.png`));
    result.ms = Date.now() - t0;
    fs.writeFileSync(path.join(ROOT, "results", `${name}.${mode}.json`), JSON.stringify(result, null, 2));
    const c = result.checks?.counts ?? {};
    const bad = Object.entries(c).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join(" ");
    console.log(`${name} ${mode}: files=${result.fileCount} scene=${result.sceneCount} dropped=${result.dropped?.length} errors=${result.errors?.length} repairs=${result.repairs?.length} blocked=${result.blocked.length} ${result.fatal ? "FATAL " + result.fatal.slice(0, 200) : bad || "clean"}`);
    await context.close();
  }
}
await browser.close();
server.close();
