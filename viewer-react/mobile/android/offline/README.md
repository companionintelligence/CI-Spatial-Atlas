# Android offline driving

The optional navigation module adds a native driving screen to this app. Choose **Offline directions → Drive with screen locked**. Pick a place or coordinates in a packaged region. **Use GPS** reads a foreground fix for the origin. **Find route** previews a drive. **Start driving** requires precise location and enabled notifications. The Android location foreground service starts from this screen. Repeat, mute and stop are available in the app and its notification.

Navigation uses Android GPS_PROVIDER, a car graph compiled from the same checked OsmAnd export as the browser, bundled tiles, local search and indexed English PCM. The service computes turns and recalculates a route on its own thread. No WebView or Android TTS provider supplies guidance. A low quality or stale fix suspends instructions. Arrival, manual stop or loss of permission ends GPS tracking. Trips live in memory. Service death, a force stop or a reboot requires a new start. The service never requests ACCESS_BACKGROUND_LOCATION or automatically starts at boot.

## Two builds

- **Private navigation edition** packages the native navigator alone under the app ID with an additional `.offline` suffix. It has no internet permission, WebView, account, remote tile source or remote speech service. The launcher opens this app's driving screen. Use Android 8 or newer.
- **Full Android app** keeps its existing internet permission. Set `VITE_CI_LOCAL_ONLY=true` on the web build and `CI_DEVICE_MAPS` to an absolute device catalog directory on the Android build. Run the normal Capacitor Android sync and Gradle build. Only this opt-in Gradle configuration includes the navigation library, service and region assets. The bridge opens a private activity. The user reviews the route there before starting GPS. For the full shell, follow the existing project's Android setup and signing instructions. The iOS and ordinary web versions retain foreground guidance.

Use the trusted `device-maps/regions` directory from the delivery. The packer verifies the source map checksum and voice before compiling the road table and tile data. The Android map travels with the APK. To update the region, build and install a newly signed APK from the desired catalog. Multiple packaged regions appear under **Choose region**. Only the chosen map is used for each route.

## Build the private edition

Run in this directory with Python 3.11+, JDK 21 on PATH, Android SDK platform 36 and build tools 36.0.0 under `ANDROID_HOME`. The example produces an unsigned APK. For a sideload test key, add `--keystore /path/to/test.p12 --alias ci-navigation` and provide its password in `CI_APK_PASSWORD`. Keep signing keys outside the project.

```sh
python3 -B apk.py "$CI_DEVICE_MAPS" /tmp/navigation-unsigned.apk
```

## Check the Andorra drive

The [route tests](test/RouteTest.java) use the Andorra car graph. They cover outbound, return, detour, restricted coverage, GPS loss, turn phases and arrival. The delivery also includes `phone-test/replay.py`, `phone-test/controls.py`, `phone-test/shell-check.py` and `phone-test/audit.py` for the locked Android replay, service lifecycle, shell handoff and evidence.

```sh
out=$(mktemp -d)
python3 -B pack.py "$CI_DEVICE_MAPS" "$out/maps"
src=src/main/java/com/companionintelligence/navigation
javac -d "$out/classes" "$src/RoadMap.java" "$src/Guidance.java" test/RouteTest.java
java -Xmx175m -cp "$out/classes" com.companionintelligence.navigation.RouteTest "$out"/maps/ci-drive/81d037*.bin
```

The phone uses a compact static road graph. Paths can differ from the Hub router. Live traffic, lane guidance and dynamic restrictions are outside this version. The supplied Andorra data is © OpenStreetMap contributors under [ODbL 1.0](https://www.openstreetmap.org/copyright).
