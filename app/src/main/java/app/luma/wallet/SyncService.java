package app.luma.wallet;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.*;
import android.widget.RemoteViews;
import java.util.*;
import java.util.function.Consumer;
import org.json.*;

/** Owns exactly one explicitly approved run. No persisted commands or automatic restarts. */
public final class SyncService extends Service {
    private static final String CHANNEL = "wallet-sync";
    private static final int NOTIFICATION = 101;
    static final String SHOW_SYNC = "app.luma.wallet.SHOW_SYNC";
    private static final String PAUSE = "app.luma.wallet.PAUSE";

    // The activity and service share a process. Only the main looper modifies the
    // session. The disk executor also checks its presence before editing the vault.
    private static volatile Session session;
    private static final class Session {
        final String id = UUID.randomUUID().toString();
        final Set<String> endpoints = new HashSet<>();
        final boolean all;
        final int total;
        String plan;
        int revision, done;
        boolean paused, waiting, finished, failed, visible;
        SyncService owner;
        Consumer<String> listener;

        Session(String plan) throws JSONException {
            this.plan = plan;
            JSONObject request = new JSONObject(plan);
            all = request.getBoolean("all");
            JSONArray jobs = request.getJSONArray("jobs");
            total = jobs.length();
            if (total < 1 || total > 7 || (!all && total != 1)) throw new JSONException("Invalid sync");
            for (int i=0; i<total; i++) {
                JSONObject job = jobs.getJSONObject(i);
                endpoints.add(job.getString("endpoint"));
                if ("solana".equals(job.getString("chain"))) {
                    JSONArray backups = job.optJSONArray("backups");
                    if (backups != null) {
                        for (int k=0; k<backups.length(); k++) endpoints.add(backups.getString(k));
                    }
                }
            }
        }
        String token() { return id + "." + revision; }
        String snapshot() {
            try {
                return new JSONObject().put("id",id).put("token",token()).put("plan",plan)
                    .put("paused",paused).put("finished",finished).put("failed",failed)
                    .put("visible",visible).toString();
            } catch (JSONException impossible) { throw new AssertionError(impossible); }
        }
        void publish() {
            revision++;
            Consumer<String> current = listener;
            listener = null;
            if (current != null) current.accept(snapshot());
        }
    }

    static boolean hasSession() { return session != null; }
    static String start(Context context, String plan) throws JSONException {
        if (session != null) return session.snapshot();
        Session next = new Session(plan);
        session = next;
        try {
            // Only a random session ID goes through Android IPC, never an address, key or YML.
            context.startForegroundService(new Intent(context,SyncService.class).putExtra("id",next.id));
            return next.snapshot();
        } catch (RuntimeException e) {
            session = null;
            throw e;
        }
    }

    // A single outstanding watch avoids polling. A returning screen supplies
    // an empty token to read the latest progress or the unacknowledged result.
    static void watch(String token, Consumer<String> listener) {
        Session run = session;
        if (run == null) listener.accept("");
        else if (run.finished || !run.token().equals(token)) listener.accept(run.snapshot());
        else run.listener = listener;
    }
    static void detach(Consumer<String> listener) {
        if (session != null && session.listener == listener) session.listener = null;
    }
    static void acknowledge(String id) {
        if (session != null && session.finished && session.id.equals(id)) session = null;
    }
    static void pause(String id) {
        Session run = session;
        if (run == null || !run.id.equals(id) || run.finished || run.paused) return;
        run.paused = true;
        run.publish();
        if (run.owner != null) {
            run.owner.updateNotice();
            run.owner.worker.pause();
        }
    }
    static void refreshNotification() {
        if (session != null && session.owner != null) {
            session.owner.updateNotice();
            session.publish();
        }
    }

    private Session run;
    private SyncWorker worker;
    private NotificationManager manager;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable update = this::updateNotice;
    private long nextNotice;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        String id = intent == null ? null : intent.getStringExtra("id");
        if (session == null || session.finished || !session.id.equals(id)) {
            if (run == null) stopSelf(startId);
            return START_NOT_STICKY;
        }
        if (PAUSE.equals(intent.getAction())) {
            pause(id);
            return START_NOT_STICKY;
        }
        if (run != null) return START_NOT_STICKY;
        run = session;
        run.owner = this;
        try {
            manager = getSystemService(NotificationManager.class);
            NotificationChannel channel = new NotificationChannel(CHANNEL,"錢包同步",NotificationManager.IMPORTANCE_LOW);
            channel.setShowBadge(false);
            manager.createNotificationChannel(channel);
            run.visible = notificationsEnabled();
            Notification notice = notification();
            if (Build.VERSION.SDK_INT >= 29)
                startForeground(NOTIFICATION,notice,ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            else startForeground(NOTIFICATION,notice);
            run.publish();
            worker = new SyncWorker(this,run.plan,run.endpoints);
            worker.start(run.paused);
        } catch (RuntimeException e) { finishRun(true); }
        return START_NOT_STICKY;
    }

