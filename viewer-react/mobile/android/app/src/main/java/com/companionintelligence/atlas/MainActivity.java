package com.companionintelligence.atlas;

import android.content.Intent;
import android.content.res.Configuration;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import androidx.core.view.WindowCompat;
import androidx.lifecycle.Lifecycle;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {

    private static final long LOOP_MS = 30_000;

    /** When the web view was last replaced. It outlives the activity, which is replaced with it. */
    private static long replacedAt = -LOOP_MS;

    /** What another app opened while there was no page to hand it to. The next activity takes it. */
    private static Intent waiting;

    /** Android ended the web view's process while the app was off screen. */
    private boolean webViewGone;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // An activity that comes back still has the intent that first started it. The file in it was
        // opened then.
        if (savedInstanceState != null) setIntent(waiting == null ? new Intent(Intent.ACTION_MAIN) : waiting);
        waiting = null;

        registerPlugin(AtlasKeychainPlugin.class);
        registerPlugin(AtlasShellPlugin.class);
        bridgeBuilder.addWebViewListener(
            new WebViewListener() {
                @Override
                public boolean onRenderProcessGone(WebView webView, RenderProcessGoneDetail detail) {
                    return replaceWebView();
                }
            }
        );
        super.onCreate(savedInstanceState);
        matchTextSize(getResources().getConfiguration());

        // Android 15+ already draws behind the system bars. On older releases the
        // theme makes them transparent and SystemBars handles cutouts and the IME.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        }

        if (getBridge() != null && !getBridge().isMinimumWebViewInstalled()) {
            getBridge().getWebView().loadUrl("file:///android_asset/update-webview.html");
        }
    }

    /**
     * Android ends the web view's process when memory runs low, or when the page crashes it, and then
     * ends any app that leaves this unanswered. Starting the activity again brings a new web view.
     */
    private boolean replaceWebView() {
        long now = SystemClock.elapsedRealtime();
        // A page that keeps crashing would start over for ever.
        if (now - replacedAt < LOOP_MS) return false;
        replacedAt = now;
        // Off screen, a new globe would only take the memory Android is short of.
        if (getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED)) recreate();
        else webViewGone = true;
        return true;
    }

    @Override
    public void onStart() {
        super.onStart();
        if (webViewGone) recreate();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        // Capacitor would tell the page that is gone.
        if (webViewGone) waiting = intent;
        else super.onNewIntent(intent);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        matchTextSize(newConfig);
    }

    /**
     * The web view reads the phone's text size only when it is made. Android offers up to 200 percent,
     * and the page has room for that in a window 480 dp high. On a phone held sideways it stops
     * earlier: at 150 percent where the screen is 360 dp high.
     */
    private void matchTextSize(Configuration phone) {
        if (getBridge() == null) return;
        int room = Math.max(100, phone.screenHeightDp * 100 / 240);
        getBridge().getWebView().getSettings().setTextZoom(Math.min(Math.round(phone.fontScale * 100), room));
    }
}
