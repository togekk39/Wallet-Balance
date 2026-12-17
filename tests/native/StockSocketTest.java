package app.luma.wallet;

import java.io.IOException;
import java.util.*;
import java.util.concurrent.*;
import okhttp3.*;
import okio.ByteString;

public final class StockSocketTest {
    static class Connection implements WebSocket {
        final List<String> messages=new CopyOnWriteArrayList<>();
        final Request request;
        boolean cancelled;
        Connection(Request request) { this.request=request; }
        public Request request() { return request; }
        public long queueSize() { return 0; }
        public boolean send(String text) { messages.add(text); return true; }
        public boolean send(ByteString binary) { throw new AssertionError(); }
        public boolean close(int code,String reason) { return true; }
        public void cancel() { cancelled=true; }
    }
    public static void main(String[] args) throws Exception {
        BlockingQueue<Connection> sockets=new LinkedBlockingQueue<>();
        StockSocket hub=new StockSocket((request,listener)->{
            assert request.url().toString().equals("https://streamer.finance.yahoo.com/?version=2");
            Connection socket=new Connection(request);
            sockets.add(socket);
            return socket;
        });
        BlockingQueue<String> quotes=new LinkedBlockingQueue<>(),board=new LinkedBlockingQueue<>();
        StockSocket.Channel stock=hub.new Channel(false,quotes::add);
        StockSocket.Channel index=hub.new Channel(true,board::add);
        StockSocket.Channel job=hub.new Channel(false,s->{});
        assert !stock.subscribe(1,"[\"SPCX\"]",()->false);
        assert !index.subscribe(2,"[\"SPCX\"]",()->true);
        assert !stock.subscribe(1,"[\"^GSPC\"]",()->true);
        assert sockets.isEmpty();
        assert stock.subscribe(3,"[\"SPCX\"]",()->true);
        assert index.subscribe(4,"[\"^GSPC\"]",()->true);
        assert job.subscribe(5,"[\"SPCX\"]",()->true);
        Connection first=sockets.remove();
        assert sockets.isEmpty();
        hub.onOpen(first,null);
        assert first.messages.equals(Collections.singletonList("{\"subscribe\":[\"SPCX\",\"^GSPC\"]}"));
        assert quotes.remove().contains("onStockEvent(3,'open'");
        assert board.remove().contains("onIndexEvent(4,'open'");
        long t=System.currentTimeMillis()-100;
        hub.onMessage(first,YahooTickTest.frame("SPCX",8,1,"USD",126,t));
        hub.onMessage(first,YahooTickTest.frame("SPCX",8,1,"USD",120,t-10));
        hub.onMessage(first,YahooTickTest.frame("^GSPC",9,1,"USD",6200,t));
        String tick=quotes.poll(2,TimeUnit.SECONDS),level=board.poll(2,TimeUnit.SECONDS);
        assert tick.contains("126") && !tick.contains("GSPC");
        assert level.contains("6200") && !level.contains("SPCX");
        job.close();
        assert first.messages.size()==1;
        stock.close();
        assert first.messages.contains("{\"unsubscribe\":[\"SPCX\"]}") && !first.cancelled;
        hub.onFailure(first,new IOException("untrusted detail"),null);
        assert first.cancelled && board.remove().contains("'retry',0,[]");
        Connection second=sockets.poll(4,TimeUnit.SECONDS);
        assert second!=null;
        hub.onOpen(second,null);
        assert second.messages.equals(Collections.singletonList("{\"subscribe\":[\"^GSPC\"]}"));
        assert board.remove().contains("'open'");
        hub.onMessage(first,"malformed");
        assert board.isEmpty();
        hub.onMessage(second,"malformed");
        assert board.remove().contains("'format'");
        assert !index.subscribe(6,"[\"^GSPC\"]",()->false);
        assert second.cancelled && board.remove().contains("'stopped'");
        System.out.println("PASS: shared Yahoo socket, scoped cancellation, coalescing and reconnect");
    }
}
