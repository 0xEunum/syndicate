// Builds the litepaper PDF: typesets the formulas in litepaper.html with KaTeX, then prints it with Edge.
// Usage (in docs/litepaper): npm install && npm run build
//   EDGE_PATH=... to point at Edge or Chrome if it isn't in the default Windows location.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import katex from "katex";
import puppeteer from "puppeteer-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const source = path.join(here, "litepaper.html");
const rendered = path.join(here, "litepaper.rendered.html");
const out = path.resolve(here, "../../frontend/public/syndicate-hook-litepaper.pdf");
const browser =
  process.env.EDGE_PATH ??
  ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"].find((p) =>
    fs.existsSync(p),
  );
if (!browser) throw new Error("Set EDGE_PATH to an Edge or Chrome executable.");

// $$…$$ → display math, \(…\) → inline math.
let html = fs.readFileSync(source, "utf8");
const tex = (src, displayMode) => katex.renderToString(src.trim(), { displayMode, throwOnError: true, output: "html" });
html = html.replace(/\$\$([\s\S]+?)\$\$/g, (_, s) => tex(s, true));
html = html.replace(/\\\(([\s\S]+?)\\\)/g, (_, s) => tex(s, false));
// KaTeX's stylesheet, with its font URLs pointing into node_modules.
const katexDir = path.join(here, "node_modules/katex/dist");
const katexCss = fs
  .readFileSync(path.join(katexDir, "katex.min.css"), "utf8")
  .replace(/url\(fonts\//g, `url(${pathToFileURL(path.join(katexDir, "fonts")).href}/`);
html = html.replace("</head>", `<style>${katexCss}</style></head>`);
fs.writeFileSync(rendered, html);

const b = await puppeteer.launch({ executablePath: browser, headless: true });
const page = await b.newPage();
await page.goto(pathToFileURL(rendered).href, { waitUntil: "networkidle0" });
await page.evaluateHandle("document.fonts.ready");
await page.pdf({
  path: out,
  format: "A4",
  printBackground: true,
  displayHeaderFooter: true,
  headerTemplate: "<span></span>",
  footerTemplate: `<div style="width:100%;font-family:Arial,sans-serif;font-size:7.5px;color:#8a8290;padding:0 17mm;display:flex;justify-content:space-between">
      <span>Syndicate Hook · Litepaper v1.0</span><span class="pageNumber"></span></div>`,
  preferCSSPageSize: true,
  tagged: true,
  outline: true,
});
await b.close();
console.log(`Wrote ${path.relative(process.cwd(), out)} (${(fs.statSync(out).size / 1024).toFixed(0)} KB)`);
