package app.luma.wallet;

import java.io.IOException;
import okhttp3.*;
import okio.ByteString;
import org.json.*;

/** Activity-owned subscription. The only payloads delivered to the screen
 * are invalidation hints, dispatch counts and fixed diagnostic codes. */
abstract class BalanceSocket extends WebSocketListener implements AutoCloseable {
    interface Events {
        void emit(String kind,long height,int sent,String issue,long retryAfter,String contract);
    }
    final JSONArray scope;
    final Events events;
    private final Request request;
    private WebSocket socket;
    private boolean opened,ended;
    int sent;

    BalanceSocket(JSONObject profile,String chain,String expected,Events events) throws Exception {
        this(profile,chain,expected,null,events);
    }

    BalanceSocket(JSONObject profile,String chain,String expected,String endpoint,Events events) throws Exception {
        JSONObject grant=profile.getJSONObject("approvals").getJSONObject(chain);
        if (!Boolean.TRUE.equals(profile.opt(chain+"Watch")) || !expected.equals(grant.opt("scope")))
            throw new IOException();
        scope=new JSONArray(expected);
        if (!chain.equals(scope.opt(0)) || scope.getJSONArray(2).length()==0) throw new IOException();
        if (endpoint!=null && (!endpoint.startsWith("wss://") || !endpoint.equals(grant.opt("watchEndpoint"))))
            throw new IOException();
        request=RpcSocket.request(NodeReader.subscriptionNode(endpoint==null?scope.getString(1):endpoint,!"solana".equals(chain)));
        this.events=events;
    }

    abstract void start(WebSocket ws) throws JSONException,IOException;
    abstract void result(WebSocket ws,long id,Object value) throws JSONException,IOException;
    abstract void notification(String method,JSONObject params) throws JSONException,IOException;

    final synchronized void connect(WebSocket.Factory factory) {
        if (ended || socket!=null) return;
        socket=factory.newWebSocket(request,this);
        if (ended) socket.cancel();
    }

    final void send(WebSocket ws,String frame) throws IOException {
        if (ended || !ws.send(frame)) throw new IOException();
        sent++;
    }
    final void emit(String kind) { events.emit(kind,0,sent,"",0,""); }
    @Override public final synchronized void onOpen(WebSocket ws,Response response) {
        if (ended) return;
        opened=true;
        try { start(ws); emit("sent"); }
        catch (JSONException | IOException | RuntimeException failure) { fail("CLOSED",0); }
    }

    static long number(Object value) throws IOException {
        if (!(value instanceof Integer || value instanceof Long)) throw new IOException();
        long n=((Number)value).longValue();
        if (n<0 || n>9007199254740991L) throw new IOException();
        return n;
    }

    @Override public final synchronized void onMessage(WebSocket ws,String text) {
        if (ended) return;
        try {
            if (text.isEmpty() || text.length()>262144) throw new IOException();
            JSONTokener tokens=new JSONTokener(text);
            JSONObject frame=new JSONObject(tokens);
            if (tokens.nextClean()!=0 || !"2.0".equals(frame.opt("jsonrpc"))) throw new IOException();
            if (frame.has("id")) {
                long id=number(frame.opt("id"));
                if (id<1 || id>sent || frame.has("method") || frame.has("result")==frame.has("error"))
                    throw new IOException();
                if (frame.has("error")) {
                    int code=frame.getJSONObject("error").optInt("code");
                    fail(code==429||code==-32429?"LIMITED":code==-32601?"METHOD":"REJECTED",0);
                } else result(ws,id,frame.get("result"));
                return;
            }
            if (frame.has("error") || frame.has("result")) throw new IOException();
            notification(frame.getString("method"),frame.getJSONObject("params"));
        } catch (JSONException | IOException | RuntimeException invalid) { fail("INVALID",0); }
    }
    @Override public final synchronized void onMessage(WebSocket ws,ByteString bytes) { fail("INVALID",0); }
    @Override public final synchronized void onClosing(WebSocket ws,int code,String reason) { fail("CLOSED",0); }
    @Override public final synchronized void onClosed(WebSocket ws,int code,String reason) { fail("CLOSED",0); }
    @Override public final synchronized void onFailure(WebSocket ws,Throwable error,Response response) {
        if (response!=null && response.code()!=101) {
            fail("HTTP_"+response.code(),NodeReader.retryAfterMs(response.header("Retry-After"),System.currentTimeMillis()));
        } else fail(RpcTrace.failure(error,opened),0);
    }
    final void fail(String issue,long retryAfter) {
        if (ended) return;
        close();
        events.emit("error",0,sent,issue,retryAfter,"");
    }
    @Override public final synchronized void close() {
        if (ended) return;
        ended=true;
        if (socket!=null) socket.cancel(); // Releases all subscriptions on this connection.
    }
}
