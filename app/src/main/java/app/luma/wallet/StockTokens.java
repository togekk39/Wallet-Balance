package app.luma.wallet;

import java.io.IOException;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.*;
import org.json.*;

/** A single stock check. Only exact, verified mints may be quoted. */
final class StockTokens {
    private static final String USDC="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    private static final long MINUTE=60000;
    interface Reader { String get(String path) throws Exception; }
    private final Set<String> candidates=Collections.synchronizedSet(new HashSet<>());

    private static boolean contains(JSONArray values,String value) {
        if (values!=null) for (int i=0;i<values.length();i++) if (value.equals(values.opt(i))) return true;
        return false;
    }
    private static boolean verified(JSONObject token,JSONObject issuers,String tag) {
        JSONArray tags=token.optJSONArray("tags");
        JSONObject audit=token.optJSONObject("audit");
        if (!Boolean.TRUE.equals(token.opt("isVerified")) || !contains(tags,"verified") ||
                !contains(tags,"stocks") || !contains(tags,tag) || contains(tags,"unknown") ||
                audit==null || audit.has("isSus") && !Boolean.FALSE.equals(audit.opt("isSus"))) return false;
        for (int i=0;i<tags.length();i++) {
            String other=tags.optString(i);
            if (issuers.has(other) && !tag.equals(other)) return false;
        }
        return true;
    }
    private static boolean positive(Object n) {
        return n instanceof Number && ((Number)n).doubleValue()>0 && Double.isFinite(((Number)n).doubleValue());
    }
    private static boolean fresh(String time,long now) {
        try {
            long stamp=Instant.parse(time).toEpochMilli();
            return stamp<=now+MINUTE && stamp>=now-15*MINUTE;
        } catch (DateTimeParseException|ArithmeticException invalid) { return false; }
    }

    private static boolean matches(JSONObject directory,JSONObject token,String tag,String symbol) throws JSONException {
        JSONObject issuers=directory.getJSONObject("issuers"),issuer=issuers.getJSONObject(tag);
        return symbol.equals(token.opt("symbol")) && verified(token,issuers,tag) &&
            directory.getString("program").equals(token.opt("tokenProgram")) &&
            contains(issuer.getJSONArray("freezeAuthority"),token.optString("freezeAuthority")) &&
            (!issuer.has("mintAuthority") || issuer.getString("mintAuthority").equals(token.opt("mintAuthority")));
    }

    // The text search is fuzzy and bounded. Query each exact share class and
    // suffix separately. Never use a text hit as permission to quote a mint.
    private static JSONObject discover(JSONObject directory,String ticker,Reader read) throws Exception {
        JSONObject issuers=directory.getJSONObject("issuers"),tickers=directory.getJSONObject("tickers");
        Set<String> taken=new HashSet<>();
        taken.add(USDC);
        JSONArray tokenOnly=directory.getJSONArray("tokenOnly");
        for (int i=0;i<tokenOnly.length();i++) taken.add(tokenOnly.getJSONArray(i).getString(1));
        for (Iterator<String> it=tickers.keys();it.hasNext();) {
            JSONObject pins=tickers.getJSONObject(it.next());
            for (Iterator<String> tags=pins.keys();tags.hasNext();) taken.add(pins.getString(tags.next()));
        }
        JSONObject found=new JSONObject();
        for (Iterator<String> it=issuers.keys();it.hasNext();) {
            String tag=it.next(),symbol=ticker.replace('-','.')+issuers.getJSONObject(tag).getString("suffix");
            JSONArray hits=new JSONArray(read.get("tokens/v2/search?query="+symbol));
            Set<String> mints=new HashSet<>();
            for (int i=0;i<hits.length();i++) {
                JSONObject token=hits.optJSONObject(i);
                if (token==null || !matches(directory,token,tag,symbol)) continue;
                String mint=token.optString("id");
                if (Markets.Grant.mint(mint) && !taken.contains(mint)) mints.add(mint);
            }
            // Conflicting verified addresses for one issuer are ambiguous.
            if (mints.size()==1) found.put(tag,mints.iterator().next());
        }
        return found;
    }

