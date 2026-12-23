package app.luma.wallet;

import java.io.IOException;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;
import org.json.*;

class StockTokensTest {
    static final String USDC="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    static final String X="Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh";
    static JSONObject directory;
    static final StockTokens.Reader never=path->{throw new AssertionError(path);};

    static JSONObject token(String ticker,String tag) throws Exception {
        JSONObject issuer=directory.getJSONObject("issuers").getJSONObject(tag);
        return new JSONObject().put("id",directory.getJSONObject("tickers").getJSONObject(ticker).getString(tag))
            .put("symbol",ticker.replace('-','.')+issuer.getString("suffix")).put("isVerified",true)
            .put("tags",new JSONArray(Arrays.asList("stocks","verified",tag))).put("audit",new JSONObject())
            .put("tokenProgram",directory.getString("program")).put("mintAuthority",issuer.optString("mintAuthority"))
            .put("freezeAuthority",issuer.getJSONArray("freezeAuthority").getString(0))
            .put("liquidity",50000).put("usdPrice",100).put("updatedAt",Instant.now().toString());
    }
    static StockTokens matched() throws Exception {
        StockTokens session=new StockTokens();
        assert session.search(directory,"NVDA",path->new JSONArray().put(token("NVDA","xstocks")).toString()).length()==1;
        return session;
    }
    static JSONObject quote(String from,String to,String amount,String output) throws Exception {
        JSONObject pair=new JSONObject().put("inputMint",from).put("outputMint",to);
        return new JSONObject(pair.toString()).put("inAmount",amount).put("outAmount",output)
            .put("swapMode","ExactIn").put("routePlan",new JSONArray().put(new JSONObject().put("swapInfo",pair)));
    }
    public static void main(String[] args) throws Exception {
        directory=new JSONObject(Files.readString(Path.of("../../app/src/main/assets/stock-mints.json")));
        StockTokens session=new StockTokens();
        assert session.search(directory,"ZZZZZZ",never).length()==0;
        try { session.search(directory,"NVDA&query=x",never); throw new AssertionError(); }
        catch (IOException expected) {}
        try { session.roundTripUsdc(X,never); throw new AssertionError(); }
        catch (IOException expected) {}
        JSONObject x=token("NVDA","xstocks"),on=token("NVDA","ondo"),bp=token("NVDA","backpack");
        assert x.getString("id").equals(X);
        JSONArray found=session.search(directory,"NVDA",path->{
            String prefix="tokens/v2/search?query=";
            assert path.startsWith(prefix);
            assert Set.of(path.substring(prefix.length()).split(",")).equals(Set.of(X,on.getString("id"),bp.getString("id")));
            return new JSONArray().put(x).put(on).put(x).put(bp).toString();
        });
        assert found.length()==3;
        assert found.getJSONObject(0).getString("issuer").equals("xStocks");
        assert found.getJSONObject(1).getString("issuer").equals("Ondo");
        assert found.getJSONObject(2).getString("issuer").equals("Backpack Securities");
        assert new StockTokens().search(directory,"BRK-B",path->new JSONArray()
            .put(token("BRK-B","xstocks")).toString()).getJSONObject(0).getString("symbol").equals("BRK.Bx");

        // Jupiter can omit liquidity for a verified stock with two public quotes.
        JSONObject cibr=token("CIBR","ondo");
        cibr.remove("liquidity");
        String mint=cibr.getString("id");
        StockTokens etf=new StockTokens();
        JSONArray matches=etf.search(directory,"CIBR",path->{
            assert path.equals("tokens/v2/search?query="+mint);
            return new JSONArray().put(cibr).toString();
        });
        assert matches.length()==1;
        JSONObject row=matches.getJSONObject(0);
        assert row.getString("symbol").equals("CIBRon") && row.getString("mint").equals(mint);
        assert !row.has("liquidity");
        assert "601700".equals(etf.roundTripUsdc(mint,path->{
            if (path.equals("swap/v1/quote?inputMint="+USDC+"&outputMint="+mint+"&amount=1000000&slippageBps=50"))
                return quote(USDC,mint,"1000000","5028520").toString();
            assert path.equals("swap/v1/quote?inputMint="+mint+"&outputMint="+USDC+"&amount=5028520&slippageBps=50");
            return quote(mint,USDC,"5028520","601700").put("otherAmountThreshold","598692").toString();
        }));

        // Counterfeits can copy the name, symbol, even the issuer's public
        // authorities. Neither a different verified mint nor a lookalike passes.
        for (Object[] change:new Object[][]{
                {"id",USDC},{"id",token("AAPL","xstocks").getString("id")},{"id",on.getString("id")},
                {"isVerified",false},{"isVerified","true"},{"isVerified",null},{"symbol","NVDAX"},
                {"tags",new JSONArray(Arrays.asList("stocks","verified","ondo"))},
                {"tags",new JSONArray(Arrays.asList("stocks","verified","xstocks","ondo"))},
                {"tags",new JSONArray(Arrays.asList("stocks","verified","xstocks","unknown"))},
                {"tags",new JSONArray(Arrays.asList("verified","xstocks"))},
                {"tags",new JSONArray(Arrays.asList("stocks","xstocks"))},
                {"audit",null},{"audit",new JSONObject().put("isSus","false")},
                {"audit",new JSONObject().put("isSus",true)},{"tokenProgram","other"},
                {"freezeAuthority","other"},{"mintAuthority","other"},{"liquidity",0},
                {"liquidity",JSONObject.NULL},{"liquidity",-1},{"liquidity","40000"},{"usdPrice",-1},{"updatedAt",""},
                {"updatedAt",Instant.now().minusSeconds(901).toString()},
                {"updatedAt",Instant.now().plusSeconds(120).toString()}}) {
            JSONObject bad=new JSONObject(x.toString()).put((String)change[0],change[1]);
            StockTokens denied=new StockTokens();
            assert denied.search(directory,"NVDA",path->new JSONArray().put(bad).toString()).length()==0:change[0];
            try { denied.roundTripUsdc(X,never); throw new AssertionError(); }
            catch (IOException expected) {}
        }
        String buy="swap/v1/quote?inputMint="+USDC+"&outputMint="+X+"&amount=1000000&slippageBps=50";
        String sell="swap/v1/quote?inputMint="+X+"&outputMint="+USDC+"&amount=712345&slippageBps=50";
        JSONObject bid=quote(USDC,X,"1000000","712345"),ask=quote(X,USDC,"712345","999500");
        List<String> requests=new ArrayList<>();
        assert "999500".equals(session.roundTripUsdc(X,path->{ requests.add(path); return (path.equals(buy)?bid:ask).toString(); }));
        assert requests.equals(List.of(buy,sell));
        try { session.roundTripUsdc(X,never); throw new AssertionError(); }
        catch (IOException expected) {}
        for (String bad:new String[]{"{}",bid.toString(),quote(X,USDC,"712345","0").toString(),
                quote(X,USDC,"1","20").toString(),quote(X,USDC,"712345","20").put("routePlan",new JSONArray()).toString()}) {
            assert matched().roundTripUsdc(X,path->path.equals(buy)?bid.toString():bad)==null;
        }
        assert matched().roundTripUsdc(X,path->{throw new Markets.HttpError(400);})==null;
        try { matched().roundTripUsdc(X,path->{throw new Markets.HttpError(429,120000);}); throw new AssertionError(); }
        catch (Markets.HttpError expected) { assert expected.retryAfterMs==120000; }
        System.out.println("PASS stock mints, issuer verification, optional liquidity and two-way public routes");
    }
}
