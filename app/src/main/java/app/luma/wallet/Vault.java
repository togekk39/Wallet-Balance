package app.luma.wallet;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.*;
import org.json.JSONArray;
import org.json.JSONObject;
import java.security.KeyStore;
import java.util.Arrays;
import java.util.HashSet;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Each file is an atomic authenticated snapshot. Bind ciphertext to its logical slot. */
final class Vault {
    private static final String ALIAS = "luma.aes.v1";
    private final File directory;
    private JSONObject pendingDisplay;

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
        if (!name.equals("profile") && !name.equals("prices") && !name.equals("sync") &&
                !name.equals("trading") && !name.equals("baskets") && !name.equals("stockRoutes") &&
                !name.equals("strategies") && !name.equals("skippedOrders") && !name.equals("jupiter") && !name.equals("compare")) throw new IOException();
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
            if ("profile".equals(name)) pendingDisplay = null;
        } catch (Exception e) {
            file.failWrite(out);
            throw e;
        }
    }
    private static void validateWatchlist(JSONObject watchlist) throws Exception {
        if (watchlist.length()!=3 || !watchlist.getString("mode").matches("token|stock") ||
            !(watchlist.opt("active") instanceof String)) throw new IOException();
        JSONArray lists=watchlist.getJSONArray("lists");
        HashSet<String> seen=new HashSet<>();
        for (int i=0;i<lists.length();i++) {
            JSONObject list=lists.getJSONObject(i);
            if (list.length()!=4 || !(list.opt("id") instanceof String) || list.getString("id").isEmpty() ||
                !seen.add(list.getString("id")) || !(list.opt("name") instanceof String) ||
                list.getString("name").length()>48) throw new IOException();
            for (String key:new String[]{"token","stock"}) {
                JSONArray ids=list.getJSONArray(key);
                for (int j=0;j<ids.length();j++) {
                    Object id=ids.get(j);
                    if (!(id instanceof String) || ((String)id).isEmpty()) throw new IOException();
                }
            }
        }
        String active=watchlist.getString("active");
        if (seen.isEmpty() ? !active.isEmpty() : !seen.contains(active)) throw new IOException();
    }
    // Only display settings, watchlists and local receipt decisions may change while
    // the service owns the profile. Patch the latest snapshot under the same lock.
    synchronized void updateDisplay(String value) throws Exception {
        JSONObject profile = new JSONObject(read("profile"));
        JSONObject patch = new JSONObject(value);
        int accepted=0;
        String[] settings={"online","stockView","equityLive","equityApproved","chainQuotes","closedQuotes","orderBooks","osmosisBooks","poolDepth","solanaWatch","ethereumWatch","arbitrumWatch","tiaWatch","seiWatch","osmosisWatch"};
        for (String key:settings) if (patch.opt(key) instanceof Boolean) {
            profile.put(key,patch.getBoolean(key));
            accepted++;
        }
        if (patch.optString("currency").matches("[A-Z]{3,5}")) {
            profile.put("currency", patch.getString("currency"));
            accepted++;
        }
        Object gap=patch.opt("tradeGapBps");
        if (gap instanceof Number) {
            int bps=((Number)gap).intValue();
            if (bps<1 || bps>10000 || bps!=((Number)gap).doubleValue()) throw new IOException();
            profile.put("tradeGapBps",bps);
            accepted++;
        }
        JSONObject watchlist=patch.optJSONObject("watchlist");
        if (watchlist!=null) {
            validateWatchlist(watchlist);
            profile.put("watchlist",watchlist);
            accepted++;
        }
        JSONArray exclusions=patch.optJSONArray("costExclusions");
        if (exclusions!=null) {
            for (int i=0;i<exclusions.length();i++) {
                JSONArray pair=exclusions.getJSONArray(i);
                if (pair.length()!=2) throw new IOException();
                for (int j=0;j<2;j++) {
                    Object part=pair.get(j);
                    if (!(part instanceof String) || ((String)part).isEmpty() ||
                            ((String)part).length()>512) throw new IOException();
                }
            }
            profile.put("costExclusions",exclusions);
            accepted++;
        }
        if (accepted==0 || accepted!=patch.length()) throw new IOException();
        JSONObject display = new JSONObject().put("currency", profile.optString("currency", ""));
        for (String key:settings) display.put(key,profile.optBoolean(key));
        // Preserve earlier edits when multiple patches precede one checkpoint.
        if (profile.has("tradeGapBps")) display.put("tradeGapBps",profile.get("tradeGapBps"));
        if (profile.has("watchlist") && !profile.isNull("watchlist")) display.put("watchlist",profile.getJSONObject("watchlist"));
        if (profile.has("costExclusions")) display.put("costExclusions",profile.getJSONArray("costExclusions"));
        write("profile", profile.toString());
        pendingDisplay = display;
    }
    // Fold changes into the next checkpoint and propagate them to the worker
    // once. Subsequent checkpoints can take the fast path without re-parsing.
    synchronized String writeCheckpoint(String value) throws Exception {
        JSONObject display = pendingDisplay;
        if (display != null) {
            JSONObject profile=new JSONObject(value);
            for (java.util.Iterator<String> i=display.keys();i.hasNext();) {
                String key=i.next();
                profile.put(key,display.get(key));
            }
            value=profile.toString();
        }
        write("profile", value);
        return display == null ? "" : display.toString();
    }
    // Compare and write under the same lock, even across Activity instances.
    synchronized String versioned(String name, String value) throws Exception {
        if (!name.equals("strategies") && !name.equals("skippedOrders")) throw new IOException();
        String current = read(name);
        if (value.isEmpty()) return current;
        if (value.length() > 262144) throw new IOException();
        long revision = current.isEmpty() ? 0 : new JSONObject(current).getLong("revision");
        JSONObject next = new JSONObject(value);
        if (next.getLong("revision") != revision + 1 || next.getJSONArray("entries").length() > 40)
            throw new IOException();
        write(name, value);
        return "ok";
    }
    synchronized void forgetSync() throws IOException {
        slot("sync").delete();
    }
    synchronized void clear() throws Exception {
        pendingDisplay = null;
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        ks.deleteEntry(ALIAS);
        slot("profile").delete();
        slot("prices").delete();
        slot("stockRoutes").delete();
        slot("trading").delete();
        slot("baskets").delete();
        slot("strategies").delete();
        slot("skippedOrders").delete();
        slot("jupiter").delete();
        slot("compare").delete();
        forgetSync();
    }
}
