package app.luma.wallet;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.os.*;
import java.util.function.Consumer;

/** Clock for a user-started, in-memory portfolio check. The trade screen
 * retains its wallet/session checks and rate limiter. No order in intents. */
public final class TradeRetryService extends Service {
    private static final String CHANNEL="portfolio-checks", CANCEL="cancel";
    static final String SHOW="app.luma.wallet.SHOW_TRADE_RETRY";
    private static final int NOTICE=107, READY=108, INTERVAL=30_000;
    private static Session current;
    private final Handler timer=new Handler(Looper.getMainLooper());
    private Session run;
    private NotificationManager manager;
    private AssetPacks packs;

    // All access is on the main looper. A stale notification must never
    // cancel a later check, even if it is for the same asset.
    private static final class Session {
        final String id;
        final long end;
        final Consumer<String> event;
        TradeRetryService service;
        Session(String id,long duration,Consumer<String> event) {
            this.id=id;
            this.end=SystemClock.elapsedRealtime()+duration;
            this.event=event;
        }
    }

    static void start(Context context,String id,long duration,Consumer<String> event) {
        if (current!=null || !id.matches("[0-9-]{1,48}") || duration<=0 || duration>900_000)
            throw new IllegalArgumentException();
        current=new Session(id,duration,event);
        try {
            context.getSystemService(NotificationManager.class).cancel(READY);
            context.startForegroundService(new Intent(context,TradeRetryService.class).putExtra("id",id));
        } catch (RuntimeException e) { current=null; throw e; }
    }

    static void stop(String id,String reason) {
        Session task=current;
        if (task==null || !task.id.equals(id)) return;
        current=null;
        if (task.service!=null) task.service.finish(reason);
        task.event.accept(reason);
    }
    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent,int flags,int startId) {
        String id=intent==null?null:intent.getStringExtra("id");
        if (intent!=null && CANCEL.equals(intent.getAction())) stop(id,"cancel");
        if (current==null || !current.id.equals(id)) {
            if (run==null) stopSelf(startId);
            return START_NOT_STICKY;
        }
        if (run!=null) return START_NOT_STICKY;
        run=current;
        run.service=this;
        try {
            packs=new AssetPacks(this);
            manager=getSystemService(NotificationManager.class);
            manager.createNotificationChannel(new NotificationChannel(CHANNEL,title(),
                NotificationManager.IMPORTANCE_DEFAULT));
            Notification n=notification(false);
            if (Build.VERSION.SDK_INT>=29) startForeground(NOTICE,n,ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            else startForeground(NOTICE,n);
            pulse();
        } catch (RuntimeException e) { stop(id,"startup"); }
        return START_NOT_STICKY;
    }

    private void pulse() {
        if (run==null || current!=run) return;
        long remaining=run.end-SystemClock.elapsedRealtime();
        if (remaining<=0) { stop(run.id,"timeout"); return; }
        timer.postDelayed(this::pulse,Math.min(INTERVAL,remaining));
        run.event.accept("tick");
    }

    private String title() { return packs.traditionalChinese()?"組合交易重試":"Portfolio retry"; }
    private Notification notification(boolean ready) {
        String text=packs.traditionalChinese()?
            (ready?"檢查通過，請回到組合重新核對。":"正在背景定期檢查，尚未送單。"):
            (ready?"Check passed. Review your portfolio again.":"Checking in the background. No order submitted.");
        Intent open=new Intent(this,MainActivity.class).setAction(SHOW)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
        Notification.Builder b=new Notification.Builder(this,CHANNEL)
            .setSmallIcon(R.drawable.ic_sync).setContentTitle(title()).setContentText(text)
            .setContentIntent(PendingIntent.getActivity(this,NOTICE,open,PendingIntent.FLAG_IMMUTABLE))
            .setVisibility(Notification.VISIBILITY_SECRET).setAutoCancel(ready).setOngoing(!ready)
            .setOnlyAlertOnce(true).setTimeoutAfter(Math.max(1000,run.end-SystemClock.elapsedRealtime()));
        if (!ready) {
            Intent cancel=new Intent(this,TradeRetryService.class).setAction(CANCEL).putExtra("id",run.id);
            b.addAction(new Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(
                this,android.R.drawable.ic_delete),getString(android.R.string.cancel),
                PendingIntent.getService(this,run.id.hashCode(),cancel,PendingIntent.FLAG_IMMUTABLE)).build());
            if (Build.VERSION.SDK_INT>=31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        }
        return b.build();
    }
    private void finish(String reason) {
        timer.removeCallbacksAndMessages(null);
        stopForeground(STOP_FOREGROUND_REMOVE);
        if ("ready".equals(reason) && SystemClock.elapsedRealtime()<run.end) {
            try { manager.notify(READY,notification(true)); }
            catch (RuntimeException ignored) { /* In-app status remains available. */ }
        }
        run=null;
        stopSelf();
    }
    @Override public void onTimeout(int startId,int type) { if (run!=null) stop(run.id,"timeout"); }
    @Override public void onDestroy() {
        if (run!=null) stop(run.id,"cancel");
        super.onDestroy();
    }
}
