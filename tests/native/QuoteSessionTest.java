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
        System.out.println("PASS: quote consent, private progress, activity reattachment and final result");
    }
}
