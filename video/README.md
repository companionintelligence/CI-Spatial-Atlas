# Companion Atlas product video

`storyboard.json` defines the 16:9 and 9:16 cuts. The film uses the bundled Pacific
journey and a public sample GPX walk across the Golden Gate Bridge. They are
labelled as demo/local data on screen. The WebXR shot is a desktop preview and
says so, and the import shot opens a local file.

The historical sky shot uses the sample Accra moment and an Open-Meteo modeled
weather estimate. The scene describes it as an estimate, and the app links its
source and attribution.

## Rights

No source or licence is written down for the music
(`assets/media/ci-campaign-bed-110.mp3`) or for the synthetic voice
(`assets/audio/`). Do not use this film in a store listing or an advertisement
until both are recorded here.

## Build

`video/make.sh` captures, checks and renders the film. It needs a checkout of
CI-Common in a folder above this one. To run the steps yourself, from the
repository root:

```sh
export VIDEO_KIT=<path to CI-Common>/packages/video-kit/bin/ci-video.ts
export NODE_OPTIONS='--experimental-strip-types --disable-warning=ExperimentalWarning'
node "$VIDEO_KIT" build --project video
node "$VIDEO_KIT" check --project video
node "$VIDEO_KIT" render --project video --format both
```

The checked-in PNG shots are direct captures of the Atlas UI at the kit's
desktop and mobile viewports: 3840×2160 and 1080×1920 pixels. The flat-map
scene shows the full sample route on desktop and a closer Accra segment on a
phone, where a wide world map cannot fill a portrait frame.

The imagery providers serve live tiles. Repeated captures may differ as their
tiles, timeouts, and attribution change.

## Rendered files

- `out/ci-spatial-atlas-landscape.mp4`: 1920×1080, H.264/AAC, 69.6 seconds.
- `out/ci-spatial-atlas-portrait.mp4`: 1080×1920, H.264/AAC, 69.6 seconds.

`out/` is ignored by Git. Keep the MP4s as local files, or upload them through
an approved publishing workflow.
