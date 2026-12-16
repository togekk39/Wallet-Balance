package app.luma.wallet;

import org.json.*;

/** Encrypted by Vault. Only Android redelivery of the same active session
 * can use the private request. Finished records retain a diagnostic summary. */
final class SyncRecord {
    private SyncRecord() {}

    static String encode(String snapshot, String request) throws JSONException {
        JSONObject view = new JSONObject(snapshot);
        JSONObject plan = new JSONObject(view.getString("plan"));
        JSONArray jobs = plan.getJSONArray("jobs");
        for (int i=0; i<jobs.length(); i++) {
            JSONObject job = jobs.getJSONObject(i);
            for (String key : new String[]{"scope","endpoint","accounts","backups","activeHost","review"})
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
            for (String field : new String[]{"events","issueCount","added"})
                if (old.has(field)) job.put(field,old.get(field));
            if ("done".equals(old.optString("phase"))) {
                for (String field : new String[]{"phase","warnings","progress","balancesSaved","switches"})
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
