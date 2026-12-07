// Inline src/ into the single-file page GitHub Pages serves from the repo root.
// No dependencies. Output is deterministic so CI can check index.html is current.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = resolve(root, "src");
const outPath = resolve(root, "index.html");

const devBoot = [
  "async function boot() {",
  '  const response = await fetch("words.txt");',
  "  if (!response.ok) throw new Error(`Dictionary failed (${response.status})`);",
  "  const text = await response.text();",
  '  state.dict = new Set(text.split("\\n").filter(Boolean));',
  "  fit();",
  "  loaderEl.hidden = true;",
  '  const requested = params.get("mode");',
  '  if (requested === "relaxed" || requested === "classic" || params.get("seed")) {',
  '    beginMode(requested === "relaxed" ? "relaxed" : "classic");',
  "  } else {",
  "    showStart();",
  "  }",
  "}",
  "",
  "boot().catch((error) => {",
  "  loaderEl.hidden = false;",
  '  loaderEl.querySelector("p").textContent = "The dictionary didn\'t load. Serve this folder over http, then reload.";',
  "  console.error(error);",
  "});",
].join("\n");

const builtBoot = [
  "function boot() {",
  '  state.dict = new Set(LETTERFALL_WORD_TEXT.split("\\n").filter(Boolean));',
  "  fit();",
  "  loaderEl.hidden = true;",
  '  const requested = params.get("mode");',
  '  if (requested === "relaxed" || requested === "classic" || params.get("seed")) {',
  '    beginMode(requested === "relaxed" ? "relaxed" : "classic");',
  "  } else {",
  "    showStart();",
  "  }",
  "}",
  "",
  "try {",
  "  boot();",
  "} catch (error) {",
  "  loaderEl.hidden = false;",
  '  loaderEl.querySelector("p").textContent = "Letterfall couldn\'t start.";',
  "  console.error(error);",
  "}",
].join("\n");

function readSrc(path) {
  return readFileSync(resolve(srcDir, path), "utf8");
}

function inlineCss(css) {
  return css.replace(/url\("(\.\.\/fonts\/[^"]+)"\)/g, (_match, rel) => {
    const file = resolve(srcDir, "css", rel);
    const data = readFileSync(file).toString("base64");
    return `url("data:font/woff2;base64,${data}")`;
  });
}

function bundleJs() {
  const engine = readSrc("js/engine.js").replace(/^export /gm, "");
  if (!engine.endsWith("\n")) {
    throw new Error("src/js/engine.js must end with a newline");
  }

  let ui = readSrc("js/ui.js").replace(
    /^import \{[\s\S]*?\} from "\.\/engine\.js";\n\n/,
    "",
  );
  if (ui.startsWith("import ") || ui.includes('from "./engine.js"')) {
    throw new Error("Could not strip the engine import from src/js/ui.js");
  }
  if (!ui.includes(devBoot)) {
    throw new Error("src/js/ui.js dictionary boot no longer matches scripts/build.mjs");
  }
  ui = ui.replace(devBoot, builtBoot);

  const words = readSrc("words.txt").replace(/\n$/, "");
  return `const LETTERFALL_WORD_TEXT = ${JSON.stringify(words)};\n${engine}\n${ui}`;
}

export function buildHtml() {
  let html = readSrc("index.html");
  const css = inlineCss(readSrc("css/styles.css"));
  const styleLink = '  <link rel="stylesheet" href="css/styles.css">';
  const scriptTag = '  <script type="module" src="js/ui.js"></script>';
  if (!html.includes(styleLink) || !html.includes(scriptTag)) {
    throw new Error("src/index.html is missing the stylesheet link or module script");
  }
  html = html.replace(styleLink, `  <style>\n${css}\n  </style>`);
  html = html.replace(scriptTag, `  <script>\n${bundleJs()}\n  </script>`);
  if (html.includes("css/styles.css") || html.includes('src="js/ui.js"') || html.includes('fetch("words.txt")')) {
    throw new Error("Build left an external asset reference in the page");
  }
  return html;
}

const check = process.argv.includes("--check");
const html = buildHtml();

if (check) {
  let current = "";
  try {
    current = readFileSync(outPath, "utf8");
  } catch {
    console.error("index.html is missing. Run npm run build.");
    process.exit(1);
  }
  if (current !== html) {
    console.error("index.html is out of date. Run npm run build and commit the result.");
    process.exit(1);
  }
  console.log("index.html matches the build.");
} else {
  writeFileSync(outPath, html);
  console.log(`Wrote ${outPath} (${html.length} bytes)`);
}
