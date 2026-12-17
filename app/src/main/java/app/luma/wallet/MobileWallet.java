package app.luma.wallet;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import com.solana.mobilewalletadapter.clientlib.protocol.MobileWalletAdapterClient;
import com.solana.mobilewalletadapter.clientlib.scenario.LocalAssociationIntentCreator;
import com.solana.mobilewalletadapter.clientlib.scenario.LocalAssociationScenario;
import com.solana.mobilewalletadapter.common.protocol.SessionProperties;
import java.util.Arrays;
import java.util.concurrent.*;
import org.json.JSONArray;
import org.json.JSONObject;
import static java.util.concurrent.TimeUnit.SECONDS;

/** One local association per approval. Never forward a wallet-supplied URL or send a token to a different app. */
final class MobileWallet {
    interface Reply { void send(int id,boolean ok,String result); }
    private final Activity app;
    private final Reply reply;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private static final String MAINNET="solana:mainnet";
    private static final Uri IDENTITY=Uri.parse("https://github.com/togekk39/Wallet-Balance");
    private volatile LocalAssociationScenario active;
    private int request=1000, pending;
    private String pkg,token;
    private byte[] account;

    MobileWallet(Activity app,Reply reply) { this.app=app; this.reply=reply; }

    static JSONArray apps(PackageManager pm) throws Exception {
        Intent check=new Intent(Intent.ACTION_VIEW,Uri.parse("solana-wallet:/v1/associate/local?association=&port=0"))
            .addCategory(Intent.CATEGORY_BROWSABLE);
        JSONArray apps=new JSONArray();
        java.util.Set<String> seen=new java.util.HashSet<>();
        for (ResolveInfo info:pm.queryIntentActivities(check,PackageManager.MATCH_DEFAULT_ONLY)) {
            String pkg=info.activityInfo.packageName;
            if (info.activityInfo.exported && seen.add(pkg))
                apps.put(new JSONObject().put("pkg",pkg).put("name",info.loadLabel(pm).toString()));
        }
        return apps;
    }

    void start(int id,String value) {
        if (active!=null) { reply.send(id,false,"wallet-busy"); return; }
        try {
            JSONObject input=new JSONObject(value);
            String method=input.getString("method");
            boolean connect="connect".equals(method);
            if (!connect && !"transaction".equals(method) && !"message".equals(method)) throw new IllegalArgumentException();
            String target=input.getString("pkg");
            JSONArray apps=apps(app.getPackageManager());
            boolean installed=false;
            for (int i=0;i<apps.length();i++) installed|=target.equals(apps.getJSONObject(i).getString("pkg"));
            if (!installed || (!connect && (!target.equals(pkg) || account==null || token==null ||
                    !encode(account).equals(input.getString("account"))))) throw new IllegalArgumentException();
            byte[] data=connect?null:Base64.decode(input.getString("data"),Base64.NO_WRAP);
            if (!connect && (data.length==0 || data.length>1232)) throw new IllegalArgumentException();
            LocalAssociationScenario scenario=new LocalAssociationScenario(90000);
            active=scenario;
            pending=id;
            request=request>=60000?1000:request+1;
            Intent intent=LocalAssociationIntentCreator.createAssociationIntent(null,scenario.getPort(),scenario.getSession());
            app.startActivityForResult(intent.setPackage(target),request);
            String previous=connect?null:token;
            byte[] expected=connect?null:account;
            worker.execute(()->transact(scenario,target,previous,expected,method,data));
        } catch (Exception unavailable) {
            if (active!=null) finish(active,"wallet-unavailable");
            else reply.send(id,false,"wallet-unavailable");
        }
    }
    private static String encode(byte[] b) { return Base64.encodeToString(b,Base64.NO_WRAP); }

