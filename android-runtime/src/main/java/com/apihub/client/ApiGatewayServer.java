package com.apihub.client;

import fi.iki.elonen.NanoHTTPD;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.io.PipedInputStream;
import java.io.PipedOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Local OpenAI-compatible API surface. It deliberately binds to loopback only.
 * Provider work is delegated to the app-owned WebView's normal website UI.
 */
public final class ApiGatewayServer extends NanoHTTPD {
    private static final int MAX_BODY_BYTES = 1024 * 1024;
    private String modelId() {
        return providerSession != null ? providerSession.getProviderId() + "-web" : "chatgpt-web";
    }

    private boolean supportedProvider() {
        if (providerSession == null || !providerSession.isProviderPageReady()) return false;
        String provider = providerSession.getProviderId();
        return "chatgpt".equals(provider) || "deepseek".equals(provider) || "claude".equals(provider)
            || "doubao".equals(provider) || "kimi".equals(provider) || "qwen".equals(provider);
    }

    private void sendPrompt(String requestId, String prompt, ProviderSessionWebView.StreamCallback callback) {
        if ("deepseek".equals(providerSession.getProviderId())) {
            providerSession.sendDeepSeekPrompt(requestId, prompt, callback);
        } else if ("claude".equals(providerSession.getProviderId())) {
            providerSession.sendClaudePrompt(requestId, prompt, callback);
        } else if ("doubao".equals(providerSession.getProviderId()) || "kimi".equals(providerSession.getProviderId())
                || "qwen".equals(providerSession.getProviderId())) {
            providerSession.sendDomesticProviderPrompt(requestId, prompt, callback);
        } else {
            providerSession.sendChatGPTPrompt(requestId, prompt, callback);
        }
    }

    private final String apiKey;
    private final ProviderSessionWebView providerSession;
    private final Semaphore chatSemaphore = new Semaphore(1, true);

    public ApiGatewayServer(int port, String apiKey, ProviderSessionWebView providerSession) {
        this("127.0.0.1", port, apiKey, providerSession);
    }

    public ApiGatewayServer(String bindHost, int port, String apiKey, ProviderSessionWebView providerSession) {
        super(bindHost, port);
        this.apiKey = apiKey;
        this.providerSession = providerSession;
    }

    @Override
    public Response serve(IHTTPSession session) {
        String path = session.getUri();
        if (path.startsWith("/api/v1/")) path = path.substring(4);
        String method = session.getMethod().name();

        if ("OPTIONS".equals(method)) {
            Response response = newFixedLengthResponse(Response.Status.NO_CONTENT, "text/plain", "");
            addCors(response);
            return response;
        }

        if ("GET".equals(method) && "/health".equals(path)) {
            JSONObject health = new JSONObject();
            try {
                health.put("status", "ok");
                health.put("runtime", "android-local");
                health.put("provider", providerSession == null ? "" : providerSession.getProviderId());
                health.put("provider_page_ready", providerSession != null && providerSession.isProviderPageReady());
                health.put("api", "openai-compatible");
            } catch (Exception ignored) {}
            Response response = json(Response.Status.OK, health);
            addCors(response);
            return response;
        }

        if (!path.startsWith("/v1/")) return jsonError(Response.Status.NOT_FOUND, "not_found", "Route not found");
        if (!authorized(session)) return jsonError(Response.Status.UNAUTHORIZED, "authentication_error", "Invalid API key");

        if ("GET".equals(method) && "/v1/models".equals(path)) {
            if (!supportedProvider()) {
                return jsonError(Response.Status.SERVICE_UNAVAILABLE, "server_error",
                    "No supported provider session is ready. Sign in to a supported provider in the app first.");
            }
            JSONObject model = new JSONObject();
            JSONObject data = new JSONObject();
            JSONArray models = new JSONArray();
            try {
                model.put("id", modelId());
                model.put("object", "model");
                model.put("created", System.currentTimeMillis() / 1000L);
                model.put("owned_by", providerSession.getProviderId() + "-web");
                models.put(model);
                data.put("object", "list");
                data.put("data", models);
            } catch (Exception ignored) {}
            return json(Response.Status.OK, data);
        }

        if ("POST".equals(method) && "/v1/chat/completions".equals(path)) {
            return handleChat(session);
        }

        return jsonError(Response.Status.NOT_FOUND, "not_found", "Route not found");
    }

    private Response handleChat(IHTTPSession session) {
        if (!supportedProvider()) {
            return jsonError(Response.Status.SERVICE_UNAVAILABLE, "server_error",
                "Selected provider is not ready. Complete its official login in the app first.");
        }

        final JSONObject request;
        try {
            String contentLength = session.getHeaders().get("content-length");
            if (contentLength != null && Long.parseLong(contentLength) > MAX_BODY_BYTES) {
                return jsonError(Response.Status.PAYLOAD_TOO_LARGE, "invalid_request_error", "Request body is too large");
            }
            Map<String, String> files = new java.util.HashMap<>();
            session.parseBody(files);
            String raw = files.get("postData");
            if (raw == null || raw.getBytes(StandardCharsets.UTF_8).length > MAX_BODY_BYTES) {
                return jsonError(Response.Status.PAYLOAD_TOO_LARGE, "invalid_request_error", "Request body is missing or too large");
            }
            request = new JSONObject(raw);
        } catch (Exception error) {
            return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "Invalid JSON request body");
        }

