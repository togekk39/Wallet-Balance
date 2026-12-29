package app.luma.wallet;

import java.io.*;
import java.net.URI;
import java.util.*;
import java.util.concurrent.TimeUnit;
import okhttp3.WebSocket;
import org.json.*;

/** A bounded subscription on the trading node or the approved sync node.
 * Never treat receipt, subscription acknowledgement or timeout as finality. */
final class SolanaConfirmations implements Trading.SignatureReader {
    private static final class SubscriptionLimit extends Exception {}
    private static final URI ENDPOINT=URI.create("wss://api.mainnet-beta.solana.com/");
    private final Set<RpcSocket> active=new HashSet<>();
    private final WebSocket.Factory factory;
    private final long waitMillis;
    private boolean closed;

    SolanaConfirmations() { this(RpcSocket.CLIENT,2500); }
    SolanaConfirmations(WebSocket.Factory factory,long waitMillis) {
        this.factory=factory;
        this.waitMillis=waitMillis;
    }
    private static long number(Object n) {
        if (!(n instanceof Integer || n instanceof Long)) return -1;
        long value=((Number)n).longValue();
        return value>9007199254740991L?-1:value;
    }
    @Override public long finalized(String signature) throws Exception {
        try { return subscribe(ENDPOINT,signature,waitMillis); }
        catch (SubscriptionLimit e) { throw new Trading.Failure(429,null); }
        catch (Markets.HttpError e) {
            throw new Trading.Failure(e.status,Long.toString((e.retryAfterMs+999)/1000));
        }
    }
    String beforeSync(SyncRecord.Receipt receipt) throws Exception {
        if (receipt==null) return "";
        long remaining=receipt.until-System.currentTimeMillis();
        if (remaining<100 || remaining>15000) return "";
        try {
            // A notification describes the bank that observed finality. It
            // can be newer than the block that actually included the trade.
            long contextSlot=subscribe(NodeReader.signatureNode(receipt.endpoint),receipt.signature,remaining);
            return contextSlot>=receipt.slot && receipt.slot>0?"finalized":contextSlot<0?"":"pending";
        } catch (SubscriptionLimit limit) {
            return "limited";
        }
    }
    private static long remaining(long deadline) throws java.net.SocketTimeoutException {
        long left=TimeUnit.NANOSECONDS.toMillis(deadline-System.nanoTime());
        if (left<=0) throw new java.net.SocketTimeoutException();
        return left;
    }
    private long subscribe(URI endpoint,String signature,long duration) throws Exception {
        long deadline=System.nanoTime()+TimeUnit.MILLISECONDS.toNanos(duration);
        JSONObject request=new JSONObject().put("jsonrpc","2.0").put("id",1).put("method","signatureSubscribe")
            .put("params",new JSONArray().put(signature).put(new JSONObject()
                .put("commitment","finalized").put("enableReceivedNotification",false)));
        RpcSocket socket;
        synchronized (this) {
            if (closed) throw new InterruptedIOException();
            socket=new RpcSocket(factory,endpoint);
            active.add(socket);
        }
        boolean sent=false,cancelled;
        long result;
        try {
            socket.awaitOpen(Math.min(2500,remaining(deadline)));
            sent=true;
            JSONObject ack=socket.call(request,Math.min(2500,remaining(deadline)));
            long id=number(ack.opt("result"));
            if (id<0 && ack.optJSONObject("error")!=null) {
                int code=ack.getJSONObject("error").optInt("code");
                if (code==429 || code==-32429) throw new SubscriptionLimit();
            }
            result=id<0?0:contextSlot(socket.receive(remaining(deadline)),id);
        } catch (Markets.HttpError e) {
            if (e.status==429 || e.retryAfterMs>0) throw e;
            result=sent?0:-1;
        } catch (IOException | JSONException unavailable) {
            result=sent?0:-1;
        } finally {
            socket.close();
            synchronized (this) { cancelled=!active.remove(socket); }
        }
        if (cancelled) throw new InterruptedIOException();
        return result;
    }
    private static long contextSlot(JSONObject event,long id) throws JSONException {
        if (!"signatureNotification".equals(event.opt("method")) || event.has("id") || event.has("error")) return 0;
        JSONObject params=event.getJSONObject("params");
        if (number(params.opt("subscription"))!=id) return 0;
        JSONObject result=params.getJSONObject("result");
        if (!JSONObject.NULL.equals(result.getJSONObject("value").get("err"))) return 0;
        return Math.max(0,number(result.getJSONObject("context").opt("slot")));
    }
    synchronized void cancel() {
        for (RpcSocket socket:active) socket.close();
        active.clear();
    }
    synchronized void close() {
        closed=true;
        cancel();
    }
}
