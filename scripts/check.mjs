// Checks the site the way a visitor would see it: starts the real server,
// visits every page on a desktop and a phone-sized screen, and fails on an
// accessibility problem, a broken internal link, a missing file or a console
// error. It does this twice: once for the full site, and once in holding mode
// (SERVE_CONFIG=serve.holding.json), where Home, About and Writing show the
// holding page. It also checks that each page names its canonical address and
// that the sitemap lists the right pages for the mode. Run with `npm run check`.
import { spawn } from "node:child_process";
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

// CHROME_PATH lets the check run where Playwright's own browser download is blocked.
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
let linkCount = 0;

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
  `All clear: ${PAGES.length} pages on ${SCREENS.length} screen sizes in ${MODES.length} modes, ${linkCount} internal links.`,
);
