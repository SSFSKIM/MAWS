// Bundles the loader page (page/main.jsx) with esbuild into dist/. The page is what the Whiteboard app's view would do
// at load: read the board's file map, expand or repair it in memory, hand it to Excalidraw, and expose results to judge.mjs.
import { build } from "esbuild";
await build({
  entryPoints: ["page/main.jsx"],
  bundle: true,
  format: "esm",
  outdir: "dist",
  jsx: "automatic",
  loader: { ".woff2": "file" },
  define: { "process.env.NODE_ENV": '"production"', "import.meta.env": "{}" },
  conditions: ["production"],
  logLevel: "warning",
});
console.log("built dist/");
