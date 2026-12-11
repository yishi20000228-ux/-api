package com.apihub.client;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * App-owned provider WebView transport.
 *
 * Provider requests are executed by the logged-in page itself so browser
 * cookies remain in Android's app-scoped WebView cookie store. No cookie or
 * bearer token is copied into the API server or sent to a third-party host.
 *
 * This class is a transport primitive; provider-specific request construction
 * and response parsing belong in provider adapters.
 */
public final class ProviderSessionWebView extends WebView {
    public interface ResultCallback {
        void onResult(int status, String body, String error);
    }

    public interface StreamCallback {
        void onResponse(int status);
        void onChunk(String chunk);
        void onComplete(String error);
    }

    public interface ResetCallback {
        void onComplete(boolean success, String message, String url);
    }

    private static final Map<String, String> PROVIDER_START_URLS;
    private static final Set<String> ALLOWED_NAVIGATION_HOSTS;
    private static final Map<String, String> PROVIDER_HOSTS;

    static {
        Map<String, String> providers = new HashMap<>();
        providers.put("chatgpt", "https://chatgpt.com/");
        providers.put("claude", "https://claude.ai/");
        providers.put("deepseek", "https://chat.deepseek.com/");
        providers.put("doubao", "https://www.doubao.com/chat/");
        providers.put("gemini", "https://gemini.google.com/");
        providers.put("kimi", "https://www.kimi.com/");
        providers.put("qwen", "https://chat.qwen.ai/");
        PROVIDER_START_URLS = Collections.unmodifiableMap(providers);

        Map<String, String> providerHosts = new HashMap<>();
        providerHosts.put("chatgpt", "chatgpt.com");
        providerHosts.put("claude", "claude.ai");
        providerHosts.put("deepseek", "chat.deepseek.com");
        providerHosts.put("doubao", "www.doubao.com");
        providerHosts.put("gemini", "gemini.google.com");
        providerHosts.put("kimi", "www.kimi.com");
        providerHosts.put("qwen", "chat.qwen.ai");
        PROVIDER_HOSTS = Collections.unmodifiableMap(providerHosts);

        Set<String> hosts = new HashSet<>(providerHosts.values());
        hosts.add("auth.openai.com");
        hosts.add("auth.anthropic.com");
        hosts.add("accounts.anthropic.com");
        hosts.add("auth0.openai.com");
        hosts.add("accounts.google.com");
        hosts.add("google.com");
        hosts.add("login.microsoftonline.com");
        hosts.add("login.live.com");
        hosts.add("appleid.apple.com");
        hosts.add("challenges.cloudflare.com");
        hosts.add("hcaptcha.com");
        hosts.add("www.hcaptcha.com");
        hosts.add("recaptcha.net");
        hosts.add("www.recaptcha.net");
        hosts.add("www.google.com");
        hosts.add("passport.kimi.com");
        ALLOWED_NAVIGATION_HOSTS = Collections.unmodifiableSet(hosts);
    }

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<String, ResultCallback> requests = new ConcurrentHashMap<>();
    private final Map<String, StreamCallback> streams = new ConcurrentHashMap<>();
    private final Map<String, ResetCallback> resets = new ConcurrentHashMap<>();
    private volatile String providerId = "";
    private volatile String pageOrigin = "";

