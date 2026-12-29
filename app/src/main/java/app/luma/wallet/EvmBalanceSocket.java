package app.luma.wallet;

import java.io.IOException;
import java.util.*;
import okhttp3.WebSocket;
import org.json.*;

/** Only send wallet filters after this connection has proved its chain ID.
 * A Transfer is a reason to read balanceOf, never a credit or debit. */
final class EvmBalanceSocket extends BalanceSocket {
    private final String chainId;
    private final boolean discovery;
    private final Set<String> owners=new LinkedHashSet<>(),contracts=new LinkedHashSet<>();
    private final Map<String,Integer> subscriptions=new HashMap<>();
    private final Set<Long> replied=new HashSet<>();

    EvmBalanceSocket(JSONObject profile,String chain,String expected,Events events) throws Exception {
        super(profile,chain,expected,events);
        if (!chain.equals("ethereum") && !chain.equals("arbitrum")) throw new IOException();
        chainId=chain.equals("ethereum")?"0x1":"0xa4b1";
        discovery=Boolean.TRUE.equals(profile.getJSONObject("approvals").getJSONObject(chain).opt("discoverTokens"));
        if (scope.length()!=(discovery?9:8) || !Boolean.valueOf(discovery).equals(scope.opt(7)) ||
            !(discovery?"erc20-rpc-v1":"erc20-index-v1").equals(scope.opt(6))) throw new IOException();
        addresses(scope.getJSONArray(2),owners);
        if (!discovery) {
            addresses(scope.getJSONArray(3),contracts);
            if (contracts.isEmpty()) throw new IOException();
        }
    }
    private static void addresses(JSONArray list,Set<String> out) throws JSONException,IOException {
        for (int i=0;i<list.length();i++) {
            String address=list.getString(i).toLowerCase(Locale.ROOT);
            if (!address.matches("0x[0-9a-f]{40}")) throw new IOException();
            out.add(address);
        }
    }
    @Override void start(WebSocket ws) throws JSONException,IOException {
        send(ws,new JSONObject().put("jsonrpc","2.0").put("id",1).put("method","eth_chainId")
            .put("params",new JSONArray()).toString());
    }
    @Override void result(WebSocket ws,long id,Object value) throws JSONException,IOException {
        if (!replied.add(id) || !(value instanceof String)) throw new IOException();
        if (id==1) {
            if (!chainId.equalsIgnoreCase((String)value)) { fail("CHAIN",0); return; }
            for (int direction=1;direction<=2;direction++) {
                JSONObject filter=NodeReader.transferFilter(owners,direction==2);
                if (!discovery) filter.put("address",new JSONArray(contracts));
                send(ws,new JSONObject().put("jsonrpc","2.0").put("id",direction+1)
                    .put("method","eth_subscribe").put("params",new JSONArray().put("logs").put(filter)).toString());
            }
            emit("sent");
        } else {
            String subscription=(String)value;
            if (!subscription.matches("0x[0-9a-fA-F]{1,128}") ||
                subscriptions.put(subscription,(int)id-1)!=null) throw new IOException();
            if (subscriptions.size()==2) emit("ready");
        }
    }
    @Override void notification(String method,JSONObject params) throws JSONException,IOException {
        Integer direction=subscriptions.get(params.opt("subscription"));
        if (!"eth_subscription".equals(method) || direction==null) throw new IOException();
        JSONObject log=params.getJSONObject("result");
        JSONArray topics=log.getJSONArray("topics");
        // ERC-721 shares the event signature but has an indexed token ID.
        if (topics.length()!=3 || !NodeReader.TRANSFER.equalsIgnoreCase(topics.optString(0)) ||
            !log.optString("data").matches("0x[0-9a-fA-F]{64}")) return;
        for (int i=1;i<=2;i++) {
            String word=topics.getString(i).toLowerCase(Locale.ROOT);
            if (!word.matches("0x0{24}[a-f0-9]{40}")) return;
            if (i==direction && !owners.contains("0x"+word.substring(26))) return;
        }
        String contract=log.getString("address").toLowerCase(Locale.ROOT);
        if (!contract.matches("0x[0-9a-f]{40}") || (!discovery && !contracts.contains(contract))) return;
        String block=log.getString("blockNumber");
        if (!block.matches("0x[0-9a-fA-F]{1,13}")) throw new IOException();
        // A removed log after a reorg also invalidates the current amount.
        long height=log.optBoolean("removed")?0:Long.parseLong(block.substring(2),16);
        events.emit("erc20",height,sent,"",0,contract);
    }
}
