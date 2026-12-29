package app.luma.wallet;

import java.io.IOException;
import java.io.OutputStream;
import java.net.CookieHandler;
import java.net.InetAddress;
import java.net.URI;
import java.net.URL;
import java.net.URLDecoder;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.HashMap;
import java.util.Map;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONObject;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Reads only from the node selected for this sync. Never log endpoints or requests. */
final class NodeReader {
    private static final String OWNER = "(?:celestia|sei|osmo|umee|ux)1[a-z0-9]{1,93}";
    private static final int MAX_RESPONSE = 8 * 1024 * 1024;

    // Public endpoint metadata only. The URL is fixed and the GET has no
    // parameters, credentials, wallet data or user-supplied headers.
    static String solanaDirectory() throws Exception {
        check(CookieHandler.getDefault() == null);
        URL url = new URL("https://raw.githubusercontent.com/no-limit-nodes/solana-rpc-endpoints/main/endpoints.json");
        HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
        try {
            connection.setConnectTimeout(3500);
            connection.setReadTimeout(4500);
            connection.setUseCaches(false);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Cache-Control", "no-cache");
            connection.setRequestProperty("Accept", "application/json");
            check(connection.getResponseCode() == 200);
            return MainActivity.text(connection.getInputStream(), 128 * 1024);
        } finally { connection.disconnect(); }
    }

    // Only a bounded duration crosses the bridge. Never relay arbitrary headers
    // or a provider's error body, which can include query credentials.
    static long retryAfterMs(String header, long now) {
        if (header == null || header.length() > 64) return 0;
        String value = header.trim();
        long max = 86_400_000L;
        if (value.matches("[0-9]+")) {
            try { return Math.min(86_400L, Long.parseLong(value)) * 1000L; }
            catch (NumberFormatException tooLarge) { return max; }
        }
        try {
            long at = ZonedDateTime.parse(value, DateTimeFormatter.RFC_1123_DATE_TIME)
                    .toInstant().toEpochMilli();
            return Math.min(max, Math.max(0, at - now));
        } catch (DateTimeParseException | ArithmeticException invalid) {
            return 0;
        }
    }

    private static void check(boolean condition) throws IOException {
        if (!condition) throw new IOException();
    }

    private static URI parse(String value) throws Exception {
        return parse(value,false);
    }
    static URI subscriptionNode(String value,boolean evm) throws Exception {
        URI endpoint=parse(value,evm);
        query(endpoint);
        return endpoint;
    }
    private static URI parse(String value,boolean allowWss) throws Exception {
        check(value != null && value.length() <= 8192);
        URI uri = new URI(value);
        check(("https".equalsIgnoreCase(uri.getScheme()) || allowWss && "wss".equalsIgnoreCase(uri.getScheme())) &&
              uri.getHost() != null &&
              uri.getRawUserInfo() == null && uri.getRawFragment() == null &&
              uri.getPort() != 0 && uri.getPort() <= 65535 &&
              uri.getRawAuthority().matches("[A-Za-z0-9.:\\[\\]-]+"));
        // Forbid traversal, including percent-encoded slashes and double encoding.
        String path = uri.getRawPath();
        check(path.matches("[A-Za-z0-9._~/-]*") && !path.contains("//"));
        for (String part : path.split("/")) check(!part.equals(".") && !part.equals(".."));
        return uri;
    }

    private static String path(URI uri) {
        String path = uri.getRawPath();
        return path.endsWith("/") ? path.substring(0, path.length() - 1) : path;
    }

    private static Map<String,String> query(URI uri) throws IOException {
        Map<String,String> values = new HashMap<>();
        String raw = uri.getRawQuery();
        if (raw == null || raw.isEmpty()) return values;
        check(!raw.contains(";"));
        for (String arg : raw.split("&", -1)) {
            String[] pair = arg.split("=", 2);
            String key = URLDecoder.decode(pair[0], "UTF-8");
            String value = pair.length == 2 ? URLDecoder.decode(pair[1], "UTF-8") : "";
            check(!key.isEmpty() && values.put(key, value) == null);
        }
        return values;
    }

