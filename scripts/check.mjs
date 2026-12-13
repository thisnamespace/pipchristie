// Checks the site the way a visitor would see it: starts the real server,
// visits every page on a desktop and a phone-sized screen, and fails on an
// accessibility problem, a broken internal link, a missing file or a console
// error. It does this twice: once for the full site, and once in holding mode
// (SERVE_CONFIG=serve.holding.json), where Home, About and Writing show the
// holding page. It also checks that each page names its canonical address and
// that the sitemap lists the right pages for the mode.
//
// Last, in each mode it runs `npm run build` and compares dist/, the folder a
// static host serves, with what the server just sent: every file must hold the
// same bytes, and dist/_headers must give each one the same headers. So the
// site behaves the same whichever way it is hosted. Run with `npm run check`.
import { execFileSync, spawn } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { AxeBuilder } from "@axe-core/playwright";

const PAGES = ["/", "/about", "/writing"];
const SCREENS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844 },
];
const SITE = "https://pipchristie.com";
const MODES = [
  {
    name: "full site",
    port: 4321,
    env: {},
    expect: { "/": "Words for a more equal world" },
    canonical: (path) => SITE + path,
    sitemap: PAGES,
  },
  {
    name: "holding",
    port: 4322,
    env: { SERVE_CONFIG: "serve.holding.json" },
    expect: { "/": "Something new is brewing", "/about": "Something new is brewing" },
    // About and Writing show the holding page, so they all point at the homepage.
    canonical: () => `${SITE}/`,
    sitemap: ["/"],
  },
];

const problems = [];
const report = (where, what) => problems.push(`${where}: ${what}`);

async function startServer(port, env) {
  // detached puts npm and serve in one process group, so both stop together.
  const server = spawn("npm", ["start"], {
    env: { ...process.env, ...env, PORT: String(port) },
    stdio: "ignore",
    detached: true,
  });
  const stop = () => process.kill(-server.pid);
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`http://localhost:${port}/`)).ok) return stop;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  stop();
  throw new Error(`The server did not start on port ${port}`);
}

/** The address a file in dist/ is reached at: index.html is "/" and about.html is "/about". */
const addressFor = (file) => (file === "/index.html" ? "/" : file.replace(/\.html$/, ""));

/**
 * Reads dist/_headers the way Railway does: the first block whose address
 * matches is used and no other, and an address ending in * matches anything
 * that starts with the part before it.
 */
function readHeaderRules(text) {
  const rules = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    if (!line.startsWith(" ")) {
      rules.push({ address: line.trim(), headers: new Map() });
    } else {
      const colon = line.indexOf(":");
      rules.at(-1).headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
    }
  }
  const matches = (rule, file) =>
    rule.address.endsWith("*") ? file.startsWith(rule.address.slice(0, -1)) : rule.address === file;
  return (file) => rules.find((rule) => matches(rule, file))?.headers ?? new Map();
}

