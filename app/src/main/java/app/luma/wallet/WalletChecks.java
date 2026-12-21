package app.luma.wallet;

import java.io.IOException;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Locale;

/** No caller-provided package names, intent URIs or arbitrary transaction versions. */
final class WalletChecks {
    static final String SALMON="io.salmonwallet.app", GEM="com.gemwallet.android";
    static final String SALMON_TEST="io.github.togekk39.salmonwallet.mwatest";
    static final String SALMON_COMMUNITY="io.github.togekk39.salmonwallet";
    // togekk39/salmon-wallet-android-build@5eb852df16c3dd4316aa1b3692b441bc78739e55/config/mwa-signer.json
    static final String SALMON_TEST_CERT="72f93ce5b571730973014563db7023a821dd42132066a6d5a5e66788b97f7ddb";
    static final String PLAY="com.android.vending", DAPP_STORE="com.solanamobile.dappstore";
    // Google Play client, android/security-certification-resources, package_whitelists.py.
    static final String PLAY_CERT="f0fd6c5b410f25cb25c3b53346c8972fae30f8ee7411df910480ad6b2d60db83";
    // apksigner verify --print-certs on Gem Wallet 1.3.100.
    static final String GEM_CERT="b57d7024a923b36a3538e19ed2199ec1e2003b73601e9b0fd7d2affaafa1717b";

    static String packageFor(String wallet) throws IOException {
        if ("salmon".equals(wallet)) return SALMON;
        if ("salmonTest".equals(wallet)) return SALMON_TEST;
        if ("salmonCommunity".equals(wallet)) return SALMON_COMMUNITY;
        if ("gem".equals(wallet)) return GEM;
        throw new IOException();
    }

    static boolean isSalmon(String pkg) {
        return SALMON.equals(pkg) || SALMON_TEST.equals(pkg) || SALMON_COMMUNITY.equals(pkg);
    }

    static String pinKey(String wallet) throws IOException {
        if (!isSalmon(packageFor(wallet))) throw new IOException();
        // Keep the original Play/dApp Store preference scoped to io.salmonwallet.app.
        return wallet+"Fingerprint";
    }

    /** Immutable identity shown by the native trust prompt. Never supplied by the WebView. */
    static final class SignerReview {
        final String wallet, pkg, signer, previous;

        SignerReview(String wallet,String signer,String previous) throws IOException {
            pkg=packageFor(wallet);
            if (!isSalmon(pkg) || !isFingerprint(signer) || previous==null ||
                    !previous.isEmpty() && !isFingerprint(previous)) throw new IOException();
            this.wallet=wallet;
            this.signer=signer;
            this.previous=previous;
        }

        boolean pinned() { return matchesPin(previous,signer); }

        boolean unchanged(SignerReview current) {
            return pkg.equals(current.pkg) && signer.equals(current.signer) && previous.equals(current.previous);
        }
    }

    static boolean acceptsSalmon(String pkg,String signer,String pin,boolean trustedStore) {
        if (!isSalmon(pkg) || pin==null || signer==null || !signer.matches("[0-9a-f]{64}")) return false;
        if (!pin.isEmpty()) return matchesPin(pin,signer);
        return SALMON.equals(pkg) && trustedStore || SALMON_TEST.equals(pkg) && SALMON_TEST_CERT.equals(signer);
    }

    static String fingerprint(byte[] certificate) throws Exception {
        StringBuilder hex=new StringBuilder(64);
        for (byte b:MessageDigest.getInstance("SHA-256").digest(certificate))
            hex.append(String.format(Locale.ROOT,"%02x",b&255));
        return hex.toString();
    }

    private static boolean isFingerprint(String value) {
        return value!=null && value.matches("[0-9a-fA-F]{64}");
    }

    static boolean matchesPin(String value,String signer) {
        return isFingerprint(value) && value.equalsIgnoreCase(signer);
    }

    static String displayFingerprint(String hex) {
        StringBuilder text=new StringBuilder();
        for (int i=0;i<hex.length();i+=4) {
            if (i!=0) text.append(i%16==0?'\n':' ');
            text.append(hex,i,i+4);
        }
        return text.toString().toUpperCase(Locale.ROOT);
    }

    static boolean acceptsStore(String installer,String initiator,boolean signedByPlay,boolean systemApp) {
        if (installer==null || !installer.equals(initiator)) return false;
        return PLAY.equals(installer) && signedByPlay || DAPP_STORE.equals(installer) && systemApp;
    }

    static boolean supports(byte[] wire,Object[] versions) {
        // The Solana packet limit keeps the signature count within one shortvec byte.
        if (wire.length==0 || wire.length>1232 || wire[0]<=0) return false;
        int offset=1+64*wire[0];
        if (offset>=wire.length) return false;
        int prefix=wire[offset]&255;
        return prefix<128 ? Arrays.asList(versions).contains("legacy") :
            prefix==128 && Arrays.asList(versions).contains(0);
    }
}
