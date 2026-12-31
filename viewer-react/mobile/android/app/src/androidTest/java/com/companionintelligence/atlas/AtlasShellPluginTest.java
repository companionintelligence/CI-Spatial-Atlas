package com.companionintelligence.atlas;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.core.content.FileProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.runner.lifecycle.ActivityLifecycleCallback;
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry;
import androidx.test.runner.lifecycle.Stage;
import com.getcapacitor.JSObject;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Saving a file and opening one. The test answers in place of the person at Android's save screen. */
@RunWith(AndroidJUnit4.class)
public class AtlasShellPluginTest {

    private static final String KML = "application/vnd.google-earth.kml+xml";
    private static final byte[] MAP = "<kml>Zürich</kml>".getBytes(StandardCharsets.UTF_8);

    private final Instrumentation device = InstrumentationRegistry.getInstrumentation();
    private final Context app = device.getTargetContext();
    private final String ownFiles = app.getPackageName() + ".fileprovider";
    /** Where an export waits while the save screen is open. */
    private final File exports = new File(app.getCacheDir(), "exports");

    private MainActivity activity;

    @Before
    public void emptyExports() {
        exports.mkdirs();
        for (File file : exports.listFiles()) assertTrue(file.delete());
    }

    @Test
    public void anExportGoesToThePlaceThatWasChosen() throws Exception {
        // Any place with a content address will do, and this one needs no other app.
        File place = new File(exports, "chosen.kml");
        assertEquals("{}", save(Activity.RESULT_OK, FileProvider.getUriForFile(app, ownFiles, place)).toString());
        assertArrayEquals(MAP, Files.readAllBytes(place.toPath()));
        assertArrayEquals("no second copy stays behind", new String[] { "chosen.kml" }, exports.list());
    }

    @Test
    public void aSaveScreenThatIsClosedLeavesNothing() throws Exception {
        assertEquals("{}", save(Activity.RESULT_CANCELED, null).toString());
        assertEquals(0, exports.list().length);
    }

    @Test
    public void anExportThatCannotBeWrittenSaysSoAndLeavesNothing() throws Exception {
        JSObject answer = save(Activity.RESULT_OK, Uri.parse("content://com.example.gone/1"));
        assertEquals("The file couldn’t be saved.", answer.getString("error"));
        assertEquals(0, exports.list().length);
    }

    @Test
    public void aFileThatStartsTheAppWaitsForThePage() throws Exception {
        start(new Intent(Intent.ACTION_VIEW, Uri.parse("content://com.example.files/7/my%20trip.kml")));
        JSObject opened = page().answer();
        assertEquals("my trip.kml", opened.getString("name"));
        assertEquals("content://com.example.files/7/my%20trip.kml", opened.getString("url"));
    }

    @Test
    public void onlyWhatAnotherAppOffersIsOpened() throws Exception {
        start(new Intent(Intent.ACTION_MAIN));
        bring(new Intent(Intent.ACTION_VIEW, Uri.parse("content://" + ownFiles + "/exports/own.kml")));
        bring(new Intent(Intent.ACTION_VIEW, Uri.fromFile(new File(app.getFilesDir(), "own.kml"))));
        bring(new Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, Uri.parse("content://com.example.files/shared.kml")));
        assertEquals("the first that was let through", "shared.kml", page().answer().getString("name"));
    }

    /** Saves MAP. The save screen answers with this result and place. */
    private JSObject save(int result, Uri place) throws Exception {
        start(new Intent(Intent.ACTION_MAIN));
        Intent[] asked = new Intent[1];
        Instrumentation.ActivityMonitor saveScreen = new Instrumentation.ActivityMonitor() {
            @Override
            public Instrumentation.ActivityResult onStartActivity(Intent intent) {
                if (!Intent.ACTION_CREATE_DOCUMENT.equals(intent.getAction())) return null;
                asked[0] = intent;
                return new Instrumentation.ActivityResult(result, new Intent().setData(place));
            }
        };
        device.addMonitor(saveScreen);
        try {
            String data = Base64.encodeToString(MAP, Base64.NO_WRAP);
            Call call = new Call("save", new JSObject().put("name", "My trip.kml").put("type", KML).put("data", data));
            shell().save(call);
            JSObject answer = call.answer();
            assertEquals("My trip.kml", asked[0].getStringExtra(Intent.EXTRA_TITLE));
            assertEquals(KML, asked[0].getType());

            // The thread that wrote the file deletes the waiting copy after it has answered.
            CountDownLatch done = new CountDownLatch(1);
            activity.getBridge().execute(done::countDown);
            assertTrue(done.await(20, TimeUnit.SECONDS));
            return answer;
        } finally {
            device.removeMonitor(saveScreen);
        }
    }

    /** Starts the app without its page, which would take an opened file before the test does. */
    private void start(Intent intent) {
        ActivityLifecycleCallback noPage = (started, stage) -> {
            if (stage == Stage.CREATED) ((MainActivity) started).getBridge().getWebView().stopLoading();
        };
        ActivityLifecycleMonitorRegistry.getInstance().addLifecycleCallback(noPage);
        intent.setClass(app, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        activity = (MainActivity) device.startActivitySync(intent);
        ActivityLifecycleMonitorRegistry.getInstance().removeLifecycleCallback(noPage);
    }

    /** What Android does when another app opens a file while Atlas is there. */
    private void bring(Intent intent) {
        device.runOnMainSync(() -> device.callActivityOnNewIntent(activity, intent));
    }

    /** Asks for the opened files, as the page does. */
    private Call page() {
        Call listener = new Call("addListener", new JSObject().put("eventName", "fileOpened"));
        shell().addListener(listener);
        return listener;
    }

    private AtlasShellPlugin shell() {
        return (AtlasShellPlugin) activity.getBridge().getPlugin("AtlasShell").getInstance();
    }
}
