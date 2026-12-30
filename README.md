# ANOMALI0x00 — Portfolio / Developer

**Live site:** https://anomali0x00.github.io/

Single-page site for GitHub Pages (`anomali0x00.github.io`): the portfolio of ANOMALI0x00, a Computer Science student (resuming TSU), focused on C/C++/Rust, Void Linux (runit), and ANOMALI-SERVER. Plain HTML, CSS, and JavaScript, with no frameworks or bundler.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Structure, metadata, sections, intro, and static content mirror |
| `styles.css` | Dark neon-green theme, responsive layout, scroll reveal, print styles |
| `intro.css` | Intro overlay styles (crystals) and ambient layer |
| `main.js` | Bootstrap: scroll to top, reveal, deferred intro, and data loading |
| `render.js` | Hydrates the HTML from `portfolio-data.json`, GitHub projects with cache, and filters |
| `portfolio-data.json` | Single source of truth for content |
| `intro/` | WebGL/GSAP intro scene (`index.js`, `scene.js`, `timeline.js`, `fallback.js`, etc.) |
| `vendor/` | Three.js (r188, minified) and GSAP served locally, no CDN |
| `avatar.webp` | Avatar (512 px) and browser tab icon |

## Test locally

```bash
python3 -m http.server 8080
# open http://127.0.0.1:8080/
```

## Sections (in order)

1. **Intro**: crystal sequence with Three.js + GSAP. When it ends, the crystal hero with the title remains; the first scroll fades it to reveal the portfolio. The startup animation cannot be skipped. With `prefers-reduced-motion`, the static final state is shown without animation.
2. **Hero**: ANOMALI0x00, focus, indicators (Void Linux/runit, ANOMALI-SERVER, C · C++ · Rust), and avatar.
3. **About me**: description and focus areas.
4. **Technologies**: operating systems, languages grouped by level, and development areas.
5. **Experience**: hardware repair, infrastructure operations, and kernels/packages.
6. **Projects**: featured `CrediTECH` from `portfolio-data.json` + public GitHub repositories.
   - Fetch from `https://api.github.com/users/ANOMALI0x00/repos?sort=updated&per_page=12`.
   - Cache in `localStorage` (`anomali0x00:github-repos:v1`) for 10 minutes; if the network fails, the previous cache is reused.
   - `anomali0x00.github.io` and `startbackpatch` are excluded; cards are deduplicated by name.
   - Filters: All, Infrastructure, Systems, Development, Hardware.
7. **Contact**: GitHub, LinkedIn, and Email (opens Gmail to compose).

`porCompletar` in `portfolio-data.json` is internal metadata: it is neither read nor rendered.

## QA parameters

- `?intro=off`: skips the animation and shows only the ambient background.
- `?introQuality=high|medium|low`: forces the scene quality preset.

## Publish to GitHub Pages

1. Copy into the `ANOMALI0x00/ANOMALI0x00.github.io` repository: `index.html`, `styles.css`, `intro.css`, `main.js`, `render.js`, `portfolio-data.json`, `avatar.webp`, `intro/`, and `vendor/`.
2. Commit and push to `main`.
3. On GitHub: **Settings → Pages → Deploy from a branch → `main` / `/ (root)`**.
4. The site is available at `https://anomali0x00.github.io/`.
