package app.luma.wallet;

import java.io.*;
import java.nio.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.json.*;

public final class YahooTickTest {
    private static void varint(ByteArrayOutputStream out,long n) {
        while (n>127) { out.write((int)n|128); n>>>=7; }
        out.write((int)n);
    }
    private static void string(ByteArrayOutputStream out,int field,String text) throws IOException {
        varint(out,field*8+2);
        byte[] data=text.getBytes(StandardCharsets.UTF_8);
        varint(out,data.length);
        out.write(data);
    }
    private static void number(ByteArrayOutputStream out,int field,float value) throws IOException {
        varint(out,field*8+5);
        out.write(ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putFloat(value).array());
    }
    static String frame(String id,int type,int hours,String currency,float price,long time) throws Exception {
        ByteArrayOutputStream out=new ByteArrayOutputStream();
        string(out,1,id);
        number(out,2,price);
        varint(out,24);
        varint(out,time*2);
        string(out,4,currency);
        string(out,5,type==41?"CCC":"NMS");
        varint(out,48); varint(out,type);
        varint(out,56); varint(out,hours);
        number(out,12,1.5f);
        string(out,13,"untrusted name or script goes here");
        varint(out,257); out.write(new byte[8]);
        if (type==9) number(out,16,6100);
        return new JSONObject().put("message",Base64.getEncoder().encodeToString(out.toByteArray())).toString();
    }
    private static final long NOW=System.currentTimeMillis();
    private static JSONObject quote(String id,int type,int hours,String currency,float price,long time) throws Exception {
        return YahooTick.decode(frame(id,type,hours,currency,price,time)).quote(
            new HashSet<>(Arrays.asList("SPCX","SPY","USDTWD=X","^GSPC")),NOW);
    }
    private static void reject(String list,boolean indices) throws Exception {
        try { YahooTick.symbols(list,indices); throw new AssertionError(list); }
        catch (JSONException expected) {}
    }
    public static void main(String[] args) throws Exception {
        assert YahooTick.symbols("[\"SPCX\",\"BRK-B\",\"USDTWD=X\"]",false).size()==3;
        assert YahooTick.symbols("[\"^GSPC\",\"^DJI\",\"^IXIC\",\"^NDX\",\"^RUT\",\"^SOX\",\"^VIX\"]",true).size()==7;
        reject("[\"^GSPC\"]",false);
        reject("[\"^UNKNOWN\"]",true);
        reject("[\"^GSPC\",\"SPCX\"]",true);
        reject("[\"USDTWD=X\"]",false);
        reject("[\"SPCX\",\"USDTWD=X\",\"USDEUR=X\"]",false);
        reject("[\"NVDA\",\"TIA-USD\",\"USDEUR=X\"]",false);
        reject("[\"NVDA\",\"BTC-USD\"]",false);
        reject("[\"TIA-USD\"]",false);
        for(String code:Arrays.asList("TIA-USD","SOL-USD","ATOM-USD","OSMO-USD")){
            Set<String> symbols=YahooTick.symbols("[\"NVDA\",\""+code+"\"]",false);
            YahooTick tick=YahooTick.decode(frame(code,41,1,"USD",0.25f,NOW));
            assert tick.quote(symbols,NOW).getString("code").equals(code);
            assert tick.quote(Collections.singleton("NVDA"),NOW)==null;
            assert YahooTick.decode(frame(code,8,1,"USD",1,NOW)).quote(symbols,NOW)==null;
            assert YahooTick.decode(frame(code,41,1,"EUR",1,NOW)).quote(symbols,NOW)==null;
        }
        reject("[\"https://example.org\"]",false);
        reject("[\"0x1234567890abcdef\"]",false);
        JSONObject q=quote("SPCX",8,1,"USD",125.5f,NOW);
        assert q.getString("code").equals("SPCX") && q.getDouble("price")==125.5 && q.getLong("time")==NOW;
        assert q.getDouble("previous")==124 && !q.toString().contains("script");
        assert q.getString("exchangeName").equals("NMS");
        assert !quote("^GSPC",9,1,"USD",6200,NOW).has("exchangeName");
        assert quote("SPCX",8,1,"",125f,NOW)!=null;
        assert quote("SPY",20,1,"USD",550,NOW)!=null;
        assert quote("TWD=X",14,1,"TWD",32,NOW).getString("code").equals("USDTWD=X");
        assert quote("^GSPC",9,1,"",6200,NOW).getDouble("previous")==6100;
        assert quote("^GSPC",8,1,"USD",6200,NOW)==null;
        assert quote("SPCX",9,1,"USD",125,NOW)==null;
        assert quote("TWD=X",14,1,"EUR",32,NOW)==null;
        assert quote("SPCX",8,1,"EUR",125,NOW)==null;
        assert quote("SPCX",8,0,"USD",125,NOW)==null;
        assert quote("SPCX",8,2,"USD",125,NOW)==null;
        assert quote("NVDA",8,1,"USD",125,NOW)==null;
        assert quote("SPCX",8,1,"USD",Float.NaN,NOW)==null;
        assert quote("SPCX",8,1,"USD",0,NOW)==null;
        assert quote("SPCX",8,1,"USD",125,NOW+60001)==null;
        assert quote("SPCX",8,1,"USD",125,NOW-5*86400000L-1)==null;
        assert YahooTick.decode("{}")==null;
        for (String bad:Arrays.asList("!!","CgYB","gA==","//////////////8=","Dw==")) {
            try { YahooTick.decode(new JSONObject().put("message",bad).toString()); throw new AssertionError(bad); }
            catch (IOException expected) {}
        }
        System.out.println("PASS: Yahoo v2 stock, ETF, currency and index frames, malformed data and symbol boundaries");
    }
}