    public ProviderSessionWebView(Context context) {
        super(context);
        getSettings().setJavaScriptEnabled(true);
        getSettings().setDomStorageEnabled(true);
        getSettings().setDatabaseEnabled(true);
        getSettings().setAllowFileAccess(false);
        getSettings().setAllowContentAccess(false);
        getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptCookie(true);
        // Some official federated sign-in flows require third-party cookies; they remain app-scoped.
        CookieManager.getInstance().setAcceptThirdPartyCookies(this, true);
        setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                pageOrigin = "";
                android.net.Uri uri = android.net.Uri.parse(url == null ? "" : url);
                String host = uri.getHost();
                if (host == null || !host.equals(PROVIDER_HOSTS.get(providerId))) {
                    view.removeJavascriptInterface("ApiHubNative");
                }
                super.onPageStarted(view, url, favicon);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                android.net.Uri uri = android.net.Uri.parse(url);
                String host = uri.getHost();
                if (uri.getScheme() != null && uri.getScheme().equals("https")
                        && host != null && host.equals(PROVIDER_HOSTS.get(providerId))) {
                    pageOrigin = uri.getScheme() + "://" + host;
                    view.addJavascriptInterface(new NativeCallbacks(), "ApiHubNative");
                } else {
                    pageOrigin = "";
                    view.removeJavascriptInterface("ApiHubNative");
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                android.net.Uri uri = android.net.Uri.parse(url);
                String host = uri.getHost();
                return !"https".equalsIgnoreCase(uri.getScheme())
                    || host == null
                    || !ALLOWED_NAVIGATION_HOSTS.contains(host);
            }
        });
    }

    public Set<String> getProviders() {
        return PROVIDER_START_URLS.keySet();
    }

    public void login(String provider) {
        String url = PROVIDER_START_URLS.get(provider);
        if (url == null) throw new IllegalArgumentException("Unsupported provider");
        providerId = provider;
        pageOrigin = "";
        main.post(() -> loadUrl(url));
    }

    public String getProviderId() { return providerId; }
    public String getPageOrigin() { return pageOrigin; }
    public boolean isProviderPageReady() { return !pageOrigin.isEmpty(); }

    /**
     * Execute a same-origin request inside the provider WebView.
     * path must be a relative path beginning with exactly one slash.
     */
    public void fetch(String requestId, String method, String path,
                      String headersJson, String body, ResultCallback callback) {
        if (!isSafeRelativePath(path)) {
            callback.onResult(0, "", "Only same-origin relative paths are allowed");
            return;
        }
        if (!isAllowedMethod(method)) {
            callback.onResult(0, "", "Unsupported HTTP method");
            return;
        }
        if (pageOrigin.isEmpty()) {
            callback.onResult(0, "", "Provider login page is not ready");
            return;
        }
        requests.put(requestId, callback);
        try {
            JSONObject headers = new JSONObject(headersJson == null ? "{}" : headersJson);
            String script = "(async()=>{try{"
                + "const id=" + JSONObject.quote(requestId) + ";"
                + "const h=" + headers.toString() + ";"
                + "window.__apiHubAborters=window.__apiHubAborters||{};"
                + "const ctl=new AbortController();window.__apiHubAborters[id]=ctl;"
                + "const r=await fetch(" + JSONObject.quote(path) + ",{"
                + "redirect:'error',signal:ctl.signal,"
                + "method:" + JSONObject.quote(method == null ? "GET" : method.toUpperCase()) + ","
                + "headers:h,credentials:'include',"
                + (body == null ? "" : "body:" + JSONObject.quote(body) + ",")
                + "});"
                + "const n=Number(r.headers.get('content-length')||0);"
                + "if(n>2097152){delete window.__apiHubAborters[id];ApiHubNative.onResult(id,413,'','Provider response exceeds 2 MiB');return;}"
                + "const t=await r.text();"
                + "delete window.__apiHubAborters[id];"
                + "if(t.length>2097152){ApiHubNative.onResult(id,413,'','Provider response exceeds 2 MiB');return;}"
                + "ApiHubNative.onResult(id,r.status,t,'');"
                + "}catch(e){delete window.__apiHubAborters[" + JSONObject.quote(requestId) + "];ApiHubNative.onResult(" + JSONObject.quote(requestId)
                + ",0,'',String(e&&e.message||e));}})();";
            main.post(() -> evaluateJavascript(script, null));
        } catch (Exception error) {
            requests.remove(requestId);
            callback.onResult(0, "", "Invalid request headers");
        }
    }

    /** Stream a same-origin response to native code without buffering the full body. */
    public void fetchStream(String requestId, String method, String path,
                            String headersJson, String body, StreamCallback callback) {
        if (!isSafeRelativePath(path)) {
            callback.onComplete("Only same-origin relative paths are allowed");
            return;
        }
        if (!isAllowedMethod(method)) {
            callback.onComplete("Unsupported HTTP method");
            return;
        }
        if (pageOrigin.isEmpty()) {
            callback.onComplete("Provider login page is not ready");
            return;
        }
        streams.put(requestId, callback);
        try {
            JSONObject headers = new JSONObject(headersJson == null ? "{}" : headersJson);
            String script = "(async()=>{const id=" + JSONObject.quote(requestId) + ";try{"
                + "window.__apiHubAborters=window.__apiHubAborters||{};"
                + "const ctl=new AbortController();window.__apiHubAborters[id]=ctl;"
                + "const r=await fetch(" + JSONObject.quote(path) + ",{"
                + "redirect:'error',signal:ctl.signal,"
                + "method:" + JSONObject.quote(method == null ? "POST" : method.toUpperCase()) + ","
                + "headers:" + headers.toString() + ",credentials:'include',"
                + (body == null ? "" : "body:" + JSONObject.quote(body) + ",")
                + "});"
                + "ApiHubNative.onStreamResponse(id,r.status);"
                + "if(!r.ok){delete window.__apiHubAborters[id];ApiHubNative.onStreamDone(id,'HTTP '+r.status+': '+(await r.text()));return;}"
                + "if(!r.body){delete window.__apiHubAborters[id];ApiHubNative.onStreamDone(id,'Response has no stream body');return;}"
                + "const reader=r.body.getReader();const decoder=new TextDecoder();let total=0;"
                + "while(true){const x=await reader.read();if(x.done)break;"
                + "const chunk=decoder.decode(x.value,{stream:true});total+=x.value.byteLength;"
                + "if(total>16777216){await reader.cancel();ctl.abort();delete window.__apiHubAborters[id];ApiHubNative.onStreamDone(id,'Provider stream exceeds 16 MiB');return;}"
                + "ApiHubNative.onStreamChunk(id,chunk);}"
                + "const tail=decoder.decode();if(tail)ApiHubNative.onStreamChunk(id,tail);"
                + "delete window.__apiHubAborters[id];ApiHubNative.onStreamDone(id,'');"
                + "}catch(e){delete window.__apiHubAborters[" + JSONObject.quote(requestId) + "];ApiHubNative.onStreamDone(id,String(e&&e.message||e));}})();";
            main.post(() -> evaluateJavascript(script, null));
        } catch (Exception error) {
            streams.remove(requestId);
            callback.onComplete("Invalid request headers");
        }
    }

    /**
     * Send a prompt through the visible ChatGPT website UI. This deliberately
     * uses normal page interaction rather than private backend endpoints.
     * The provider's own UI remains responsible for login, challenges and limits.
     */
    public void sendChatGPTPrompt(String requestId, String prompt, StreamCallback callback) {
        sendChatGPTPrompt(requestId, prompt, new org.json.JSONArray(), callback);
    }

    public void sendChatGPTPrompt(String requestId, String prompt, org.json.JSONArray images, StreamCallback callback) {
        if (!"chatgpt".equals(providerId) || !isProviderPageReady()) {
            callback.onComplete("ChatGPT provider page is not ready");
            return;
        }
        streams.put(requestId, callback);
        callback.onResponse(200);
        String script = "(async()=>{const id=" + JSONObject.quote(requestId) + ";"
            + "window.__apiHubDomAborters=window.__apiHubDomAborters||{};"
            + "let observer=null,timer=null,stableTimer=null,lastText='',started=false,finished=false;"
            + "const visible=el=>!!el&&el.getClientRects().length>0&&!el.disabled&&el.getAttribute('aria-disabled')!=='true';"
            + "let cancelled=false;window.__apiHubDomAborters[id]=()=>{cancelled=true;};"
            + "const fresh=document.querySelector('button[data-testid=create-new-chat-button],a[data-testid=create-new-chat-button],button[aria-label*=\"New chat\"],a[aria-label*=\"New chat\"]');"
            + "await new Promise(resolve=>setTimeout(resolve,300));if(cancelled){delete window.__apiHubDomAborters[id];return;}"
            + "const before=[...document.querySelectorAll('[data-message-author-role=assistant]')];"
            + "const previous=before.length?before[before.length-1]:null;"
            + "const attachmentSpecs=" + images.toString() + ";"
            + "if(attachmentSpecs.length){const evidence='button[aria-label*=\\\"uploaded image\\\" i],img[src^=\\\"blob:\\\" i],img[src*=\\\"backend-api/estuary\\\" i]';"
            + "const baseline=document.querySelectorAll(evidence).length;const fileInput=document.querySelector('input[type=file]');"
            + "if(!fileInput){ApiHubNative.onStreamDone(id,'ChatGPT image upload input is unavailable');return;}"
            + "const transfer=new DataTransfer();for(let n=0;n<attachmentSpecs.length;n++){const spec=attachmentSpecs[n];const binary=atob(spec.data);const bytes=new Uint8Array(binary.length);for(let k=0;k<binary.length;k++)bytes[k]=binary.charCodeAt(k);"
            + "const ext=spec.mime==='image/jpeg'?'jpg':(spec.mime==='audio/mpeg'?'mp3':spec.mime==='audio/mp4'?'m4a':spec.mime.split('/')[1]);const name=spec.name||('api-attachment-'+n+'.'+ext);transfer.items.add(new File([bytes],name,{type:spec.mime}));}"
            + "fileInput.files=transfer.files;fileInput.dispatchEvent(new Event('input',{bubbles:true}));fileInput.dispatchEvent(new Event('change',{bubbles:true}));"
            + "let attached=false;for(let n=0;n<48;n++){if(cancelled){delete window.__apiHubDomAborters[id];return;}if(document.querySelectorAll(evidence).length>baseline){attached=true;break;}await new Promise(r=>setTimeout(r,250));}"
            + "if(!attached){ApiHubNative.onStreamDone(id,'ChatGPT accepted the file input but no new image preview appeared; refusing to send text-only');return;}}"
            + "const finish=(error)=>{if(finished)return;finished=true;if(error){const stop=stopButton();if(stop)stop.click();}"
            + "if(observer)observer.disconnect();clearTimeout(timer);clearTimeout(stableTimer);delete window.__apiHubDomAborters[id];"
            + "ApiHubNative.onStreamDone(id,error||'');};"
            + "const readText=()=>{const nodes=[...document.querySelectorAll('[data-message-author-role=assistant]')];"
            + "if(!nodes.length||nodes[nodes.length-1]===previous)return '';"
            + "return String(nodes[nodes.length-1].innerText||'').trim();};"
            + "const stopButton=()=>[...document.querySelectorAll('button[data-testid=stop-button],button[aria-label*=Stop]')].find(visible);"
            + "const check=()=>{if(finished)return;const text=readText();"
            + "if(text&&text.length>=lastText.length){if(!text.startsWith(lastText)){finish('Provider response changed previously emitted text');return;}"
            + "const delta=text.slice(lastText.length);"
            + "if(delta){lastText=text;if(lastText.length>16777216){finish('Provider response exceeds 16 MiB');return;}"
            + "ApiHubNative.onStreamChunk(id,delta);}"
            + "if(started&&!stopButton()){clearTimeout(stableTimer);stableTimer=setTimeout(()=>finish(''),1800);}"
            + "else clearTimeout(stableTimer);}"
            + "};"
            + "try{const input=[...document.querySelectorAll('#prompt-textarea,[contenteditable=true][data-placeholder],textarea[placeholder]')].find(el=>el.getClientRects().length>0);"
            + "if(!input){finish('ChatGPT message input was not found');return;}"
            + "input.focus();"
            + "if(input instanceof HTMLTextAreaElement){const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;"
            + "setter.call(input," + JSONObject.quote(prompt) + ");"
            + "input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:" + JSONObject.quote(prompt) + "}));}"
            + "else{input.textContent='';document.execCommand('insertText',false," + JSONObject.quote(prompt) + ");"
            + "input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:" + JSONObject.quote(prompt) + "}));}"
            + "if(cancelled){delete window.__apiHubDomAborters[id];return;}const send=[...document.querySelectorAll('button[data-testid=send-button],button[aria-label*=Send],form button[type=submit]')].find(visible);"
            + "if(!send){finish('ChatGPT send button was not found');return;}"
            + "send.click();started=true;"
            + "window.__apiHubDomAborters=window.__apiHubDomAborters||{};"
            + "window.__apiHubDomAborters[id]=()=>{cancelled=true;const stop=stopButton();if(stop)stop.click();finish('Request cancelled');};"
            + "observer=new MutationObserver(check);observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true});"
            + "timer=setTimeout(()=>finish('ChatGPT response timed out after 180 seconds'),180000);"
            + "check();"
            + "}catch(e){finish(String(e&&e.message||e));}})();";
        main.post(() -> evaluateJavascript(script, null));
    }

    /** Send through the normal DeepSeek website UI; no private endpoint or challenge bypass. */
    public void sendDeepSeekPrompt(String requestId, String prompt, StreamCallback callback) {
        sendDeepSeekPrompt(requestId, prompt, new org.json.JSONArray(), callback);
    }

    public void sendDeepSeekPrompt(String requestId, String prompt, org.json.JSONArray images, StreamCallback callback) {
        if (!"deepseek".equals(providerId) || !isProviderPageReady()) {
            callback.onComplete("DeepSeek provider page is not ready");
            return;
        }
        streams.put(requestId, callback);
        callback.onResponse(200);
        String script = "(async()=>{const id=" + JSONObject.quote(requestId) + ";"
            + "window.__apiHubDomAborters=window.__apiHubDomAborters||{};"
            + "let observer=null,timer=null,stableTimer=null,lastText='',finished=false;"
            + "const visible=el=>!!el&&el.getClientRects().length>0&&!el.disabled&&el.getAttribute('aria-disabled')!=='true';"
            + "const finish=(error)=>{if(finished)return;finished=true;if(error){const stop=stopButton();if(stop)stop.click();}"
            + "if(observer)observer.disconnect();clearTimeout(timer);clearTimeout(stableTimer);delete window.__apiHubDomAborters[id];"
            + "ApiHubNative.onStreamDone(id,error||'');};"
            + "const messages=()=>[...document.querySelectorAll('.ds-markdown,[class*=markdown]')]"
            + ".filter(el=>!el.parentElement.closest('.ds-markdown,[class*=markdown]'))"
            + ".filter(el=>!el.closest('[class*=think],details'));"
            + "const stopButton=()=>[...document.querySelectorAll('button[aria-label*=Stop i],[role=button][aria-label*=Stop i],button[title*=Stop i],[data-testid*=stop i]')].find(visible);"
            + "let cancelled=false;window.__apiHubDomAborters[id]=()=>{cancelled=true;const stop=stopButton();if(stop)stop.click();finish('Request cancelled');};"
            + "const sendButton=()=>[...document.querySelectorAll('button[aria-label*=Send i],[role=button][aria-label*=Send i],[role=button][data-state=enabled][aria-label*=send i],button[title*=Send i],div.ds-button.ds-button--primary[role=button]')].find(visible);"
            + "const readText=()=>{const nodes=messages();return nodes.length?String(nodes[nodes.length-1].innerText||'').trim():'';};"
            + "const check=()=>{if(finished)return;const text=readText();if(text&&text.length>=lastText.length){"
            + "if(!text.startsWith(lastText)){finish('DeepSeek revised previously streamed text');return;}"
            + "const delta=text.slice(lastText.length);if(delta){lastText=text;if(lastText.length>16777216){finish('Provider response exceeds 16 MiB');return;}"
            + "ApiHubNative.onStreamChunk(id,delta);}"
            + "if(!stopButton()){clearTimeout(stableTimer);stableTimer=setTimeout(()=>finish(''),1800);}else clearTimeout(stableTimer);}};"
            + "try{const fresh=[...document.querySelectorAll('[aria-label*=\"New chat\" i],[title*=\"New chat\" i],div._5a8ac7a')].find(visible);"
            + "await new Promise(resolve=>setTimeout(resolve,300));if(cancelled)return;"
            + "const before=messages();const previous=before.length?before[before.length-1]:null;"
            + "const imageSpecs=" + images.toString() + ";"
            + "if(imageSpecs.length){const evidence='img[src^=\\\"blob:\\\" i],[class*=\\\"file-preview\\\" i],[class*=\\\"uploaded-file\\\" i],[class*=\\\"attachment\\\" i],[data-testid*=\\\"file\\\" i]';const baseline=document.querySelectorAll(evidence).length;let fileInput=document.querySelector('input[type=file]');"
            + "if(!fileInput){const attach=[...document.querySelectorAll('button,[role=button]')].find(el=>el.getClientRects().length>0&&/attach|upload|image|file|添加|上传|图片/i.test((el.getAttribute('aria-label')||'')+' '+(el.getAttribute('title')||'')+' '+(el.innerText||'')));if(attach)attach.click();"
            + "for(let n=0;n<12&&!fileInput;n++){if(cancelled)return;await new Promise(r=>setTimeout(r,250));fileInput=document.querySelector('input[type=file]');}}"
            + "if(!fileInput){finish('DeepSeek image upload control is unavailable in the current page');return;}"
            + "const transfer=new DataTransfer();for(let n=0;n<imageSpecs.length;n++){if(cancelled)return;const spec=imageSpecs[n];const binary=atob(spec.data);const bytes=new Uint8Array(binary.length);for(let k=0;k<binary.length;k++)bytes[k]=binary.charCodeAt(k);"
            + "const ext=spec.mime==='image/jpeg'?'jpg':(spec.mime==='audio/mpeg'?'mp3':spec.mime==='audio/mp4'?'m4a':spec.mime.split('/')[1]);const name=spec.name||('api-attachment-'+n+'.'+ext);transfer.items.add(new File([bytes],name,{type:spec.mime}));}"
            + "fileInput.files=transfer.files;fileInput.dispatchEvent(new Event('input',{bubbles:true}));fileInput.dispatchEvent(new Event('change',{bubbles:true}));"
            + "let attached=false;for(let n=0;n<48;n++){if(cancelled)return;if(document.querySelectorAll(evidence).length>baseline){attached=true;break;}await new Promise(r=>setTimeout(r,250));}"
            + "if(!attached)throw new Error('DeepSeek accepted the file input but no new attachment preview appeared; refusing to send text-only');}"
            + "const input=[...document.querySelectorAll('#chat-input,textarea,[contenteditable=true]')].find(el=>el.getClientRects().length>0);"
            + "if(!input){finish('DeepSeek chat input is unavailable. Sign in or complete verification.');return;}"
            + "input.focus();const value=" + JSONObject.quote(prompt) + ";"
            + "if(input instanceof HTMLTextAreaElement){const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;"
            + "setter.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));}"
            + "else{input.focus();input.textContent='';document.execCommand('insertText',false,value);"
            + "input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:value}));}"
            + "if(cancelled)return;const send=sendButton();if(send)send.click();else input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true,cancelable:true}));"
            + "const readNew=()=>{const nodes=messages();if(!nodes.length||nodes[nodes.length-1]===previous)return '';return String(nodes[nodes.length-1].innerText||'').trim();};"
            + "const update=()=>{const text=readNew();if(text&&text.length>=lastText.length){if(!text.startsWith(lastText)){finish('DeepSeek revised previously streamed text');return;}"
            + "const delta=text.slice(lastText.length);if(delta){lastText=text;if(lastText.length>16777216){finish('Provider response exceeds 16 MiB');return;}ApiHubNative.onStreamChunk(id,delta);}"
            + "if(!stopButton()){clearTimeout(stableTimer);stableTimer=setTimeout(()=>finish(''),1800);}else clearTimeout(stableTimer);}};"
            + "observer=new MutationObserver(update);observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true});"
            + "timer=setTimeout(()=>finish('DeepSeek response timed out after 180 seconds'),180000);update();"
            + "}catch(e){finish(String(e&&e.message||e));}})();";
        main.post(() -> evaluateJavascript(script, null));
    }

    /** Send through Claude's normal website UI, preserving the app-owned browser session. */
    public void sendClaudePrompt(String requestId, String prompt, StreamCallback callback) {
        if (!"claude".equals(providerId) || !isProviderPageReady()) {
            callback.onComplete("Claude provider page is not ready");
            return;
        }
        streams.put(requestId, callback);
        callback.onResponse(200);
        String script = "(async()=>{const id=" + JSONObject.quote(requestId) + ";"
            + "window.__apiHubDomAborters=window.__apiHubDomAborters||{};"
            + "let observer=null,timer=null,stableTimer=null,lastText='',finished=false;"
            + "const visible=el=>!!el&&el.getClientRects().length>0&&!el.disabled&&el.getAttribute('aria-disabled')!=='true';"
            + "const messages=()=>[...document.querySelectorAll('div.font-claude-response,[data-is-streaming]')]"
            + ".filter(el=>!el.parentElement.closest('div.font-claude-response,[data-is-streaming]'));"
            + "const stopButton=()=>[...document.querySelectorAll('button[data-testid=stop-button],button[aria-label*=Stop i]')].find(visible);"
            + "const finish=error=>{if(finished)return;finished=true;if(error){const stop=stopButton();if(stop)stop.click();}"
            + "if(observer)observer.disconnect();clearTimeout(timer);clearTimeout(stableTimer);delete window.__apiHubDomAborters[id];"
            + "ApiHubNative.onStreamDone(id,error||'');};"
            + "try{const fresh=[...document.querySelectorAll('a[href=/new],button[aria-label*=New i]')].find(visible);"
            + "await new Promise(resolve=>setTimeout(resolve,300));"
            + "const before=messages();const previous=before.length?before[before.length-1]:null;"
            + "const input=[...document.querySelectorAll('div[data-testid=chat-input] [contenteditable=true],[contenteditable=true],textarea')].find(el=>el.getClientRects().length>0);"
            + "if(!input){finish('Claude message input is unavailable. Sign in or complete verification.');return;}"
            + "input.focus();const value=" + JSONObject.quote(prompt) + ";"
            + "if(input instanceof HTMLTextAreaElement){const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;"
            + "setter.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));}"
            + "else{input.textContent='';document.execCommand('insertText',false,value);"
            + "input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:value}));}"
            + "const send=[...document.querySelectorAll('button[aria-label*=Send i],button[data-testid=send-button]')].find(visible);"
            + "if(send)send.click();else input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true,cancelable:true}));"
            + "const readNew=()=>{const nodes=messages();if(!nodes.length||nodes[nodes.length-1]===previous)return '';return String(nodes[nodes.length-1].innerText||'').trim();};"
            + "const update=()=>{if(finished)return;const text=readNew();if(text&&text.length>=lastText.length){"
            + "if(!text.startsWith(lastText)){finish('Claude revised previously streamed text');return;}"
            + "const delta=text.slice(lastText.length);if(delta){lastText=text;if(lastText.length>16777216){finish('Provider response exceeds 16 MiB');return;}"
            + "ApiHubNative.onStreamChunk(id,delta);}"
            + "if(!stopButton()){clearTimeout(stableTimer);stableTimer=setTimeout(()=>finish(''),1800);}else clearTimeout(stableTimer);}};"
            + "observer=new MutationObserver(update);observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true});"
            + "window.__apiHubDomAborters[id]=()=>{const stop=stopButton();if(stop)stop.click();finish('Request cancelled');};"
            + "timer=setTimeout(()=>finish('Claude response timed out after 180 seconds'),180000);update();"
            + "}catch(e){finish(String(e&&e.message||e));}})();";
        main.post(() -> evaluateJavascript(script, null));
    }

    /** Provider-specific visible-UI adapters for Gemini, Qwen, Kimi and Doubao. */
    public void sendDomesticProviderPrompt(String requestId, String prompt, StreamCallback callback) {
        sendDomesticProviderPrompt(requestId, prompt, new org.json.JSONArray(), callback);
    }

    public void sendDeepSeekPrompt(String requestId, String prompt, StreamCallback callback) {
        sendDeepSeekPrompt(requestId, prompt, new org.json.JSONArray(), callback);
    }

    public void sendDeepSeekPrompt(String requestId, String prompt, org.json.JSONArray images, StreamCallback callback) {
        if (!"deepseek".equals(providerId) || !isProviderPageReady()) {
            callback.onComplete("DeepSeek provider page is not ready");
            return;
        }
        streams.put(requestId, callback);
        callback.onResponse(200);
        String script = "(async()=>{const id=" + JSONObject.quote(requestId) + ";"
            + "window.__apiHubDomAborters=window.__apiHubDomAborters||{};"
            + "let observer=null,timer=null,stableTimer=null,lastText='',finished=false;"
            + "const visible=el=>!!el&&el.getClientRects().length>0&&!el.disabled&&el.getAttribute('aria-disabled')!=='true';"
            + "const finish=(error)=>{if(finished)return;finished=true;if(error){const stop=stopButton();if(stop)stop.click();}"
            + "if(observer)observer.disconnect();clearTimeout(timer);clearTimeout(stableTimer);delete window.__apiHubDomAborters[id];"
            + "ApiHubNative.onStreamDone(id,error||'');};"
            + "const messages=()=>[...document.querySelectorAll('.ds-markdown,[class*=markdown]')]"
            + ".filter(el=>!el.parentElement.closest('.ds-markdown,[class*=markdown]'))"
            + ".filter(el=>!el.closest('[class*=think],details'));"
            + "const stopButton=()=>[...document.querySelectorAll('button[aria-label*=Stop i],[role=button][aria-label*=Stop i],button[title*=Stop i],[data-testid*=stop i]')].find(visible);"
            + "let cancelled=false;window.__apiHubDomAborters[id]=()=>{cancelled=true;const stop=stopButton();if(stop)stop.click();finish('Request cancelled');};"
            + "const sendButton=()=>[...document.querySelectorAll('button[aria-label*=Send i],[role=button][aria-label*=Send i],[role=button][data-state=enabled][aria-label*=send i],button[title*=Send i],div.ds-button.ds-button--primary[role=button]')].find(visible);"
            + "const readText=()=>{const nodes=messages();return nodes.length?String(nodes[nodes.length-1].innerText||'').trim():'';};"
            + "const check=()=>{if(finished)return;const text=readText();if(text&&text.length>=lastText.length){"
            + "if(!text.startsWith(lastText)){finish('DeepSeek revised previously streamed text');return;}"
            + "const delta=text.slice(lastText.length);if(delta){lastText=text;if(lastText.length>16777216){finish('Provider response exceeds 16 MiB');return;}"
            + "ApiHubNative.onStreamChunk(id,delta);}"
            + "if(!stopButton()){clearTimeout(stableTimer);stableTimer=setTimeout(()=>finish(''),1800);}else clearTimeout(stableTimer);}};"
            + "try{const fresh=[...document.querySelectorAll('[aria-label*=\"New chat\" i],[title*=\"New chat\" i],div._5a8ac7a')].find(visible);"
            + "await new Promise(resolve=>setTimeout(resolve,300));if(cancelled)return;"
            + "const before=messages();const previous=before.length?before[before.length-1]:null;"
            + "const attachmentSpecs=" + images.toString() + ";"
            + "if(attachmentSpecs.length){let fileInput=document.querySelector('input[type=file]');"
            + "if(!fileInput){const attach=[...document.querySelectorAll('button,[role=button]')].find(el=>el.getClientRects().length>0&&/attach|upload|image|file|添加|上传|图片/i.test((el.getAttribute('aria-label')||'')+' '+(el.getAttribute('title')||'')+' '+(el.innerText||'')));if(attach)attach.click();"
            + "for(let n=0;n<12&&!fileInput;n++){if(cancelled)return;await new Promise(r=>setTimeout(r,250));fileInput=document.querySelector('input[type=file]');}}"
            + "if(!fileInput){finish('DeepSeek image upload control is unavailable in the current page');return;}"
            + "const transfer=new DataTransfer();for(let n=0;n<attachmentSpecs.length;n++){if(cancelled)return;const spec=attachmentSpecs[n];const binary=atob(spec.data);const bytes=new Uint8Array(binary.length);for(let k=0;k<binary.length;k++)bytes[k]=binary.charCodeAt(k);"
            + "const ext=spec.mime==='image/jpeg'?'jpg':(spec.mime==='audio/mpeg'?'mp3':spec.mime==='audio/mp4'?'m4a':spec.mime.split('/')[1]);const name=spec.name||('api-attachment-'+n+'.'+ext);transfer.items.add(new File([bytes],name,{type:spec.mime}));}"
            + "fileInput.files=transfer.files;fileInput.dispatchEvent(new Event('input',{bubbles:true}));fileInput.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,700));if(cancelled)return;}"
            + "const input=[...document.querySelectorAll('#chat-input,textarea,[contenteditable=true]')].find(el=>el.getClientRects().length>0);"
            + "if(!input){finish('DeepSeek chat input is unavailable. Sign in or complete verification.');return;}"
            + "input.focus();const value=" + JSONObject.quote(prompt) + ";"
            + "if(input instanceof HTMLTextAreaElement){const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;"
            + "setter.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));}"
            + "else{input.focus();input.textContent='';document.execCommand('insertText',false,value);"
            + "input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:value}));}"
            + "if(cancelled)return;const send=sendButton();if(send)send.click();else input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true,cancelable:true}));"
            + "const readNew=()=>{const nodes=messages();if(!nodes.length||nodes[nodes.length-1]===previous)return '';return String(nodes[nodes.length-1].innerText||'').trim();};"
            + "const update=()=>{const text=readNew();if(text&&text.length>=lastText.length){if(!text.startsWith(lastText)){finish('DeepSeek revised previously streamed text');return;}"
            + "const delta=text.slice(lastText.length);if(delta){lastText=text;if(lastText.length>16777216){finish('Provider response exceeds 16 MiB');return;}ApiHubNative.onStreamChunk(id,delta);}"
            + "if(!stopButton()){clearTimeout(stableTimer);stableTimer=setTimeout(()=>finish(''),1800);}else clearTimeout(stableTimer);}};"
            + "observer=new MutationObserver(update);observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true});"
            + "timer=setTimeout(()=>finish('DeepSeek response timed out after 180 seconds'),180000);update();"
            + "}catch(e){finish(String(e&&e.message||e));}})();";
        main.post(() -> evaluateJavascript(script, null));
    }

    /** Send through Claude's normal website UI, preserving the app-owned browser session. */
    public void sendClaudePrompt(String requestId, String prompt, StreamCallback callback) {
        if (!"claude".equals(providerId) || !isProviderPageReady()) {
            callback.onComplete("Claude provider page is not ready");
            return;
        }
        streams.put(requestId, callback);
        callback.onResponse(200);
        String script = "(async()=>{const id=" + JSONObject.quote(requestId) + ";"
            + "window.__apiHubDomAborters=window.__apiHubDomAborters||{};"
            + "let observer=null,timer=null,stableTimer=null,lastText='',finished=false;"
            + "const visible=el=>!!el&&el.getClientRects().length>0&&!el.disabled&&el.getAttribute('aria-disabled')!=='true';"
            + "const messages=()=>[...document.querySelectorAll('div.font-claude-response,[data-is-streaming]')]"
            + ".filter(el=>!el.parentElement.closest('div.font-claude-response,[data-is-streaming]'));"
            + "const stopButton=()=>[...document.querySelectorAll('button[data-testid=stop-button],button[aria-label*=Stop i]')].find(visible);"
            + "const finish=error=>{if(finished)return;finished=true;if(error){const stop=stopButton();if(stop)stop.click();}"
            + "if(observer)observer.disconnect();clearTimeout(timer);clearTimeout(stableTimer);delete window.__apiHubDomAborters[id];"
            + "ApiHubNative.onStreamDone(id,error||'');};"
            + "try{const fresh=[...document.querySelectorAll('a[href=/new],button[aria-label*=New i]')].find(visible);"
            + "await new Promise(resolve=>setTimeout(resolve,300));"
            + "const before=messages();const previous=before.length?before[before.length-1]:null;"
            + "const input=[...document.querySelectorAll('div[data-testid=chat-input] [contenteditable=true],[contenteditable=true],textarea')].find(el=>el.getClientRects().length>0);"
            + "if(!input){finish('Claude message input is unavailable. Sign in or complete verification.');return;}"
            + "input.focus();const value=" + JSONObject.quote(prompt) + ";"
            + "if(input instanceof HTMLTextAreaElement){const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;"
            + "setter.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));}"
            + "else{input.textContent='';document.execCommand('insertText',false,value);"
            + "input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:value}));}"
            + "const send=[...document.querySelectorAll('button[aria-label*=Send i],button[data-testid=send-button]')].find(visible);"
            + "if(send)send.click();else input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true,cancelable:true}));"
            + "const readNew=()=>{const nodes=messages();if(!nodes.length||nodes[nodes.length-1]===previous)return '';return String(nodes[nodes.length-1].innerText||'').trim();};"
            + "const update=()=>{if(finished)return;const text=readNew();if(text&&text.length>=lastText.length){"
            + "if(!text.startsWith(lastText)){finish('Claude revised previously streamed text');return;}"
            + "const delta=text.slice(lastText.length);if(delta){lastText=text;if(lastText.length>16777216){finish('Provider response exceeds 16 MiB');return;}"
            + "ApiHubNative.onStreamChunk(id,delta);}"
            + "if(!stopButton()){clearTimeout(stableTimer);stableTimer=setTimeout(()=>finish(''),1800);}else clearTimeout(stableTimer);}};"
            + "observer=new MutationObserver(update);observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true});"
            + "window.__apiHubDomAborters[id]=()=>{const stop=stopButton();if(stop)stop.click();finish('Request cancelled');};"
            + "timer=setTimeout(()=>finish('Claude response timed out after 180 seconds'),180000);update();"
            + "}catch(e){finish(String(e&&e.message||e));}})();";
        main.post(() -> evaluateJavascript(script, null));
    }

    /** Provider-specific visible-UI adapters for Gemini, Qwen, Kimi and Doubao. */
    public void sendDomesticProviderPrompt(String requestId, String prompt, StreamCallback callback) {
        sendDomesticProviderPrompt(requestId, prompt, new org.json.JSONArray(), callback);
    }

    public void sendDomesticProviderPrompt(String requestId, String prompt, org.json.JSONArray images, StreamCallback callback) {
        final String inputSelector;
        final String messageSelector;
        final String sendSelector;
        final String stopSelector;
        if ("gemini".equals(providerId)) {
            inputSelector = "rich-textarea [contenteditable=true],[contenteditable=true][role=textbox],textarea";
            messageSelector = "model-response .markdown,.model-response-text,message-content";
            sendSelector = "button[aria-label*=Send i],button[aria-label*=发送]";
            stopSelector = "button[aria-label*=Stop i],button[aria-label*=停止]";
        } else if ("qwen".equals(providerId)) {
            inputSelector = "[role=textbox][contenteditable=true],#chat-input,textarea.text-area-box-web,textarea.message-input-textarea,[contenteditable=true],textarea";
            messageSelector = ".chat-answers-card-wrap,.answer-common-card,.qk-markdown-react,.markdown-pc-special-class,[class*=message-select-wrapper-answer]";
            sendSelector = "button[aria-label=发送消息],button[aria-label*=发送],button[type=submit],[data-testid*=send]";
            stopSelector = "button[aria-label*=停止],button[title*=停止]";
        } else if ("kimi".equals(providerId)) {
            inputSelector = "[data-testid=msh-chatinput-editor],[role=textbox][contenteditable=true],[data-testid=chat-input][contenteditable=true],div[contenteditable=true],textarea[name=message],textarea";
            messageSelector = ".chat-content-item-assistant,.segment-assistant";
            sendSelector = "button[aria-label=Submit],button[aria-label*=发送],button[type=submit],button[data-testid*=send]";
            stopSelector = "button[aria-label*=Stop i],button[aria-label*=停止],button[title*=停止]";
        } else if ("doubao".equals(providerId)) {
            inputSelector = "textarea,[role=textbox],[contenteditable=true]";
            messageSelector = "[data-message-author-role=assistant],[data-testid*=assistant],[class*=assistant][class*=message],[class*=message][class*=assistant],[class*=markdown]";
            sendSelector = "button[data-testid=chat_input_send_button],button[data-testid*=send],button[aria-label*=发送],button[title*=发送]";
            stopSelector = "button[aria-label*=停止],button[title*=停止]";
        } else {
            callback.onComplete("Unsupported domestic provider adapter");
            return;
        }

        if (images != null && images.length() > 0 && !"gemini".equals(providerId) && !"doubao".equals(providerId)) {
            callback.onComplete("Image upload is not implemented for this provider");
            return;
        }
        streams.put(requestId, callback);
        callback.onResponse(200);
        String script = "(async()=>{const id=" + JSONObject.quote(requestId) + ";"
            + "const inputSelector=" + JSONObject.quote(inputSelector) + ";"
            + "const messageSelector=" + JSONObject.quote(messageSelector) + ";"
            + "const sendSelector=" + JSONObject.quote(sendSelector) + ";"
            + "const stopSelector=" + JSONObject.quote(stopSelector) + ";"
            + "window.__apiHubDomAborters=window.__apiHubDomAborters||{};"
            + "let observer=null,timer=null,stableTimer=null,lastText='',finished=false;"
            + "const visible=el=>!!el&&el.getClientRects().length>0&&!el.disabled&&el.getAttribute('aria-disabled')!=='true';"
            + "const nodes=()=>[...document.querySelectorAll(messageSelector)].filter(el=>"
            + "!el.parentElement.closest(messageSelector)&&!el.closest('[contenteditable=true],[role=textbox]')"
            + "&&(el.innerText||el.textContent||'').trim().length>0);"
            + "const stopButton=()=>[...document.querySelectorAll(stopSelector)].find(visible)||"
            + "[...document.querySelectorAll('button,[role=button]')].find(el=>visible(el)&&/^(停止|停止生成|Stop|Stop generating)$/i.test((el.getAttribute('aria-label')||el.innerText||'').trim()));"
            + "const finish=error=>{if(finished)return;finished=true;if(error){const stop=stopButton();if(stop)stop.click();}"
            + "if(observer)observer.disconnect();clearTimeout(timer);clearTimeout(stableTimer);delete window.__apiHubDomAborters[id];"
            + "ApiHubNative.onStreamDone(id,error||'');};"
            + "let cancelled=false;window.__apiHubDomAborters[id]=()=>{cancelled=true;const stop=stopButton();if(stop)stop.click();finish('Request cancelled');};"
            + "try{await new Promise(resolve=>setTimeout(resolve,300));if(cancelled)return;"
            + "const before=nodes();const previous=before.length?before[before.length-1]:null;"
            + "const imageSpecs=" + images.toString() + ";"
            + "if(imageSpecs.length){"
            + "const evidence='img[src^=\\\"blob:\\\" i],[data-test-id*=\\\"file-preview\\\" i],[class*=\\\"file-preview\\\" i],[class*=\\\"uploaded-file\\\" i],[class*=\\\"attachment-chip\\\" i],[data-test-id*=\\\"attachment\\\" i],[class*=\\\"attachment\\\" i]';"
            + "const baseline=document.querySelectorAll(evidence).length;"
            + ("doubao".equals(providerId)
                ? "const upload=document.querySelector('button:has(svg path[d*=\\\"M17.3977\\\"])');if(!visible(upload)){finish('Doubao attachment button is unavailable');return;}upload.click();await new Promise(resolve=>setTimeout(resolve,350));"
                : "const menu=[...document.querySelectorAll('gem-icon-button[aria-label=\\\"Upload & tools\\\"],button[aria-label=\\\"Upload & tools\\\"],[aria-label=\\\"Open upload file menu\\\"]')].find(visible);if(!menu){finish('Gemini upload menu is unavailable');return;}menu.click();await new Promise(resolve=>setTimeout(resolve,350));"
                  + "const labels=[...document.querySelectorAll('[role=menuitem],button')];const upload=labels.find(el=>visible(el)&&/Upload files|Upload from computer|^Files$/i.test((el.innerText||'').trim()));if(!upload){finish('Gemini upload menu has no visible Files item');return;}upload.click();await new Promise(resolve=>setTimeout(resolve,250));")
            + "const fileInput=document.querySelector('input[type=file]');if(!fileInput){finish('Provider file input is unavailable');return;}"
            + "const transfer=new DataTransfer();for(let n=0;n<imageSpecs.length;n++){const spec=imageSpecs[n];const binary=atob(spec.data);const bytes=new Uint8Array(binary.length);for(let k=0;k<binary.length;k++)bytes[k]=binary.charCodeAt(k);"
            + "const extMap={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif','audio/wav':'wav','audio/x-wav':'wav','audio/mpeg':'mp3','audio/mp3':'mp3','audio/ogg':'ogg','audio/flac':'flac','audio/mp4':'m4a','audio/aac':'aac','audio/webm':'webm'};const ext=extMap[spec.mime];if(!ext)throw new Error('Unsupported provider attachment MIME: '+spec.mime);const filename=String(spec.name||((spec.mime.startsWith('audio/')?'api-audio-':'api-image-')+n+'.'+ext)).replace(/[^A-Za-z0-9._-]/g,'_');transfer.items.add(new File([bytes],filename,{type:spec.mime}));}"
            + "fileInput.files=transfer.files;fileInput.dispatchEvent(new Event('input',{bubbles:true}));fileInput.dispatchEvent(new Event('change',{bubbles:true}));"
            + "let attached=false;for(let n=0;n<48;n++){if(cancelled)return;if(document.querySelectorAll(evidence).length>baseline){attached=true;break;}await new Promise(r=>setTimeout(r,250));}"
            + "if(!attached){finish('Provider accepted the file input but no new attachment preview appeared; refusing to send text-only');return;}}"
            + "const input=[...document.querySelectorAll(inputSelector)].find(visible);"
            + "if(!input){finish('Provider composer is unavailable. Sign in or complete verification.');return;}"
            + "if(cancelled)return;input.focus();const value=" + JSONObject.quote(prompt) + ";"
            + "if(input instanceof HTMLTextAreaElement){const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;"
            + "setter.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));}"
            + "else{input.textContent='';document.execCommand('insertText',false,value);"
            + "input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:value}));}"
            + "await new Promise(resolve=>setTimeout(resolve,350));"
            + "if(cancelled)return;const send=[...document.querySelectorAll(sendSelector)].find(visible);"
            + "if(send)send.click();else input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true,cancelable:true}));"
            + "const readNew=()=>{const current=nodes();if(!current.length||current[current.length-1]===previous)return '';return String(current[current.length-1].innerText||current[current.length-1].textContent||'').trim();};"
            + "const update=()=>{if(finished)return;const text=readNew();if(text&&text.length>=lastText.length){"
            + "if(!text.startsWith(lastText)){finish('Provider revised previously streamed text');return;}"
            + "const delta=text.slice(lastText.length);if(delta){lastText=text;if(lastText.length>16777216){finish('Provider response exceeds 16 MiB');return;}ApiHubNative.onStreamChunk(id,delta);}"
            + "if(!stopButton()){clearTimeout(stableTimer);stableTimer=setTimeout(()=>finish(''),1800);}else clearTimeout(stableTimer);}};"
            + "observer=new MutationObserver(update);observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true});"
            + "timer=setTimeout(()=>finish('Provider response timed out after 180 seconds'),180000);update();"
            + "}catch(e){finish(String(e&&e.message||e));}})();";
        main.post(() -> evaluateJavascript(script, null));
    }


    /**
     * Delete the currently selected provider conversation through its visible UI,
     * then open and verify a clean conversation. No private provider endpoint is used.
     */
    public void resetConversation(ResetCallback callback) {
        if (!isProviderPageReady()) {
            callback.onComplete(false, "服务商网页尚未准备好，请先完成登录", "");
            return;
        }
        final String id = java.util.UUID.randomUUID().toString();
        resets.put(id, callback);
        main.postDelayed(() -> {
            ResetCallback expired = resets.remove(id);
            if (expired != null) expired.onComplete(false, "会话重置超时，无法确认删除和新会话状态；API 服务保持停止", getUrl() == null ? "" : getUrl());
        }, 45000);
        String provider = JSONObject.quote(providerId);
        String script = "(async()=>{const id=" + JSONObject.quote(id) + ";const provider=" + provider + ";"
            + "const visible=el=>!!el&&el.getClientRects().length>0&&!el.disabled&&el.getAttribute('aria-disabled')!=='true';"
            + "const label=el=>[el.getAttribute('aria-label'),el.getAttribute('title'),el.innerText].filter(Boolean).join(' ');"
            + "const oldUrl=location.href;const path=location.pathname;"
            + "let oldId='';"
            + "if(provider==='chatgpt')oldId=path.match(/\\/c\\/([^/?#]+)/)?.[1]||'';"
            + "else if(provider==='deepseek')oldId=path.match(/\\/(?:a\\/)?chat\\/s\\/([^/?#]+)/)?.[1]||'';"
            + "else if(provider==='claude')oldId=path.match(/\\/chat\\/([^/?#]+)/)?.[1]||'';"
            + "else oldId=path.match(/\\/(?:chat|conversation)\\/([^/?#]+)/)?.[1]||'';"
            + "const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));"
            + "const fail=message=>ApiHubNative.onResetDone(id,false,message,location.href);"
            + "const existingMessages=provider==='chatgpt'?'[data-message-author-role=user],[data-message-author-role=assistant]':provider==='deepseek'?'.ds-markdown':provider==='claude'?'div.font-claude-response,[data-is-streaming]':'[data-message-author-role=assistant],[class*=message]';"
            + "if(!oldId&&document.querySelector(existingMessages)){fail('无法识别当前会话 ID，但页面已有聊天内容；为避免留下旧上下文，已停止重置');return;}"
            + "try{if(oldId){const links=[...document.querySelectorAll('a[href]')].filter(a=>{try{return new URL(a.href,location.href).pathname.includes(oldId);}catch(e){return false;}});"
            + "const link=links.find(visible);if(!link){fail('找不到当前会话的侧边栏记录，已停止以避免误删其他会话');return;}"
            + "let row=link;for(let depth=0;depth<6&&row.parentElement;depth++){if(row.querySelectorAll('button,[role=button]').length)break;row=row.parentElement;}"
            + "let menu=[...row.querySelectorAll('button,[role=button]')].find(el=>visible(el)&&/(more|option|menu|更多|选项|菜单)/i.test(label(el)));"
            + "if(!menu){row.dispatchEvent(new MouseEvent('mouseenter',{bubbles:true}));await wait(350);menu=[...row.querySelectorAll('button,[role=button]')].find(el=>visible(el)&&/(more|option|menu|更多|选项|菜单)/i.test(label(el)));}"
            + "if(!menu){fail('找不到当前会话菜单按钮，未执行删除');return;}menu.click();await wait(350);"
            + "const del=[...document.querySelectorAll('[role=menuitem],button,[role=button]')].find(el=>visible(el)&&/^(delete|删除|移除|remove)(\\s|$)/i.test((el.innerText||el.getAttribute('aria-label')||'').trim()));"
            + "if(!del){fail('会话菜单中没有识别到删除操作，未执行删除');return;}del.click();await wait(300);"
            + "const dialogs=[...document.querySelectorAll('[role=dialog],dialog,[aria-modal=true]')].filter(visible);const scope=dialogs[dialogs.length-1]||document;"
            + "const confirm=[...scope.querySelectorAll('button,[role=button]')].find(el=>visible(el)&&/^(delete|删除|confirm|确认|移除)$/i.test((el.innerText||el.getAttribute('aria-label')||'').trim()));"
            + "if(!confirm){fail('未出现删除确认框，未确认删除');return;}confirm.click();"
            + "let gone=false;for(let n=0;n<50;n++){const still=[...document.querySelectorAll('a[href]')].some(a=>{try{return new URL(a.href,location.href).pathname.includes(oldId);}catch(e){return false;}});"
            + "if(!still||location.href!==oldUrl){gone=true;break;}await wait(200);}if(!gone){fail('服务商未确认旧会话已删除，已停止重置');return;}}"
            + "const composer=()=>{const selectors=provider==='chatgpt'?'#prompt-textarea,[contenteditable=true][data-placeholder],textarea[placeholder]':"
            + "provider==='deepseek'?'#chat-input,textarea,[contenteditable=true]':provider==='claude'?'[data-testid=chat-input] [contenteditable=true],[contenteditable=true],textarea':'[role=textbox],textarea,[contenteditable=true]';"
            + "return [...document.querySelectorAll(selectors)].find(visible);};"
            + "if(oldId&&location.href===oldUrl){const fresh=[...document.querySelectorAll('a,button,[role=button]')].find(el=>visible(el)&&"
            + "/(new chat|new conversation|start new|新建聊天|新对话|开始新对话)/i.test(label(el)));if(fresh)fresh.click();}"
            + "let ready=false;for(let n=0;n<100;n++){if((!oldId||!location.pathname.includes(oldId))&&composer()){ready=true;break;}await wait(200);}"
            + "const remainingMessages=document.querySelectorAll(existingMessages).length;"
            + "if(!ready||remainingMessages>0||(oldId&&location.pathname.includes(oldId))){fail('旧会话已删除，但无法确认当前页面是空白新会话；请检查网页后再发送 API 请求');return;}"
            + "ApiHubNative.onResetDone(id,true,oldId?'旧会话已删除，新会话已创建':'当前已是空白会话，新会话已确认',location.href);"
            + "}catch(e){fail(String(e&&e.message||e));}})();";
        main.post(() -> evaluateJavascript(script, null));
    }

    public void cancel(String requestId) {
        main.post(() -> evaluateJavascript(
            "window.__apiHubAborters&&window.__apiHubAborters[" + JSONObject.quote(requestId) + "]"
            + "&&window.__apiHubAborters[" + JSONObject.quote(requestId) + "].abort();"
            + "window.__apiHubDomAborters&&window.__apiHubDomAborters[" + JSONObject.quote(requestId) + "]"
            + "&&window.__apiHubDomAborters[" + JSONObject.quote(requestId) + "]()", null));
        ResultCallback result = requests.remove(requestId);
        if (result != null) result.onResult(0, "", "Request cancelled");
        StreamCallback stream = streams.remove(requestId);
        if (stream != null) stream.onComplete("Request cancelled");
    }

    private boolean isAllowedMethod(String method) {
        if (method == null) return true;
        String normalized = method.toUpperCase();
        return "GET".equals(normalized) || "POST".equals(normalized)
            || "PUT".equals(normalized) || "PATCH".equals(normalized)
            || "DELETE".equals(normalized);
    }

    private boolean isSafeRelativePath(String path) {
        if (path == null || !path.startsWith("/") || path.startsWith("//")
                || path.indexOf((char) 92) >= 0 || path.contains("://")) return false;
        String decoded = android.net.Uri.decode(path);
        if (decoded.startsWith("//") || decoded.indexOf((char) 92) >= 0) return false;
        for (String segment : decoded.split("/")) {
            if ("..".equals(segment)) return false;
        }
        android.net.Uri uri = android.net.Uri.parse(path);
        return uri.getScheme() == null && uri.getAuthority() == null;
    }

    private final class NativeCallbacks {
        @JavascriptInterface
        public void onResult(String id, int status, String body, String error) {
            ResultCallback callback = requests.remove(id);
            if (callback != null) main.post(() -> callback.onResult(status, body, error));
        }

        @JavascriptInterface
        public void onResetDone(String id, boolean success, String message, String url) {
            ResetCallback callback = resets.remove(id);
            if (callback != null) main.post(() -> callback.onComplete(success, message, url));
        }

        @JavascriptInterface
        public void onStreamResponse(String id, int status) {
            StreamCallback callback = streams.get(id);
            if (callback != null) main.post(() -> callback.onResponse(status));
        }

        @JavascriptInterface
        public void onStreamChunk(String id, String chunk) {
            StreamCallback callback = streams.get(id);
            if (callback != null) main.post(() -> callback.onChunk(chunk));
        }

        @JavascriptInterface
        public void onStreamDone(String id, String error) {
            StreamCallback callback = streams.remove(id);
            if (callback != null) main.post(() -> callback.onComplete(error));
        }
    }
}