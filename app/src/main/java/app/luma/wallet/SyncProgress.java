package app.luma.wallet;

import java.util.ArrayList;
import java.util.List;
import org.json.*;

/** Project a private worker snapshot onto the few fields safe to show in System UI.
 * Never pass through RPC hosts, error text, wallet labels, addresses or asset data. */
final class SyncProgress {
    final List<Row> rows = new ArrayList<>();
    Row active;

    SyncProgress(String plan, boolean paused, long now) {
        try {
            JSONArray jobs = new JSONObject(plan).getJSONArray("jobs");
            for (int i = 0; i < Math.min(jobs.length(), 7); i++) {
                Row row = new Row(jobs.getJSONObject(i), paused, now);
                rows.add(row);
                if (active == null || row.priority > active.priority) active = row;
            }
        } catch (JSONException ignored) {
            // Keep the foreground service usable even if a snapshot is incomplete.
        }
        if (active == null) active = new Row(new JSONObject(), paused, now);
    }

    private static String chainName(String key) {
        switch (key) {
            case "solana": return "Solana";
            case "ethereum": return "Ethereum";
            case "arbitrum": return "Arbitrum";
            case "sei": return "Sei";
            case "tia": return "Celestia";
            case "osmosis": return "Osmosis";
            case "ux": return "UX / Umee";
            default: return "同步";
        }
    }

    static final class Row {
        final String name, title, compact, detail, label;
        final int max, value, priority;
        final boolean indeterminate;

        Row(JSONObject job, boolean paused, long now) {
            name = chainName(job.optString("chain"));
            String phase = job.optString("phase","queued");
            boolean done = "done".equals(phase);
            boolean tx = "transactions".equals(phase);
            boolean running = tx || "balances".equals(phase);
            JSONObject p = job.optJSONObject("progress");
            int total = p == null ? 0 : Math.max(0, p.optInt("total"));
            int current = p == null ? 0 : Math.min(total, Math.max(0, p.optInt("current")));
            boolean more = p != null && p.optBoolean("more");
            boolean scanning = tx && (total == 0 || (more && current == total));
            boolean stopping = paused || "paused".equals(phase);
            max = Math.max(1,total);
            indeterminate = running && !stopping && (total == 0 || scanning);
            value = done ? max : (scanning ? 0 : current);
            JSONObject wait = job.optJSONObject("wait");
            priority = !running ? ("queued".equals(phase) ? 1 : 0) :
                wait != null ? 2 : tx ? 4 : 3;
            String count = current + "/" + total + (more ? "+" : "");
            String status;
            String info;
            String shortLabel;
            if (done) {
                status = shortLabel = "已完成";
                info = "同步完成";
            } else if (stopping) {
                status = shortLabel = "暫停中";
                info = "正在保留同步進度";
            } else if (running) {
                status = scanning ? "掃描交易" : (tx ? "交易明細 " : "餘額 ") + count;
                shortLabel = scanning ? "掃描交易" : (tx ? "明細 " : "餘額 ") + count;
                info = tx ? (more ? "已查 " + current + " 筆，繼續掃描" :
                    "已查 " + current + " 筆，待查 " + (total-current) + " 筆") : "正在查詢餘額";
                if (tx && job.optBoolean("repairing")) {
                    status = "補查明細 " + count;
                    shortLabel = "補查 " + count;
                    info = "正在補查先前未取得的交易";
                } else if (tx && job.optInt("deferred") > 0) {
                    info = "繼續查詢其他交易，稍後補查 " + job.optInt("deferred") + " 筆";
                }
                JSONArray backups = job.optJSONArray("backups");
                boolean ring = backups != null && backups.length() > 0;
                String node = "";
                if (ring) {
                    int index = Math.max(0, Math.min(backups.length(),job.optInt("nodeIndex")));
                    node = index == 0 ? "主節點" : "備援 " + index;
                    info = node + " · " + info;
                }
                if (wait != null) {
                    long seconds = (Math.max(0,wait.optLong("until")-now)+999)/1000;
                    boolean quota = wait.optInt("status") == 429;
                    boolean history = "history".equals(wait.optString("status"));
                    String reason = quota ? "429 限流" : history ? "交易清單暫時無法取得" : "連線中斷";
                    String action = history ? "接續同一頁" : quota && ring ? "切至" + node : "自動重試";
                    info = reason + " · " + seconds + " 秒後" + action;
                    shortLabel = (quota ? "429 · " : history ? "續查 " : "重試 ") + seconds + "秒";
                }
            } else {
                switch (phase) {
                    case "partial": status = "待補 " + (total-current) + " 筆"; break;
                    case "failed": status = "未完成"; break;
                    default: status = "等待同步";
                }
                shortLabel = status;
                info = "點按查看同步狀態";
            }
            title = name + " · " + status;
            // System UI may hide the body entirely next to a progress bar.
            compact = name + " " + (running && !stopping && !scanning && total > 0 ? count : status);
            detail = info;
            label = shortLabel;
        }
    }
}
