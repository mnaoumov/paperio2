# Newer-build reload offer

**A page left open keeps its bundle through any number of deploys**, because a new run starts without a reload (one
page ran the 2026-11-13 bundle until 11-26). `build.mjs` writes `ts/dist/build.json` (`{"commit": "<short sha>"}`,
the same commit as `BUILD_COMMIT`) and `pages.yml` deploys it beside `app2.js`. `ts/src/update/` reads it with
`cache: 'no-store'` each time the route enters `menu` or `results`, and on `visibilitychange` to visible while there,
and shows a no-focus **New version - reload** button (`#update-reload`) when the commit differs. It is resolved against
the engine script's own URL (`document.currentScript`, read while the bundle evaluates). The click fetches `app2.js`
with `cache: 'reload'` before `location.reload()`, because GitHub Pages lets the browser keep the script 10 minutes
and a reload does not revalidate it. `sw.js` never answers `ts/dist/build.json`, so offline the check learns nothing,
rather than reading a cached file that names a bundle the cache does not hold.

- **Inert in the differential harness and off a secure page**: it needs `window.isSecureContext`, a string
  `BUILD_COMMIT` and the script URL, and `http://paperio2.test/` is not secure. A missing or broken `build.json` is
  no offer.
- **Verified live on 2026-11-30** with headless Chrome against a localhost server that rewrote `build.json`: no button
  for the same commit, the button on a newer one, `tabIndex` -1 and focus left on `body`, the click fetching `app2.js`
  and then reloading, no button afterwards, and none on the `game` route.
