package app.luma.wallet;

import java.io.IOException;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Locale;

/** No caller-provided package names, intent URIs or arbitrary transaction versions. */
final class WalletChecks {
    static final String SALMON="io.salmonwallet.app", GEM="com.gemwallet.android";
    static final String PLAY="com.android.vending", DAPP_STORE="com.solanamobile.dappstore";
    // Google Play client, android/security-certification-resources, package_whitelists.py.
    static final String PLAY_CERT="f0fd6c5b410f25cb25c3b53346c8972fae30f8ee7411df910480ad6b2d60db83";
    // apksigner verify --print-certs on Gem Wallet 1.3.100.
    static final String GEM_CERT="b57d7024a923b36a3538e19ed2199ec1e2003b73601e9b0fd7d2affaafa1717b";

    static String packageFor(String wallet) throws IOException {
        if ("salmon".equals(wallet)) return SALMON;
        if ("gem".equals(wallet)) return GEM;
        throw new IOException();
    }

    static String fingerprint(byte[] certificate) throws Exception {
        StringBuilder hex=new StringBuilder(64);
        for (byte b:MessageDigest.getInstance("SHA-256").digest(certificate))
            hex.append(String.format(Locale.ROOT,"%02x",b&255));
        return hex.toString();
    }

    static boolean matchesPin(String value,String signer) {
        return value!=null && value.matches("[0-9a-fA-F]{64}") && value.equalsIgnoreCase(signer);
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
