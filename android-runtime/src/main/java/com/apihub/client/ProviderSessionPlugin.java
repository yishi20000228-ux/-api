package com.apihub.client;

import android.os.Handler;
import android.os.Looper;

import android.app.Dialog;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.webkit.WebView;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Presents the official provider login page inside the app-owned WebView.
 * The WebView is retained in the Activity window after the login dialog is
 * dismissed so its app-scoped cookies can be used by the local runtime.
 */
@CapacitorPlugin(name = "ProviderSession")
public class ProviderSessionPlugin extends Plugin {
    private static volatile ProviderSessionWebView activeSession;
    private static volatile FrameLayout parkingHost;
    private Dialog qqConsoleDialog;
    private Dialog personalQQDialog;
    private Dialog linuxDesktopDialog;

    public static ProviderSessionWebView getActiveSession() {
        return activeSession;
    }

    @PluginMethod
    public void login(PluginCall call) {
        String provider = call.getString("provider");
        if (provider == null || provider.trim().isEmpty()) {
            call.reject("provider is required");
            return;
        }

        getActivity().runOnUiThread(() -> {
            try {
                ProviderSessionWebView session = new ProviderSessionWebView(getActivity());
                session.login(provider);

                Dialog dialog = new Dialog(getActivity());
                LinearLayout layout = new LinearLayout(getActivity());
                layout.setOrientation(LinearLayout.VERTICAL);
                layout.setBackgroundColor(android.graphics.Color.WHITE);

                TextView title = new TextView(getActivity());
                title.setText("登录 " + provider + " 官方网站");
                title.setTextSize(17);
                title.setPadding(20, 16, 20, 16);
                layout.addView(title, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

                layout.addView(session, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

                Button done = new Button(getActivity());
                done.setText("完成登录并启动 API");
                layout.addView(done, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

                dialog.setContentView(layout);
                dialog.setCancelable(true);
                dialog.setOnDismissListener(ignored -> {
                    if (activeSession != session) {
                        ViewGroup parent = (ViewGroup) session.getParent();
                        if (parent != null) parent.removeView(session);
                        session.destroy();
                        call.reject("Login cancelled");
                    }
                });

                done.setOnClickListener(view -> {
                    try {
                        ViewGroup oldParent = (ViewGroup) session.getParent();
                        if (oldParent != null) oldParent.removeView(session);

                        if (parkingHost != null) {
                            ViewGroup previous = (ViewGroup) parkingHost.getParent();
                            if (previous != null) previous.removeView(parkingHost);
                        }

                        parkingHost = new FrameLayout(getActivity());
                        parkingHost.setAlpha(0.01f);
                        parkingHost.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
                        parkingHost.addView(session, new FrameLayout.LayoutParams(2, 2, Gravity.TOP | Gravity.START));
                        getActivity().addContentView(parkingHost,
                            new ViewGroup.LayoutParams(2, 2));
                        activeSession = session;

                        JSObject result = startLocalServer();
                        result.put("provider", provider);
                        result.put("pageReady", session.isProviderPageReady());
                        call.resolve(result);
                        dialog.dismiss();
                    } catch (Exception error) {
                        call.reject("Could not retain provider session", error);
                        dialog.dismiss();
                    }
                });

                dialog.show();
                dialog.getWindow().setLayout(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    (int) (getActivity().getResources().getDisplayMetrics().heightPixels * 0.88f));
            } catch (Exception error) {
                call.reject("Could not open provider login", error);
            }
        });
    }

    private int probeLocalEndpoint(String endpoint) throws Exception {
        java.net.HttpURLConnection connection = (java.net.HttpURLConnection)
            new java.net.URL(endpoint).openConnection();
        try {
            connection.setConnectTimeout(1200);
            connection.setReadTimeout(1200);
            connection.setInstanceFollowRedirects(false);
            return connection.getResponseCode();
        } finally {
            connection.disconnect();
        }
    }

    @PluginMethod
    public void openPersonalQQConsole(PluginCall call) {
        Integer requestedPort = call.getInt("port");
        final int consolePort = requestedPort == null ? 5099 : requestedPort;
        if (consolePort < 1024 || consolePort > 65535) {
            call.reject("协议端 WebUI 端口必须在 1024–65535 之间。");
            return;
        }
        new Thread(() -> {
            final int status;
            try { status = probeLocalEndpoint("http://127.0.0.1:" + consolePort + "/"); }
            catch (Exception error) {
                call.reject("未检测到本机个人 QQ 协议端控制台（端口 " + consolePort + "）。请先启动协议端。", error);
                return;
            }
            if (status < 200 || status >= 400) {
                call.reject("个人 QQ 协议端返回 HTTP " + status + "，无法打开登录窗口.");
                return;
            }
            getActivity().runOnUiThread(() -> {
                try {
                    if (personalQQDialog != null && personalQQDialog.isShowing()) {
                        personalQQDialog.show(); call.resolve(new JSObject()); return;
                    }
                    LinearLayout layout = new LinearLayout(getActivity());
                    layout.setOrientation(LinearLayout.VERTICAL);
                    layout.setBackgroundColor(android.graphics.Color.WHITE);
                    TextView title = new TextView(getActivity());
                    title.setText("个人 QQ 协议端登录"); title.setTextSize(17); title.setPadding(18, 12, 18, 12);
                    layout.addView(title, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
                    WebView console = new WebView(getActivity());
                    console.getSettings().setJavaScriptEnabled(true);
                    console.getSettings().setDomStorageEnabled(true);
                    console.getSettings().setAllowFileAccess(false);
                    console.getSettings().setAllowContentAccess(false);
                    console.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
                    console.setWebViewClient(new android.webkit.WebViewClient() {
                        private boolean isLocal(String value) {
                            android.net.Uri uri = android.net.Uri.parse(value);
                            return "http".equalsIgnoreCase(uri.getScheme()) && "127.0.0.1".equals(uri.getHost())
                                && String.valueOf(consolePort).equals(uri.getPort() < 0 ? "" : String.valueOf(uri.getPort()));
                        }
                        @Override public boolean shouldOverrideUrlLoading(WebView view, String url) { return !isLocal(url); }
                    });
                    layout.addView(console, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
                    Button close = new Button(getActivity()); close.setText("关闭");
                    layout.addView(close, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
                    personalQQDialog = new Dialog(getActivity()); personalQQDialog.setContentView(layout); personalQQDialog.setCancelable(true);
                    personalQQDialog.setOnDismissListener(ignored -> { console.stopLoading(); console.destroy(); personalQQDialog = null; });
                    close.setOnClickListener(view -> personalQQDialog.dismiss());
                    personalQQDialog.show();
                    personalQQDialog.getWindow().setLayout(ViewGroup.LayoutParams.MATCH_PARENT,
                        (int) (getActivity().getResources().getDisplayMetrics().heightPixels * 0.92f));
                    console.loadUrl("http://127.0.0.1:" + consolePort + "/");
                    call.resolve(new JSObject());
                } catch (Exception error) { call.reject("无法打开个人 QQ 协议端控制台", error); }
            });
        }, "apihub-personal-qq-probe").start();
    }


    @PluginMethod
    public void personalQQStatus(PluginCall call) {
        Integer requestedPort = call.getInt("port");
        final int consolePort = requestedPort == null ? 5099 : requestedPort;
        if (consolePort < 1024 || consolePort > 65535) {
            call.reject("协议端 WebUI 端口必须在 1024–65535 之间。");
            return;
        }
        new Thread(() -> {
            boolean available = false;
            int status = 0;
            java.net.HttpURLConnection connection = null;
            try {
                java.net.URL url = new java.net.URL("http://127.0.0.1:" + consolePort + "/");
                connection = (java.net.HttpURLConnection) url.openConnection();
                connection.setConnectTimeout(900);
                connection.setReadTimeout(900);
                connection.setInstanceFollowRedirects(false);
                status = connection.getResponseCode();
                available = status >= 200 && status < 400;
            } catch (Exception ignored) {
                available = false;
            } finally {
                if (connection != null) connection.disconnect();
            }
            JSObject result = new JSObject();
            result.put("available", available);
            result.put("status", status);
            result.put("port", consolePort);
            call.resolve(result);
        }).start();
    }

    @PluginMethod
    public void qqConsoleStatus(PluginCall call) {
        new Thread(() -> {
            boolean available = false;
            int status = 0;
            java.net.HttpURLConnection connection = null;
            try {
                java.net.URL url = new java.net.URL("http://127.0.0.1:6185/");
                connection = (java.net.HttpURLConnection) url.openConnection();
                connection.setConnectTimeout(900);
                connection.setReadTimeout(900);
                connection.setInstanceFollowRedirects(false);
                status = connection.getResponseCode();
                available = status >= 200 && status < 400;
            } catch (Exception ignored) {
                available = false;
            } finally {
                if (connection != null) connection.disconnect();
            }
            boolean listener = false;
            java.net.Socket socket = new java.net.Socket();
            try {
                socket.connect(new java.net.InetSocketAddress("127.0.0.1", 6199), 800);
                listener = true;
            } catch (Exception ignored) {
                listener = false;
            } finally {
                try { socket.close(); } catch (Exception ignored) {}
            }
            boolean onebotConnected = false;
            String connectionLog = "";
            java.io.File runtimeLog = new java.io.File(getContext().getFilesDir(), "astrbot-runtime.log");
            if (runtimeLog.isFile()) {
                try (java.io.RandomAccessFile log = new java.io.RandomAccessFile(runtimeLog, "r")) {
                    long length = log.length();
                    long start = Math.max(0L, length - 1024L * 1024L);
                    log.seek(start);
                    byte[] bytes = new byte[(int)(length - start)];
                    log.readFully(bytes);
                    String tail = new String(bytes, java.nio.charset.StandardCharsets.UTF_8);
                    String marker = "aiocqhttp(OneBot v11) 适配器已连接";
                    int markerIndex = tail.lastIndexOf(marker);
                    int closedIndex = tail.lastIndexOf("aiocqhttp 适配器已被关闭");
                    int currentRunIndex = tail.lastIndexOf("API_HUB_ASTRBOT_STARTING");
                    // Ignore a connection marker left by a previous process run.
                    // A live TCP listener alone is not proof of an active OneBot client.
                    onebotConnected = AstrBotRuntimeService.isRunning()
                        && currentRunIndex >= 0
                        && markerIndex > currentRunIndex
                        && markerIndex > closedIndex;
                    int relevantIndex = onebotConnected ? markerIndex : Math.max(currentRunIndex, closedIndex);
                    if (relevantIndex >= 0) {
                        int lineStart = tail.lastIndexOf('\n', relevantIndex);
                        int lineEnd = tail.indexOf('\n', relevantIndex);
                        connectionLog = tail.substring(lineStart < 0 ? 0 : lineStart + 1, lineEnd < 0 ? tail.length() : lineEnd).trim();
                    }
                } catch (Exception ignored) {}
            }
            final boolean ready = available;
            final int responseCode = status;
            final boolean onebotListener = listener;
            JSObject result = new JSObject();
            result.put("available", ready);
            result.put("status", responseCode);
            result.put("onebotListener", onebotListener);
            result.put("onebotConnected", onebotConnected);
            result.put("connectionLog", connectionLog);
            result.put("onebotPort", 6199);
            call.resolve(result);
        }).start();
    }

    @PluginMethod
    public void openQQConsole(PluginCall call) {
        new Thread(() -> {
            final int status;
            try { status = probeLocalEndpoint("http://127.0.0.1:6185/"); }
            catch (Exception error) {
                call.reject("本机 AstrBot 控制台不可用，请先启动 AstrBot 服务。", error);
                return;
            }
            if (status < 200 || status >= 400) {
                call.reject("本机 AstrBot 控制台返回 HTTP " + status + "，无法打开。");
                return;
            }
            getActivity().runOnUiThread(() -> {
                try {
                    if (qqConsoleDialog != null && qqConsoleDialog.isShowing()) {
                        qqConsoleDialog.show(); call.resolve(new JSObject()); return;
                    }
                    LinearLayout layout = new LinearLayout(getActivity());
                    layout.setOrientation(LinearLayout.VERTICAL);
                    layout.setBackgroundColor(android.graphics.Color.WHITE);
                    TextView title = new TextView(getActivity());
                    title.setText("AstrBot 控制台"); title.setTextSize(17); title.setPadding(18, 12, 18, 12);
                    layout.addView(title, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
                    WebView console = new WebView(getActivity());
                    console.getSettings().setJavaScriptEnabled(true);
                    console.getSettings().setDomStorageEnabled(true);
                    console.getSettings().setAllowFileAccess(false);
                    console.getSettings().setAllowContentAccess(false);
                    console.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
                    console.setWebViewClient(new android.webkit.WebViewClient() {
                        private boolean isLocal(String value) {
                            android.net.Uri uri = android.net.Uri.parse(value);
                            return "http".equalsIgnoreCase(uri.getScheme()) && "127.0.0.1".equals(uri.getHost())
                                && "6185".equals(uri.getPort() < 0 ? "" : String.valueOf(uri.getPort()));
                        }
                        @Override public boolean shouldOverrideUrlLoading(WebView view, String url) { return !isLocal(url); }
                    });
                    layout.addView(console, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
                    Button close = new Button(getActivity()); close.setText("关闭");
                    layout.addView(close, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
                    qqConsoleDialog = new Dialog(getActivity()); qqConsoleDialog.setContentView(layout); qqConsoleDialog.setCancelable(true);
                    qqConsoleDialog.setOnDismissListener(ignored -> { console.stopLoading(); console.destroy(); qqConsoleDialog = null; });
                    close.setOnClickListener(view -> qqConsoleDialog.dismiss());
                    qqConsoleDialog.show();
                    qqConsoleDialog.getWindow().setLayout(ViewGroup.LayoutParams.MATCH_PARENT,
                        (int) (getActivity().getResources().getDisplayMetrics().heightPixels * 0.92f));
                    console.loadUrl("http://127.0.0.1:6185/");
                    call.resolve(new JSObject());
                } catch (Exception error) { call.reject("无法打开本机 AstrBot 控制台", error); }
            });
        }, "apihub-astrbot-console-probe").start();
    }


    @PluginMethod
    public void status(PluginCall call) {
        JSObject result = new JSObject();
        ProviderSessionWebView session = activeSession;
        result.put("connected", session != null && session.isProviderPageReady());
        result.put("provider", session == null ? "" : session.getProviderId());
        result.put("origin", session == null ? "" : session.getPageOrigin());
        call.resolve(result);
    }

    private JSObject startLocalServer() throws Exception {
        ProviderSessionWebView session = activeSession;
        if (session == null || !session.isProviderPageReady()
                || (!"chatgpt".equals(session.getProviderId()) && !"deepseek".equals(session.getProviderId()) && !"claude".equals(session.getProviderId()) && !"doubao".equals(session.getProviderId()) && !"kimi".equals(session.getProviderId()) && !"qwen".equals(session.getProviderId()))) {
            throw new IllegalStateException("请先完成 ChatGPT、DeepSeek、Claude、豆包、Kimi 或 Qwen 官方网页登录。");
        }
        String key = ApiKeyStore.getOrCreate(getContext());
        android.content.Intent intent = new android.content.Intent(getContext(), ApiGatewayService.class);
        intent.setAction(ApiGatewayService.ACTION_START);
        intent.putExtra(ApiGatewayService.EXTRA_API_KEY, key);
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
            getActivity().startForegroundService(intent);
        } else {
            getActivity().startService(intent);
        }
        JSObject result = new JSObject();
        result.put("api_key", key);
        result.put("base_url", "http://127.0.0.1:" + ApiGatewayService.PORT + "/v1");
        boolean lanAccess = getContext().getSharedPreferences("api_hub", android.content.Context.MODE_PRIVATE)
            .getBoolean("lan_access", false);
        String lanIp = lanAccess ? getLanIPv4() : "";
        result.put("lan_access", lanAccess);
        result.put("lan_url", lanIp.isEmpty() ? "" : "http://" + lanIp + ":" + ApiGatewayService.PORT + "/v1");
        result.put("model", session.getProviderId() + "-web");
        result.put("status", "starting");
        return result;
    }

    @PluginMethod
    public void startServer(PluginCall call) {
        try {
            call.resolve(startLocalServer());
        } catch (Exception error) {
            call.reject("无法启动本机 API 服务", error);
        }
    }

    @PluginMethod
    public void resetConversation(PluginCall call) {
        ProviderSessionWebView session = activeSession;
        if (session == null || !session.isProviderPageReady()) {
            call.reject("服务商网页未就绪，无法安全重置会话");
            return;
        }
        boolean wasRunning = ApiGatewayService.isRunning();
        if (wasRunning) {
            android.content.Intent stop = new android.content.Intent(getContext(), ApiGatewayService.class);
            stop.setAction(ApiGatewayService.ACTION_STOP);
            getActivity().startService(stop);
        }
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            session.resetConversation((success, message, url) -> {
                if (!success) {
                    call.reject(message == null ? "会话删除或新建未能确认；API 服务保持停止" : message);
                    return;
                }
                try {
                    if (wasRunning) startLocalServer();
                    JSObject result = new JSObject();
                    result.put("reset", true);
                    result.put("message", message == null ? "会话已重置" : message);
                    result.put("url", url == null ? "" : url);
                    result.put("restarted", wasRunning);
                    call.resolve(result);
                } catch (Exception error) {
                    call.reject("会话已重置，但 API 服务重启失败", error);
                }
            });
        }, wasRunning ? 700 : 250);
    }

    @PluginMethod
    public void stopServer(PluginCall call) {
        android.content.Intent intent = new android.content.Intent(getContext(), ApiGatewayService.class);
        intent.setAction(ApiGatewayService.ACTION_STOP);
        getActivity().startService(intent);
        JSObject result = new JSObject();
        result.put("stopped", true);
        call.resolve(result);
    }

    @PluginMethod
    public void serverStatus(PluginCall call) {
        JSObject result = new JSObject();
        result.put("running", ApiGatewayService.isRunning());
        result.put("base_url", "http://127.0.0.1:" + ApiGatewayService.PORT + "/v1");
        boolean lanAccess = getContext().getSharedPreferences("api_hub", android.content.Context.MODE_PRIVATE)
            .getBoolean("lan_access", false);
        String lanIp = lanAccess ? getLanIPv4() : "";
        result.put("lan_access", lanAccess);
        result.put("lan_url", lanIp.isEmpty() ? "" : "http://" + lanIp + ":" + ApiGatewayService.PORT + "/v1");
        call.resolve(result);
    }

    @PluginMethod
    public void setLanAccess(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", false);
        getContext().getSharedPreferences("api_hub", android.content.Context.MODE_PRIVATE)
            .edit().putBoolean("lan_access", enabled).apply();
        boolean wasRunning = ApiGatewayService.isRunning();
        if (wasRunning) {
            try {
                String key = ApiKeyStore.getOrCreate(getContext());
                android.content.Intent intent = new android.content.Intent(getContext(), ApiGatewayService.class);
                intent.setAction(ApiGatewayService.ACTION_START);
                intent.putExtra(ApiGatewayService.EXTRA_API_KEY, key);
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                    getActivity().startForegroundService(intent);
                } else {
                    getActivity().startService(intent);
                }
            } catch (Exception error) {
                call.reject("无法重启 API 服务以应用局域网设置", error);
                return;
            }
        }
        String lanIp = enabled ? getLanIPv4() : "";
        JSObject result = new JSObject();
        result.put("lan_access", enabled);
        result.put("lan_url", lanIp.isEmpty() ? "" : "http://" + lanIp + ":" + ApiGatewayService.PORT + "/v1");
        result.put("restarting", wasRunning);
        call.resolve(result);
    }

    private String getLanIPv4() {
        try {
            java.util.Enumeration<java.net.NetworkInterface> interfaces = java.net.NetworkInterface.getNetworkInterfaces();
            while (interfaces != null && interfaces.hasMoreElements()) {
                java.net.NetworkInterface network = interfaces.nextElement();
                if (!network.isUp() || network.isLoopback()) continue;
                java.util.Enumeration<java.net.InetAddress> addresses = network.getInetAddresses();
                while (addresses.hasMoreElements()) {
                    java.net.InetAddress address = addresses.nextElement();
                    if (address instanceof java.net.Inet4Address && !address.isLoopbackAddress()) {
                        return address.getHostAddress();
                    }
                }
            }
        } catch (Exception ignored) {}
        return "";
    }



    @PluginMethod
    public void syncSnowLumaOneBot(PluginCall call) {
        Integer requestedPort = call.getInt("port");
        final int port = requestedPort == null ? 5099 : requestedPort;
        String wsUrl = call.getString("wsUrl", "ws://127.0.0.1:6199/ws");
        new Thread(() -> {
            try {
                JSObject result = toJSObject(
                    SnowLumaWebUiClient.syncAccounts(getContext(), port, wsUrl)
                );
                call.resolve(result);
            } catch (Exception error) {
                call.reject(error.getMessage() == null ? "SnowLuma 自动配置失败" : error.getMessage(), error);
            }
        }, "api-hub-snowluma-webui-sync").start();
    }

    @PluginMethod
    public void acceptSnowLumaAgreements(PluginCall call) {
        Integer requestedPort = call.getInt("port");
        final int port = requestedPort == null ? 5099 : requestedPort;
        new Thread(() -> {
            try {
                JSObject result = toJSObject(
                    SnowLumaWebUiClient.acceptAgreements(getContext(), port)
                );
                call.resolve(result);
            } catch (Exception error) {
                call.reject(error.getMessage() == null ? "SnowLuma 协议确认失败" : error.getMessage(), error);
            }
        }, "api-hub-snowluma-consent").start();
    }

    private JSObject toJSObject(org.json.JSONObject source) throws org.json.JSONException {
        JSObject result = new JSObject();
        java.util.Iterator<String> keys = source.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            result.put(key, source.opt(key));
        }
        return result;
    }

    @PluginMethod
    public void installSnowLumaRuntime(PluginCall call) {
        startSnowLumaAction(call, SnowLumaRuntimeService.ACTION_INSTALL);
    }

    @PluginMethod
    public void startSnowLumaRuntime(PluginCall call) {
        startSnowLumaAction(call, SnowLumaRuntimeService.ACTION_START);
    }

    @PluginMethod
    public void stopSnowLumaRuntime(PluginCall call) {
        android.content.Intent intent = new android.content.Intent(getContext(), SnowLumaRuntimeService.class);
        intent.setAction(SnowLumaRuntimeService.ACTION_STOP);
        getActivity().startService(intent);
        JSObject result = new JSObject();
        result.put("stopping", true);
        call.resolve(result);
    }

    @PluginMethod
    public void readAstrBotRuntimeLog(PluginCall call) {
        call.resolve(logResult(new java.io.File(getContext().getFilesDir(), "astrbot-runtime.log")));
    }

    @PluginMethod
    public void readSnowLumaRuntimeLog(PluginCall call) {
        JSObject result = logResult(new java.io.File(getContext().getNoBackupFilesDir(), "snowluma-runtime.log"));
        try {
            String text = result.getString("text");
            if (text != null) result.put("text", text.replaceAll("(?i)(initial credentials:\\s*user=\\S+\\s+password=)\\S+", "$1[REDACTED]"));
        } catch (Exception ignored) {}
        call.resolve(result);
    }

    private JSObject logResult(java.io.File file) {
        JSObject result = new JSObject();
        java.util.ArrayDeque<String> lines = new java.util.ArrayDeque<>();
        try (java.io.BufferedReader reader = new java.io.BufferedReader(new java.io.FileReader(file))) {
            String line;
            while ((line = reader.readLine()) != null) {
                lines.addLast(line);
                while (lines.size() > 200) lines.removeFirst();
            }
        } catch (Exception error) {
            result.put("text", "日志暂不可用：" + error.getMessage());
            return result;
        }
        StringBuilder text = new StringBuilder();
        for (String line : lines) text.append(line).append('\n');
        result.put("text", text.toString());
        result.put("path", file.getAbsolutePath());
        return result;
    }

    @PluginMethod
    public void snowLumaRuntimeStatus(PluginCall call) {
        JSObject result = new JSObject();
        result.put("running", SnowLumaRuntimeService.isRunning());
        result.put("installing", SnowLumaRuntimeService.isInstalling());
        java.io.File rootfs = new java.io.File(getContext().getFilesDir(), "usr/var/lib/proot-distro/installed-rootfs/ubuntu");
        result.put("installed", new java.io.File(rootfs, "root/SnowLuma/launcher.sh").isFile());
        int webUiPort = 5099;
        java.io.File runtimeConfig = new java.io.File(rootfs, "root/SnowLuma/config/runtime.json");
        if (runtimeConfig.isFile()) {
            try {
                StringBuilder json = new StringBuilder();
                try (java.io.BufferedReader reader = new java.io.BufferedReader(new java.io.FileReader(runtimeConfig))) {
                    String line;
                    while ((line = reader.readLine()) != null) json.append(line);
                }
                org.json.JSONObject config = new org.json.JSONObject(json.toString());
                webUiPort = config.optInt("webuiPort", 5099);
            } catch (Exception ignored) {}
        }
        result.put("webUiPort", webUiPort);
        result.put("webUiUrl", "http://127.0.0.1:" + webUiPort);
        result.put("logPath", new java.io.File(getContext().getNoBackupFilesDir(), "snowluma-runtime.log").getAbsolutePath());
        call.resolve(result);
    }

    private void startSnowLumaAction(PluginCall call, String action) {
        android.content.Intent intent = new android.content.Intent(getContext(), SnowLumaRuntimeService.class);
        intent.setAction(action);
        try {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) getActivity().startForegroundService(intent);
            else getActivity().startService(intent);
            JSObject result = new JSObject();
            result.put("started", true);
            result.put("message", SnowLumaRuntimeService.ACTION_INSTALL.equals(action)
                ? "已开始下载并校验 SnowLuma ARM64 完整版。"
                : "已请求启动 SnowLuma 个人 QQ 协议端。");
            call.resolve(result);
        } catch (Exception error) { call.reject("无法启动 SnowLuma 服务", error); }
    }

    @PluginMethod
    public void installUbuntuRuntime(PluginCall call) {
        new Thread(() -> {
            try {
                java.io.File rootfs = UbuntuRootfsInstaller.install(getContext());
                JSObject result = new JSObject();
                result.put("installed", true);
                result.put("path", rootfs.getAbsolutePath());
                result.put("message", "Ubuntu ARM64 rootfs 已通过 SHA-256 校验并安装。");
                call.resolve(result);
            } catch (Exception error) {
                call.reject(error.getMessage() == null ? "Ubuntu 环境安装失败" : error.getMessage(), error);
            }
        }, "api-hub-ubuntu-installer").start();
    }

    @PluginMethod
    public void installAstrBotRuntime(PluginCall call) {
        android.content.Intent intent = new android.content.Intent(getContext(), AstrBotRuntimeService.class);
        intent.setAction(AstrBotRuntimeService.ACTION_INSTALL);
        try {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) getActivity().startForegroundService(intent);
            else getActivity().startService(intent);
            JSObject result = new JSObject();
            result.put("installing", true);
            result.put("message", "已开始安装 AstrBot，安装日志保存在本机。");
            call.resolve(result);
        } catch (Exception error) { call.reject("无法启动 AstrBot 安装流程", error); }
    }

    @PluginMethod
    public void startAstrBotRuntime(PluginCall call) {
        android.content.Intent intent = new android.content.Intent(getContext(), AstrBotRuntimeService.class);
        intent.setAction(AstrBotRuntimeService.ACTION_START);
        try {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) getActivity().startForegroundService(intent);
            else getActivity().startService(intent);
            JSObject result = new JSObject();
            result.put("starting", true);
            result.put("message", "已请求启动 AstrBot；请稍后刷新状态。");
            call.resolve(result);
        } catch (Exception error) { call.reject("无法启动 AstrBot 本机运行环境", error); }
    }

    @PluginMethod
    public void stopAstrBotRuntime(PluginCall call) {
        android.content.Intent intent = new android.content.Intent(getContext(), AstrBotRuntimeService.class);
        intent.setAction(AstrBotRuntimeService.ACTION_STOP);
        getActivity().startService(intent);
        JSObject result = new JSObject();
        result.put("stopping", true);
        call.resolve(result);
    }

    @PluginMethod
    public void astrBotRuntimeStatus(PluginCall call) {
        JSObject result = new JSObject();
        java.io.File rootfs = new java.io.File(getContext().getFilesDir(), "usr/var/lib/proot-distro/installed-rootfs/ubuntu");
        // PRoot/loader are extracted by PackageManager into nativeLibraryDir.
        // Merely finding the source manifest in APK assets is not proof that
        // the executable payload is present or executable on this device.
        java.io.File nativeDir = new java.io.File(getContext().getApplicationInfo().nativeLibraryDir);
        java.io.File proot = new java.io.File(nativeDir, "libapi_hub_proot.so");
        java.io.File loader = new java.io.File(nativeDir, "libapi_hub_proot_loader.so");
        boolean prootReady = proot.isFile() && proot.canExecute()
            && loader.isFile() && loader.canExecute();
        result.put("running", AstrBotRuntimeService.isRunning());
        result.put("installing", AstrBotRuntimeService.isInstalling());
        result.put("prootAvailable", prootReady);
        result.put("prootPath", proot.getAbsolutePath());
        result.put("loaderPath", loader.getAbsolutePath());
        result.put("ubuntuAvailable", new java.io.File(rootfs, "bin/bash").isFile());
        result.put("astrbotAvailable", new java.io.File(rootfs, "root/.local/bin/astrbot").isFile() && new java.io.File(rootfs, "root/AstrBot/.astrbot").isFile());
        result.put("dashboardUrl", "http://127.0.0.1:6185");
        result.put("logPath", new java.io.File(getContext().getFilesDir(), "astrbot-runtime.log").getAbsolutePath());
        call.resolve(result);
    }

    private void startLinuxDesktopAction(String action, PluginCall call) {
        android.content.Intent intent = new android.content.Intent(getContext(), LinuxDesktopRuntimeService.class);
        intent.setAction(action);
        try {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) getActivity().startForegroundService(intent);
            else getActivity().startService(intent);
            JSObject result = new JSObject();
            result.put("accepted", true);
            call.resolve(result);
        } catch (Exception error) { call.reject("无法启动 Linux QQ 桌面服务", error); }
    }