    private static void checkGet(String route, Map<String,String> args) throws IOException {
        if (route.matches("/cosmos/(bank/v1beta1/balances/" + OWNER +
                "|staking/v1beta1/(delegations/" + OWNER + "|delegators/" + OWNER +
                "/unbonding_delegations)|distribution/v1beta1/delegators/" + OWNER + "/rewards)")) {
            String limit = args.remove("pagination.limit");
            String key = args.remove("pagination.key");
            check(limit == null || "500".equals(limit));
            check(key == null || key.matches("[a-zA-Z0-9+/=_-]{1,2048}"));
        } else if (route.equals("/umee/leverage/v1/account_balances")) {
            String address = args.remove("address");
            check(address != null && address.matches(OWNER));
        } else {
            check(route.equals("/umee/leverage/v1/registered_tokens"));
        }
        check(args.isEmpty());
    }

    private static byte[] rpc(JSONObject message) throws Exception {
        check(message.length() == 4 && "2.0".equals(message.get("jsonrpc")) &&
              message.get("id") instanceof Number);
        JSONArray params = message.getJSONArray("params");
        switch (message.getString("method")) {
            case "eth_chainId":
            case "eth_blockNumber":
            case "getGenesisHash":
                check(params.length()==0);
                break;
            case "getMultipleAccounts":
                JSONArray keys=params.getJSONArray(0);
                check(params.length()==2 && keys.length()>0 && keys.length()<=80);
                for (int n=0;n<keys.length();n++)
                    check(keys.getString(n).matches("[1-9A-HJ-NP-Za-km-z]{32,44}"));
                JSONObject config=params.getJSONObject(1);
                boolean floor=config.has("minContextSlot");
                check(config.length()==(floor ? 4 : 3) && "finalized".equals(config.get("commitment")) &&
                      "base64".equals(config.get("encoding")));
                if (floor) {
                    Object slot=config.get("minContextSlot");
                    check((slot instanceof Long || slot instanceof Integer) && config.getLong("minContextSlot")>=0);
                }
                JSONObject slice=config.getJSONObject("dataSlice");
                check(slice.length()==2 && Integer.valueOf(0).equals(slice.get("offset")) &&
                      Integer.valueOf(109).equals(slice.get("length")));
                break;
            case "getInflationReward":
                JSONArray ids=params.getJSONArray(0);
                check(params.length()==2 && ids.length()>0 && ids.length()<=100);
                for (int n=0;n<ids.length();n++)
                    check(ids.getString(n).matches("[1-9A-HJ-NP-Za-km-z]{32,44}"));
                JSONObject reward=params.getJSONObject(1);
                check(reward.length()==1 && "finalized".equals(reward.getString("commitment")));
                break;
            case "getTokenAccountBalance":
                check(params.length()==2 && params.getString(0).matches("[1-9A-HJ-NP-Za-km-z]{32,44}"));
                JSONObject options = params.getJSONObject(1);
                check(options.length()==1 && "finalized".equals(options.getString("commitment")));
                break;
            case "getBalance":
            case "getTokenAccountsByOwner":
            case "getProgramAccounts":
            case "getSignaturesForAddress":
                check(params.getString(0).matches("[1-9A-HJ-NP-Za-km-z]{32,44}"));
                break;
            case "getTransaction":
                check(params.getString(0).matches("[1-9A-HJ-NP-Za-km-z]{64,88}"));
                break;
            case "eth_getBalance":
                check(params.length()==2 && "latest".equals(params.get(1)) &&
                    params.getString(0).matches("0x[a-fA-F0-9]{40}"));
                break;
            case "eth_call":
                JSONObject call = params.getJSONObject(0);
                check(params.length()==2 && "latest".equals(params.get(1)) && call.length()==2 &&
                      call.getString("to").matches("0x[a-fA-F0-9]{40}") &&
                      call.getString("data").matches("0x(?:70a082310{24}[a-fA-F0-9]{40}|313ce567)"));
                break;
            default: throw new IOException();
        }
        // Serialize what was checked. Never forward ambiguous keys or a trailing batch.
        return message.toString().getBytes(UTF_8);
    }