        String model = request.optString("model", "");
        if (!modelId().equals(model)) {
            return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error",
                "Unsupported model. Available model: " + modelId());
        }

        JSONArray messages = request.optJSONArray("messages");
        String prompt = buildPrompt(messages);
        if (prompt == null) {
            return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error",
                "Only plain-text system, user and assistant messages are supported");
        }
        if (prompt.isEmpty()) {
            return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "messages must contain text");
        }
        java.util.Iterator<String> fields = request.keys();
        while (fields.hasNext()) {
            String field = fields.next();
            if (!"model".equals(field) && !"messages".equals(field) && !"stream".equals(field)) {
                return jsonError(Response.Status.BAD_REQUEST, "unsupported_parameter",
                    "Parameter '" + field + "' is not supported by the current website UI adapter");
            }
        }
        if (request.has("stream") && !(request.opt("stream") instanceof Boolean)) {
            return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "'stream' must be a boolean");
        }

        String requestId = "chatcmpl-" + UUID.randomUUID().toString().replace("-", "").substring(0, 24);
        try {
            if (!chatSemaphore.tryAcquire(190, TimeUnit.SECONDS)) {
                return jsonError(Response.Status.REQUEST_TIMEOUT, "rate_limit_error",
                    "Timed out waiting for the provider session queue.");
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return jsonError(Response.Status.SERVICE_UNAVAILABLE, "server_error", "Request interrupted while waiting in queue");
        }
        if (request.optBoolean("stream", false)) return streamChat(requestId, prompt);
        return completeChat(requestId, prompt);
    }

    private Response completeChat(String requestId, String prompt) {
        try {
        CountDownLatch done = new CountDownLatch(1);
        StringBuilder text = new StringBuilder();
        AtomicReference<String> error = new AtomicReference<>("");
        sendPrompt(requestId, prompt, new ProviderSessionWebView.StreamCallback() {
            @Override public void onResponse(int status) {
                if (status < 200 || status >= 300) error.set("Provider request failed: HTTP " + status);
            }
            @Override public void onChunk(String chunk) { synchronized (text) { text.append(chunk); } }
            @Override public void onComplete(String message) {
                if (message != null && !message.isEmpty()) error.set(message);
                done.countDown();
            }
        });

        try {
            if (!done.await(190, TimeUnit.SECONDS)) {
                providerSession.cancel(requestId);
                return jsonError(Response.Status.REQUEST_TIMEOUT, "server_error", "Provider response timed out");
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            providerSession.cancel(requestId);
            return jsonError(Response.Status.SERVICE_UNAVAILABLE, "server_error", "Request interrupted");
        }

        if (!error.get().isEmpty()) return jsonError(Response.Status.INTERNAL_ERROR, "server_error", error.get());
        String answer;
        synchronized (text) { answer = text.toString(); }
        return json(Response.Status.OK, completionJson(requestId, answer));
        } finally {
            chatSemaphore.release();
        }
    }

    private Response streamChat(String requestId, String prompt) {
        try {
            PipedInputStream input = new PipedInputStream(64 * 1024);
            PipedOutputStream output = new PipedOutputStream(input);
            LinkedBlockingQueue<String> queue = new LinkedBlockingQueue<>();
            AtomicBoolean released = new AtomicBoolean(false);
            Runnable release = () -> { if (released.compareAndSet(false, true)) chatSemaphore.release(); };
            final String END = new String("API_HUB_STREAM_END");

            Thread writer = new Thread(() -> {
                try (PipedOutputStream sink = output) {
                    while (true) {
                        String event = queue.take();
                        if (event == END) break;
                        sink.write(event.getBytes(StandardCharsets.UTF_8));
                        sink.flush();
                    }
                } catch (Exception ignored) {
                    providerSession.cancel(requestId);
                    release.run();
                }
            }, "api-hub-sse-writer");
            writer.setDaemon(true);
            writer.start();

            queue.offer(sseEvent(chunkJson(requestId, "assistant", null)));
            sendPrompt(requestId, prompt, new ProviderSessionWebView.StreamCallback() {
                @Override public void onResponse(int status) {
                    if (status < 200 || status >= 300) {
                        queue.offer(sseEvent(errorJson("Provider request failed: HTTP " + status)));
                        queue.offer("data: [DONE]\n\n");
                        queue.offer(END);
                    }
                }
                @Override public void onChunk(String chunk) {
                    queue.offer(sseEvent(chunkJson(requestId, null, chunk)));
                }
                @Override public void onComplete(String error) {
                    release.run();
                    if (error != null && !error.isEmpty()) queue.offer(sseEvent(errorJson(error)));
                    queue.offer(sseEvent(chunkJson(requestId, null, "" , "stop")));
                    queue.offer("data: [DONE]\n\n");
                    queue.offer(END);
                }
            });

            Response response = newChunkedResponse(Response.Status.OK, "text/event-stream; charset=utf-8", input);
            response.addHeader("Cache-Control", "no-cache, no-transform");
            response.addHeader("X-Accel-Buffering", "no");
            addCors(response);
            return response;
        } catch (Exception error) {
            chatSemaphore.release();
            return jsonError(Response.Status.INTERNAL_ERROR, "server_error", "Could not open SSE response");
        }
    }

    private String buildPrompt(JSONArray messages) {
        if (messages == null || messages.length() == 0) return "";
        StringBuilder system = new StringBuilder();
        String latestUser = "";
        for (int i = 0; i < messages.length(); i++) {
            JSONObject message = messages.optJSONObject(i);
            if (message == null) continue;
            String role = message.optString("role", "user");
            if (!"system".equals(role) && !"user".equals(role) && !"assistant".equals(role)) return null;
            Object content = message.opt("content");
            if (content != null && !(content instanceof String)) return null;
            String text = content instanceof String ? (String) content : "";
            if ("system".equals(role) && !text.isEmpty()) {
                if (system.length() > 0) system.append("\\n\\n");
                system.append("System instructions: ").append(text);
            } else if ("user".equals(role)) {
                latestUser = text;
            }
        }
        if (latestUser.trim().isEmpty()) return "";
        if (system.length() > 0) system.append("\\n\\n");
        system.append("User: ").append(latestUser);
        // The provider page itself stores the pinned conversation history.
        // Do not append old turns again when OpenAI clients send the full transcript.
        return system.toString();
    }

    private JSONObject completionJson(String id, String answer) {
        JSONObject root = new JSONObject();
        JSONObject message = new JSONObject();
        JSONObject choice = new JSONObject();
        JSONArray choices = new JSONArray();
        try {
            message.put("role", "assistant");
            message.put("content", answer);
            choice.put("index", 0);
            choice.put("message", message);
            choice.put("finish_reason", "stop");
            choices.put(choice);
            root.put("id", id);
            root.put("object", "chat.completion");
            root.put("created", System.currentTimeMillis() / 1000L);
            root.put("model", modelId());
            root.put("choices", choices);
        } catch (Exception ignored) {}
        return root;
    }

    private JSONObject chunkJson(String id, String role, String content) {
        return chunkJson(id, role, content, null);
    }

    private JSONObject chunkJson(String id, String role, String content, String finishReason) {
        JSONObject root = new JSONObject();
        JSONObject delta = new JSONObject();
        JSONObject choice = new JSONObject();
        JSONArray choices = new JSONArray();
        try {
            if (role != null) delta.put("role", role);
            if (content != null) delta.put("content", content);
            choice.put("index", 0);
            choice.put("delta", delta);
            choice.put("finish_reason", finishReason == null ? JSONObject.NULL : finishReason);
            choices.put(choice);
            root.put("id", id);
            root.put("object", "chat.completion.chunk");
            root.put("created", System.currentTimeMillis() / 1000L);
            root.put("model", modelId());
            root.put("choices", choices);
        } catch (Exception ignored) {}
        return root;
    }

    private String sseEvent(JSONObject data) {
        return "data: " + data.toString() + "\n\n";
    }

    private JSONObject errorJson(String message) {
        JSONObject root = new JSONObject();
        JSONObject error = new JSONObject();
        try {
            error.put("message", message);
            error.put("type", "server_error");
            root.put("error", error);
        } catch (Exception ignored) {}
        return root;
    }

    private Response jsonError(Response.Status status, String type, String message) {
        JSONObject error = new JSONObject();
        JSONObject root = new JSONObject();
        try {
            error.put("message", message);
            error.put("type", type);
            error.put("param", JSONObject.NULL);
            error.put("code", status.getRequestStatus());
            root.put("error", error);
        } catch (Exception ignored) {}
        return json(status, root);
    }

    private Response json(Response.Status status, JSONObject data) {
        Response response = newFixedLengthResponse(status, "application/json; charset=utf-8", data.toString());
        addCors(response);
        return response;
    }

    private boolean authorized(IHTTPSession session) {
        String authorization = session.getHeaders().get("authorization");
        if (authorization == null || !authorization.regionMatches(true, 0, "Bearer ", 0, 7)) return false;
        String supplied = authorization.substring(7).trim();
        try {
            return MessageDigest.isEqual(apiKey.getBytes(StandardCharsets.UTF_8),
                supplied.getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {
            return false;
        }
    }

    private void addCors(Response response) {
        response.addHeader("Access-Control-Allow-Origin", "*");
        response.addHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        response.addHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
        response.addHeader("Access-Control-Max-Age", "600");
    }
}
