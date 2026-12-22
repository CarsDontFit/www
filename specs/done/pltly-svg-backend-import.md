# pltly: render `<SvgBackend>` directly, and drop plotly.js

From the pltly session (`~/c/js/pltly`), 2026-12-21, revised 2026-12-22.

## Why

cdf's one chart (`www/src/components/Explorer.tsx`) is on pltly's SVG backend, which never loads plotly. Yet cdf installs the plotly.js fork from GitHub, for two reasons: pltly listed `plotly.js` as a required peer, and `Explorer.tsx` takes its `Layout` / `PlotData` types from plotly.js. As of pltly `4d0b1c2`, neither is needed:

- `plotly.js` is an optional peer of pltly.
- `pltly/react/svg` exports `SvgBackend` and `useTheme`, and nothing in it imports plotly.js, code or types. `<SvgBackend>`'s props are `<Plot>`'s, typed by `pltly/svg`'s `Trace` and `Layout` instead of plotly's. pltly's CI checks this with an app installed without plotly.js (`tsc` with `skipLibCheck: false`, then a Vite build).

cdf has to change `Explorer.tsx` at this bump anyway: `<Plot backend="svg">` throws since pltly `f28521e`, which moved the SVG backend out of `pltly/react` into `pltly/react/svg`, so apps that only draw with plotly don't bundle it. The error names the fix:

```
<Plot backend="svg">: pass the backend component, e.g. `backend={SvgBackend}` from 'pltly/react/svg'
```

## Change

1. **Bump pltly** to the GitHub dist `d6a8b77` (source `4d0b1c2`). pltly's CI and `dist` branch moved from GitLab to [GitHub][gh] on 2026-12-21, so point pds there once: `pds set pltly -H runsascoded/pltly`, then `pds gh pltly -r d6a8b77`. cdf is on GitLab's `c7b7a5b` (source `cf53bb7`).
2. **In `www/src/components/Explorer.tsx`:**
   ```tsx
   import { SvgBackend, useTheme } from 'pltly/react/svg'
   import type { Layout, Trace } from 'pltly/svg'
   ```
   - `Partial<PlotData>[]` → `Trace[]` (three places), and `useMemo<Partial<Layout>>` → `useMemo<Layout>`.
   - `<Plot backend="svg" data={traces} … />` → `<SvgBackend data={traces} … />`, with the same props (`layout`, `config`, `style`).

   That's all: in a scratch app on this dist with no plotly.js installed, the explorer's traces and layout (both views' traces, the `VEHICLE_BUCKETS.map`, every layout key it sets) typecheck as they are. An attribute the SVG backend doesn't draw is now a type error, where before it threw at render.
3. **Drop plotly:** `pnpm remove plotly.js @types/plotly.js` in `www`. `Explorer.tsx` is the only file in `www/src` that mentions plotly.
4. `www/.pds.json`'s `localPath` for pltly points at `../../../js/pltly/wt/svg`, which is stale: pltly's SVG work lands on `main`. If you use `pds l pltly`, point it at `../../../js/pltly`.

## Check

- `pnpm why plotly.js` prints nothing, and `node_modules/plotly.js` doesn't exist.
- `pnpm build`, the type-check, and the e2e (`a824efb` finds the chart by pltly's markup, which is unchanged).
- Check the explorer in Chrome: the chart renders in each view, hover and the legend work, and there are no console errors.

## Also in this bump (since `cf53bb7`)

These only matter if the explorer's chart looks or behaves differently:
- SVG hover labels, and value labels that fit narrow bars.
- `sceneToSvg` no longer cuts off labels that run past the chart's edge when the chart is nested in another `<svg>`.
- Drag to reorder legend items (`onTraceReorder`) and to pan (`layout.dragmode: 'pan'`), both off unless asked for.
- A date x axis no longer shifts by the time zone's offset while a legend item is hovered. The explorer's x axis is categorical, so it never had this bug.

[gh]: https://github.com/runsascoded/pltly

## Done (2026-12-22)

- pltly is at the GitHub dist `d6a8b77`; `plotly.js` and `@types/plotly.js` are gone (`pnpm why plotly.js` prints nothing). `.pds.json` (untracked) points at GitHub and at `../../../js/pltly`.
- `Explorer.tsx` renders `<SvgBackend>` with `pltly/svg`'s `Trace` and `Layout`, as above; it typechecked with no other changes.
- The e2e's bar counts assumed 5 × 30 bars, but pltly doesn't draw zero-height bars (in `cf53bb7` too), and many of California's top car-free places have no households in some buckets. The tests now assert bars per trace (`barsPerTrace`).
