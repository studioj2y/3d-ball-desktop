# Phase 1 Design: Atmosphere, Pronounced Miniature DoF Lens & Sculpted Base/Waterfall

- **Date**: 2026-12-10
- **Project**: 潮音电车箱 · Shio-oto Diorama (`d:\Pt\Antigravity\Test1\shiooto_diorama`)
- **Inspiration**: Single-pass CoC Depth of Field, warm/cool light contrast, constant-count `decay = 1` lamp pools, and Gobo/vignette finish adapted from `D:\Pt\Antigravity\Ideas\fold-tactics`.

## Goals
1. **Pronounced Miniature DoF + Warm Bloom (`js/inkRenderer.js`)**:
   - Single-pass depth+screen tilt-shift CoC bokeh with 10-tap rotated Vogel disc (6-tap fallback on tier 1), in-focus micro-sharpen, bright-window bokeh boost, decoupled `🖋️ 手绘墨线` & `📷 微缩景深` toggles, dual-ring wide warm bloom (`3.4px` + `7.8px`), subtle studio Gobo gradient, and mood-tinted vignette.
2. **Rich Sunset & Night Lighting + 6 Dynamic Town Lamps (`js/atmosphere.js`)**:
   - Low golden-peach key + cool twilight violet fill/shadows in Sunset; crisp pale-blue moon + deep indigo contrast in Night; 6 pre-allocated `PointLight` slots (`decay = 1`, `castShadow = false`) dynamically positioned over built stations/onsens/shrines/houses.
3. **Lighthouse Non-Shadow Beam Invariant (`js/meshBuilder.js`, `js/trainSystem.js`)**:
   - Strict lock on `castShadow = false`, `receiveShadow = false`, `depthWrite = false`, `AdditiveBlending`, `userData.noShadow = true`, `userData.noCastShadow = true`, and `spotLight.castShadow = false`, with refined Fresnel + axial feathering.
4. **Sculpted Layered Base & Curved Shader Waterfall (`js/meshBuilder.js`)**:
   - Stepped sedimentary rock strata with 4-stop watercolor gradient + 7 tiered buttresses/spires + 24 rounded moss/vine clusters + upgraded floating satellite islets.
   - Smooth curved-lip waterfall geometry driven by a custom dual-layer scrolling GLSL shader (`depthWrite: false`, day/sunset/night tinting), 28 elongated droplets, top crest foam, and 9 animated mist puffs.

## Non-Goals (Deferred to Phase 2)
- Ordinary villager, wooden boat, and seagull model upgrades.
- Flora (sakura, maple, pine, wildflower) mesh & color-gradient overhaul.
