package app.luma.wallet;

import java.io.IOException;
import java.net.*;
import java.util.*;
import javax.net.ssl.HttpsURLConnection;

/** Transport for public price data only. No RPCs, custom hosts, POSTs, cookies or redirects. */
final class Markets {
    static final class HttpError extends IOException {
        final int status;
        final long retryAfterMs;
        HttpError(int code) { this(code, 0); }
        HttpError(int code, long delay) {
            super(Integer.toString(code));
            status = code;
            retryAfterMs = delay;
        }
    }
    private static final String ID = "(?!0x[0-9a-f]{20})(?![a-z0-9-]*[a-z0-9]{32})[a-z0-9][a-z0-9-]{0,79}";
    static final String INDEX_CODES="(GSPC|DJI|IXIC|NDX|RUT|SOX|VIX)";
    private static final String EQUITY_HOST = "query1.finance.yahoo.com";
    private static boolean chartPeriod(URI u) {
        return u.getRawQuery()!=null &&
            u.getRawQuery().matches("interval=(1m&range=(1d|5d)|5m&range=1mo|1h&range=(3mo|6mo)|1d&range=2y)");
    }
    // This independent permission cannot be used to price a wallet or a
    // user-supplied symbol. Only the fixed public US benchmarks are allowed.
    private static boolean allowedIndex(URI u) {
        return "https".equals(u.getScheme()) && EQUITY_HOST.equals(u.getRawAuthority()) &&
            u.getRawFragment()==null && chartPeriod(u) &&
            u.getRawPath().matches("/v8/finance/chart/%5E"+INDEX_CODES);
    }
    private static boolean allowed(URI u) {
        if (!"https".equals(u.getScheme()) || u.getRawFragment()!=null || u.getRawQuery()==null) return false;
        String p = u.getRawPath();
        if (EQUITY_HOST.equals(u.getRawAuthority())) {
            return p.matches("/v8/finance/chart/([A-Z]{1,6}(-[A-Z])?|USD[A-Z]{3}=X)") && chartPeriod(u);
        }
        String q = u.getRawQuery().replace("%2C",",").replace("%2c",",");
        if (q.length()>2600 || !q.matches("[A-Za-z0-9_,=&-]+")) return false;
        Map<String,String> args = new HashMap<>();
        for (String s : q.split("&")) {
            String[] pair = s.split("=");
            if (pair.length!=2 || args.put(pair[0],pair[1])!=null) return false;
        }
        if ("api.coingecko.com".equals(u.getRawAuthority())) {
            if (!p.endsWith("/price") && !args.getOrDefault("vs_currency","").matches("[a-z]{3,5}")) return false;
            if ("/api/v3/simple/price".equals(p)) {
                if (!args.keySet().equals(new HashSet<>(Arrays.asList("vs_currencies","ids","include_24hr_change","include_last_updated_at","precision")))) return false;
                if (!args.get("vs_currencies").matches("[a-z]{3,5}(,usd)?")) return false;
                String[] ids = args.get("ids").split(",");
                if (ids.length>24) return false;
                for (String id : ids) if (!id.matches(ID)) return false;
                return "true".equals(args.get("include_24hr_change")) && "true".equals(args.get("include_last_updated_at")) && "full".equals(args.get("precision"));
            }
            if (p.matches("/api/v3/coins/"+ID+"/market_chart/range")) {
                if (args.size()!=3 || !args.getOrDefault("from","").matches("[1-9][0-9]{9}") ||
                    !args.getOrDefault("to","").matches("[1-9][0-9]{9}")) return false;
                long from=Long.parseLong(args.get("from")), to=Long.parseLong(args.get("to"));
                long now=System.currentTimeMillis()/1000;
                return from%3600==0 && to%60==0 && from<to && to<=now && from>=now-365L*86400;
            }
            return p.matches("/api/v3/coins/"+ID+"/market_chart") && args.size()==2 &&
                args.getOrDefault("days","").matches("[1-9][0-9]{0,2}");
        }
        if (!"min-api.cryptocompare.com".equals(u.getRawAuthority())) return false;
        if (p.equals("/data/pricemulti")) return args.size()==2 &&
            args.getOrDefault("fsyms","").matches("[A-Z0-9]{1,10}(,[A-Z0-9]{1,10}){0,23}") &&
            args.getOrDefault("tsyms","").matches("[A-Z]{3,5}");
        return p.matches("/data/v2/histo(hour|day)") && args.size()==4 &&
            args.getOrDefault("fsym","").matches("[A-Z0-9]{1,10}") &&
            args.getOrDefault("tsym","").matches("[A-Z]{3,5}") &&
            args.getOrDefault("limit","").matches("[0-9]{1,4}") &&
            args.getOrDefault("aggregate","").matches("[0-9]{1,2}");
    }
    static String download(String url, boolean stocksAllowed) throws Exception {
        URI u = new URI(url);
        boolean stock = EQUITY_HOST.equals(u.getRawAuthority());
        if ((stock && !stocksAllowed) || !allowed(u)) throw new IOException();
        return fetch(u,stock);
    }
    static String downloadIndex(String url, boolean indexAllowed) throws Exception {
        URI u = new URI(url);
        if (!indexAllowed || !allowedIndex(u)) throw new IOException();
        return fetch(u,true);
    }
    private static String fetch(URI u, boolean stock) throws Exception {
        HttpsURLConnection c = (HttpsURLConnection) u.toURL().openConnection();
        try {
            c.setConnectTimeout(10000);
            c.setReadTimeout(16000);
            c.setUseCaches(false);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("Accept", "application/json");
            if (stock) c.setRequestProperty("User-Agent", "Luma/1.7.9 (Android; public quotes)");
            int status=c.getResponseCode(); if (status!=200) throw new HttpError(status,
                NodeReader.retryAfterMs(c.getHeaderField("Retry-After"),System.currentTimeMillis()));
            return MainActivity.text(c.getInputStream(),4*1024*1024);
        } finally { c.disconnect(); }
    }
}
