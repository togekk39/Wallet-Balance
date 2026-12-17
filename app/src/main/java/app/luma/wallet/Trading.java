package app.luma.wallet;

import org.json.JSONObject;
import java.io.IOException;
import java.io.OutputStream;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;
import static java.nio.charset.StandardCharsets.UTF_8;

/** No caller-supplied origins, redirects, custom headers or generic RPC forwarding. */
final class Trading {
    static String endpoint(String service, String path, boolean post, String body) throws Exception {
        if (!path.matches("/[A-Za-z0-9_./?=%&:+-]{0,2048}") || path.contains("..") ||
                path.contains("//") || path.contains("%0") || path.startsWith("/?")) throw new IOException();
        String route=path.split("\\?",2)[0];
        if (post && !path.equals(route)) throw new IOException();
        if (post) new JSONObject(body);
        if ("jup".equals(service)) {
            if (post ? route.matches("/(swap/v2/execute|recurring/v1/(cancelOrder|execute)|trigger/v1/(createOrder|cancelOrder|execute)|trigger/v2/(auth/(challenge|verify|logout|refresh)|deposit/craft|orders/(price|dca)(/(cancel|confirm-cancel)/[a-fA-F0-9-]{36})?))")
                    : route.matches("/(tokens/v2/search|swap/v2/order|recurring/v1/getRecurringOrders|trigger/v1/getTriggerOrders|trigger/v2/(vault(/register)?|orders/history(/dca)?))"))
                return "https://api.jup.ag"+path;
        } else if ("solana".equals(service)) {
            if (post && "/".equals(path) && new JSONObject(body).getString("method").matches(
                    "getBalance|getTokenAccountsByOwner|getAccountInfo|getFeeForMessage|getSignatureStatuses|simulateTransaction"))
                return "https://api.mainnet-beta.solana.com/";
        } else if ("sqs".equals(service)) {
            if (!post && route.matches("/(router/quote|pools/canonical-orderbooks|passthrough/active-orders)"))
                return "https://sqs.osmosis.zone"+path;
        } else {
            String base;
            switch(service) {
                case "osmosis-1": base="https://osmosis-rest.publicnode.com"; break;
                case "cosmoshub-4": base="https://cosmos-rest.publicnode.com"; break;
                case "celestia": base="https://celestia-api.polkachu.com"; break;
                case "noble-1": base="https://noble-api.polkachu.com"; break;
                default: throw new IOException();
            }
            if (post ? route.matches("/cosmos/tx/v1beta1/(simulate|txs)") :
                    route.matches("/(cosmos/(auth/v1beta1/accounts/[a-z0-9]{38,90}|bank/v1beta1/spendable_balances/[a-z0-9]{38,90}/by_denom|base/tendermint/v1beta1/node_info|tx/v1beta1/txs/[A-F0-9]{64})|ibc/core/channel/v1/channels/channel-[0-9]+/ports/transfer)"))
                return base+path;
            if (!post && "osmosis-1".equals(service) && route.matches(
                    "/(cosmwasm/wasm/v1/contract/osmo1[a-z0-9]{58}/smart/[A-Za-z0-9+=]{8,128}|osmosis/poolmanager/v1beta1/pools/[0-9]+)"))
                return base+path;
        }
        throw new IOException();
    }

    static String updateEndpoint(String service,String path,String body) throws Exception {
        if (!"jup".equals(service) || !path.matches("/trigger/v2/orders/price/[a-fA-F0-9-]{36}")) throw new IOException();
        new JSONObject(body);
        return "https://api.jup.ag"+path;
    }

    static boolean pairing(String uri) {
        if (uri.length()>1024 || !uri.matches("wc:[a-f0-9]{64}@2\\?[a-zA-Z0-9_=&%.+-]+")) return false;
        java.util.Set<String> keys=new java.util.HashSet<>();
        for (String part:uri.substring(uri.indexOf('?')+1).split("&",-1)) {
            if (!part.matches("symKey=[a-f0-9]{64}|relay-protocol=irn|expiryTimestamp=[0-9]{10}|methods=[a-zA-Z0-9_%.-]*")
                    || !keys.add(part.split("=",2)[0])) return false;
        }
        return keys.contains("symKey") && keys.contains("relay-protocol");
    }

    static String walletLink(String target,String uri) throws IOException {
        if (!pairing(uri)) throw new IOException();
        String encoded=java.net.URLEncoder.encode(uri,"UTF-8");
        switch(target) {
            case "onekey": return "onekey-wallet://wc?uri="+encoded;
            case "onekeyAppLink": return "https://app.onekey.so/wc/connect/wc?uri="+encoded;
            case "keplr": return "keplrwallet://wcV2?"+encoded;
            case "wc": return uri;
            default: throw new IOException();
        }
    }

    static JSONObject configure(JSONObject previous,String update) throws Exception {
        JSONObject input=new JSONObject(update);
        String project=input.getString("project").trim();
        String key=input.optString("key",previous.optString("key",""));
        if (!project.matches("[a-f0-9]{32}|") || !key.matches("[a-zA-Z0-9._-]{0,512}")) throw new IOException();
        return new JSONObject().put("project",project).put("key",key);
    }

    static String configuration(JSONObject config,String builtin) throws Exception {
        String custom=config.optString("project","").trim();
        if (!custom.matches("[a-f0-9]{32}")) custom="";
        return new JSONObject().put("project",custom.isEmpty()?builtin:custom).put("custom",custom)
            .put("hasKey",!config.optString("key","").isEmpty()).toString();
    }

    static final class Failure extends IOException {
        final int status;
        final long retryAfterMs;
        Failure(int status,String header) {
            this.status=status;
            retryAfterMs=NodeReader.retryAfterMs(header,System.currentTimeMillis());
        }
    }

    static String request(String value,String key) throws Exception {
        if (value.length()>100000) throw new IOException();
        JSONObject query=new JSONObject(value);
        String service=query.getString("service"), path=query.getString("path");
        boolean post=query.has("body");
        String body=query.optString("body","");
        boolean patch=query.optBoolean("patch");
        if (patch && (!post || query.optString("token","").isEmpty())) throw new IOException();
        String url=patch?updateEndpoint(service,path,body):endpoint(service,path,post,body);
        HttpsURLConnection http=(HttpsURLConnection)new URL(url).openConnection();
        try {
            http.setConnectTimeout(12000);
            http.setReadTimeout(20000);
            http.setInstanceFollowRedirects(false);
            http.setUseCaches(false);
            http.setRequestProperty("Accept","application/json");
            if ("jup".equals(service)) {
                if (!key.isEmpty()) http.setRequestProperty("x-api-key",key);
                String jwt=query.optString("token","");
                if (!jwt.isEmpty()) {
                    if (!path.startsWith("/trigger/v2/") || !jwt.matches("[A-Za-z0-9._-]{16,4096}")) throw new IOException();
                    http.setRequestProperty("Authorization","Bearer "+jwt);
                }
            }
            if (post) {
                byte[] bytes=body.getBytes(UTF_8);
                http.setRequestMethod(patch?"PATCH":"POST");
                http.setDoOutput(true);
                // Streaming disables automatic replay of POST data.
                http.setFixedLengthStreamingMode(bytes.length);
                http.setRequestProperty("Content-Type","application/json");
                try(OutputStream out=http.getOutputStream()){ out.write(bytes); }
            }
            int status=http.getResponseCode();
            if (status<200 || status>=300) throw new Failure(status,http.getHeaderField("Retry-After"));
            return MainActivity.text(http.getInputStream(),4*1024*1024);
        } finally { http.disconnect(); }
    }
}
