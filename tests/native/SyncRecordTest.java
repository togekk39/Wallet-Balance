package app.luma.wallet;

import org.json.*;

final class SyncRecordTest {
    private static void rejected(JSONObject record, String id) throws Exception {
        try {
            SyncRecord.authorizedRequest(record,id);
            throw new AssertionError("unexpected restore");
        } catch (JSONException expected) { }
    }
    public static void main(String[] args) throws Exception {
        receiptGrant();
        String osmo="osmo1"+"q".repeat(38),endpoint="https://osmo.test/";
        JSONArray scope=new JSONArray().put("osmosis").put(endpoint).put(new JSONArray().put(osmo))
            .put(new JSONArray()).put(false).put(false).put("osmosis-orders-v1").put(true);
        JSONObject osm=new JSONObject().put("chain","osmosis").put("endpoint",endpoint)
            .put("orders",false).put("scope",scope.toString());
        JSONObject planOsm=new JSONObject().put("jobs",new JSONArray().put(osm));
        assert SyncRecord.orderOwners(planOsm.toString()).isEmpty();
        osm.put("orders",true);
        assert SyncRecord.orderOwners(planOsm.toString()).equals(java.util.Collections.singleton(osmo));
        for(String bad:new String[]{scope.toString().replace("osmo.test","other.test"),
            scope.toString().replace("orders-v1","orders-v2"), scope.put(7,false).toString(), "[]"}){
            osm.put("scope",bad);
            try { SyncRecord.orderOwners(planOsm.toString()); throw new AssertionError(); }
            catch(JSONException expected){}
        }
        String ownerEvm="0x"+"Ab".repeat(20);
        JSONArray tokenScope=new JSONArray().put("ethereum").put(endpoint).put(new JSONArray().put(ownerEvm))
            .put(new JSONArray()).put(false).put(false).put("erc20-rpc-v1").put(true).put(false);
        JSONObject evm=new JSONObject().put("chain","ethereum").put("endpoint",endpoint)
            .put("discoverTokens",false).put("scope",tokenScope.toString());
        JSONObject planEvm=new JSONObject().put("jobs",new JSONArray().put(evm));
        assert SyncRecord.evmOwners(planEvm.toString()).isEmpty();
        evm.put("discoverTokens",true);
        assert SyncRecord.evmOwners(planEvm.toString()).isEmpty();
        assert SyncRecord.evmOwners(planEvm.toString(),endpoint).equals(java.util.Collections.singleton("ethereum:"+ownerEvm.toLowerCase()));
        assert SyncRecord.evmOwners(planEvm.toString(),endpoint,true).isEmpty();
        evm.put("watchResume",true);
        assert SyncRecord.evmOwners(planEvm.toString(),endpoint,true).equals(SyncRecord.evmOwners(planEvm.toString(),endpoint));
        evm.remove("watchResume");
        evm.put("blockscout",true);
        try { SyncRecord.evmOwners(planEvm.toString()); throw new AssertionError(); }
        catch(JSONException expected){}
        evm.put("scope",tokenScope.put(8,true).toString());
        assert SyncRecord.evmOwners(planEvm.toString()).equals(java.util.Collections.singleton("ethereum:"+ownerEvm.toLowerCase()));
        assert SyncRecord.evmOwners(planEvm.toString(),endpoint).equals(SyncRecord.evmOwners(planEvm.toString()));
        assert SyncRecord.evmOwners(planEvm.toString(),"https://other.test").isEmpty();
        for(String bad:new String[]{tokenScope.toString().replace("ethereum","arbitrum"),
            tokenScope.toString().replace("osmo.test","other.test"),tokenScope.toString().replace("rpc-v1","index-v2"),
            tokenScope.put(8,"true").toString(),tokenScope.put(8,true).toString().replace("true,true]","true]"),
            tokenScope.put(7,false).toString(),"[]"}){
            evm.put("scope",bad);
            try { SyncRecord.evmOwners(planEvm.toString()); throw new AssertionError(); }
            catch(JSONException expected){}
        }
        evm.put("scope",tokenScope.put(7,true).toString());
        JSONObject arb=new JSONObject(evm.toString().replace("ethereum","arbitrum").replace("osmo.test","arb.test"))
            .put("blockscout",false);
        arb.put("scope",new JSONArray(arb.getString("scope")).put(8,false).toString());
        planEvm.getJSONArray("jobs").put(arb);
        assert SyncRecord.evmOwners(planEvm.toString()).equals(java.util.Collections.singleton("ethereum:"+ownerEvm.toLowerCase()));
        assert SyncRecord.evmOwners(planEvm.toString(),"https://arb.test/").equals(java.util.Collections.singleton("arbitrum:"+ownerEvm.toLowerCase()));
        JSONArray jobs=new JSONArray();
        for (String chain : new String[]{"solana","ethereum"}) {
            jobs.put(new JSONObject().put("chain",chain).put("phase","queued")
                .put("endpoint","PRIVATE_URL").put("backups",new JSONArray().put("PRIVATE_KEY"))
                .put("review",new JSONObject().put("signature","PRIVATE_SIGNATURE").put("mint","PRIVATE_MINT"))
                .put("scope","PRIVATE_SCOPE").put("accounts",new JSONObject().put("PRIVATE_WALLET",true)));
        }
        jobs.getJSONObject(0).put("tradeAt",1680000000123L).put("minContextSlot",9001)
            .put("tradeSignatures",new JSONArray().put("PRIVATE_TRADE"));
        jobs.getJSONObject(1).put("watchBlock",100).put("watchResume",true)
            .put("watchContracts",new JSONArray().put("PRIVATE_CONTRACT"));
        JSONObject plan=new JSONObject().put("jobs",jobs);
        String original=plan.toString();
        jobs.getJSONObject(0).put("phase","transactions").put("balancesSaved",true)
            .put("events",new JSONArray().put(new JSONObject().put("kind","quota").put("code",429)))
            .put("usage",new JSONObject().put("requests",12).put("retries",2).put("today",19)
                .put("WSS",1).put("HTTPS",11).put("fallback","TIMEOUT"))
            .put("activeHost","PRIVATE_HOST").put("scope","changed");
        jobs.getJSONObject(1).put("phase","done");
        JSONObject snapshot=new JSONObject().put("id","id1").put("plan",plan.toString())
            .put("finished",false).put("paused",false);
        JSONObject active=new JSONObject(SyncRecord.encode(snapshot.toString(),original));
        assert !active.getJSONObject("summary").toString().contains("PRIVATE");
        String summary=active.getJSONObject("summary").getString("plan");
        assert !summary.contains("tradeAt") && !summary.contains("minContextSlot");
        rejected(active,"id2");
        assert SyncRecord.authorizedRequest(active,"id1").equals(original);
        String next=SyncRecord.resume(original,active.getJSONObject("summary").getString("plan"));
        JSONArray after=new JSONObject(next).getJSONArray("jobs");
        assert after.getJSONObject(0).getString("scope").equals("PRIVATE_SCOPE");
        assert after.getJSONObject(0).getInt("minContextSlot")==9001;
        assert after.getJSONObject(0).getLong("tradeAt")==1680000000123L;
        assert after.getJSONObject(0).getJSONArray("tradeSignatures").getString(0).equals("PRIVATE_TRADE");
        assert !after.getJSONObject(0).optBoolean("balancesSaved");
        assert after.getJSONObject(0).getJSONArray("events").length()==1;
        JSONObject usage=after.getJSONObject(0).getJSONObject("usage");
        assert usage.getInt("requests")==12 && usage.getInt("retries")==2 && usage.getInt("today")==19;
        assert usage.getInt("WSS")==1 && usage.getInt("HTTPS")==11 && usage.getString("fallback").equals("TIMEOUT");
        assert after.getJSONObject(1).getString("phase").equals("done");
        assert SyncRecord.incomplete(next);
        for(String flag:new String[]{"finished","paused"}){
            snapshot.put(flag,true);
            JSONObject result=new JSONObject(SyncRecord.encode(snapshot.toString(),original));
            rejected(result,"id1");
            assert !result.has("request") && !result.toString().contains("PRIVATE");
            snapshot.put(flag,false);
        }
        jobs.getJSONObject(0).put("phase","done");
        assert !SyncRecord.incomplete(plan.toString());
        System.out.println("SyncRecord privacy and recovery passed");
    }
    private static void receiptGrant() throws Exception {
        String node="https://sol.test/private",account="A".repeat(44),signature="B".repeat(88);
        JSONArray scope=new JSONArray().put("solana").put(node).put(new JSONArray().put(account))
            .put(new JSONArray()).put(true).put(false);
        JSONObject job=new JSONObject().put("chain","solana").put("endpoint",node).put("scope",scope.toString())
            .put("tx",true).put("minContextSlot",123).put("tradeAt",10000);
        JSONObject plan=new JSONObject().put("jobs",new JSONArray().put(job));
        JSONObject item=new JSONObject().put("slot",123).put("signature",signature).put("receipt",true);
        JSONObject state=new JSONObject().put("pending",new JSONArray().put(item));
        JSONObject profile=new JSONObject().put("sync",new JSONObject().put(account,state));
        String request=plan.toString(),data=profile.toString();
        SyncRecord.Receipt found=SyncRecord.recentReceipt(request,data,20000);
        assert found.signature.equals(signature) && found.slot==123 && found.endpoint.equals(node) && found.until==25000;
        assert SyncRecord.recentReceipt(request,data,25000)==null;
        assert SyncRecord.recentReceipt(request,data,9999)==null;
        for (String bad:new String[]{data.replace(signature,"x"),data.replace(account,"not-watched"),
            data.replace("123","456"),data.replace("true","false")})
            assert SyncRecord.recentReceipt(request,bad,20000)==null;
        job.put("tx",false);
        assert SyncRecord.recentReceipt(plan.toString(),data,20000)==null;
        job.put("tx",true).put("scope",scope.put(4,false).toString());
        assert SyncRecord.recentReceipt(plan.toString(),data,20000)==null;
        job.put("scope",scope.put(4,true).toString()).put("endpoint","https://elsewhere.test/");
        assert SyncRecord.recentReceipt(plan.toString(),data,20000)==null;
    }
}
