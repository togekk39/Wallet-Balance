package app.luma.wallet;

import java.io.IOException;
import java.util.*;
import okhttp3.*;
import okio.ByteString;
import org.json.*;

/** One foreground connection to the remembered primary node. Notifications
 * only invalidate a balance snapshot. No provider data or address reaches JS. */
final class SolanaBalanceSocket extends WebSocketListener implements AutoCloseable {
    private static final String TOKEN="TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
    private static final String TOKEN_2022="TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
    interface Events {
        void emit(String kind,long slot,int sent,String issue,long retryAfter);
    }

    private final Events events;
    private final Request request;
    private final List<String> frames=new ArrayList<>();
    private final Map<Long,String> pending=new HashMap<>(), active=new HashMap<>();
    private WebSocket socket;
    private boolean opened,ended;
    private int sent;
    private long solSlot,tokenSlot;

    SolanaBalanceSocket(JSONObject profile,String scope,Events events) throws Exception {
        JSONObject grant=profile.getJSONObject("approvals").getJSONObject("solana");
        if (!Boolean.TRUE.equals(profile.opt("solanaWatch")) || !scope.equals(grant.opt("scope")))
            throw new IOException();
        JSONArray tuple=new JSONArray(scope);
        if (!"solana".equals(tuple.opt(0)) || !(tuple.opt(4) instanceof Boolean)) throw new IOException();
        request=RpcSocket.request(NodeReader.signatureNode(tuple.getString(1)));
        this.events=events;
        JSONArray owners=tuple.getJSONArray(2);
        if (owners.length()==0) throw new IOException();
        for (int i=0;i<owners.length();i++) {
            String owner=owners.getString(i);
            if (!owner.matches("[1-9A-HJ-NP-Za-km-z]{32,44}")) throw new IOException();
            subscribe(owner,"");
            if (tuple.getBoolean(4)) {
                subscribe(owner,TOKEN);
                subscribe(owner,TOKEN_2022);
            }
        }
    }

    private void subscribe(String owner,String program) throws JSONException {
        JSONObject options=new JSONObject().put("encoding","base64").put("commitment","finalized");
        boolean sol=program.isEmpty();
        if (!sol) {
            JSONArray filters=new JSONArray();
            // Extensions make Token-2022 accounts variable length. Both
            // programs store the token authority after the 32-byte mint.
            if (TOKEN.equals(program)) filters.put(new JSONObject().put("dataSize",165));
            filters.put(new JSONObject().put("memcmp",new JSONObject().put("offset",32).put("bytes",owner)));
            options.put("filters",filters);
        }
        long id=frames.size()+1L;
        pending.put(id,program);
        frames.add(new JSONObject().put("jsonrpc","2.0").put("id",id)
            .put("method",sol?"accountSubscribe":"programSubscribe")
            .put("params",new JSONArray().put(sol?owner:program).put(options)).toString());
    }

    synchronized void connect(WebSocket.Factory factory) {
        if (ended || socket!=null) return;
        socket=factory.newWebSocket(request,this);
        if (ended) socket.cancel();
    }

    @Override public synchronized void onOpen(WebSocket ws,Response response) {
        if (ended) return;
        opened=true;
        for (String frame:frames) {
            if (!ws.send(frame)) { fail("CLOSED",0); return; }
            sent++;
        }
        frames.clear();
        events.emit("sent",0,sent,"",0);
    }

    private static long number(Object value) throws IOException {
        if (!(value instanceof Integer || value instanceof Long)) throw new IOException();
        long n=((Number)value).longValue();
        if (n<0 || n>9007199254740991L) throw new IOException();
        return n;
    }

    @Override public synchronized void onMessage(WebSocket ws,String text) {
        if (ended) return;
        try {
            if (text.isEmpty() || text.length()>262144) throw new IOException();
            JSONTokener tokens=new JSONTokener(text);
            JSONObject frame=new JSONObject(tokens);
            if (tokens.nextClean()!=0 || !"2.0".equals(frame.opt("jsonrpc"))) throw new IOException();
            if (frame.has("id")) {
                String program=pending.remove(number(frame.opt("id")));
                if (program==null || frame.has("method") || frame.has("result")==frame.has("error")) throw new IOException();
                if (frame.has("error")) {
                    int code=frame.getJSONObject("error").optInt("code");
                    fail(code==429||code==-32429?"LIMITED":code==-32601?"METHOD":"REJECTED",0);
                    return;
                }
                if (active.put(number(frame.opt("result")),program)!=null) throw new IOException();
                if (pending.isEmpty()) events.emit("ready",0,sent,"",0);
                return;
            }
            if (frame.has("error") || frame.has("result")) throw new IOException();
            JSONObject params=frame.getJSONObject("params");
            String program=active.get(number(params.opt("subscription")));
            if (program==null) throw new IOException();
            boolean sol=program.isEmpty();
            if (!(sol?"accountNotification":"programNotification").equals(frame.opt("method"))) throw new IOException();
            JSONObject result=params.getJSONObject("result");
            long slot=number(result.getJSONObject("context").opt("slot"));
            if (slot==0 || !result.has("value")) throw new IOException();
            if (!sol) {
                JSONObject value=result.getJSONObject("value");
                if (!program.equals(value.getJSONObject("account").opt("owner")) ||
                    !value.getString("pubkey").matches("[1-9A-HJ-NP-Za-km-z]{32,44}")) throw new IOException();
            } else if (!result.isNull("value") && !result.getJSONObject("value").has("lamports")) {
                throw new IOException();
            }
            // Each read covers every approved owner for the affected kind.
            if (slot<=(sol?solSlot:tokenSlot)) return;
            if (sol) solSlot=slot; else tokenSlot=slot;
            events.emit(sol?"sol":"spl",slot,sent,"",0);
        } catch (JSONException | IOException | RuntimeException invalid) { fail("INVALID",0); }
    }

    @Override public synchronized void onMessage(WebSocket ws,ByteString bytes) { fail("INVALID",0); }
    @Override public synchronized void onClosing(WebSocket ws,int code,String reason) { fail("CLOSED",0); }
    @Override public synchronized void onClosed(WebSocket ws,int code,String reason) { fail("CLOSED",0); }
    @Override public synchronized void onFailure(WebSocket ws,Throwable error,Response response) {
        if (response!=null && response.code()!=101) {
            fail("HTTP_"+response.code(),NodeReader.retryAfterMs(response.header("Retry-After"),System.currentTimeMillis()));
        } else fail(RpcTrace.failure(error,opened),0);
    }
    private void fail(String issue,long retryAfter) {
        if (ended) return;
        close();
        events.emit("error",0,sent,issue,retryAfter);
    }
    @Override public synchronized void close() {
        if (ended) return;
        ended=true;
        if (socket!=null) socket.cancel(); // Dropping this connection releases all subscriptions.
    }
}
