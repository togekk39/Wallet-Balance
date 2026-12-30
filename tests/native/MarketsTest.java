package app.luma.wallet;
import java.net.*;
import java.io.IOException;
class MarketsTest {
 static NodeSpec.Fake opened;
 static void authTests() throws Exception {
  URL.setURLStreamHandlerFactory(protocol -> !"https".equals(protocol)?null:new URLStreamHandler(){
   protected URLConnection openConnection(URL url){return opened=new NodeSpec.Fake(url);}
  });
  String base="https://min-api.cryptocompare.com/data/";
  String spot=base+"pricemulti?fsyms=SOL&tsyms=USD";
  String history=base+"v2/histohour?fsym=SOL&tsym=TWD&limit=720&aggregate=1";
  String chart="https://query2.finance.yahoo.com/v8/finance/chart/";
  String suffix="?interval=1m&range=5d";
  Markets.Key never=slot->{throw new AssertionError("unexpected secret access");};
  Markets.Key compare=slot->{assert slot.equals("compare");return "test-compare-secret";};
  for(String bad:new String[]{spot+"&api_key=foo",spot.replace(".com/",".com.evil/"),spot.replace("SOL","NVDA"),
          history+"#extra",chart+"NVDA"+suffix,chart+"%5EDJI"+suffix,chart+"USDTWD=X"+suffix}){
   try{Markets.download(bad,false,Markets.Grant.NONE,()->true,never);throw new AssertionError();}
   catch(IOException expected){assert opened==null;}
  }
  for(String url:new String[]{spot,history}){
   for(String key:new String[]{"","short","test-key\r\nX: header"}){
    try{Markets.download(url,false,Markets.Grant.NONE,()->true,slot->key);throw new AssertionError();}
    catch(IOException expected){assert opened==null;}
   }
   Markets.download(url,false,Markets.Grant.NONE,()->true,compare);
   assert opened.getURL().toString().equals(url) && !opened.getInstanceFollowRedirects();
   assert "Apikey test-compare-secret".equals(opened.getRequestProperty("Authorization"));
   assert opened.getRequestProperty("x-api-key")==null;
   opened=null;
  }
  for(String url:new String[]{chart+"NVDA"+suffix,chart+"USDTWD=X"+suffix,
          "https://api.coingecko.com/api/v3/coins/solana/market_chart?vs_currency=twd&days=1"}){
   Markets.download(url,true,Markets.Grant.NONE,()->true,never);
   assert opened.getRequestProperty("Authorization")==null && opened.getRequestProperty("x-api-key")==null;
  }
  String index=chart+"%5EDJI"+suffix;
  Markets.downloadIndex(index,true);
  assert opened.getRequestProperty("Authorization")==null;
  for(String bad:new String[]{chart+"NVDA"+suffix,chart+"%5ENONUS"+suffix,index+"&id=x",index.replace("query2","query3")}){
   opened=null;
   try{Markets.downloadIndex(bad,true);throw new AssertionError();}
   catch(IOException expected){assert opened==null;}
  }
  for(String req:new String[]{"summary:NVDA","dividends:NVDA"}){
   opened=null;
   try{Markets.fundamental(req,()->false);throw new AssertionError();}
   catch(IOException expected){assert opened==null;}
   Markets.fundamental(req,()->true);
   assert opened.getURL().toString().equals("https://api.nasdaq.com/api/quote/NVDA/"+req.split(":")[0]+"?assetclass=stocks");
   assert !opened.getInstanceFollowRedirects() && opened.getRequestProperty("Authorization")==null;
  }
  for(String bad:new String[]{"summary:../NVDA","summary:NVDA?key","summary:NVDA:MSFT","quote:NVDA"}){
   opened=null;
   try{Markets.fundamental(bad,()->true);throw new AssertionError();}
   catch(IOException expected){assert opened==null;}
  }
  String depth="https://api.kraken.com/0/public/Depth?pair=";
  String book="https://www.cboe.com/json/bzx/book/";
  for(String[] target:new String[][]{
      {"stock:NVDA",book+"NVDA"},{"stock:BRK-B",book+"BRK.B"},
      {"nasdaq:NVDA","https://api.nasdaq.com/api/quote/NVDA/info?assetclass=stocks"},
      {"nasdaq:QQQ","https://api.nasdaq.com/api/quote/QQQ/info?assetclass=etf"},
      {"osmo:markets","https://sqs.osmosis.zone/pools/canonical-orderbooks"},
      {"osmo:3530","https://sqs.osmosis.zone/passthrough/orderbook-ticks?poolID=3530"},
      {"token:NVDAx",depth+"NVDAxUSD&count=5&asset_class=tokenized_asset"},
      {"token:SOL",depth+"SOLUSD&count=5"},{"token:BTC",depth+"XBTUSD&count=5"}}){
   opened=null;
   try{Markets.downloadBook(target[0],()->false);throw new AssertionError();}
   catch(IOException expected){assert opened==null;}
   try{Markets.download(target[1],true,Markets.Grant.NONE,()->true,never);throw new AssertionError();}
   catch(IOException expected){assert opened==null;}
   Markets.downloadBook(target[0],()->true);
   assert opened.getURL().toString().equals(target[1]) && "GET".equals(opened.getRequestMethod());
   assert !opened.getInstanceFollowRedirects() && !opened.getUseCaches() && opened.closed;
   assert opened.getRequestProperty("Authorization")==null && opened.getRequestProperty("x-api-key")==null;
  }
  for(String bad:new String[]{depth+"SOLUSD",book+"AAPL","stock:NVDAx","token:NVDA","token:NVDAon",
        "stock:NVDA?wallet=123","stock:AAPL#","nasdaq:NVDAx","nasdaq:NVDA/","token:SOL&count=30","token:SOL/USD","token:abcdefgh",
        "osmo:","osmo:0","osmo:01","osmo:-1","osmo:1&user=2","osmo:12345678901","osmo:uosmo","osmo:markets/",
        "stock:../../AAPL","stock:^GSPC","stock:"+"M".repeat(44),"token:"+"1".repeat(32)}){
   opened=null;
   try{Markets.downloadBook(bad,()->true);throw new AssertionError(bad);}
   catch(IOException expected){assert opened==null;}
  }
  String mint="So11111111111111111111111111111111111111112";
  String contract="0x"+"a".repeat(40);
  String pools="https://api.dexscreener.com/token-pairs/v1/";
  String pool="{type:2,balances:[{denom:'uosmo',amount:'123'},{denom:'uion',amount:'42'}],"+
      "chain_model:{id:123,contract:'omit'},liquidity_cap:'51'}";
  String raw="["+pool+","+pool.replace("type:2","type:3")+","+pool.replace("type:2","type:2,liquidity_cap_error:'invalid'")+"]";
  String compact=Markets.poolDirectory(raw);
  assert Markets.poolDirectory("{data:"+raw+"}").equals(compact);
  org.json.JSONArray rows=new org.json.JSONArray(compact);
  assert compact.contains("uosmo") && !compact.contains("omit") && rows.length()==2;
  assert rows.getJSONObject(0).getInt("liquidity_cap")==51 && !rows.getJSONObject(1).has("liquidity_cap");
  NodeSpec.reply=raw.getBytes(java.nio.charset.StandardCharsets.UTF_8);
  for(String[] target:new String[][]{
      {"solana:"+mint,pools+"solana/"+mint},
      {"ethereum:"+contract,pools+"ethereum/"+contract},
      {"arbitrum:"+contract,pools+"arbitrum/"+contract},
      {"osmosis","https://sqs.osmosis.zone/pools?min_liquidity_cap=1"},
      {"coin:chainlink","https://api.coingecko.com/api/v3/coins/chainlink?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false"}}){
   opened=null;
   try{Markets.downloadPools(target[0],()->false);throw new AssertionError();}
   catch(IOException expected){assert opened==null;}
   try{Markets.download(target[1],true,Markets.Grant.NONE,()->true,never);throw new AssertionError();}
   catch(IOException expected){assert opened==null;}
   Markets.downloadPools(target[0],()->true);
   assert opened.getURL().toString().equals(target[1]) && "GET".equals(opened.getRequestMethod());
   assert !opened.getInstanceFollowRedirects() && opened.closed;
   assert opened.getRequestProperty("Authorization")==null && opened.getRequestProperty("x-api-key")==null;
  }
  for(String bad:new String[]{pools+"solana/"+mint,"solana:"+mint+"?extra","arbitrum:"+mint,"solana:"+contract,
       "ethereum:"+contract+"/../","ethereum:@native","stock:NVDA","coin:"+contract,"coin:abc?test",
       "osmosis:uosmo","osmosis#","solana:"+"1".repeat(32),"coin:"+"x".repeat(81)}){
   opened=null;
   try{Markets.downloadPools(bad,()->true);throw new AssertionError(bad);}
   catch(IOException|org.json.JSONException expected){assert opened==null;}
  }
  System.out.println("PASS pool data permission, fixed targets and key isolation");
  System.out.println("PASS order book permission, fixed targets, key isolation and worker exclusion");
  System.out.println("PASS native CryptoCompare authentication, key isolation and Yahoo mirror scopes");
 }
 public static void main(String[] args) throws Exception {
  java.lang.reflect.Method test = Markets.class.getDeclaredMethod("allowed", URI.class);
  test.setAccessible(true);
  String s="https://api.coingecko.com/api/v3/";
  String q="simple/price?ids=solana,nvidia-xstock&vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true&precision=full";
  String h="coins/nvidia-xstock/market_chart?vs_currency=twd&days=30";
  String[] pass={s+q,s+q.replace("=usd&","=twd,usd&"),s+h,"https://min-api.cryptocompare.com/data/pricemulti?fsyms=SOL,ETH&tsyms=USD","https://min-api.cryptocompare.com/data/v2/histoday?fsym=ETH&tsym=TWD&limit=365&aggregate=1"};
  String[] fail={s+q.replace("=usd&","=usd,twd&"),s+q.replace("=usd&","=twd,usd,usd&"),s+h+"&test=data",s+q+"&id=info",s+h.replace("nvidia-xstock","1".repeat(32)),s+q.replace("solana","9".repeat(44)),s+q.replace("solana","0x"+"a".repeat(40)),(s+h).replace("api.","foo.api."),s.replace("https:","http:")+h};
  for(String p:pass)if(!(Boolean)test.invoke(null,new URI(p)))throw new Error("rejected "+p);
  for(String p:fail)if((Boolean)test.invoke(null,new URI(p)))throw new Error("accepted "+p);
  String base="https://query1.finance.yahoo.com/v8/finance/chart/", suffix="?interval=1m&range=1d";
  String[] permit={base+"NVDA"+suffix,base+"USDTWD=X"+suffix,base+"BRK-B?interval=1m&range=5d",
      base+"QQQ?interval=5m&range=1mo",base+"AAPL?interval=1h&range=3mo",base+"QQQ?interval=1h&range=6mo",base+"SPY?interval=1d&range=2y"};
  String[] deny={base+"M".repeat(44)+suffix,base+"NVDA"+suffix+"&address=a",base+"nvda"+suffix,
      base+"NVDA?interval=1d&range=1d",base+"NVDA%2FAAPL"+suffix,base+"NVDA"+suffix+"#fragment",
      base.replace("query1","any")+"NVDA"+suffix,base+"USDTWD=Z"+suffix};
  for(String p:permit)if(!(Boolean)test.invoke(null,new URI(p)))throw new Error("rejected "+p);
  for(String p:deny)if((Boolean)test.invoke(null,new URI(p)))throw new Error("accepted "+p);
  try { Markets.download(base+"NVDA"+suffix,false);throw new Error("missing permission"); }
  catch(java.io.IOException expected){ if(expected.getMessage()!=null)throw expected; }
  java.lang.reflect.Method index=Markets.class.getDeclaredMethod("allowedIndex",URI.class);
  index.setAccessible(true);
  int count=pass.length+fail.length+permit.length+deny.length+1;
  for(String host:new String[]{base,base.replace("query1","query2")}){
    for(String pair:new String[]{"USDEUR=X","TIA-USD","SOL-USD","ATOM-USD","OSMO-USD"}){
      URI u=new URI(host+pair+suffix);
      assert (Boolean)test.invoke(null,u) && !(Boolean)index.invoke(null,u);
      count++;
    }
    for(String pair:new String[]{"BTC-USD","SOL-EUR","ATOM-USD/","OSMO-USD%3F"}){
      assert !(Boolean)test.invoke(null,new URI(host+pair+suffix));
      count++;
    }
  }
  long end=System.currentTimeMillis()/3600000*3600, start=end-86400;
  String prefix=s+"coins/solana/market_chart/range?vs_currency=usd&from=";
  String window=prefix+start+"&to="+end;
  if(!(Boolean)test.invoke(null,new URI(window)) || (Boolean)index.invoke(null,new URI(window)))throw new Error("range scope");
  count++;
  for(String bad:new String[]{window+"&id=1",window+"&to="+end,window+"#asset",prefix+end+"&to="+start,
      prefix+(start+1)+"&to="+end,prefix+start+"&to="+(end+86400),prefix+(end-366L*86400)+"&to="+end,
      window.replace("solana","x".repeat(44)),window.replace("usd","USD"),window.replace("from=","wallet=")}){
    if((Boolean)test.invoke(null,new URI(bad)))throw new Error("accepted "+bad);
    count++;
  }
  for(String code:new String[]{"GSPC","DJI","IXIC","NDX","RUT","SOX","VIX"}){
    URI u=new URI(base+"%5E"+code+suffix);
    if(!(Boolean)index.invoke(null,u)||(Boolean)test.invoke(null,u))throw new Error("incorrect scope "+u);
    count++;
  }
  for(String bad:new String[]{base+"NVDA"+suffix,base+"%5EDJI"+suffix+"&id=1",base+"%5EDJI"+suffix+"#id",
      base+"%5ESOL"+suffix,base.replace("query1","api")+"%5EDJI"+suffix,base+"%5ERUT?interval=1m&range=1y"}){
    if((Boolean)index.invoke(null,new URI(bad)))throw new Error("accepted "+bad);
    count++;
  }
  try { Markets.downloadIndex(base+"%5EGSPC"+suffix,false);throw new Error("missing index permission"); }
  catch(java.io.IOException expected){if(expected.getMessage()!=null)throw expected; count++;}
  System.out.println("PASS "+count+" Native Markets URL and permission checks");
  authTests();
 }
}
