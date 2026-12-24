package app.luma.wallet;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.*;
import android.webkit.*;
import java.io.IOException;
import java.util.concurrent.*;
import java.util.function.Consumer;
import org.json.JSONException;
import org.json.JSONObject;

/** A single, finite market update independent of both the Activity and
 * SyncService. The latter can keep checkpointing balances during a refresh. */
public class QuoteService extends Service {
    static final String SHOW_QUOTES="app.luma.wallet.SHOW_QUOTES", SHOW_ROUTES="app.luma.wallet.SHOW_ROUTES";
    private static final String STOP="app.luma.wallet.STOP_QUOTES", CHANNEL="public-quotes";

    // Same lifecycle and progress UI, independent Android foreground services.
    // A long list of swaps must not block prices, charts or liquidity alerts.
    public static final class Routes extends QuoteService {}
    static final Slot quotes=new Slot(QuoteService.class,103,SHOW_QUOTES);
    static final Slot routes=new Slot(Routes.class,104,SHOW_ROUTES);
    private final Slot slot=this instanceof Routes?routes:quotes;

    static final class Slot {
        private final Class<? extends QuoteService> service;
        private final int notice;
        private final String action;
        private volatile QuoteSession session;
        private QuoteService owner;
        Slot(Class<? extends QuoteService> service,int notice,String action) {
            this.service=service;
            this.notice=notice;
            this.action=action;
        }
        QuoteSession start(Context context,String plan,boolean prices,boolean stocks,boolean indices,Markets.Grant grant) throws JSONException {
            if (session!=null) return session;
            QuoteSession next=this==routes?new QuoteSession(plan,prices,grant):
                new QuoteSession(plan,prices,stocks,indices,grant);
            session=next;
            try {
                context.startForegroundService(new Intent(context,service).putExtra("id",next.id));
            } catch (RuntimeException unavailable) { next.finish("startup"); }
            return next;
        }
        boolean hasSession() { return session!=null; }
        void watch(String token,Consumer<String> reply) {
            if (session==null) reply.accept("");
            else session.watch(token,reply);
        }
        void detach(Consumer<String> reply) {
            if (session!=null) session.detach(reply);
        }
        void acknowledge(String id) {
            if (session!=null && session.finished && session.id.equals(id)) session=null;
        }
        void cancel(String id) {
            if (session==null || !session.id.equals(id) || session.finished) return;
            if (owner!=null) owner.finish("cancel");
            else session.finish("cancel");
        }
        void revoke() {
            if (session!=null) {
                cancel(session.id);
                session=null;
            }
        }
        String add(String batch) throws JSONException {
            if (session==null || session.finished) return "";
            session.routes.add(batch);
            publish();
            return session.id;
        }
        String changes(String request) throws JSONException {
            String[] parts=request.split(":");
            if (session==null || parts.length!=2 || !parts[0].equals(session.id)) throw new JSONException("No session");
            return session.routes.changes(Integer.parseInt(parts[1]));
        }
        void publish() {
            if (owner!=null) owner.notifyProgress();
            if (session!=null) session.publish();
        }
    }
    static void refreshNotification() {
        quotes.publish();
        routes.publish();
    }

