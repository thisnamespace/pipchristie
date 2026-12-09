// Checks the built site the way a visitor would see it: starts the real
// server, visits every page on a desktop and a phone-sized screen, and fails
// on an accessibility problem, a broken internal link, a missing file or a
// console error. Run with `npm run check`.
import { spawn } from "node:child_process";
import { chromium } from "playwright";
import { AxeBuilder } from "@axe-core/playwright";

const PORT = 4321;
const BASE = `http://localhost:${PORT}`;
const PAGES = ["/", "/about", "/writing"];
const SCREENS = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844 },
];

const problems = [];
const report = (where, what) => problems.push(`${where}: ${what}`);

async function startServer() {
  const server = spawn("npm", ["start"], { env: { ...process.env, PORT: String(PORT) }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(BASE)).ok) return server;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  server.kill();
  throw new Error(`The server did not start on port ${PORT}`);
}

const server = await startServer();
// CHROME_PATH lets the check run where Playwright's own browser download is blocked.
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const links = new Set();

try {
  for (const screen of SCREENS) {
    const context = await browser.newContext({ viewport: { width: screen.width, height: screen.height } });
    const page = await context.newPage();
    let where = "";
    page.on("console", (msg) => msg.type() === "error" && report(where, `console error: ${msg.text()}`));
    page.on("response", (res) => res.status() >= 400 && report(where, `${res.status()} for ${res.url()}`));

    for (const path of PAGES) {
      where = `${path} (${screen.name})`;
      const res = await page.goto(BASE + path, { waitUntil: "networkidle" });
      if (res.status() !== 200) report(where, `page returned ${res.status()}`);

      const scan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      for (const v of scan.violations) {
        report(where, `${v.id}: ${v.help} (${v.nodes.length}) ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
      }

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      if (overflow) report(where, "the page scrolls sideways");

      for (const href of await page.$$eval("a[href]", (as) => as.map((a) => a.href))) {
        if (href.startsWith(BASE)) links.add(href.split("#")[0]);
      }
    }
    await context.close();
  }

  for (const link of links) {
    const res = await fetch(link);
    if (!res.ok) report("links", `${link} returned ${res.status}`);
  }

  const missing = await fetch(`${BASE}/marketplace/detail/M092000488.shtm`);
  const body = await missing.text();
  if (missing.status !== 404 || !body.includes("Hold my coffee")) {
    report("404", "an unknown address should return 404 with the custom page");
  }
} finally {
  await browser.close();
  server.kill();
}

if (problems.length) {
  console.error(`${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(`All clear: ${PAGES.length} pages on ${SCREENS.length} screen sizes, ${links.size} internal links.`);
