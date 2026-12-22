package one.rolla.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** The pairing, encrypted with a key that never leaves this phone's Keystore. */
final class PairingStore {

    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String KEY = "rolla-pairing";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int IV_BYTES = 12;

    private final SharedPreferences saved;

    PairingStore(Context context) {
        saved = context.getSharedPreferences("rolla", Context.MODE_PRIVATE);
    }

    /** Null when nothing is saved, or it can't be read any more: the phone is then paired again. */
    String load() {
        String text = saved.getString("pairing", null);
        if (text == null) return null;
        try {
            byte[] bytes = Base64.decode(text, Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, bytes, 0, IV_BYTES));
            return new String(cipher.doFinal(bytes, IV_BYTES, bytes.length - IV_BYTES), StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | IOException | IllegalArgumentException error) {
            return null;
        }
    }

    void save(String value) throws GeneralSecurityException, IOException {
        if (value == null) {
            saved.edit().remove("pairing").apply();
            return;
        }
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.ENCRYPT_MODE, key());
        byte[] iv = cipher.getIV();
        byte[] text = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
        byte[] bytes = new byte[iv.length + text.length];
        System.arraycopy(iv, 0, bytes, 0, iv.length);
        System.arraycopy(text, 0, bytes, iv.length, text.length);
        saved.edit().putString("pairing", Base64.encodeToString(bytes, Base64.NO_WRAP)).apply();
    }

    private static SecretKey key() throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance(KEYSTORE);
        store.load(null);
        if (store.getKey(KEY, null) instanceof SecretKey found) return found;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(
            new KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return generator.generateKey();
    }
}
