package app.luma.wallet;

import android.Manifest;
import android.content.pm.PackageManager;
import java.util.function.Consumer;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.KeyguardManager;
import android.content.*;
import android.database.Cursor;
import android.net.Uri;
import android.os.*;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.TypefaceSpan;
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
    private static final int PICK = 20, EXPORT = 21, FOLDER = 22;
    private final ExecutorService disk = Executors.newSingleThreadExecutor();
    private final ExecutorService downloads = Executors.newFixedThreadPool(6);
    private final Map<String, Uri> journal = new HashMap<>();
    private WebView web;
    private FrameLayout frame;
    private volatile String appearance;
    private final java.util.concurrent.atomic.AtomicBoolean launcherStart =
        new java.util.concurrent.atomic.AtomicBoolean();
    private final QuoteReturn quoteReturn=new QuoteReturn();
    private final SolanaConfirmations confirmations=new SolanaConfirmations();
    private final Consumer<String> sendQuote=script->
        runOnUiThread(()->{if (web!=null && !isDestroyed()) web.evaluateJavascript(script,null);});
    private final StockSocket.Channel stockChannel=StockSocket.INSTANCE.new Channel(false,sendQuote);
    private final StockSocket.Channel indexChannel=StockSocket.INSTANCE.new Channel(true,sendQuote);
    private volatile boolean resumed;
    private volatile boolean balancesVisible;
    private final Map<String,Object> balanceGenerations=new HashMap<>();
    private final Map<String,BalanceSocket> balanceSockets=new HashMap<>();
    private String retryId;
    private boolean askingNotifications;
    private String pendingTradeNotice;
    private final BroadcastReceiver screen=new BroadcastReceiver() {
        @Override public void onReceive(Context context,Intent intent) {
            if (Intent.ACTION_SCREEN_OFF.equals(intent.getAction())) {
                leaveQuotes();
                balanceVisibility(false);
            }
            else checkQuoteReturn(hasWindowFocus());
        }
    };
    private Vault vault;
    private AssetPacks packs;
    private final ExecutorService artwork = Executors.newFixedThreadPool(2);
    private final MobileWallet mobile=new MobileWallet(this,this::reply);
    private AlertDialog signerDialog;
    private int pickerId = -1;
    private String exportText;
    private volatile boolean pricesAllowed;
    private volatile Markets.Grant marketGrant=Markets.Grant.NONE;
    private volatile Markets.History historyGrant=Markets.History.NONE;
    private volatile boolean stocksAllowed;
    private volatile boolean booksAllowed;
    private volatile boolean osmosisBooksAllowed;
    private volatile boolean poolsAllowed;
    private volatile boolean indicesAllowed;
    private volatile boolean bulletinsAllowed;
    private volatile boolean stockNewsAllowed;
    private Consumer<String> watch, quoteWatch, routeWatch;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        // Only a fresh launcher intent may start an automatic chain sync.
        launcherStart.set(state==null && Intent.ACTION_MAIN.equals(getIntent().getAction()));
        if (state!=null && state.getBoolean("quoteReturn")) quoteReturn.leave();
        IntentFilter filter=new IntentFilter(Intent.ACTION_SCREEN_OFF);
        filter.addAction(Intent.ACTION_SCREEN_ON);
        filter.addAction(Intent.ACTION_USER_PRESENT);
        if (Build.VERSION.SDK_INT>=33) registerReceiver(screen,filter,RECEIVER_NOT_EXPORTED);
        else registerReceiver(screen,filter);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        vault = Vault.shared(this);
        packs = new AssetPacks(this);
        SharedPreferences prefs=getPreferences(MODE_PRIVATE);
        // The previous release used launchQuotes for both events. Copy its
        // value once, before either switch can be changed independently.
        if (!prefs.contains("returnQuotes"))
            prefs.edit().putBoolean("returnQuotes",prefs.getBoolean("launchQuotes",true)).apply();
        appearance = prefs.getString("appearance", "light");
        web = LocalWeb.create(this, new Bridge(), () -> {
            pricesAllowed = false;
            indicesAllowed = false;
            bulletinsAllowed = false;
            stockNewsAllowed = false;
            disposeWeb();
            TextView fallback=new TextView(MainActivity.this);
            fallback.setGravity(Gravity.CENTER);
            fallback.setText("Android WebView 已停止運作。\n請更新 Android System WebView，然後點此重試。");
            fallback.setOnClickListener(v -> recreate());
            setContentView(fallback);
        });
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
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
        web.loadUrl(LocalWeb.ORIGIN + "index.html");
    }

    private void checkQuoteReturn(boolean focused) {
        boolean interactive=getSystemService(PowerManager.class).isInteractive();
        boolean locked=getSystemService(KeyguardManager.class).isKeyguardLocked();
        balanceVisibility(resumed && interactive && !locked);
        boolean ready=quoteReturn.update(resumed,focused,interactive,locked);
        if (ready && web!=null) web.evaluateJavascript("window.onQuoteReturn && window.onQuoteReturn()",null);
    }
    private void closeBalanceSocket(String chain) {
        balanceGenerations.remove(chain);
        BalanceSocket socket=balanceSockets.remove(chain);
        if (socket!=null) socket.close();
    }
    private void balanceVisibility(boolean visible) {
        if (visible==balancesVisible) return;
        balancesVisible=visible;
        if (!visible) {
            for (String chain:new ArrayList<>(balanceGenerations.keySet())) closeBalanceSocket(chain);
            SyncService.pauseMonitor();
        }
        if (web!=null) web.evaluateJavascript("window.onBalanceVisibility?.("+visible+")",null);
    }

    // Load the grant from disk off the UI thread. A pause or a newer request
    // can invalidate the load before a socket has been created.
    private void listenBalances(int id,String chain,String value) {
        closeBalanceSocket(chain);
        if (value.isEmpty() || !balancesVisible) { reply(id,true,""); return; }
        Object generation=new Object();
        balanceGenerations.put(chain,generation);
        disk.execute(()->{
            try {
                JSONObject options=new JSONObject(value);
                int token=options.getInt("token");
                BalanceSocket.Events events=(kind,height,sent,issue,delay,contract)->runOnUiThread(()->{
                        if (generation!=balanceGenerations.get(chain) || web==null || !balancesVisible) return;
                        web.evaluateJavascript("window.onBalanceEvent?.("+JSONObject.quote(chain)+","+token+","+
                            JSONObject.quote(kind)+","+height+","+sent+","+JSONObject.quote(issue)+","+delay+","+
                            JSONObject.quote(contract)+")",null);
                    });
                JSONObject profile=new JSONObject(vault.read("profile"));
                String scope=options.getString("scope");
                BalanceSocket listener=chain.equals("solana")?new SolanaBalanceSocket(profile,scope,events):
                    chain.equals("ethereum")||chain.equals("arbitrum")?new EvmBalanceSocket(profile,chain,scope,events):
                    new CosmosBalanceSocket(profile,chain,scope,options.getString("endpoint"),events);
                runOnUiThread(()->{
                    if (generation!=balanceGenerations.get(chain) || web==null || !balancesVisible) { reply(id,true,""); return; }
                    balanceSockets.put(chain,listener);
                    try {
                        listener.connect(RpcSocket.CLIENT);
                        reply(id,true,"ok");
                    } catch (RuntimeException failure) {
                        closeBalanceSocket(chain);
                        reply(id,true,"CONNECT");
                    }
                });
            } catch (Exception invalid) { reply(id,true,"ENDPOINT"); }
        });
    }
    @Override protected void onResume() {
        super.onResume();
        resumed=true;
        TradeRetryService.resume(this,retryId);
        if (web!=null) web.evaluateJavascript("window.onStrategyVisibility?.(true)",null);
        checkQuoteReturn(hasWindowFocus());
    }
    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        checkQuoteReturn(focused);
    }
    @Override protected void onPause() {
        resumed=false;
        if (web!=null) web.evaluateJavascript("window.onStrategyVisibility?.(false)",null);
        checkQuoteReturn(false);
        super.onPause();
    }
    @Override protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        leaveQuotes();
    }
    @Override protected void onStop() {
        leaveQuotes();
        super.onStop();
    }
    private void leaveQuotes() {
        quoteReturn.leave();
        stockChannel.close();
        indexChannel.close();
    }
    @Override protected void onSaveInstanceState(Bundle state) {
        state.putBoolean("quoteReturn",quoteReturn.pending());
        super.onSaveInstanceState(state);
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
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (TradeRetryService.SHOW.equals(intent.getAction()) && web!=null) {
            web.evaluateJavascript("window.showTradeRetry?.()",null);
        } else if (SyncService.SHOW_SYNC.equals(intent.getAction()) && web != null) {
            web.evaluateJavascript("window.showWalletSync && window.showWalletSync()",null);
        } else if (QuoteService.SHOW_ROUTES.equals(intent.getAction()) && web != null) {
            web.evaluateJavascript("window.showRoutes && window.showRoutes()",null);
        } else if (QuoteService.SHOW_QUOTES.equals(intent.getAction()) && web != null) {
            web.evaluateJavascript("window.showQuotes && window.showQuotes()",null);
        }
    }
    @Override public void onBackPressed() {
        if (web==null) { finish(); return; }
        web.evaluateJavascript("typeof goBack === 'function' && goBack()", handled -> {
            if (!"true".equals(handled)) moveTaskToBack(true);
        });
    }
    @Override protected void onDestroy() {
        mobile.destroy();
        unregisterReceiver(screen);
        pricesAllowed = false;
        indicesAllowed = false;
        bulletinsAllowed = false;
        stockNewsAllowed = false;
        disposeWeb();
        downloads.shutdownNow();
        artwork.shutdownNow();
        disk.shutdown();
        super.onDestroy();
    }
    private void disposeWeb() {
        balanceVisibility(false);
        confirmations.cancel();
        pendingTradeNotice=null;
        TradeRetryService.clearResult(this);
        if (retryId!=null) {
            String token=retryId;
            retryId=null;
            TradeRetryService.stop(token,"cancel");
        }
        if (signerDialog!=null) {
            signerDialog.dismiss();
            signerDialog=null;
        }
        mobile.clear();
        stocksAllowed=false;
        booksAllowed=false;
        osmosisBooksAllowed=false;
        poolsAllowed=false;
        stockChannel.close();
        indexChannel.close();
        SyncService.detach(watch);
        watch=null;
        QuoteService.routes.detach(routeWatch);
        routeWatch=null;
        QuoteService.quotes.detach(quoteWatch);
        quoteWatch=null;
        if (web!=null) {
            web.removeJavascriptInterface("Luma");
            ((ViewGroup)web.getParent()).removeView(web);
            web.destroy();
            web=null;
        }
    }
    private void reply(int id, boolean ok, String value) {
        reply(id,ok,value,0,0);
    }
    private void reply(int id, boolean ok, String value, int status, long retryAfterMs) {
        String script = LocalWeb.response(id,ok,value,status,retryAfterMs);
        runOnUiThread(() -> {
            if (!isDestroyed() && web!=null) web.evaluateJavascript(script,null);
        });
    }

    // Notification permission is optional. Android still allows a user-started
    // dataSync foreground service if the notification shade is disabled.
    private void askForNotifications() {
        if (Build.VERSION.SDK_INT < 33 ||
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)==PackageManager.PERMISSION_GRANTED ||
            getPreferences(MODE_PRIVATE).getBoolean("askedNotifications", false)) return;
        getPreferences(MODE_PRIVATE).edit().putBoolean("askedNotifications",true).apply();
        askingNotifications=true;
        requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 23);
    }
    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(code,permissions,grants);
        if (code==23) {
            askingNotifications=false;
            if (pendingTradeNotice!=null) {
                TradeRetryService.success(this,packs.traditionalChinese(),"review".equals(pendingTradeNotice));
                pendingTradeNotice=null;
            }
            SyncService.refreshNotification();
            QuoteService.refreshNotification();
        }
    }

    private void syncCommand(int id, String op, String value) {
        if (isDestroyed() || web==null) return;
        try {
            switch (op) {
                case "quoteRoutesStart":
                case "quoteRoutesAdd":
                case "quoteRoutesRead":
                    if (!pricesAllowed || marketGrant==Markets.Grant.NONE) throw new IOException();
                    if (op.equals("quoteRoutesRead")) reply(id,true,QuoteService.routes.changes(value));
                    else if (op.equals("quoteRoutesAdd")) reply(id,true,QuoteService.routes.add(value));
                    else {
                        QuoteSession routes=QuoteService.routes.start(this,value,pricesAllowed,false,false,marketGrant);
                        reply(id,true,routes.snapshot());
                        if (!routes.automatic) askForNotifications();
                    }
                    break;
                case "quoteRoutesWatch":
                    routeWatch=result->reply(id,true,result);
                    QuoteService.routes.watch(value,routeWatch);
                    break;
                case "quoteRoutesCancel": QuoteService.routes.cancel(value); reply(id,true,""); break;
                case "quoteRoutesAck": QuoteService.routes.acknowledge(value); reply(id,true,""); break;
                case "quoteStart":
                    QuoteSession quotes=QuoteService.quotes.start(this,value,pricesAllowed,stocksAllowed,indicesAllowed,marketGrant);
                    reply(id,true,quotes.snapshot());
                    if (!quotes.automatic) askForNotifications();
                    break;
                case "quoteWatch":
                    quoteWatch=result -> reply(id,true,result);
                    QuoteService.quotes.watch(value,quoteWatch);
                    break;
                case "quoteCancel": QuoteService.quotes.cancel(value); reply(id,true,""); break;
                case "quoteAck": QuoteService.quotes.acknowledge(value); reply(id,true,""); break;
                case "syncStart":
                    JSONObject plan=new JSONObject(value);
                    if (!balancesVisible && plan.getJSONArray("jobs").getJSONObject(0).has("watchOnly")) throw new IOException();
                    String snapshot=SyncService.start(this,value);
                    reply(id,true,snapshot);
                    if (!plan.optBoolean("automatic")) askForNotifications();
                    break;
                case "syncLast":
                    SyncService.last(this,data -> reply(id,data!=null,data==null?"無法讀取本機同步紀錄":data));
                    break;
                case "syncForget":
                    if (SyncService.hasSession()) throw new IOException();
                    SyncService.forget(this,ok -> reply(id,ok,ok?"":"無法清除同步紀錄"));
                    break;
                case "syncWatch":
                    watch=result -> reply(id,true,result);
                    SyncService.watch(value,watch);
                    break;
                case "syncPause": SyncService.pause(value); reply(id,true,""); break;
                case "syncAck": SyncService.acknowledge(value); reply(id,true,""); break;
                case "syncHide": moveTaskToBack(true); reply(id,true,""); break;
                default: throw new IOException();
            }
        } catch (Exception e) {
            reply(id,false,op.startsWith("quote")?"Android 無法啟動背景服務。請回到 App 再試。":"無法啟動同步，請回到 App 後再試。");
        }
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
        if (mobile.returned(mode)) return;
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
    private static void appendFingerprint(SpannableStringBuilder text,String label,String digest) {
        text.append("\n\n").append(label).append("\n\u2066")
            .append(WalletChecks.displayFingerprint(digest),new TypefaceSpan("monospace"),Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            .append('\u2069');
    }

    private boolean canTrustSigner() {
        return resumed && web!=null && !isFinishing() && !isDestroyed() && !mobile.inUse();
    }

    private void trustSigner(int id,WalletLinks links,String wallet) throws Exception {
        if (!canTrustSigner()) throw new IOException();
        WalletChecks.SignerReview shown=links.review(wallet);
        if (shown.pinned()) { reply(id,true,"trusted"); return; }
        boolean zh=packs.traditionalChinese(), replace=!shown.previous.isEmpty();
        SpannableStringBuilder text=new SpannableStringBuilder("\u2066"+shown.pkg+"\u2069");
        if (replace) {
            text.append(zh?"\n\n簽署憑證已變更。若未預期更換金鑰，請取消。":
                "\n\nThe signer changed. Cancel if you did not expect a key change.");
            appendFingerprint(text,zh?"原信任的憑證 SHA-256":"Previously trusted SHA-256",shown.previous);
        }
        appendFingerprint(text,zh?"已安裝的簽署憑證 SHA-256":"Installed certificate SHA-256",shown.signer);
        text.append(zh?"\n\n請與簽署工具或可信來源核對。讀取憑證無法證明 App 來源可靠。":
            "\n\nCompare with your signing tool or a trusted source. Reading this certificate does not verify the app’s origin.");
        int theme="light".equals(appearance)?android.R.style.Theme_Material_Light_Dialog_Alert:
            android.R.style.Theme_Material_Dialog_Alert;
        AlertDialog prompt=new AlertDialog.Builder(this,theme)
            .setTitle(zh?"信任 Salmon 簽署憑證？":"Trust this Salmon signer?")
            .setMessage(text)
            .setNegativeButton(zh?"取消":"Cancel",null)
            .setPositiveButton(replace?(zh?"取代並信任":"Replace and trust"):(zh?"確認信任":"Trust"),(dialog,which)->{
                if (signerDialog!=dialog) return;
                signerDialog=null;
                try {
                    if (!canTrustSigner()) throw new IOException();
                    links.confirm(shown);
                    reply(id,true,"trusted");
                } catch (Exception changed) { reply(id,false,"changed"); }
            })
            .setOnDismissListener(dialog->{
                if (signerDialog!=dialog) return;
                signerDialog=null;
                reply(id,true,"cancel");
            }).create();
        prompt.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        prompt.show();
        prompt.getButton(AlertDialog.BUTTON_POSITIVE).setFilterTouchesWhenObscured(true);
        signerDialog=prompt;
    }

    private final class Bridge implements LocalWeb.Bridge {
        @JavascriptInterface public String cosmosEndpoint(String chain) { return CosmosBalanceSocket.defaultEndpoint(chain); }
        @JavascriptInterface public boolean balancesVisible() { return balancesVisible; }
        @JavascriptInterface public boolean streamStocks(int token,String symbols) {
            return stockChannel.subscribe(token,symbols,()->pricesAllowed && stocksAllowed && !quoteReturn.pending());
        }
        @JavascriptInterface public boolean streamIndices(int token,String symbols) {
            return indexChannel.subscribe(token,symbols,()->indicesAllowed && !quoteReturn.pending());
        }
        @JavascriptInterface public boolean takeLauncherStart() {
            return launcherStart.getAndSet(false);
        }
        @JavascriptInterface public boolean quoteReturnPending() { return quoteReturn.pending(); }
        @JavascriptInterface public boolean takeQuoteReturn() { return quoteReturn.take(); }
        @JavascriptInterface public boolean launchSync() {
            return getPreferences(MODE_PRIVATE).getBoolean("launchSync",true);
        }
        @JavascriptInterface public boolean launchQuotes() {
            return getPreferences(MODE_PRIVATE).getBoolean("launchQuotes",true);
        }
        @JavascriptInterface public boolean returnQuotes() {
            return getPreferences(MODE_PRIVATE).getBoolean("returnQuotes",true);
        }
        @JavascriptInterface public boolean openSync() {
            return SyncService.SHOW_SYNC.equals(getIntent().getAction());
        }
        @JavascriptInterface public boolean openRoutes() {
            return QuoteService.SHOW_ROUTES.equals(getIntent().getAction());
        }
        @JavascriptInterface public boolean openQuotes() {
            return QuoteService.SHOW_QUOTES.equals(getIntent().getAction());
        }
        @JavascriptInterface public boolean takeLaunchHint() {
            SharedPreferences prefs=getPreferences(MODE_PRIVATE);
            if (prefs.getBoolean("launchHintShown",false)) return false;
            prefs.edit().putBoolean("launchHintShown",true).apply();
            return true;
        }
        @JavascriptInterface public String language() { return packs.snapshot(); }
        @JavascriptInterface public String appearance() { return appearance; }
        @JavascriptInterface public String appVersion() { return BuildConfig.VERSION_NAME; }

        @JavascriptInterface public void post(int id, String op, String value) {
            if ("solanaListen".equals(op) || "ethereumListen".equals(op) || "arbitrumListen".equals(op) ||
                "tiaListen".equals(op) || "seiListen".equals(op) || "osmosisListen".equals(op)) {
                String chain=op.substring(0,op.length()-"Listen".length());
                runOnUiThread(()->listenBalances(id,chain,value));
                return;
            }
            if ("pick".equals(op) || "folder".equals(op) || "export".equals(op)) {
                runOnUiThread(() -> picker(id,op,value));
                return;
            }
            if ("quoteStart".equals(op)) {
                // Drain queued screen saves before handing the price cache to the service.
                disk.execute(() -> runOnUiThread(() -> syncCommand(id,op,value)));
                return;
            }
            if (op.startsWith("sync") || op.startsWith("quote")) {
                runOnUiThread(() -> syncCommand(id,op,value));
                return;
            }
            if ("logos".equals(op) || "logoAccess".equals(op) || "language".equals(op)) {
                ("logos".equals(op) ? artwork : downloads).execute(() -> {
                    try { reply(id,true,packs.request(op,value)); }
                    catch (Exception e) { reply(id,false,"pack-unavailable"); }
                });
                return;
            }
            if ("solanaDirectory".equals(op)) {
                downloads.execute(() -> {
                    try { reply(id,true,NodeReader.solanaDirectory()); }
                    catch (Exception e) { reply(id,false,"無法更新 Solana 公共節點清單"); }
                });
                return;
            }
            if (op.matches("walletOptions|salmonTrust|salmonPin|salmonDownload|gemDownload|mwa|mwaClear")) {
                runOnUiThread(() -> {
                    try {
                        if (isDestroyed() || web==null) return;
                        WalletLinks links=new WalletLinks(MainActivity.this);
                        if ("walletOptions".equals(op)) { reply(id,true,links.options()); return; }
                        if (signerDialog!=null) throw new IOException();
                        if ("salmonTrust".equals(op)) { trustSigner(id,links,value); return; }
                        if ("salmonPin".equals(op)) {
                            if (mobile.inUse()) throw new IOException();
                            JSONObject pin=new JSONObject(value);
                            links.pin((String)pin.get("wallet"),(String)pin.get("fingerprint"));
                            reply(id,true,"");
                            return;
                        }
                        if ("mwa".equals(op)) { mobile.start(id,value); return; }
                        if ("mwaClear".equals(op)) { mobile.clear(); reply(id,true,""); return; }
                        reply(id,true,links.open(op,value));
                    } catch (Exception e) { reply(id,false,"wallet-unavailable"); }
                });
                return;
            }
            if ("tradeRetryClear".equals(op)) {
                runOnUiThread(()->{
                    pendingTradeNotice=null;
                    TradeRetryService.clearResult(MainActivity.this);
                    reply(id,true,"ok");
                });
                return;
            }
            if ("tradeRetryStart".equals(op) || "tradeRetryStop".equals(op) || "tradeRetrySuccess".equals(op)) {
                runOnUiThread(()->{
                    try {
                        JSONObject args=new JSONObject(value);
                        String token=args.optString("id","");
                        if ("tradeRetrySuccess".equals(op)) {
                            String stage=args.getString("stage");
                            if (!("quote".equals(stage)||"review".equals(stage)) || web==null || isDestroyed()
                                || (args.has("id")?!token.equals(retryId):retryId!=null)) throw new IOException();
                            if (resumed) askForNotifications();
                            if (askingNotifications) pendingTradeNotice=stage;
                            else TradeRetryService.success(MainActivity.this,packs.traditionalChinese(),"review".equals(stage));
                        } else if ("tradeRetryStart".equals(op)) {
                            if (!resumed || isDestroyed() || web==null || retryId!=null) throw new IOException();
                            pendingTradeNotice=null;
                            TradeRetryService.start(MainActivity.this,token,event->{
                                if (!token.equals(retryId)) return;
                                if (!"tick".equals(event) && !"paused".equals(event)) retryId=null;
                                if (web!=null && !isDestroyed()) web.evaluateJavascript(
                                    "window.onTradeRetry?.("+JSONObject.quote(token)+","+JSONObject.quote(event)+")",null);
                            });
                            retryId=token;
                            askForNotifications();
                        } else if (token.equals(retryId)) {
                            TradeRetryService.stop(token,args.optBoolean("ready")?"ready":"cancel");
                        }
                        reply(id,true,"ok");
                    } catch (Exception e) { reply(id,false,"retry-unavailable"); }
                });
                return;
            }
            if ("tradeRequest".equals(op)) {
                downloads.execute(() -> {
                    try {
                        String config=vault.read("trading");
                        String key=config.isEmpty()?"":new JSONObject(config).optString("key","");
                        if (!resumed && new JSONObject(value).optBoolean("patch")) throw new IOException();
                        reply(id,true,Trading.request(value,key,confirmations));
                    } catch (Trading.Failure e) { reply(id,false,e.getMessage(),e.status,e.retryAfterMs); }
                    catch (Exception e) { reply(id,false,"trade-unavailable"); }
                });
                return;
            }
            if ("openPublic".equals(op)) {
                runOnUiThread(() -> {
                    try {
                        if (!Bulletins.canOpen(value)) throw new IOException();
                        startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(value)).addCategory(Intent.CATEGORY_BROWSABLE));
                        reply(id,true,"");
                    } catch(Exception e) { reply(id,false,"無法開啟外部頁面，請確認瀏覽器設定。"); }
                });
                return;
            }
            if ("bulletin".equals(op)) {
                downloads.execute(() -> {
                    try { reply(id,true,Bulletins.read(value,bulletinsAllowed,stockNewsAllowed)); }
                    catch(Exception e) { reply(id,false,"無法取得公開消息"); }
                });
                return;
            }
            if ("fundamental".equals(op)) {
                downloads.execute(() -> {
                    try {
                        reply(id,true,Markets.fundamental(value,()->resumed && pricesAllowed && stocksAllowed));
                    } catch (Markets.HttpError e) {
                        reply(id,false,"HTTP "+e.status,e.status,e.retryAfterMs);
                    } catch (Exception e) { reply(id,false,"fundamentals-unavailable"); }
                });
                return;
            }
            if ("price".equals(op) || "closedPrice".equals(op) || "indexPrice".equals(op) || "orderBook".equals(op) || "poolDepth".equals(op)) {
                final Markets.Grant grant=marketGrant;
                final Markets.History history=historyGrant;
                downloads.execute(() -> {
                    try {
                        if ("indexPrice".equals(op)) {
                            reply(id,true,Markets.downloadIndex(value,indicesAllowed));
                            return;
                        }
                        if ("poolDepth".equals(op)) {
                            reply(id,true,Markets.downloadPools(value,
                                ()->pricesAllowed && poolsAllowed && !quoteReturn.pending()));
                            return;
                        }
                        if ("orderBook".equals(op)) {
                            reply(id,true,Markets.downloadBook(value,
                                ()->pricesAllowed && booksAllowed && !quoteReturn.pending() &&
                                    (!value.startsWith("osmo:") || osmosisBooksAllowed)));
                            return;
                        }
                        if (!pricesAllowed) throw new IOException();
                        if ("closedPrice".equals(op)) {
                            reply(id,true,history.download(value,
                                ()->pricesAllowed && history==historyGrant && !QuoteService.quotes.hasSession()));
                            return;
                        }
                        reply(id,true,Markets.download(value,stocksAllowed,grant,
                            ()->pricesAllowed && grant==marketGrant && !QuoteService.quotes.hasSession(),vault::read));
                    } catch (Markets.HttpError e) {
                        reply(id,false,"行情服務回應 " + e.getMessage(),e.status,e.retryAfterMs);
                    } catch (Exception e) { reply(id,false,"暫時無法取得行情"); }
                });
                return;
            }
            disk.execute(() -> {
                try {
                    String out="";
                    if (("profile".equals(op) || "clear".equals(op)) && SyncService.hasSession()) {
                        reply(id,false,"同步中，請等本機資料更新完成");
                        return;
                    }
                    if (("prices".equals(op) || "clear".equals(op)) && QuoteService.quotes.hasSession()) {
                        reply(id,false,"正在更新公開行情…");
                        return;
                    }
                    switch(op) {
                        case "launchSync": case "launchQuotes": case "returnQuotes":
                            if (!"on".equals(value) && !"off".equals(value)) throw new IOException();
                            if (!getPreferences(MODE_PRIVATE).edit().putBoolean(op,"on".equals(value)).commit())
                                throw new IOException();
                            break;
                        case "appearance":
                            if (!Arrays.asList("light", "dark", "oled").contains(value)) throw new IOException();
                            if (!getPreferences(MODE_PRIVATE).edit().putString("appearance",value).commit())
                                throw new IOException();
                            appearance=value;
                            runOnUiThread(MainActivity.this::applyAppearance);
                            break;
                        case "allow":
                            try {
                                JSONObject options=value.startsWith("{")?new JSONObject(value):null;
                                boolean books=options!=null && Boolean.TRUE.equals(options.opt("orderBooks"));
                                boolean pools=options!=null && Boolean.TRUE.equals(options.opt("poolDepth"));
                                boolean closed=options!=null && options.has("historyMints");
                                historyGrant=closed?Markets.History.from(options.getJSONArray("historyMints")):Markets.History.NONE;
                                marketGrant=options==null || ((books || pools || closed) && !options.has("assets")) ?
                                    Markets.Grant.NONE:Markets.Grant.from(options.getJSONArray("assets"));
                                stocksAllowed=options==null?"stocks".equals(value):options.getBoolean("stocks");
                                booksAllowed=books;
                                poolsAllowed=pools;
                                osmosisBooksAllowed=books && Boolean.TRUE.equals(options.opt("osmosisBooks"));
                                pricesAllowed=options!=null || stocksAllowed || "yes".equals(value);
                            } catch (JSONException invalid) {
                                pricesAllowed=false;
                                stocksAllowed=false;
                                booksAllowed=false;
                                poolsAllowed=false;
                                osmosisBooksAllowed=false;
                                marketGrant=Markets.Grant.NONE;
                                historyGrant=Markets.History.NONE;
                                throw invalid;
                            } finally {
                                if (!stocksAllowed) stockChannel.close();
                                if (marketGrant==Markets.Grant.NONE) runOnUiThread(QuoteService.routes::revoke);
                            }
                            break;
                        case "compareKey": case "jupiterKey":
                            boolean jupiter="jupiterKey".equals(op);
                            String slot=jupiter?"jupiter":"compare";
                            if ("delete".equals(value)) vault.write(slot,"");
                            else if (!value.isEmpty()) {
                                if (!pricesAllowed || (jupiter && marketGrant==Markets.Grant.NONE) || !Markets.validKey(value))
                                    throw new IOException();
                                vault.write(slot,value);
                            }
                            out=Markets.validKey(vault.read(slot))?"yes":"no";
                            break;
                        case "bulletinAccess":
                        case "stockNewsAccess":
                        case "indexAccess":
                            boolean index="indexAccess".equals(op);
                            boolean stockNews="stockNewsAccess".equals(op);
                            String setting=index?"indices":stockNews?"stockNews":"bulletins";
                            if (!value.isEmpty()) {
                                if (!"yes".equals(value) && !"no".equals(value)) throw new IOException();
                                if (!getPreferences(MODE_PRIVATE).edit().putBoolean(setting,"yes".equals(value)).commit())
                                    throw new IOException();
                            }
                            boolean enabled=getPreferences(MODE_PRIVATE).getBoolean(setting,false);
                            if (index) {
                                indicesAllowed=enabled;
                                if (!enabled) indexChannel.close();
                            }
                            else if (stockNews) stockNewsAllowed=enabled;
                            else bulletinsAllowed=enabled;
                            out=enabled?"yes":"no";
                            break;
                        case "tradeConfig":
                            String stored=vault.read("trading");
                            JSONObject config=stored.isEmpty()?new JSONObject():new JSONObject(stored);
                            if (!value.isEmpty()) {
                                config=Trading.configure(config,value);
                                vault.write("trading",config.toString());
                            }
                            out=Trading.configuration(config);
                            break;
                        case "read":
                            if (!"prices".equals(value) && !"profile".equals(value) && !"baskets".equals(value))
                                throw new IOException();
                            out=vault.read(value);
                            break;
                        case "display": vault.updateDisplay(value); break;
                        case "stockRoutes":
                            if (!pricesAllowed || marketGrant==Markets.Grant.NONE || !value.isEmpty()) throw new IOException();
                            out=vault.read(op);
                            break;
                        case "strategies": case "skippedOrders": out=vault.versioned(op,value); break;
                        case "baskets":
                            if (value.length()>32768) throw new IOException();
                            vault.write(op,value);
                            break;
                        case "profile": case "prices": vault.write(op,value); break;
                        case "list": out=listFolder(value); break;
                        case "file":
                            Uri file=journal.get(value);
                            if (file==null) throw new IOException();
                            out=text(getContentResolver().openInputStream(file),12*1024*1024);
                            break;
                        case "retain": releaseFolders(value); break;
                        case "clear":
                            if (QuoteService.routes.hasSession()) throw new IOException();
                            poolsAllowed=false;
                            pricesAllowed=false; stocksAllowed=false; booksAllowed=false; osmosisBooksAllowed=false; indicesAllowed=false; marketGrant=Markets.Grant.NONE;
                            historyGrant=Markets.History.NONE;
                            stockChannel.close();
                            indexChannel.close();
                            bulletinsAllowed=false; stockNewsAllowed=false;
                            if (!getPreferences(MODE_PRIVATE).edit().remove("indices").remove("bulletins").remove("stockNews").commit()) throw new IOException();
                            releaseFolders("");
                            vault.clear();
                            break;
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
