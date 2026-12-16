package app.luma.wallet;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.*;
import android.database.Cursor;
import android.net.Uri;
import android.os.*;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.util.Base64;
import android.view.*;
import android.webkit.*;
import android.widget.FrameLayout;
import android.widget.TextView;
import org.json.*;
import java.io.*;
import java.nio.*;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;
import static java.nio.charset.StandardCharsets.UTF_8;

public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net/";
    private static final int PICK = 20, EXPORT = 21, FOLDER = 22;
    private final ExecutorService disk = Executors.newSingleThreadExecutor();
    private final ExecutorService downloads = Executors.newFixedThreadPool(3);
    private final Map<String, Uri> journal = new HashMap<>();
    private WebView web;
    private FrameLayout frame;
    private volatile String appearance;
    private Vault vault;
    private int pickerId = -1;
    private String exportText;
    private volatile boolean pricesAllowed;
    private volatile String node = "";

    @SuppressLint("SetJavaScriptEnabled")
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        vault = new Vault(this);
        web = new WebView(this);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        appearance = getPreferences(MODE_PRIVATE).getString("appearance", "light");
        web.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        web.setSaveEnabled(false);
        WebSettings s = web.getSettings();
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setJavaScriptEnabled(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setGeolocationEnabled(false);
        s.setDomStorageEnabled(false);
        CookieManager.getInstance().setAcceptCookie(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                node = "";
                pricesAllowed = false;
                ((ViewGroup)view.getParent()).removeView(view);
                view.destroy();
                web=null;
                TextView fallback=new TextView(MainActivity.this);
                fallback.setGravity(Gravity.CENTER);
                fallback.setText("Android WebView 已停止運作。\n請更新 Android System WebView，然後點此重試。");
                fallback.setOnClickListener(v -> recreate());
                setContentView(fallback);
                return true;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (url.startsWith(ORIGIN)) {
                    String path = url.substring(ORIGIN.length());
                    if (path.matches("(vendor/)?[a-zA-Z0-9_-]+\\.(html|js|css|svg)")) {
                        String mime = path.endsWith(".js") ? "application/javascript" : path.endsWith(".css") ?
                            "text/css" : path.endsWith(".svg") ? "image/svg+xml" : "text/html";
                        try { return new WebResourceResponse(mime,"UTF-8",getAssets().open(path)); }
                        catch (IOException ignored) { /* deny below */ }
                    }
                }
                return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",null,null);
            }
        });
        web.addJavascriptInterface(new Bridge(), "Luma");
        frame=new FrameLayout(this);
        frame.addView(web);
        if (Build.VERSION.SDK_INT >= 35) {
            frame.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets space = insets.getInsets(WindowInsets.Type.systemBars() |
                    WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(space.left, space.top, space.right, space.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(frame);
        applyAppearance();
        web.loadUrl(ORIGIN + "index.html");
    }

    private void applyAppearance() {
        if (web == null || isDestroyed()) return;
        boolean light = "light".equals(appearance);
        int color = light ? 0xffffffff : "oled".equals(appearance) ? 0xff000000 : 0xff0d1421;
        web.setBackgroundColor(color);
        // On Android 15 the frame extends behind the transparent system bars.
        frame.setBackgroundColor(color);
        Window window = getWindow();
        if (Build.VERSION.SDK_INT < 35) {
            window.setStatusBarColor(color);
            window.setNavigationBarColor(light && Build.VERSION.SDK_INT == 26 ? 0xff192336 : color);
        }
        if (Build.VERSION.SDK_INT >= 29) window.setNavigationBarContrastEnforced(false);
        if (Build.VERSION.SDK_INT >= 30) {
            int flags = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS |
                WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) controller.setSystemBarsAppearance(light ? flags : 0, flags);
        } else {
            int flags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            View decor = window.getDecorView();
            int current = decor.getSystemUiVisibility();
            decor.setSystemUiVisibility(light ? current | flags : current & ~flags);
        }
    }
    @Override public void onBackPressed() {
        if (web==null) { finish(); return; }
        web.evaluateJavascript("typeof goBack === 'function' && goBack()", handled -> {
            if (!"true".equals(handled)) moveTaskToBack(true);
        });
    }
    @Override protected void onDestroy() {
        pricesAllowed = false;
        node = "";
        if (web!=null) {
            web.removeJavascriptInterface("Luma");
            ((ViewGroup)web.getParent()).removeView(web);
            web.destroy();
            web=null;
        }
        downloads.shutdownNow();
        disk.shutdown();
        super.onDestroy();
    }
    private void reply(int id, boolean ok, String value) {
        reply(id, ok, value, 0, 0);
    }
    private void reply(int id, boolean ok, String value, int status, long retryAfterMs) {
        String data = Base64.encodeToString(value.getBytes(UTF_8),Base64.NO_WRAP);
        runOnUiThread(() -> {
            if (!isDestroyed() && web!=null) web.evaluateJavascript("window.receive(" + id + "," + ok +
                ",'" + data + "'," + status + "," + retryAfterMs + ")",null);
        });
    }
    static String text(InputStream input, int max) throws IOException {
        if (input==null) throw new IOException();
        try (InputStream stream=input; ByteArrayOutputStream data=new ByteArrayOutputStream()) {
            byte[] buffer=new byte[16384];
            int length;
            while ((length=stream.read(buffer))!=-1) {
                if (data.size()+length>max) throw new IOException();
                data.write(buffer,0,length);
            }
            return UTF_8.newDecoder().decode(ByteBuffer.wrap(data.toByteArray())).toString();
        }
    }
    private void picker(int id, String op, String value) {
        if (pickerId!=-1) { reply(id,false,"檔案選擇器使用中"); return; }
        pickerId=id;
        int mode = "export".equals(op) ? EXPORT : "folder".equals(op) ? FOLDER : PICK;
        Intent intent=new Intent(mode==FOLDER ? Intent.ACTION_OPEN_DOCUMENT_TREE :
            mode==EXPORT ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT);
        intent.putExtra(Intent.EXTRA_LOCAL_ONLY,true);
        if (mode!=FOLDER) {
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType(mode==EXPORT ? "application/octet-stream" : "*/*");
        }
        if (mode==EXPORT) {
            exportText=value;
            intent.putExtra(Intent.EXTRA_TITLE,"config.yml");
        }
        try { startActivityForResult(intent,mode); }
        catch (RuntimeException e) { pickerId=-1; exportText=null; reply(id,false,"找不到本機檔案選擇器"); }
    }
    @Override protected void onActivityResult(int mode, int result, Intent data) {
        super.onActivityResult(mode,result,data);
        int id=pickerId;
        pickerId=-1;
        String output=exportText;
        exportText=null;
        if (id<0) return;
        Uri uri=data!=null ? data.getData() : null;
        if (result!=RESULT_OK || uri==null) { reply(id,false,"cancel"); return; }
        disk.execute(() -> {
            try {
                if (!"content".equals(uri.getScheme())) throw new IOException();
                ContentResolver resolver=getContentResolver();
                if (mode==EXPORT) {
                    try (OutputStream out=resolver.openOutputStream(uri,"wt")) {
                        if (out==null) throw new IOException();
                        out.write(output.getBytes(UTF_8));
                    }
                    reply(id,true,"");
                } else if (mode==FOLDER) {
                    resolver.takePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    reply(id,true,uri.toString());
                } else reply(id,true,text(resolver.openInputStream(uri),12*1024*1024));
            } catch (Exception e) { reply(id,false,"無法讀寫檔案，請選擇本機 UTF-8 檔案（上限 12 MB）"); }
        });
    }
    private String listFolder(String folder) throws Exception {
        Uri tree=Uri.parse(folder);
        if (!DocumentsContract.isTreeUri(tree)) throw new IOException();
        Uri children=DocumentsContract.buildChildDocumentsUriUsingTree(tree,DocumentsContract.getTreeDocumentId(tree));
        String[] cols={Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_LAST_MODIFIED, Document.COLUMN_SIZE};
        JSONArray files=new JSONArray();
        journal.clear();
        try (Cursor c=getContentResolver().query(children,cols,null,null,null)) {
            if (c==null) throw new IOException();
            while (c.moveToNext()) {
                String name=c.getString(1);
                if (name==null || !name.toLowerCase(Locale.ROOT).matches(".*\\.(jsonl|json|csv|ndjson)")) continue;
                Uri uri=DocumentsContract.buildDocumentUriUsingTree(tree,c.getString(0));
                String key=Base64.encodeToString(MessageDigest.getInstance("SHA-256").digest(uri.toString().getBytes(UTF_8)),Base64.NO_WRAP);
                journal.put(key,uri);
                String stamp=c.getLong(2)>0 && c.getLong(3)>0 ? c.getLong(2)+"-"+c.getLong(3) : "";
                files.put(new JSONObject().put("key",key).put("stamp",stamp).put("name",name));
            }
        }
        return files.toString();
    }
    private void releaseFolders(String keep) {
        ContentResolver resolver=getContentResolver();
        for (UriPermission g:resolver.getPersistedUriPermissions()) {
            if (!g.getUri().toString().equals(keep)) {
                try { resolver.releasePersistableUriPermission(g.getUri(),Intent.FLAG_GRANT_READ_URI_PERMISSION); }
                catch (SecurityException ignored) { }
            }
        }
        journal.clear();
    }
    private final class Bridge {
        @JavascriptInterface public String appearance() { return appearance; }

        @JavascriptInterface public void post(int id, String op, String value) {
            if ("pick".equals(op) || "folder".equals(op) || "export".equals(op)) {
                runOnUiThread(() -> picker(id,op,value));
                return;
            }
            if ("query".equals(op)) {
                final String target=node;
                downloads.execute(() -> {
                    try {
                        if (target.isEmpty() || !target.equals(node)) throw new IOException();
                        JSONObject req=new JSONObject(value);
                        reply(id,true,NodeReader.request(target,req.getString("url"),req.optString("body","")));
                    } catch (Markets.HttpError e) {
                        reply(id,false,"節點回應 " + e.getMessage(),e.status,e.retryAfterMs);
                    }
                    catch (java.net.SocketTimeoutException | java.net.SocketException | java.net.UnknownHostException e) {
                        reply(id,false,"節點連線中斷或逾時",-1,0);
                    }
                    catch (Exception e) { reply(id,false,"節點無法連線或拒絕此查詢，請檢查 HTTPS 網址"); }
                });
                return;
            }
            if ("price".equals(op)) {
                downloads.execute(() -> {
                    try {
                        if (!pricesAllowed) throw new IOException();
                        reply(id,true,Markets.download(value));
                    } catch (Markets.HttpError e) { reply(id,false,"行情服務回應 " + e.getMessage());
                    } catch (Exception e) { reply(id,false,"暫時無法取得行情"); }
                });
                return;
            }
            disk.execute(() -> {
                try {
                    String out="";
                    switch(op) {
                        case "appearance":
                            if (!Arrays.asList("light", "dark", "oled").contains(value)) throw new IOException();
                            if (!getPreferences(MODE_PRIVATE).edit().putString("appearance",value).commit())
                                throw new IOException();
                            appearance=value;
                            runOnUiThread(MainActivity.this::applyAppearance);
                            break;
                        case "node": node=value; break;
                        case "allow": pricesAllowed="yes".equals(value); break;
                        case "read": out=vault.read(value); break;
                        case "profile": case "prices": vault.write(op,value); break;
                        case "list": out=listFolder(value); break;
                        case "file":
                            Uri file=journal.get(value);
                            if (file==null) throw new IOException();
                            out=text(getContentResolver().openInputStream(file),12*1024*1024);
                            break;
                        case "retain": releaseFolders(value); break;
                        case "clear": node=""; pricesAllowed=false; releaseFolders(""); vault.clear(); break;
                        default: throw new IOException();
                    }
                    reply(id,true,out);
                } catch (Exception e) {
                    reply(id,false,op.equals("list") || op.equals("file") ?
                        "無法讀取交易資料，請重新選擇資料夾並檢查檔案大小" : "無法存取加密資料，請檢查裝置金鑰或可用空間");
                }
            });
        }
    }
}
