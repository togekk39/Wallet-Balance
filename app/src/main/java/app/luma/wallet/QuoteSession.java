package app.luma.wallet;

import java.util.UUID;
import java.util.LinkedHashSet;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Iterator;
import java.util.List;
import java.util.function.Consumer;
import org.json.*;

/** One manual or automatic public market refresh. No owner addresses or wallet access.
 * The plan stays in memory, only an opaque ID is sent through Android IPC. */
final class QuoteSession {
    private static final List<String> PLAN_FIELDS=Arrays.asList(
        "unit","ids","assets","liquidity","charts","tickers","basket","days","indices","window","automatic");
    final String id=UUID.randomUUID().toString();
    final String plan;
    final boolean prices, stocks, indices, automatic;
    final Markets.Grant grant;
    final Routes routes;
    private Consumer<String> listener;
    private int revision;
    int hits, charts, done, total, checkpoint;
    boolean visible;
    volatile boolean finished;
    String reason="";

    QuoteSession(String plan, boolean pricesAllowed, boolean stocksAllowed, boolean indicesAllowed) throws JSONException {
        this(plan,pricesAllowed,stocksAllowed,indicesAllowed,Markets.Grant.NONE);
    }
    QuoteSession(String plan,boolean pricesAllowed,boolean stocksAllowed,boolean indicesAllowed,Markets.Grant allowed) throws JSONException {
        routes=null;
        this.plan=plan;
        JSONObject request=new JSONObject(plan);
        for(Iterator<String> fields=request.keys();fields.hasNext();)
            if(!PLAN_FIELDS.contains(fields.next()))throw new JSONException("Unexpected plan field");
        if(request.has("automatic") && !(request.opt("automatic") instanceof Boolean))
            throw new JSONException("Invalid automatic flag");
        automatic=request.optBoolean("automatic");
        prices=request.has("unit");
        stocks=request.has("tickers") && request.getJSONArray("tickers").length()>0;
        indices=request.getJSONArray("indices").length()>0;
        JSONArray assets=request.has("assets")?request.getJSONArray("assets"):null;
        if (request.has("liquidity")) {
            // Share the exact chain grant with spot prices, including when
            // only a watchlist is checked. Never accept symbols or wallet data.
            JSONArray checks=request.getJSONArray("liquidity");
            if (assets==null) assets=new JSONArray();
            for (int i=0;i<checks.length();i++) {
                JSONObject item=checks.getJSONObject(i);
                if (item.length()!=2 || !item.getString("chain").matches("solana|ethereum|arbitrum") ||
                        "@native".equals(item.getString("assetId"))) throw new JSONException("Invalid stock token");
                assets.put(item);
            }
        }
        if (assets!=null && (!prices || !pricesAllowed)) throw new JSONException("Missing market permission");
        grant=allowed.subset(assets);
        if ((!prices && !indices) || (prices && !pricesAllowed) ||
            (stocks && (!prices || !stocksAllowed)) || (indices && !indicesAllowed))
            throw new JSONException("Market permission required");
    }

    // This independent worker never receives the price plan, account data,
    // a Jupiter key or a Yahoo grant. Keep all queue changes on the main looper.
    QuoteSession(String request,boolean pricesAllowed,Markets.Grant allowed) throws JSONException {
        if (!pricesAllowed || allowed==Markets.Grant.NONE) throw new JSONException("Missing chain permission");
        prices=stocks=indices=false;
        automatic=!new JSONObject(request).has("manual");
        grant=Markets.Grant.NONE;
        plan="{\"routes\":true}";
        routes=new Routes();
        routes.add(request);
    }
    final class Routes {
        private final LinkedHashSet<String> pending=new LinkedHashSet<>();
        private final List<JSONObject> completed=new ArrayList<>();
        private final LinkedHashSet<String> manualDetails=new LinkedHashSet<>();
        private volatile String current;
        private volatile boolean manualDetail;
        private String priority;
        long retry;
        int errors;

        void add(String request) throws JSONException {
            JSONObject batch=new JSONObject(request);
            JSONArray codes=batch.getJSONArray("routes");
            boolean first=batch.has("priority"),manual=batch.has("manual");
            if (finished || codes.length()==0 || codes.length()>2048 || batch.length()!=1+(first?1:0)+(manual?1:0) ||
                    manual && !Boolean.TRUE.equals(batch.opt("manual")) ||
                    first && (codes.length()!=1 || !Boolean.TRUE.equals(batch.opt("priority"))))
                throw new JSONException("Invalid batch");
            for (int i=0;i<codes.length();i++) {
                if (!(codes.opt(i) instanceof String) || !codes.getString(i).matches("[A-Z]{1,6}(-[A-Z])?"))
                    throw new JSONException("Invalid ticker");
            }
            for (int i=0;i<codes.length();i++) pending.add(codes.getString(i));
            if (first && !codes.getString(0).equals(current)) {
                priority=codes.getString(0);
                if (manual) manualDetails.add(priority);
            }
            total=done+pending.size();
        }

        // Complete exactly the in-flight ticker and select the next one in
        // the same turn. The Activity can prioritize a detail without aborting a quote.
        String next(String value) throws JSONException {
            if (current!=null) {
                JSONObject item=new JSONObject(value);
                if (!current.equals(item.getString("ticker"))) throw new JSONException("Wrong ticker");
                if (item.optBoolean("failed")) errors++;
                if (item.getJSONArray("rows").length()>0) hits++;
                completed.add(item);
                pending.remove(current);
                done++;
                retry=0;
            } else if (!value.isEmpty()) throw new JSONException("Unexpected result");
            current=priority!=null?priority:pending.isEmpty()?null:pending.iterator().next();
            priority=null;
            // An automatic list job may receive manual detail checks while
            // running. Authorize discovery only for those individual tickers.
            manualDetail=manualDetails.remove(current);
            return current;
        }

        // Only the authorized screen can fetch the public observations.
        // Progress snapshots and Android notifications carry counts only.
        String changes(int offset) throws JSONException {
            if (offset<0 || offset>completed.size()) throw new JSONException("Invalid offset");
            return new JSONObject().put("pending",new JSONArray(pending))
                .put("results",new JSONArray(completed.subList(offset,completed.size()))).toString();
        }

        boolean manualDetail() { return manualDetail; }
        boolean checking(String ticker) { return ticker.equals(current); }
    }

    String token() { return id + "." + revision; }
    String snapshot() {
        try {
            return new JSONObject().put("id",id).put("token",token())
                .put("hits",hits).put("charts",charts).put("done",done).put("total",total)
                .put("retry",routes==null?null:routes.retry).put("errors",routes==null?null:routes.errors)
                .put("checkpoint",checkpoint).put("visible",visible).put("automatic",automatic)
                .put("finished",finished).put("reason",reason).toString();
        } catch (JSONException impossible) { throw new AssertionError(impossible); }
    }
    void watch(String token, Consumer<String> reply) {
        if (finished || !token().equals(token)) reply.accept(snapshot());
        else listener=reply;
    }
    void detach(Consumer<String> reply) {
        if (listener==reply) listener=null;
    }
    void publish() {
        revision++;
        Consumer<String> current=listener;
        listener=null;
        if (current!=null) current.accept(snapshot());
    }
    void finish(String reason) {
        if (finished) return;
        this.reason=reason;
        finished=true;
        publish();
    }
}
