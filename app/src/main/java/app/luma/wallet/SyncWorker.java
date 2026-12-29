package app.luma.wallet;

import android.os.*;
import android.webkit.*;
import java.io.IOException;
import java.util.Set;
import java.util.concurrent.*;
import org.json.JSONObject;

/** Headless, local-only runtime for the same RPC, retry and checkpoint modules.
 * No reference to the activity, no Chromium timers and no file picker or market bridge. */
final class SyncWorker {
    private final SyncService service;
    private final String plan;
    private final Set<String> approved;
    private final Vault vault;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable timeout = () -> restart("stalled");
    private WebView runtime;
    private volatile boolean closed, paused;
    private final EvmSockets sockets=new EvmSockets();
    private final SolanaConfirmations confirmations=new SolanaConfirmations();
    private final ExecutorService finalityIo=Executors.newSingleThreadExecutor();
    private boolean finalityStarted;
    private String node = "";
    private Set<String> orderOwners;
    private Set<String> evmOwners;

    SyncWorker(SyncService service, String plan, Set<String> approved) {
        this.service = service;
        this.plan = plan;
        this.approved = approved;
        vault = Vault.shared(service);
    }

    void start(boolean paused) {
        this.paused = paused;
        watchdog();
        runtime = LocalWeb.create(service.getApplicationContext(),new Bridge(),() -> restart("renderer"));
        runtime.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT,false);
        runtime.loadUrl(LocalWeb.ORIGIN + "sync-worker.html");
    }
    void pause() {
        paused = true;
        sockets.close();
        confirmations.close();
        runtime.evaluateJavascript("window.pauseSync && window.pauseSync()",null);
    }
    void close() {
        closed = true;
        sockets.close();
        confirmations.close();
        finalityIo.shutdownNow();
        main.removeCallbacksAndMessages(null);
        io.shutdownNow();
        if (runtime != null) {
            runtime.removeJavascriptInterface("Luma");
            runtime.destroy();
            runtime = null;
        }
    }
    private void restart(String cause) {
        if (!closed) service.restartWorker(cause);
    }
    private void watchdog() {
        // Covers a failed module load, stalled renderer or hung transport.
        // Normal gaps (including Retry-After) never exceed 60 seconds.
        main.removeCallbacks(timeout);
        main.postDelayed(timeout,120_000);
    }
    private void reply(int id, boolean ok, String value, int status, long delay) {
        reply(id,ok,value,status,delay,null);
    }
    private void reply(int id,boolean ok,String value,int status,long delay,RpcTrace trace) {
        String script = LocalWeb.response(id,ok,value,status,delay,trace);
        main.post(() -> {
            if (!closed) runtime.evaluateJavascript(script,null);
        });
    }

    private final class Bridge implements LocalWeb.Bridge {
        @JavascriptInterface public String cosmosEndpoint(String chain) { return CosmosBalanceSocket.defaultEndpoint(chain); }
        @JavascriptInterface public boolean paused() { return paused; }
        @JavascriptInterface public void failed(String stage) {
            main.post(() -> {
                if (closed) return;
                switch (stage) {
                    case "read": case "scope": case "config": case "plan":
                        service.finishRun(stage);
                        break;
                    default: service.finishRun("worker");
                }
            });
        }
        @JavascriptInterface public void progress(String snapshot, int done, boolean waiting, boolean finished) {
            main.post(() -> {
                if (!closed) {
                    watchdog();
                    service.progress(snapshot,done,waiting,finished);
                }
            });
        }
        @JavascriptInterface public void post(int id, String op, String value) {
            main.post(() -> {
                if (closed) return;
                watchdog();
                if ("delay".equals(op)) {
                    long ms = Math.min(60000,Math.max(0,Long.parseLong(value)));
                    main.postDelayed(() -> reply(id,true,"",0,0),ms);
                } else if ("solanaFinality".equals(op)) {
                    if (paused || finalityStarted) { reply(id,true,"",0,0); return; }
                    finalityStarted=true;
                    // A slow subscription must not delay another chain's RPC.
                    finalityIo.execute(() -> dispatch(id,op,value));
                } else io.execute(() -> dispatch(id,op,value));
            });
        }
    }

    private void dispatch(int id, String op, String value) {
        if (closed) return;
        RpcTrace trace=new RpcTrace();
        try {
            String result = "";
            switch (op) {
                case "solanaFinality":
                    if (paused || !value.isEmpty()) throw new IOException();
                    SyncRecord.Receipt receipt=SyncRecord.recentReceipt(plan,vault.read("profile"),System.currentTimeMillis());
                    if (receipt!=null && approved.contains(receipt.endpoint)) result=confirmations.beforeSync(receipt,trace);
                    break;
                case "plan": result = plan; break;
                case "read": result = vault.read("profile"); break;
                case "profile":
                    synchronized (vault) {
                        if (closed) return;
                        result = vault.writeCheckpoint(value);
                    }
                    break;
                case "solanaDirectory":
                    if (paused) throw new IOException();
                    result=NodeReader.solanaDirectory();
                    break;
                case "node":
                    if (!value.isEmpty() && !approved.contains(value)) throw new IOException();
                    node = value;
                    break;
                case "evmTokens":
                    if (paused || !node.isEmpty()) throw new IOException();
                    if (evmOwners==null) evmOwners=SyncRecord.evmOwners(plan);
                    result=NodeReader.evmTokens(value,evmOwners);
                    break;
                case "evmTransfers":
                    if (paused || node.isEmpty()) throw new IOException();
                    result=NodeReader.evmTransfers(node,value,SyncRecord.evmOwners(plan,node,true),sockets,trace);
                    break;
                case "evmBalances":
                    if (paused || node.isEmpty()) throw new IOException();
                    result=NodeReader.evmBalances(node,value,SyncRecord.evmOwners(plan,node),sockets,trace);
                    break;
                case "orders":
                    if (paused || !node.isEmpty()) throw new IOException();
                    if (orderOwners==null) orderOwners=SyncRecord.orderOwners(plan);
                    result=NodeReader.orders(value,orderOwners,trace);
                    break;
                case "query":
                    if (paused || node.isEmpty()) throw new IOException();
                    JSONObject request = new JSONObject(value);
                    result = NodeReader.request(node, request.getString("url"), request.optString("body",""),sockets,trace);
                    break;
                default: throw new IOException();
            }
            reply(id,true,result,0,0,trace);
        } catch (EvmSockets.Changed e) {
            reply(id,false,"節點連線已變更，正在重新核對網路",-2,0,trace);
        } catch (Markets.HttpError e) {
            reply(id,false,"節點回應 " + e.getMessage(),e.status,e.retryAfterMs,trace);
        } catch (java.io.InterruptedIOException | java.io.EOFException | java.net.ProtocolException |
                 java.net.SocketException | java.net.UnknownHostException e) {
            reply(id,false,"節點連線中斷或逾時",-1,0,trace);
        } catch (Exception e) {
            reply(id,false,"evmTransfers".equals(op) ? "節點轉帳補查未完成" :
                "evmBalances".equals(op) ? "節點批次餘額查詢未完成" :
                "evmTokens".equals(op) ? "Blockscout 代幣查詢未完成，請稍後重試" :
                "orders".equals(op) ? "Osmosis 掛單查詢未完成，請稍後重試" :
                "query".equals(op) ? "節點無法連線或拒絕此查詢，請檢查節點網址與權限" :
                "無法存取加密資料，請檢查裝置金鑰或可用空間",0,0,trace);
        }
    }
}
