# Companion Atlas product video

> **Private & Confidential — Property of Lifescope Inc. Do not distribute.**

`storyboard.json` defines the 16:9 and 9:16 cuts. The film uses the bundled Pacific
journey and a public sample GPX walk across the Golden Gate Bridge. They are
labelled as demo/local data on screen. The WebXR shot is a desktop preview of
the rewritten scene; the user stopped headset testing, so the film makes no
claim of a final headset check.

The historical sky shot uses the sample Accra moment and an Open-Meteo modeled
weather estimate. The scene describes it as an estimate, and the app links its
source and attribution. Direct access to the demo-2 Companion Memory remains
blocked by its cross-origin authorization flow, so the film shows the working
local import path and says the direct Memory connection is in progress.

## Build

From the repository root, with `CI-Common/packages/video-kit` available:

```sh
node --experimental-strip-types --disable-warning=ExperimentalWarning \
  /Users/liam/devel/ci/CI-Common/packages/video-kit/bin/ci-video.ts build --project video
node --experimental-strip-types --disable-warning=ExperimentalWarning \
  /Users/liam/devel/ci/CI-Common/packages/video-kit/bin/ci-video.ts check --project video
node --experimental-strip-types --disable-warning=ExperimentalWarning \
  /Users/liam/devel/ci/CI-Common/packages/video-kit/bin/ci-video.ts render --project video --format both
```

The checked-in PNG shots are the captured Atlas UI at the storyboard's
viewports, scaled to the video kit's output dimensions. The source captures are
`assets/shots/*.raw.png` and are ignored because they can be regenerated.
This host's overloaded GPU made the kit's native 3840×2160 browser screenshots
time out, so the captured CSS-size frames were enlarged with Lanczos before
compositing. The underlying screen content is unaltered.

The imagery providers serve live tiles. Repeated captures may differ as their
tiles, timeouts, and attribution change.

## Rendered files

- `out/ci-spatial-atlas-landscape.mp4` — 1920×1080, H.264/AAC, 69.6 seconds.
- `out/ci-spatial-atlas-portrait.mp4` — 1080×1920, H.264/AAC, 69.6 seconds.

Both compositions pass `ci-video check` with every shot present. The renderer
reported no silence in the mixed audio. `out/` is ignored by Git; keep the MP4s
as local deliverables or upload them through an approved publishing workflow.
