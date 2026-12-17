package app.luma.wallet;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.ResolveInfo;
import android.content.pm.PackageManager;
import android.content.pm.PackageInfo;
import android.content.pm.Signature;
import android.content.pm.verify.domain.DomainVerificationManager;
import android.content.pm.verify.domain.DomainVerificationUserState;
import android.net.Uri;
import android.os.Build;
import java.io.IOException;
import org.json.JSONObject;

/** The WebView can select a wallet, never an arbitrary URL, package or Intent. */
final class WalletLinks {
    private static final String ONE="so.onekey.app.wallet", KEPLR="com.chainapsis.keplr";
    // OneKeyHQ/app-monorepo release v6.8.0, verified with apksigner.
    private static final String CERT="f5cc38b706a5c1d6f094785dfdf58e093ce3314e35a7f35b2a79c1050c07e384";
    private final Activity app;
    private final PackageManager pm;
    WalletLinks(Activity app) { this.app=app; pm=app.getPackageManager(); }

    private static Intent view(String uri,String pkg) {
        return new Intent(Intent.ACTION_VIEW,Uri.parse(uri)).setPackage(pkg)
            .addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS);
    }
    private boolean resolves(Intent i) { return i.resolveActivity(pm)!=null; }

    // Keep browser handlers and the dedicated OneKey path out of the generic chooser.
    // Never use a pairing URI for package discovery.
    private Intent chooser(Intent pairing) throws IOException {
        java.util.List<ComponentName> excluded=new java.util.ArrayList<>();
        boolean available=false;
        for (ResolveInfo info:pm.queryIntentActivities(view("wc:pair",null),
                PackageManager.MATCH_DEFAULT_ONLY | PackageManager.GET_RESOLVED_FILTER)) {
            String packageName=info.activityInfo.packageName;
            if (!info.activityInfo.exported || ONE.equals(packageName) || info.filter==null ||
                    !info.filter.hasDataScheme("wc") || info.filter.hasDataScheme("https") ||
                    info.filter.hasDataScheme("http") || "wannabit.io.cosmostaion".equals(packageName))
                excluded.add(new ComponentName(packageName,info.activityInfo.name));
            else available=true;
        }
        if (!available) throw new IOException();
        return Intent.createChooser(pairing,"WalletConnect")
            .putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS,excluded.toArray(new ComponentName[0]));
    }

    private boolean verifiedDomain() {
        if (Build.VERSION.SDK_INT>=31) {
            try {
                DomainVerificationUserState state=app.getSystemService(DomainVerificationManager.class)
                    .getDomainVerificationUserState(ONE);
                return state!=null && state.isLinkHandlingAllowed() &&
                    Integer.valueOf(DomainVerificationUserState.DOMAIN_STATE_VERIFIED)
                        .equals(state.getHostToStateMap().get("app.onekey.so"));
            } catch (Exception unavailable) { return false; }
        }
        return false;
    }

    @SuppressWarnings("deprecation")
    private String oneKey() {
        try {
            PackageInfo info=pm.getPackageInfo(ONE,Build.VERSION.SDK_INT>=28 ?
                PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES);
            Signature[] signers=Build.VERSION.SDK_INT>=28 ? info.signingInfo.getApkContentsSigners():info.signatures;
            boolean verified=verifiedDomain();
            if (verified && resolves(view("https://app.onekey.so/wc/connect/wc",ONE))) return "onekeyAppLink";
            StringBuilder hash=new StringBuilder();
            if (signers!=null && signers.length==1) {
                for (byte b:java.security.MessageDigest.getInstance("SHA-256").digest(signers[0].toByteArray()))
                    hash.append(String.format(java.util.Locale.ROOT,"%02x",b&255));
            }
            return (verified || CERT.contentEquals(hash)) && resolves(view("onekey-wallet://wc",ONE)) ?
                "onekey":"unverified";
        } catch (PackageManager.NameNotFoundException missing) { return "missing"; }
        catch (Exception unavailable) { return "unverified"; }
    }

    String options() throws Exception {
        boolean wc;
        try { chooser(view("wc:pair",null)); wc=true; }
        catch (IOException unavailable) { wc=false; }
        return new JSONObject().put("onekey",oneKey())
            .put("keplr",resolves(view("keplrwallet://wcV2",KEPLR)))
            .put("wc",wc)
            .put("mwa",MobileWallet.apps(pm))
            .put("camera",pm.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)).toString();
    }

    void open(String command,String value) throws Exception {
        if ("onekeyDownload".equals(command)) {
            app.startActivity(view("https://onekey.so/download/",null));
            return;
        }
        boolean foreground="walletFocus".equals(command);
        String target=foreground?value:"wcOpen".equals(command)?"wc":
            "onekeyOpen".equals(command)?"onekey":"keplrOpen".equals(command)?"keplr":"";
        String pkg;
        switch(target) {
            case "onekey":
                target=oneKey();
                if (!target.equals("onekey") && !target.equals("onekeyAppLink")) throw new IOException();
                pkg=ONE; break;
            case "keplr": pkg=KEPLR; break;
            case "wc": pkg=null; break;
            default: throw new IOException();
        }
        if (foreground) {
            if (pkg==null) throw new IOException();
            Intent launch=pm.getLaunchIntentForPackage(pkg);
            if (launch==null) throw new IOException();
            app.startActivity(launch);
            return;
        }
        Intent intent=view(Trading.walletLink(target,value),pkg);
        if (!resolves(intent)) throw new IOException();
        app.startActivity(pkg==null?chooser(intent):intent);
    }
}