    // The public directory cannot nominate LAN services as new providers.
    // Manual, explicitly entered RPCs may be self-hosted.
    private static void checkPublicHost(URI target) throws IOException {
        for (InetAddress ip : InetAddress.getAllByName(target.getHost())) {
            check(!ip.isAnyLocalAddress() && !ip.isLinkLocalAddress() && !ip.isLoopbackAddress()
                && !ip.isMulticastAddress() && !ip.isSiteLocalAddress());
            byte[] raw = ip.getAddress();
            if (raw.length == 16) check((raw[0] & 0xfe) != 0xfc);
            else check(raw[0] != 0 && !(raw[0] == 100 && (raw[1] & 0xc0) == 64));
        }
    }

    // This adapter only receives validated EVM reads, including the
    // application-built Multicall. A WSS-only grant never authorizes POST.
    interface EvmTransport {
        String read(URI node,JSONObject request,RpcTrace trace) throws Exception;
    }
    private static String readEvm(URI node,JSONObject request,EvmTransport transport,RpcTrace trace) throws Exception {
        if (transport!=null) {
            String result=transport.read(node,request,trace);
            if (result!=null) return result;
        }
        check("https".equalsIgnoreCase(node.getScheme()));
        trace.via="HTTPS";
        return download(node,request.toString().getBytes(UTF_8),false);
    }
    static String request(String approvedEndpoint, String url, String body) throws Exception {
        return request(approvedEndpoint,url,body,null);
    }
    static String request(String approvedEndpoint, String url, String body,EvmTransport transport) throws Exception {
        return request(approvedEndpoint,url,body,transport,new RpcTrace());
    }
    static String request(String approvedEndpoint,String url,String body,EvmTransport transport,RpcTrace trace) throws Exception {
        URI approved = parse(approvedEndpoint,transport!=null), target = parse(url,transport!=null);
        check(approved.getScheme().equalsIgnoreCase(target.getScheme()));
        check(approved.getRawAuthority().equalsIgnoreCase(target.getRawAuthority()));
        String base = path(approved), full = path(target);
        Map<String,String> args = query(target);
        for (Map.Entry<String,String> e : query(approved).entrySet()) {
            check(e.getValue().equals(args.remove(e.getKey())));
        }
        byte[] post = null;
        boolean verify = false;
        if (body == null || body.isEmpty()) {
            check("https".equalsIgnoreCase(target.getScheme()));
            check(full.startsWith(base + "/"));
            checkGet(full.substring(base.length()), args);
        } else {
            check(full.equals(base) && args.isEmpty());
            check(body.length() <= 4096);
            JSONObject message = new JSONObject(body);
            post = rpc(message);
            if (message.getString("method").startsWith("eth_")) return readEvm(approved,message,transport,trace);
            check("https".equalsIgnoreCase(target.getScheme()));
            verify = "getGenesisHash".equals(message.getString("method"));
            if (verify) checkPublicHost(target);
        }
        trace.via="HTTPS";
        return download(target,post,verify);
    }

