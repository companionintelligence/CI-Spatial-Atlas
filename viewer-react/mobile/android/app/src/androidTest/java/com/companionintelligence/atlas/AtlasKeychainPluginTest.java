package com.companionintelligence.atlas;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;

import android.content.Context;
import android.util.Base64;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.getcapacitor.JSObject;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Where a sign-in is kept, with the Keystore of the device the test runs on. */
@RunWith(AndroidJUnit4.class)
public class AtlasKeychainPluginTest {

    private static final String KEY = "a-test";
    private static final String SIGN_IN = "{\"name\":\"Zoë\",\"token\":\"made-up-for-this-test\"}";
    /** What the viewer reads as "nobody has signed in". */
    private static final String MISSING = "Item with given key does not exist";

    private final Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
    private final AtlasKeychainPlugin keychain = new AtlasKeychainPlugin() {
        @Override
        public Context getContext() {
            return app;
        }
    };

    @Before
    public void load() {
        keychain.load();
    }

    @After
    public void remove() throws Exception {
        Call call = new Call("remove", new JSObject().put("key", KEY));
        keychain.remove(call);
        assertEquals(true, call.answer().getBool("value"));
    }

    @Test
    public void aSignInComesBackAndItsFileDoesNotShowIt() throws Exception {
        set();
        assertEquals(SIGN_IN, get().getString("value"));

        String sealed = app.getSharedPreferences("atlas_sign_in", Context.MODE_PRIVATE).getString(KEY, null);
        String bytes = new String(Base64.decode(sealed, Base64.NO_WRAP), StandardCharsets.ISO_8859_1);
        assertFalse(bytes.contains("token"));
    }

    @Test
    public void aRemovedSignInIsMissing() throws Exception {
        set();
        remove();
        assertEquals(MISSING, get().getString("error"));
    }

    @Test
    public void aSignInWhoseKeyIsGoneIsMissingUntilTheNextOne() throws Exception {
        set();
        KeyStore keystore = KeyStore.getInstance("AndroidKeyStore");
        keystore.load(null);
        keystore.deleteEntry("atlas_sign_in");

        assertEquals(MISSING, get().getString("error"));
        assertFalse("reading made a new key", keystore.containsAlias("atlas_sign_in"));
        set();
        assertEquals(SIGN_IN, get().getString("value"));
    }

    private void set() throws Exception {
        Call call = new Call("set", new JSObject().put("key", KEY).put("value", SIGN_IN));
        keychain.set(call);
        assertEquals(true, call.answer().getBool("value"));
    }

    private JSObject get() throws Exception {
        Call call = new Call("get", new JSObject().put("key", KEY));
        keychain.get(call);
        return call.answer();
    }
}
