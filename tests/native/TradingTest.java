package app.luma.wallet;
import java.io.IOException;
import org.json.JSONObject;
public class TradingTest {
    interface Run { void check() throws Exception; }
    static void deny(Run run) throws Exception {
        try {run.check();throw new AssertionError("Allowed an unexpected trading route");}
        catch(IOException ok) { /* expected */ }
    }
    public static void main(String[] args) throws Exception {
        String id="019f0530-36a7-77da-a38f-ed9414bb996b";
        String path="/trigger/v2/orders/price/"+id;
        String owner="osmo1twq36c866tdjhp4jgsayr0un5rn7adv4xwm0e7qs78te65pmynqqzwulk4";
        String pair="wc:"+new String(new char[64]).replace('\0','0')+"@2?expiryTimestamp=1797462994&relay-protocol=irn&symKey="+new String(new char[64]).replace('\0','a');
        assert Trading.pairing(pair);
        String withMethods=pair.replace("relay-protocol","methods=wc_sessionPropose%2Cwc_authRequest&relay-protocol");
        String link=Trading.walletLink("onekey",withMethods);
        assert link.startsWith("onekey-wallet://wc?uri=wc%3A") && link.contains("%252C");
        assert java.net.URLDecoder.decode(link.substring(link.indexOf('=')+1),"UTF-8").equals(withMethods);
        assert Trading.walletLink("onekeyAppLink",pair).startsWith("https://app.onekey.so/wc/connect/wc?uri=wc%3A");
        assert Trading.walletLink("gem",withMethods).equals(withMethods);
        deny(()->Trading.walletLink("gem",pair+"#Intent;scheme=https;end"));
        deny(()->Trading.walletLink("gem","https://gemwallet.com/?uri="+pair));
        deny(()->Trading.walletLink("wc",pair));
        deny(()->Trading.walletLink("keplr",pair));
        deny(()->Trading.walletLink("browser",pair));
        deny(()->Trading.walletLink("onekey",pair+"&redirect=https%3A%2F%2Fexample.com"));
        deny(()->Trading.walletLink("onekey",pair+"&relay-protocol=irn"));
        deny(()->Trading.walletLink("onekey","wc%3A"+pair));
        // In-memory unit fixtures only. These values never reach a build or the SDK.
        String builtin="resource-placeholder";
        for(String stored:new String[]{"{}","{\"project\":\"\"}","{\"project\":\"  \"}"}){
            JSONObject state=new JSONObject(Trading.configuration(new JSONObject(stored),builtin));
            assert state.getString("project").equals(builtin) && state.getString("custom").isEmpty();
        }
        String custom=String.join("",java.util.Collections.nCopies(32,"0"));
        JSONObject saved=Trading.configure(new JSONObject(),new JSONObject().put("project",custom).put("key","only-for-test").toString());
        String response=Trading.configuration(saved,builtin);
        assert new JSONObject(response).getString("project").equals(custom) && !response.contains("only-for-test");
        JSONObject restored=Trading.configure(saved,"{\"project\":\"\",\"key\":\"\"}");
        assert new JSONObject(Trading.configuration(restored,builtin)).getString("project").equals(builtin);
        assert !new JSONObject(Trading.configuration(restored,"")).getBoolean("hasKey");
        assert new JSONObject(Trading.configuration(restored,"")).getString("project").isEmpty();
        deny(()->Trading.configure(saved,"{\"project\":\"malformed\"}"));
        assert new Trading.Failure(429,"7").retryAfterMs==7000;
        assert !Trading.pairing("https://example.com/"+pair);
        assert !Trading.pairing(pair+"#Intent;end");
        assert !Trading.pairing(pair.replace("symKey","other"));
        String[] get={"/tokens/v2/search?query=SOL","/swap/v2/order?inputMint=SOL&amount=100",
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
        System.out.println("PASS: trading allowlists, wallet links, Retry-After, fresh/legacy/custom/reset connection settings");
    }
}
