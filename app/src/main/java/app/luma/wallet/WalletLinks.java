package app.luma.wallet;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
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

/** Only verified, explicitly selected packages may receive a local association. */
final class WalletLinks {
    private static final String ONE="so.onekey.app.wallet", GEM="com.gemwallet.android";
    private static final String TRADING_PAGE="https://togekk39.github.io/Wallet-Balance/";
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
            if (!verified) {
                Signature[] signers=Build.VERSION.SDK_INT>=28 ? info.signingInfo.getApkContentsSigners():info.signatures;
                if (signers==null || signers.length!=1) return "unverified";
                StringBuilder hash=new StringBuilder();
                for (byte b:java.security.MessageDigest.getInstance("SHA-256").digest(signers[0].toByteArray()))
                    hash.append(String.format(java.util.Locale.ROOT,"%02x",b&255));
                if (!(gem?GEM_CERT:ONE_CERT).contentEquals(hash)) return "unverified";
            }
            return resolves(view("solana-wallet:/v1/associate/local?association=&port=0",pkg)) ? "mwa" : "installed";
        } catch (PackageManager.NameNotFoundException missing) { return "missing"; }
        catch (Exception unavailable) { return "unverified"; }
    }

    String options() throws Exception {
        return new JSONObject().put("gem",route(GEM)).put("onekey",route(ONE)).toString();
    }

    String localPackage(String wallet) throws IOException {
        String pkg="onekey".equals(wallet)?ONE:"gem".equals(wallet)?GEM:null;
        if (pkg==null || !"mwa".equals(route(pkg))) throw new IOException();
        return pkg;
    }

    private Intent tradingPage() {
        // Never ask the default browser, a chooser or another wallet to handle this URL.
        Intent page=new Intent(Intent.ACTION_VIEW,Uri.parse(TRADING_PAGE)).setPackage(ONE)
            .addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ComponentName target=page.resolveActivity(pm);
        return target!=null && ONE.equals(target.getPackageName()) ? page.setComponent(target) : null;
    }

    String open(String command,String value) throws Exception {
        if (!"".equals(value)) throw new IOException();
        if ("onekeyDownload".equals(command) || "gemDownload".equals(command)) {
            String official="gemDownload".equals(command)?
                "https://play.google.com/store/apps/details?id=com.gemwallet.android":"https://onekey.so/download/";
            app.startActivity(view(official,null));
            return "";
        }
        if (!"onekeyBrowser".equals(command)) throw new IOException();
        String status=route(ONE);
        if (!"installed".equals(status) && !"mwa".equals(status)) return status;
        Intent page=tradingPage();
        if (page!=null) {
            try {
                app.startActivity(page);
                return "page";
            } catch (ActivityNotFoundException unavailable) {
                // The handler may have changed since resolution.
            }
        }
        // OneKey 6.8 has no general URL handler. Resume its task without resetting it.
        // The wallet controls which tab or screen it restores.
        Intent launch=pm.getLaunchIntentForPackage(ONE);
        if (launch==null || launch.getComponent()==null ||
                !ONE.equals(launch.getComponent().getPackageName())) throw new IOException();
        app.startActivity(launch);
        return "wallet";
    }
}
