package app.luma.wallet;

import org.json.*;

final class SyncProgressTest {
    private static SyncProgress read(JSONArray jobs, boolean paused, long now) throws Exception {
        return new SyncProgress(new JSONObject().put("jobs",jobs).toString(),paused,now);
    }
    static JSONObject job(String chain, String phase) throws Exception {
        return new JSONObject().put("chain",chain).put("phase",phase)
            .put("endpoint","https://private.invalid/PRIVATE_KEY").put("error","PRIVATE_DATA");
    }
    public static void main(String[] args) throws Exception {
        JSONObject orders=job("osmosis","balances").put("progress",new JSONObject()
            .put("current",5).put("total",6).put("stage","orders"));
        SyncProgress.Row progress=read(new JSONArray().put(orders),false,0).active;
        assert progress.title.contains("掛單 5/6") && progress.detail.contains("待領成交");
        JSONObject sol = job("solana","transactions")
            .put("backups",new JSONArray().put("https://private.invalid/PRIVATE_KEY"));
        JSONArray jobs = new JSONArray().put(job("ethereum","done")).put(job("sei","queued"))
            .put(job("ux","failed")).put(sol).put(job("arbitrum","paused"))
            .put(job("tia","partial")).put(job("osmosis","balances"));
        SyncProgress view = read(jobs,false,0);
        assert view.rows.size() == 7;
        assert view.rows.get(0).value == view.rows.get(0).max;
        assert view.rows.get(1).value == 0 && !view.rows.get(1).indeterminate;
        assert view.rows.get(2).label.equals("未完成");
        assert view.active.name.equals("Solana") && view.active.indeterminate;
        JSONObject p = new JSONObject().put("current",13).put("total",42).put("more",true);
        sol.put("progress",p);
        SyncProgress.Row row = read(jobs,false,0).active;
        assert row.max == 42 && row.value == 13 && !row.indeterminate;
        assert row.title.contains("13/42+") && row.compact.equals("Solana 13/42+");
        p.put("current",42);
        assert read(jobs,false,0).active.indeterminate;
        p.put("current",13).put("more",false);
        sol.put("wait",new JSONObject().put("status",429).put("until",13501)).put("nodeIndex",1);
        assert read(jobs,false,0).active.name.equals("Osmosis");
        JSONArray single = new JSONArray().put(sol);
        row = read(single,false,10000).active;
        assert row.detail.contains("4 秒") && row.detail.contains("備援 1") && row.label.contains("429");
        assert row.value == 13 && row.max == 42;
        sol.put("nodeIndex",0);
        row = read(single,false,11000).active;
        assert row.detail.contains("3 秒") && row.detail.contains("主節點");
        assert read(single,true,11000).active.title.contains("暫停");
        sol.getJSONObject("wait").put("status","history");
        row = read(single,false,11000).active;
        assert row.detail.contains("交易清單") && row.detail.contains("3 秒後接續同一頁");
        assert row.label.equals("續查 3秒") && row.value == 13 && row.max == 42;
        sol.getJSONObject("wait").put("status","details").put("pending",29);
        row = read(single,false,11000).active;
        assert row.detail.contains("待補 29 筆明細") && row.detail.contains("3 秒後自動補查");
        sol.remove("wait");
        sol.put("switches",5).put("events",new JSONArray().put(new JSONObject().put("kind","quota")));
        assert read(single,false,0).active.detail.contains("429 限流 · 已切換 5 次");
        sol.put("deferred",2);
        assert read(single,false,0).active.detail.contains("稍後補查 2 筆");
        sol.put("repairing",true);
        assert read(single,false,0).active.title.contains("補查明細 13/42");
        sol.put("phase","partial");
        assert read(single,false,0).active.label.equals("待補 29 筆");
        sol.put("chain","PRIVATE_ADDRESS").put("phase","PRIVATE_PHASE");
        for (SyncProgress.Row line : read(jobs,false,0).rows) {
            assert !(line.name + line.title + line.compact + line.detail + line.label).contains("PRIVATE");
        }
        assert new SyncProgress("{",false,0).active != null;
        JSONObject denied=job("solana","failed").put("error",new JSONObject().put("status",403).put("message","PRIVATE"));
        String failed=new JSONObject().put("jobs",new JSONArray().put(denied)).toString();
        assert SyncProgress.failure("",failed).contains("HTTP 403");
        assert !SyncProgress.failure("",failed).contains("PRIVATE");
        assert SyncProgress.failure("timeout",failed).contains("時限");
        System.out.println("SyncProgress passed");
    }
}