    // Exact read-only endpoints only. No arbitrary smart queries, credentials,
    // alternate hosts or addresses outside the approved Osmosis scope.
    static String orders(String url, java.util.Set<String> owners) throws Exception {
        return orders(url,owners,new RpcTrace());
    }
    static String orders(String url,java.util.Set<String> owners,RpcTrace trace) throws Exception {
        String sqs="https://sqs.osmosis.zone/passthrough/active-orders?userOsmoAddress=";
        String lcd="https://osmosis-rest.publicnode.com/cosmwasm/wasm/v1/contract/";
        check(!owners.isEmpty() && url.length()<256);
        if (url.startsWith(sqs)) {
            String owner=url.substring(sqs.length());
            check(owners.contains(owner) && owner.matches("osmo1[02-9ac-hj-np-z]{38}([02-9ac-hj-np-z]{20})?"));
        } else {
            check(url.startsWith(lcd) && url.substring(lcd.length()).matches(
                "osmo1[02-9ac-hj-np-z]{58}/smart/eyJnZXRfbWFrZXJfZmVlIjp7fX0="));
            trace.via="HTTPS";
        }
        return download(new URI(url),null,false);
    }

    private static final String ZERO_WORD="0000000000000000000000000000000000000000000000000000000000000000";
    static final String TRANSFER="0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

    static JSONObject transferFilter(java.util.Set<String> owners,boolean incoming) throws org.json.JSONException,IOException {
        if (owners.isEmpty()) throw new IOException();
        JSONArray words=new JSONArray();
        for (String owner:owners) {
            if (!owner.matches("0x[0-9a-f]{40}")) throw new IOException();
            words.put("0x"+ZERO_WORD.substring(0,24)+owner.substring(2));
        }
        JSONArray topics=new JSONArray().put(TRANSFER);
        if (incoming) topics.put(JSONObject.NULL);
        return new JSONObject().put("topics",topics.put(words));
    }

    // Only re-read the same two wallet filters. The worker supplies a bounded
    // block interval, never arbitrary topics, wallet addresses or RPC methods.
    static String evmTransfers(String node,String payload,java.util.Set<String> owners,EvmTransport transport,RpcTrace trace) throws Exception {
        check(payload.length()<=256);
        JSONObject range=new JSONObject(payload);
        String chain=range.getString("chain");
        check(range.length()==4 && ("ethereum".equals(chain)||"arbitrum".equals(chain)) &&
            range.opt("incoming") instanceof Boolean);
        for (String key:new String[]{"from","to"}) check(range.get(key) instanceof Long || range.get(key) instanceof Integer);
        long from=range.getLong("from"),to=range.getLong("to");
        check(from>=0 && from<=to && to-from<("arbitrum".equals(chain)?50000:10000));
        java.util.Set<String> approved=new java.util.LinkedHashSet<>();
        for (String key:owners) if (key.startsWith(chain+":")) approved.add(key.substring(chain.length()+1));
        JSONObject filter=transferFilter(approved,range.getBoolean("incoming"))
            .put("fromBlock","0x"+Long.toHexString(from)).put("toBlock","0x"+Long.toHexString(to));
        JSONObject rpc=new JSONObject().put("jsonrpc","2.0").put("id",1)
            .put("method","eth_getLogs").put("params",new JSONArray().put(filter));
        return readEvm(parse(node,transport!=null),rpc,transport,trace);
    }

    private static String word(int value) {
        String hex=Integer.toHexString(value);
        return ZERO_WORD.substring(hex.length())+hex;
    }

