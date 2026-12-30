package app.luma.wallet;

import java.io.IOException;
import java.util.*;
import okhttp3.WebSocket;
import org.json.*;

/** CometBFT uses the subscription request id for both the initial reply
 * and subsequent events. Only the exact filters we sent can trigger reads. */
final class CosmosBalanceSocket extends BalanceSocket {
    // WebView has no network access. Expose these exact native targets for
    // consent and for the worker to invalidate grants after a node change.
    static String defaultEndpoint(String chain) {
        if ("tia".equals(chain)) return "wss://celestia-rpc.polkachu.com/websocket";
        if ("sei".equals(chain)) return "wss://rpc.sei-apis.com/websocket";
        if ("osmosis".equals(chain)) return "wss://rpc.osmosis.zone/websocket";
        return "";
    }

    private final String network;
    private final List<String> queries=new ArrayList<>();
    private final Set<Long> replies=new HashSet<>();

    CosmosBalanceSocket(JSONObject profile,String chain,String expected,String endpoint,Events events) throws Exception {
        super(profile,chain,expected,Objects.requireNonNull(endpoint),events);
        String prefix;
        switch (chain) {
            case "tia": network="celestia"; prefix="celestia1"; break;
            case "sei": network="pacific-1"; prefix="sei1"; break;
            case "osmosis": network="osmosis-1"; prefix="osmo1"; break;
            default: throw new IOException();
        }
        JSONArray owners=scope.getJSONArray(2);
        for (int i=0;i<owners.length();i++) {
            String owner=owners.getString(i);
            if (!owner.startsWith(prefix) || !owner.matches("[a-z0-9]{30,96}")) throw new IOException();
            filter("message.sender",owner);
            filter("coin_received.receiver",owner);
            filter("coin_spent.spender",owner);
            if (chain.equals("sei")) {
                filter("wei_received.receiver",owner);
                filter("wei_spent.spender",owner);
            }
        }
    }

    private void filter(String field,String owner) {
        queries.add("tm.event='Tx' AND "+field+"='"+owner+"'");
    }
    private void request(WebSocket ws,String method,JSONObject params) throws IOException,JSONException {
        send(ws,new JSONObject().put("jsonrpc","2.0").put("id",sent+1)
            .put("method",method).put("params",params).toString());
    }
    @Override void start(WebSocket ws) throws IOException,JSONException {
        request(ws,"status",new JSONObject());
    }
    @Override void result(WebSocket ws,long id,Object value) throws IOException,JSONException {
        if (!(value instanceof JSONObject)) throw new IOException();
        JSONObject result=(JSONObject)value;
        if (id==1) {
            if (sent!=1) throw new IOException();
            if (!network.equals(result.getJSONObject("node_info").opt("network"))) {
                fail("CHAIN",0);
                return;
            }
            JSONObject sync=result.optJSONObject("sync_info");
            if (sync!=null && sync.optBoolean("catching_up")) { fail("SYNCING",0); return; }
            for (String query:queries) request(ws,"subscribe",new JSONObject().put("query",query));
            emit("sent");
        } else if (result.length()==0) {
            if (!replies.add(id)) throw new IOException();
            if (replies.size()==queries.size()) emit("ready");
        } else {
            String query=queries.get((int)id-2);
            if (!query.equals(result.opt("query")) || result.optJSONObject("data")==null) throw new IOException();
            // Sender actions may also change stake, unbondings or orders.
            // Ignore all event amounts. A full snapshot follows the last ack.
            if (replies.size()==queries.size()) emit(query.contains("message.sender=")?"activity":"bank");
        }
    }
    @Override void notification(String method,JSONObject params) throws IOException { throw new IOException(); }
}
