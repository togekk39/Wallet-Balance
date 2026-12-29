package app.luma.wallet;

import java.io.*;
import java.net.URI;
import java.util.*;
import java.util.concurrent.*;
import okhttp3.*;
import okio.ByteString;
import org.json.*;

public final class RpcSocketTest {
    static final String ADDRESS="0x"+"b".repeat(40), SIG="A".repeat(88);
    static final String BASE="https://node.test:8443/v2/key?token=only_here";
    static final String WSS=BASE.replace("https:","wss:");
    static final String CHAIN="{\"jsonrpc\":\"2.0\",\"id\":9,\"method\":\"eth_chainId\",\"params\":[]}";
    static final String BALANCE=CHAIN.replace("eth_chainId","eth_getBalance")
        .replace("[]","[\""+ADDRESS+"\",\"latest\"]");
    static final String STATUS=CHAIN.replace("eth_chainId","getSignatureStatuses")
        .replace(":9,",":1,").replace("[]","[[\""+SIG+"\"],{\"searchTransactionHistory\":true}]");
    interface Action { void run() throws Exception; }
    static void rejects(Class<? extends Exception> type,Action action) throws Exception {
        try { action.run(); throw new AssertionError("unexpected success"); }
        catch (Exception e) { if (!type.isInstance(e)) throw e; }
    }
    static class Factory implements WebSocket.Factory {
        String mode="ok";
        int opens,cancels;
        Request last;
        List<JSONObject> frames=new ArrayList<>();
        CountDownLatch sent=new CountDownLatch(1);
        public WebSocket newWebSocket(Request request,WebSocketListener listener) {
            last=request; opens++;
            assert request.url().isHttps() && request.header("Authorization")==null && request.header("x-api-key")==null;
            WebSocket socket=new WebSocket() {
                public Request request() { return request; }
                public long queueSize() { return 0; }
                public boolean close(int code,String reason) { return true; }
                public void cancel() { cancels++; }
                public boolean send(ByteString data) { throw new AssertionError(); }
                public boolean send(String text) {
                    try {
                        JSONObject frame=new JSONObject(text);
                        frames.add(frame);
                        sent.countDown();
                        if (mode.equals("stall")) return true;
                        if (mode.equals("drop")) { listener.onFailure(this,new IOException(),null); return true; }
                        String method=frame.getString("method");
                        JSONObject answer=new JSONObject().put("jsonrpc","2.0")
                            .put("id",frame.getInt("id")+(mode.equals("wrong")?-1:0));
                        if (method.equals("signatureSubscribe")) {
                            JSONArray args=frame.getJSONArray("params");
                            assert args.length()==2 && args.getString(0).equals(SIG);
                            assert args.getJSONObject(1).getString("commitment").equals("finalized");
                            assert !args.getJSONObject(1).getBoolean("enableReceivedNotification");
                            if (mode.equals("quota")) {
                                listener.onMessage(this,answer.put("error",new JSONObject().put("code",-32429)).toString());
                                return true;
                            }
                            listener.onMessage(this,answer.put("result",3).toString());
                            JSONObject value=new JSONObject().put("err",mode.equals("failed")?new JSONObject():JSONObject.NULL);
                            JSONObject result=new JSONObject().put("context",new JSONObject().put("slot",123))
                                .put("value",mode.equals("received")?"receivedSignature":value);
                            JSONObject event=new JSONObject().put("jsonrpc","2.0")
                                .put("method",mode.equals("other")?"slotNotification":"signatureNotification")
                                .put("params",new JSONObject().put("subscription",mode.equals("stale")?2:3).put("result",result));
                            listener.onMessage(this,event.toString());
                            return true;
                        }
                        if (mode.equals("unsupported")||mode.equals("quota"))
                            answer.put("error",new JSONObject().put("code",mode.equals("quota")?-32429:-32601));
                        else answer.put("result",method.equals("eth_chainId")?"0x1":"0x2");
                        listener.onMessage(this,answer.toString()+(mode.equals("trailing")?"{}":""));
                        return true;
                    } catch (JSONException e) { throw new AssertionError(e); }
                }
            };
            if (mode.equals("reject")||mode.equals("throttle")) {
                boolean throttle=mode.equals("throttle");
                Response.Builder response=new Response.Builder().protocol(Protocol.HTTP_1_1)
                    .request(request).code(throttle?429:404).message("rejected");
                if (throttle) response.header("Retry-After","8");
                listener.onFailure(socket,new IOException(),response.build());
            } else listener.onOpen(socket,null);
            return socket;
        }
    }
    static void balances() throws Exception {
        Factory f=new Factory();
        try (EvmSockets client=new EvmSockets(f)) {
            for (String node:List.of(BASE,WSS)) {
                String a=NodeReader.request(node,node,CHAIN,client);
                assert new JSONObject(a).getInt("id")==9;
                assert f.last.url().toString().equals(BASE);
                String b=NodeReader.request(node,node,BALANCE,client);
                assert new JSONObject(b).getString("result").equals("0x2");
                JSONObject batch=new JSONObject().put("chain","ethereum").put("owner",ADDRESS)
                    .put("contracts",new JSONArray().put("0x"+"a".repeat(40)));
                String c=NodeReader.evmBalances(node,batch.toString(),Set.of("ethereum:"+ADDRESS),client);
                assert new JSONObject(c).getInt("id")==1;
                JSONObject message=f.frames.get(f.frames.size()-1);
                assert message.getInt("id")==3 && message.getString("method").equals("eth_call");
                assert message.getJSONArray("params").getJSONObject(0).getString("data").startsWith("0xbce38bd7");
                assert !message.toString().contains("only_here");
                rejects(IOException.class,()->NodeReader.evmBalances(node,batch.toString(),Set.of(),client));
            }
            assert f.opens==2 && f.frames.size()==6;
            for (String bad:List.of(BASE,WSS+"2",WSS.replace("node","unapproved"),WSS.replace("wss:","ws:")))
                rejects(IOException.class,()->NodeReader.request(WSS,bad,CHAIN,client));
            rejects(IOException.class,()->NodeReader.request(WSS,WSS,CHAIN.replace("eth_chainId","getGenesisHash"),client));
            rejects(IOException.class,()->NodeReader.request(WSS,WSS,CHAIN.replace("eth_chainId","eth_sendTransaction"),client));
            assert f.frames.size()==6;
        }
        assert f.cancels==2;
    }
    static void failover() throws Exception {
        for (String mode:List.of("wrong","drop","unsupported","trailing")) {
            Factory f=new Factory();
            try (EvmSockets client=new EvmSockets(f)) {
                NodeReader.request(BASE,BASE,CHAIN,client);
                f.mode=mode;
                rejects(EvmSockets.Changed.class,()->NodeReader.request(BASE,BASE,BALANCE,client));
                assert client.read(URI.create(BASE),new JSONObject(CHAIN))==null;
                assert f.opens==1 && f.frames.size()==2 && f.cancels==1;
            }
        }
        Factory f=new Factory();
        try (EvmSockets client=new EvmSockets(f)) {
            f.mode="throttle";
            try { NodeReader.request(BASE,BASE,CHAIN,client); throw new AssertionError(); }
            catch (Markets.HttpError e) { assert e.status==429 && e.retryAfterMs==8000; }
            f.mode="reject";
            assert client.read(URI.create(BASE),new JSONObject(CHAIN))==null;
            assert client.read(URI.create(BASE),new JSONObject(CHAIN))==null && f.opens==2;
            rejects(Markets.HttpError.class,()->NodeReader.request(WSS,WSS,CHAIN,client));
            assert f.frames.isEmpty();
            f.mode="ok";
            NodeReader.request(WSS,WSS,CHAIN,client);
            f.mode="drop";
            rejects(EvmSockets.Changed.class,()->NodeReader.request(WSS,WSS,BALANCE,client));
            f.mode="quota";
            assert new JSONObject(NodeReader.request(WSS,WSS,CHAIN,client)).getJSONObject("error").getInt("code")==-32429;
        }
        Factory stalled=new Factory();
        stalled.mode="stall";
        EvmSockets client=new EvmSockets(stalled);
        CompletableFuture<Void> future=CompletableFuture.runAsync(()->{
            try { rejects(InterruptedIOException.class,()->NodeReader.request(BASE,BASE,CHAIN,client)); }
            catch (Exception e) { throw new AssertionError(e); }
        });
        assert stalled.sent.await(2,TimeUnit.SECONDS);
        client.close();
        future.get(2,TimeUnit.SECONDS);
        rejects(InterruptedIOException.class,()->NodeReader.request(BASE,BASE,CHAIN,client));
    }
    static void finality() throws Exception {
        Factory f=new Factory();
        SolanaConfirmations client=new SolanaConfirmations(f,250);
        assert Trading.signatureResult(CHAIN,client)==null;
        assert Trading.signatureResult(STATUS.replace("getSignatureStatuses","simulateTransaction"),client)==null;
        rejects(IOException.class,()->Trading.signatureResult(STATUS.replace(SIG,"private"),client));
        assert f.opens==0;
        JSONObject response=new JSONObject(Trading.signatureResult(STATUS,client));
        JSONObject status=response.getJSONObject("result").getJSONArray("value").getJSONObject(0);
        assert f.last.url().toString().equals("https://api.mainnet-beta.solana.com/");
        assert status.getString("confirmationStatus").equals("finalized") && !status.has("slot") && status.isNull("err");
        assert response.getJSONObject("result").getJSONObject("context").getLong("slot")==123;
        for (String mode:List.of("failed","wrong","stale","received","other","reject","drop","stall")) {
            f.mode=mode;
            assert Trading.signatureResult(STATUS,client)==null;
        }
        assert f.cancels==f.opens;
        f.mode="throttle";
        try { Trading.signatureResult(STATUS,client);throw new AssertionError(); }
        catch(Trading.Failure e) { assert e.status==429 && e.retryAfterMs==8000; }
        f.mode="ok";
        long now=System.currentTimeMillis();
        SyncRecord.Receipt receipt=new SyncRecord.Receipt(BASE,SIG,123,now+15000);
        f.mode="quota";
        assert client.beforeSync(receipt).equals("limited");
        f.mode="ok";
        assert client.beforeSync(receipt).equals("finalized");
        assert client.beforeSync(new SyncRecord.Receipt(BASE,SIG,121,now+15000)).equals("finalized");
        assert f.last.url().toString().equals(BASE);
        assert client.beforeSync(new SyncRecord.Receipt(BASE,SIG,129,now+15000)).equals("pending");
        assert client.beforeSync(new SyncRecord.Receipt(BASE,SIG,123,now)).isEmpty();
        client.close();
        rejects(InterruptedIOException.class,()->client.finalized(SIG));
    }
    public static void main(String[] args) throws Exception {
        balances();
        failover();
        finality();
        System.out.println("PASS: RPC WebSocket scope, pooling, batch reads, fallback, cancellation, quota and Solana finality");
    }
}
