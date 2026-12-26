# Offline driving on iOS

From the client directory with its npm dependencies installed, select a trusted regional catalog. Run these commands before the regular iOS build. The second command exercises the supplied Andorra fixture.

```sh
node mobile/ios/offline/prepare.mjs /absolute/path/to/device-maps/regions
node mobile/ios/offline/check.mjs
```

The first command stages the catalog, verified CIMAP files, bundled route code and English PCM under `mobile/ios/App/App/ci-drive`. The folder reference in the Xcode target preserves file names. Rebuild after changing regions. Do not put unrelated files there. Ordinary checkouts have a placeholder and skip the native driving button until a catalog is present. Web cache and native app resources are independent.

Build the client with `VITE_CI_LOCAL_ONLY=true`, sync the iOS shell and use **Offline directions → Drive with screen locked**. Choose a regional map, enter coordinates in latitude, longitude order or select a local match. **Use GPS** fills in the origin. **Find route** shows the preview. Start the trip while parked with the app active. Grant precise location while using the app. **Stop driving** ends guidance. Allow for static maps, local road constraints and incomplete addresses. Use the standalone navigation product when the whole app must work without the Hub. The full shell can still run unrelated features.

The [engine check](check.mjs) covers search, missed fixes off the road graph, route progress, voice selection, rerouting and arrival. The delivery's `ios-test/replay.py` exercises [DriveSession](../App/App/OfflineDrive/DriveSession.swift) and [DriveVoice](../App/App/OfflineDrive/DriveVoice.swift) in the iOS Simulator. The [native entry point](DriveApp.swift) belongs in the standalone target only. Do not ship the test recorder or network instrumentation.

The location manager uses [background location updates](https://developer.apple.com/documentation/corelocation/cllocationmanager/allowsbackgroundlocationupdates) for an active trip. The audio session uses [voice prompts](https://developer.apple.com/documentation/avfaudio/avaudiosession/mode-swift.struct/voiceprompt). There is no location-history file, browser timer or network routing fallback in this screen. End the trip before force-quitting. A terminated app cannot continue guidance.
