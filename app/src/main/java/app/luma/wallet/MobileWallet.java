package app.luma.wallet;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import com.solana.mobilewalletadapter.clientlib.protocol.JsonRpc20Client.JsonRpc20RemoteException;
import com.solana.mobilewalletadapter.clientlib.protocol.MobileWalletAdapterClient;
import com.solana.mobilewalletadapter.clientlib.scenario.LocalAssociationIntentCreator;
import com.solana.mobilewalletadapter.clientlib.scenario.LocalAssociationScenario;
import com.solana.mobilewalletadapter.common.protocol.SessionProperties;
import com.solana.mobilewalletadapter.common.ProtocolContract;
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
    private static final String MAINNET="solana:mainnet", DEVNET="solana:devnet";
    // Salmon keys the dApp grant by origin, discarding paths.
    private static final Uri IDENTITY=Uri.parse("https://togekk39.github.io");
    private volatile LocalAssociationScenario active;
    private int request=1000, pending;
    private boolean salmon;
    private WalletLinks.Target approved;
    private String token;
    private byte[] account;

    MobileWallet(Activity app,Reply reply) { this.app=app; this.reply=reply; }

    boolean inUse() { return active!=null || token!=null; }

    void start(int id,String value) {
        if (active!=null) { reply.send(id,false,"wallet-busy"); return; }
        try {
            JSONObject input=new JSONObject(value);
            String method=input.getString("method");
            boolean probe="probe".equals(method);
            boolean connect="connect".equals(method) || probe;
            if (!connect && !"transaction".equals(method) && !"message".equals(method)) throw new IllegalArgumentException();
            WalletLinks.Target target;
            try { target=new WalletLinks(app).localTarget(input.getString("wallet")); }
            catch (Exception unavailable) {
                reply.send(id,false,connect?"wallet-unavailable":"changed");
                return;
            }
            if (probe && (token!=null || !WalletChecks.SALMON_TEST.equals(target.activity.getPackageName())))
                throw new IllegalArgumentException();
            if (!connect && (!target.sameWallet(approved) || account==null || token==null ||
                    !encode(account).equals(input.getString("account")))) {
                reply.send(id,false,"changed");
                return;
            }
            byte[] data=connect?null:Base64.decode(input.getString("data"),Base64.NO_WRAP);
            if (!connect && (data.length==0 || data.length>1232)) throw new IllegalArgumentException();
            LocalAssociationScenario scenario=new LocalAssociationScenario(90000);
            active=scenario;
            pending=id;
            request=request>=60000?1000:request+1;
            Intent intent=LocalAssociationIntentCreator.createAssociationIntent(null,scenario.getPort(),scenario.getSession());
            String pkg=target.activity.getPackageName();
            salmon=WalletChecks.isSalmon(pkg);
            if (salmon) intent.addFlags(Intent.FLAG_INCLUDE_STOPPED_PACKAGES);
            app.startActivityForResult(intent.setPackage(pkg).setComponent(target.activity),request);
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
    private void transact(LocalAssociationScenario scenario,WalletLinks.Target target,String previous,byte[] expected,String method,byte[] data) {
        try {
            MobileWalletAdapterClient client=scenario.start().get(45,SECONDS);
            boolean probe="probe".equals(method);
            String chain=probe?DEVNET:MAINNET;
            boolean v1=scenario.getSession().getSessionProperties().protocolVersion==SessionProperties.ProtocolVersion.V1;
            MobileWalletAdapterClient.AuthorizationResult auth=v1?
                client.authorize(IDENTITY,null,"Luma",chain,previous,null,null,null).get(90,SECONDS):
                previous==null?client.authorize(IDENTITY,null,"Luma",probe?"devnet":"mainnet-beta").get(90,SECONDS):
                    client.reauthorize(IDENTITY,null,"Luma",previous).get(90,SECONDS);
            if (auth.accounts.length==0 || auth.authToken.isEmpty()) throw new SecurityException();
            MobileWalletAdapterClient.AuthorizationResult.AuthorizedAccount selected=auth.accounts[0];
            byte[] key=selected.publicKey;
            if (key.length!=32 || expected!=null && !Arrays.equals(expected,key) ||
                    selected.chains!=null && !Arrays.asList(selected.chains).contains(chain)) throw new SecurityException();
            // Devnet verifies discovery and authorization only. Discard the token,
            // do not publish a signer or allow the address to fund a trading session.
            if (probe) {
                if (auth.accounts.length!=1 || Arrays.equals(key,new byte[32])) throw new SecurityException();
                String result=new JSONObject().put("account",encode(key)).put("chain",DEVNET).toString();
                main.post(()->{
                    if (active!=scenario) return;
                    active=null;
                    reply.send(pending,true,result);
                });
                return;
            }
            MobileWalletAdapterClient.GetCapabilitiesResult caps=client.getCapabilities().get(15,SECONDS);
            if (v1 && !Arrays.asList(caps.supportedOptionalFeatures).contains("solana:signTransactions") ||
                    selected.features!=null && !Arrays.asList(selected.features).contains("solana:signTransactions"))
                throw new UnsupportedOperationException();
            boolean messages=selected.features==null || Arrays.asList(selected.features).contains("solana:signMessages");
            JSONObject result=new JSONObject().put("account",encode(key)).put("chain",MAINNET)
                .put("versions",new JSONArray(Arrays.asList(caps.supportedTransactionVersions))).put("messages",messages);
            if (active!=scenario) return;
            if ("transaction".equals(method)) {
                if (!WalletChecks.supports(data,caps.supportedTransactionVersions)) throw new UnsupportedOperationException();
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
                approved=target; token=auth.authToken; account=key;
                active=null;
                reply.send(pending,true,result.toString());
            });
        } catch (Exception error) {
            Throwable cause=error instanceof ExecutionException?error.getCause():error;
            boolean revoked=previous!=null && cause instanceof JsonRpc20RemoteException &&
                ((JsonRpc20RemoteException)cause).code==ProtocolContract.ERROR_AUTHORIZATION_FAILED;
            String code=cause instanceof TimeoutException?"timeout":revoked || cause instanceof SecurityException?"changed":
                cause instanceof UnsupportedOperationException?"unsupported":"rejected";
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
        // Salmon's singleTask MwaActivity can report RESULT_CANCELED as it opens.
        // Only the MWA response, channel closure or timeout ends that association.
        if (salmon) return true;
        LocalAssociationScenario scenario=active;
        // The activity result can arrive just before the final encrypted WebSocket frame.
        if (scenario!=null && code==request) main.postDelayed(()->finish(scenario,"rejected"),750);
        return true;
    }
    void clear() {
        if (active!=null) finish(active,"cancel");
        token=null; approved=null; account=null;
    }
    void destroy() { clear(); worker.shutdownNow(); }
}