    JSONArray search(JSONObject directory,String ticker,Reader read) throws Exception {
        return search(directory,ticker,false,read);
    }

    JSONArray search(JSONObject directory,String ticker,boolean manualDetail,Reader read) throws Exception {
        if (!ticker.matches("[A-Z]{1,6}(-[A-Z])?")) throw new IOException();
        JSONArray rows=new JSONArray();
        JSONObject pins=directory.getJSONObject("tickers").optJSONObject(ticker);
        if (pins==null) {
            if (!manualDetail) return rows;
            pins=discover(directory,ticker,read);
        }
        if (pins.length()==0) return rows;
        JSONObject issuers=directory.getJSONObject("issuers");
        Map<String,String> expected=new LinkedHashMap<>();
        for (Iterator<String> it=pins.keys();it.hasNext();) {
            String tag=it.next(),mint=pins.getString(tag);
            if (!issuers.has(tag) || !Markets.Grant.mint(mint) || expected.put(mint,tag)!=null) throw new IOException();
        }
        String path="tokens/v2/search?query="+String.join(",",expected.keySet());
        JSONArray response=new JSONArray(read.get(path));
        long now=System.currentTimeMillis();
        for (int i=0;i<response.length();i++) {
            JSONObject q=response.optJSONObject(i);
            if (q==null) continue;
            String mint=q.optString("id"),tag=expected.get(mint);
            if (tag==null) continue;
            JSONObject issuer=issuers.getJSONObject(tag);
            String symbol=ticker.replace('-','.')+issuer.getString("suffix");
            // Tokens V2 can omit liquidity even when both swap routes exist.
            // Preserve the omission and reject invalid amounts when supplied.
            Object liquidity=q.opt("liquidity");
            if (!matches(directory,q,tag,symbol) ||
                    (liquidity!=null && !positive(liquidity)) || !positive(q.opt("usdPrice")) ||
                    !fresh(q.optString("updatedAt"),now) || !candidates.add(mint)) continue;
            rows.put(new JSONObject().put("mint",mint).put("symbol",symbol).put("issuer",issuer.getString("name"))
                .put("liquidity",liquidity).put("price",q.getDouble("usdPrice")));
        }
        return rows;
    }

    // Return the raw USDC proceeds (6 decimals) of a 1 USDC round trip,
    // or null if either public ExactIn quote has no usable route.
    String roundTripUsdc(String mint,Reader read) throws Exception {
        if (!candidates.remove(mint)) throw new IOException();
        try {
            String tokens=quote(USDC,mint,"1000000",read);
            return tokens==null?null:quote(mint,USDC,tokens,read);
        } catch (Markets.HttpError error) {
            if ((error.status==400 || error.status==422) && error.retryAfterMs==0) return null;
            throw error;
        }
    }
    private static String quote(String from,String to,String amount,Reader read) throws Exception {
        JSONObject q=new JSONObject(read.get("swap/v1/quote?inputMint="+from+"&outputMint="+to+
            "&amount="+amount+"&slippageBps=50"));
        JSONArray path=q.optJSONArray("routePlan");
        if (q.has("error") || !from.equals(q.opt("inputMint")) || !to.equals(q.opt("outputMint")) ||
                !"ExactIn".equals(q.opt("swapMode")) || !amount.equals(q.opt("inAmount")) ||
                path==null || path.length()==0 || !(q.opt("outAmount") instanceof String) ||
                !q.getString("outAmount").matches("[1-9][0-9]{0,19}")) return null;
        JSONObject first=path.optJSONObject(0),last=path.optJSONObject(path.length()-1);
        JSONObject start=first==null?null:first.optJSONObject("swapInfo");
        JSONObject end=last==null?null:last.optJSONObject("swapInfo");
        return start!=null && end!=null && from.equals(start.opt("inputMint")) &&
            to.equals(end.opt("outputMint")) ? q.getString("outAmount") : null;
    }
}
