package app.luma.wallet;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.*;
import java.net.URL;
import java.security.MessageDigest;
import java.util.*;
import java.util.regex.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Data only. A bundled manifest pins the commit, allowed names and file hashes.
 * The WebView cannot supply URLs, paths, headers or a request body. */
final class AssetPacks {
    private static final int LIMIT = 512 * 1024;
    private static final String ROOT = "https://raw.githubusercontent.com/togekk39/Wallet-Balance/";
    private final Context context;
    private final SharedPreferences prefs;
    private final File directory;
    private final JSONObject manifest;
    private final JSONObject english;

    AssetPacks(Context context) {
        this.context=context.getApplicationContext();
        prefs=context.getSharedPreferences("packs",Context.MODE_PRIVATE);
        directory=new File(context.getNoBackupFilesDir(),"packs");
        manifest=asset("packs.json");
        english=asset("strings.json");
    }
    private JSONObject asset(String name) {
        try { return new JSONObject(new String(read(context.getAssets().open(name)),UTF_8)); }
        catch(Exception e) { return new JSONObject(); }
    }
    private static byte[] read(InputStream stream) throws IOException {
        try(InputStream in=stream; ByteArrayOutputStream out=new ByteArrayOutputStream()) {
            byte[] buffer=new byte[8192];
            for(int n;(n=in.read(buffer))!=-1;) {
                if(out.size()+n>LIMIT)throw new IOException();
                out.write(buffer,0,n);
            }
            return out.toByteArray();
        }
    }
    private String verified(byte[] bytes,String expected) throws Exception {
        byte[] hash=MessageDigest.getInstance("SHA-256").digest(bytes);
        StringBuilder hex=new StringBuilder();
        for(byte b:hash)hex.append(String.format(Locale.ROOT,"%02x",b&255));
        if(!expected.contentEquals(hex))throw new IOException();
        return new String(bytes,UTF_8);
    }
    private File cache(String key) throws JSONException {
        return new File(directory, manifest.getJSONObject("files").getString(key));
    }
    private String fetch(String key,boolean network) throws Exception {
        if(!key.matches("(lang-[a-z]{2}(-[A-Z0-9]{2,3})?|marks-[0-9]{1,3})"))throw new IOException();
        File file=cache(key);
        if(file.isFile()){
            try {return verified(read(new FileInputStream(file)),file.getName());}
            catch(Exception corrupt) { file.delete(); }
        }
        if(!network)throw new IOException();
        URL url=new URL(ROOT+manifest.getString("revision")+"/packs/"+key+".json");
        HttpsURLConnection c=(HttpsURLConnection)url.openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(8000);
        c.setReadTimeout(12000);
        c.setUseCaches(false);
        byte[] bytes;
        try {
            if(c.getResponseCode()!=200 || c.getContentLengthLong()>LIMIT)throw new IOException();
            bytes=read(c.getInputStream());
        } finally { c.disconnect(); }
        String value=verified(bytes,file.getName());
        if(!directory.isDirectory() && !directory.mkdirs() && !directory.isDirectory())throw new IOException();
        File temp=File.createTempFile("part",null,directory);
        try {
            try(FileOutputStream out=new FileOutputStream(temp)){out.write(bytes);}
            if(!temp.renameTo(file))throw new IOException();
        } finally {temp.delete();}
        return value;
    }
    private String system() {
        Locale locale=context.getResources().getConfiguration().getLocales().get(0);
        String code=locale.getLanguage(), region=locale.getCountry();
        if(code.equals("zh"))return locale.getScript().equals("Hant") ||
            Arrays.asList("TW","HK","MO").contains(region)?"zh-TW":"zh-CN";
        if(code.equals("es")&&!region.isEmpty()&&!region.equals("ES"))return "es-419";
        if(code.equals("in"))code="id";
        return supported(code)?code:"en";
    }
    private boolean supported(String code) {
        JSONObject files=manifest.optJSONObject("files");
        return "zh-TW".equals(code)||"en".equals(code)||files!=null&&files.has("lang-"+code);
    }
    private String target(String mode) {
        return "system".equals(mode)?system():mode;
    }
    boolean traditionalChinese() {
        return "zh-TW".equals(target(prefs.getString("language","system")));
    }
    private JSONObject dictionary(String code,boolean network) throws Exception {
        if("zh-TW".equals(code))return new JSONObject();
        if("en".equals(code))return english;
        JSONObject translated=new JSONObject(fetch("lang-"+code,network));
        if(translated.length()!=english.length())throw new IOException();
        return translated;
    }
    // Missing on new installs and on upgrades that never touched this setting.
    // A saved opt-out still blocks network reads, including queued requests.
    private boolean logosEnabled() { return prefs.getBoolean("logos",true); }

    String snapshot() {
        try {
            String mode=prefs.getString("language","system"), code=target(mode);
            JSONObject dict;
            try { dict=dictionary(code,false); }
            catch(Exception e){code="en";dict=english;}
            JSONArray cached=new JSONArray();
            JSONObject files=manifest.getJSONObject("files");
            for(Iterator<String> it=files.keys();it.hasNext();) {
                String key=it.next();
                if(cache(key).isFile())cached.put(key);
            }
            return new JSONObject().put("mode",mode).put("system",system()).put("current",code)
                .put("text",dict).put("cached",cached).put("logos",logosEnabled()).toString();
        } catch(Exception e){return "{}";}
    }
    String request(String op,String value) throws Exception {
        switch(op) {
            case "language":
                String code=target(value);
                if(!supported(code))throw new IOException();
                // Return the exact verified translation that was selected. The screen
                // can switch in place without navigating or re-reading the wallet.
                JSONObject selected=dictionary(code,true);
                String result=new JSONObject().put("mode",value).put("current",code)
                    .put("system",system()).put("text",selected).toString();
                if(!prefs.edit().putString("language",value).commit())throw new IOException();
                new android.os.Handler(android.os.Looper.getMainLooper()).post(()->{
                    SyncService.refreshNotification();
                    QuoteService.refreshNotification();
                });
                return result;
            case "logoAccess":
                if(!value.equals("yes")&&!value.equals("no"))throw new IOException();
                if(!prefs.edit().putBoolean("logos",value.equals("yes")).commit())throw new IOException();
                return "";
            case "logos":
                if(!value.startsWith("marks-"))throw new IOException();
                return fetch(value,logosEnabled());
            default:throw new IOException();
        }
    }

    // Translate only generated notification labels, never wallet or server content.
    private String loaded;
    private JSONObject labels=new JSONObject();
    private static final Pattern WORDS=Pattern.compile("[一-鿿]+(?:(?:[，、。！？：／「」（）]+| [A-Za-z0-9.／-]+ )?[一-鿿]+)*(?:[。！？…]+)?");
    String label(String source) {
        String code=target(prefs.getString("language","system"));
        if(!code.equals(loaded)){
            try{ labels=dictionary(code,false); loaded=code; }
            catch(Exception e){labels=english; loaded=null;}
        }
        Matcher m=WORDS.matcher(source);
        StringBuffer out=new StringBuffer();
        while(m.find())m.appendReplacement(out,Matcher.quoteReplacement(labels.optString(m.group(),m.group())));
        return m.appendTail(out).toString();
    }
}
