package com.apihub.client.runtime;

import android.app.Activity;
import android.graphics.Color;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.lang.ref.WeakReference;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * Keeps provider cookies inside an app-owned WebView. API requests execute in that
 * WebView's origin; cookies are never copied to the gateway process or remote host.
 */
public final class ProviderWebViewController {
    private static final String PROVIDER = "chatgpt";
    private static final String START_URL = "https://chatgpt.com/";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static volatile ProviderWebViewController instance;
    private WeakReference<Activity> activityRef = new WeakReference<>(null);
    private WebView webView;
    private FrameLayout overlay;
    private LinearLayout loginBar;
    private volatile StreamHandle active;
    private volatile String pageUrl = "";

    public static synchronized ProviderWebViewController get() {
        if (instance == null) instance = new ProviderWebViewController();
        return instance;
    }

    public void attach(Activity activity) {
        activityRef = new WeakReference<>(activity);
        MAIN.post(() -> ensureWebView(activity));
    }

    public boolean isConnected() {
        String cookie = CookieManager.getInstance().getCookie(START_URL);
        return cookie != null && cookie.contains("__Secure-next-auth.session-token=");
    }

    public String providerStatus() {
        return isConnected() ? "connected" : "not_connected";
    }

    public void openLogin() {
        Activity activity = activityRef.get();
        if (activity == null) throw new IllegalStateException("API Hub activity is not attached");
        MAIN.post(() -> {
            ensureWebView(activity);
            overlay.setBackgroundColor(Color.WHITE);
            overlay.setVisibility(View.VISIBLE);
            overlay.setClickable(true);
            loginBar.setVisibility(View.VISIBLE);
            webView.setAlpha(1f);
            webView.setClickable(true);
            webView.setFocusable(true);
            webView.setLayoutParams(new LinearLayout.LayoutParams(-1, 0, 1));
            if (webView.getUrl() == null || !webView.getUrl().contains("chatgpt.com")) {
                webView.loadUrl(START_URL);
            }
        });
    }

    public void closeLogin() {
        MAIN.post(this::hideLoginOverlay);
    }

    private void hideLoginOverlay() {
        if (overlay == null || webView == null) return;
        if (loginBar != null) loginBar.setVisibility(View.GONE);
        overlay.setBackgroundColor(Color.TRANSPARENT);
        overlay.setClickable(false);
        webView.setAlpha(0.01f);
        webView.setClickable(false);
        webView.setFocusable(false);
        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(1, 1, Gravity.TOP | Gravity.START);
        webView.setLayoutParams(params);
        overlay.setVisibility(View.VISIBLE);
    }

    public void clearSession() {
        MAIN.post(() -> {
            CookieManager.getInstance().setAcceptCookie(true);
            CookieManager.getInstance().removeAllCookies(null);
            CookieManager.getInstance().flush();
            if (webView != null) webView.loadUrl(START_URL);
        });
    }

    public StreamHandle startChat(String prompt) {
        if (!isConnected()) {
            StreamHandle failed = new StreamHandle();
            failed.finish("ChatGPT is not connected. Open API Hub and sign in first.");
            return failed;
        }
        StreamHandle handle = new StreamHandle();
        active = handle;
        Activity activity = activityRef.get();
        if (activity == null) {
            handle.finish("API Hub UI is not attached. Open the app once to initialize the provider session.");
            return handle;
        }
        MAIN.post(() -> {
            ensureWebView(activity);
            if (webView.getUrl() == null || !webView.getUrl().contains("chatgpt.com")) {
                webView.loadUrl(START_URL);
                waitForPageThenSend(handle, prompt, 0);
            } else {
                evaluateChat(handle, prompt);
            }
        });
        return handle;
    }

    private void waitForPageThenSend(StreamHandle handle, String prompt, int attempts) {
        if (handle.isDone()) return;
        if (webView != null && webView.getUrl() != null && webView.getUrl().contains("chatgpt.com") && webView.getProgress() >= 70) {
            evaluateChat(handle, prompt);
            return;
        }
        if (attempts >= 40) {
            handle.finish("ChatGPT page did not become ready. Reopen the login panel and check your connection.");
            return;
        }
        MAIN.postDelayed(() -> waitForPageThenSend(handle, prompt, attempts + 1), 500);
    }

