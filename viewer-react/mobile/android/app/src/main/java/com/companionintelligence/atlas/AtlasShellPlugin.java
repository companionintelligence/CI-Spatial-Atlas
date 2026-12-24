package com.companionintelligence.atlas;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.AtomicFile;
import android.util.Base64;
import android.webkit.CookieManager;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResult;
import androidx.core.content.IntentCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * What the Android app adds to the bundled viewer: a place to save its files, the share sheet for
 * its links, the map files other apps open in Atlas, the back gesture, and a second copy of what
 * people make. The viewer's half is viewer-react/src/native/atlasShell.ts and, for the copy,
 * keptData.ts beside it.
 */
@CapacitorPlugin(name = "AtlasShell")
public class AtlasShellPlugin extends Plugin {

    private final OnBackPressedCallback back = new OnBackPressedCallback(true) {
        @Override
        public void handleOnBackPressed() {
            // The page closes what is on top. Until it is listening, back leaves the app.
            if (hasListeners("back")) {
                notifyListeners("back", new JSObject());
            } else {
                getActivity().moveTaskToBack(true);
            }
        }
    };

    @Override
    public void load() {
        getActivity().getOnBackPressedDispatcher().addCallback(getActivity(), back);
    }

    /** Capacitor sends the intent that started the app here too, once everything has loaded. */
    @Override
    protected void handleOnNewIntent(Intent intent) {
        // Android repeats the last intent when the app is reopened from Recents.
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) openFiles(intent);
    }

    /** Asks where to save a file the viewer made. */
    @PluginMethod
    public void save(PluginCall call) {
        String name = call.getString("name");
        String data = call.getString("data");
        if (name == null || data == null) {
            call.reject("A file needs a name and its contents.");
            return;
        }
        Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(call.getString("type", "application/octet-stream"))
            .putExtra(Intent.EXTRA_TITLE, name);
        // Capacitor puts the call in the activity's saved state while the save screen is open, so
        // that it survives if Android ends the app meanwhile. Android also ends an app whose state
        // is over about 1 MB, so the contents wait in a file.
        File waiting = new File(exports(), call.getCallbackId());
        try {
            waiting.getParentFile().mkdirs();
            try (OutputStream out = new FileOutputStream(waiting)) {
                out.write(Base64.decode(data, Base64.DEFAULT));
            }
            call.getData().remove("data");
            call.getData().put("waiting", waiting.getPath());
            startActivityForResult(call, create, "write");
        } catch (ActivityNotFoundException e) {
            waiting.delete();
            say("This device has no app to save files with.");
            call.reject("No app can save files.", e);
        } catch (IOException | RuntimeException e) {
            waiting.delete();
            fail(call, e);
        }
    }

    @ActivityCallback
    private void write(PluginCall call, ActivityResult result) {
        Uri file = result.getData() == null ? null : result.getData().getData();
        if (call == null) {
            // The page was reloaded and then Android ended the app, both behind the save screen.
            if (file != null) {
                if (isEmpty(file)) discard(file);
                sayNotSaved();
            }
            return;
        }
        File waiting = new File(call.getString("waiting", ""));
        if (result.getResultCode() != Activity.RESULT_OK || file == null) {
            waiting.delete();
            call.resolve();
            return;
        }
        execute(() -> {
            boolean made = isEmpty(file);
            try {
                copy(waiting, file);
                say("Saved " + displayName(file));
                call.resolve();
            } catch (IOException | RuntimeException e) {
                if (made) discard(file);
                fail(call, e);
            } finally {
                waiting.delete();
            }
        });
    }

    private void copy(File from, Uri to) throws IOException {
        try (
            InputStream in = new FileInputStream(from);
            OutputStream out = getContext().getContentResolver().openOutputStream(to, "wt")
        ) {
            if (out == null) throw new FileNotFoundException(to.toString());
            byte[] piece = new byte[64 * 1024];
            for (int length = in.read(piece); length > 0; length = in.read(piece)) out.write(piece, 0, length);
        }
    }

    private void fail(PluginCall call, Exception e) {
        sayNotSaved();
        call.reject("The file couldn’t be saved.", e);
    }

    private void sayNotSaved() {
        say("The file couldn’t be saved. Try again.");
    }

    @PluginMethod
    public void share(PluginCall call) {
        String url = call.getString("url");
        if (url == null) {
            call.reject("A link is needed to share.");
            return;
        }
        Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, url);
        String title = call.getString("title");
        if (title != null) send.putExtra(Intent.EXTRA_TITLE, title).putExtra(Intent.EXTRA_SUBJECT, title);
        getActivity().startActivity(Intent.createChooser(send, null));
        call.resolve();
    }

    /** Puts the app in the background, which is what back does at the top of an Android app. */
    @PluginMethod
    public void leave(PluginCall call) {
        getActivity().moveTaskToBack(true);
        call.resolve();
    }

    /**
     * Whether back is for the page. When nothing there would close, Android takes the gesture and
     * can show the home screen behind the app on its way out. Before Android 12 it would also end
     * the activity, and the page with it, so there the app keeps answering.
     */
    @PluginMethod
    public void setBack(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", true) || Build.VERSION.SDK_INT < Build.VERSION_CODES.S;
        getActivity().runOnUiThread(() -> back.setEnabled(enabled));
        call.resolve();
    }

    /** Keeps a copy, in place of an earlier one with the same name. */
    @PluginMethod
    public void keep(PluginCall call) {
        try {
            AtomicFile copy = copyNamed(call);
            FileOutputStream out = copy.startWrite();
            try {
                out.write(call.getString("text").getBytes(StandardCharsets.UTF_8));
                copy.finishWrite(out);
            } catch (IOException | RuntimeException e) {
                copy.failWrite(out);
                throw e;
            }
            call.resolve();
        } catch (IOException | RuntimeException e) {
            call.reject("The copy couldn’t be kept.", e);
        }
    }

    /** The names of the copies. */
    @PluginMethod
    public void kept(PluginCall call) {
        String[] names = copies().list((folder, name) -> isCopy(name));
        call.resolve(new JSObject().put("names", JSArray.from(names == null ? new String[0] : names)));
    }

    @PluginMethod
    public void readKept(PluginCall call) {
        try {
            byte[] text = copyNamed(call).readFully();
            call.resolve(new JSObject().put("text", new String(text, StandardCharsets.UTF_8)));
        } catch (IOException | RuntimeException e) {
            call.reject("The copy couldn’t be read.", e);
        }
    }

    /**
     * Deletes one copy, or all of them when no name is given. Then exports that never reached their
     * place go too, and what the web view saved of the servers it asked, because map pictures show
     * where someone has looked.
     */
    @PluginMethod
    public void forget(PluginCall call) {
        String name = call.getString("name");
        if (!delete(copies(), name) || (name == null && !delete(exports(), null))) {
            call.reject("The copies couldn’t be deleted.");
            return;
        }
        if (name != null) {
            call.resolve();
            return;
        }
        getBridge().executeOnMainThread(() -> {
            getBridge().getWebView().clearCache(true);
            CookieManager.getInstance().removeAllCookies(removed -> call.resolve());
        });
    }

    /** Deletes the file with this name, or every file when it is null. False when one is still there. */
    private static boolean delete(File folder, String name) {
        File[] files = folder.listFiles((parent, file) -> name == null || name.equals(file));
        boolean gone = true;
        if (files != null) for (File file : files) gone &= file.delete();
        return gone;
    }

    private File copies() {
        return new File(getContext().getFilesDir(), "kept");
    }

    /** Where an export waits while the person chooses its place. */
    private File exports() {
        return new File(getContext().getCacheDir(), "exports");
    }

    private AtomicFile copyNamed(PluginCall call) {
        String name = call.getString("name", "");
        if (!isCopy(name)) throw new IllegalArgumentException("A copy needs a plain name.");
        return new AtomicFile(new File(copies(), name));
    }

    private static boolean isCopy(String name) {
        return name.matches("[A-Za-z0-9-]+");
    }

    /** Hands the page the files another app opened in Atlas or shared with it. */
    private void openFiles(Intent intent) {
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action)) {
            openFile(intent.getData());
        } else if (Intent.ACTION_SEND.equals(action)) {
            openFile(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class));
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            List<Uri> files = IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri.class);
            if (files != null) files.forEach(this::openFile);
        }
    }

    private void openFile(Uri file) {
        // Only what another app offers. An address inside this app's own storage isn't that.
        if (file == null || !"content".equals(file.getScheme())) return;
        if ((getContext().getPackageName() + ".fileprovider").equals(file.getAuthority())) return;
        JSObject opened = new JSObject();
        opened.put("name", displayName(file));
        opened.put("url", file.toString());
        // Kept until the page asks for it: the app may have been started to open the file.
        notifyListeners("fileOpened", opened, true);
    }

    /** The name a person would recognise. The address itself is often only a number. */
    private String displayName(Uri file) {
        String[] columns = { OpenableColumns.DISPLAY_NAME };
        try (Cursor row = getContext().getContentResolver().query(file, columns, null, null, null)) {
            if (row != null && row.moveToFirst() && row.getString(0) != null) return row.getString(0);
        } catch (RuntimeException e) {
            Logger.warn("AtlasShell", "No name for the opened file: " + e.getMessage());
        }
        String last = file.getLastPathSegment();
        return last == null ? "map" : last;
    }

    /** The file a save screen makes is empty. One with something in it was there before. */
    private boolean isEmpty(Uri file) {
        String[] columns = { OpenableColumns.SIZE };
        try (Cursor row = getContext().getContentResolver().query(file, columns, null, null, null)) {
            return row != null && row.moveToFirst() && !row.isNull(0) && row.getLong(0) == 0;
        } catch (RuntimeException e) {
            return false;
        }
    }

    /** Removes the file the save screen made for a save that failed. */
    private void discard(Uri file) {
        try {
            DocumentsContract.deleteDocument(getContext().getContentResolver(), file);
        } catch (IOException | RuntimeException e) {
            Logger.warn("AtlasShell", "The unfinished file is still there: " + e.getMessage());
        }
    }

    private void say(String message) {
        getActivity().runOnUiThread(() -> Toast.makeText(getContext(), message, Toast.LENGTH_LONG).show());
    }
}
