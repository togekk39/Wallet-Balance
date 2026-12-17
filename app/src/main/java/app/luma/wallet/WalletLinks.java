package app.luma.wallet;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.PackageInfo;
import android.content.pm.Signature;
import android.content.pm.verify.domain.DomainVerificationManager;
import android.content.pm.verify.domain.DomainVerificationUserState;
import android.net.Uri;
import android.os.Build;
import java.io.IOException;
import org.json.JSONObject;

/** Only these two Android wallet packages may receive a fresh pairing URI. */
final class WalletLinks {
    private static final String ONE="so.onekey.app.wallet", GEM="com.gemwallet.android";
    // apksigner verify --print-certs on the OneKey 6.8.0 and Gem Wallet 1.3.100 release APKs.
    private static final String ONE_CERT="f5cc38b706a5c1d6f094785dfdf58e093ce3314e35a7f35b2a79c1050c07e384";
    private static final String GEM_CERT="b57d7024a923b36a3538e19ed2199ec1e2003b73601e9b0fd7d2affaafa1717b";
    private final Activity app;
    private final PackageManager pm;
    WalletLinks(Activity app) { this.app=app; pm=app.getPackageManager(); }

    private static Intent view(String uri,String pkg) {
        return new Intent(Intent.ACTION_VIEW,Uri.parse(uri)).setPackage(pkg)
            .addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS);
    }
    private boolean resolves(Intent i) { return i.resolveActivity(pm)!=null; }

    private boolean verifiedDomain(String pkg,String host) {
        if (Build.VERSION.SDK_INT>=31) {
            try {
                DomainVerificationUserState state=app.getSystemService(DomainVerificationManager.class)
                    .getDomainVerificationUserState(pkg);
                return state!=null && state.isLinkHandlingAllowed() &&
                    Integer.valueOf(DomainVerificationUserState.DOMAIN_STATE_VERIFIED)
                        .equals(state.getHostToStateMap().get(host));
            } catch (Exception unavailable) { return false; }
        }
        return false;
    }

    @SuppressWarnings("deprecation")
    private String route(String pkg) {
        try {
            boolean gem=GEM.equals(pkg);
            PackageInfo info=pm.getPackageInfo(pkg,Build.VERSION.SDK_INT>=28 ?
                PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES);
            boolean verified=verifiedDomain(pkg,gem?"gemwallet.com":"app.onekey.so");
            if (!gem && verified && resolves(view("https://app.onekey.so/wc/connect/wc",ONE))) return "onekeyAppLink";
            if (!verified) {
                Signature[] signers=Build.VERSION.SDK_INT>=28 ? info.signingInfo.getApkContentsSigners():info.signatures;
                if (signers==null || signers.length!=1) return "unverified";
                StringBuilder hash=new StringBuilder();
                for (byte b:java.security.MessageDigest.getInstance("SHA-256").digest(signers[0].toByteArray()))
                    hash.append(String.format(java.util.Locale.ROOT,"%02x",b&255));
                if (!(gem?GEM_CERT:ONE_CERT).contentEquals(hash)) return "unverified";
            }
            if (!resolves(view(gem?"wc:pair":"onekey-wallet://wc",pkg))) return "unavailable";
            return gem?"gem":"onekey";
        } catch (PackageManager.NameNotFoundException missing) { return "missing"; }
        catch (Exception unavailable) { return "unverified"; }
    }

    String options() throws Exception {
        return new JSONObject().put("gem",route(GEM)).put("onekey",route(ONE)).toString();
    }

    void open(String command,String value) throws Exception {
        if ("onekeyDownload".equals(command) || "gemDownload".equals(command)) {
            String official="gemDownload".equals(command)?
                "https://play.google.com/store/apps/details?id=com.gemwallet.android":"https://onekey.so/download/";
            app.startActivity(view(official,null));
            return;
        }
        boolean foreground="walletFocus".equals(command);
        String target=foreground?value:"gemOpen".equals(command)?"gem":"onekeyOpen".equals(command)?"onekey":"";
        if (!"gem".equals(target) && !"onekey".equals(target)) throw new IOException();
        String pkg="gem".equals(target)?GEM:ONE;
        // Revalidate after the chooser, also when bringing a signing request to the foreground.
        String route=route(pkg);
        if (!target.equals(route) && !("onekey".equals(target) && "onekeyAppLink".equals(route))) throw new IOException();
        if (foreground) {
            Intent launch=pm.getLaunchIntentForPackage(pkg);
            if (launch==null) throw new IOException();
            app.startActivity(launch);
        } else {
            app.startActivity(view(Trading.walletLink(route,value),pkg));
        }
    }
}
