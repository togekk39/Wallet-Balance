package app.luma.wallet;

import java.io.IOException;
import java.net.*;
import java.util.*;
import java.util.function.BooleanSupplier;
import org.json.*;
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
    static final String CRYPTO_PAIR="(?:TIA|SOL|ATOM|OSMO)-USD";
    private static final String COMPARE_HOST = "min-api.cryptocompare.com";
    private static boolean yahoo(URI u) {
        return "query1.finance.yahoo.com".equals(u.getRawAuthority()) ||
            "query2.finance.yahoo.com".equals(u.getRawAuthority());
    }
    // Same fixed set as ccSymbols in quotes.js. Never accept an equity ticker.
    private static final String CC="(?:BTC|ETH|SOL|USDT|USDC|TIA|SEI|OSMO|SCRT|ATOM|SUI|XLM|DOT|ADA|XRP|LTC|BCH|ARB|DOGE|AVAX|LINK|DAI|UNI|BNB|TRX|AAVE|NEAR)";
    private static boolean chartPeriod(URI u) {
        return u.getRawQuery()!=null &&
            u.getRawQuery().matches("interval=(1m&range=(1d|5d)|5m&range=1mo|1h&range=(3mo|6mo)|1d&range=2y)");
    }
    // This independent permission cannot be used to price a wallet or a
    // user-supplied symbol. Only the fixed public US benchmarks are allowed.
    private static boolean allowedIndex(URI u) {
        return "https".equals(u.getScheme()) && yahoo(u) &&
            u.getRawFragment()==null && chartPeriod(u) &&
            u.getRawPath().matches("/v8/finance/chart/%5E"+INDEX_CODES);
    }
    private static boolean range(String start,String end) {
        if (!start.matches("[1-9][0-9]{9}") || !end.matches("[1-9][0-9]{9}")) return false;
        long from=Long.parseLong(start), to=Long.parseLong(end);
        long now=System.currentTimeMillis()/1000;
        return from%3600==0 && to%60==0 && from<to && to<=now && from>=now-365L*86400;
    }
    private static boolean allowed(URI u) {
        if (!"https".equals(u.getScheme()) || u.getRawFragment()!=null || u.getRawQuery()==null) return false;
        String p = u.getRawPath();
        if (yahoo(u)) {
            return p.matches("/v8/finance/chart/([A-Z]{1,6}(-[A-Z])?|USD[A-Z]{3}=X|"+CRYPTO_PAIR+")") && chartPeriod(u);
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
                return args.size()==3 && range(args.getOrDefault("from",""),args.getOrDefault("to",""));
            }
            return p.matches("/api/v3/coins/"+ID+"/market_chart") && args.size()==2 &&
                args.getOrDefault("days","").matches("[1-9][0-9]{0,2}");
        }
        if (!COMPARE_HOST.equals(u.getRawAuthority())) return false;
        if (p.equals("/data/pricemulti")) return args.size()==2 &&
            args.getOrDefault("fsyms","").matches(CC+"(,"+CC+"){0,23}") &&
            args.getOrDefault("tsyms","").matches("[A-Z]{3,5}");
        return p.matches("/data/v2/histo(hour|day)") && args.size()==4 &&
            args.getOrDefault("fsym","").matches(CC) &&
            args.getOrDefault("tsym","").matches("[A-Z]{3,5}") &&
            args.getOrDefault("limit","").matches("[0-9]{1,4}") &&
            args.getOrDefault("aggregate","").matches("[0-9]{1,2}");
    }
    // A plan has no URL, API key, wallet address or balance. The screen
    // grants specific identifiers, never general access to a provider.
    static final class Grant {
        static final Grant NONE=new Grant();
        private final Set<String> assets=new HashSet<>();
        private static final String MINT="[1-9A-HJ-NP-Za-km-z]{32,44}";
        private static final String CONTRACT="0x[0-9a-f]{40}";
        private static final String DENOM="(?:uosmo|uion|ibc/[A-F0-9]{64}|factory/osmo1[a-z0-9]{38,64}/[a-zA-Z0-9_-]+(?:/[a-zA-Z0-9_-]+)*)";
        static boolean mint(String id) {
            if (!id.matches(MINT)) return false;
            String alphabet="123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
            java.math.BigInteger n=java.math.BigInteger.ZERO;
            for (int i=0;i<id.length();i++) n=n.multiply(java.math.BigInteger.valueOf(58))
                .add(java.math.BigInteger.valueOf(alphabet.indexOf(id.charAt(i))));
            int zeros=0;
            while (zeros<id.length() && id.charAt(zeros)=='1') zeros++;
            return n.signum()>0 && zeros+(n.bitLength()+7)/8==32;
        }
        private static String token(String chain,String id) throws JSONException {
            if ("@native".equals(id)) {
                switch (chain) {
                    case "solana": return "So11111111111111111111111111111111111111112";
                    case "ethereum": return "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2";
                    case "arbitrum": return "0x82af49447d8a07e3bd95bd0d56f35241523fbab1";
                    case "osmosis": return "uosmo";
                    case "tia": return "ibc/D79E7D83AB399BFFF93433E54FAA480C191248FC556924A2A8351AE2638B3877";
                    case "cosmoshub": return "ibc/27394FB092D2ECCD56123C74F36E4C1F926001CEADA9CA97EA622B25F41E5EB2";
                    case "sei": return "ibc/71F11BC0AF8E526B80E44172EBA9D3F0A8E03950BB882325435691EBC9450B1D";
                    default: break;
                }
            }
            if ("solana".equals(chain) && mint(id)) return id;
            if (("ethereum".equals(chain)||"arbitrum".equals(chain)) && id.matches(CONTRACT) && !id.matches("0x0+")) return id;
            if ("osmosis".equals(chain) && id.length()<=192 && id.matches(DENOM)) return id;
            throw new JSONException("identifier");
        }
        static Grant from(JSONArray list) throws JSONException {
            if (list==null || list.length()>4096) throw new JSONException("assets");
            Grant grant=new Grant();
            for (int i=0;i<list.length();i++) {
                JSONObject item=list.getJSONObject(i);
                if (item.length()!=(item.has("coingecko")?3:2) ||
                    item.has("coingecko") && !item.getString("coingecko").matches(ID)) throw new JSONException("asset");
                String chain=item.getString("chain");
                String id=token(chain,item.getString("assetId"));
                String source=chain.matches("solana|ethereum|arbitrum")?chain:"osmosis";
                grant.assets.add(source+":"+id);
            }
            return grant;
        }
        Grant subset(JSONArray list) throws JSONException {
            if (list==null) return NONE;
            Grant next=from(list);
            if (this==NONE || !assets.containsAll(next.assets)) throw new JSONException("consent");
            return next;
        }
        boolean permits(URI uri) {
            if (!"https".equals(uri.getScheme()) || uri.getRawFragment()!=null || uri.getRawAuthority()==null) return false;
            String path=uri.getRawPath(),query=uri.getRawQuery(),chain,list;
            int limit;
            switch (uri.getRawAuthority()) {
                case "api.jup.ag":
                    if (!"/price/v3".equals(path)||query==null||!query.startsWith("ids=")) return false;
                    chain="solana"; limit=50; list=query.substring(4); break;
                case "api.dexscreener.com":
                    if (query!=null||!path.matches("/tokens/v1/(ethereum|arbitrum)/[^/]+")) return false;
                    chain=path.split("/")[3]; limit=30; list=path.substring(path.lastIndexOf('/')+1); break;
                case "sqs.osmosis.zone":
                    if (!"/tokens/prices".equals(path)||query==null||!query.startsWith("base=")) return false;
                    chain="osmosis"; limit=18; list=query.substring(5).replace("%2F","/"); break;
                default: return false;
            }
            if (list.isEmpty()||list.length()>4096) return false;
            String[] ids=list.split(",",-1);
            if (ids.length>limit) return false;
            Set<String> unique=new HashSet<>();
            for (String id:ids) if (!unique.add(id)||!assets.contains(chain+":"+id)) return false;
            return true;
        }
    }

    // Foreground-only history grant. Mint discovery cannot expand the
    // Jupiter grant or give the price worker access to transaction mints.
    static final class History {
        static final History NONE=new History();
        private final Set<String> mints=new HashSet<>();
        private final Set<String> pools=Collections.synchronizedSet(new HashSet<>());
        private static final String NETWORK="/api/v2/networks/solana/";
        private static final String CONTRACT="/api/v3/coins/solana/contract/";
        private static final java.util.regex.Pattern WINDOW=java.util.regex.Pattern.compile(
            "vs_currency=[a-z]{3,5}&from=([0-9]{10})&to=([0-9]{10})");
        private static final java.util.regex.Pattern CANDLES=java.util.regex.Pattern.compile(
            "aggregate=1&before_timestamp=([1-9][0-9]{9})&limit=(?:[1-9][0-9]{0,2}|1000)&currency=usd&token=(base|quote)");
        static History from(JSONArray list) throws JSONException {
            if(list==null||list.length()>4096)throw new JSONException("history");
            History grant=new History();
            for(int i=0;i<list.length();i++){
                String id=list.getString(i);
                if(!Grant.mint(id))throw new JSONException("mint");
                grant.mints.add(id);
            }
            return grant;
        }
        boolean permits(URI u) {
            if(!"https".equals(u.getScheme())||u.getRawFragment()!=null||u.getRawQuery()==null)return false;
            String path=u.getRawPath(), query=u.getRawQuery();
            if("api.coingecko.com".equals(u.getRawAuthority())){
                if(!path.startsWith(CONTRACT))return false;
                String[] parts=path.substring(CONTRACT.length()).split("/",-1);
                if(parts.length!=3||!mints.contains(parts[0])||!"market_chart".equals(parts[1])||!"range".equals(parts[2]))return false;
                java.util.regex.Matcher match=WINDOW.matcher(query);
                return match.matches() && range(match.group(1),match.group(2));
            }
            if(!"api.geckoterminal.com".equals(u.getRawAuthority())||!path.startsWith(NETWORK))return false;
            String[] parts=path.substring(NETWORK.length()).split("/",-1);
            if(parts.length==3)return "tokens".equals(parts[0])&&mints.contains(parts[1])&&
                "pools".equals(parts[2])&&"page=1".equals(query);
            java.util.regex.Matcher match=CANDLES.matcher(query);
            if(parts.length!=4||!"pools".equals(parts[0])||!"ohlcv".equals(parts[2])||
                !parts[3].matches("minute|hour|day")||!match.matches())return false;
            long before=Long.parseLong(match.group(1)),now=System.currentTimeMillis()/1000;
            return before%60==0&&before>=now-732L*86400&&before<=now+60&&
                pools.contains(parts[1]+":"+match.group(2));
        }
        // Accept pool addresses only from the authorized token's HTTPS
        // response. Pin the base/quote side too, irrespective of the label.
        void register(String mint,String result) throws JSONException {
            if(!mints.contains(mint))return;
            JSONArray rows=new JSONObject(result).getJSONArray("data");
            for(int i=0;i<Math.min(20,rows.length());i++){
                JSONObject pool=rows.optJSONObject(i);
                if(pool==null)continue;
                JSONObject attributes=pool.optJSONObject("attributes"),links=pool.optJSONObject("relationships");
                if(attributes==null||links==null)continue;
                String address=attributes.optString("address");
                if(!Grant.mint(address)||!pool.optString("id").equals("solana_"+address))continue;
                for(String side:new String[]{"base","quote"}){
                    JSONObject token=links.optJSONObject(side+"_token");
                    JSONObject data=token==null?null:token.optJSONObject("data");
                    if(data!=null&&data.optString("id").equals("solana_"+mint))pools.add(address+":"+side);
                }
            }
        }
        String download(String url,BooleanSupplier valid) throws Exception {
            URI u=new URI(url);
            if(!permits(u)||!valid.getAsBoolean())throw new IOException();
            pace(u.getRawAuthority(),valid);
            if(!valid.getAsBoolean())throw new IOException();
            String result=fetch(u,"");
            if(!valid.getAsBoolean())throw new IOException();
            if(u.getRawPath().startsWith(NETWORK+"tokens/"))register(u.getRawPath().split("/")[6],result);
            return result;
        }
    }

    // Share the keyless quota across both WebViews, even during a manual
    // refresh that takes over from a pending screen update.
    private static final Map<String,Long> nextRequest=new HashMap<>();
    private static void pace(String host,BooleanSupplier valid) throws IOException {
        long interval=("api.jup.ag".equals(host)||"api.geckoterminal.com".equals(host))?2050:
            "api.dexscreener.com".equals(host)?250:1000;
        while (valid.getAsBoolean()) {
            long left;
            synchronized (nextRequest) {
                long now=System.nanoTime()/1000000L;
                left=nextRequest.getOrDefault(host,now)-now;
                if (left<=0) {nextRequest.put(host,now+interval);return;}
            }
            try { Thread.sleep(Math.min(left,200)); }
            catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new IOException(); }
        }
        throw new IOException();
    }
    interface Key { String read(String slot) throws Exception; }
    static String download(String url,boolean stocksAllowed,Grant grant,BooleanSupplier valid,Key key) throws Exception {
        if (!valid.getAsBoolean()) throw new IOException();
        URI uri=new URI(url);
        String host=uri.getRawAuthority();
        String secret="";
        if (grant.permits(uri)) {
            pace(host,valid);
            if ("api.jup.ag".equals(host)) secret=key.read("jupiter");
        } else {
            if ((yahoo(uri) && !stocksAllowed) || !allowed(uri)) throw new IOException();
            // Anonymous CryptoCompare requests require a key even for public
            // history. Fail closed before opening a connection on either WebView.
            if (COMPARE_HOST.equals(host)) {
                secret=key.read("compare");
                if (!validKey(secret)) throw new IOException();
            }
        }
        if (!valid.getAsBoolean()) throw new IOException();
        return fetch(uri,secret);
    }
    static String download(String url, boolean stocksAllowed) throws Exception {
        return download(url,stocksAllowed,Grant.NONE,()->true,slot->"");
    }
    static String downloadIndex(String url, boolean indexAllowed) throws Exception {
        URI u = new URI(url);
        if (!indexAllowed || !allowedIndex(u)) throw new IOException();
        return fetch(u,"");
    }
    // Detail screens only. No URL, wallet, quantity, trading key or background
    // price permission can be supplied in place of a public pool identifier.
    static String downloadPools(String target,BooleanSupplier valid) throws Exception {
        if (!valid.getAsBoolean() || target==null || target.length()>85) throw new IOException();
        URI uri;
        if ("osmosis".equals(target)) {
            uri=new URI("https://sqs.osmosis.zone/pools?min_liquidity_cap=1");
        } else if (target.matches("coin:"+ID)) {
            uri=new URI("https://api.coingecko.com/api/v3/coins/"+target.substring(5)+
                "?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false");
        } else {
            String[] parts=target.split(":",-1);
            if (parts.length!=2 || !parts[0].matches("solana|ethereum|arbitrum") ||
                    parts[1].equals("@native")) throw new IOException();
            String id=Grant.token(parts[0],parts[1]);
            uri=new URI("https://api.dexscreener.com/token-pairs/v1/"+parts[0]+"/"+id);
        }
        pace(uri.getRawAuthority(),valid);
        if (!valid.getAsBoolean()) throw new IOException();
        if ("osmosis".equals(target)) return poolDirectory(fetch(uri,"",8*1024*1024));
        return fetch(uri,"");
    }
    // The public SQS directory includes full pool contracts and incentives.
    // Keep that bulk off the main thread and out of WebView bridge messages.
    static String poolDirectory(String body) throws JSONException {
        Object packet=new JSONTokener(body).nextValue();
        if (packet instanceof JSONObject) packet=((JSONObject)packet).getJSONArray("data");
        if (!(packet instanceof JSONArray)) throw new JSONException("pools");
        JSONArray rows=(JSONArray)packet, result=new JSONArray();
        for (int i=0;i<rows.length();i++) {
            JSONObject row=rows.optJSONObject(i);
            if (row==null) continue;
            int type=row.optInt("type",-1);
            JSONObject model=row.optJSONObject("chain_model");
            JSONArray balances=row.optJSONArray("balances");
            if (type<0 || type>2 || model==null || balances==null || balances.length()!=2) continue;
            JSONObject pool=new JSONObject().put("type",type).put("balances",balances)
                .put("chain_model",new JSONObject().put("id",model.opt("id")));
            // Some denoms have valid on-chain balances but no USD valuation.
            if (row.optString("liquidity_cap_error","").isEmpty())
                pool.put("liquidity_cap",row.opt("liquidity_cap"));
            result.put(pool);
        }
        return result.toString();
    }
    // Screen only. The WebView supplies a public instrument, never a URL,
    // wallet identifier, price, quantity or key. These endpoints are deliberately
    // absent from the general price and background-worker allowlists.
    static String downloadBook(String instrument,BooleanSupplier valid) throws Exception {
        if (!valid.getAsBoolean() || instrument==null || instrument.length()>16) throw new IOException();
        URI uri;
        if (instrument.matches("stock:[A-Z]{1,6}(-[A-Z])?")) {
            String symbol=instrument.substring(6).replace('-','.');
            uri=new URI("https://www.cboe.com/json/bzx/book/"+symbol);
        } else if (instrument.matches("nasdaq:[A-Z]{1,6}(-[A-Z])?")) {
            String symbol=instrument.substring(7).replace('-','.');
            String type=symbol.matches("SPY|QQQ|GLD|SMH|VOO")?"etf":"stocks";
            uri=new URI("https://api.nasdaq.com/api/quote/"+symbol+"/info?assetclass="+type);
        } else if (instrument.equals("osmo:markets")) {
            uri=new URI("https://sqs.osmosis.zone/pools/canonical-orderbooks");
        } else if (instrument.matches("osmo:[1-9][0-9]{0,9}")) {
            uri=new URI("https://sqs.osmosis.zone/passthrough/orderbook-ticks?poolID="+instrument.substring(5));
        } else if (instrument.matches("token:("+CC+"|[A-Z]{1,6}x)")) {
            String symbol=instrument.substring(6);
            String pair=symbol.equals("BTC")?"XBT":symbol.equals("DOGE")?"XDG":symbol;
            uri=new URI("https://api.kraken.com/0/public/Depth?pair="+pair+"USD&count=5"+
                (symbol.endsWith("x")?"&asset_class=tokenized_asset":""));
        } else throw new IOException();
        pace(uri.getRawAuthority(),valid);
        if (!valid.getAsBoolean()) throw new IOException();
        return fetch(uri,"");
    }
    // Foreground valuation only. No caller URL, identifiers other than a
    // public stock symbol, credentials, redirects or worker access.
    static String fundamental(String request,BooleanSupplier valid) throws Exception {
        if (request==null || !request.matches("(summary|dividends):[A-Z]{1,6}(-[A-Z])?") ||
                !valid.getAsBoolean()) throw new IOException();
        String[] parts=request.split(":");
        URI uri=new URI("https://api.nasdaq.com/api/quote/"+parts[1].replace('-','.')+
                "/"+parts[0]+"?assetclass=stocks");
        pace(uri.getRawAuthority(),valid);
        if (!valid.getAsBoolean()) throw new IOException();
        return fetch(uri,"");
    }
    // Share the Jupiter quota, but keep the optional Price V3 key and the
    // background worker's asset grant out of the stock directory.
    static String stockMarket(String path,BooleanSupplier valid) throws Exception {
        pace("api.jup.ag",valid);
        if (!valid.getAsBoolean()) throw new IOException();
        return fetch(new URI("https://api.jup.ag/"+path),"");
    }
    static boolean validKey(String key) {
        return key!=null && key.matches("[A-Za-z0-9._~-]{8,256}");
    }
    private static String fetch(URI u,String secret) throws Exception {
        return fetch(u,secret,4*1024*1024);
    }
    private static String fetch(URI u,String secret,int maxBytes) throws Exception {
        HttpsURLConnection c = (HttpsURLConnection) u.toURL().openConnection();
        try {
            c.setRequestMethod("GET");
            c.setRequestProperty("Cookie","");
            if (!secret.isEmpty()) {
                if (!validKey(secret)) throw new IOException();
                if ("api.jup.ag".equals(u.getRawAuthority())) c.setRequestProperty("x-api-key",secret);
                else if (COMPARE_HOST.equals(u.getRawAuthority())) c.setRequestProperty("Authorization","Apikey "+secret);
                else throw new IOException();
            }
            c.setConnectTimeout(8000);
            c.setReadTimeout(16000);
            c.setUseCaches(false);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("Accept", "application/json");
            if (yahoo(u)) c.setRequestProperty("User-Agent", "Luma/1.8.0 (Android; public quotes)");
            int status=c.getResponseCode(); if (status!=200) throw new HttpError(status,
                NodeReader.retryAfterMs(c.getHeaderField("Retry-After"),System.currentTimeMillis()));
            return MainActivity.text(c.getInputStream(),maxBytes);
        } finally { c.disconnect(); }
    }
}
