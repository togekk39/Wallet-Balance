package app.luma.wallet;
import java.util.*;
import java.net.*;
import java.security.cert.Certificate;
import java.io.*;
import javax.net.ssl.HttpsURLConnection;
import static java.nio.charset.StandardCharsets.UTF_8;
class NodeSpec {
  static class Fake extends HttpsURLConnection {
    ByteArrayOutputStream payload = new ByteArrayOutputStream();
    boolean closed;
    Fake(URL url) { super(url); }
    public void connect() {}
    public void disconnect() { closed = true; }
    public boolean usingProxy() { return false; }
    public String getCipherSuite() { return ""; }
    public Certificate[] getLocalCertificates() { return new Certificate[0]; }
    public Certificate[] getServerCertificates() { return new Certificate[0]; }
    public int getResponseCode(){ return status; }
    public String getHeaderField(String name){ return "Retry-After".equalsIgnoreCase(name)?retryAfter:null; }
    public OutputStream getOutputStream() { return payload; }
    public InputStream getInputStream(){ return new ByteArrayInputStream(reply); }
  }
  static Fake opened;
  static String base="https://node.example:8443/key.test/secret?api-key=abc%2B123";
  static String url="https://node.example:8443/key.test/secret/";
  static String query="?api-key=abc%2B123";
  static String owner="11111111111111111111111111111111";
  static String evm="0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  static String path="cosmos/bank/v1beta1/balances/osmo1example";
  static int status=200, count=0;
  static String retryAfter;
  static byte[] reply="{}".getBytes(UTF_8);
  static void check(boolean ok){ if (!ok) throw new AssertionError(); }
  static String body(String method, String params){ return "{\"jsonrpc\":\"2.0\",\"method\":\""+method+"\",\"params\":["+params+"],\"id\":1}"; }
  static void accept(String target, String payload) throws Exception {
    RpcTrace trace=new RpcTrace();
    opened=null; String answer=NodeReader.request(base,target,payload,null,trace);
    check(trace.via.equals("HTTPS") && trace.issue.isEmpty());
    check(opened!=null && opened.closed && answer.equals("{}") && !opened.getInstanceFollowRedirects() && !opened.getUseCaches());
    check(opened.getReadTimeout()>0 && opened.getConnectTimeout()>0 && opened.getRequestProperty("Cookie")==null);
    if(payload.isEmpty()) { check(opened.getRequestMethod().equals("GET") && opened.payload.size()==0); }
    else { check(opened.getRequestMethod().equals("POST") && opened.payload.size()>0); }
    count++;
  }
  static void reject(String target, String payload) throws Exception {
    opened=null; try { NodeReader.request(base,target,payload); throw new AssertionError(target); }
    catch(Exception expected) { check(opened==null); count++; }
  }
  public static void main(String[] args) throws Exception {
    URL.setURLStreamHandlerFactory(protocol -> !protocol.equals("https") ? null : new URLStreamHandler() {
      protected URLConnection openConnection(URL url) { opened=new Fake(url); return opened; }
    });
    for(String chain:Arrays.asList("ethereum","arbitrum")){
      String host=chain.equals("ethereum")?"eth":"arbitrum";
      Set<String> approved=Collections.singleton(chain+":"+evm);
      org.json.JSONObject page=new org.json.JSONObject().put("owner",evm).put("chain",chain);
      String root="https://"+host+".blockscout.com/api/v2/addresses/"+evm+"/tokens?type=ERC-20";
      check(NodeReader.evmTokens(page.toString(),approved).equals("{}"));
      check(root.equals(opened.getURL().toString()) && opened.closed && opened.getRequestMethod().equals("GET"));
      check(!opened.getInstanceFollowRedirects() && !opened.getUseCaches() && opened.payload.size()==0);
      page.put("all",true);
      NodeReader.evmTokens(page.toString(),approved);
      check(opened.getURL().toString().equals("https://"+host+".blockscout.com/api/v2/addresses/"+evm+"/token-balances"));
      check(opened.getRequestMethod().equals("GET") && !opened.getInstanceFollowRedirects());
      page.remove("all");
      org.json.JSONObject range=new org.json.JSONObject().put("chain",chain).put("from",10).put("to",100).put("incoming",true);
      NodeReader.evmTransfers(base,range.toString(),approved,null,new RpcTrace());
      org.json.JSONObject history=new org.json.JSONObject(opened.payload.toString(UTF_8));
      check(history.getString("method").equals("eth_getLogs"));
      org.json.JSONObject filter=history.getJSONArray("params").getJSONObject(0);
      check(filter.getString("fromBlock").equals("0xa") && filter.getString("toBlock").equals("0x64"));
      org.json.JSONArray topics=filter.getJSONArray("topics");
      check(topics.isNull(1)&&topics.getJSONArray(2).getString(0).equals("0x"+"0".repeat(24)+evm.substring(2)));
      for(String bad:Arrays.asList(range.toString().replace(chain,"solana"),range.toString().replace("100","50010"),
          range.toString().replace("100","0"),range.toString().replace("100","100.5"),
          range.put("owner",evm).toString())){
        opened=null;
        try {NodeReader.evmTransfers(base,bad,approved,null,new RpcTrace());throw new AssertionError();}
        catch(Exception rejected){check(opened==null);}
      }
      range.remove("owner");
      try {NodeReader.evmTransfers(base,range.toString(),Collections.emptySet(),null,new RpcTrace());throw new AssertionError();}
      catch(Exception rejected){check(opened==null);}
      // The reference request was encoded independently with @ethersproject/abi 5.8.0.
      org.json.JSONObject fixture=new org.json.JSONObject(java.nio.file.Files.readString(
          java.nio.file.Path.of("../fixtures/multicall-balances.json"))).getJSONObject("request");
      org.json.JSONArray contracts=new org.json.JSONArray().put("0x"+"b".repeat(40)).put("0x"+"c".repeat(40));
      org.json.JSONObject balances=new org.json.JSONObject().put("owner",evm).put("chain",chain).put("contracts",contracts);
      NodeReader.evmBalances(base,balances.toString(),approved);
      org.json.JSONObject rpc=new org.json.JSONObject(opened.payload.toString(UTF_8));
      check(opened.getURL().toString().equals(base) && opened.getRequestMethod().equals("POST") &&
        !opened.getInstanceFollowRedirects() && opened.closed && rpc.toString().equals(fixture.toString()));
      for(String bad:Arrays.asList(balances.toString().replace(evm,"0x"+"b".repeat(40)),
          balances.toString().replace(chain,"solana"),balances.toString().replace("0xbbb","0xzzz"),
          balances.toString().replace(contracts.toString(),"[]"),balances.put("data","transfer").toString())){
        opened=null;
        try {NodeReader.evmBalances(base,bad,approved);throw new AssertionError();}
        catch(Exception rejected){check(opened==null);count++;}
      }
      balances.remove("data");
      while(contracts.length()<128)contracts.put("0x"+"b".repeat(40));
      NodeReader.evmBalances(base,balances.toString(),approved);
      check(opened.payload.size()<52000);
      contracts.put("0x"+"b".repeat(40));
      opened=null;
      try {NodeReader.evmBalances(base,balances.toString(),approved);throw new AssertionError();}
      catch(Exception rejected){check(opened==null);count++;}
      org.json.JSONObject cursor=new org.json.JSONObject().put("id","123").put("value","1E+22").put("fiat_value","null");
      page.put("cursor",cursor);
      NodeReader.evmTokens(page.toString(),approved);
      check(opened.getURL().toString().equals(root+"&id=123&value=1E%2B22&fiat_value=null"));
      for(String bad:Arrays.asList(page.toString().replace(chain,"solana"),page.toString().replace(evm,"0x"+"b".repeat(40)),
          page.toString().replace("123","1&url=evil"),page.toString().replace("1E+22","abc"),
          new org.json.JSONObject(page.toString()).put("all",true).toString(),
          page.put("url","https://example.org").toString())){
        opened=null;
        try { NodeReader.evmTokens(bad,approved);throw new AssertionError(); }
        catch(Exception expected){check(opened==null);count++;}
      }
    }
    String osmo="osmo1"+"q".repeat(38),book="osmo1"+"p".repeat(58);
    String sqs="https://sqs.osmosis.zone/passthrough/active-orders?userOsmoAddress=";
    String fee="https://osmosis-rest.publicnode.com/cosmwasm/wasm/v1/contract/"+book+"/smart/eyJnZXRfbWFrZXJfZmVlIjp7fX0=";
    Set<String> allowed=Collections.singleton(osmo);
    for(String target:Arrays.asList(sqs+osmo,fee)){
      opened=null;
      try { NodeReader.orders(target,Collections.emptySet()); throw new AssertionError(); }
      catch(Exception expected) { check(opened==null);count++; }
      RpcTrace trace=new RpcTrace();
      check(NodeReader.orders(target,allowed,trace).equals("{}") && opened.closed && opened.getRequestMethod().equals("GET"));
      check(trace.via.equals(target.equals(fee)?"HTTPS":"") && trace.issue.isEmpty());
      check(!opened.getInstanceFollowRedirects() && !opened.getUseCaches() && opened.payload.size()==0);
      count++;
    }
    for(String target:Arrays.asList(sqs+book,sqs+osmo+"&other=x",sqs+osmo+"#",
        sqs.replace("sqs.","sqs.evil.")+osmo,sqs.replace("https:","http:")+osmo,
        fee.replace(book,osmo),fee+"?q=1",fee.replace("eyJn","AAAA"),fee.replace(".com/",".com.evil/"))){
      opened=null;
      try { NodeReader.orders(target,allowed);throw new AssertionError(); }
      catch(Exception expected) { check(opened==null);count++; }
    }
    for (String method : Arrays.asList("getBalance","getTokenAccountsByOwner","getProgramAccounts","getSignaturesForAddress")) {
      accept(base,body(method,"\""+owner+"\",{\"commitment\":\"finalized\"}"));
    }
    accept(base,body("getTokenAccountBalance","\""+owner+"\",{\"commitment\":\"finalized\"}"));
    String batch="[\""+owner+"\"],{\"encoding\":\"base64\",\"commitment\":\"finalized\",\"dataSlice\":{\"offset\":0,\"length\":109}}";
    accept(base,body("getMultipleAccounts",batch));
    accept(base,body("getMultipleAccounts",batch.replace("\"encoding\"","\"minContextSlot\":123,\"encoding\"")));
    for(String bad : Arrays.asList(batch.replace(owner,"not-an-address"),batch.replace("\""+owner+"\"",""),
        batch.replace("finalized","processed"),batch.replace("109","110"),batch.replace("base64","jsonParsed"),
        batch.replace("\"encoding\"","\"minContextSlot\":-1,\"encoding\""),batch.replace("\"encoding\"","\"extra\":0,\"encoding\""),
        batch.replace(owner,String.join("\",\"",Collections.nCopies(81,owner)))))
      reject(base,body("getMultipleAccounts",bad));
    accept(base,body("eth_chainId",""));
    reject(base,body("eth_chainId","1"));
    accept(base,body("getInflationReward","[\""+owner+"\"],{\"commitment\":\"finalized\"}"));
    reject(base,body("getInflationReward","[\"bad\"],{\"commitment\":\"finalized\"}"));
    reject(base,body("getInflationReward","[\""+owner+"\"],{\"commitment\":\"confirmed\"}"));
    reject(base,body("getInflationReward","[],{\"commitment\":\"finalized\"}"));
    reject(base,body("getTokenAccountBalance","\"not-an-account\",{\"commitment\":\"finalized\"}"));
    reject(base,body("getTokenAccountBalance","\""+owner+"\",{\"commitment\":\"processed\"}"));
    reject(base,body("getTokenAccountBalance","\""+owner+"\",{\"commitment\":\"finalized\",\"other\":true}"));
    accept(base,body("getTransaction", "\""+owner+owner+"\""));
    accept(base, body("eth_blockNumber",""));
    reject(base, body("eth_getLogs","{}"));
    reject(base, body("eth_subscribe","{}"));
    accept(base, body("eth_getBalance","\""+evm+"\",\"latest\""));
    reject(base, body("eth_getBalance","\""+evm+"\",\"pending\""));
    reject(base,body("eth_call","{\"to\":\""+evm+"\",\"data\":\"0x313ce567\",\"value\":\"0x1\"},\"latest\""));
    accept(base,body("eth_call","{\"to\":\""+evm+"\",\"data\":\"0x313ce567\"},\"latest\""));
    accept(base,body("eth_call","{\"to\":\""+evm+"\",\"data\":\"0x70a08231000000000000000000000000"+evm.substring(2)+"\"},\"latest\""));
    for(String p : Arrays.asList(path, "cosmos/staking/v1beta1/delegations/sei1test","cosmos/staking/v1beta1/delegators/sei1test/unbonding_delegations","cosmos/distribution/v1beta1/delegators/celestia1test/rewards")) {
      accept(url+p+query+"&pagination.limit=500&pagination.key=bA%2F%2B%3D","");
    }
    accept(url+"umee/leverage/v1/account_balances"+query+"&address=umee1test","");
    accept(url+"umee/leverage/v1/registered_tokens"+query,"");
    String valid=body("getBalance","\""+owner+"\"");
    for(String target : Arrays.asList(base.replace("https","http"), base.replace("node.example","node.example.evil"), base.replace("node.example","user@node.example"), base.replace("node.example","node.example@evil.example"),base.replace(":8443",""), base.replace(":8443",":8444"),base.replace("secret","secret42"),base+"#fragment",base+"&x=1",base+"&api-key=other",base.replace("%2B123","%2B124"),base.replace("secret","%2e%2e"),base.replace("secret","../secret"))) reject(target,valid);
    for(String p : Arrays.asList("../"+path,"%2e%2e/"+path,"umee/leverage/v1/account_balances","api/v1/account/nada", "cosmos/sign", "cosmos/bank/v1beta1/balances/secret1example", path+"/../secret")) reject(url+p+query,"");
    reject(url+path+query+"&pagination.limit=500&unsafe=x","");
    for(String payload : Arrays.asList("["+valid+"]",body("sendTransaction","\""+owner+"\""),body("eth_sendRawTransaction","\""+evm+"\""),body("getBalance","\"secret\""),body("eth_call","{\"to\":\""+evm+"\",\"data\":\"0xdeadbeef\"}"))) reject(base,payload);
    CookieHandler.setDefault(new CookieManager()); reject(base,valid); CookieHandler.setDefault(null);
    status=302;
    try { NodeReader.request(base,base,valid); throw new AssertionError(); }
    catch (Markets.HttpError e) { check(e.getMessage().equals("302")&&opened.closed); count++; }
    status=429;
    retryAfter=" 12 ";
    for(boolean post : new boolean[]{true,false}) {
      try { NodeReader.request(base,post?base:url+path+query,post?valid:""); throw new AssertionError(); }
      catch(Markets.HttpError e) { check(e.status==429 && e.retryAfterMs==12000 && opened.closed); count++; }
    }
    String date="Wed, 21 Oct 2015 07:28:00 GMT";
    check(NodeReader.retryAfterMs(date,1445412475000L)==5000); count++;
    check(NodeReader.retryAfterMs(date,1445412485000L)==0); count++;
    for(String value : new String[]{null,"","-5","not-a-date","2.5","10\nsecret"}){
      check(NodeReader.retryAfterMs(value,0)==0); count++;
    }
    check(NodeReader.retryAfterMs("999999999999999999999",0)==86400000L); count++;
    status=200;
    reply=new byte[8*1024*1024+1];
    try { NodeReader.request(base,base,valid); throw new AssertionError(); }
    catch(IOException e) { check(opened.closed); count++; }
    System.out.println(count+" NodeReader mock transport tests passed");
    reply="{}".getBytes(UTF_8);
    opened=null;
    check(NodeReader.solanaDirectory().equals("{}"));
    check(opened.closed && opened.getRequestMethod().equals("GET") && opened.payload.size()==0);
    check(opened.getURL().toString().equals("https://raw.githubusercontent.com/no-limit-nodes/solana-rpc-endpoints/main/endpoints.json"));
    check(!opened.getUseCaches() && !opened.getInstanceFollowRedirects() && opened.getRequestProperty("Cookie")==null);
    check("no-cache".equals(opened.getRequestProperty("Cache-Control")));
    status=302;
    try { NodeReader.solanaDirectory(); throw new AssertionError(); }
    catch(IOException e) { check(opened.closed); }
    status=200;
    reply=new byte[128*1024+1];
    try { NodeReader.solanaDirectory(); throw new AssertionError(); }
    catch(IOException e) { check(opened.closed); }
    reply="{}".getBytes(UTF_8);
    // All HTTPS is intercepted by Fake. Numeric addresses avoid real DNS.
    String proof=body("getGenesisHash","");
    for (String ip : Arrays.asList("127.0.0.1","192.168.1.1","169.254.1.1","10.0.1.2","100.64.0.1","[::1]","[fd00::1]")) {
      base="https://"+ip+"/";
      reject(base,proof);
    }
    base="https://192.0.2.1/";
    reject(base,body("getGenesisHash","\""+owner+"\""));
    accept(base,proof);
    check(opened.getConnectTimeout()==3000 && opened.getReadTimeout()==3500);
    System.out.println("Directory download and mainnet verification passed");
  }
}
