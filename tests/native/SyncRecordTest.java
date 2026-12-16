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
        JSONArray jobs=new JSONArray();
        for (String chain : new String[]{"solana","ethereum"}) {
            jobs.put(new JSONObject().put("chain",chain).put("phase","queued")
                .put("endpoint","PRIVATE_URL").put("backups",new JSONArray().put("PRIVATE_KEY"))
                .put("review",new JSONObject().put("signature","PRIVATE_SIGNATURE").put("mint","PRIVATE_MINT"))
                .put("scope","PRIVATE_SCOPE").put("accounts",new JSONObject().put("PRIVATE_WALLET",true)));
        }
        JSONObject plan=new JSONObject().put("jobs",jobs);
        String original=plan.toString();
        jobs.getJSONObject(0).put("phase","transactions").put("balancesSaved",true)
            .put("events",new JSONArray().put(new JSONObject().put("kind","quota").put("code",429)))
            .put("activeHost","PRIVATE_HOST").put("scope","changed");
        jobs.getJSONObject(1).put("phase","done");
        JSONObject snapshot=new JSONObject().put("id","id1").put("plan",plan.toString())
            .put("finished",false).put("paused",false);
        JSONObject active=new JSONObject(SyncRecord.encode(snapshot.toString(),original));
        assert !active.getJSONObject("summary").toString().contains("PRIVATE");
        rejected(active,"id2");
        assert SyncRecord.authorizedRequest(active,"id1").equals(original);
        String next=SyncRecord.resume(original,active.getJSONObject("summary").getString("plan"));
        JSONArray after=new JSONObject(next).getJSONArray("jobs");
        assert after.getJSONObject(0).getString("scope").equals("PRIVATE_SCOPE");
        assert !after.getJSONObject(0).optBoolean("balancesSaved");
        assert after.getJSONObject(0).getJSONArray("events").length()==1;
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
}
