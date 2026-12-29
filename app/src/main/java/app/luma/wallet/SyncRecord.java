package app.luma.wallet;

import org.json.*;

/** Encrypted by Vault. Only Android redelivery of the same active session
 * can use the private request. Finished records retain a diagnostic summary. */
final class SyncRecord {
    private SyncRecord() {}

    static final class Receipt {
        final String endpoint,signature;
        final long slot,until;
        Receipt(String endpoint,String signature,long slot,long until) {
            this.endpoint=endpoint;
            this.signature=signature;
            this.slot=slot;
            this.until=until;
        }
    }

    // Read the signature only from the encrypted queue. It is never added to
    // a service intent, bridge request, status report or diagnostic record.
    static Receipt recentReceipt(String plan,String profile,long now) throws JSONException {
        JSONArray jobs=new JSONObject(plan).getJSONArray("jobs");
        for (int i=0;i<jobs.length();i++) {
            JSONObject job=jobs.getJSONObject(i);
            if (!"solana".equals(job.opt("chain")) || !Boolean.TRUE.equals(job.opt("tx"))) continue;
            long at=job.optLong("tradeAt"),slot=job.optLong("minContextSlot");
            if (at<=0 || at>now || now-at>=15000 || slot<=0) continue;
            String endpoint=job.getString("endpoint");
            JSONArray grant=new JSONArray(job.getString("scope"));
            if (!"solana".equals(grant.opt(0)) || !endpoint.equals(grant.opt(1)) ||
                !Boolean.TRUE.equals(grant.opt(4))) continue;
            JSONObject sync=new JSONObject(profile).optJSONObject("sync");
            if (sync==null) return null;
            JSONArray owners=grant.getJSONArray(2);
            for (int j=0;j<owners.length();j++) {
                JSONObject state=sync.optJSONObject(owners.getString(j));
                JSONArray items=state==null?null:state.optJSONArray("pending");
                if (items==null) continue;
                for (int k=0;k<items.length();k++) {
                    JSONObject item=items.getJSONObject(k);
                    if (!Boolean.TRUE.equals(item.opt("receipt")) || item.optLong("slot")!=slot) continue;
                    String signature=item.optString("signature");
                    if (signature.matches("[1-9A-HJ-NP-Za-km-z]{64,88}"))
                        return new Receipt(endpoint,signature,slot,at+15000);
                }
            }
        }
        return null;
    }

    // Scope is the private, versioned tuple checked again by the sync
    // worker. A balance-only session may not send any address to SQS.
    static java.util.Set<String> orderOwners(String plan) throws JSONException {
        java.util.Set<String> owners=new java.util.HashSet<>();
        JSONArray jobs=new JSONObject(plan).getJSONArray("jobs");
        for (int i=0;i<jobs.length();i++) {
            JSONObject job=jobs.getJSONObject(i);
            if (!"osmosis".equals(job.getString("chain")) || !job.optBoolean("orders")) continue;
            JSONArray scope=new JSONArray(job.getString("scope"));
            if (scope.length()!=8 || !"osmosis".equals(scope.getString(0)) ||
                !job.getString("endpoint").equals(scope.getString(1)) ||
                !"osmosis-orders-v1".equals(scope.getString(6)) || !scope.getBoolean(7))
                throw new JSONException("Invalid order scope");
            JSONArray list=scope.getJSONArray(2);
            for (int j=0;j<list.length();j++) owners.add(list.getString(j));
        }
        return owners;
    }

    // A null endpoint denotes the optional Blockscout host. RPC-only grants
    // cannot authorize it, even for an address watched on both networks.
    static java.util.Set<String> evmOwners(String plan) throws JSONException {
        return evmOwners(plan,null);
    }

    static java.util.Set<String> evmOwners(String plan,String endpoint) throws JSONException {
        return evmOwners(plan,endpoint,false);
    }

