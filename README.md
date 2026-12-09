# pipchristie.com

Pip Christie's website. Plain HTML and one stylesheet: no framework and no build step. What's in these files is exactly what goes live.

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

## Holding page

While the new site is being finished, Home, About and Writing can all show a single holding page instead (`site/holding.html`). It's switched on by a variable on the Railway service:

- **Holding page on:** set `SERVE_CONFIG` to `serve.holding.json`.
- **Full site on:** delete the `SERVE_CONFIG` variable.

Railway redeploys when the variable changes. Nothing in the code needs to change. Unknown addresses get the 404 page either way.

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
```

GitHub runs the same check on every push and pull request.

Railway runs `npm start`, which serves `site/` with the settings in `serve.json`: clean addresses (`/about` rather than `/about.html`), caching and security headers. Any address that doesn't exist gets `404.html`.
