package app.luma.wallet;

import java.io.*;
import java.net.*;
import java.util.Objects;
import java.util.concurrent.*;
import okhttp3.*;
import okio.ByteString;
import org.json.*;

/** One reader and one outstanding call per socket. Never log URLs, frames or
 * provider errors. The callers construct all messages after validating scope. */
final class RpcSocket extends WebSocketListener implements AutoCloseable {
    static final WebSocket.Factory CLIENT=new OkHttpClient.Builder()
        .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
        .connectTimeout(4,TimeUnit.SECONDS).pingInterval(20,TimeUnit.SECONDS).build();
    private final CountDownLatch ready=new CountDownLatch(1);
    private final BlockingQueue<String> replies=new ArrayBlockingQueue<>(3);
    private final WebSocket socket;
    private volatile boolean ended;
    private volatile Markets.HttpError rejection;
    private volatile boolean opened;
    private volatile String problem;
    private int serial;

    RpcSocket(WebSocket.Factory factory, URI endpoint) throws IOException {
        socket=factory.newWebSocket(request(endpoint),this);
    }

    static Request request(URI endpoint) throws IOException {
        String scheme=endpoint.getScheme();
        if (!("https".equalsIgnoreCase(scheme)||"wss".equalsIgnoreCase(scheme)) ||
            endpoint.getHost()==null || endpoint.getRawUserInfo()!=null || endpoint.getRawFragment()!=null)
            throw new IOException();
        // OkHttp upgrades TLS requests to WSS. Reject a change of path or
        // query during URL parsing, especially when they contain API keys.
        Request request=new Request.Builder().url(endpoint.toString()).build();
        HttpUrl url=request.url();
        String path=endpoint.getRawPath().isEmpty()?"/":endpoint.getRawPath();
        if (!url.isHttps() || !url.encodedPath().equals(path) ||
            !Objects.equals(url.encodedQuery(),endpoint.getRawQuery()) ||
            !url.host().equalsIgnoreCase(endpoint.getHost().replace("[","").replace("]","")) ||
            url.port()!=(endpoint.getPort()<0?443:endpoint.getPort())) throw new IOException();
        return request;
    }

    void awaitOpen(long millis) throws Exception {
        if (!ready.await(millis,TimeUnit.MILLISECONDS)) throw new SocketTimeoutException();
        if (rejection!=null) throw rejection;
        if (ended) throw new EOFException();
    }
    JSONObject call(JSONObject message,long timeout,RpcTrace trace) throws Exception {
        int id=++serial;
        Object original=message.get("id");
        String frame=new JSONObject(message.toString()).put("id",id).toString();
        if (ended || !socket.send(frame)) throw new EOFException();
        trace.via="WSS";
        JSONObject reply=receive(timeout);
        Object returned=reply.opt("id");
        if (!(returned instanceof Integer || returned instanceof Long) || reply.getLong("id")!=id ||
            reply.has("result")==reply.has("error") || reply.has("method")) throw new ProtocolException();
        return reply.put("id",original);
    }
    JSONObject receive(long timeout) throws Exception {
        String text=replies.poll(timeout,TimeUnit.MILLISECONDS);
        if (text==null) throw new SocketTimeoutException();
        if (text.isEmpty()) throw new EOFException();
        JSONTokener tokens=new JSONTokener(text);
        JSONObject reply=new JSONObject(tokens);
        if (tokens.nextClean()!=0 || !"2.0".equals(reply.opt("jsonrpc"))) throw new ProtocolException();
        return reply;
    }
    String issue(Exception failure) {
        if (failure instanceof JSONException || failure instanceof ProtocolException) return "INVALID";
        if (failure instanceof EOFException && problem!=null) return problem;
        return RpcTrace.failure(failure,opened);
    }
    @Override public void onOpen(WebSocket ws,Response response) { opened=true; ready.countDown(); }
    @Override public void onMessage(WebSocket ws,String text) {
        // Even a full 128-token Multicall response is below 64 KiB.
        if (!ended && (text.isEmpty() || text.length()>262144 || !replies.offer(text))) {
            problem="INVALID";
            end();
        }
    }
    @Override public void onMessage(WebSocket ws,ByteString bytes) { problem="INVALID"; end(); }
    @Override public void onClosing(WebSocket ws,int code,String reason) { end(); }
    @Override public void onClosed(WebSocket ws,int code,String reason) { end(); }
    @Override public void onFailure(WebSocket ws,Throwable error,Response response) {
        if (response!=null && response.code()!=101)
            rejection=new Markets.HttpError(response.code(),
                NodeReader.retryAfterMs(response.header("Retry-After"),System.currentTimeMillis()));
        else problem=RpcTrace.failure(error,opened);
        end();
    }
    private void end() {
        ended=true;
        ready.countDown();
        replies.offer("");
    }
    @Override public void close() {
        end();
        socket.cancel();
    }
}
