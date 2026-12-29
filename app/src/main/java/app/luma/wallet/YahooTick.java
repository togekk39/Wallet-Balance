package app.luma.wallet;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.regex.Pattern;
import org.json.*;

/** Limited reader for the PricingData protobuf in Yahoo Finance's v2 message.
 * Unknown fields are skipped. No server text, names or URLs reach the UI. */
final class YahooTick {
    private static final Pattern INDEX=Pattern.compile("\\^"+Markets.INDEX_CODES);
    private static final Pattern STOCK=Pattern.compile("[A-Z]{1,6}(-[A-Z])?");
    private static final Pattern PAIR=Pattern.compile("USD[A-Z]{3}=X");
    private static final Pattern CRYPTO=Pattern.compile(Markets.CRYPTO_PAIR);
    private static final Pattern US=Pattern.compile("NMS|NGM|NCM|NYQ|ASE|PCX|BTS|PNK|BZX");
    private String id="",currency="",exchange="";
    private long time;
    private int type,hours;
    private float price,previous,change=Float.NaN;

    static Set<String> symbols(String request,boolean indices) throws JSONException {
        if (request.length()>4096) throw new JSONException("permission");
        JSONArray array=new JSONArray(request);
        if (array.length()==0 || array.length()>(indices?7:161)) throw new JSONException("symbols");
        Set<String> result=new LinkedHashSet<>();
        boolean fx=false;
        for (int i=0;i<array.length();i++) {
            String s=array.getString(i);
            if (indices) {
                if (!INDEX.matcher(s).matches()) throw new JSONException("index");
            } else if (!STOCK.matcher(s).matches()) {
                if (fx || !(PAIR.matcher(s).matches() || CRYPTO.matcher(s).matches())) throw new JSONException("symbol");
                fx=true;
            }
            result.add(s);
        }
        if (fx && result.size()==1) throw new JSONException("missing stock");
        return result;
    }

    private static long varint(ByteBuffer b) throws IOException {
        long value=0;
        for (int shift=0;shift<64;shift+=7) {
            int next=b.get()&255;
            if (shift==63 && next>1) throw new IOException();
            value|=(long)(next&127)<<shift;
            if (next<128) return value;
        }
        throw new IOException();
    }
    private static String string(ByteBuffer b,int size) throws IOException {
        if (size>24) throw new IOException();
        byte[] bytes=new byte[size];
        b.get(bytes);
        return new String(bytes,StandardCharsets.US_ASCII);
    }
    private void read(ByteBuffer b) throws IOException {
        while (b.hasRemaining()) {
            long key=varint(b);
            if (key<8 || key>Integer.MAX_VALUE) throw new IOException();
            int field=(int)(key>>>3);
            switch ((int)(key&7)) {
                case 0:
                    long value=varint(b);
                    if (field==3) time=(value>>>1)^-(value&1); // sint64, milliseconds
                    if (field==6 || field==7) {
                        if (value<0 || value>Integer.MAX_VALUE) throw new IOException();
                        if (field==6) type=(int)value;
                        else hours=(int)value;
                    }
                    break;
                case 1: b.getLong(); break;
                case 2:
                    long len=varint(b);
                    if (len<0 || len>b.remaining()) throw new IOException();
                    if (field==1) id=string(b,(int)len);
                    else if (field==4) currency=string(b,(int)len);
                    else if (field==5) exchange=string(b,(int)len);
                    else b.position(b.position()+(int)len);
                    break;
                case 5:
                    float number=b.getFloat();
                    if (field==2) price=number;
                    else if (field==12) change=number;
                    else if (field==16) previous=number;
                    break;
                default: throw new IOException();
            }
        }
    }
    static YahooTick decode(String message) throws IOException,JSONException {
        if (message.length()>16384) throw new IOException();
        String data=new JSONObject(message).optString("message","");
        if (data.isEmpty()) return null; // control frame
        YahooTick tick=new YahooTick();
        try {
            tick.read(ByteBuffer.wrap(Base64.getDecoder().decode(data)).order(ByteOrder.LITTLE_ENDIAN));
        } catch (IllegalArgumentException | java.nio.BufferUnderflowException e) { throw new IOException(); }
        return tick;
    }
    JSONObject quote(Set<String> subscribed,long now) throws JSONException {
        if (!Float.isFinite(price) || price<=0 || time<now-5*86400000L || time>now+60000) return null;
        String code=id;
        if (type==9) {
            if (!INDEX.matcher(id).matches() || !currency.isEmpty() && !"USD".equals(currency)) return null;
        } else if (type==41) {
            if (!CRYPTO.matcher(id).matches() || !"USD".equals(currency) || !"CCC".equals(exchange)) return null;
        } else if (type==14) {
            if (id.matches("[A-Z]{3}=X")) code="USD"+id;
            if (!PAIR.matcher(code).matches() || !currency.isEmpty()&&!code.substring(3,6).equals(currency)) return null;
        } else {
            // Stick to regular US equity/ETF trades. Some frames omit
            // currency, in which case require a known US exchange.
            if ((type!=8 && type!=20) || hours!=1 || !STOCK.matcher(id).matches()) return null;
            if (currency.isEmpty()?!US.matcher(exchange).matches():!"USD".equals(currency)) return null;
        }
        if (!subscribed.contains(code)) return null;
        JSONObject result=new JSONObject().put("code",code).put("price",Double.parseDouble(Float.toString(price))).put("time",time);
        if ((type==8 || type==20) && US.matcher(exchange).matches()) result.put("exchangeName",exchange);
        float prior=previous>0?previous:price-change;
        if (Float.isFinite(prior) && prior>0) result.put("previous",Double.parseDouble(Float.toString(prior)));
        return result;
    }
}
