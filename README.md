# pipchristie.com

Pip Christie's website. Plain HTML and one stylesheet, with no framework. The pages in `site/` go live as they are written.

## Changing the site

Every page is one file in `site/`:

| Page | File |
| --- | --- |
| Home | `site/index.html` |
| About | `site/about.html` |
| Writing | `site/writing.html` |
| Page not found | `site/404.html` |

To change some words, open the file, edit the text between the tags and save. Each section starts with a comment in capitals saying what it is and how to add to it. To add a client, a quote or an article, copy one of the blocks next to it and change the words.

The header, footer and contact section are repeated on every page. If you change one, change it on all of them.

Asking Claude works too: say which page and what you'd like changed.

### Adding a page

1. Copy an existing page in `site/`, rename it and change the words.
2. In its `<head>`, change the `canonical` line to the page's address, for example `https://pipchristie.com/new-page`.
3. Add the same address to `site/sitemap-full.xml`, so Google finds the page.

## Holding page

While the new site is being finished, Home, About and Writing can all show a single holding page instead (`site/holding.html`). It's switched on by a variable on the Railway service:

- **Holding page on:** set `SERVE_CONFIG` to `serve.holding.json`.
- **Full site on:** delete the `SERVE_CONFIG` variable.

Railway redeploys when the variable changes. Nothing in the code needs to change. Unknown addresses get the 404 page either way.

Search engines find the pages through `/sitemap.xml`, which `site/robots.txt` points to. With the holding page on, it lists only the homepage (`site/sitemap-holding.xml`). With the full site on, it lists every page (`site/sitemap-full.xml`). Each page also has a `canonical` line, which tells Google that `pipchristie.com` is the main address, not `www.pipchristie.com`.

## Look and feel

All the colours, fonts and spacing live in `site/css/site.css`. They match the Pip Christie design system in Claude, which also holds the voice and copy guide. Use the class names from either place so new pages match the rest of the site.

The fonts are stand-ins (Cormorant Garamond and Figtree, both free to use) for the brand's Garamond Premier Pro and Proxima Nova, which need an Adobe Fonts licence. This repository is public, so never add licensed font files to it.

## Running it

```bash
npm install
npm run dev     # the site on http://localhost:3000
```

```bash
npm run check   # every page on a desktop and a phone: accessibility, links, missing files
npm run build   # writes dist/, the folder a static host serves
```

GitHub runs the same check on every push and pull request.

## Hosting

Railway can host the site in two ways. Both read `serve.json`, and both switch the holding page with `SERVE_CONFIG`.

### As a server

Railway runs `npm start`, which serves `site/` with the settings in `serve.json`: clean addresses (`/about` rather than `/about.html`), caching and security headers. Any address that doesn't exist gets `404.html`.

### As a static Website

No server runs. Railway runs `npm run build` and serves `dist/` from its CDN. The build copies `site/` into `dist/`, then turns the settings into things a static host reads:

- The caching and security headers go into `dist/_headers`.
- `sitemap.xml` becomes a real file, a copy of the right sitemap for the mode.
- With the holding page on, `index.html`, `about.html` and `writing.html` are copies of `holding.html`, so the unfinished pages are not uploaded.
- Clean addresses come from `vercel.json`, which Railway also reads.

On the Railway service, set **Website type** to *Static site* and **Output directory** to `dist`. Left on *Detected*, Railway may see `npm start` and run a server instead.

`npm run check` builds `dist/` in both modes and compares it with the server: each file must hold the same bytes and get the same headers.
