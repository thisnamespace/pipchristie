// Writes dist/, the folder Railway serves when the site is hosted as a static
// Website: files on Railway's CDN, with no server of ours running.
//
// A static host has no `serve` to read serve.json, so this turns those
// settings into things a static host understands:
//   - site/ is copied to dist/ as it is.
//   - Each rewrite becomes a real file. "/sitemap.xml shows sitemap-full.xml"
//     becomes a copy of sitemap-full.xml called sitemap.xml. With the holding
//     page on, index.html, about.html and writing.html are copies of
//     holding.html, so the unfinished pages are not uploaded at all.
//   - The headers become dist/_headers, in the format Railway reads.
//   - Clean addresses (/about rather than /about.html) are in vercel.json,
//     which Railway also reads. This script stops if the two disagree.
//
// SERVE_CONFIG picks the settings file, as it does for `npm start`, so the
// holding page is switched on and off the same way. Run with `npm run build`.
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const site = path.join(root, "site");
const dist = path.join(root, "dist");
const configName = process.env.SERVE_CONFIG || "serve.json";

const config = JSON.parse(await readFile(path.join(root, configName), "utf8"));
const vercel = JSON.parse(await readFile(path.join(root, "vercel.json"), "utf8"));

const stop = (message) => {
  console.error(`build: ${message}`);
  process.exit(1);
};

for (const key of ["cleanUrls", "trailingSlash"]) {
  if (config[key] !== vercel[key]) {
    stop(`${configName} has ${key}: ${config[key]} but vercel.json has ${vercel[key]}. They must match.`);
  }
}
if (config.redirects?.length) {
  stop(`${configName} has redirects, which this script does not turn into dist/_redirects yet.`);
}

/** The file an address is served from: "/" is index.html and "/about" is about.html. */
const fileFor = (address) => {
  if (/[*:]/.test(address)) stop(`The rewrite for ${address} uses a pattern, which cannot be made into a file.`);
  if (address === "/") return "index.html";
  return path.extname(address) ? address.slice(1) : `${address.slice(1)}.html`;
};

await rm(dist, { recursive: true, force: true });
await cp(site, dist, { recursive: true });
for (const { source, destination } of config.rewrites ?? []) {
  const to = path.join(dist, fileFor(source));
  await mkdir(path.dirname(to), { recursive: true });
  // Copied from site/, not dist/, so one rewrite never picks up another's result.
  await cp(path.join(site, fileFor(destination)), to);
}

/**
 * Turns one of serve.json's "source" patterns into a test for a file's path.
 * It knows the pieces these settings use: `**`, `*` and `@(a|b)`. Anything
 * else stops the build, so a new kind of pattern is noticed here instead of
 * quietly matching nothing on the live site.
 */
const matcher = (source) => {
  const pattern = source.startsWith("/") ? source : `/${source}`;
  let expression = "";
  for (let i = 0; i < pattern.length; ) {
    if (pattern.startsWith("/**/", i)) {
      expression += "/(?:.*/)?";
      i += 4;
    } else if (pattern.startsWith("/**", i) && i + 3 === pattern.length) {
      expression += "/.*";
      i += 3;
    } else if (pattern.startsWith("@(", i)) {
      const end = pattern.indexOf(")", i);
      const choices = pattern.slice(i + 2, end).split("|");
      if (end === -1 || choices.some((choice) => !/^[\w.-]+$/.test(choice))) {
        stop(`${configName}: cannot read the pattern "${source}".`);
      }
      expression += `(?:${choices.map((choice) => choice.replaceAll(".", "\\.")).join("|")})`;
      i = end + 1;
    } else if (pattern[i] === "*" && pattern[i + 1] !== "*") {
      expression += "[^/]*";
      i += 1;
    } else if (/[\w/.-]/.test(pattern[i])) {
      expression += pattern[i] === "." ? "\\." : pattern[i];
      i += 1;
    } else {
      stop(`${configName}: cannot read the pattern "${source}".`);
    }
  }
  const test = new RegExp(`^${expression}$`);
  return (file) => test.test(file);
};

const rules = (config.headers ?? []).map(({ source, headers }) => ({ source, matches: matcher(source), headers }));

/** Every rule that matches a file applies, and a later rule wins, as in `serve`. */
const headersFor = (file) => {
  const found = new Map();
  for (const rule of rules) {
    if (rule.matches(file)) for (const { key, value } of rule.headers) found.set(key, value);
  }
  return found;
};
const block = (address, headers) => [address, ...[...headers].map(([key, value]) => `  ${key}: ${value}`)].join("\n");
const same = (a, b) => a.size === b.size && [...a].every(([key, value]) => b.get(key) === value);

// The headers every address gets, pages included.
const everywhere = new Map();
for (const rule of rules) {
  if (rule.source === "**") for (const { key, value } of rule.headers) everywhere.set(key, value);
}

// Railway uses the first block that matches an address and no other, so each
// block carries every header for its file, and the catch-all comes last.
const files = (await readdir(dist, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile())
  .map((entry) => `/${path.relative(dist, path.join(entry.parentPath, entry.name)).split(path.sep).join("/")}`)
  .sort();
const blocks = files.filter((file) => !same(headersFor(file), everywhere)).map((file) => block(file, headersFor(file)));
if (everywhere.size) blocks.push(block("/*", everywhere));
await writeFile(path.join(dist, "_headers"), `${blocks.join("\n\n")}\n`);

console.log(`Built dist/ from site/ with ${configName}: ${files.length} files, ${blocks.length} header rules.`);
