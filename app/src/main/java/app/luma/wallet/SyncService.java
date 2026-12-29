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
import java.util.concurrent.*;
import org.json.*;

/** One approved run. Only system redelivery of its opaque ID may restore it. */
public final class SyncService extends Service {
    private static final String CHANNEL = "wallet-sync";
    private static final int NOTIFICATION = 101, ERROR_NOTICE = 102;
    private static final ExecutorService records = Executors.newSingleThreadExecutor();
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static volatile boolean restoring;
    private static Consumer<String> pendingWatch;
    static final String SHOW_SYNC = "app.luma.wallet.SHOW_SYNC";
    private static final String START = "app.luma.wallet.START_SYNC";
    private static final String PAUSE = "app.luma.wallet.PAUSE";

    // The activity and service share a process. Only the main looper modifies the
    // session. The disk executor also checks its presence before editing the vault.
    private static volatile Session session;
    private static final class Session {
        final String id, request;
        long updated, resumeAt;
        int recoveries;
        String reason="", recovery="";
        boolean reportFailed;
        final Set<String> endpoints = new HashSet<>();
        final boolean all,monitor;
        final int total;
        String plan;
        int revision, done;
        boolean paused, waiting, finished, failed, visible;
        SyncService owner;
        Consumer<String> listener;