/** Builds dist/ for this mode and compares it with the running server. Returns how many files it compared. */
async function checkStaticBuild(mode, base) {
  const where = `${mode.name} static build`;
  execFileSync("node", ["scripts/build.mjs"], { env: { ...process.env, ...mode.env }, stdio: "ignore" });
  const dist = path.resolve("dist");
  const files = (await readdir(dist, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => `/${path.relative(dist, path.join(entry.parentPath, entry.name)).split(path.sep).join("/")}`)
    .filter((file) => file !== "/_headers");
  const headersFor = readHeaderRules(await readFile(path.join(dist, "_headers"), "utf8"));
  // Every header the server's settings name is compared, including one dist/_headers left out.
  const settings = JSON.parse(await readFile(mode.env.SERVE_CONFIG ?? "serve.json", "utf8"));
  const names = new Set(settings.headers.flatMap((rule) => rule.headers.map((header) => header.key.toLowerCase())));

  // The loop below starts from the files in dist/, so it cannot see one that is missing.
  for (const address of [...PAGES, "/sitemap.xml", "/robots.txt"]) {
    const file = address === "/" ? "/index.html" : path.extname(address) ? address : `${address}.html`;
    if (!files.includes(file)) report(where, `dist${file} is missing, so ${address} would not be found`);
  }

  for (const file of files) {
    const res = await fetch(base + addressFor(file));
    const served = Buffer.from(await res.arrayBuffer());
    if (!res.ok) {
      report(where, `the server returned ${res.status} for ${addressFor(file)}`);
    } else if (!served.equals(await readFile(path.join(dist, file)))) {
      report(where, `dist${file} is not what the server sends for ${addressFor(file)}`);
    }
    const wanted = headersFor(file);
    for (const name of names) {
      const sent = res.headers.get(name);
      if (sent !== (wanted.get(name) ?? null)) {
        report(where, `${file}: the server sends ${name}: ${sent}, dist/_headers gives ${wanted.get(name) ?? "nothing"}`);
      }
    }
  }

  // A static host shows 404.html for an address it has no file for.
  const missing = await fetch(`${base}/no-such-page`);
  if (!Buffer.from(await missing.arrayBuffer()).equals(await readFile(path.join(dist, "404.html")))) {
    report(where, "dist/404.html is not the page the server sends for an unknown address");
  }
  return files.length;
}

// CHROME_PATH lets the check run where Playwright's own browser download is blocked.
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
let linkCount = 0;
let builtCount = 0;

try {
  for (const mode of MODES) {
    const base = `http://localhost:${mode.port}`;
    const stop = await startServer(mode.port, mode.env);
    const links = new Set();
    try {
      for (const screen of SCREENS) {
        const context = await browser.newContext({ viewport: { width: screen.width, height: screen.height } });
        const page = await context.newPage();
        let where = "";
        page.on("console", (msg) => msg.type() === "error" && report(where, `console error: ${msg.text()}`));
        page.on("response", (res) => res.status() >= 400 && report(where, `${res.status()} for ${res.url()}`));

        for (const path of PAGES) {
          where = `${mode.name} ${path} (${screen.name})`;
          const res = await page.goto(base + path, { waitUntil: "networkidle" });
          if (res.status() !== 200) report(where, `page returned ${res.status()}`);

          const h1 = await page.textContent("h1");
          if (mode.expect[path] && !h1?.includes(mode.expect[path])) {
            report(where, `expected the heading "${mode.expect[path]}", got "${h1}"`);
          }

          const canonical = await page.getAttribute('link[rel="canonical"]', "href");
          if (canonical !== mode.canonical(path)) {
            report(where, `expected the canonical address ${mode.canonical(path)}, got ${canonical}`);
          }

          const scan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
          for (const v of scan.violations) {
            report(where, `${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
          }

          const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
          if (overflow) report(where, "the page scrolls sideways");

          for (const href of await page.$$eval("a[href]", (as) => as.map((a) => a.href))) {
            if (href.startsWith(base)) links.add(href.split("#")[0]);
          }
        }
        await context.close();
      }

      for (const link of links) {
        const res = await fetch(link);
        if (!res.ok) report(`${mode.name} links`, `${link} returned ${res.status}`);
      }
      linkCount += links.size;

      const sitemap = await fetch(`${base}/sitemap.xml`);
      const listed = [...(await sitemap.text()).matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
      const wanted = mode.sitemap.map((path) => SITE + path);
      if (!sitemap.ok || !sitemap.headers.get("content-type")?.includes("xml")) {
        report(`${mode.name} sitemap`, `/sitemap.xml returned ${sitemap.status} ${sitemap.headers.get("content-type")}`);
      } else if (listed.join(" ") !== wanted.join(" ")) {
        report(`${mode.name} sitemap`, `expected ${wanted.join(", ")}, got ${listed.join(", ")}`);
      }
      const robots = await (await fetch(`${base}/robots.txt`)).text();
      if (!robots.includes(`Sitemap: ${SITE}/sitemap.xml`)) report(`${mode.name} robots.txt`, "no Sitemap line");

      // The hacked WordPress site served spam pages like this one: they must be gone.
      const missing = await fetch(`${base}/marketplace/detail/M092000488.shtm`);
      const body = await missing.text();
      if (missing.status !== 404 || !body.includes("Hold my coffee")) {
        report(`${mode.name} 404`, "an unknown address should return 404 with the custom page");
      }

      builtCount += await checkStaticBuild(mode, base);
    } finally {
      stop();
    }
  }
} finally {
  await browser.close();
}

if (problems.length) {
  console.error(`${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(
  `All clear: ${PAGES.length} pages on ${SCREENS.length} screen sizes in ${MODES.length} modes, ${linkCount} internal links, ` +
    `${builtCount} files in the static build the same as the server sends them.`,
);
