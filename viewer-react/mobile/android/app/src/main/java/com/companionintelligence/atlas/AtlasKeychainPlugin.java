package com.companionintelligence.atlas;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Where the viewer keeps a sign-in on Android: in a file, encrypted with a key that never leaves
 * this phone's Keystore. Without the Keystore nothing is saved, and the viewer hears that it was
 * not. The viewer's half is viewer-react/src/memory/nativeKeychain.ts, and the iPhone's is
 * AtlasKeychainPlugin.swift.
 */
@CapacitorPlugin(name = "SecureStoragePlugin")
public class AtlasKeychainPlugin extends Plugin {

    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String NAME = "atlas_sign_in";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int IV_BYTES = 12;

    private SharedPreferences saved;

    @Override
    public void load() {
        saved = getContext().getSharedPreferences(NAME, Context.MODE_PRIVATE);
        // Test builds kept a sign-in here, with another plugin.
        getContext().deleteSharedPreferences("cap_sec");
    }

    @PluginMethod
    public void get(PluginCall call) {
        String sealed = saved.getString(call.getString("key"), null);
        if (sealed == null) {
            call.reject("Item with given key does not exist");
            return;
        }
        try {
            SecretKey key = savedKey();
            if (key == null) throw new KeyPermanentlyInvalidatedException();
            byte[] bytes = Base64.decode(sealed, Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, bytes, 0, IV_BYTES));
            byte[] value = cipher.doFinal(bytes, IV_BYTES, bytes.length - IV_BYTES);
            call.resolve(new JSObject().put("value", new String(value, StandardCharsets.UTF_8)));
        } catch (AEADBadTagException | KeyPermanentlyInvalidatedException e) {
            // Its key is gone, or another took its place, so nothing can open it again. The next
            // sign-in writes over it. Any other error may pass, UnrecoverableKeyException too.
            call.reject("Item with given key does not exist");
        } catch (GeneralSecurityException | IOException | RuntimeException e) {
            call.reject("The Keystore couldn’t open the saved value.", e);
        }
    }

    @PluginMethod
    public void set(PluginCall call) {
        try {
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.ENCRYPT_MODE, key());
            ByteArrayOutputStream sealed = new ByteArrayOutputStream();
            sealed.write(cipher.getIV());
            sealed.write(cipher.doFinal(call.getString("value").getBytes(StandardCharsets.UTF_8)));
            String text = Base64.encodeToString(sealed.toByteArray(), Base64.NO_WRAP);
            if (!saved.edit().putString(call.getString("key"), text).commit()) throw new IOException("Not written.");
            call.resolve(new JSObject().put("value", true));
        } catch (GeneralSecurityException | IOException | RuntimeException e) {
            call.reject("The value couldn’t be saved.", e);
        }
    }

    /** Removes the value under a key. There being none is not an error. */
    @PluginMethod
    public void remove(PluginCall call) {
        if (saved.edit().remove(call.getString("key")).commit()) call.resolve(new JSObject().put("value", true));
        else call.reject("The value couldn’t be removed.");
    }

    /**
     * Null without a key, and before Android 12 also when the Keystore did not answer. So a read must
     * not make one, which would take the place of the key there is.
     */
    private static SecretKey savedKey() throws GeneralSecurityException, IOException {
        KeyStore keystore = KeyStore.getInstance(KEYSTORE);
        keystore.load(null);
        return (SecretKey) keystore.getKey(NAME, null);
    }

    /** The key every value is sealed with, made the first time it is needed. */
    private static SecretKey key() throws GeneralSecurityException, IOException {
        SecretKey key = savedKey();
        if (key != null) return key;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(
            new KeyGenParameterSpec.Builder(NAME, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return generator.generateKey();
    }
}