    private boolean notificationsEnabled() {
        return manager.areNotificationsEnabled() &&
            manager.getNotificationChannel(CHANNEL).getImportance() != NotificationManager.IMPORTANCE_NONE &&
            (Build.VERSION.SDK_INT < 33 ||
             checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED);
    }
    private Notification notification() {
        Intent open = new Intent(this,MainActivity.class).setAction(SHOW_SYNC)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent content = PendingIntent.getActivity(this,0,open,PendingIntent.FLAG_IMMUTABLE);
        SyncProgress progress = new SyncProgress(run.plan,run.paused,System.currentTimeMillis());
        SyncProgress.Row active = progress.active;
        Notification.Builder b = new Notification.Builder(this,CHANNEL)
            .setSmallIcon(R.drawable.ic_sync)
            .setContentTitle(active.compact).setContentText(active.detail).setContentIntent(content)
            .setProgress(active.max,active.value,active.indeterminate)
            .setCategory(Notification.CATEGORY_PROGRESS).setVisibility(Notification.VISIBILITY_SECRET)
            .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false);
        if (run.all) b.setSubText(run.done + "/" + run.total + " 鏈");
        if (progress.rows.size() > 1) {
            RemoteViews list = new RemoteViews(getPackageName(),R.layout.sync_progress);
            list.removeAllViews(R.id.chains);
            // Android places the active progress bar below the decorated list.
            list.setTextViewText(R.id.active_chain,active.title);
            for (SyncProgress.Row row : progress.rows) {
                RemoteViews line = new RemoteViews(getPackageName(),R.layout.sync_chain);
                line.setTextViewText(R.id.chain_name,row.name);
                line.setTextViewText(R.id.chain_status,row.label);
                line.setProgressBar(R.id.chain_bar,row.max,row.value,row.indeterminate);
                line.setContentDescription(R.id.chain_bar,row.title + " · " + row.detail);
                list.addView(R.id.chains,line);
            }
            b.setStyle(new Notification.DecoratedCustomViewStyle()).setCustomBigContentView(list);
        } else {
            b.setStyle(new Notification.BigTextStyle().setBigContentTitle(active.title).bigText(active.detail));
        }
        if (Build.VERSION.SDK_INT >= 31)
            b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        if (!run.paused) {
            Intent pause = new Intent(this,SyncService.class).setAction(PAUSE)
                .putExtra("id",run.id);
            PendingIntent button = PendingIntent.getService(this,run.id.hashCode(),pause,PendingIntent.FLAG_IMMUTABLE);
            b.addAction(new Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(
                this,android.R.drawable.ic_media_pause),"暫停同步",button).build());
        }
        return b.build();
    }
    private void updateNotice() {
        handler.removeCallbacks(update);
        if (run == null) return;
        run.visible = notificationsEnabled();
        nextNotice = SystemClock.uptimeMillis()+1000;
        if (run.visible) {
            try { manager.notify(NOTIFICATION,notification()); }
            catch (SecurityException revoked) { run.visible = false; }
            // No new worker events arrive during a long Retry-After.
            if (run.visible && run.waiting && !run.paused) handler.postAtTime(update,nextNotice);
        }
    }

    void progress(String plan, int done, boolean waiting, boolean finished) {
        run.plan = plan;
        run.done = done;
        run.waiting = waiting;
        if (finished) { finishRun(false); return; }
        run.publish();
        handler.removeCallbacks(update);
        handler.postAtTime(update,nextNotice);
    }
    void finishRun(boolean failed) {
        if (run == null) return;
        handler.removeCallbacks(update);
        if (worker != null) worker.close();
        worker = null;
        run.owner = null;
        run.failed = failed;
        run.finished = true;
        run.publish();
        run = null;
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }
    @Override public void onTimeout(int startId, int type) { finishRun(true); }
    @Override public void onDestroy() {
        finishRun(true);
        super.onDestroy();
    }
}