    private void evaluateChat(StreamHandle handle, String prompt) {
        if (webView == null || !webView.getUrl().contains("chatgpt.com")) {
            handle.finish("ChatGPT session page is unavailable. Sign in again.");
            return;
        }
        String script = "(async()=>{try{" +
            "const input=()=>document.querySelector('#prompt-textarea')||document.querySelector('[contenteditable=\"true\"]')||document.querySelector('textarea');" +
            "const el=input();if(!el){window.ApiHubNative.onDone('LOGIN_REQUIRED');return;}" +
            "const before=document.querySelectorAll('[data-message-author-role=assistant]').length;" +
            "el.focus();if(el.tagName==='TEXTAREA'||el.tagName==='INPUT'){const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')?.set; if(setter&&el.tagName==='TEXTAREA')setter.call(el," + org.json.JSONObject.quote(prompt) + ");else el.value=" + org.json.JSONObject.quote(prompt) + ";}" +
            "else{document.execCommand('selectAll',false,null);document.execCommand('insertText',false," + org.json.JSONObject.quote(prompt) + ");}" +
            "el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:null}));" +
            "await new Promise(r=>setTimeout(r,250));" +
            "const send=document.querySelector('button[data-testid=send-button]')||document.querySelector('button[aria-label*=Send]')||el.closest('form')?.querySelector('button[type=submit]');" +
            "if(!send){window.ApiHubNative.onDone('SEND_BUTTON_NOT_FOUND');return;}send.click();" +
            "let last='',stable=0,started=Date.now(),seen=false;" +
            "while(Date.now()-started<120000){" +
            "await new Promise(r=>setTimeout(r,350));" +
            "const nodes=document.querySelectorAll('[data-message-author-role=assistant]');" +
            "const node=nodes.length?nodes[nodes.length-1]:null;" +
            "const value=(node?.innerText||node?.textContent||'').trim();" +
            "const isNew=nodes.length>before;" +
            "if(isNew&&value){seen=true;if(value.startsWith(last)){const delta=value.slice(last.length);if(delta)window.ApiHubNative.onDelta(delta);}else if(!last){window.ApiHubNative.onDelta(value);}last=value;}" +
            "const busy=!!document.querySelector('button[data-testid=stop-button],button[aria-label*=Stop],button[aria-label*=stop]');" +
            "if(seen&&!busy&&value===last){stable++;if(stable>=4){window.ApiHubNative.onDone('');return;}}else stable=0;" +
            "}" +
            "window.ApiHubNative.onDone(seen?'TIMEOUT':'NO_ASSISTANT_RESPONSE');" +
            "}catch(e){window.ApiHubNative.onDone(String(e&&e.message||e));}})();";
        webView.evaluateJavascript(script, null);
    }

    private void ensureWebView(Activity activity) {
        if (webView != null && overlay != null) return;
        FrameLayout root = activity.findViewById(android.R.id.content);
        overlay = new FrameLayout(activity);
        overlay.setBackgroundColor(Color.WHITE);
        LinearLayout shell = new LinearLayout(activity);
        shell.setOrientation(LinearLayout.VERTICAL);
        TextView title = new TextView(activity);
        title.setText("登录 ChatGPT · 登录态仅保存在本机");
        title.setTextColor(Color.BLACK);
        title.setTextSize(15);
        title.setPadding(16, 16, 16, 16);
        Button done = new Button(activity);
        done.setText("完成登录");
        done.setOnClickListener(v -> hideLoginOverlay());
        LinearLayout bar = new LinearLayout(activity);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.addView(title, new LinearLayout.LayoutParams(0, -2, 1));
        bar.addView(done, new LinearLayout.LayoutParams(-2, -2));
        shell.addView(bar, new LinearLayout.LayoutParams(-1, -2));
        webView = new WebView(activity);
        webView.getSettings().setJavaScriptEnabled(true);
        webView.getSettings().setDomStorageEnabled(true);
        webView.getSettings().setDatabaseEnabled(true);
        CookieManager.getInstance().setAcceptCookie(true);
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                pageUrl = url == null ? "" : url;
                if (url == null || !url.startsWith("https://chatgpt.com/")) {
                    view.removeJavascriptInterface("ApiHubNative");
                }
            }
            @Override public void onPageFinished(WebView view, String url) {
                pageUrl = url == null ? "" : url;
                if (url != null && url.startsWith("https://chatgpt.com/")) {
                    view.addJavascriptInterface(new NativeCallbacks(), "ApiHubNative");
                }
                CookieManager.getInstance().flush();
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String scheme = request.getUrl().getScheme();
                return !"https".equalsIgnoreCase(scheme);
            }
        });
        shell.addView(webView, new LinearLayout.LayoutParams(-1, 0, 1));
        overlay.addView(shell, new FrameLayout.LayoutParams(-1, -1));
        root.addView(overlay, new FrameLayout.LayoutParams(-1, -1));
        overlay.setVisibility(View.GONE);
    }

    private final class NativeCallbacks {
        @JavascriptInterface public void onDelta(String delta) {
            StreamHandle handle = active;
            if (handle != null && delta != null && !delta.isEmpty()) handle.delta(delta);
        }
        @JavascriptInterface public void onDone(String error) {
            StreamHandle handle = active;
            if (handle != null) handle.finish(error == null ? "" : error);
            active = null;
        }
    }

    public static final class StreamHandle {
        private static final String DONE = "\u0000DONE";
        private final LinkedBlockingQueue<String> queue = new LinkedBlockingQueue<>();
        private volatile boolean done;
        void delta(String value) { if (!done) queue.offer(value); }
        void finish(String error) {
            if (done) return;
            done = true;
            queue.offer(DONE + (error == null || error.isEmpty() ? "" : ":" + error));
        }
        public boolean isDone() { return done; }
        public String next(long timeoutMs) throws InterruptedException { return queue.poll(timeoutMs, TimeUnit.MILLISECONDS); }
        public static boolean isTerminal(String value) { return value != null && value.startsWith(DONE); }
        public static String terminalError(String value) { return value != null && value.startsWith(DONE + ":") ? value.substring(DONE.length() + 1) : ""; }
    }
}
