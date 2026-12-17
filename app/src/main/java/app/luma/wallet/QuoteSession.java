package app.luma.wallet;

import java.util.UUID;
import java.util.function.Consumer;
import org.json.*;

/** One public market refresh at startup or by hand. No addresses or wallet access.
 * The plan stays in memory, only an opaque ID is sent through Android IPC. */
final class QuoteSession {
    final String id=UUID.randomUUID().toString();
    final String plan;
    final boolean prices, stocks, indices, automatic;
    private Consumer<String> listener;
    private int revision;
    int hits, charts, done, total, checkpoint;
    boolean visible;
    volatile boolean finished;
    String reason="";

    QuoteSession(String plan, boolean pricesAllowed, boolean stocksAllowed, boolean indicesAllowed) throws JSONException {
        this.plan=plan;
        JSONObject request=new JSONObject(plan);
        automatic=request.optBoolean("automatic");
        prices=request.has("unit");
        stocks=request.has("tickers") && request.getJSONArray("tickers").length()>0;
        indices=request.getJSONArray("indices").length()>0;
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
