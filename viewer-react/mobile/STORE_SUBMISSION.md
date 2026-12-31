# Putting Atlas in the stores

Everything a store asks for, with the answer. Checked against the code and the stores' own pages on
2026-12-21. What each platform still needs is in
[`docs/PLATFORM-RELEASE-PLAN.md`](../../docs/PLATFORM-RELEASE-PLAN.md).

The answers are for the store builds, which carry no map keys and no `VITE_*` settings. They change if a
build sets `VITE_ATLAS_API` (uploads) or `VITE_OIDC_*` (Portal sign-in in the page), so don't put
either in a store build before you have updated sections 3 and 5. An iOS build with uploads also needs the camera and
microphone texts back in `Info.plist`, or iOS ends the app when someone picks the camera ([mobile README](README.md)).

## 1. What only the owner can do

These need a person with the company's accounts. None can be done from this repository.

| Store | Once |
|---|---|
| All | Publish the [privacy policy](https://ci.computer/privacy/companion-atlas) and [support](https://ci.computer/support/companion-atlas) pages. Reviewers open both. |
| All | Give reviewers a Companion Memory with sample memories and an account on it, for the optional connection. It must be v2026.12.15 or later, because an older one does not accept **Connect with Companion**. For an address and a password v2026.12.1 is enough; before that, the sign-in ends after about five minutes. |
| Apple | Accept the current agreements, answer the EU trader question, and give a review contact (name, phone, email). |
| Apple, for the Mac | Add the macOS platform to the app record. Make a Mac Installer Distribution certificate, and a Mac App Store profile for `com.companionintelligence.atlas`. |
| Google Play | The app is there, with build 13. Keep its upload key out of git. To upload with `mobile-release.yml`, make a service account. Make the declarations for precise location and trader status in time (section 9). |
| Microsoft | Open a Partner Center account and reserve the name. Copy the three names on its Product identity page into the repository variables `MSIX_IDENTITY_NAME`, `MSIX_PUBLISHER` and `MSIX_PUBLISHER_DISPLAY_NAME`. |
| Meta Horizon | Create the app **before 15 January 2027** (section 9), make a signing key, and answer the privacy questions. Before you submit it, keep Cloudflare's measurement script off the website (section 7). |
| GitHub | Protect `main` and the `production` environment before adding any signing secret. |

## 2. Listing

The text for each field is a file in [`docs/store-listing`](../../docs/store-listing), and
`viewer-react/test/store-listing.test.ts` keeps each one inside its store's limit.

| | Apple | Google Play | Microsoft | Meta Horizon |
|---|---|---|---|---|
| Category | Travel, then Lifestyle | Travel & Local | Travel | Apps, with the genre Travel & Exploration |
| Price | Free, no purchases, no ads | Same | Same | Same |
| Copyright | 2026 LifeScope Inc. | | | |

Links, the same everywhere: website `https://atlas.ci.computer`, privacy
`https://ci.computer/privacy/companion-atlas`, support `https://ci.computer/support/companion-atlas`,
contact `hello@ci.computer`.

The Mac app is a second platform on the same App Store record. Its description and review notes are its own
([`mac`](../../docs/store-listing/mac)). Name, subtitle, keywords and promotional text are the ones for iPhone.

### Pictures

| Store | Needed |
|---|---|
| App Store, iPhone | 1206 x 2622 or 1179 x 2556 (required), 1320 x 2868 (recommended). PNG or JPEG without transparency, up to 10 |
| App Store, iPad | 2064 x 2752 |
| Mac App Store | 1280 x 800, 1440 x 900, 2560 x 1600 or 2880 x 1800, up to 10 |
| Google Play | Icon 512 x 512, feature graphic 1024 x 500, 4 to 8 phone pictures at 1080 x 1920, at least 4 for tablets. From April 2027 also three for foldables: the inner screen at 1:1 and at 4:3, and the outer screen at 10:16. Play takes them already |
| Microsoft | At least one PNG at 1366 x 768 or larger, four suggested; logo 300 x 300 |
| Meta Horizon | Five from inside the headset view at 2560 x 1440. Covers 2560 x 1440, 1440 x 1440, 1008 x 1440 and 1080 x 360, hero 3000 x 900, icon 512 x 512. All PNG without transparency. Optional: a background and a transparent foreground for the spatial icon, 512 x 512 each |

Take them from the finished build on a real simulator, emulator or device, never from a mock-up or a loading
screen. Show the map, or a stop whose photo is CC0 or in the public domain: Coit Tower, Notre-Dame, the
Sphinx, Singapore, Senso-ji, Sydney Harbour Bridge, Auckland Harbour Bridge or the Eiffel Tower. Keep the map
credit in the picture. A photo under CC BY or CC BY-SA needs its own credit there too.

Google Play has a field that describes each picture for people who cannot see it, and Microsoft one for a caption.
[google-play/picture-descriptions.txt](../../docs/store-listing/google-play/picture-descriptions.txt) has a line
for each, in this order: globe, memory, guided journey, own map, Map panel, list.

## 3. Privacy answers

**What leaves the device.** Every request also shows the service the device's network address.

| Goes to | When | What |
|---|---|---|
| EOX (map pictures) | At launch and as the map moves | Which squares of the map |
| NASA, OpenTopoMap, USGS, OpenSeaMap | After choosing that map or layer | The same; NASA also gets the date |
| Photon by komoot by default (place search) | When the person looks a place up, types with **Places** chosen, or asks for a pin's address | Search text. The open memory's area rounded to 0.1° only with permission for that search session. A pin's coordinates rounded to four decimals on address lookup. |
| Wikipedia | On request | A place, rounded to about a kilometer |
| Meteostat | On request | A weather station and a year |
| Google Maps, in the person's browser | When they open it from **Street View** | The place of the stop, the place they looked up, or the middle of the map, to about a meter |
| The person's Memory | After they connect one | Sign-in, what they ask to see, and a scrapbook or the open map when they save it there |
| Companion Portal (`hub.ci.computer`) | After they choose the Companion approval | Sign-in; its token carries name, email and account id |
| Hosts named in a story or a layer someone opens | When it is shown; for a map layer, also as the map moves | For a map layer, which squares of the map. Otherwise nothing more |

The apps have no analytics, crash reports, ads or tracking. The website can differ: Cloudflare can add a script to its
pages that measures how they load. The Quest app shows the website, so section 7 says how to keep that script off.

The device's own position is read only after the person turns it on and only while Atlas is on screen. It is never saved or
sent. **Show my location** also moves the map there once, so the map service is asked for pictures of that area. Atlas
remembers the last map view on the device. That can be the area around the person, if they go there on the map themselves.
The view that Atlas opens at their position is not kept. Opened map files are read on the device.

A Memory password goes only to that Memory and is never kept. The Memory then makes a key for the device, which it lists as
"Companion Atlas (iOS)" or "Companion Atlas (Android)". That key, or the Companion approval, stays in the Keychain, or on
Android in a file sealed with a Keystore key.

A server that a person runs is not us, but the company also hosts Memory servers, so the answers count what
goes to a Memory as collected.

**Apple, App Privacy.** Collects data: yes. Tracking: no. Purpose of every row: App Functionality.

| Data | Linked to the person |
|---|---|
| Name, Email Address, User ID | Yes |
| Precise Location (places in saved scrapbooks and hosted memories) | Yes |
| Other User Content (titles, captions, notes) | Yes |
| Photos or Videos (a picture stored inside a story file) | Yes |
| Search History (place searches) | No |

A picture stored inside an Atlas story file is sent when the person saves that story to a Memory, so photos count. Other
photos and videos are saved as links. Everything else is not collected.
[`PrivacyInfo.xcprivacy`](ios/App/App/PrivacyInfo.xcprivacy) says the same, and the two must stay in step.

**Google Play, Data safety.** Collects data: yes. Encrypted in transit: yes. People can ask for deletion: yes.

| Data | Collected | Shared | Optional | Why |
|---|---|---|---|---|
| Name, email address, user IDs | Yes | No | Yes | App functionality, account management |
| Precise location | Yes | No | Yes | App functionality |
| In-app search history | Yes | No | Yes | App functionality |
| Other user-generated content | Yes | No | Yes | App functionality |
| Photos | Yes | No | Yes | App functionality |

"Shared" is No because each transfer to an outside service follows something the person asked for, with a notice next
to it. Delete account: `https://ci.computer/support/companion-atlas#delete-account`. Delete data:
`https://ci.computer/support/companion-atlas#delete-data`. Those sections have the steps, what is kept and for how long, and
a way for people who cannot sign in.

**Microsoft.** The app can reach personal information: yes, with the policy address above. **Meta.** Atlas uses no
Platform SDK feature that returns user data, so no Data Use Checkup. The Quest app shows the live website, which also
uses Cesium ion and Google; the policy covers both. The listing says that there is no analytics. That is true only once
Cloudflare's script is off the website, so take that step in section 7 first.

## 4. Age rating

**Apple.** Every question is None or No. The ones worth a thought: Unrestricted Web Access is No, because
links open in the browser, and the one page shown over the app, the Companion approval, has no address field. User-Generated Content is No, because nobody can publish from the app. Shared Location is
No, because no other person sees it. Expected result: 4+. Not made for kids.

**Google Play, Microsoft and Meta** use the IARC form: an app, not a game; nothing violent, sexual or frightening; no
gambling, drugs or strong language; people cannot talk to each other or exchange content; location is not shared with other
people; no purchases; not a browser. Expect the lowest rating. Meta's age group: Teens and Adults (13+).

If the sample's photographs change, look at every new one before answering again.

## 5. Accounts and deletion

- Atlas makes no accounts, and everything but a person's own Memory works without one.
- The Companion approval opens the Portal, where people can also sign up. Its account is deleted at
  `https://hub.ci.computer/user-settings`.
- An account on a Memory is deleted inside Atlas. The server ends it at once and erases its data after its own
  waiting period, 30 days unless the operator changed it. The only administrator of a Memory that others use is
  asked who takes over.
- **Disconnect** ends the sign-in on the server and removes it from the device. If the server cannot be reached, it is
  still removed here, and Atlas shows where to end it. When the person made drawings, scenes, map layers or a scrapbook
  draft for that Memory, it first asks whether to keep them on the device, for the same account only, or to delete them.
  While Atlas does not know the account, it asks nothing and the work stays on the device.
- **Delete everything on this device**, in About Atlas, removes maps, drafts, settings and sign-ins. What was saved to a
  Memory stays there.
- The phone apps keep a second copy of what people make, and of added files up to 5 MB, in their own files, because a
  phone may clear a web page's storage. Neither that copy nor a sign-in goes into a backup or to a new phone, and the button above removes both.

## 6. Encryption

The apps use the operating system's HTTPS and secure storage, and add no encryption of their own. Apple:
`ITSAppUsesNonExemptEncryption` is `false`. Google, Microsoft and Meta: standard encryption only. **Owner:** confirm.

## 7. Versions, signing and uploading

[`ios/version.xcconfig`](ios/version.xcconfig) holds one version name and one build number for both phone stores. Raise the
build number for every upload, to any store, and never use one twice. The version name must match the one on the App
Store page exactly. Package names are final once published: `com.companionintelligence.atlas` on phones and desktops,
`com.companionintelligence.atlas.quest` on Quest.

`mobile-release.yml` and `native-release.yml` build everything and are started by hand. They sign or upload only when a
run from `main` asks for it. A platform with none of its secrets still builds, unsigned, and the run summary says why; one
with only some of them stops and names what is missing. Each secret is listed at the top of its workflow and belongs in the
protected `production` environment. The Android job also checks the permissions against a fixed list. Nothing in this
repository sends a build to review or releases it.

**The two desktop stores.** Both packages come from `native-release.yml`.

- Mac App Store: `mac_app_store=true` with `sign=true` makes the signed `.pkg`, and `mac_app_store_upload=true` also sends
  it to App Store Connect. The build number is the number and attempt of the run, so it is always new.
- Microsoft Store: `microsoft_store=true` makes `microsoft-store-x64` and `microsoft-store-arm64`. Upload both to Partner
  Center, which signs them. The Store takes versions from 1.0.0.

To build and sign on a Mac instead, see the [mobile README](README.md).

**Meta Quest.** The app is a small Android package that opens `https://atlas.ci.computer/headset/` in VR, so the website
is the app. Deploy it first; after that only a new name, icon, version or packaging needs an upload. Its settings are in
[`../quest/twa-manifest.json`](../quest/twa-manifest.json). Atlas has no in-app purchases. Leave Horizon Billing off
and omit its optional `applicationId` field. Use the registered Horizon app ID for the dashboard upload.
Raise `appVersionCode` for every upload. Keep the signing key outside the repository. The packaging step was written
against version 1.24.1 of Meta's tool (`npm i -g @meta-quest/bubblewrap-cli`). After a new version of the tool, compare its
libraries with `QUEST_PACKAGE` in `scripts/third-party-notices.mjs`.

```sh
cd viewer-react/quest
bubblewrap update --skipVersionUpgrade    # reads the icons and the manifest from the live site
node ../scripts/patch-quest-twa.mjs
bubblewrap build --signingKeyPath=<key> --signingKeyAlias=atlas-quest
```

The tool runs on JDK 17. `bubblewrap build --skipSigning` tries the same steps without a key.

The passwords go in `BUBBLEWRAP_KEYSTORE_PASSWORD` and `BUBBLEWRAP_KEY_PASSWORD`. Check `app-release-signed.apk` with
`aapt2 dump badging` and `apksigner verify --verbose`. Then put the key's SHA-256 fingerprint in
[`../public/.well-known/assetlinks.json`](../public/.well-known/assetlinks.json) and deploy the website again. Without it
Android does not trust the app with the page:

```json
[{
  "relation": ["delegate_permission/common.handle_all_urls"],
  "target": {
    "namespace": "android_app",
    "package_name": "com.companionintelligence.atlas.quest",
    "sha256_cert_fingerprints": ["AA:BB:..."]
  }
}]
```

**Before you submit the Quest app, check that the website has no measurement script.** Cloudflare adds one to a site's
pages, and on 2026-12-21 the live pages had it. From 1.0.0 on, [`../public/_headers`](../public/_headers) asks Cloudflare to
send the pages unchanged, which [keeps the script out](https://developers.cloudflare.com/web-analytics/faq/).
`deploy-cloudflare.yml` looks at the live page after each deploy and ends with an error if the script is there. To look
yourself, ask the way a browser does, because a plain `curl` never gets the script. This has to print 0:

```sh
curl -s -H 'Accept: text/html' https://atlas.ci.computer/headset/ | grep -c cloudflareinsights
```

If it prints more, add a
[configuration rule](https://developers.cloudflare.com/rules/configuration-rules/create-dashboard/) to the website's zone in
the Cloudflare dashboard: hostname `atlas.ci.computer`, setting **Disable Real User Monitoring (RUM)**.

## 8. Before pressing Submit

1. The build number is new, and the build has been opened on a real device of each kind the listing names.
2. The privacy and support pages open without a sign-in and describe this version.
3. The reviewer's Memory answers from outside the company network, and its account still works.
4. The listing text is true for this build: file types, map styles, number of stops.
5. The pictures show this build.
6. For the Quest app, the website carries no measurement script (section 7).

**What reviewers may ask about**

- **Apple 4.2 (more than a website).** The viewer is in the app, not loaded from the web, and the app adds opening map files
  from other apps, saving and sharing through the system, location, local alerts and secure storage. The review notes say so.
- **Apple 2.1 (a sign-in needs a demo account).** Hence the reviewer's Memory above.
- **Microsoft, the `runFullTrust` capability.** Partner Center asks why the package has it. Use this text:

  > Atlas is an ordinary desktop program that shows its pages with WebView2. It runs as the person who started it and
  > installs no service, driver or start-up item.

- **Microsoft 11.16 (live generative AI).** The desktop app can polish a caption, or draft one from a photo, with a model
  that the person runs in Ollama on the same computer. On Windows, Ollama answers Atlas only after `OLLAMA_ORIGINS` is set
  to `http://tauri.localhost` and Ollama has been restarted. The description says both. Say them in Partner Center too, so
  that a tester can try it, and name Help > Support as the way to report a problem.
- **Google Play, precise location.** Play Console asks for a declaration, which is required from 27 January 2027
  ([Google's page](https://support.google.com/googleplay/android-developer/answer/17033915)). Choose "area-specific
  actions" and use this text:

  > Nearby memories: while Atlas is open and the person has switched this on, Atlas compares the phone's position with the
  > places in their own memories, on the device, again and again as they move, and shows an alert within 300 meters. An
  > approximate position covers about 3 square kilometers, so it cannot tell whether the person is that close. The location
  > button is meant for a position at one moment, and on Android 16 and earlier it asks for this same permission. The
  > position is kept in memory. It is never stored, sent or read in the background. Atlas remembers the last map view on the
  > phone. That can be the area around the person, if they go there on the map themselves. The view that Atlas opens at
  > their position is not kept.

  On screen the switch is called "Nearby memory alerts". If Google refuses, build without the feature; the
  [mobile README](README.md) says how, under "Precise location".

## 9. Rules with a date

| From | Store | Rule | Atlas |
|---|---|---|---|
| 15 January 2027 | Meta Horizon | Immersive apps created from this day must target Android API 34 | The package does (`scripts/patch-quest-twa.mjs`). Create the record before then all the same |
| 27 January 2027 | Google Play | Declaration for precise location | Text above |
| 1 February 2027 | Google Play | 16 KB memory pages | No native code; the release checks it |
| 1 February 2027 | Google Play | Trader declaration | **Owner** |
| 1 February 2027 | Apple | Developer ID certificates from Apple's first authority expire | Sign with one from the G2 authority; the release warns about an older one |
| 15 February 2027 | Google Play | A limit on memory use, for example 2 GB on phones with 4 GB | At most about 450 MB on an emulated phone with 4 GB. Not measured on a real one |
| April 2027 | Apple | Built with the iOS 27 SDK; pictures for iPhone Duo with the 27.1 SDK | The release uses Xcode 27 |
| April 2027 | Google Play | Three foldable pictures (section 2), and an app that fills a foldable's screen and keeps its state when the phone folds | To do. Not tried on a foldable yet |
| April 2027 | Google Play | A sign-in that comes back on a new phone without a tap (Restore Credentials) | To do. Today a sign-in stays on one phone (section 5) |
| August 2027 | Google Play | Target API 37. From then on Google requires its location button wherever a precise position is needed only for a moment | Now 36. "Show my location" uses an approximate position, so nothing needs the button |
