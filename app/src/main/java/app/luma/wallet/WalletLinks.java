package app.luma.wallet;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.InstallSourceInfo;
import android.content.pm.PackageManager;
import android.content.pm.PackageInfo;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.content.pm.verify.domain.DomainVerificationManager;
import android.content.pm.verify.domain.DomainVerificationUserState;
import android.net.Uri;
import android.os.Build;
import java.io.IOException;
import org.json.JSONObject;
import static app.luma.wallet.WalletChecks.*;

/** Only verified, explicitly selected packages may receive a local association. */
final class WalletLinks {
    private static final String PIN="salmonFingerprint";
    private final Activity app;
    private final PackageManager pm;
    private final SharedPreferences preferences;
    WalletLinks(Activity app) {
        this.app=app;
        pm=app.getPackageManager();
        preferences=app.getPreferences(Activity.MODE_PRIVATE);
    }

    static final class Target {
        final ComponentName activity;
        final String signer;
        Target(ComponentName activity,String signer) { this.activity=activity; this.signer=signer; }
        boolean sameWallet(Target previous) {
            return previous!=null && activity.equals(previous.activity) && signer.equals(previous.signer);
        }
    }

    private boolean verifiedGemDomain() {
        if (Build.VERSION.SDK_INT>=31) {
            try {
                DomainVerificationUserState state=app.getSystemService(DomainVerificationManager.class)
                    .getDomainVerificationUserState(GEM);
                return state!=null && state.isLinkHandlingAllowed() &&
                    Integer.valueOf(DomainVerificationUserState.DOMAIN_STATE_VERIFIED)
                        .equals(state.getHostToStateMap().get("gemwallet.com"));
            } catch (Exception unavailable) { return false; }
        }
        return false;
    }

    @SuppressWarnings("deprecation")
    private String signer(String pkg) throws Exception {
        PackageInfo info=pm.getPackageInfo(pkg,Build.VERSION.SDK_INT>=28 ?
            PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES);
        Signature[] signers=Build.VERSION.SDK_INT>=28 ? info.signingInfo.getApkContentsSigners():info.signatures;
        if (signers==null || signers.length!=1) throw new IOException();
        return fingerprint(signers[0].toByteArray());
    }

    // Salmon's Play and dApp Store builds use separate signing identities.
    // Use Android's recorded initiator, not the mutable installer name alone.
    private boolean trustedStore() {
        if (Build.VERSION.SDK_INT<30) return false;
        try {
            InstallSourceInfo source=pm.getInstallSourceInfo(SALMON);
            String initiator=source.getInitiatingPackageName();
            boolean play=false,system=false;
            if (PLAY.equals(initiator)) {
                SigningInfo signing=source.getInitiatingPackageSigningInfo();
                if (signing==null || signing.hasMultipleSigners()) return false;
                for (Signature cert:signing.getSigningCertificateHistory())
                    if (PLAY_CERT.equals(fingerprint(cert.toByteArray()))) play=true;
            } else if (DAPP_STORE.equals(initiator)) {
                int flags=pm.getApplicationInfo(DAPP_STORE,0).flags;
                system=(flags&(ApplicationInfo.FLAG_SYSTEM|ApplicationInfo.FLAG_UPDATED_SYSTEM_APP))!=0;
            }
            return acceptsStore(source.getInstallingPackageName(),initiator,play,system);
        } catch (Exception unavailable) { return false; }
    }

    private Target resolve(String pkg) throws Exception {
        String signer=signer(pkg);
        if (SALMON.equals(pkg)) {
            String pin=preferences.getString(PIN,"");
            if (!(pin.isEmpty()?trustedStore():matchesPin(pin,signer))) throw new IOException();
        } else if (!GEM.equals(pkg) || !(GEM_CERT.equals(signer) || verifiedGemDomain())) {
            throw new IOException();
        }
        Intent association=new Intent(Intent.ACTION_VIEW,Uri.parse("solana-wallet:/v1/associate/local?association=&port=0"))
            .addCategory(Intent.CATEGORY_BROWSABLE).setPackage(pkg);
        ComponentName component=association.resolveActivity(pm);
        return component!=null && pkg.equals(component.getPackageName()) ? new Target(component,signer) : null;
    }

    private String route(String pkg) {
        try { return resolve(pkg)==null?"installed":"mwa"; }
        catch (PackageManager.NameNotFoundException missing) { return "missing"; }
        catch (Exception unavailable) { return "unverified"; }
    }

    String options() throws Exception {
        // Only echo the user's saved value, never suggest the installed APK's untrusted signer.
        return new JSONObject().put("gem",route(GEM)).put("salmon",route(SALMON))
            .put(PIN,preferences.getString(PIN,"")).toString();
    }

    void pin(String value) throws Exception {
        SharedPreferences.Editor editor=preferences.edit();
        if ("".equals(value)) editor.remove(PIN);
        else {
            String installed=signer(SALMON);
            if (!matchesPin(value,installed)) throw new IOException();
            editor.putString(PIN,installed);
        }
        if (!editor.commit()) throw new IOException();
    }

    Target localTarget(String wallet) throws Exception {
        Target target=resolve(packageFor(wallet));
        if (target==null) throw new IOException();
        return target;
    }

    String open(String command,String value) throws IOException {
        if (!"".equals(value)) throw new IOException();
        String pkg;
        if ("salmonDownload".equals(command)) pkg=SALMON;
        else if ("gemDownload".equals(command)) pkg=GEM;
        else throw new IOException();
        String official="https://play.google.com/store/apps/details?id="+pkg;
        app.startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(official))
            .addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS));
        return "";
    }
}
