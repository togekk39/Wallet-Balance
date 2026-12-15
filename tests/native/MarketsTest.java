package app.luma.wallet;
import java.net.URI;
class MarketsTest {
 public static void main(String[] args) throws Exception {
  java.lang.reflect.Method test = Markets.class.getDeclaredMethod("allowed", URI.class);
  test.setAccessible(true);
  String s="https://api.coingecko.com/api/v3/";
  String q="simple/price?ids=solana,nvidia-xstock&vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true&precision=full";
  String h="coins/nvidia-xstock/market_chart?vs_currency=twd&days=30";
  String[] pass={s+q,s+h,"https://min-api.cryptocompare.com/data/pricemulti?fsyms=SOL,ETH&tsyms=USD","https://min-api.cryptocompare.com/data/v2/histoday?fsym=ETH&tsym=TWD&limit=365&aggregate=1"};
  String[] fail={s+h+"&test=data",s+q+"&id=info",s+h.replace("nvidia-xstock","1".repeat(32)),s+q.replace("solana","9".repeat(44)),s+q.replace("solana","0x"+"a".repeat(40)),(s+h).replace("api.","foo.api."),s.replace("https:","http:")+h};
  for(String p:pass)if(!(Boolean)test.invoke(null,new URI(p)))throw new Error("rejected "+p);
  for(String p:fail)if((Boolean)test.invoke(null,new URI(p)))throw new Error("accepted "+p);
  System.out.println("PASS 11 Native Markets URL checks");
 }
}