    // Read-only eth_call to Multicall3.tryAggregate(false, Call[]). Construct
    // every balanceOf(owner) here. The WebView cannot supply calldata, alter
    // the block tag or suggest another endpoint, method or multicall contract.
    static String evmBalances(String node, String payload, java.util.Set<String> owners) throws Exception {
        return evmBalances(node,payload,owners,null);
    }
    static String evmBalances(String node, String payload, java.util.Set<String> owners,EvmTransport transport) throws Exception {
        return evmBalances(node,payload,owners,transport,new RpcTrace());
    }
    static String evmBalances(String node,String payload,java.util.Set<String> owners,EvmTransport transport,RpcTrace trace) throws Exception {
        check(payload.length()<=8192);
        JSONObject batch=new JSONObject(payload);
        String chain=batch.getString("chain"), owner=batch.getString("owner");
        check(batch.length()==3 && ("ethereum".equals(chain)||"arbitrum".equals(chain)) &&
            owner.matches("0x[0-9a-f]{40}") && owners.contains(chain+":"+owner));
        JSONArray contracts=batch.getJSONArray("contracts");
        int count=contracts.length();
        check(count>0 && count<=128);
        StringBuilder data=new StringBuilder("0xbce38bd7");
        data.append(word(0)).append(word(64)).append(word(count));
        // Tuple offsets are relative to the word immediately after the count.
        for (int i=0;i<count;i++) data.append(word(32*count+160*i));
        String addressPad=ZERO_WORD.substring(0,24);
        String balanceOf="70a08231"+addressPad+owner.substring(2)+ZERO_WORD.substring(0,56);
        for (int i=0;i<count;i++) {
            String token=contracts.getString(i);
            check(token.matches("0x[0-9a-f]{40}") && !token.equals(owner));
            data.append(addressPad).append(token.substring(2)).append(word(64)).append(word(36)).append(balanceOf);
        }
        JSONObject call=new JSONObject().put("to","0xca11bde05977b3631167028862be2a173976ca11").put("data",data.toString());
        JSONObject rpc=new JSONObject().put("id",1).put("jsonrpc","2.0").put("method","eth_call")
            .put("params",new JSONArray().put(call).put("latest"));
        return readEvm(parse(node,transport!=null),rpc,transport,trace);
    }

    // Only Blockscout's balance endpoints. Never forward an RPC path, key,
    // opaque continuation URL, or arbitrary query parameters to a second host.
    static String evmTokens(String payload, java.util.Set<String> owners) throws Exception {
        check(payload.length()<=1024);
        JSONObject page=new JSONObject(payload);
        String chain=page.getString("chain"), owner=page.getString("owner");
        boolean all=Boolean.TRUE.equals(page.opt("all"));
        check(page.length()==(all||page.has("cursor")?3:2) && owner.matches("0x[0-9a-f]{40}") &&
              owners.contains(chain+":"+owner));
        String host;
        switch(chain) {
            case "ethereum": host="eth.blockscout.com"; break;
            case "arbitrum": host="arbitrum.blockscout.com"; break;
            default: throw new IOException();
        }
        String url="https://"+host+"/api/v2/addresses/"+owner+(all?"/token-balances":"/tokens?type=ERC-20");
        if (page.has("cursor")) {
            JSONObject cursor=page.getJSONObject("cursor");
            String id=cursor.getString("id"), value=cursor.getString("value"), fiat=cursor.getString("fiat_value");
            String number="[0-9]{1,100}(?:[.][0-9]{1,100})?(?:[Ee][+-]?[0-9]{1,3})?";
            check(cursor.length()==3 && id.matches("[0-9]{1,20}") && value.matches(number) &&
                  ("null".equals(fiat) || fiat.matches(number)));
            url+="&id="+id+"&value="+value.replace("+","%2B")+"&fiat_value="+fiat.replace("+","%2B");
        }
        return download(new URI(url),null,false);
    }

    private static String download(URI target, byte[] post, boolean verify) throws Exception {
        check(CookieHandler.getDefault() == null);
        HttpsURLConnection connection = (HttpsURLConnection) target.toURL().openConnection();
        try {
            connection.setConnectTimeout(verify ? 3000 : 10000);
            connection.setReadTimeout(verify ? 3500 : 20000);
            connection.setUseCaches(false);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Accept", "application/json");
            if (post != null) {
                connection.setRequestMethod("POST");
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                connection.setFixedLengthStreamingMode(post.length);
                try (OutputStream out = connection.getOutputStream()) { out.write(post); }
            }
            int status = connection.getResponseCode();
            if (status != 200) throw new Markets.HttpError(status,
                retryAfterMs(connection.getHeaderField("Retry-After"), System.currentTimeMillis()));
            return MainActivity.text(connection.getInputStream(), verify ? 4096 : MAX_RESPONSE);
        } finally {
            connection.disconnect();
        }
    }
}
