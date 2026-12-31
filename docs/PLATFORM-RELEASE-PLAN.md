# Getting Atlas onto every platform and store

Written 2026-12-21, after reading the code, the release workflows and each store's published rules.
It says where Atlas can go, how, what was decided, and what only the owner can do. The step-by-step
store forms stay in [`viewer-react/mobile/STORE_SUBMISSION.md`](../viewer-react/mobile/STORE_SUBMISSION.md).

## Where Atlas goes

| Where | What people get | Route | What stands in the way |
|---|---|---|---|
| Web, and the installable web app | The full viewer at `atlas.ci.computer` | `deploy-cloudflare.yml` | Nothing |
| Companion Hub | The viewer, with offline maps | Images, then `CI-Marketplace` | Nothing for 1.0.0, which the listing names. A later version needs its new image there. The viewer on a Hub cannot open that Hub's Memory yet, and the listing says so |
| iPhone and iPad | The Capacitor app | App Store, record already open | Privacy and support pages, listing, review |
| Android phones, tablets, foldables, Chromebooks | The Capacitor app | Google Play | Declarations for precise location and trader status, due on 27 January and 1 February 2027 ([dates](../viewer-react/mobile/STORE_SUBMISSION.md#9-rules-with-a-date)). Build 13 is there, and the next one needs a higher number |
| Samsung Galaxy phones | The same Android app | Galaxy Store, after Play | Seller account. Use the Play-signed file |
| Meta Quest 3 and 3S | The headset view | Horizon Store, packaged from `/headset/` | App record, a test on a real headset |
| PICO | The headset view | PICO's web app entry, same page | Ask PICO about OS 6 |
| Galaxy XR, XREAL | The Android app in a window, and the headset view in Chrome | Google Play and the web | A test on a real headset |
| Apple Vision Pro | The headset view in Safari | The web. The iPad app later | A test on a real headset |
| macOS | The Tauri app | Signed download, then the Mac App Store | Signing secrets, the Mac platform on the App Store record |
| Windows, x64 and ARM | The Tauri app | Microsoft Store as MSIX, and direct download | Partner Center account |
| Linux, x64 and ARM | The Tauri app | `.deb` and `.rpm` downloads | Never run by a person on WebKitGTK |

Left out: the Amazon Appstore. It no longer serves ordinary Android phones, and Amazon's new tablets
use Google Play. Flathub refuses packages prepared with AI help, so a person has to write that one.

## Decisions

These are the defaults the work follows. Each can still be changed by the owner.

1. **Maps without an account.** Esri asks for an ArcGIS account and a token, and a store build has
   neither. A build without keys now draws EOX's Sentinel-2 mosaic (CC BY 4.0) and EOX's street and
   terrain maps, which EOX invite applications to use with credit. It shows 10 m per pixel, so a single
   street looks soft. Setting `VITE_ARCGIS_API_KEY` brings Esri's close-up pictures back.
2. **One identity.** `com.companionintelligence.atlas` on phones and on desktop, so the Mac app can join
   the App Store record. The Quest package is `com.companionintelligence.atlas.quest`.
3. **Version 1.0.0, build 10 or later, everywhere.** The App Store record is already 1.0. Builds 8 and 9
   went out with 0.3.3 and 0.3.4, and a number is never used twice.
4. **Connect to Companion Memory** is part of the phone apps and the web. The copy on a Hub cannot open
   that Hub's Memory yet, because neither the Portal nor the Memory answers its address. The desktop app
   hides it until Companion Memory accepts the desktop app's address. `VITE_ATLAS_CONNECT=off` makes a
   build without it, in case a store asks for one.
5. **Your own map comes first.** Without an account a person can start a map, open KML, KMZ, GPX and
   GeoJSON files, draw, and find it all there the next time.
6. **Nothing leaves the device unannounced.** Place search says where the words go, a pin's address is
   looked up only when asked for, and coordinates are rounded as far as each service allows.
7. **The Quest app starts in VR and uses controllers.** Hands follow once every control works with them.
8. **Uploads and publishing stay off** in store builds. Turning them on needs reporting, takedown and
   deletion first.
9. **One contact address:** `hello@ci.computer`.
10. **Oldest systems:** iOS 16.4, Android 7 with WebView 111, macOS 13.3, Windows 11 from the Store.

## Order of work

1. Fix what a store would refuse, then what a person would notice, then the rest.
2. Build every platform, and look at each one running.
3. Deploy the web version. The Quest package and every credit link depend on it.
4. Publish the privacy and support pages. Atlas links to them, and every store asks for them.
5. Send the iPhone and iPad app to TestFlight, then to review.
6. Send the Android app to internal testing, then to production.
7. Sign the macOS and Windows downloads, then the two desktop stores.
8. Test the Quest package on a headset, then submit it. PICO follows with the same page.

## What only the owner can do

- Accept each store's agreements, and state the trader status for the EU.
- Open the Partner Center account, and the app record on the Horizon dashboard.
- Create and keep the signing keys, and put them in the protected `production` environment. Limit that
  environment to `main` with a required reviewer before the first secret goes in.
- Approve the privacy policy, the support page and the store terms.
- Give reviewers a demo account on a Companion Memory that stays online, v2026.12.15 or later, or choose
  the build without Connect.
- Answer the age-rating, privacy and content questions, and press Submit.
- Try the apps on real hardware: an iPhone, an iPad, an Android phone, a foldable, a Windows PC, a Linux
  desktop, a Quest 3S and a Quest 3.

## Dates that matter

| Date | What |
|---|---|
| 2027-01-15 | New Quest apps must target Android API 34 |
| 2027-01-27 | Google Play asks why an app needs precise location |
| 2027-02-01 | Developer ID certificates from Apple's old authority stop signing; Google asks for the trader status |
| 2027-02-15 | Google Play limits memory use |
| April 2027 | iOS 27 SDK for App Store uploads. On Google Play, three foldable pictures, an app that fits a foldable, and a sign-in that comes back on a new phone |
| August 2027 | Google Play asks for target API 37, which means Capacitor 9 |
