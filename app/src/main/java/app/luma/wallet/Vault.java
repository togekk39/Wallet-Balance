package app.luma.wallet;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.*;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Each file is an atomic authenticated snapshot. Bind ciphertext to its logical slot. */
final class Vault {
    private static final String ALIAS = "luma.aes.v1";
    private final File directory;

    private static Vault instance;
    static synchronized Vault shared(Context context) {
        if (instance == null) instance = new Vault(context);
        return instance;
    }

    private Vault(Context context) {
        directory = context.getNoBackupFilesDir();
    }
    private SecretKey key(boolean create) throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        SecretKey key = (SecretKey) ks.getKey(ALIAS, null);
        if (key != null) return key;
        if (!create) throw new IOException();
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return gen.generateKey();
    }
    private AtomicFile slot(String name) throws IOException {
        if (!name.equals("profile") && !name.equals("prices")) throw new IOException();
        return new AtomicFile(new File(directory, name + ".bin"));
    }
    synchronized String read(String name) throws Exception {
        AtomicFile file = slot(name);
        byte[] buffer;
        try { buffer = file.readFully(); } catch (FileNotFoundException absent) { return ""; }
        if (buffer.length < 28) throw new IOException();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, Arrays.copyOf(buffer,12)));
        cipher.updateAAD(name.getBytes(UTF_8));
        return new String(cipher.doFinal(buffer,12,buffer.length-12), UTF_8);
    }
    synchronized void write(String name, String data) throws Exception {
        AtomicFile file = slot(name);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key(true));
        cipher.updateAAD(name.getBytes(UTF_8));
        byte[] bytes = data.getBytes(UTF_8);
        if (bytes.length > 32 * 1024 * 1024 || cipher.getIV().length != 12) throw new IOException();
        FileOutputStream out = file.startWrite();
        try {
            out.write(cipher.getIV());
            out.write(cipher.doFinal(bytes));
            file.finishWrite(out);
        } catch (Exception e) {
            file.failWrite(out);
            throw e;
        }
    }
    synchronized void clear() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        ks.deleteEntry(ALIAS);
        slot("profile").delete();
        slot("prices").delete();
    }
}