    @SuppressWarnings("deprecation")
    private void transact(LocalAssociationScenario scenario,String target,String previous,byte[] expected,String method,byte[] data) {
        try {
            MobileWalletAdapterClient client=scenario.start().get(25,SECONDS);
            boolean v1=scenario.getSession().getSessionProperties().protocolVersion==SessionProperties.ProtocolVersion.V1;
            MobileWalletAdapterClient.AuthorizationResult auth=v1?
                client.authorize(IDENTITY,null,"Luma",MAINNET,previous,null,null,null).get(90,SECONDS):
                previous==null?client.authorize(IDENTITY,null,"Luma","mainnet-beta").get(90,SECONDS):
                    client.reauthorize(IDENTITY,null,"Luma",previous).get(90,SECONDS);
            if (auth.accounts.length==0 || auth.authToken.isEmpty()) throw new SecurityException();
            MobileWalletAdapterClient.AuthorizationResult.AuthorizedAccount selected=auth.accounts[0];
            byte[] key=selected.publicKey;
            if (key.length!=32 || expected!=null && !Arrays.equals(expected,key) ||
                    selected.chains!=null && !Arrays.asList(selected.chains).contains(MAINNET)) throw new SecurityException();
            MobileWalletAdapterClient.GetCapabilitiesResult caps=client.getCapabilities().get(15,SECONDS);
            if (v1 && !Arrays.asList(caps.supportedOptionalFeatures).contains("solana:signTransactions") ||
                    selected.features!=null && !Arrays.asList(selected.features).contains("solana:signTransactions"))
                throw new UnsupportedOperationException();
            boolean messages=selected.features==null || Arrays.asList(selected.features).contains("solana:signMessages");
            JSONObject result=new JSONObject().put("account",encode(key)).put("chain",MAINNET)
                .put("versions",new JSONArray(Arrays.asList(caps.supportedTransactionVersions))).put("messages",messages);
            if (active!=scenario) return;
            if ("transaction".equals(method)) {
                int offset=1+64*(data[0]&255);
                if (offset>=data.length || (data[offset]&128)!=0 &&
                        !Arrays.asList(caps.supportedTransactionVersions).contains(0)) throw new UnsupportedOperationException();
                byte[][] signed=client.signTransactions(new byte[][]{data}).get(90,SECONDS).signedPayloads;
                if (signed.length!=1) throw new SecurityException();
                result.put("transaction",encode(signed[0]));
            } else if ("message".equals(method)) {
                if (!messages) throw new UnsupportedOperationException();
                MobileWalletAdapterClient.SignMessagesResult.SignedMessage[] signed=
                    client.signMessagesDetached(new byte[][]{data},new byte[][]{key}).get(90,SECONDS).messages;
                if (signed.length!=1 || signed[0].signatures.length!=1 || !Arrays.equals(data,signed[0].message))
                    throw new SecurityException();
                result.put("signature",encode(signed[0].signatures[0]));
            }
            main.post(()->{
                if (active!=scenario) return;
                pkg=target; token=auth.authToken; account=key;
                active=null;
                reply.send(pending,true,result.toString());
            });
        } catch (Exception error) {
            String code=error instanceof TimeoutException?"timeout":error instanceof SecurityException?"changed":
                error instanceof UnsupportedOperationException?"unsupported":"rejected";
            main.post(()->finish(scenario,code));
        } finally { scenario.close(); }
    }

    private void finish(LocalAssociationScenario scenario,String reason) {
        if (active!=scenario) return;
        active=null;
        scenario.close();
        reply.send(pending,false,reason);
    }
    boolean returned(int code) {
        if (code<1000 || code>60000) return false;
        LocalAssociationScenario scenario=active;
        // The activity result can arrive just before the final encrypted WebSocket frame.
        if (scenario!=null && code==request) main.postDelayed(()->finish(scenario,"rejected"),750);
        return true;
    }
    void clear() {
        if (active!=null) finish(active,"cancel");
        token=null; pkg=null; account=null;
    }
    void destroy() { clear(); worker.shutdownNow(); }
}
