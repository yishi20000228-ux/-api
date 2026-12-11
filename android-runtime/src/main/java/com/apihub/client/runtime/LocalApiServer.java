package com.apihub.client.runtime;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Loopback-only OpenAI-compatible HTTP surface for the Android-owned runtime. */
final class LocalApiServer {
    static final int PORT = 4010;
    private static final String PREFS = "api_hub_local_runtime";
    private static final String KEY = "client_key";
    private final Context context;
    private final ExecutorService clients = Executors.newCachedThreadPool();
    private volatile boolean running;
    private ServerSocket server;

    LocalApiServer(Context context) { this.context = context.getApplicationContext(); }

    synchronized void start() throws Exception {
        if (running) return;
        ensureKey();
        server = new ServerSocket(PORT, 32, java.net.InetAddress.getByName("127.0.0.1"));
        running = true;
        Thread acceptor = new Thread(() -> {
            while (running) {
                try {
                    Socket socket = server.accept();
                    clients.execute(() -> handle(socket));
                } catch (Exception error) {
                    if (running) android.util.Log.e("ApiHubRuntime", "Accept failed", error);
                }
            }
        }, "api-hub-local-api");
        acceptor.setDaemon(true);
        acceptor.start();
    }

    synchronized void stop() {
        running = false;
        try { if (server != null) server.close(); } catch (Exception ignored) {}
        server = null;
        clients.shutdownNow();
    }

    boolean isRunning() { return running && server != null && !server.isClosed(); }

    String clientKey() {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, "");
    }

    private void ensureKey() {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (!prefs.getString(KEY, "").isEmpty()) return;
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        prefs.edit().putString(KEY, "sk-local-" + Base64.encodeToString(bytes, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING)).apply();
    }

    private void handle(Socket socket) {
        try (Socket client = socket) {
            client.setSoTimeout(15000);
            BufferedInputStream in = new BufferedInputStream(client.getInputStream());
            BufferedOutputStream out = new BufferedOutputStream(client.getOutputStream());
            String requestLine = readLine(in);
            if (requestLine == null) return;
            String[] request = requestLine.split(" ");
            if (request.length < 2) { respond(out, 400, error("Malformed HTTP request")); return; }
            String method = request[0], path = request[1].split("\\?", 2)[0];
            int contentLength = 0;
            String authorization = "";
            String line;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
                int colon = line.indexOf(':');
                if (colon < 1) continue;
                String name = line.substring(0, colon).trim().toLowerCase();
                String value = line.substring(colon + 1).trim();
                if (name.equals("content-length")) contentLength = Math.min(1024 * 1024, Integer.parseInt(value));
                if (name.equals("authorization")) authorization = value;
            }
            byte[] body = readBody(in, contentLength);
            if (path.equals("/health")) {
                respond(out, 200, new JSONObject().put("status", "ok").put("service", "android-local-api-runtime").put("port", PORT).toString());
                return;
            }
            if (!("Bearer " + clientKey()).equals(authorization)) {
                respond(out, 401, error("Invalid API key"));
                return;
            }
            if (method.equals("GET") && path.equals("/v1/models")) {
                respond(out, 200, new JSONObject().put("object", "list").put("data", new JSONArray()).toString());
                return;
            }
            if (method.equals("POST") && path.equals("/v1/chat/completions")) {
                respond(out, 503, error("No web-session provider is connected yet. Sign-in adapters must be installed before this endpoint can serve models."));
                return;
            }
            respond(out, 404, error("Unknown API route"));
        } catch (Exception error) {
            android.util.Log.w("ApiHubRuntime", "Request failed", error);
        }
    }

    private static String readLine(InputStream in) throws Exception {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        int previous = -1, current;
        while ((current = in.read()) != -1) {
            if (previous == 13 && current == 10) break;
            if (previous != -1) bytes.write(previous);
            previous = current;
        }
        if (current == -1 && bytes.size() == 0) return null;
        return bytes.toString(StandardCharsets.UTF_8.name());
    }

    private static byte[] readBody(InputStream in, int length) throws Exception {
        byte[] body = new byte[length];
        int offset = 0;
        while (offset < length) {
            int count = in.read(body, offset, length - offset);
            if (count < 0) throw new java.io.EOFException("Incomplete request body");
            offset += count;
        }
        return body;
    }

    private static String error(String message) {
        try { return new JSONObject().put("error", new JSONObject().put("message", message).put("type", "api_error")).toString(); }
        catch (Exception ignored) { return "{\\"error\\":{\\"message\\":\\"Internal error\\"}}"; }
    }

    private static void respond(BufferedOutputStream out, int status, String body) throws Exception {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        String label = status == 200 ? "OK" : status == 400 ? "Bad Request" : status == 401 ? "Unauthorized" : status == 404 ? "Not Found" : "Service Unavailable";
        out.write(("HTTP/1.1 " + status + " " + label + "\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: " + bytes.length + "\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
        out.write(bytes); out.flush();
    }
}
