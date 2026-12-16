package app.luma.wallet;
import java.io.IOException;
import java.net.URL;
import java.util.Arrays;
class BulletinsTest {
 public static void main(String[] args) throws Exception {
  int count=0;
  for(String k:new String[]{"solana","ethereum","arbitrum","tia","sei","osmosis","ux"}){
    for(String section:new String[]{"news","releases","solana".equals(k)||"ethereum".equals(k)?"forum":"votes"}){
      String key=k+":"+section;
      URL u=new URL(Bulletins.source(key));
      assert "https".equals(u.getProtocol()) && u.getUserInfo()==null && u.getRef()==null;
      count++;
    }
  }
  for(String key:new String[]{"bad:news","ethereum:votes","solana:news?token=a","sei:votes/1","arbitrum:news:abc","https://evil.test/"}){
    try{Bulletins.source(key);throw new AssertionError(key);}catch(IOException expected){count++;}
  }
  try{Bulletins.read("sei:news",false);throw new AssertionError();}catch(IOException expected){count++;}
  for(String path:Arrays.asList("www.mintscan.io/osmosis/proposals/49","wallet.keplr.app/chains/umee?tab=governance",
    "vote.arbitrum.foundation/","snapshot.box/#/s:arbitrumfoundation.eth/proposal/0x"+"a".repeat(64),
    "governance.solana.com/proposals","docs.governance.solana.com/",
    "github.com/solana-foundation/solana-governance-proposals/blob/main/proposals/sgp-0001-constitution.md",
    "ethereum.org/zh-tw/governance/","news.google.com/rss/articles/A0B1_test?oc=5","ethereum-magicians.org/t/123",
    "github.com/ethereum/EIPs/pull/455","github.com/anza-xyz/agave/releases/tag/v1.2.3")){
    assert Bulletins.canOpen("https://"+path):path;
    assert !Bulletins.canOpen("https://"+path+"?wallet=abc"):path;
    count+=2;
  }
  for(String bad:new String[]{"javascript:alert(1)","intent://anything","https://www.mintscan.io.evil.net/sei/proposals",
      "https://news.google.com@evil.org/rss/articles/fake-news","https://vote.arbitrum.foundation/#redirect",
      "http://www.mintscan.io/umee/proposals","https://github.com/unknown/unknown/pull/2",
      "https://www.mintscan.io/umee/proposals/../../../path","https://github.com/anza-xyz/agave/releases/tag/.."}){
    assert !Bulletins.canOpen(bad):bad;count++;
  }
  System.out.println("PASS "+count+" bulletin and external destination checks");
 }
}
