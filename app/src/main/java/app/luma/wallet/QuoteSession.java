package app.luma.wallet;

import java.util.UUID;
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

    String token() { return id + "." + revision; }
    String snapshot() {
        try {
            return new JSONObject().put("id",id).put("token",token())
                .put("hits",hits).put("charts",charts).put("done",done).put("total",total)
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