        Session(String id, String plan) throws JSONException {
            this.id = id;
            this.request = plan;
            this.plan = plan;
            updated = System.currentTimeMillis();
            JSONObject request = new JSONObject(plan);
            all = request.getBoolean("all");
            JSONArray jobs = request.getJSONArray("jobs");
            total = jobs.length();
            if (total < 1 || total > 7 || (!all && total != 1)) throw new JSONException("Invalid sync");
            monitor=total==1 && jobs.getJSONObject(0).has("watchOnly");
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
                    .put("visible",visible).put("reason",reason).put("updated",updated)
                    .put("pid",android.os.Process.myPid())
                    .put("recovery",recovery).put("recoveries",recoveries).put("resumeAt",resumeAt)
                    .put("reportFailed",reportFailed).toString();
            } catch (JSONException impossible) { throw new AssertionError(impossible); }
        }
        void publish() {
            updated = System.currentTimeMillis();
            revision++;
            Consumer<String> current = listener;
            listener = null;
            if (current != null) current.accept(snapshot());
        }
    }

    static boolean hasSession() { return session != null || restoring; }

    // Keep journal writes ordered with completion, deletion and reads. Only
    // the encrypted vault sees the request, never an intent or notification.
    private static void save(Context context, Session current) {
        // A foreground catch-up must never replace the resumable manual
        // sync record or restart on Android redelivery after process death.
        if (current.monitor) return;
        Vault vault=Vault.shared(context);
        String snapshot=current.snapshot();
        records.execute(() -> {
            try { vault.write("sync",SyncRecord.encode(snapshot,current.request)); }
            catch (Exception e) {
                main.post(() -> {
                    if (session==current && !current.reportFailed) {
                        current.reportFailed=true;
                        current.publish();
                    }
                });
            }
        });
    }
    // Only use Android's numeric exit reason for our exact process and time
    // interval. Do not read diagnostic traces, arbitrary messages or other apps.
    private static String exitReason(Context context, JSONObject previous) {
        int pid=previous.optInt("pid");
        if (Build.VERSION.SDK_INT>=30 && pid>0 && pid!=android.os.Process.myPid()) {
            try {
                ActivityManager manager=context.getSystemService(ActivityManager.class);
                for (ApplicationExitInfo info:manager.getHistoricalProcessExitReasons(null,pid,1)) {
                    if (!context.getPackageName().equals(info.getProcessName()) ||
                            info.getTimestamp()<previous.optLong("updated")) continue;
                    switch (info.getReason()) {
                        case ApplicationExitInfo.REASON_LOW_MEMORY: return "memory";
                        case ApplicationExitInfo.REASON_ANR: return "unresponsive";
                        case ApplicationExitInfo.REASON_CRASH:
                        case ApplicationExitInfo.REASON_CRASH_NATIVE: return "crash";
                        case ApplicationExitInfo.REASON_USER_REQUESTED:
                        case ApplicationExitInfo.REASON_USER_STOPPED: return "stopped";
                        case ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE: return "resources";
                        case ApplicationExitInfo.REASON_SIGNALED: return "terminated";
                        default: break;
                    }
                }
            } catch (RuntimeException unavailable) { /* report only what we know */ }
        }
        return "interrupted";
    }

    static void last(Context context, Consumer<String> reply) {
        Vault vault=Vault.shared(context);
        records.execute(() -> {
            try {
                String data=vault.read("sync");
                if (data.isEmpty()) { reply.accept(""); return; }
                JSONObject summary=new JSONObject(data).getJSONObject("summary");
                if (!summary.optBoolean("finished") && !summary.optBoolean("paused") && !hasSession())
                    summary.put("reason",exitReason(context,summary));
                summary.remove("pid");
                reply.accept(summary.toString());
            } catch (Exception e) { reply.accept(null); }
        });
    }
    static void forget(Context context, Consumer<Boolean> reply) {
        Vault vault=Vault.shared(context);
        context.getSystemService(NotificationManager.class).cancel(ERROR_NOTICE);
        records.execute(() -> {
            try { vault.forgetSync(); reply.accept(true); }
            catch (Exception e) { reply.accept(false); }
        });
    }
    static String start(Context context, String plan) throws JSONException {
        if (session != null) return session.snapshot();
        if (restoring) throw new IllegalStateException();
        if (pendingWatch!=null) { pendingWatch.accept(""); pendingWatch=null; }
        Session next = new Session(UUID.randomUUID().toString(),plan);
        session = next;
        try {
            // Only a random session ID goes through Android IPC, never an address, key or YML.
            context.startForegroundService(new Intent(context,SyncService.class).setAction(START).putExtra("id",next.id));
            return next.snapshot();
        } catch (RuntimeException e) {
            next.failed = next.finished = true;
            next.reason = "startup";
            save(context,next);
        }
        return next.snapshot();
    }

    // A single outstanding watch avoids polling. A returning screen supplies
    // an empty token to read the latest progress or the unacknowledged result.
    static void watch(String token, Consumer<String> listener) {
        Session run = session;
        // A screen may open during the delay before Android recreates a
        // killed service. Reconnect that screen once, without starting a job.
        if (restoring || (run==null && token.startsWith("restore:"))) pendingWatch=listener;
        else if (run == null) listener.accept("");
        else if (run.finished || !run.token().equals(token)) listener.accept(run.snapshot());
        else run.listener = listener;
    }
    static void detach(Consumer<String> listener) {
        if (pendingWatch==listener) pendingWatch=null;
        if (session != null && session.listener == listener) session.listener = null;
    }
    static void acknowledge(String id) {
        if (session != null && session.finished && session.id.equals(id)) session = null;
    }
    static void pauseMonitor() {
        if (session!=null && session.monitor) pause(session.id);
    }
    static void pause(String id) {
        Session run = session;
        if (run == null || !run.id.equals(id) || run.finished || run.paused) return;
        run.paused = true;
        run.publish();
        if (run.owner != null) {
            save(run.owner,run);
            run.owner.updateNotice();
            if (run.owner.worker!=null) run.owner.worker.pause();
            else run.owner.finishRun("");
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
    private AssetPacks packs;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable update = this::updateNotice;
    private long nextNotice, nextSave;
    private boolean cancelledRestore;
    private final Runnable recover=() -> startWorker(true);

    @Override public IBinder onBind(Intent intent) { return null; }

    private void foreground(Notification notice) {
        if (Build.VERSION.SDK_INT >= 29)
            startForeground(NOTIFICATION,notice,ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        else startForeground(NOTIFICATION,notice);
    }
    private void channel() {
        if(packs==null)packs=new AssetPacks(this);
        manager = getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(CHANNEL,packs.label("錢包同步"),NotificationManager.IMPORTANCE_LOW);
        channel.setShowBadge(false);
        manager.createNotificationChannel(channel);
    }
    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        String id = intent == null ? null : intent.getStringExtra("id");
        if (intent!=null && PAUSE.equals(intent.getAction())) {
            if (restoring) cancelledRestore=true;
            else pause(id);
            if (run==null && !restoring) stopSelf(startId);
            return START_NOT_STICKY;
        }
        // Android may redeliver the original foreground start with flags=0.
        // The non-exported service accepts only the original action AND the
        // opaque ID matched against the encrypted, still-active request.
        if (session==null && id!=null && START.equals(intent.getAction()) && !restoring) {
            restoring=true;
            try {
                channel();
                foreground(new Notification.Builder(this,CHANNEL).setSmallIcon(R.drawable.ic_sync)
                    .setContentTitle(packs.label("正在恢復同步")).setVisibility(Notification.VISIBILITY_SECRET)
                    .setOngoing(true).build());
                restore(id);
                return START_REDELIVER_INTENT;
            } catch (RuntimeException e) {
                restored();
                stopSelf(startId);
                return START_NOT_STICKY;
            }
        }
        if (session == null || session.finished || !session.id.equals(id)) {
            if (run == null && !restoring) stopSelf(startId);
            return START_NOT_STICKY;
        }
        boolean monitor=session.monitor;
        if (run == null) begin(session);
        return monitor?START_NOT_STICKY:START_REDELIVER_INTENT;
    }

    private void restore(String id) {
        Vault vault=Vault.shared(this);
        records.execute(() -> {
            Session saved=null;
            try {
                JSONObject record=new JSONObject(vault.read("sync"));
                JSONObject view=record.getJSONObject("summary");
                String request=SyncRecord.authorizedRequest(record,id);
                Session candidate=new Session(id,SyncRecord.resume(request,view.getString("plan")));
                candidate.recoveries=view.optInt("recoveries")+1;
                candidate.recovery="process";
                saved=candidate;
            } catch (Exception ignored) { /* never run an unreadable or revoked request */ }
            Session resume=saved;
            main.post(() -> {
                if (!restoring || cancelledRestore || resume==null || session!=null) {
                    if (cancelledRestore && resume!=null) {
                        resume.paused=resume.finished=true;
                        save(this,resume);
                    }
                    restored();
                    stopForeground(STOP_FOREGROUND_REMOVE);
                    stopSelf();
                    return;
                }
                session=resume;
                begin(resume);
                restored();
            });
        });
    }
    private static void restored() {
        restoring=false;
        Consumer<String> listener=pendingWatch;
        pendingWatch=null;
        if (listener!=null) watch("",listener);
    }
    private void begin(Session current) {
        run=current;
        run.owner=this;
        try {
            channel();
            if (!run.monitor) manager.cancel(ERROR_NOTICE);
            run.visible=notificationsEnabled();
            foreground(notification());
            run.publish();
            save(this,run);
            startWorker(false);
        } catch (RuntimeException e) { finishRun("startup"); }
    }
    private void startWorker(boolean resumed) {
        if (run==null) return;
        if (run.paused) { finishRun(""); return; }
        try {
            String request=resumed ? SyncRecord.resume(run.request,run.plan) : run.request;
            run.resumeAt=0;
            worker=new SyncWorker(this,request,run.endpoints);
            worker.start(false);
        } catch (JSONException e) { finishRun("plan"); }
          catch (RuntimeException e) { finishRun("runtime"); }
    }
    void restartWorker(String cause) {
        if (run==null) return;
        if (run.paused) { finishRun(""); return; }
        if (worker!=null) worker.close();
        worker=null;
        run.recovery=cause;
        long delay=Math.min(60_000L,2000L << Math.min(run.recoveries,5));
        run.recoveries++;
        run.resumeAt=System.currentTimeMillis()+delay;
        run.waiting=true;
        run.publish();
        save(this,run);
        updateNotice();
        handler.postDelayed(recover,delay);
    }

    private boolean notificationsEnabled() {
        NotificationChannel channel=manager.getNotificationChannel(CHANNEL);
        return channel!=null && manager.areNotificationsEnabled() &&
            channel.getImportance() != NotificationManager.IMPORTANCE_NONE &&
            (Build.VERSION.SDK_INT < 33 ||
             checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED);
    }
    private PendingIntent openSync() {
        Intent open = new Intent(this,MainActivity.class).setAction(SHOW_SYNC)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(this,0,open,PendingIntent.FLAG_IMMUTABLE);
    }
    private Notification notification() {
        PendingIntent content=openSync();
        SyncProgress progress = new SyncProgress(run.plan,run.paused,System.currentTimeMillis());
        SyncProgress.Row active = progress.active;
        Notification.Builder b = new Notification.Builder(this,CHANNEL)
            .setSmallIcon(R.drawable.ic_sync)
            .setContentTitle(packs.label(active.compact)).setContentText(packs.label(active.detail)).setContentIntent(content)
            .setProgress(active.max,active.value,active.indeterminate)
            .setCategory(Notification.CATEGORY_PROGRESS).setVisibility(Notification.VISIBILITY_SECRET)
            .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false);
        if (run.all) b.setSubText(run.done + "/" + run.total + " 鏈");
        if (progress.rows.size() > 1) {
            RemoteViews list = new RemoteViews(getPackageName(),R.layout.sync_progress);
            list.removeAllViews(R.id.chains);
            // Android places the active progress bar below the decorated list.
            list.setTextViewText(R.id.active_chain,packs.label(active.title));
            for (SyncProgress.Row row : progress.rows) {
                RemoteViews line = new RemoteViews(getPackageName(),R.layout.sync_chain);
                line.setTextViewText(R.id.chain_name,row.name);
                line.setTextViewText(R.id.chain_status,packs.label(row.label));
                line.setProgressBar(R.id.chain_bar,row.max,row.value,row.indeterminate);
                line.setContentDescription(R.id.chain_bar,packs.label(row.title + " · " + row.detail));
                list.addView(R.id.chains,line);
            }
            b.setStyle(new Notification.DecoratedCustomViewStyle()).setCustomBigContentView(list);
        } else {
            b.setStyle(new Notification.BigTextStyle().setBigContentTitle(packs.label(active.title)).bigText(packs.label(active.detail)));
        }
        if (Build.VERSION.SDK_INT >= 31 && !run.monitor)
            b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        if (run.resumeAt>0) {
            long seconds=(Math.max(0,run.resumeAt-System.currentTimeMillis())+999)/1000;
            b.setStyle(null).setCustomBigContentView(null).setContentTitle(packs.label("背景同步正在恢復"))
                .setContentText(packs.label(("renderer".equals(run.recovery)?"執行元件已關閉":"執行元件逾時")+" · "+seconds+" 秒後接續"));
        }
        if (!run.paused) {
            Intent pause = new Intent(this,SyncService.class).setAction(PAUSE)
                .putExtra("id",run.id);
            PendingIntent button = PendingIntent.getService(this,run.id.hashCode(),pause,PendingIntent.FLAG_IMMUTABLE);
            b.addAction(new Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(
                this,android.R.drawable.ic_media_pause),packs.label("暫停同步"),button).build());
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
            catch (RuntimeException revoked) { run.visible = false; }
            // No new worker events arrive during a long Retry-After.
            if (run.visible && run.waiting && !run.paused) handler.postAtTime(update,nextNotice);
        }
    }

    void progress(String plan, int done, boolean waiting, boolean finished) {
        run.plan = plan;
        run.done = done;
        run.waiting = waiting;
        if (finished) { finishRun(""); return; }
        run.publish();
        if (SystemClock.uptimeMillis()>=nextSave) {
            nextSave=SystemClock.uptimeMillis()+5000;
            save(this,run);
        }
        handler.removeCallbacks(update);
        handler.postAtTime(update,nextNotice);
    }
    void finishRun(String reason) {
        if (run == null) return;
        handler.removeCallbacks(update);
        handler.removeCallbacks(recover);
        if (worker != null) worker.close();
        worker = null;
        run.owner = null;
        run.reason = reason;
        run.failed = !reason.isEmpty();
        run.finished = true;
        run.resumeAt=0;
        run.publish();
        save(this,run);
        boolean alert=!run.monitor&&!run.paused&&(run.failed||SyncRecord.incomplete(run.plan));
        String alertText=alert?SyncProgress.failure(reason,run.plan):"";
        run = null;
        stopForeground(STOP_FOREGROUND_REMOVE);
        if (alert && manager!=null) {
            try {
                if (notificationsEnabled()) manager.notify(ERROR_NOTICE,new Notification.Builder(this,CHANNEL)
                    .setSmallIcon(R.drawable.ic_sync).setContentTitle(packs.label("同步未完成"))
                    .setContentText(packs.label(alertText))
                    .setVisibility(Notification.VISIBILITY_SECRET).setAutoCancel(true)
                    .setContentIntent(openSync()).build());
            } catch (RuntimeException ignored) { /* also retained in the wallet */ }
        }
        stopSelf();
    }
    @Override public void onTimeout(int startId, int type) { finishRun("timeout"); }
    @Override public void onDestroy() {
        if (restoring) { cancelledRestore=true; restored(); }
        finishRun("service");
        super.onDestroy();
    }
}
