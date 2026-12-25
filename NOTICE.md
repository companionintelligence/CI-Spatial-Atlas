# NOTICE

Companion Atlas

Required Notice: Copyright LifeScope INC, DBA Companion Intelligence (https://ci.computer)

Companion Atlas is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE.md).

This file records the notices that the licenses of the third-party software in the
Companion Atlas apps require. The full list is [THIRD_PARTY.md](THIRD_PARTY.md). The
license texts, with the upstream NOTICE files, are in `THIRD-PARTY-NOTICES.txt`, which the
website and every app but the Quest app carry in `licenses/`, and which is attached to each
release. The Quest app opens the website, whose copy covers the Quest package's own software
too.

## MPL-2.0 components

The desktop app contains these crates, which are licensed under the
[Mozilla Public License 2.0](https://www.mozilla.org/MPL/2.0/). They are included
unmodified, in executable form. Their source code is available here:

| Component | Version | Source code |
| --- | --- | --- |
| `option-ext` | 0.2.0 | <https://crates.io/api/v1/crates/option-ext/0.2.0/download><br><https://github.com/soc/option-ext.git> |

## Components offered under a choice of licenses

Where a component offers a choice that includes MPL-2.0, Companion Atlas uses the other
license:

- `dompurify` 3.5.1 (Apache-2.0 OR MPL-2.0): used under Apache-2.0.

## Attribution

- **CesiumJS** (`cesium` 1.148.1), Apache-2.0, Copyright CesiumJS Contributors. The app ships
  Cesium's prebuilt runtime (`cesium/` in the viewer). Cesium's `LICENSE.md`, reproduced in the
  notices file, lists the third-party code and data inside it, including zip.js, Knockout,
  DOMPurify, Draco, basis_universal, LERC, protobuf.js, Natural Earth, the NASA sky box,
  Freepik icons (CC BY 3.0), Maki, and James Hastings-Trew's moon texture.
- **Manrope** font (`@fontsource/manrope` 5.3.0), SIL Open Font License 1.1, Copyright 2019 The Manrope Project Authors.
- **Font Awesome Free** icons (`@fortawesome/fontawesome-common-types` 6.6.0, `@fortawesome/fontawesome-svg-core` 6.6.0, `@fortawesome/free-solid-svg-icons` 6.6.0, `@fortawesome/react-fontawesome` 0.2.2), by Fonticons, Inc.: icons CC BY 4.0, code MIT (https://fontawesome.com/license/free).
- **Unicode data and code** under the Unicode License v3 in the desktop app: `icu_collections`, `icu_locale_core`, `icu_normalizer`, `icu_normalizer_data`, `icu_properties`, `icu_properties_data`, `icu_provider`, `litemap`, `potential_utf`, `tinystr`, `unicode-ident`, `writeable`, `yoke`, `zerofrom`, `zerotrie`, `zerovec`.
- **Microsoft WebView2 loader** in the Windows desktop app: `webview2-com-sys` 0.39.1 links `WebView2LoaderStatic.lib` from Microsoft's WebView2 SDK (the Microsoft.Web.WebView2 package) into the executable. Copyright (C) Microsoft Corporation. All rights reserved. Licensed under the WebView2 SDK license (BSD-3-Clause style), whose text the notices file reproduces.
- **Google Play services** (`com.google.android.gms:play-services-base` 18.5.0, `com.google.android.gms:play-services-basement` 18.4.0, `com.google.android.gms:play-services-location` 21.3.0, `com.google.android.gms:play-services-tasks` 18.2.0) in the Android app, under the [Android Software Development Kit License](https://developer.android.com/studio/terms).
- **Meta's Android browser helper** (`com.meta.androidbrowserhelper:androidbrowserhelper` 2.5.0) in the Quest app, under the [Meta Platform Technologies SDK License Agreement](https://developers.meta.com/vr/licenses/oculussdk/). Copyright © Meta Platform Technologies, LLC and its affiliates. All rights reserved. It is Meta's version of Google's android-browser-helper, Copyright 2019 Google LLC, Apache-2.0.
- **Apache Cordova** (inside `capacitor-swift-pm` 8.7.2 in the iOS app; `org.apache.cordova:framework` 14.0.1 in the Android app): "This product includes software developed at The Apache Software Foundation (http://www.apache.org/)."

## Sample photographs, imagery and data

Companion Atlas also carries work by other people that is not software. The PolyForm
license does not cover it; each keeps its own terms.

- The sample photographs ([`viewer-react/public/stories`](viewer-react/public/stories)) come from Wikimedia Commons, resized and cropped. Each is under the license shown with it in stories/credits.html.
- The globe picture ([`viewer-react/src/renderers/blue-marble-july-2004.jpg`](viewer-react/src/renderers/blue-marble-july-2004.jpg)) is Blue Marble Next Generation, July 2004, by Reto Stöckli, NASA Earth Observatory.
- The list of weather stations ([`viewer-react/public/weather-stations.json`](viewer-react/public/weather-stations.json)) and the weather in the sample ([`viewer-react/src/memory/weatherTrip.json`](viewer-react/src/memory/weatherTrip.json)) are adapted from Meteostat and its data providers, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).

## First-party code

Except as noted above, the contents of this repository are
Copyright © LifeScope INC, DBA Companion Intelligence (<https://ci.computer>),
licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE.md).

---

_Generated by [`scripts/third-party-notices.mjs`](scripts/third-party-notices.mjs). Regenerate it rather than editing it: after `npm install` at the root and in viewer-react/mobile and `npx cap sync android`, run `node scripts/third-party-notices.mjs --scope web,desktop,ios,android,quest --gradle viewer-react/mobile/android --docs`._
