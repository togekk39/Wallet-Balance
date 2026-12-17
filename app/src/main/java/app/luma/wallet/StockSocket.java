package app.luma.wallet;

import java.io.IOException;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Consumer;
import java.util.function.BooleanSupplier;
import okhttp3.*;
import org.json.*;

/** One fixed-origin connection shared by the visible wallet and a finite
 * quote job. All state transitions, including cancellation, hold this lock. */
final class StockSocket extends WebSocketListener {
    private static final Request REQUEST=new Request.Builder()
        .url("wss://streamer.finance.yahoo.com/?version=2")
        .header("User-Agent","Luma/1.7.9 (Android; public quotes)").build();
    static final StockSocket INSTANCE=new StockSocket(new OkHttpClient.Builder()
        .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
        .pingInterval(20,TimeUnit.SECONDS).build());
    private final WebSocket.Factory factory;
    private final ScheduledExecutorService clock=Executors.newSingleThreadScheduledExecutor(r->{
        Thread thread=new Thread(r,"stock-connection");
        thread.setDaemon(true);
        return thread;
    });
    private final Set<Channel> channels=new HashSet<>();
    private final Set<String> sent=new HashSet<>();
    private WebSocket socket;
    private ScheduledFuture<?> heartbeat,retry;
    private boolean connected;
    private int failures;

    StockSocket(WebSocket.Factory factory) { this.factory=factory; }

    final class Channel {
        private final boolean indices;
        private final Consumer<String> deliver;
        private final Map<String,JSONObject> batch=new HashMap<>();
        private Set<String> symbols=Collections.emptySet();
        private ScheduledFuture<?> timer;
        private int token;
        Channel(boolean indices,Consumer<String> deliver) { this.indices=indices; this.deliver=deliver; }
        boolean subscribe(int id,String request,BooleanSupplier allowed) {
            synchronized (StockSocket.this) {
                if ("".equals(request)) { close(); return true; }
                if (!allowed.getAsBoolean() || request==null) { close(); return false; }
                try { symbols=YahooTick.symbols(request,indices); }
                catch (JSONException e) { close(); return false; }
                token=id;
                batch.clear();
                channels.add(this);
                reconcile();
                if (connected) emit("open",0);
                return true;
            }
        }
        // Only emit locally generated numeric data and validated public symbols.
        private void emit(String status,int code) {
            String event=indices?"window.onIndexEvent":"window.onStockEvent";
            deliver.accept(event+"&&"+event+"("+token+",'"+status+"',"+
                code+","+new JSONArray(batch.values())+")");
            batch.clear();
        }
        private void accept(YahooTick tick,long now) throws JSONException {
            JSONObject next=tick.quote(symbols,now);
            if (next==null) return;
            String id=next.getString("code");
            JSONObject prior=batch.get(id);
            if (prior==null || next.getLong("time")>=prior.getLong("time")) batch.put(id,next);
            if (timer==null) timer=clock.schedule(()->{
                synchronized (StockSocket.this) {
                    timer=null;
                    if (!batch.isEmpty()) emit("ticks",0);
                }
            },240,TimeUnit.MILLISECONDS);
        }
        void close() {
            synchronized (StockSocket.this) {
                if (!channels.remove(this)) return;
                if (timer!=null) timer.cancel(false);
                timer=null;
                batch.clear();
                symbols=Collections.emptySet();
                emit("stopped",0);
                reconcile();
            }
        }
    }

    private void reconcile() {
        if (channels.isEmpty()) {
            if (retry!=null) retry.cancel(false);
            retry=null;
            failures=0;
            disconnect();
            return;
        }
        if (retry!=null) return;
        if (socket==null) socket=factory.newWebSocket(REQUEST,this);
        if (!connected) return;
        Set<String> all=new TreeSet<>();
        for (Channel channel:channels) all.addAll(channel.symbols);
        Set<String> removed=new HashSet<>(sent);
        removed.removeAll(all);
        if (!removed.isEmpty()) send("unsubscribe",removed);
        if (!all.equals(sent)) send("subscribe",all);
        sent.clear();
        sent.addAll(all);
    }
    private void send(String action,Set<String> list) {
        socket.send("{\""+action+"\":"+new JSONArray(list)+"}");
    }
    private void disconnect() {
        if (heartbeat!=null) heartbeat.cancel(false);
        heartbeat=null;
        sent.clear();
        connected=false;
        WebSocket old=socket;
        socket=null;
        if (old!=null) old.cancel();
    }
    @Override public synchronized void onOpen(WebSocket ws,Response response) {
        if (ws!=socket) {ws.cancel();return;}
        connected=true;
        reconcile();
        for (Channel c:channels) c.emit("open",0);
        heartbeat=clock.scheduleAtFixedRate(()->{
            synchronized (StockSocket.this) {
                if (socket==ws && connected) send("subscribe",sent);
            }
        },15,15,TimeUnit.SECONDS);
    }
    @Override public synchronized void onMessage(WebSocket ws,String message) {
        if (ws!=socket) return;
        try {
            YahooTick tick=YahooTick.decode(message);
            if (tick==null) return;
            long now=System.currentTimeMillis();
            for (Channel c:channels) c.accept(tick,now);
            failures=0;
        } catch (IOException | JSONException invalid) {
            for (Channel c:channels) c.emit("format",0);
        }
    }
    @Override public void onClosing(WebSocket ws,int code,String reason) {
        failed(ws,code,0);
    }
    @Override public void onFailure(WebSocket ws,Throwable error,Response response) {
        int status=response==null?0:response.code();
        long wait=response==null?0:NodeReader.retryAfterMs(response.header("Retry-After"),System.currentTimeMillis());
        failed(ws,status,wait);
    }
    private synchronized void failed(WebSocket ws,int code,long wait) {
        if (ws!=socket) return;
        disconnect();
        for (Channel c:channels) c.emit("retry",code);
        long minimum=code==401||code==403||code==429?60000:0;
        long delay=Math.max(Math.max(minimum,wait),Math.min(60000,2000L<<Math.min(5,failures++)));
        retry=clock.schedule(()->{
            synchronized (StockSocket.this) { retry=null;reconcile(); }
        },delay,TimeUnit.MILLISECONDS);
    }
}
