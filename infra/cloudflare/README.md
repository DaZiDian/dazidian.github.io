# Cloudflare Pages

The frontend is a static Vite bundle. Cloudflare Pages serves the shell and
hashed assets from the edge; the Rust/Go API stays on an origin of its own.

## Build

```powershell
$env:VITE_API_BASE="https://api.dz1d.vip"
$env:SITE_URL="https://dz1d.vip"
pnpm run build:cloudflare
```

`build:cloudflare` runs `Vite build → scripts/prerender.mjs → scripts/verify-dist.mjs`; the
public blog is emitted as static HTML before the manifest is checked.
It checks `index.html`, `404.html`, `_headers`, `_redirects`, `/blog/`,
17 article pages, `sitemap.xml`, `robots.txt`, `feed.xml`, and writes
`dist/deploy.json` with the entry file, API origin, `staticPosts`, `sitemap`
and `feed`.

`apps/web/public/_headers` and `apps/web/public/_redirects` are copied into
the output by Vite:

- `/assets/*` and `*.woff2` are immutable, one-year cached;
- `*.html` is always revalidated;
- hash routing needs no SPA fallback. `_redirects` intentionally contains no
  `/* /index.html 200` rule, so a prerendered `/blog/<slug>/index.html` is
  served instead of the shell.
- `404.html` is emitted so unknown paths return a real 404 instead of Pages'
  index fallback.

Local Pages behavior can be checked with:

```powershell
npx wrangler pages dev apps/web/dist --port 4175
```

The current output was verified as `/blog/` 200, article 200, unknown path 404,
and `/blog/<slug>` 308 to the trailing-slash directory.

## Deploy

```powershell
npx wrangler pages deploy apps/web/dist --project-name dazidian-blog-v2
```

Set the custom domain in the Pages dashboard. Configure `VITE_API_BASE` in the
Pages **build** environment if the bundle is built by Pages instead of locally.
Do not put API secrets or `DATABASE_URL` in the frontend bundle.

## API origin

`apps/web/src/api.ts` prefixes requests with `VITE_API_BASE` (empty means same
origin). For a separate API origin:

- point `api.dz1d.vip` at the Rust/Go service behind TLS;
- Rust already sends permissive CORS headers for the public GET routes; Go sends
  `access-control-allow-origin: *` for auth/admin routes;
- keep `/api` paths relative inside the bundle, only the origin is configured.

## Current limitation

The app still uses hash routes (`#/blog/...`) and ships one JS bundle. The
public blog is now SSG: `/blog/` and 17 `/blog/<slug>/` pages are written as
real HTML with canonical, OpenGraph and JSON-LD metadata. The home, admin and
interactive article view remain a SPA; a future step is history routing plus
React SSR or per-route hydration.
