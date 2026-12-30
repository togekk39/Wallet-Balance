package app.luma.wallet;

import android.annotation.SuppressLint;
import android.content.Context;
import android.util.Base64;
import android.view.View;
import android.webkit.*;
import java.io.IOException;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Both the screen and the service load only bundled assets. Each gets its own bridge. */
final class LocalWeb {
    static final String ORIGIN = "https://appassets.androidplatform.net/";

    interface Bridge {
        @JavascriptInterface void post(int id, String op, String value);
    }

    @SuppressLint("SetJavaScriptEnabled")
    static WebView create(Context context, Bridge bridge, Runnable rendererGone) {
        WebView web = new WebView(context);
        web.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        web.setSaveEnabled(false);
        WebSettings s = web.getSettings();
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setJavaScriptEnabled(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setGeolocationEnabled(false);
        s.setDomStorageEnabled(false);
        CookieManager.getInstance().setAcceptCookie(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                rendererGone.run();
                return true;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (url.startsWith(ORIGIN)) {
                    String path = url.substring(ORIGIN.length());
                    if (path.matches("(vendor/)?[a-zA-Z0-9_-]+\\.(html|js|css|svg)")) {
                        String mime = path.endsWith(".js") ? "application/javascript" : path.endsWith(".css") ?
                            "text/css" : path.endsWith(".svg") ? "image/svg+xml" : "text/html";
                        try { return new WebResourceResponse(mime,"UTF-8",context.getAssets().open(path)); }
                        catch (IOException ignored) { /* deny below */ }
                    }
                }
                return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",null,null);
            }
        });
        web.addJavascriptInterface(bridge, "Luma");
        return web;
    }

    static String response(int id, boolean ok, String value, int status, long retryAfterMs) {
        return response(id,ok,value,status,retryAfterMs,null);
    }
    static String response(int id,boolean ok,String value,int status,long retryAfterMs,RpcTrace trace) {
        String data = Base64.encodeToString(value.getBytes(UTF_8),Base64.NO_WRAP);
        String extra=trace==null || trace.via.isEmpty() && trace.issue.isEmpty() ? "" :
            ",{via:"+org.json.JSONObject.quote(trace.via)+",issue:"+org.json.JSONObject.quote(trace.issue)+"}";
        return "window.receive(" + id + "," + ok + ",'" + data + "'," + status + "," + retryAfterMs + extra + ")";
    }
}
