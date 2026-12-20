package app.luma.wallet;

import java.io.IOException;
import java.util.Locale;
import static app.luma.wallet.WalletChecks.*;

public class WalletChecksTest {
    public static void main(String[] args) throws Exception {
        assert packageFor("salmon").equals("io.salmonwallet.app");
        assert packageFor("gem").equals("com.gemwallet.android");
        for (String id:new String[]{null,"","SALMON","other",SALMON,"solana-wallet:/v1/associate/local"}) {
            try { packageFor(id); throw new AssertionError("Unapproved wallet"); }
            catch (IOException expected) { /* closed allowlist */ }
        }
        assert acceptsStore(PLAY,PLAY,true,false);
        assert !acceptsStore(PLAY,PLAY,false,true);
        assert acceptsStore(DAPP_STORE,DAPP_STORE,false,true);
        assert !acceptsStore(DAPP_STORE,DAPP_STORE,true,false);
        assert !acceptsStore(PLAY,DAPP_STORE,true,true);
        assert !acceptsStore(PLAY,null,true,true);
        assert !acceptsStore(null,null,true,true);
        assert !acceptsStore("unknown","unknown",true,true);

        String digest=fingerprint(new byte[]{97,98,99});
        assert digest.equals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert matchesPin(digest,digest);
        assert matchesPin(digest.toUpperCase(Locale.ROOT),digest);
        for (String candidate:new String[]{null,"",digest.substring(1),digest+"\n"," "+digest,GEM_CERT})
            assert !matchesPin(candidate,digest);
        assert !matchesPin(digest,fingerprint(new byte[]{97,98,99,0}));

        Object[] legacy={"legacy"},v0={0},both={"legacy",0};
        byte[] tx=new byte[225];
        tx[0]=2;
        tx[129]=2;
        assert supports(tx,legacy) && supports(tx,both) && !supports(tx,v0);
        tx[129]=(byte)128;
        assert supports(tx,v0) && supports(tx,both) && !supports(tx,legacy);
        tx[129]=(byte)129;
        assert !supports(tx,both);
        tx[0]=4;
        assert !supports(tx,both);
        assert !supports(new byte[0],both);
        assert !supports(new byte[225],both);
        System.out.println("PASS: Salmon and Gem targets, store identities, signer pins and transaction versions");
    }
}
