package app.luma.wallet;

import java.util.*;
import java.util.function.Consumer;
import org.json.*;

final class QuoteSessionTest {
    static void denied(String plan,boolean prices,boolean stocks,boolean indices) throws Exception {
        try {
            new QuoteSession(plan,prices,stocks,indices);
            throw new AssertionError("missing consent");
        } catch (JSONException expected) { }
    }
    public static void main(String[] args) throws Exception {
        String indices="{\"indices\":[\"DJI\"]}";
        String tokens="{\"unit\":\"USD\",\"tickers\":[],\"indices\":[]}";
        String stocks=tokens.replace("\"tickers\":[]","\"tickers\":[\"SPCX\"]");
        denied(indices,true,true,false);
        denied(tokens,false,false,true);
        denied(stocks,true,false,true);
        denied(stocks,false,true,true);
        denied("{\"indices\":[\"DJI\"],\"tickers\":[\"SPCX\"]}",true,true,true);
        QuoteSession index=new QuoteSession(indices,false,false,true);
        assert index.indices && !index.prices && !index.stocks;
        QuoteSession token=new QuoteSession(tokens,true,true,true);
        assert !token.indices && token.prices && !token.stocks;
        assert !token.automatic;
        String launch=new JSONObject(stocks).put("automatic",true).toString();
        denied(launch,false,true,false);
        denied(launch,true,false,false);
        QuoteSession startup=new QuoteSession(launch,true,true,false);
        assert startup.automatic && new JSONObject(startup.snapshot()).getBoolean("automatic");
        assert !startup.snapshot().contains("SPCX");
        QuoteSession task=new QuoteSession(stocks,true,true,false);
        assert task.stocks && task.prices && !task.indices;
        List<String> replies=new ArrayList<>();
        Consumer<String> old=replies::add;
        task.watch("",old);
        assert replies.size()==1 && !replies.get(0).contains("SPCX");
        String initial=task.token();
        task.watch(initial,old);
        task.detach(old);
        task.checkpoint++;
        task.publish();
        assert replies.size()==1;
        task.watch(initial,replies::add);
        assert new JSONObject(replies.get(1)).getInt("checkpoint")==1;
        task.watch(task.token(),replies::add);
        task.detach(old);
        task.finish("cancel");
        task.finish("timeout");
        assert replies.size()==3;
        task.watch(task.token(),replies::add);
        JSONObject result=new JSONObject(replies.get(3));
        assert result.getBoolean("finished") && "cancel".equals(result.getString("reason"));
        String batch="{\"routes\":[\"NVDA\",\"AAPL\",\"CIBR\",\"NVDA\"]}";
        Markets.Grant grant=Markets.Grant.from(new JSONArray());
        denied(batch,true,true,true);
        for (String bad : Arrays.asList("{}", "{\"routes\":[]}", "{\"routes\":[\"https://example.org\"]}",
                "{\"routes\":[\"AAPL\"],\"unit\":\"USD\"}", "{\"routes\":[\"AAPL\",\"MSFT\"],\"priority\":true}")) {
            try { new QuoteSession(bad,true,grant); throw new AssertionError("unsafe batch"); }
            catch (JSONException expected) {}
        }
        try { new QuoteSession(batch,true,Markets.Grant.NONE); throw new AssertionError("missing chain consent"); }
        catch (JSONException expected) {}
        try { new QuoteSession(batch,false,grant); throw new AssertionError("missing price consent"); }
        catch (JSONException expected) {}
        QuoteSession batchJob=new QuoteSession(batch,true,grant);
        QuoteSession.Routes routes=batchJob.routes;
        assert batchJob.total==3 && !batchJob.prices && !batchJob.stocks && batchJob.automatic;
        assert routes.next("").equals("NVDA");
        routes.add("{\"routes\":[\"CIBR\"],\"priority\":true}");
        routes.add("{\"routes\":[\"MSFT\",\"AAPL\"]}");
        assert batchJob.total==4 && routes.checking("NVDA");
        try { routes.next("{\"ticker\":\"AAPL\",\"rows\":[]}"); throw new AssertionError("wrong ticker"); }
        catch (JSONException expected) {}
        assert routes.next("{\"ticker\":\"NVDA\",\"rows\":[{}]}").equals("CIBR");
        assert routes.next("{\"ticker\":\"CIBR\",\"rows\":[],\"failed\":true}").equals("AAPL");
        assert !batchJob.snapshot().contains("CIBR") && !batchJob.snapshot().contains("MSFT");
        JSONObject delta=new JSONObject(routes.changes(1));
        assert delta.getJSONArray("results").length()==1 && delta.getJSONArray("pending").length()==2;
        assert routes.next("{\"ticker\":\"AAPL\",\"rows\":[]}").equals("MSFT");
        assert routes.next("{\"ticker\":\"MSFT\",\"rows\":[]}")==null;
        assert batchJob.done==4 && batchJob.hits==1 && routes.errors==1;
        QuoteSession.Routes checks=new QuoteSession(batch,true,grant).routes;
        assert checks.next("").equals("NVDA") && !checks.manualDetail();
        checks.add("{\"routes\":[\"ECH\"],\"manual\":true,\"priority\":true}");
        checks.add("{\"routes\":[\"AAPL\"],\"priority\":true}");
        checks.add("{\"routes\":[\"CIBR\"],\"manual\":true}");
        assert !checks.manualDetail();
        assert checks.next("{\"ticker\":\"NVDA\",\"rows\":[]}").equals("AAPL") && !checks.manualDetail();
        assert checks.next("{\"ticker\":\"AAPL\",\"rows\":[]}").equals("CIBR") && !checks.manualDetail();
        assert checks.next("{\"ticker\":\"CIBR\",\"rows\":[]}").equals("ECH") && checks.manualDetail();
        checks.add("{\"routes\":[\"NVDA\"]}");
        assert checks.next("{\"ticker\":\"ECH\",\"rows\":[]}").equals("NVDA") && !checks.manualDetail();
        System.out.println("PASS: route queue, grants, deduplication, priority, incremental results and private progress");
        System.out.println("PASS: quote consent, private progress, activity reattachment and final result");
    }
}