    @PluginMethod
    public void installLinuxQQDesktop(PluginCall call) {
        startLinuxDesktopAction(LinuxDesktopRuntimeService.ACTION_INSTALL, call);
    }

    @PluginMethod
    public void startLinuxDesktop(PluginCall call) {
        startLinuxDesktopAction(LinuxDesktopRuntimeService.ACTION_START_DESKTOP, call);
    }

    @PluginMethod
    public void startLinuxQQ(PluginCall call) {
        startLinuxDesktopAction(LinuxDesktopRuntimeService.ACTION_START_QQ, call);
    }

    @PluginMethod
    public void stopLinuxQQDesktop(PluginCall call) {
        startLinuxDesktopAction(LinuxDesktopRuntimeService.ACTION_STOP, call);
    }

    @PluginMethod
    public void linuxQQDesktopStatus(PluginCall call) {
        java.io.File root = new java.io.File(getContext().getFilesDir(), "usr/var/lib/proot-distro/installed-rootfs/ubuntu");
        JSObject result = new JSObject();
        result.put("installing", LinuxDesktopRuntimeService.isInstalling());
        result.put("desktopRunning", LinuxDesktopRuntimeService.isDesktopRunning());
        result.put("qqRunning", LinuxDesktopRuntimeService.isQQRunning());
        result.put("ubuntuAvailable", new java.io.File(root, "bin/bash").isFile());
        result.put("qqInstalled", new java.io.File(root, "opt/QQ/qq").isFile());
        result.put("compatProfileAvailable", new java.io.File(root, "manager/extensions/desktop/compat-profile.json").isFile());
        result.put("desktopReady", new java.io.File(root, "usr/bin/Xvfb").isFile()
            && new java.io.File(root, "usr/bin/x11vnc").isFile()
            && new java.io.File(root, "usr/bin/websockify").isFile()
            && new java.io.File(root, "usr/share/novnc/vnc.html").isFile()
            && new java.io.File(root, "manager/extensions/desktop/libguest-compat.so").isFile());
        result.put("desktopUrl", "http://127.0.0.1:6081/vnc.html?autoconnect=true&resize=remote");
        result.put("logPath", new java.io.File(getContext().getFilesDir(), "linux-desktop.log").getAbsolutePath());
        call.resolve(result);
    }

