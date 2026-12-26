# Offline driving on iOS

From the client directory with its npm dependencies installed, select a trusted regional catalog. Run these commands before the regular iOS build. The second command exercises the supplied Andorra fixture.

```sh
node mobile/ios/offline/prepare.mjs /absolute/path/to/device-maps/regions
node mobile/ios/offline/check.mjs
```

The first command stages the catalog, verified CIMAP files, bundled route code and English PCM under `mobile/ios/App/App/ci-drive`. The folder reference in the Xcode target preserves file names. Rebuild after changing regions. Do not put unrelated files there. Ordinary checkouts have a placeholder and skip the native driving button until a catalog is present. Web cache and native app resources are independent.

Build the web client with `CI_LOCAL_ONLY=true` or `VITE_CI_LOCAL_ONLY=true`, then sync the iOS shell. The Vite build sets the existing `ci-local-only` marker in the bundled HTML. The Swift compilation condition `CI_LOCAL_ONLY` also forces native startup. Use both for a private Release build. Xcode can read the marker locally even when it runs separately from Vite.

The private iOS screen lists installed regions. Tap **Offline directions** to plan a drive without starting WebKit. **Explore the globe** starts the original Capacitor explorer. Opening it can cause a system resolver attempt even before any page loads. Regular builds still open the explorer directly. See the [launch code](../App/App/OfflineDrive/OfflineDrivePlugin.swift) and the delivery’s `ios-test/zero/run.py` and `ios-test/zero/compare.py` Simulator checks. The latter exercises the explorer separately.

Choose a regional map, enter coordinates in latitude, longitude order or select a local match. **Use GPS** fills in the origin. **Find route** shows the preview. Start the trip while parked with the app active. Grant precise location while using the app. **Stop driving** ends guidance. Allow for static maps, local road constraints and incomplete addresses.

The [engine check](check.mjs) covers search, missed fixes off the road graph, route progress, voice selection, rerouting and arrival. The delivery's `ios-test/replay.py` exercises [DriveSession](../App/App/OfflineDrive/DriveSession.swift) and [DriveVoice](../App/App/OfflineDrive/DriveVoice.swift) in the iOS Simulator. The [native entry point](DriveApp.swift) belongs in the standalone target only. Do not ship the test recorder or network instrumentation.

The location manager uses [background location updates](https://developer.apple.com/documentation/corelocation/cllocationmanager/allowsbackgroundlocationupdates) for an active trip. The audio session uses [voice prompts](https://developer.apple.com/documentation/avfaudio/avaudiosession/mode-swift.struct/voiceprompt). There is no location-history file, browser timer or network routing fallback in this screen. End the trip before force-quitting. A terminated app cannot continue guidance.
