package app.luma.wallet;

import java.io.*;
import java.net.URI;
import java.util.*;
import okhttp3.WebSocket;
import org.json.JSONObject;

/** Scoped to one sync worker. All reads on its IO thread, cancellation from
 * the main thread. null authorizes HTTPS only on the same approved URL. */
final class EvmSockets implements NodeReader.EvmTransport,AutoCloseable {
    static final class Changed extends IOException {}
    private final WebSocket.Factory factory;
    private final Map<URI,RpcSocket> connections=new HashMap<>();
    // Remember the reason until the first actual HTTPS read, which may be
    // a separate chain-ID probe scheduled after a failed WebSocket call.
    private final Map<URI,String> httpsOnly=new HashMap<>();
    private volatile boolean closed;

    EvmSockets() { this(RpcSocket.CLIENT); }
    EvmSockets(WebSocket.Factory factory) { this.factory=factory; }

    @Override public String read(URI node,JSONObject request,RpcTrace trace) throws Exception {
        boolean strict="wss".equalsIgnoreCase(node.getScheme());
        boolean probe="eth_chainId".equals(request.getString("method"));
        RpcSocket socket;
        boolean fresh;
        synchronized (this) {
            if (closed) throw new InterruptedIOException();
            if (httpsOnly.containsKey(node)) {
                trace.issue=httpsOnly.get(node);
                return null;
            }
            socket=connections.get(node);
            fresh=socket==null;
            if (fresh) {
                // No account information is sent until this connection has
                // returned a chain ID and the caller has validated it.
                if (!probe) throw new Changed();
                try { socket=new RpcSocket(factory,node); }
                catch (IOException | IllegalArgumentException e) {
                    trace.issue="ENDPOINT";
                    if (strict) throw new IOException();
                    httpsOnly.put(node,trace.issue);
                    return null;
                }
                connections.put(node,socket);
            }
        }
        boolean sent=false;
        try {
            if (fresh) socket.awaitOpen(4000);
            if (closed) throw new InterruptedIOException();
            sent=true;
            JSONObject reply=socket.call(request,15000,trace);
            if (closed) throw new InterruptedIOException();
            JSONObject error=reply.optJSONObject("error");
            if (!strict && error!=null && error.optInt("code")==-32601) {
                trace.issue="METHOD";
                throw new IOException();
            }
            return reply.toString();
        } catch (Exception failure) {
            synchronized (this) { connections.remove(node); }
            if (trace.issue.isEmpty()) trace.issue=socket.issue(failure);
            socket.close();
            if (closed || failure instanceof InterruptedException) throw new InterruptedIOException();
            if (failure instanceof Markets.HttpError) {
                Markets.HttpError http=(Markets.HttpError)failure;
                if (strict && http.status<400 && http.retryAfterMs==0) throw new IOException();
                if (strict || http.status==429 || http.retryAfterMs>0) throw http;
            }
            if (!strict) {
                synchronized (this) { httpsOnly.put(node,trace.issue); }
                if (!sent) return null;
            }
            if (strict && probe) {
                if (failure instanceof EOFException || failure instanceof java.net.SocketTimeoutException)
                    throw new java.net.SocketException();
                throw new IOException();
            }
            // Never silently replay a dispatched RPC. Let the existing
            // scheduler meter the retry and verify the new transport first.
            throw new Changed();
        }
    }

    @Override public synchronized void close() {
        closed=true;
        for (RpcSocket socket:connections.values()) socket.close();
        connections.clear();
        httpsOnly.clear();
    }
}
