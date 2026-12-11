package com.apihub.client;

import com.apihub.client.runtime.ApiRuntimeService;
import com.apihub.client.runtime.RuntimeKeyStore;
import com.apihub.client.runtime.ProviderWebViewController;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "ApiRuntime")
public final class ApiRuntimePlugin extends Plugin {
    @Override public void load() { super.load(); ProviderWebViewController.get().attach(getActivity()); }
    @PluginMethod
    public void getStatus(PluginCall call) {
        try {
            String key = RuntimeKeyStore.getOrCreate(getContext());
            JSObject result = new JSObject();
            result.put("running", ApiRuntimeService.isRunning());
            result.put("port", 4010);
            result.put("baseUrl", "http://127.0.0.1:4010");
            result.put("apiKey", key);
            result.put("provider", "chatgpt");
            result.put("providerStatus", ProviderWebViewController.get().providerStatus());
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Could not read the encrypted local API key", error);
        }
    }

    @PluginMethod
    public void connectProvider(PluginCall call) {
        String provider = call.getString("provider", "chatgpt");
        if (!"chatgpt".equals(provider)) { call.reject("This build currently supports ChatGPT web login only."); return; }
        try {
            ProviderWebViewController.get().openLogin();
            JSObject result = new JSObject();
            result.put("opened", true);
            call.resolve(result);
        } catch (Exception error) { call.reject("Could not open provider login", error); }
    }

    @PluginMethod
    public void closeProviderLogin(PluginCall call) {
        ProviderWebViewController.get().closeLogin();
        call.resolve();
    }

    @PluginMethod
    public void disconnectProvider(PluginCall call) {
        ProviderWebViewController.get().clearSession();
        call.resolve();
    }
}
