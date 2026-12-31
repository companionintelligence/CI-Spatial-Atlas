import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Capacitor config for the Companion Atlas iOS + Android shell.
 *
 * The shell ships the viewer-react Vite build as-is (`webDir` -> ../dist, i.e.
 * viewer-react/dist); there is no separate mobile UI. Build the web bundle
 * first (`npm run build` at the repo root, or `npm run build` in this
 * directory, which does both), then `npx cap sync`.
 *
 * Runtime configuration is baked into that bundle at build time, exactly as it
 * is for the web image: VITE_CESIUM_ION_TOKEN, VITE_GOOGLE_MAPS_API_KEY,
 * VITE_MEMORY_URL, ... (see viewer-react/.env.example). The app has no address
 * bar, so the `?memory=` / `?story=` URL parameters the browser build accepts
 * have no equivalent inside it: a shell that should open a Memory by itself needs
 * VITE_MEMORY_URL set when the web bundle is built. Without it the shell opens
 * the bundled story, labelled "Sample journey", or the person's own map.
 */
const config: CapacitorConfig = {
  appId: 'com.companionintelligence.atlas',
  appName: 'Companion Atlas',
  webDir: '../dist',
  // Public map servers ask an app to say what it is.
  appendUserAgent: 'CompanionAtlas (+https://atlas.ci.computer)',
  server: {
    // Android serves the bundle from https://localhost (iOS: capacitor://localhost).
    // Companion-Memory allows both out of the box (nativeAppOrigins in
    // backend/apps/api/src, with credentials), so a Memory server needs no
    // CORS_ALLOWED_ORIGINS entry for this shell.
    androidScheme: 'https',
    // No errorPath: Capacitor would show that page after any failed or cancelled load, on iOS too.
  },
  // Atlas night-space background (--background in CI-Common tokens) behind the web view,
  // so the safe-area strips and any overscroll are the app colour, not white.
  backgroundColor: '#020f18',
  ios: {
    // The web view runs edge to edge, and the CSS pads the top bar and the tab bar with
    // env(safe-area-inset-*). 'always' also insets the web view natively: the layout viewport
    // shrinks by the home indicator, so the tab bar sat 34pt above the bottom of the screen
    // with a blank band under it. 'never' keeps env() as the one source of the iOS insets.
    contentInset: 'never',
    // Capacitor defaults this to false, which switches pinch-zoom off for the whole web
    // view and fails WCAG 1.4.4 (Resize text). Cesium's canvas keeps its own pinch
    // gesture; this is what lets people enlarge the panels and text around it.
    zoomEnabled: true,
  },
  android: {
    // Core SystemBars manages both bars on Android. Keep the legacy StatusBar plugin
    // on iOS only so two plugins never compete to style the Android window.
    includePlugins: [
      '@capacitor/browser',
      '@capacitor/geolocation',
      '@capacitor/local-notifications',
      '@capacitor/splash-screen',
    ],
    // Same reason as ios.zoomEnabled: the Android default is false.
    zoomEnabled: true,
    // The first Chrome with color-mix(), which the interface colours are made of. An older
    // web view draws panels with no background over the globe, so MainActivity shows
    // android/app/src/main/assets/update-webview.html there instead.
    minWebViewVersion: 111,
  },
  plugins: {
    SplashScreen: {
      // Atlas night-space background (--background in CI-Common tokens).
      backgroundColor: '#020f18',
      // The longest it stays, for a slow phone. The page takes it away as soon as its own loading
      // screen is there (viewer-react/src/native/splash.ts).
      launchShowDuration: 3000,
      launchAutoHide: true,
      launchFadeOutDuration: 300,
      showSpinner: false,
    },
    LocalNotifications: {
      // The mark in the status bar, white there, and its colour in the opened alert (Android).
      smallIcon: 'ic_stat_atlas',
      iconColor: '#00a9a7',
    },
    StatusBar: {
      // Light glyphs on the dark iOS status bar.
      style: 'DARK',
    },
    SystemBars: {
      // Match index.html before the first paint, so modern WebViews do not jump from
      // native padding to CSS insets as soon as the viewport meta tag is detected.
      initialViewportFitValueHint: 'cover',
      insetsHandling: 'css',
      style: 'DARK',
    },
  },
};

export default config;
