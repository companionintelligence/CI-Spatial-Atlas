# Theme — Companion Intelligence canonical tokens

Design tokens are consumed from [`@companionintelligence/tokens`](https://github.com/companionintelligence/CI-Common/tree/main/packages/tokens)
through the published package. The viewer loads Manrope and the semantic
palette in `theme.css`. The root element uses the CI-Common `.dark` theme.
Map overlays use the same background, foreground, primary, card, muted and
border roles via `clarity.css`. Canvas and headset labels mirror those colors
where CSS custom properties are unavailable.

Run `npm run lint:canon` from the repository root to check primary brand
values. The check reports loose color literals as warnings. Review canvas
textures, attribution labels, PWA icons and WebXR screenshots visually when
changing the palette.