    @PluginMethod
    public void openLinuxQQDesktop(PluginCall call) {
        new Thread(() -> {
            final int status;
            try { status = probeLocalEndpoint("http://127.0.0.1:6081/vnc.html"); }
            catch (Exception error) { call.reject("Linux QQ 桌面尚未启动，请先启动桌面服务。", error); return; }
            if (status < 200 || status >= 400) { call.reject("noVNC 桌面返回 HTTP " + status); return; }
            getActivity().runOnUiThread(() -> {
                try {
                    if (linuxDesktopDialog != null && linuxDesktopDialog.isShowing()) {
                        linuxDesktopDialog.show(); call.resolve(new JSObject()); return;
                    }
                    LinearLayout layout = new LinearLayout(getActivity());
                    layout.setOrientation(LinearLayout.VERTICAL);
                    layout.setBackgroundColor(android.graphics.Color.WHITE);
                    TextView title = new TextView(getActivity());
                    title.setText("Linux QQ 扫码登录"); title.setTextSize(17); title.setPadding(18, 12, 18, 12);
                    layout.addView(title, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
                    WebView desktop = new WebView(getActivity());
                    desktop.getSettings().setJavaScriptEnabled(true);
                    desktop.getSettings().setDomStorageEnabled(true);
                    desktop.getSettings().setAllowFileAccess(false);
                    desktop.getSettings().setAllowContentAccess(false);
                    desktop.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
                    desktop.setWebViewClient(new android.webkit.WebViewClient() {
                        private boolean local(String value) {
                            android.net.Uri uri = android.net.Uri.parse(value);
                            return "http".equalsIgnoreCase(uri.getScheme()) && "127.0.0.1".equals(uri.getHost())
                                && (uri.getPort() == 6081 || uri.getPort() == -1);
                        }
                        @Override public boolean shouldOverrideUrlLoading(WebView view, String url) { return !local(url); }
                    });
                    layout.addView(desktop, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
                    Button close = new Button(getActivity()); close.setText("返回 API Hub");
                    layout.addView(close, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
                    linuxDesktopDialog = new Dialog(getActivity()); linuxDesktopDialog.setContentView(layout); linuxDesktopDialog.setCancelable(true);
                    linuxDesktopDialog.setOnDismissListener(ignored -> { desktop.stopLoading(); desktop.destroy(); linuxDesktopDialog = null; });
                    close.setOnClickListener(view -> linuxDesktopDialog.dismiss());
                    linuxDesktopDialog.show();
                    int screenWidth = getActivity().getResources().getDisplayMetrics().widthPixels;
                    int screenHeight = getActivity().getResources().getDisplayMetrics().heightPixels;
                    int dialogWidth = Math.min((int)(screenWidth * 0.94f),
                        (int)(420 * getActivity().getResources().getDisplayMetrics().density));
                    int dialogHeight = Math.min((int)(screenHeight * 0.76f),
                        (int)(620 * getActivity().getResources().getDisplayMetrics().density));
                    linuxDesktopDialog.getWindow().setBackgroundDrawableResource(android.R.color.transparent);
                    linuxDesktopDialog.getWindow().setLayout(dialogWidth, dialogHeight);
                    desktop.loadUrl("http://127.0.0.1:6081/vnc.html?autoconnect=true&resize=remote");
                    call.resolve(new JSObject());
                } catch (Exception error) { call.reject("无法打开 Linux QQ 桌面", error); }
            });
        }).start();
    }

    @PluginMethod
    public void readLinuxQQDesktopLog(PluginCall call) {
        java.io.File file = new java.io.File(getContext().getFilesDir(), "linux-desktop.log");
        StringBuilder text = new StringBuilder();
        if (file.isFile()) {
            try (java.io.BufferedReader reader = new java.io.BufferedReader(new java.io.FileReader(file))) {
                java.util.ArrayDeque<String> lines = new java.util.ArrayDeque<>();
                String line;
                while ((line = reader.readLine()) != null) { lines.addLast(line); if (lines.size() > 120) lines.removeFirst(); }
                for (String item : lines) text.append(item).append("\n");
            } catch (Exception error) { call.reject("无法读取 Linux 桌面日志", error); return; }
        }
        JSObject result = new JSObject(); result.put("log", text.toString()); call.resolve(result);
    }

    @PluginMethod
    public void clear(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            // Stop the listener before destroying the WebView it uses for provider requests.
            getActivity().stopService(new android.content.Intent(getContext(), ApiGatewayService.class));
            ProviderSessionWebView session = activeSession;
            activeSession = null;
            if (parkingHost != null) {
                ViewGroup parent = (ViewGroup) parkingHost.getParent();
                if (parent != null) parent.removeView(parkingHost);
                parkingHost = null;
            }
            if (session != null) {
                session.stopLoading();
                session.destroy();
            }
            android.webkit.CookieManager.getInstance().removeAllCookies(null);
            android.webkit.CookieManager.getInstance().flush();
            call.resolve();
        });
    }
}
