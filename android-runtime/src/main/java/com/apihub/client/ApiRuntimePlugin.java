package com.apihub.client;

import android.content.Context;
import com.apihub.client.runtime.ApiRuntimeService;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "ApiRuntime")
public final class ApiRuntimePlugin extends Plugin {
    @PluginMethod
    public void getStatus(PluginCall call) {
        String key = getContext().getSharedPreferences("api_hub_local_runtime", Context.MODE_PRIVATE)
            .getString("client_key", "");
        JSObject result = new JSObject();
        result.put("running", ApiRuntimeService.isRunning());
        result.put("port", 4010);
        result.put("baseUrl", "http://127.0.0.1:4010");
        result.put("apiKey", key);
        call.resolve(result);
    }
}