    static java.util.Set<String> evmOwners(String plan,String endpoint,boolean transfers) throws JSONException {
        java.util.Set<String> owners=new java.util.HashSet<>();
        JSONArray jobs=new JSONObject(plan).getJSONArray("jobs");
        for (int i=0;i<jobs.length();i++) {
            JSONObject job=jobs.getJSONObject(i);
            if (!Boolean.TRUE.equals(job.opt("discoverTokens"))) continue;
            if (transfers&&!Boolean.TRUE.equals(job.opt("watchResume"))) continue;
            String chain=job.getString("chain");
            boolean blockscout=Boolean.TRUE.equals(job.opt("blockscout"));
            JSONArray scope=new JSONArray(job.getString("scope"));
            if (!("ethereum".equals(chain) || "arbitrum".equals(chain)) ||
                scope.length()!=9 || !chain.equals(scope.getString(0)) ||
                !job.getString("endpoint").equals(scope.getString(1)) ||
                !"erc20-rpc-v1".equals(scope.getString(6)) || !Boolean.TRUE.equals(scope.get(7)) ||
                !Boolean.valueOf(blockscout).equals(scope.get(8)))
                throw new JSONException("Invalid ERC-20 scope");
            if (endpoint==null ? !blockscout : !endpoint.equals(job.getString("endpoint"))) continue;
            JSONArray list=scope.getJSONArray(2);
            for (int j=0;j<list.length();j++)
                owners.add(chain+":"+list.getString(j).toLowerCase(java.util.Locale.ROOT));
        }
        return owners;
    }

    static String encode(String snapshot, String request) throws JSONException {
        JSONObject view = new JSONObject(snapshot);
        JSONObject plan = new JSONObject(view.getString("plan"));
        JSONArray jobs = plan.getJSONArray("jobs");
        for (int i=0; i<jobs.length(); i++) {
            JSONObject job = jobs.getJSONObject(i);
            for (String key : new String[]{"scope","endpoint","accounts","backups","activeHost","review",
                    "tradeAt","minContextSlot","tradeSignatures","watchUsage","watchSlot",
                    "watchBlock","watchResume","watchContracts"})
                job.remove(key);
        }
        view.put("plan",plan.toString());
        JSONObject record = new JSONObject().put("summary",view);
        if (!view.optBoolean("finished") && !view.optBoolean("paused"))
            record.put("request",request);
        return record.toString();
    }

    static String authorizedRequest(JSONObject record, String id) throws JSONException {
        JSONObject view = record.getJSONObject("summary");
        if (id == null || !id.equals(view.getString("id")) || view.getBoolean("finished")
                || view.getBoolean("paused")) throw new JSONException("Inactive session");
        return record.getString("request");
    }

    // Take credentials and scope only from the original request. The worker
    // validates them again against the latest encrypted wallet configuration.
    static String resume(String request, String progress) throws JSONException {
        JSONObject plan = new JSONObject(request);
        JSONArray jobs = plan.getJSONArray("jobs");
        JSONArray previous = new JSONObject(progress).getJSONArray("jobs");
        if (jobs.length()!=previous.length()) throw new JSONException("Changed plan");
        for (int i=0; i<jobs.length(); i++) {
            JSONObject job = jobs.getJSONObject(i), old = previous.getJSONObject(i);
            if (!job.getString("chain").equals(old.getString("chain"))) throw new JSONException("Changed chain");
            // An interrupted chain reopens its latest encrypted cursors. Never
            // infer "balancesSaved" without the corresponding token accounts.
            for (String field : new String[]{"events","issueCount","added","usage"})
                if (old.has(field)) job.put(field,old.get(field));
            if ("done".equals(old.optString("phase"))) {
                for (String field : new String[]{"phase","warnings","progress","balancesSaved","switches","needsApproval","source"})
                    if (old.has(field)) job.put(field,old.get(field));
            }
        }
        return plan.toString();
    }

    static boolean incomplete(String plan) {
        try {
            JSONArray jobs = new JSONObject(plan).getJSONArray("jobs");
            for (int i=0; i<jobs.length(); i++) {
                if (!"done".equals(jobs.getJSONObject(i).optString("phase"))) return true;
            }
            return false;
        } catch (JSONException ignored) { return true; }
    }
}
