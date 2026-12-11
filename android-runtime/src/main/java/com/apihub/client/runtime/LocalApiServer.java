package com.apihub.client.runtime;

import android.content.Context;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Loopback-only OpenAI-compatible API backed by the phone's own signed-in WebView. */
final class LocalApiServer {
    static final int PORT = 4010;
    private static final int MAX_BODY = 1024 * 1024;
    private final Context context;
    private final ExecutorService clients = Executors.newFixedThreadPool(8);
    private volatile boolean running;
    private ServerSocket server;

    LocalApiServer(Context context) { this.context = context.getApplicationContext(); }

    synchronized void start() throws Exception {
        if (running) return;
        RuntimeKeyStore.getOrCreate(context);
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
                if (name.equals("content-length")) contentLength = Integer.parseInt(value);
                if (name.equals("authorization")) authorization = value;
            }
            if (contentLength < 0 || contentLength > MAX_BODY) {
                respond(out, 413, error("Request body exceeds 1 MiB."));
                return;
            }
            byte[] body = readBody(in, contentLength);
            if (method.equals("OPTIONS")) { respond(out, 200, "{\\"ok\\":true}"); return; }
            if (path.equals("/health")) {
                respond(out, 200, new JSONObject().put("status", "ok")
                    .put("service", "android-local-api-runtime")
                    .put("provider", "chatgpt")
                    .put("provider_status", ProviderWebViewController.get().providerStatus())
                    .put("port", PORT).toString());
                return;
            }
            String expected = "Bearer " + RuntimeKeyStore.getOrCreate(context);
            if (!expected.equals(authorization)) {
                respond(out, 401, error("Invalid API key"));
                return;
            }
            if (method.equals("GET") && path.equals("/v1/models")) {
                JSONArray data = new JSONArray();
                if (ProviderWebViewController.get().isConnected()) {
                    data.put(new JSONObject().put("id", "web-chatgpt")
                        .put("object", "model").put("created", 0).put("owned_by", "chatgpt-web"));
                }
                respond(out, 200, new JSONObject().put("object", "list").put("data", data).toString());
                return;
            }
            if (method.equals("POST") && path.equals("/v1/chat/completions")) {
                handleChat(out, body);
                return;
            }
            respond(out, 404, error("Unknown API route"));
        } catch (Exception error) {
            android.util.Log.w("ApiHubRuntime", "Request failed", error);
        }
    }

    private void handleChat(BufferedOutputStream out, byte[] rawBody) throws Exception {
        JSONObject payload;
        try { payload = new JSONObject(new String(rawBody, StandardCharsets.UTF_8)); }
        catch (Exception error) { respond(out, 400, error("Request body must be valid JSON.")); return; }
        String model = payload.optString("model", "");
        if (!"web-chatgpt".equals(model)) {
            respond(out, 400, error("Unknown model. Use an ID returned by GET /v1/models."));
            return;
        }
        JSONArray messages = payload.optJSONArray("messages");
        if (messages == null || messages.length() == 0) {
            respond(out, 400, error("messages is required and must not be empty."));
            return;
        }
        String unsupported = unsupportedParameter(payload);
        if (unsupported != null) {
            respond(out, 400, error("The ChatGPT web-session adapter does not support '" + unsupported + "'."));
            return;
        }
        String prompt = buildPrompt(messages);
        if (prompt.trim().isEmpty()) { respond(out, 400, error("No text content found in messages.")); return; }
        boolean stream = payload.optBoolean("stream", false);
        ProviderWebViewController.StreamHandle handle = ProviderWebViewController.get().startChat(prompt);
        if (stream) streamResponse(out, handle, model);
        else nonStreamResponse(out, handle, model);
    }

    private static String unsupportedParameter(JSONObject payload) {
        String[] fields = {"temperature", "top_p", "max_tokens", "max_completion_tokens", "stop",
            "presence_penalty", "frequency_penalty", "logit_bias", "logprobs", "response_format",
            "tools", "tool_choice", "functions", "function_call", "stream_options"};
        for (String field : fields) if (payload.has(field) && !payload.isNull(field)) return field;
        return payload.optInt("n", 1) == 1 ? null : "n (only n=1 is supported)";
    }

    private static String buildPrompt(JSONArray messages) {
        StringBuilder prompt = new StringBuilder();
        for (int i = 0; i < messages.length(); i++) {
            JSONObject message = messages.optJSONObject(i);
            if (message == null) continue;
            String role = message.optString("role", "user");
            Object content = message.opt("content");
            String text = "";
            if (content instanceof String) text = (String) content;
            else if (content instanceof JSONArray) {
                JSONArray parts = (JSONArray) content;
                StringBuilder joined = new StringBuilder();
                for (int j = 0; j < parts.length(); j++) {
                    JSONObject part = parts.optJSONObject(j);
                    if (part != null && "text".equals(part.optString("type"))) {
                        if (joined.length() > 0) joined.append("\n");
                        joined.append(part.optString("text"));
                    }
                }
                text = joined.toString();
            }
            if (!text.trim().isEmpty()) {
                if (prompt.length() > 0) prompt.append("\n\n");
                prompt.append(role.toUpperCase()).append(": ").append(text);
            }
        }
        prompt.append("\n\nASSISTANT:");
        return prompt.toString();
    }

    private static void nonStreamResponse(BufferedOutputStream out,
            ProviderWebViewController.StreamHandle handle, String model) throws Exception {
        StringBuilder answer = new StringBuilder();
        String failure = "";
        boolean completed = false;
        long deadline = System.currentTimeMillis() + 130000;
        while (System.currentTimeMillis() < deadline) {
            String item = handle.next(1000);
            if (item == null) continue;
            if (ProviderWebViewController.StreamHandle.isTerminal(item)) {
                failure = ProviderWebViewController.StreamHandle.terminalError(item);
                completed = true;
                break;
            }
            answer.append(item);
        }
        if (!completed) failure = "TIMEOUT";
        if (!failure.isEmpty()) {
            int status = failure.contains("LOGIN_REQUIRED") ? 401 : failure.contains("TIMEOUT") ? 504 : 502;
            respond(out, status, error(failureMessage(failure)));
            return;
        }
        if (answer.length() == 0) { respond(out, 502, error("The provider returned an empty response.")); return; }
        String id = "chatcmpl-" + UUID.randomUUID().toString().replace("-", "");
        int completionTokens = Math.max(1, answer.length() / 4);
        JSONObject choice = new JSONObject().put("index", 0)
            .put("message", new JSONObject().put("role", "assistant").put("content", answer.toString()))
            .put("finish_reason", "stop");
        JSONObject response = new JSONObject().put("id", id).put("object", "chat.completion")
            .put("created", System.currentTimeMillis() / 1000).put("model", model)
            .put("choices", new JSONArray().put(choice))
            .put("usage", new JSONObject().put("prompt_tokens", 0)
                .put("completion_tokens", completionTokens).put("total_tokens", completionTokens));
        respond(out, 200, response.toString());
    }

    private static void streamResponse(BufferedOutputStream out,
            ProviderWebViewController.StreamHandle handle, String model) throws Exception {
        String id = "chatcmpl-" + UUID.randomUUID().toString().replace("-", "");
        long created = System.currentTimeMillis() / 1000;
        out.write(("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\nTransfer-Encoding: chunked\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Authorization, Content-Type, X-Request-ID\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Private-Network: true\r\nConnection: close\r\nCache-Control: no-cache\r\nX-Accel-Buffering: no\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
        writeSse(out, sseChunk(id, model, created, new JSONObject().put("role", "assistant"), null));
        long deadline = System.currentTimeMillis() + 130000;
        String failure = "";
        boolean completed = false;
        while (System.currentTimeMillis() < deadline) {
            String item = handle.next(1000);
            if (item == null) continue;
            if (ProviderWebViewController.StreamHandle.isTerminal(item)) {
                failure = ProviderWebViewController.StreamHandle.terminalError(item);
                completed = true;
                break;
            }
            JSONObject delta = new JSONObject().put("content", item);
            writeSse(out, sseChunk(id, model, created, delta, null));
        }
        if (!completed) failure = "TIMEOUT";
        if (!failure.isEmpty()) {
            writeSse(out, new JSONObject().put("error", new JSONObject()
                .put("message", failureMessage(failure)).put("type", "server_error")).toString());
        } else {
            writeSse(out, sseChunk(id, model, created, new JSONObject(), "stop"));
        }
        writeSse(out, "[DONE]");
        out.write("0\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
        out.flush();
    }

    private static String sseChunk(String id, String model, long created, JSONObject delta, String finish) throws Exception {
        JSONObject choice = new JSONObject().put("index", 0).put("delta", delta);
        choice.put("finish_reason", finish == null ? JSONObject.NULL : finish);
        return new JSONObject().put("id", id).put("object", "chat.completion.chunk")
            .put("created", created).put("model", model).put("choices", new JSONArray().put(choice)).toString();
    }

    private static void writeSse(BufferedOutputStream out, String data) throws Exception {
        byte[] bytes = ("data: " + data + "\n\n").getBytes(StandardCharsets.UTF_8);
        out.write((Integer.toHexString(bytes.length) + "\r\n").getBytes(StandardCharsets.US_ASCII));
        out.write(bytes);
        out.write("\r\n".getBytes(StandardCharsets.US_ASCII));
        out.flush();
    }

    private static String failureMessage(String failure) {
        if (failure.contains("LOGIN_REQUIRED")) return "ChatGPT session expired or is not signed in. Reconnect ChatGPT in API Hub.";
        if (failure.contains("SEND_BUTTON_NOT_FOUND")) return "ChatGPT page layout changed; the send button could not be located.";
        if (failure.contains("NO_ASSISTANT_RESPONSE")) return "No assistant response appeared. Check the ChatGPT page and account status.";
        if (failure.contains("TIMEOUT")) return "ChatGPT response timed out.";
        return failure;
    }

    private static String readLine(InputStream in) throws Exception {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        int previous = -1, current;
        while ((current = in.read()) != -1) {
            if (previous == 13 && current == 10) break;
            if (previous != -1) bytes.write(previous);
            previous = current;
            if (bytes.size() > 8192) throw new IllegalArgumentException("HTTP header line too long");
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
        try { return new JSONObject().put("error", new JSONObject()
            .put("message", message).put("type", "api_error")).toString(); }
        catch (Exception ignored) { return "{}"; }
    }

    private static void respond(BufferedOutputStream out, int status, String body) throws Exception {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        String label = status == 200 ? "OK" : status == 400 ? "Bad Request"
            : status == 401 ? "Unauthorized" : status == 404 ? "Not Found"
            : status == 413 ? "Payload Too Large" : status == 504 ? "Gateway Timeout"
            : status == 503 ? "Service Unavailable" : "Bad Gateway";
        out.write(("HTTP/1.1 " + status + " " + label
            + "\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: " + bytes.length
            + "\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Authorization, Content-Type, X-Request-ID\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Private-Network: true\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n")
            .getBytes(StandardCharsets.US_ASCII));
        out.write(bytes);
        out.flush();
    }
}
