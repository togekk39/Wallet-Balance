package app.luma.wallet;

import java.io.IOException;
import java.util.Locale;
import static app.luma.wallet.WalletChecks.*;

public class WalletChecksTest {
    public static void main(String[] args) throws Exception {
        assert packageFor("salmon").equals("io.salmonwallet.app");
        assert packageFor("salmonTest").equals("io.github.togekk39.salmonwallet.mwatest");
        assert packageFor("salmonCommunity").equals("io.github.togekk39.salmonwallet");
        for (String id:new String[]{"salmon","salmonTest","salmonCommunity"}) {
            assert isSalmon(packageFor(id));
            assert pinKey(id).equals(id+"Fingerprint");
        }
        assert packageFor("gem").equals("com.gemwallet.android");
        assert !isSalmon(GEM) && !isSalmon(null);
        try { pinKey("gem"); throw new AssertionError("Gem cannot be pinned"); }
        catch (IOException expected) { /* not a Salmon package */ }
        for (String id:new String[]{null,"","SALMON","salmonTest ","salmonCommunityFingerprint","other",
                SALMON,SALMON_TEST,SALMON_COMMUNITY,"solana-wallet:/v1/associate/local"}) {
            try { packageFor(id); throw new AssertionError("Unapproved wallet"); }
            catch (IOException expected) { /* closed allowlist */ }
            try { pinKey(id); throw new AssertionError("Unapproved preference"); }
            catch (IOException expected) { /* no arbitrary preference names */ }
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

        // The user approves one package, one complete certificate and the pin visible at review time.
        assert displayFingerprint(digest).equals("BA78 16BF 8F01 CFEA\n4141 40DE 5DAE 2223\n"+
            "B003 61A3 9617 7A9C\nB410 FF61 F200 15AD");
        for (String id:new String[]{"salmon","salmonTest","salmonCommunity"}) {
            SignerReview first=new SignerReview(id,digest,"");
            assert first.pkg.equals(packageFor(id)) && !first.pinned();
            assert first.unchanged(new SignerReview(id,digest,""));
            assert !first.unchanged(new SignerReview(id,GEM_CERT,""));
            assert !first.unchanged(new SignerReview(id,digest,GEM_CERT));
            SignerReview replace=new SignerReview(id,digest,GEM_CERT);
            assert !replace.pinned() && !replace.unchanged(first);
            assert replace.unchanged(new SignerReview(id,digest,GEM_CERT));
            assert !replace.unchanged(new SignerReview(id,digest,digest));
            assert new SignerReview(id,digest,digest).pinned();
        }
        assert !new SignerReview("salmonTest",digest,"").unchanged(new SignerReview("salmon",digest,""));
        for (String id:new String[]{"gem",SALMON_TEST,"anything",null}) {
            try { new SignerReview(id,digest,""); throw new AssertionError("Unsupported signer prompt"); }
            catch (IOException expected) { /* selected Salmon variants only */ }
        }
        for (String bad:new String[]{null,"","123",digest+"\n","!".concat(digest.substring(1))}) {
            try { new SignerReview("salmonTest",bad,""); throw new AssertionError("Malformed certificate"); }
            catch (IOException expected) { /* never present an invalid digest */ }
        }

        // A store, the offline MWA certificate and a manual pin have separate scopes.
        String offline="72f93ce5b571730973014563db7023a821dd42132066a6d5a5e66788b97f7ddb";
        assert acceptsSalmon(SALMON_TEST,offline,"",false);
        assert !acceptsSalmon(SALMON,offline,"",false);
        assert !acceptsSalmon(SALMON_COMMUNITY,offline,"",true);
        assert !acceptsSalmon(SALMON_TEST,digest,"",true);
        assert !acceptsSalmon(SALMON_COMMUNITY,digest,"",true);
        assert acceptsSalmon(SALMON,digest,"",true);
        assert !acceptsSalmon(SALMON,digest,"",false);
        for (String pkg:new String[]{SALMON,SALMON_TEST,SALMON_COMMUNITY}) {
            assert acceptsSalmon(pkg,digest,digest,false);
            assert !acceptsSalmon(pkg,offline,digest,true);
            assert !acceptsSalmon(pkg,digest,null,true);
            assert !acceptsSalmon(pkg,digest," ",true);
            assert !acceptsSalmon(pkg,null,"",true);
            assert !acceptsSalmon(pkg,"bad","",true);
        }
        for (String pkg:new String[]{null,GEM,"salmonTest",SALMON_TEST+".other"}) {
            assert !acceptsSalmon(pkg,offline,offline,true);
            assert !acceptsSalmon(pkg,offline,"",true);
        }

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
        System.out.println("PASS: Salmon variants, signer review and stale confirmation, package-specific pins, Gem, stores and transaction versions");
    }
}
