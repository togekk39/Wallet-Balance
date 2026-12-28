package app.luma.wallet;
import java.io.IOException;
import java.io.ByteArrayInputStream;
import static java.nio.charset.StandardCharsets.UTF_8;
import org.json.JSONObject;
public class TradingTest {
    interface Run { void check() throws Exception; }
    static String error(int status,String json) {
        return new Trading.Failure(status,null,new ByteArrayInputStream(json.getBytes(UTF_8))).getMessage();
    }
    static void deny(Run run) throws Exception {
        try {run.check();throw new AssertionError("Allowed an unexpected trading route");}
        catch(IOException ok) { /* expected */ }
    }
    public static void main(String[] args) throws Exception {
        String id="019f0530-36a7-77da-a38f-ed9414bb996b";
        String path="/trigger/v2/orders/price/"+id;
        String owner="osmo1twq36c866tdjhp4jgsayr0un5rn7adv4xwm0e7qs78te65pmynqqzwulk4";
        JSONObject old=new JSONObject().put("project","retired").put("key","only-for-test");
        String response=Trading.configuration(old);
        assert new JSONObject(response).getBoolean("hasKey") && !response.contains("only-for-test") && !response.contains("project");
        JSONObject saved=Trading.configure(old,"{}");
        assert saved.getString("key").equals("only-for-test") && !saved.has("project");
        JSONObject restored=Trading.configure(saved,"{\"key\":\"\"}");
        assert !new JSONObject(Trading.configuration(restored)).getBoolean("hasKey");
        deny(()->Trading.configure(saved,"{\"key\":\"bad header\"}"));
        assert new Trading.Failure(429,"7").retryAfterMs==7000;
        String miss="{\"requestId\":\"private\",\"error\":\"Failed to get quotes\"}";
        assert error(400,miss).equals("quote-unavailable");
        assert error(400,"{\"errorCode\":\"COULD_NOT_FIND_ANY_ROUTE\",\"error\":\"private\"}").equals("quote-unavailable");
        assert error(400,"{\"errorCode\":\"INVALID_AMOUNT\"}").equals("HTTP 400");
        assert error(429,miss).equals("HTTP 429");
        assert error(400,"{\"error\":\"Failed to get quotes: private\"}").equals("HTTP 400");
        assert error(400,"broken").equals("HTTP 400");
        assert error(400,miss+" ".repeat(4096)).equals("HTTP 400");
        deny(()->Trading.request(new JSONObject().put("service","jup").put("path","/trigger/v2/auth/challenge")
            .put("body","{}").toString(),""));
        String[] get={"/tokens/v2/search?query=SOL","/swap/v2/order?inputMint=SOL&amount=100",
            "/swap/v2/order?inputMint=USDC&amount=19213800&excludeRouters=metis%2Cdflow%2Cokx",
            "/trigger/v1/getTriggerOrders?user=123","/trigger/v2/vault","/trigger/v2/vault/register",
            "/trigger/v2/orders/history/dca?state=past","/trigger/v2/orders/history?state=active",
            "/recurring/v1/getRecurringOrders?recurringType=time"};
        for(String route:get) assert Trading.endpoint("jup",route,false,"").equals("https://api.jup.ag"+route);
        String[] post={"/swap/v2/execute","/trigger/v1/execute","/trigger/v1/createOrder","/trigger/v1/cancelOrder",
            "/trigger/v2/auth/challenge","/trigger/v2/auth/verify","/trigger/v2/auth/logout","/trigger/v2/auth/refresh",
            "/trigger/v2/deposit/craft","/trigger/v2/orders/price","/trigger/v2/orders/dca","/trigger/v2/orders/price/cancel/"+id,
            "/trigger/v2/orders/dca/confirm-cancel/"+id,"/recurring/v1/cancelOrder","/recurring/v1/execute"};
        for(String route:post) assert Trading.endpoint("jup",route,true,"{}").equals("https://api.jup.ag"+route);
        assert Trading.updateEndpoint("jup",path,"{}").endsWith(path);
        assert Trading.endpoint("osmosis-1","/cosmwasm/wasm/v1/contract/"+owner+"/smart/eyJkZW5vbXMiOnt9fQ==",false,"").startsWith("https://osmosis-rest.publicnode.com/");
        for(String chain:new String[]{"osmosis-1","noble-1","celestia","cosmoshub-4"}){
            for(String route:new String[]{"/cosmos/bank/v1beta1/spendable_balances/"+owner+"/by_denom?denom=ibc%2F498A",
                    "/cosmos/auth/v1beta1/accounts/"+owner,"/cosmos/base/tendermint/v1beta1/node_info",
                    "/ibc/core/channel/v1/channels/channel-141/ports/transfer"})
                assert Trading.endpoint(chain,route,false,"").endsWith(route);
            assert Trading.endpoint(chain,"/cosmos/tx/v1beta1/simulate",true,"{}").endsWith("/simulate");
            assert Trading.endpoint(chain,"/cosmos/tx/v1beta1/txs",true,"{}").endsWith("/txs");
        }
        assert Trading.endpoint("sqs","/pools/canonical-orderbooks",false,"").startsWith("https://sqs.osmosis.zone/");
        assert Trading.endpoint("solana","/",true,"{\"method\":\"getAccountInfo\"}").startsWith("https://api.mainnet-beta.solana.com/");
        for(String route:new String[]{"//example.com","/trigger/v2/auth/verify","/trigger/v2/vault/../admin",
                "/swap/v2/order?x=1%0d%0a","/swap/v2/order#bad","/untrusted","/trigger/v2/orders/dca/cancel/"+id})
            deny(()->Trading.endpoint("jup",route,false,""));
        deny(()->Trading.endpoint("solana","/",true,"{\"method\":\"sendTransaction\"}"));
        deny(()->Trading.endpoint("sqs","/router/quote",true,"{}"));
        deny(()->Trading.endpoint("attacker","/cosmos/tx/v1beta1/txs",true,"{}"));
        deny(()->Trading.updateEndpoint("sqs",path,"{}"));
        deny(()->Trading.updateEndpoint("jup","/trigger/v2/orders/dca/"+id,"{}"));
        assert Trading.endpoint("solana","/",true,"{\"method\":\"simulateTransaction\"}").startsWith("https://api.mainnet-beta.solana.com/");
        System.out.println("PASS: trading allowlists, Retry-After, legacy and reset Jupiter settings");
    }
}
