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
    private PackageInfo installation(String pkg) throws PackageManager.NameNotFoundException {
        return pm.getPackageInfo(pkg,Build.VERSION.SDK_INT>=28 ?
            PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES);
    }

    @SuppressWarnings("deprecation")
    private String signer(PackageInfo info) throws Exception {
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

    private Target resolve(String wallet) throws Exception {
        String pkg=packageFor(wallet);
        PackageInfo info=installation(pkg);
        Intent association=new Intent(Intent.ACTION_VIEW,Uri.parse("solana-wallet:/v1/associate/local?association=&port=0"))
            .addCategory(Intent.CATEGORY_BROWSABLE).setPackage(pkg);
        if (isSalmon(pkg)) association.addFlags(Intent.FLAG_INCLUDE_STOPPED_PACKAGES);
        ComponentName component=association.resolveActivity(pm);
        if (component==null || !pkg.equals(component.getPackageName())) return null;

        String signer=signer(info);
        if (isSalmon(pkg)) {
            String pin=preferences.getString(pinKey(wallet),"");
            boolean store=SALMON.equals(pkg) && pin.isEmpty() && trustedStore();
            if (!acceptsSalmon(pkg,signer,pin,store)) throw new IOException();
        } else if (!GEM.equals(pkg) || !(GEM_CERT.equals(signer) || verifiedGemDomain())) {
            throw new IOException();
        }
        return new Target(component,signer);
    }

    private String route(String wallet) {
        try { return resolve(wallet)==null?"installed":"mwa"; }
        catch (PackageManager.NameNotFoundException missing) { return "missing"; }
        catch (Exception unavailable) { return "unverified"; }
    }

    String options() throws Exception {
        // Untrusted fingerprints stay in the native prompt, outside the WebView.
        JSONObject result=new JSONObject().put("gem",route("gem"));
        for (String wallet:new String[]{"salmon","salmonTest","salmonCommunity"}) {
            String key=pinKey(wallet);
            result.put(wallet,route(wallet)).put(key,preferences.getString(key,""));
        }
        return result.toString();
    }

    SignerReview review(String wallet) throws Exception {
        String previous=preferences.getString(pinKey(wallet),"");
        return new SignerReview(wallet,signer(installation(packageFor(wallet))),previous);
    }

    void confirm(SignerReview shown) throws Exception {
        // Re-read both inputs. The APK or the saved pin may have changed while the dialog was open.
        SignerReview current=review(shown.wallet);
        if (!shown.unchanged(current)) throw new IOException();
        if (!current.pinned()) savePin(current.wallet,current.signer);
    }

    void pin(String wallet,String value) throws Exception {
        if (!"".equals(value)) {
            String installed=review(wallet).signer;
            if (!matchesPin(value,installed)) throw new IOException();
            value=installed;
        }
        savePin(wallet,value);
    }

    private void savePin(String wallet,String value) throws Exception {
        String key=pinKey(wallet);
        SharedPreferences.Editor editor=preferences.edit();
        if (value.isEmpty()) editor.remove(key);
        else editor.putString(key,value);
        if (!editor.commit()) throw new IOException();
    }

    Target localTarget(String wallet) throws Exception {
        Target target=resolve(wallet);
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
