package app.luma.wallet;

import java.net.URI;
import java.io.IOException;
import java.util.*;
import org.json.*;

/** No network. Check both the native URL gate and the narrower session scope. */
final class PriceGrantTest {
    static JSONObject asset(String chain,String id) throws JSONException {
        return new JSONObject().put("chain",chain).put("assetId",id);
    }
    interface Attempt { void run() throws Exception; }
    static void rejected(Attempt attempt) throws Exception {
        try { attempt.run(); throw new AssertionError("expected rejection"); }
        catch (JSONException|IOException expected) {}
    }
    static void batch(String base,String chain,int limit) throws Exception {
        JSONArray list=new JSONArray();
        List<String> ids=new ArrayList<>();
        for(int n=1;n<=limit+1;n++){
            String id="solana".equals(chain)?"1".repeat(30)+"51"+"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".charAt(n):
                "osmosis".equals(chain)?"ibc/"+String.format("%064X",n):"0x"+String.format("%040x",n);
            list.put(asset(chain,id));
            ids.add(id);
        }
        Markets.Grant grant=Markets.Grant.from(list);
        assert grant.permits(new URI(base+String.join(",",ids.subList(0,limit))));
        assert !grant.permits(new URI(base+String.join(",",ids)));
    }
    public static void main(String[] args) throws Exception {
        String jup="https://api.jup.ag/price/v3?ids=",dex="https://api.dexscreener.com/tokens/v1/";
        String sqs="https://sqs.osmosis.zone/tokens/prices?base=";
        String sol="So11111111111111111111111111111111111111112";
        String usdc="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
        String eth="0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2";
        String arb="0x82af49447d8a07e3bd95bd0d56f35241523fbab1";
        String contract="0x"+"b".repeat(40);
        String tia="ibc%2FD79E7D83AB399BFFF93433E54FAA480C191248FC556924A2A8351AE2638B3877";
        String factory="factory/osmo147h5x9pcj7lm0cttlaefx6sqq5vdfnmwfcqxkmjd7exqm9gc7grqhr75m0/alloyed/allUSDC";
        JSONArray list=new JSONArray().put(asset("solana",usdc).put("coingecko","usd-coin"))
            .put(asset("ethereum",contract)).put(asset("osmosis",factory));
        for(String chain:new String[]{"solana","ethereum","arbitrum","tia","osmosis","cosmoshub","ux","sei"})
            list.put(asset(chain,"@native"));
        Markets.Grant grant=Markets.Grant.from(list);
        for(String url:new String[]{jup+sol+","+usdc,dex+"ethereum/"+eth+","+contract,dex+"arbitrum/"+arb,
                sqs+"uosmo,"+tia+","+factory.replace("/","%2F")}){
            assert grant.permits(new URI(url)):url;
            assert !Markets.Grant.NONE.permits(new URI(url));
            rejected(()->Markets.download(url,false));
        }
        for(String url:new String[]{jup,jup+sol+",",jup+sol+","+sol,jup+sol+"%2C"+usdc,
                jup+sol+"&key=x",jup+sol+"#x",jup+sol+"%26wallet=x",jup+sol+"?test",jup+"A".repeat(44),
                jup.replace("https:","http:")+sol,jup.replace(".ag/",".ag:443/")+sol,
                jup.replace(".ag/",".ag.evil/")+sol,jup.replace("api.","x@api.")+sol,jup.replace(".ag/",".ag@evil/")+sol,
                jup.replace("v3","v3/../v3")+sol,dex+"arbitrum/"+contract,dex+"ethereum/"+arb,
                dex+"ethereum/"+eth+"/extra",dex+"ethereum/"+eth+"?chain=arbitrum",dex+"base/"+eth,
                sqs+"utia",sqs+tia+"&quote=usd",sqs+"uosmo%26extra",sqs+"ibc%2F"+"F".repeat(64)}){
            assert !grant.permits(new URI(url)):url;
        }
        batch(jup,"solana",50);
        batch(dex+"ethereum/","ethereum",30);
        batch(dex+"arbitrum/","arbitrum",30);
        batch(sqs,"osmosis",18);
        for(JSONObject item:new JSONObject[]{asset("solana",usdc).put("quantity",1),asset("solana",sol).put("apiKey","x"),
            asset("solana","1".repeat(32)),asset("solana","Z".repeat(44)),asset("ethereum",contract+"/x"),
            asset("osmosis","utia"),asset("osmosis","ibc/../"+factory),asset("solana",sol).put("coingecko",contract)})
            rejected(()->Markets.Grant.from(new JSONArray().put(item)));
        String plan=new JSONObject().put("unit","USD").put("indices",new JSONArray())
            .put("assets",new JSONArray().put(asset("solana",usdc))).toString();
        rejected(()->new QuoteSession(plan,true,true,true));
        rejected(()->new QuoteSession(new JSONObject(plan).put("wallet","private").toString(),true,false,false,grant));
        rejected(()->new QuoteSession(plan,false,false,false,grant));
        rejected(()->new QuoteSession(plan,true,false,false,Markets.Grant.from(new JSONArray().put(asset("solana","@native")))));
        QuoteSession session=new QuoteSession(plan,true,false,false,grant);
        assert session.grant.permits(new URI(jup+usdc));
        assert !session.grant.permits(new URI(jup+sol));
        assert !session.snapshot().contains(usdc);
        String check=new JSONObject(plan).put("liquidity",new JSONArray().put(asset("ethereum",contract))).toString();
        QuoteSession combined=new QuoteSession(check,true,false,false,grant);
        assert combined.grant.permits(new URI(jup+usdc));
        assert combined.grant.permits(new URI(dex+"ethereum/"+contract));
        assert !combined.grant.permits(new URI(jup+sol));
        assert !combined.snapshot().contains(contract);
        JSONObject only=new JSONObject(check);
        only.remove("assets");
        QuoteSession watch=new QuoteSession(only.toString(),true,false,false,grant);
        assert !watch.grant.permits(new URI(jup+usdc));
        assert watch.grant.permits(new URI(dex+"ethereum/"+contract));
        rejected(()->new QuoteSession(check,false,false,false,grant));
        rejected(()->new QuoteSession(check,true,false,false,Markets.Grant.NONE));
        rejected(()->new QuoteSession(check,true,false,false,Markets.Grant.from(new JSONArray().put(asset("solana",usdc)))));
        for(JSONObject item:new JSONObject[]{asset("solana","@native"),asset("solana",usdc).put("quantity",1),
                asset("solana",usdc).put("coingecko","apple-xstock"),asset("osmosis",factory),asset("arbitrum",contract)})
            rejected(()->new QuoteSession(new JSONObject(plan).put("liquidity",new JSONArray().put(item)).toString(),true,false,false,grant));
        String automatic=new JSONObject(plan).put("automatic",true)
            .put("tickers",new JSONArray().put("SPCX")).toString();
        rejected(()->new QuoteSession(new JSONObject(plan).put("automatic",usdc).toString(),true,true,false,grant));
        rejected(()->new QuoteSession(automatic,true,true,false));
        rejected(()->new QuoteSession(automatic,true,false,false,grant));
        QuoteSession startup=new QuoteSession(automatic,true,true,false,grant);
        assert startup.automatic && startup.stocks && !startup.indices;
        assert startup.grant.permits(new URI(jup+usdc));
        assert !startup.grant.permits(new URI(jup+sol));
        rejected(()->Markets.download(jup+sol,false,grant,()->false,slot->{throw new AssertionError();}));
        assert Markets.validKey("abc-def0123");
        assert !Markets.validKey("abc-def0123\r\nHeader:x");
        assert !Markets.validKey("a".repeat(257));
        rejected(()->Markets.download("https://min-api.cryptocompare.com/data/pricemulti?fsyms=SPCX,NVDA&tsyms=USD",true));
        rejected(()->Markets.download("https://min-api.cryptocompare.com/data/v2/histohour?fsym=NVDA&tsym=USD&limit=100&aggregate=1",true));
        System.out.println("PASS per-chain market permissions, limits, background scope and URL rejection");
    }
}
