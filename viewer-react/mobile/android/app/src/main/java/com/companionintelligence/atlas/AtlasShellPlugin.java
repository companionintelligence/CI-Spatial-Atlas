package com.companionintelligence.atlas;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResult;
import androidx.core.content.IntentCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.OutputStream;
import java.util.List;

/**
 * What the Android app adds to the bundled viewer: a place to save its files, the share sheet for
 * its links, the map files other apps open in Atlas, and the back gesture. The viewer's half is
 * viewer-react/src/native/atlasShell.ts.
 */
@CapacitorPlugin(name = "AtlasShell")
public class AtlasShellPlugin extends Plugin {

    @Override
    public void load() {
        getActivity()
            .getOnBackPressedDispatcher()
            .addCallback(
                getActivity(),
                new OnBackPressedCallback(true) {
                    @Override
                    public void handleOnBackPressed() {
                        // The page closes what is on top. Until it is listening, back leaves the app.
                        if (hasListeners("back")) {
                            notifyListeners("back", new JSObject());
                        } else {
                            getActivity().moveTaskToBack(true);
                        }
                    }
                }
            );

        Intent intent = getActivity().getIntent();
        // Android repeats the last intent when the app is reopened from Recents.
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) {
            openFiles(intent);
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        openFiles(intent);
    }

    /** Asks where to save a file the viewer made. */
    @PluginMethod
    public void save(PluginCall call) {
        String name = call.getString("name");
        if (name == null || call.getString("data") == null) {
            call.reject("A file needs a name and its contents.");
            return;
        }
        Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(call.getString("type", "application/octet-stream"))
            .putExtra(Intent.EXTRA_TITLE, name);
        try {
            startActivityForResult(call, create, "write");
        } catch (ActivityNotFoundException e) {
            say("This device has no app to save files with.");
            call.reject("No app can save files.", e);
        }
    }

    @ActivityCallback
    private void write(PluginCall call, ActivityResult result) {
        Uri file = result.getData() == null ? null : result.getData().getData();
        if (call == null || result.getResultCode() != Activity.RESULT_OK || file == null) {
            if (call != null) call.resolve();
            return;
        }
        execute(() -> {
            try (OutputStream out = getContext().getContentResolver().openOutputStream(file, "wt")) {
                if (out == null) throw new FileNotFoundException(file.toString());
                out.write(Base64.decode(call.getString("data"), Base64.DEFAULT));
                say("Saved " + displayName(file));
                call.resolve();
            } catch (IOException | RuntimeException e) {
                discard(file);
                say("The file couldn’t be saved.");
                call.reject("The file couldn’t be saved.", e);
            }
        });
    }

    /**
     * Capacitor keeps the whole call, file contents included, in the activity's saved state while
     * another app is on screen. Android ends an app whose saved state is over about 1 MB.
     */
    @Override
    protected Bundle saveInstanceState() {
        return null;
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

    /** Removes the empty file the picker made for a save that failed. */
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
