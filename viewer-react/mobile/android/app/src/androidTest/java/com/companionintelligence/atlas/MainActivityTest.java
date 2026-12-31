package com.companionintelligence.atlas;

import static org.junit.Assert.assertTrue;

import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.WebView;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.runner.MonitoringInstrumentation;
import androidx.test.runner.intercepting.SingleActivityFactory;
import com.getcapacitor.CapConfig;
import com.getcapacitor.JSObject;
import org.junit.After;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Which page the app shows first. */
@RunWith(AndroidJUnit4.class)
public class MainActivityTest {

    /** The app on a device whose web view is too old: it asks for a version that nobody has. */
    private static class WithAnOldWebView extends MainActivity {

        @Override
        @SuppressWarnings("deprecation") // CapConfig.Builder has no way to set this version.
        public void onCreate(Bundle savedInstanceState) {
            JSObject android = new JSObject().put("minWebViewVersion", 100_000);
            config = new CapConfig(getAssets(), new JSObject().put("android", android));
            super.onCreate(savedInstanceState);
        }
    }

    private final MonitoringInstrumentation device = (MonitoringInstrumentation) InstrumentationRegistry.getInstrumentation();

    @After
    public void backToTheRealApp() {
        device.useDefaultInterceptingActivityFactory();
    }

    @Test
    public void theViewerStarts() {
        assertFirstPage("https://localhost/");
    }

    @Test
    public void anOldWebViewShowsWhatToUpdate() {
        device.interceptActivityUsing(
            new SingleActivityFactory<MainActivity>(MainActivity.class) {
                @Override
                protected MainActivity create(Intent intent) {
                    return new WithAnOldWebView();
                }
            }
        );
        assertFirstPage("file:///android_asset/update-webview.html Update needed | Companion Atlas");
    }

    /** Starts the app and gives the page 30 seconds. Its address and title begin with this. */
    private void assertFirstPage(String wanted) {
        Intent start = new Intent(Intent.ACTION_MAIN)
            .setClass(device.getTargetContext(), MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        WebView page = ((MainActivity) device.startActivitySync(start)).getBridge().getWebView();
        String[] shown = { "" };
        long end = SystemClock.uptimeMillis() + 30_000;
        while (!shown[0].startsWith(wanted) && SystemClock.uptimeMillis() < end) {
            SystemClock.sleep(200);
            device.runOnMainSync(() -> shown[0] = page.getUrl() + " " + page.getTitle());
        }
        assertTrue(shown[0], shown[0].startsWith(wanted));
    }
}
