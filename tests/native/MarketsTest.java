package app.luma.wallet;
import java.net.URI;
class MarketsTest {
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
 }
}
