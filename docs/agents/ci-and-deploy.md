# CI and the GitHub Pages deployment

- **CI lives at the repo root** `.github/workflows/ci.yml` (GitHub only runs workflows from the repo root), scoped to `ts/**` plus the original files the differential test plays (`app2.js`, `index.html`, `assets/**`), with `defaults.run.working-directory: ts`.
- **GitHub Pages is deployed by `.github/workflows/pages.yml`** (Pages source: GitHub Actions,
  no longer the legacy branch build). On every push to `main` it builds `ts/`, assembles `_site`
  from the tracked files minus `ts/`, `docs/` and `.github/` plus `ts/dist/app2.js`, plays the
  differential suite against that directory (`DIFFERENTIAL_SITE_ROOT`), and only then deploys.
