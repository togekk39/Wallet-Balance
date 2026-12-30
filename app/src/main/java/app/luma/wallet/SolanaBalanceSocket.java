package app.luma.wallet;

import java.io.IOException;
import java.util.*;
import okhttp3.*;
import org.json.*;

/** One foreground connection to the remembered primary node. Notifications
 * only invalidate a balance snapshot. No provider data or address reaches JS. */
final class SolanaBalanceSocket extends BalanceSocket {
    private static final String TOKEN="TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
    private static final String TOKEN_2022="TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
    private final List<String> frames=new ArrayList<>();
    private final Map<Long,String> pending=new HashMap<>(), active=new HashMap<>();
    private long solSlot,tokenSlot;

    SolanaBalanceSocket(JSONObject profile,String scope,Events events) throws Exception {
        super(profile,"solana",scope,events);
        JSONArray tuple=this.scope;
        if (!(tuple.opt(4) instanceof Boolean)) throw new IOException();
        JSONArray owners=tuple.getJSONArray(2);
        for (int i=0;i<owners.length();i++) {
            String owner=owners.getString(i);
            if (!owner.matches("[1-9A-HJ-NP-Za-km-z]{32,44}")) throw new IOException();
            subscribe(owner,"");
            if (tuple.getBoolean(4)) {
                subscribe(owner,TOKEN);
                subscribe(owner,TOKEN_2022);
            }
        }
    }

    private void subscribe(String owner,String program) throws JSONException {
        JSONObject options=new JSONObject().put("encoding","base64").put("commitment","finalized");
        boolean sol=program.isEmpty();
        if (!sol) {
            JSONArray filters=new JSONArray();
            // Extensions make Token-2022 accounts variable length. Both
            // programs store the token authority after the 32-byte mint.
            if (TOKEN.equals(program)) filters.put(new JSONObject().put("dataSize",165));
            filters.put(new JSONObject().put("memcmp",new JSONObject().put("offset",32).put("bytes",owner)));
            options.put("filters",filters);
        }
        long id=frames.size()+1L;
        pending.put(id,program);
        frames.add(new JSONObject().put("jsonrpc","2.0").put("id",id)
            .put("method",sol?"accountSubscribe":"programSubscribe")
            .put("params",new JSONArray().put(sol?owner:program).put(options)).toString());
    }

    @Override void start(WebSocket ws) throws IOException {
        for (String frame:frames) send(ws,frame);
        frames.clear();
    }

    @Override void result(WebSocket ws,long id,Object value) throws IOException {
        String program=pending.remove(id);
        if (program==null || active.put(number(value),program)!=null) throw new IOException();
        if (pending.isEmpty()) emit("ready");
    }

    @Override void notification(String method,JSONObject params) throws JSONException,IOException {
        String program=active.get(number(params.opt("subscription")));
        if (program==null) throw new IOException();
        boolean sol=program.isEmpty();
        if (!(sol?"accountNotification":"programNotification").equals(method)) throw new IOException();
        JSONObject result=params.getJSONObject("result");
        long slot=number(result.getJSONObject("context").opt("slot"));
        if (slot==0 || !result.has("value")) throw new IOException();
        if (!sol) {
            JSONObject value=result.getJSONObject("value");
            if (!program.equals(value.getJSONObject("account").opt("owner")) ||
                !value.getString("pubkey").matches("[1-9A-HJ-NP-Za-km-z]{32,44}")) throw new IOException();
        } else if (!result.isNull("value") && !result.getJSONObject("value").has("lamports")) {
            throw new IOException();
        }
        // Each read covers every approved owner for the affected kind.
        if (slot<=(sol?solSlot:tokenSlot)) return;
        if (sol) solSlot=slot; else tokenSlot=slot;
        events.emit(sol?"sol":"spl",slot,sent,"",0,"");
    }
}
