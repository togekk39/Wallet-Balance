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

/** A single, finite market update independent of both the Activity and
 * SyncService. The latter can keep checkpointing balances during a refresh. */
public final class QuoteService extends Service {
    static final String SHOW_QUOTES="app.luma.wallet.SHOW_QUOTES";
    private static final String STOP="app.luma.wallet.STOP_QUOTES", CHANNEL="public-quotes";
    private static final int NOTICE=103;
    // Only the main looper changes the current session or its watcher.
    private static volatile QuoteSession session;
    private static QuoteService owner;

    static QuoteSession start(Context context,String plan,boolean prices,boolean stocks,boolean indices,Markets.Grant grant) throws JSONException {
        if (session!=null) return session;
        QuoteSession next=new QuoteSession(plan,prices,stocks,indices,grant);
        session=next;
        try {
            context.startForegroundService(new Intent(context,QuoteService.class).putExtra("id",next.id));
        } catch (RuntimeException unavailable) { next.finish("startup"); }
        return next;
    }
    static boolean hasSession() { return session!=null; }
    static void watch(String token,Consumer<String> reply) {
        if (session==null) reply.accept("");
        else session.watch(token,reply);
    }
    static void detach(Consumer<String> reply) {
        if (session!=null) session.detach(reply);
    }
    static void acknowledge(String id) {
        if (session!=null && session.finished && session.id.equals(id)) session=null;
    }
    static void cancel(String id) {
        if (session==null || !session.id.equals(id) || session.finished) return;
        if (owner!=null) owner.finish("cancel");
        else session.finish("cancel");
    }
    static void refreshNotification() {
        if (owner!=null) { owner.notifyProgress(); owner.run.publish(); }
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
        if (intent!=null && STOP.equals(intent.getAction())) cancel(id);
        if (session==null || session.finished || !session.id.equals(id)) {
            if (run==null) stopSelf(startId);
            return START_NOT_STICKY;
        }
        if (run!=null) return START_NOT_STICKY;
        run=session;
        owner=this;
        try {
            manager=getSystemService(NotificationManager.class);
            packs=new AssetPacks(this);
            NotificationChannel channel=new NotificationChannel(CHANNEL,packs.label("行情更新"),NotificationManager.IMPORTANCE_LOW);
            channel.setShowBadge(false);
            manager.createNotificationChannel(channel);
            run.visible=notificationsEnabled();
            if (Build.VERSION.SDK_INT>=29)
                startForeground(NOTICE,notification(),ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            else startForeground(NOTICE,notification());
            run.publish();
            watchdog();
            io=Executors.newFixedThreadPool(6);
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
        Intent open=new Intent(this,MainActivity.class).setAction(SHOW_QUOTES)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
        Intent stop=new Intent(this,QuoteService.class).setAction(STOP).putExtra("id",run.id);
        String detail=run.total>0?packs.label("正在取得歷史行情…")+" "+run.done+"/"+run.total:
            packs.label("正在更新公開行情…");
        Notification.Builder b=new Notification.Builder(this,CHANNEL)
            .setSmallIcon(R.drawable.ic_sync).setContentTitle(packs.label("行情更新")).setContentText(detail)
            .setContentIntent(PendingIntent.getActivity(this,NOTICE,open,PendingIntent.FLAG_IMMUTABLE))
            .setCategory(Notification.CATEGORY_PROGRESS).setVisibility(Notification.VISIBILITY_SECRET)
            .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
            .setProgress(run.total,run.done,run.total==0)
            .addAction(new Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(
                this,android.R.drawable.ic_delete),getString(android.R.string.cancel),
                PendingIntent.getService(this,run.id.hashCode(),stop,PendingIntent.FLAG_IMMUTABLE)).build());
        if (Build.VERSION.SDK_INT>=31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        return b.build();
    }
    private void notifyProgress() {
        main.removeCallbacks(update);
        if (run==null) return;
        nextNotice=SystemClock.uptimeMillis()+750;
        try {
            run.visible=notificationsEnabled();
            if (run.visible) manager.notify(NOTICE,notification());
        } catch (RuntimeException revoked) { run.visible=false; }
    }
    private void finish(String reason) {
        if (run==null) return;
        run.finish(reason);
        stockChannel.close();
        indexChannel.close();
        owner=null;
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
                task.hits=hits;
                task.charts=charts;
                task.done=done;
                task.total=total;
                task.publish();
                main.removeCallbacks(update);
                main.postAtTime(update,nextNotice);
            });
        }
        @JavascriptInterface public void finish(boolean success) {
            main.post(()->{ if (task==run) QuoteService.this.finish(success?"":"worker"); });
        }
        @JavascriptInterface public void post(int id,String op,String value) {
            main.post(()->{
                if (task!=run) return;
                watchdog();
                io.execute(()->dispatch(id,op,value));
            });
        }
        private void dispatch(int id,String op,String value) {
            if (task.finished) return;
            boolean ok=true;
            int status=0;
            long delay=0;
            String result="";
            try {
                switch (op) {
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