    private final Handler main=new Handler(Looper.getMainLooper());
    private final Runnable timeout=()->finish("timeout");
    private final Runnable update=this::notifyProgress;
    private long nextNotice;
    private QuoteSession run;
    private WebView runtime;
    private final java.util.function.Consumer<String> sendQuote=script->
        main.post(()->{ if (runtime!=null && run!=null) runtime.evaluateJavascript(script,null); });
    private final StockSocket.Channel stockChannel=StockSocket.INSTANCE.new Channel(false,sendQuote);
    private final StockSocket.Channel indexChannel=StockSocket.INSTANCE.new Channel(true,sendQuote);
    private ExecutorService io;
    private NotificationManager manager;
    private AssetPacks packs;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent,int flags,int startId) {
        String id=intent==null?null:intent.getStringExtra("id");
        if (intent!=null && STOP.equals(intent.getAction())) slot.cancel(id);
        QuoteSession session=slot.session;
        if (session==null || session.finished || !session.id.equals(id)) {
            if (run==null) stopSelf(startId);
            return START_NOT_STICKY;
        }
        if (run!=null) return START_NOT_STICKY;
        run=session;
        slot.owner=this;
        try {
            manager=getSystemService(NotificationManager.class);
            packs=new AssetPacks(this);
            NotificationChannel channel=new NotificationChannel(CHANNEL,packs.label("行情更新"),NotificationManager.IMPORTANCE_LOW);
            channel.setShowBadge(false);
            manager.createNotificationChannel(channel);
            run.visible=notificationsEnabled();
            if (Build.VERSION.SDK_INT>=29)
                startForeground(slot.notice,notification(),ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            else startForeground(slot.notice,notification());
            run.publish();
            watchdog();
            io=run.routes==null?Executors.newFixedThreadPool(6):Executors.newSingleThreadExecutor();
            runtime=LocalWeb.create(getApplicationContext(),new Bridge(run),()->finish("renderer"));
            runtime.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT,false);
            runtime.loadUrl(LocalWeb.ORIGIN+"quote-worker.html");
        } catch (RuntimeException e) { finish("startup"); }
        // A stopped process keeps the last encrypted checkpoint. Do not
        // replay permission-sensitive requests from a stale intent.
        return START_NOT_STICKY;
    }
    private void watchdog() {
        main.removeCallbacks(timeout);
        main.postDelayed(timeout,120_000);
    }
    private boolean notificationsEnabled() {
        NotificationChannel channel=manager.getNotificationChannel(CHANNEL);
        return channel!=null && manager.areNotificationsEnabled() &&
            channel.getImportance()!=NotificationManager.IMPORTANCE_NONE &&
            (Build.VERSION.SDK_INT<33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)==PackageManager.PERMISSION_GRANTED);
    }
    private Notification notification() {
        Intent open=new Intent(this,MainActivity.class).setAction(slot.action)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
        Intent stop=new Intent(this,slot.service).setAction(STOP).putExtra("id",run.id);
        String detail=run.routes!=null?packs.label("股票代幣")+" · "+run.done+"/"+run.total:
            run.total>0?packs.label("正在取得歷史行情…")+" "+run.done+"/"+run.total:
            packs.label("正在更新公開行情…");
        Notification.Builder b=new Notification.Builder(this,CHANNEL)
            .setSmallIcon(R.drawable.ic_sync).setContentTitle(packs.label("行情更新")).setContentText(detail)
            .setContentIntent(PendingIntent.getActivity(this,slot.notice,open,PendingIntent.FLAG_IMMUTABLE))
            .setCategory(Notification.CATEGORY_PROGRESS).setVisibility(Notification.VISIBILITY_SECRET)
            .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
            .setProgress(run.total,run.done,run.total==0)
            .addAction(new Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(
                this,android.R.drawable.ic_delete),getString(android.R.string.cancel),
                PendingIntent.getService(this,run.id.hashCode(),stop,PendingIntent.FLAG_IMMUTABLE)).build());
        if (Build.VERSION.SDK_INT>=31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        return b.build();
    }
    private void progress() {
        run.publish();
        main.removeCallbacks(update);
        main.postAtTime(update,nextNotice);
    }
    private void notifyProgress() {
        main.removeCallbacks(update);
        if (run==null) return;
        nextNotice=SystemClock.uptimeMillis()+750;
        try {
            run.visible=notificationsEnabled();
            if (run.visible) manager.notify(slot.notice,notification());
        } catch (RuntimeException revoked) { run.visible=false; }
    }
    private void finish(String reason) {
        if (run==null) return;
        run.finish(reason);
        stockChannel.close();
        indexChannel.close();
        slot.owner=null;
        run=null;
        main.removeCallbacksAndMessages(null);
        if (io!=null) io.shutdownNow();
        if (runtime!=null) {
            runtime.removeJavascriptInterface("Luma");
            runtime.destroy();
            runtime=null;
        }
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }
    @Override public void onTimeout(int startId,int type) { finish("timeout"); }
    @Override public void onDestroy() { finish("service"); super.onDestroy(); }

    // Never expose the screen's bridge (profile, files, RPCs, settings)
    // to this WebView. Markets still enforces its native URL allowlists.
    private final class Bridge implements LocalWeb.Bridge {
        private final QuoteSession task;
        private JSONObject directory;
        private StockTokens search;
        private final Vault vault=Vault.shared(QuoteService.this);
        Bridge(QuoteSession task) { this.task=task; }
        @JavascriptInterface public boolean streamStocks(int token,String symbols) {
            return stockChannel.subscribe(token,symbols,()->!task.finished && task.prices && task.stocks);
        }
        @JavascriptInterface public boolean streamIndices(int token,String symbols) {
            return indexChannel.subscribe(token,symbols,()->!task.finished && task.indices);
        }
        @JavascriptInterface public void progress(int hits,int charts,int done,int total) {
            main.post(()->{
                if (task!=run) return;
                watchdog();
                if (task.routes!=null) return;
                task.hits=hits;
                task.charts=charts;
                task.done=done;
                task.total=total;
                QuoteService.this.progress();
            });
        }
        @JavascriptInterface public void finish(boolean success) {
            main.post(()->{ if (task==run) QuoteService.this.finish(success?"":"worker"); });
        }
        @JavascriptInterface public void post(int id,String op,String value) {
            main.post(()->{
                if (task!=run) return;
                watchdog();
                if (task.routes!=null && "routeNext".equals(op)) {
                    try {
                        String ticker=task.routes.next(value);
                        if (ticker==null) { QuoteService.this.finish(""); return; }
                        QuoteService.this.progress();
                        runtime.evaluateJavascript(LocalWeb.response(id,true,ticker,0,0),null);
                    } catch (JSONException invalid) { QuoteService.this.finish("worker"); }
                    return;
                }
                if (task.routes!=null && "routeWait".equals(op)) {
                    try {
                        task.routes.retry=Long.parseLong(value);
                        QuoteService.this.progress();
                        long wait=Math.min(30_000,Math.max(0,task.routes.retry-System.currentTimeMillis()));
                        main.postDelayed(()->{
                            if (task==run) runtime.evaluateJavascript(LocalWeb.response(id,true,"",0,0),null);
                        },wait);
                    } catch (NumberFormatException invalid) { QuoteService.this.finish("worker"); }
                    return;
                }
                io.execute(()->dispatch(id,op,value));
            });
        }
        private String routeRequest(String op,String value) throws Exception {
            StockTokens.Reader read=path->Markets.stockMarket(path,()->!task.finished);
            switch (op) {
                case "plan": return task.plan;
                case "stockRoutes":
                    if (value.isEmpty()) return vault.read(op);
                    if (value.length()>512*1024) throw new IOException();
                    synchronized (vault) {
                        if (!task.finished) vault.write(op,value);
                    }
                    return "";
                case "stockTokens":
                    if (!task.routes.checking(value)) throw new IOException();
                    search=new StockTokens();
                    if (directory==null) directory=new JSONObject(MainActivity.text(getAssets().open("stock-mints.json"),512*1024));
                    return search.search(directory,value,task.routes.manualDetail(),read).toString();
                case "stockTokenRoute":
                    if (search==null) throw new IOException();
                    String result=search.roundTripUsdc(value,read);
                    return result==null?"no":result;
                default: throw new IOException();
            }
        }
        private void dispatch(int id,String op,String value) {
            if (task.finished) return;
            boolean ok=true;
            int status=0;
            long delay=0;
            String result="";
            try {
                if (task.routes!=null) result=routeRequest(op,value);
                else switch (op) {
                    case "plan": result=task.plan; break;
                    case "cache": result=vault.read("prices"); break;
                    case "save":
                        synchronized (vault) {
                            if (task.finished) return;
                            vault.write("prices",value);
                        }
                        break;
                    case "price":
                        if (!task.prices) throw new IOException();
                        result=Markets.download(value,task.stocks,task.grant,()->!task.finished,vault::read);
                        break;
                    case "compareKey":
                        if (!task.prices || !value.isEmpty()) throw new IOException();
                        result=Markets.validKey(vault.read("compare"))?"yes":"no";
                        break;
                    case "indexPrice": result=Markets.downloadIndex(value,task.indices); break;
                    default: throw new IOException();
                }
            } catch (Markets.HttpError e) {
                ok=false; status=e.status; delay=e.retryAfterMs;
            } catch (Exception e) { ok=false; }
            String script=LocalWeb.response(id,ok,result,status,delay);
            boolean saved=ok && "save".equals(op);
            main.post(()->{
                if (task!=run) return;
                if (saved) task.checkpoint++;
                runtime.evaluateJavascript(script,null);
            });
        }
    }
}
