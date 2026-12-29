package app.luma.wallet;

import java.io.*;
import java.net.URL;
import java.net.URLConnection;
import java.net.URLStreamHandler;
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
        WebSocket opened;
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
            if (mode.equals("timeout")||mode.equals("tls")||mode.equals("dns")) {
                Throwable cause=mode.equals("tls")?new javax.net.ssl.SSLException("private"):
                    mode.equals("dns")?new java.net.UnknownHostException("private"):new java.net.SocketTimeoutException("private");
                listener.onFailure(socket,cause,null);
            } else if (mode.equals("reject")||mode.equals("throttle")) {
                boolean throttle=mode.equals("throttle");
                Response.Builder response=new Response.Builder().protocol(Protocol.HTTP_1_1)
                    .request(request).code(throttle?429:404).message("rejected");
                if (throttle) response.header("Retry-After","8");
                listener.onFailure(socket,new IOException(),response.build());
            } else listener.onOpen(socket,null);
            return opened=socket;
        }
    }
    static void balances() throws Exception {
        Factory f=new Factory();
        try (EvmSockets client=new EvmSockets(f)) {
            for (String node:List.of(BASE,WSS)) {
                RpcTrace trace=new RpcTrace();
                String a=NodeReader.request(node,node,CHAIN,client,trace);
                assert trace.via.equals("WSS") && trace.issue.isEmpty();
                assert new JSONObject(a).getInt("id")==9;
                assert f.last.url().toString().equals(BASE);
                String b=NodeReader.request(node,node,BALANCE,client);
                assert new JSONObject(b).getString("result").equals("0x2");
                JSONObject batch=new JSONObject().put("chain","ethereum").put("owner",ADDRESS)
                    .put("contracts",new JSONArray().put("0x"+"a".repeat(40)));
                RpcTrace batchTrace=new RpcTrace();
                String c=NodeReader.evmBalances(node,batch.toString(),Set.of("ethereum:"+ADDRESS),client,batchTrace);
                assert batchTrace.via.equals("WSS") && batchTrace.issue.isEmpty();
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
                RpcTrace sent=new RpcTrace(),probe=new RpcTrace();
                rejects(EvmSockets.Changed.class,()->NodeReader.request(BASE,BASE,BALANCE,client,sent));
                String reason=mode.equals("drop")?"CLOSED":mode.equals("unsupported")?"METHOD":"INVALID";
                assert sent.via.equals("WSS") && sent.issue.equals(reason);
                NodeReader.request(BASE,BASE,CHAIN,client,probe);
                assert probe.via.equals("HTTPS") && probe.issue.equals(reason);
                assert f.opens==1 && f.frames.size()==2 && f.cancels==1;
            }
        }
        for (String mode:List.of("tls","dns","timeout")) {
            Factory fail=new Factory();
            fail.mode=mode;
            try (EvmSockets client=new EvmSockets(fail)) {
                RpcTrace trace=new RpcTrace();
                NodeReader.request(BASE,BASE,CHAIN,client,trace);
                assert trace.via.equals("HTTPS") && trace.issue.equals(mode.toUpperCase(Locale.ROOT));
            }
        }
        Factory f=new Factory();
        try (EvmSockets client=new EvmSockets(f)) {
            f.mode="throttle";
            RpcTrace throttled=new RpcTrace();
            try { NodeReader.request(BASE,BASE,CHAIN,client,throttled); throw new AssertionError(); }
            catch (Markets.HttpError e) { assert e.status==429 && e.retryAfterMs==8000; }
            assert throttled.via.isEmpty() && throttled.issue.equals("HTTP_429");
            f.mode="reject";
            for (String payload:List.of(CHAIN,BALANCE)) {
                RpcTrace fallback=new RpcTrace();
                NodeReader.request(BASE,BASE,payload,client,fallback);
                assert fallback.via.equals("HTTPS") && fallback.issue.equals("HTTP_404") && f.opens==2;
            }
            RpcTrace strict=new RpcTrace();
            rejects(Markets.HttpError.class,()->NodeReader.request(WSS,WSS,CHAIN,client,strict));
            assert strict.via.isEmpty() && strict.issue.equals("HTTP_404");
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
        for (String mode:List.of("quota","reject","drop","stall","stale","wrong")) {
            f.mode=mode;
            RpcTrace trace=new RpcTrace();
            String result=client.beforeSync(receipt,trace);
            assert result.equals(mode.equals("quota")?"limited":mode.equals("reject")?"":"pending");
            assert trace.via.equals(mode.equals("reject")?"":"WSS");
            assert trace.issue.equals(Map.of("quota","LIMITED","reject","HTTP_404","drop","CLOSED",
                "stall","TIMEOUT","stale","PENDING","wrong","INVALID").get(mode));
        }
        f.mode="ok";
        RpcTrace confirmed=new RpcTrace(),unused=new RpcTrace();
        assert client.beforeSync(receipt,confirmed).equals("finalized");
        assert confirmed.via.equals("WSS") && confirmed.issue.isEmpty();
        assert client.beforeSync(new SyncRecord.Receipt(BASE,SIG,121,now+15000),new RpcTrace()).equals("finalized");
        assert f.last.url().toString().equals(BASE);
        assert client.beforeSync(new SyncRecord.Receipt(BASE,SIG,129,now+15000),new RpcTrace()).equals("pending");
        assert client.beforeSync(new SyncRecord.Receipt(BASE,SIG,123,now),unused).isEmpty();
        assert unused.via.isEmpty() && unused.issue.isEmpty();
        client.close();
        rejects(InterruptedIOException.class,()->client.finalized(SIG));
    }
    static void watchBalances() throws Exception {
        Factory f=new Factory();
        f.mode="stall"; // Feed interleaved acknowledgements and notifications below.
        String a="A".repeat(44),b="B".repeat(44);
        JSONArray grant=new JSONArray().put("solana").put(BASE).put(new JSONArray().put(a).put(b))
            .put(new JSONArray()).put(true).put(false);
        String scope=grant.toString();
        JSONObject sol=new JSONObject().put("scope",scope);
        JSONObject profile=new JSONObject().put("approvals",new JSONObject().put("solana",sol));
        List<String> events=new ArrayList<>();
        BalanceSocket.Events sink=(kind,slot,sent,issue,retry,contract)->events.add(kind+"/"+slot+"/"+sent+"/"+issue+"/"+retry);
        rejects(IOException.class,()->new SolanaBalanceSocket(profile,scope,sink));
        profile.put("solanaWatch",true);
        rejects(IOException.class,()->new SolanaBalanceSocket(profile,scope.replace(BASE,"https://other.test/")+" ",sink));
        SolanaBalanceSocket socket=new SolanaBalanceSocket(profile,scope,sink);
        socket.connect(f);
        assert f.last.url().toString().equals(BASE);
        assert f.frames.size()==6 && events.equals(List.of("sent/0/6//0"));
        for (int n=0;n<6;n++) {
            JSONObject message=f.frames.get(n);
            assert message.getInt("id")==n+1;
            JSONArray params=message.getJSONArray("params");
            JSONObject opts=params.getJSONObject(1);
            assert opts.getString("commitment").equals("finalized") && opts.getString("encoding").equals("base64");
            String owner=n<3?a:b;
            if (n%3==0) {
                assert message.getString("method").equals("accountSubscribe") && params.getString(0).equals(owner);
                assert !opts.has("filters");
            } else {
                assert message.getString("method").equals("programSubscribe");
                assert params.getString(0).startsWith(n%3==1?"Tokenkeg":"Tokenz");
                JSONArray filters=opts.getJSONArray("filters");
                assert filters.length()==(n%3==1?2:1);
                if (n%3==1) assert filters.getJSONObject(0).getInt("dataSize")==165;
                JSONObject filter=filters.getJSONObject(filters.length()-1).getJSONObject("memcmp");
                assert filter.getInt("offset")==32 && filter.getString("bytes").equals(owner);
            }
        }
        for (int i=6;i>=1;i--) {
            assert events.size()==1;
            socket.onMessage(null,new JSONObject().put("jsonrpc","2.0").put("id",i).put("result",i+100).toString());
        }
        assert events.get(1).equals("ready/0/6//0");
        JSONObject result=new JSONObject().put("context",new JSONObject().put("slot",201))
            .put("value",new JSONObject().put("lamports",20));
        JSONObject params=new JSONObject().put("subscription",101).put("result",result);
        JSONObject change=new JSONObject().put("jsonrpc","2.0").put("method","accountNotification").put("params",params);
        socket.onMessage(null,change.toString());
        socket.onMessage(null,change.toString());
        assert events.size()==3 && events.get(2).equals("sol/201/6//0");
        change.put("method","programNotification");
        params.put("subscription",103);
        String token22=f.frames.get(2).getJSONArray("params").getString(0);
        result.put("value",new JSONObject().put("pubkey",b).put("account",new JSONObject().put("owner",token22)));
        socket.onMessage(null,change.toString());
        assert events.get(3).equals("spl/201/6//0");
        params.put("subscription",999);
        socket.onMessage(null,change.toString());
        socket.onFailure(null,new IOException("private"),null);
        assert f.cancels==1 && events.size()==5 && events.get(4).equals("error/0/6/INVALID/0");
        grant.put(4,false);
        sol.put("scope",grant.toString());
        f.frames.clear();
        try (SolanaBalanceSocket only=new SolanaBalanceSocket(profile,grant.toString(),sink)) {
            only.connect(f);
            assert f.frames.size()==2;
            for (JSONObject msg:f.frames) assert msg.getString("method").equals("accountSubscribe");
            only.onMessage(null,new JSONObject().put("jsonrpc","2.0").put("id",1)
                .put("error",new JSONObject().put("code",-32601).put("message",BASE)).toString());
            assert events.get(6).equals("error/0/2/METHOD/0");
        }
        f.mode="throttle";
        try (SolanaBalanceSocket limited=new SolanaBalanceSocket(profile,grant.toString(),sink)) {
            limited.connect(f);
            assert events.get(7).equals("error/0/0/HTTP_429/8000");
        }
    }
    static String answer(int id,Object result) throws JSONException {
        return new JSONObject().put("jsonrpc","2.0").put("id",id).put("result",result).toString();
    }
    static void watchEvm(String chain,boolean discover) throws Exception {
        String network=chain.equals("ethereum")?"0x1":"0xa4b1";
        String a="0x"+"a".repeat(40),token="0x"+"c".repeat(40);
        String from="0x"+"0".repeat(24)+"a".repeat(40),to="0x"+"0".repeat(24)+"b".repeat(40);
        String peer="0x"+"0".repeat(24)+"d".repeat(40);
        JSONArray addresses=new JSONArray().put(a).put(ADDRESS);
        JSONArray grant=new JSONArray().put(chain).put(discover?BASE:WSS).put(addresses)
            .put(new JSONArray().put(token)).put(false).put(false)
            .put(discover?"erc20-rpc-v1":"erc20-index-v1").put(discover);
        if (discover) grant.put(false);
        String scope=grant.toString();
        JSONObject approval=new JSONObject().put("scope",scope).put("discoverTokens",discover);
        JSONObject profile=new JSONObject().put("approvals",new JSONObject().put(chain,approval));
        List<String> updates=new ArrayList<>();
        BalanceSocket.Events sink=(kind,block,sent,issue,delay,id)->updates.add(kind+"/"+block+"/"+sent+"/"+issue+id);
        rejects(IOException.class,()->new EvmBalanceSocket(profile,chain,scope,sink));
        profile.put(chain+"Watch",true);
        rejects(IOException.class,()->new EvmBalanceSocket(profile,chain,scope+" ",sink));
        Factory f=new Factory();
        f.mode="stall";
        try (EvmBalanceSocket wrong=new EvmBalanceSocket(profile,chain,scope,sink)) {
            wrong.connect(f);
            wrong.onMessage(f.opened,answer(1,"0x89"));
            assert f.frames.size()==1 && !f.frames.get(0).toString().contains(a);
            assert updates.equals(List.of("sent/0/1/","error/0/1/CHAIN"));
        }
        f.frames.clear();
        updates.clear();
        try (EvmBalanceSocket live=new EvmBalanceSocket(profile,chain,scope,sink)) {
            live.connect(f);
            assert f.last.url().toString().equals(BASE);
            assert f.frames.size()==1 && f.frames.get(0).getString("method").equals("eth_chainId");
            live.onMessage(f.opened,answer(1,network));
            assert f.frames.size()==3;
            for (int n=1;n<=2;n++) {
                JSONObject message=f.frames.get(n);
                assert message.getString("method").equals("eth_subscribe");
                JSONArray params=message.getJSONArray("params");
                assert params.getString(0).equals("logs");
                JSONObject filter=params.getJSONObject(1);
                if (discover) assert !filter.has("address");
                else assert filter.getJSONArray("address").getString(0).equals(token);
                JSONArray topics=filter.getJSONArray("topics");
                assert topics.length()==n+1 && topics.getString(0).equals(NodeReader.TRANSFER);
                assert n==1||topics.isNull(1);
                assert topics.getJSONArray(n).toString().equals(new JSONArray().put(from).put(to).toString());
            }
            live.onMessage(f.opened,answer(3,"0xf1"));
            assert updates.size()==2;
            live.onMessage(f.opened,answer(2,"0xf2"));
            assert updates.get(2).equals("ready/0/3/");
            JSONArray topics=new JSONArray().put(NodeReader.TRANSFER).put(peer).put(to);
            JSONObject log=new JSONObject().put("topics",topics).put("data","0x"+"f".repeat(64))
                .put("address",token).put("blockNumber","0x7b");
            JSONObject args=new JSONObject().put("result",log).put("subscription","0xf1");
            JSONObject message=new JSONObject().put("jsonrpc","2.0").put("method","eth_subscription").put("params",args);
            live.onMessage(f.opened,message.toString());
            assert updates.get(3).equals("erc20/123/3/"+token);
            args.put("subscription","0xf2");
            live.onMessage(f.opened,message.toString()); // sender not approved
            topics.put(1,from).put(peer);
            live.onMessage(f.opened,message.toString()); // NFT
            assert updates.size()==4;
            topics.remove(3);
            log.put("removed",true);
            live.onMessage(f.opened,message.toString());
            assert updates.get(4).equals("erc20/0/3/"+token);
            log.put("address","0x"+"f".repeat(40));
            live.onMessage(f.opened,message.toString());
            assert updates.size()==(discover?6:5);
            args.put("subscription","0xdead");
            live.onMessage(f.opened,message.toString());
            assert updates.get(updates.size()-1).equals("error/0/3/INVALID");
        }
        assert f.cancels==2;
    }
    static void watchCosmos(String chain,String prefix,String network) throws Exception {
        String owner=prefix+"1"+"q".repeat(38);
        JSONArray grant=new JSONArray().put(chain).put(BASE).put(new JSONArray().put(owner))
            .put(new JSONArray()).put(false).put(false);
        if (chain.equals("osmosis")) grant.put("osmosis-orders-v1").put(false);
        String scope=grant.toString(), wss="wss://events.test/websocket?key=approved";
        JSONObject approval=new JSONObject().put("scope",scope);
        JSONObject profile=new JSONObject().put("approvals",new JSONObject().put(chain,approval));
        List<String> updates=new ArrayList<>();
        BalanceSocket.Events sink=(kind,block,sent,issue,delay,id)->updates.add(kind+"/"+sent+"/"+issue+id);
        profile.put(chain+"Watch",true);
        rejects(IOException.class,()->new CosmosBalanceSocket(profile,chain,scope,wss,sink));
        approval.put("watchEndpoint",wss);
        rejects(IOException.class,()->new CosmosBalanceSocket(profile,chain,scope,wss+"2",sink));
        rejects(IOException.class,()->new CosmosBalanceSocket(profile,chain,scope+" ",wss,sink));
        profile.put(chain+"Watch",false);
        rejects(IOException.class,()->new CosmosBalanceSocket(profile,chain,scope,wss,sink));
        profile.put(chain+"Watch",true);
        Factory f=new Factory();
        f.mode="stall";
        JSONObject info=new JSONObject().put("network","testnet");
        JSONObject status=new JSONObject().put("node_info",info);
        try (CosmosBalanceSocket wrong=new CosmosBalanceSocket(profile,chain,scope,wss,sink)) {
            wrong.connect(f);
            wrong.onMessage(f.opened,answer(1,status));
            assert f.frames.size()==1 && !f.frames.get(0).toString().contains(owner);
            assert updates.equals(List.of("sent/1/","error/1/CHAIN"));
        }
        updates.clear();
        f.frames.clear();
        info.put("network",network);
        try (CosmosBalanceSocket live=new CosmosBalanceSocket(profile,chain,scope,wss,sink)) {
            live.connect(f);
            assert f.last.url().toString().equals(wss.replace("wss:","https:"));
            assert f.frames.get(0).getString("method").equals("status");
            live.onMessage(f.opened,answer(1,status));
            int count=chain.equals("sei")?6:4;
            assert f.frames.size()==count;
            List<String> fields=List.of("message.sender","coin_received.receiver","coin_spent.spender",
                "wei_received.receiver","wei_spent.spender");
            for (int n=count;n>=2;n--) {
                JSONObject item=f.frames.get(n-1);
                assert item.getString("method").equals("subscribe") && item.getInt("id")==n;
                assert item.getJSONObject("params").getString("query").equals("tm.event='Tx' AND "+fields.get(n-2)+"='"+owner+"'");
                assert updates.size()==2;
                live.onMessage(f.opened,answer(n,new JSONObject()));
            }
            assert updates.get(2).equals("ready/"+count+"/");
            for (int n=2;n<=count;n++) {
                JSONObject event=f.frames.get(n-1).getJSONObject("params");
                event.put("data",new JSONObject().put("type","tendermint/event/Tx"));
                live.onMessage(f.opened,answer(n,event));
                assert updates.get(n+1).equals((n==2?"activity/":"bank/")+count+"/");
            }
            live.onMessage(f.opened,answer(2,f.frames.get(2).getJSONObject("params")));
            assert updates.get(updates.size()-1).equals("error/"+count+"/INVALID");
        }
        assert f.cancels==2;
    }
    public static void main(String[] args) throws Exception {
        URL.setURLStreamHandlerFactory(protocol->!protocol.equals("https")?null:new URLStreamHandler(){
            protected URLConnection openConnection(URL url) { return new NodeSpec.Fake(url); }
        });
        balances();
        failover();
        finality();
        watchBalances();
        assert CosmosBalanceSocket.defaultEndpoint("tia").equals("wss://celestia-rpc.polkachu.com/websocket");
        assert CosmosBalanceSocket.defaultEndpoint("sei").equals("wss://rpc.sei-apis.com/websocket");
        assert CosmosBalanceSocket.defaultEndpoint("osmosis").equals("wss://rpc.osmosis.zone/websocket");
        assert CosmosBalanceSocket.defaultEndpoint("ux").isEmpty();
        watchCosmos("tia","celestia","celestia");
        watchCosmos("sei","sei","pacific-1");
        watchCosmos("osmosis","osmo","osmosis-1");
        watchEvm("ethereum",true);
        watchEvm("arbitrum",false);
        System.out.println("PASS: RPC WebSocket scope, pooling, batch reads, fallback, cancellation, quota, Solana finality, Solana, EVM and Cosmos balances");
    }
}
