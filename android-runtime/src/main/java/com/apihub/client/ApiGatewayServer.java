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
    private static final int MAX_BODY_BYTES = 28 * 1024 * 1024;
    private String modelId() {
        return providerSession != null ? providerSession.getProviderId() + "-web" : "chatgpt-web";
    }

    private boolean supportedProvider() {
        if (providerSession == null || !providerSession.isProviderPageReady()) return false;
        String provider = providerSession.getProviderId();
        return "chatgpt".equals(provider) || "deepseek".equals(provider) || "claude".equals(provider)
            || "doubao".equals(provider) || "kimi".equals(provider) || "qwen".equals(provider) || "gemini".equals(provider);
    }

    private void sendPrompt(String requestId, String prompt, ProviderSessionWebView.StreamCallback callback) {
        sendPrompt(requestId, prompt, new JSONArray(), callback);
    }

    private void sendPrompt(String requestId, String prompt, JSONArray images, ProviderSessionWebView.StreamCallback callback) {
        if (images != null && images.length() > 0) {
            if ("deepseek".equals(providerSession.getProviderId())) {
                providerSession.sendDeepSeekPrompt(requestId, prompt, images, callback);
            } else if ("chatgpt".equals(providerSession.getProviderId())) {
                providerSession.sendChatGPTPrompt(requestId, prompt, images, callback);
            } else if ("gemini".equals(providerSession.getProviderId()) || "doubao".equals(providerSession.getProviderId())
                    || "kimi".equals(providerSession.getProviderId()) || "claude".equals(providerSession.getProviderId()) || "qwen".equals(providerSession.getProviderId())) {
                providerSession.sendDomesticProviderPrompt(requestId, prompt, images, callback);
            } else {
                callback.onComplete("Image upload is not implemented for this provider");
            }
        } else if ("deepseek".equals(providerSession.getProviderId())) {
            providerSession.sendDeepSeekPrompt(requestId, prompt, callback);
        } else if ("claude".equals(providerSession.getProviderId())) {
            providerSession.sendClaudePrompt(requestId, prompt, callback);
        } else if ("doubao".equals(providerSession.getProviderId()) || "kimi".equals(providerSession.getProviderId())
                || "qwen".equals(providerSession.getProviderId()) || "gemini".equals(providerSession.getProviderId())) {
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

        if ("GET".equals(method) && "/v1/capabilities".equals(path)) {
            JSONObject capabilities = new JSONObject();
            String provider = providerSession == null ? "" : providerSession.getProviderId();
            boolean image = "deepseek".equals(provider) || "chatgpt".equals(provider) || "claude".equals(provider) || "gemini".equals(provider) || "doubao".equals(provider) || "kimi".equals(provider) || "qwen".equals(provider);
            boolean experimentalImage = "chatgpt".equals(provider) || "claude".equals(provider) || "gemini".equals(provider) || "doubao".equals(provider) || "kimi".equals(provider) || "qwen".equals(provider);
            try {
                capabilities.put("object", "api_capabilities");
                capabilities.put("provider", provider);
                capabilities.put("text", new JSONObject().put("supported", true).put("transport", "visible_web_ui"));
                capabilities.put("tools", new JSONObject().put("supported", true).put("mode", "prompt_emulated").put("native", false).put("execution", "api_client"));
                capabilities.put("conversation_context", new JSONObject().put("owner", "provider_website")
                    .put("isolation", "one_active_conversation_per_runtime").put("reused_between_requests", true)
                    .put("reset", new JSONObject().put("available", true).put("mode", "visible_ui_delete_and_verify")
                        .put("control", "native_dashboard").put("fail_closed", true)));
                capabilities.put("image_input", new JSONObject().put("supported", image)
                    .put("status", experimentalImage ? "experimental" : image ? "implemented" : "unsupported")
                    .put("formats", image ? new JSONArray().put("png").put("jpeg").put("webp").put("gif") : new JSONArray())
                    .put("max_images", image ? 4 : 0).put("live_e2e_verified", false));
                boolean audio = "gemini".equals(provider) || "doubao".equals(provider);
                capabilities.put("audio_input", new JSONObject().put("supported", audio)
                    .put("status", audio ? "experimental" : "unsupported")
                    .put("mode", audio ? "prompt_mediated_transcription" : "none").put("native", false)
                    .put("operations", audio ? new JSONArray().put("transcriptions") : new JSONArray())
                    .put("formats", audio ? new JSONArray().put("wav").put("mp3").put("ogg").put("flac").put("mp4").put("aac").put("webm") : new JSONArray())
                    .put("max_bytes", audio ? 20 * 1024 * 1024 : 0).put("live_e2e_verified", false));
                capabilities.put("audio_output", new JSONObject().put("supported", "doubao".equals(provider) || "gemini".equals(provider))
                    .put("status", ("doubao".equals(provider) || "gemini".equals(provider)) ? "experimental" : "unsupported")
                    .put("mode", ("doubao".equals(provider) || "gemini".equals(provider)) ? "visible_ui_read_aloud_capture" : "none")
                    .put("formats", ("doubao".equals(provider) || "gemini".equals(provider)) ? new JSONArray().put("wav") : new JSONArray())
                    .put("live_e2e_verified", false));
                capabilities.put("streaming", new JSONObject().put("supported", true).put("transport", "server_sent_events"));
            } catch (Exception ignored) {}
            return json(Response.Status.OK, capabilities);
        }

        if ("POST".equals(method) && "/v1/audio/speech".equals(path)) return handleWebsiteSpeech(session);

        if ("POST".equals(method) && "/v1/audio/transcriptions".equals(path)) {
            if (!"gemini".equals(providerSession == null ? "" : providerSession.getProviderId()) && !"doubao".equals(providerSession == null ? "" : providerSession.getProviderId())) {
                return jsonError(Response.Status.NOT_IMPLEMENTED, "unsupported_parameter",
                    "Prompt-mediated audio transcription is currently available only for the experimental Gemini and Doubao website adapters");
            }
            return handleAudioTranscription(session);
        }
        if ("POST".equals(method) && path.startsWith("/v1/audio/")) {
            return jsonError(Response.Status.NOT_IMPLEMENTED, "unsupported_parameter",
                "Audio speech generation and translation are not implemented for this website adapter");
        }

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

    private Response handleWebsiteSpeech(IHTTPSession session) {
        if (!"doubao".equals(providerSession == null ? "" : providerSession.getProviderId()) && !"gemini".equals(providerSession == null ? "" : providerSession.getProviderId())) {
            return jsonError(Response.Status.NOT_IMPLEMENTED, "unsupported_parameter",
                "Speech generation is currently implemented only for the experimental Gemini and Doubao website adapters");
        }
        final JSONObject request;
        try {
            String contentLength = session.getHeaders().get("content-length");
            if (contentLength != null && Long.parseLong(contentLength) > 1024 * 1024) {
                return jsonError(Response.Status.PAYLOAD_TOO_LARGE, "invalid_request_error", "Speech request is too large");
            }
            Map<String, String> body = new java.util.HashMap<>();
            session.parseBody(body);
            String raw = body.get("postData");
            if (raw == null || raw.getBytes(StandardCharsets.UTF_8).length > 1024 * 1024) {
                return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "Missing or oversized JSON request body");
            }
            request = new JSONObject(raw);
        } catch (Exception error) {
            return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "Invalid speech request JSON");
        }
        java.util.Iterator<String> keys = request.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            if (!"model".equals(key) && !"input".equals(key) && !"voice".equals(key) && !"response_format".equals(key)) {
                return jsonError(Response.Status.BAD_REQUEST, "unsupported_parameter", "Parameter '" + key + "' is not supported");
            }
        }
        if (!modelId().equals(request.optString("model"))) {
            return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "Required model: " + modelId());
        }
        String input = request.optString("input", "");
        if (input.trim().isEmpty() || input.length() > 12000) {
            return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "input must be a non-empty string of at most 12000 characters");
        }
        if (request.has("voice") && !"default".equals(request.optString("voice"))) {
            return jsonError(Response.Status.BAD_REQUEST, "unsupported_parameter", "Only the provider's default voice is available through the visible UI");
        }
        if (request.has("response_format") && !"wav".equalsIgnoreCase(request.optString("response_format"))) {
            return jsonError(Response.Status.BAD_REQUEST, "unsupported_parameter", "Only response_format=wav is supported");
        }
        final String requestId = "tts-" + UUID.randomUUID().toString().replace("-", "");
        boolean acquired = false;
        try {
            if (!chatSemaphore.tryAcquire(190, TimeUnit.SECONDS)) {
                return jsonError(Response.Status.REQUEST_TIMEOUT, "rate_limit_error", "Timed out waiting for the provider session queue");
            }
            acquired = true;
            String prompt = "请将下面文本逐字原样复述，不要增删、解释、翻译、总结或添加引号。只输出原文：\n\n" + input;
            CountDownLatch textDone = new CountDownLatch(1);
            StringBuilder answer = new StringBuilder();
            AtomicReference<String> textError = new AtomicReference<>("");
            providerSession.sendDomesticProviderPrompt(requestId, prompt, new ProviderSessionWebView.StreamCallback() {
                @Override public void onResponse(int status) {
                    if (status < 200 || status >= 300) textError.set(providerSession.getProviderId() + " text preparation failed: HTTP " + status);
                }
                @Override public void onChunk(String chunk) { synchronized (answer) { answer.append(chunk); } }
                @Override public void onComplete(String error) { if (error != null && !error.isEmpty()) textError.set(error); textDone.countDown(); }
            });
            if (!textDone.await(190, TimeUnit.SECONDS)) {
                providerSession.cancel(requestId);
                return jsonError(Response.Status.REQUEST_TIMEOUT, "server_error", providerSession.getProviderId() + " exact-text preparation timed out");
            }
            if (!textError.get().isEmpty()) return jsonError(Response.Status.INTERNAL_ERROR, "server_error", textError.get());
            synchronized (answer) {
                if (!input.trim().equals(answer.toString().trim())) {
                    return jsonError(Response.Status.BAD_REQUEST, "server_error",
                        providerSession.getProviderId() + " did not reproduce the requested text exactly; refusing to generate altered speech");
                }
            }
            final String captureId = requestId + "-audio";
            CountDownLatch audioDone = new CountDownLatch(1);
            AtomicReference<String> base64 = new AtomicReference<>("");
            AtomicReference<String> audioError = new AtomicReference<>("");
            providerSession.captureProviderSpeech(captureId, (audio, error) -> {
                if (error != null && !error.isEmpty()) audioError.set(error);
                else base64.set(audio == null ? "" : audio);
                audioDone.countDown();
            });
            if (!audioDone.await(125, TimeUnit.SECONDS)) {
                providerSession.cancel(captureId);
                return jsonError(Response.Status.REQUEST_TIMEOUT, "server_error", providerSession.getProviderId() + " read-aloud capture timed out");
            }
            if (!audioError.get().isEmpty()) return jsonError(Response.Status.INTERNAL_ERROR, "server_error", audioError.get());
            byte[] audio = android.util.Base64.decode(base64.get(), android.util.Base64.DEFAULT);
            if (audio.length < 44 || audio.length > 30 * 1024 * 1024) {
                return jsonError(Response.Status.INTERNAL_ERROR, "server_error", providerSession.getProviderId() + " returned an empty or oversized audio capture");
            }
            Response response = newFixedLengthResponse(Response.Status.OK, "audio/wav",
                new java.io.ByteArrayInputStream(audio), audio.length);
            response.addHeader("Cache-Control", "no-store");
            addCors(response);
            return response;
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return jsonError(Response.Status.SERVICE_UNAVAILABLE, "server_error", providerSession.getProviderId() + " speech generation was interrupted");
        } catch (Exception error) {
            return jsonError(Response.Status.INTERNAL_ERROR, "server_error",
                error.getMessage() == null ? providerSession.getProviderId() + " speech generation failed" : error.getMessage());
        } finally {
            if (acquired) chatSemaphore.release();
        }
    }

    private Response handleAudioTranscription(IHTTPSession session) {
        String contentType = session.getHeaders().get("content-type");
        if (contentType == null || !contentType.toLowerCase(java.util.Locale.ROOT).startsWith("multipart/form-data")) {
            return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "Expected multipart/form-data with model and file fields");
        }
        Map<String, String> uploaded = new java.util.HashMap<>();
        String requestId = null;
        boolean acquired = false;
        try {
            String contentLength = session.getHeaders().get("content-length");
            if (contentLength != null && Long.parseLong(contentLength) > MAX_BODY_BYTES) {
                return jsonError(Response.Status.PAYLOAD_TOO_LARGE, "invalid_request_error", "Audio request is too large");
            }
            session.parseBody(uploaded);
            Map<String, String> params = session.getParms();
            for (String field : params.keySet()) {
                if (!"model".equals(field) && !"file".equals(field) && !"prompt".equals(field)
                        && !"language".equals(field) && !"response_format".equals(field)) {
                    return jsonError(Response.Status.BAD_REQUEST, "unsupported_parameter",
                        "Multipart field '" + field + "' is not supported");
                }
            }
            String model = params.get("model");
            if (!modelId().equals(model)) return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "Unsupported model. Available model: " + modelId());
            String responseFormat = params.get("response_format");
            if (responseFormat != null && !("json".equalsIgnoreCase(responseFormat) || "text".equalsIgnoreCase(responseFormat))) {
                return jsonError(Response.Status.BAD_REQUEST, "unsupported_parameter", "Only response_format=json and response_format=text are supported");
            }
            String language = params.get("language");
            String guidance = params.get("prompt");
            if (language != null && language.length() > 64) return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "language must be at most 64 characters");
            if (guidance != null && guidance.length() > 2000) return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "prompt must be at most 2000 characters");
            String filePath = uploaded.get("file");
            if (filePath == null || filePath.isEmpty()) return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "Multipart field 'file' is required");
            java.io.File source = new java.io.File(filePath);
            if (!source.isFile() || source.length() <= 0 || source.length() > 20L * 1024L * 1024L) {
                return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "Audio file must be between 1 byte and 20 MiB");
            }
            String filename = params.get("file");
            if (filename == null || filename.isEmpty()) filename = "audio-upload";
            String lower = filename.toLowerCase(java.util.Locale.ROOT);
            String mime;
            if (lower.endsWith(".wav")) mime = "audio/wav";
            else if (lower.endsWith(".mp3")) mime = "audio/mpeg";
            else if (lower.endsWith(".ogg") || lower.endsWith(".oga")) mime = "audio/ogg";
            else if (lower.endsWith(".flac")) mime = "audio/flac";
            else if (lower.endsWith(".m4a") || lower.endsWith(".mp4")) mime = "audio/mp4";
            else if (lower.endsWith(".aac")) mime = "audio/aac";
            else if (lower.endsWith(".webm")) mime = "audio/webm";
            else return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "Supported audio files: WAV, MP3, OGG, FLAC, M4A/MP4, AAC and WEBM");
            java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream();
            try (java.io.FileInputStream input = new java.io.FileInputStream(source)) {
                byte[] buffer = new byte[8192];
                int read;
                while ((read = input.read(buffer)) != -1) {
                    bytes.write(buffer, 0, read);
                    if (bytes.size() > 20 * 1024 * 1024) return jsonError(Response.Status.PAYLOAD_TOO_LARGE, "invalid_request_error", "Audio file exceeds 20 MiB");
                }
            }
            JSONArray attachments = new JSONArray();
            JSONObject attachment = new JSONObject();
            attachment.put("mime", mime);
            attachment.put("name", filename.replaceAll("[^A-Za-z0-9._-]", "_"));
            attachment.put("data", android.util.Base64.encodeToString(bytes.toByteArray(), android.util.Base64.NO_WRAP));
            attachments.put(attachment);
            String prompt = "Transcribe the attached audio accurately. Return only the spoken words as plain text. Preserve the original language and wording; do not summarize or add commentary."
                + (language == null || language.trim().isEmpty() ? "" : " The expected language is " + language + ".");
            String userPrompt = guidance;
            if (userPrompt != null && !userPrompt.trim().isEmpty()) prompt += " Additional transcription guidance: " + userPrompt;
            requestId = "audio-" + UUID.randomUUID().toString().replace("-", "");
            if (!chatSemaphore.tryAcquire(190, TimeUnit.SECONDS)) return jsonError(Response.Status.REQUEST_TIMEOUT, "rate_limit_error", "Timed out waiting for the provider session queue");
            acquired = true;
            {
                CountDownLatch done = new CountDownLatch(1);
                StringBuilder text = new StringBuilder();
                AtomicReference<String> error = new AtomicReference<>("");
                providerSession.sendDomesticProviderPrompt(requestId, prompt, attachments, new ProviderSessionWebView.StreamCallback() {
                    @Override public void onResponse(int status) { if (status < 200 || status >= 300) error.set(providerSession.getProviderId() + " audio upload failed: HTTP " + status); }
                    @Override public void onChunk(String chunk) { synchronized (text) { text.append(chunk); } }
                    @Override public void onComplete(String message) { if (message != null && !message.isEmpty()) error.set(message); done.countDown(); }
                });
                try {
                    if (!done.await(190, TimeUnit.SECONDS)) {
                        providerSession.cancel(requestId);
                        return jsonError(Response.Status.REQUEST_TIMEOUT, "server_error", providerSession.getProviderId() + " transcription timed out");
                    }
                } catch (InterruptedException interrupted) {
                    providerSession.cancel(requestId);
                    Thread.currentThread().interrupt();
                    return jsonError(Response.Status.SERVICE_UNAVAILABLE, "server_error", providerSession.getProviderId() + " transcription was interrupted and cancelled");
                }
                if (!error.get().isEmpty()) return jsonError(Response.Status.INTERNAL_ERROR, "server_error", error.get());
                String transcript;
                synchronized (text) { transcript = text.toString().trim(); }
                if ("text".equalsIgnoreCase(responseFormat)) {
                    Response response = newFixedLengthResponse(Response.Status.OK, "text/plain; charset=utf-8", transcript);
                    addCors(response);
                    return response;
                }
                JSONObject result = new JSONObject();
                result.put("text", transcript);
                return json(Response.Status.OK, result);
            }
        } catch (InterruptedException interrupted) {
            if (requestId != null) providerSession.cancel(requestId);
            Thread.currentThread().interrupt();
            return jsonError(Response.Status.SERVICE_UNAVAILABLE, "server_error", providerSession.getProviderId() + " transcription was interrupted and cancelled");
        } catch (Exception error) {
            return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "Could not read multipart audio upload: " + String.valueOf(error.getMessage()));
        } finally {
            if (acquired) chatSemaphore.release();
            String temp = uploaded.get("file");
            if (temp != null) try { new java.io.File(temp).delete(); } catch (Exception ignored) {}
        }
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
        JSONArray tools = request.optJSONArray("tools");
        if (request.has("tools") && tools == null) {
            return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "'tools' must be an array of function tools");
        }
        if (tools == null) tools = new JSONArray();
        if (tools.length() > 32) return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "'tools' may contain at most 32 functions");
        JSONArray images;
        try {
            images = extractImages(messages);
            if (images.length() > 0 && !("deepseek".equals(providerSession.getProviderId())
                    || "chatgpt".equals(providerSession.getProviderId()) || "gemini".equals(providerSession.getProviderId())
                    || "doubao".equals(providerSession.getProviderId()) || "kimi".equals(providerSession.getProviderId())
                    || "claude".equals(providerSession.getProviderId()) || "qwen".equals(providerSession.getProviderId())))
                return jsonError(Response.Status.BAD_REQUEST, "unsupported_parameter", "Image input is currently implemented for DeepSeek and experimental ChatGPT, Claude, Gemini, Doubao, Kimi and Qwen web adapters");
        } catch (Exception imageError) {
            return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", imageError.getMessage());
        }
        Object toolChoice = request.opt("tool_choice");
        if (toolChoice == null || JSONObject.NULL.equals(toolChoice)) toolChoice = "auto";
        if (!(toolChoice instanceof String) && !(toolChoice instanceof JSONObject)) {
            return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "Unsupported tool_choice format");
        }
        String choiceMode = toolChoice instanceof String ? (String) toolChoice : "function";
        if (toolChoice instanceof JSONObject && !"function".equals(((JSONObject) toolChoice).optString("type"))) {
            return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "Named tool_choice must use type=function");
        }
        if (!"auto".equals(choiceMode) && !"none".equals(choiceMode) && !"required".equals(choiceMode) && !"function".equals(choiceMode)) {
            return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "Only tool_choice auto, none, required or a named function are supported");
        }
        if ("function".equals(choiceMode)) {
            JSONObject fnChoice = ((JSONObject) toolChoice).optJSONObject("function");
            String chosenName = fnChoice == null ? "" : fnChoice.optString("name", "");
            if (chosenName.isEmpty()) return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "tool_choice function.name is required");
            boolean found = false;
            for (int i = 0; i < tools.length(); i++) {
                JSONObject tool = tools.optJSONObject(i);
                if (tool != null && chosenName.equals(tool.optJSONObject("function") == null ? "" : tool.optJSONObject("function").optString("name"))) found = true;
            }
            if (!found) return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "tool_choice references an undeclared function");
            JSONArray selected = new JSONArray();
            for (int i = 0; i < tools.length(); i++) {
                JSONObject tool = tools.optJSONObject(i);
                JSONObject fn = tool == null ? null : tool.optJSONObject("function");
                if (fn != null && chosenName.equals(fn.optString("name"))) selected.put(tool);
            }
            tools = selected;
        }
        if ("none".equals(choiceMode)) tools = new JSONArray();
        if ("required".equals(choiceMode) && tools.length() == 0) {
            return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "tool_choice required needs at least one function tool");
        }
        if (tools.length() > 0) {
            try { validateToolDefinitions(tools); }
            catch (Exception validationError) { return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", validationError.getMessage()); }
        }
        String prompt = buildPrompt(messages, tools, choiceMode);
        if (prompt == null) {
            return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error",
                "Only supported system, user, assistant and tool messages are accepted; image input requires an image-capable provider upload adapter");
        }
        if (prompt.isEmpty()) return jsonError(Response.Status.BAD_REQUEST, "invalid_request_error", "messages must contain text");
        java.util.Iterator<String> fields = request.keys();
        while (fields.hasNext()) {
            String field = fields.next();
            if (!"model".equals(field) && !"messages".equals(field) && !"stream".equals(field)
                    && !"tools".equals(field) && !"tool_choice".equals(field)) {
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
        if (tools.length() > 0) return completeToolChat(requestId, prompt, tools, request.optBoolean("stream", false), images, choiceMode);
        if (request.optBoolean("stream", false)) return streamChat(requestId, prompt, images);
        if (images.length() > 0) return completeImageChat(requestId, prompt, images, false);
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

    private Response streamChat(String requestId, String prompt, JSONArray images) {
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
            sendPrompt(requestId, prompt, images, new ProviderSessionWebView.StreamCallback() {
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

    // Vision payloads and tool results are routed through the device's pinned provider session.
    private JSONArray extractImages(JSONArray messages) throws Exception {
        JSONArray images = new JSONArray();
        int totalBytes = 0;
        if (messages == null || messages.length() == 0) return images;
        JSONObject lastMessage = messages.optJSONObject(messages.length() - 1);
        if (lastMessage == null || !"user".equals(lastMessage.optString("role"))) return images;
        Object content = lastMessage.opt("content");
        if (!(content instanceof JSONArray)) return images;
        JSONArray parts = (JSONArray) content;
        for (int j = 0; j < parts.length(); j++) {
            JSONObject part = parts.optJSONObject(j);
            if (part == null || !"image_url".equals(part.optString("type"))) continue;
            Object raw = part.opt("image_url");
            String url = raw instanceof JSONObject ? ((JSONObject) raw).optString("url") : String.valueOf(raw);
            if (url == null || !url.startsWith("data:image/")) throw new Exception("DeepSeek Vision currently accepts base64 data:image URLs only");
            int comma = url.indexOf(',');
            int semi = url.indexOf(';');
            if (semi < 0 || comma < semi || !url.substring(semi, comma).equals(";base64")) throw new Exception("Image must be a base64 data URL");
            String mime = url.substring(5, semi).toLowerCase(java.util.Locale.ROOT);
            if (!"image/png".equals(mime) && !"image/jpeg".equals(mime) && !"image/webp".equals(mime) && !"image/gif".equals(mime))
                throw new Exception("Supported image formats: PNG, JPEG, WEBP and GIF");
            String data = url.substring(comma + 1);
            byte[] decoded;
            try { decoded = android.util.Base64.decode(data, android.util.Base64.DEFAULT); }
            catch (Exception e) { throw new Exception("Invalid base64 image data"); }
            if (decoded.length == 0 || decoded.length > 10 * 1024 * 1024) throw new Exception("Each image must be between 1 byte and 10 MiB");
            totalBytes += decoded.length;
            if (totalBytes > 20 * 1024 * 1024) throw new Exception("Combined image payload must not exceed 20 MiB");
            if (images.length() >= 4) throw new Exception("At most 4 images can be sent in one request");
            JSONObject item = new JSONObject(); item.put("mime", mime); item.put("data", android.util.Base64.encodeToString(decoded, android.util.Base64.NO_WRAP));
            images.put(item);
        }
        return images;
    }

    private String buildPrompt(JSONArray messages, JSONArray tools, String toolChoice) {
        if (messages == null || messages.length() == 0) return "";
        StringBuilder system = new StringBuilder();
        StringBuilder toolResults = new StringBuilder();
        String latestUser = "";
        for (int i = 0; i < messages.length(); i++) {
            JSONObject message = messages.optJSONObject(i);
            if (message == null) continue;
            String role = message.optString("role", "user");
            if (!"system".equals(role) && !"user".equals(role) && !"assistant".equals(role) && !"tool".equals(role)) return null;
            Object content = message.opt("content");
            String text = content instanceof String ? (String) content : "";
            if ("user".equals(role) && content instanceof JSONArray) {
                JSONArray parts = (JSONArray) content;
                StringBuilder textParts = new StringBuilder();
                boolean hasImage = false;
                for (int j = 0; j < parts.length(); j++) {
                    JSONObject part = parts.optJSONObject(j);
                    if (part == null) return null;
                    if ("text".equals(part.optString("type"))) {
                        if (textParts.length() > 0) textParts.append("\n");
                        textParts.append(part.optString("text"));
                    } else if ("image_url".equals(part.optString("type"))) hasImage = true;
                    else return null;
                }
                text = textParts.toString();
                if (text.trim().isEmpty() && hasImage) text = "Please inspect the attached image(s) and answer the user's question.";
            } else if ("user".equals(role) && !(content instanceof String)) return null;
            if ("system".equals(role) && !text.isEmpty()) {
                if (system.length() > 0) system.append("\n\n");
                system.append("System instructions: ").append(text);
            } else if ("user".equals(role)) {
                toolResults.setLength(0);
                latestUser = text;
            } else if ("tool".equals(role)) {
                if (toolResults.length() > 0) toolResults.append("\n\n");
                toolResults.append("Tool result (").append(message.optString("name", message.optString("tool_call_id", "tool")))
                    .append("):\n").append(text);
            }
        }
        if (latestUser.trim().isEmpty() && toolResults.length() == 0) return "";
        if (toolResults.length() > 0) {
            if (system.length() > 0) system.append("\n\n");
            system.append("Results returned by tools executed by the API client:\n").append(toolResults);
        }
        if (tools != null && tools.length() > 0) {
            JSONArray valid = new JSONArray();
            for (int i = 0; i < tools.length(); i++) {
                JSONObject tool = tools.optJSONObject(i);
                if (tool == null || !"function".equals(tool.optString("type")) || tool.optJSONObject("function") == null
                        || tool.optJSONObject("function").optString("name").isEmpty()) return null;
                valid.put(tool);
            }
            if (system.length() > 0) system.append("\n\n");
            String requirement = "required".equals(toolChoice) || "function".equals(toolChoice)
                ? " You MUST call at least one tool and must not answer with ordinary prose."
                : " If no tool is needed, answer normally.";
            system.append("The API client has these tools available. If a tool is needed, do NOT claim to execute it. Return ONLY one JSON object with this exact shape: {\"tool_calls\":[{\"id\":\"call_unique_id\",\"type\":\"function\",\"function\":{\"name\":\"tool_name\",\"arguments\":\"JSON string\"}}]}. Arguments must match the supplied JSON schema. You may return multiple calls.")
                .append(requirement).append(" Tool definitions: ").append(valid.toString());
        }
        if (!latestUser.trim().isEmpty() && toolResults.length() == 0) {
            if (system.length() > 0) system.append("\n\n");
            system.append("User: ").append(latestUser);
        }
        // The provider page itself stores the pinned conversation history.
        return system.toString();
    }

    private void validateToolDefinitions(JSONArray tools) throws Exception {
        java.util.HashSet<String> names = new java.util.HashSet<>();
        for (int i = 0; i < tools.length(); i++) {
            JSONObject tool = tools.optJSONObject(i);
            JSONObject fn = tool == null ? null : tool.optJSONObject("function");
            String name = fn == null ? "" : fn.optString("name", "");
            JSONObject schema = fn == null ? null : fn.optJSONObject("parameters");
            if (tool == null || !"function".equals(tool.optString("type")) || !name.matches("[A-Za-z0-9_-]{1,64}") || schema == null || !"object".equals(schema.optString("type"))) {
                throw new Exception("Each tool must be a named function with an object JSON schema in function.parameters");
            }
            if (!names.add(name)) throw new Exception("Function tool names must be unique");
        }
    }

    private void validateToolSchema(Object value, JSONObject schema, String path) throws Exception {
        String type = schema.optString("type", "");
        boolean valid = "object".equals(type) ? value instanceof JSONObject
            : "array".equals(type) ? value instanceof JSONArray
            : "string".equals(type) ? value instanceof String
            : "integer".equals(type) ? value instanceof Number && ((Number) value).doubleValue() % 1 == 0
            : "number".equals(type) ? value instanceof Number
            : "boolean".equals(type) ? value instanceof Boolean
            : "null".equals(type) ? value == JSONObject.NULL : true;
        if (!valid) throw new Exception("Tool argument " + path + " must be " + (type.isEmpty() ? "valid" : type));
        JSONArray enumeration = schema.optJSONArray("enum");
        if (enumeration != null) {
            boolean found = false;
            for (int i = 0; i < enumeration.length(); i++) if (String.valueOf(enumeration.opt(i)).equals(String.valueOf(value))) found = true;
            if (!found) throw new Exception("Tool argument " + path + " is not an allowed enum value");
        }
        if (value instanceof JSONObject) {
            JSONObject object = (JSONObject) value;
            JSONObject properties = schema.optJSONObject("properties");
            JSONArray required = schema.optJSONArray("required");
            if (required != null) for (int i = 0; i < required.length(); i++) if (!object.has(required.optString(i))) throw new Exception("Missing required tool argument: " + path + "." + required.optString(i));
            java.util.Iterator<String> keys = object.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                if (properties != null && properties.has(key)) validateToolSchema(object.opt(key), properties.getJSONObject(key), path + "." + key);
                else if (schema.optBoolean("additionalProperties") == false && schema.has("additionalProperties")) throw new Exception("Unknown tool argument: " + path + "." + key);
                else if (schema.opt("additionalProperties") instanceof JSONObject) validateToolSchema(object.opt(key), schema.getJSONObject("additionalProperties"), path + "." + key);
            }
        }
        if (value instanceof JSONArray) {
            JSONArray array = (JSONArray) value;
            if (schema.has("minItems") && array.length() < schema.optInt("minItems")) throw new Exception("Too few items in " + path);
            if (schema.has("maxItems") && array.length() > schema.optInt("maxItems")) throw new Exception("Too many items in " + path);
            JSONObject items = schema.optJSONObject("items");
            if (items != null) for (int i = 0; i < array.length(); i++) validateToolSchema(array.opt(i), items, path + "[" + i + "]");
        }
        if (value instanceof String) {
            String string = (String) value;
            if (schema.has("minLength") && string.length() < schema.optInt("minLength")) throw new Exception("Tool argument " + path + " is too short");
            if (schema.has("maxLength") && string.length() > schema.optInt("maxLength")) throw new Exception("Tool argument " + path + " is too long");
            if (schema.has("pattern") && !java.util.regex.Pattern.compile(schema.optString("pattern")).matcher(string).find()) throw new Exception("Tool argument " + path + " has an invalid format");
        }
        if (value instanceof Number) {
            double number = ((Number) value).doubleValue();
            if (schema.has("minimum") && number < schema.optDouble("minimum")) throw new Exception("Tool argument " + path + " is below minimum");
            if (schema.has("maximum") && number > schema.optDouble("maximum")) throw new Exception("Tool argument " + path + " exceeds maximum");
        }
    }

    private JSONArray extractToolCalls(String answer, JSONArray tools, String toolChoice) throws Exception {
        java.util.HashSet<String> allowed = new java.util.HashSet<>();
        for (int i = 0; i < tools.length(); i++) {
            JSONObject fn = tools.optJSONObject(i) == null ? null : tools.optJSONObject(i).optJSONObject("function");
            if (fn != null) allowed.add(fn.optString("name"));
        }
        String candidate = answer == null ? "" : answer.trim();
        if (candidate.startsWith("```")) {
            int first = candidate.indexOf('\n');
            int last = candidate.lastIndexOf("```");
            if (first >= 0 && last > first) candidate = candidate.substring(first + 1, last).trim();
        }
        int start = candidate.indexOf('{'), end = candidate.lastIndexOf('}');
        if (start < 0 || end <= start) {
            if ("required".equals(toolChoice) || "function".equals(toolChoice)) throw new Exception("The model did not return the required tool call");
            return null;
        }
        JSONObject parsed;
        try { parsed = new JSONObject(candidate.substring(start, end + 1)); }
        catch (Exception ignored) {
            if ("required".equals(toolChoice) || "function".equals(toolChoice)) throw new Exception("The model did not return a valid required tool call");
            return null;
        }
        JSONArray raw = parsed.optJSONArray("tool_calls");
        if (raw == null || raw.length() == 0) {
            if ("required".equals(toolChoice) || "function".equals(toolChoice)) throw new Exception("The model did not return the required tool call");
            return null;
        }
        JSONArray result = new JSONArray();
        for (int i = 0; i < raw.length(); i++) {
            JSONObject call = raw.optJSONObject(i);
            if (call == null) throw new Exception("Invalid tool call returned by model");
            JSONObject fn = call.optJSONObject("function");
            String name = fn == null ? call.optString("name") : fn.optString("name");
            if (!allowed.contains(name)) throw new Exception("Model returned an undeclared tool: " + name);
            Object argsValue = fn == null ? call.opt("arguments") : fn.opt("arguments");
            JSONObject args = argsValue instanceof JSONObject ? (JSONObject) argsValue
                : new JSONObject(argsValue == null ? "{}" : String.valueOf(argsValue));
            JSONObject definition = null;
            for (int j = 0; j < tools.length(); j++) {
                JSONObject candidateTool = tools.optJSONObject(j);
                JSONObject candidateFn = candidateTool == null ? null : candidateTool.optJSONObject("function");
                if (candidateFn != null && name.equals(candidateFn.optString("name"))) definition = candidateFn;
            }
            if (definition == null) throw new Exception("Model returned an undeclared tool: " + name);
            validateToolSchema(args, definition.getJSONObject("parameters"), "arguments");
            JSONObject normalizedFn = new JSONObject();
            normalizedFn.put("name", name);
            normalizedFn.put("arguments", args.toString());
            JSONObject normalized = new JSONObject();
            String callId = call.optString("id", "");
            if (callId.isEmpty()) callId = "call_" + UUID.randomUUID().toString().replace("-", "");
            normalized.put("id", callId);
            normalized.put("type", "function");
            normalized.put("function", normalizedFn);
            result.put(normalized);
        }
        if (result.length() == 0 && ("required".equals(toolChoice) || "function".equals(toolChoice))) throw new Exception("The model did not return the required tool call");
        return result;
    }

    private Response completeImageChat(String requestId, String prompt, JSONArray images, boolean stream) {
        try {
            CountDownLatch done = new CountDownLatch(1);
            StringBuilder text = new StringBuilder();
            AtomicReference<String> error = new AtomicReference<>("");
            sendPrompt(requestId, prompt, images, new ProviderSessionWebView.StreamCallback() {
                @Override public void onResponse(int status) { if (status < 200 || status >= 300) error.set("Provider request failed: HTTP " + status); }
                @Override public void onChunk(String chunk) { synchronized (text) { text.append(chunk); } }
                @Override public void onComplete(String message) { if (message != null && !message.isEmpty()) error.set(message); done.countDown(); }
            });
            if (!done.await(190, TimeUnit.SECONDS)) { providerSession.cancel(requestId); return jsonError(Response.Status.REQUEST_TIMEOUT, "server_error", "Provider response timed out"); }
            if (!error.get().isEmpty()) return jsonError(Response.Status.INTERNAL_ERROR, "server_error", error.get());
            String answer; synchronized (text) { answer = text.toString(); }
            if (!stream) return json(Response.Status.OK, completionJson(requestId, answer));
            StringBuilder events = new StringBuilder();
            events.append(sseEvent(chunkJson(requestId, "assistant", null)));
            events.append(sseEvent(chunkJson(requestId, null, answer)));
            events.append(sseEvent(chunkJson(requestId, null, "", "stop")));
            events.append("data: [DONE]\n\n");
            Response response = newFixedLengthResponse(Response.Status.OK, "text/event-stream; charset=utf-8", events.toString());
            response.addHeader("Cache-Control", "no-cache, no-transform"); addCors(response); return response;
        } catch (Exception error) {
            return jsonError(Response.Status.INTERNAL_ERROR, "server_error", error.getMessage() == null ? "Image adapter failed" : error.getMessage());
        } finally { chatSemaphore.release(); }
    }

    private Response completeToolChat(String requestId, String prompt, JSONArray tools, boolean stream, JSONArray images, String toolChoice) {
        try {
            CountDownLatch done = new CountDownLatch(1);
            StringBuilder text = new StringBuilder();
            AtomicReference<String> error = new AtomicReference<>("");
            sendPrompt(requestId, prompt, images, new ProviderSessionWebView.StreamCallback() {
                @Override public void onResponse(int status) { if (status < 200 || status >= 300) error.set("Provider request failed: HTTP " + status); }
                @Override public void onChunk(String chunk) { synchronized (text) { text.append(chunk); } }
                @Override public void onComplete(String message) { if (message != null && !message.isEmpty()) error.set(message); done.countDown(); }
            });
            if (!done.await(190, TimeUnit.SECONDS)) {
                providerSession.cancel(requestId);
                return jsonError(Response.Status.REQUEST_TIMEOUT, "server_error", "Provider response timed out");
            }
            if (!error.get().isEmpty()) return jsonError(Response.Status.INTERNAL_ERROR, "server_error", error.get());
            String answer;
            synchronized (text) { answer = text.toString(); }
            JSONArray calls = extractToolCalls(answer, tools, toolChoice);
            JSONObject message = new JSONObject();
            JSONObject choice = new JSONObject();
            JSONArray choices = new JSONArray();
            JSONObject root = new JSONObject();
            message.put("role", "assistant");
            if (calls == null) message.put("content", answer);
            else { message.put("content", JSONObject.NULL); message.put("tool_calls", calls); }
            choice.put("index", 0); choice.put("message", message);
            choice.put("finish_reason", calls == null ? "stop" : "tool_calls");
            choices.put(choice);
            root.put("id", requestId); root.put("object", "chat.completion");
            root.put("created", System.currentTimeMillis() / 1000L); root.put("model", modelId()); root.put("choices", choices);
            if (!stream) return json(Response.Status.OK, root);
            StringBuilder events = new StringBuilder();
            events.append(sseEvent(chunkJson(requestId, "assistant", null)));
            if (calls == null) {
                events.append(sseEvent(chunkJson(requestId, null, answer)));
                events.append(sseEvent(chunkJson(requestId, null, "", "stop")));
            } else {
                JSONObject delta = new JSONObject(); delta.put("tool_calls", calls);
                JSONObject chunk = chunkJson(requestId, null, null);
                chunk.getJSONArray("choices").getJSONObject(0).getJSONObject("delta").put("tool_calls", calls);
                events.append(sseEvent(chunk));
                events.append(sseEvent(chunkJson(requestId, null, null, "tool_calls")));
            }
            events.append("data: [DONE]\n\n");
            Response response = newFixedLengthResponse(Response.Status.OK, "text/event-stream; charset=utf-8", events.toString());
            response.addHeader("Cache-Control", "no-cache, no-transform"); addCors(response);
            return response;
        } catch (Exception error) {
            return jsonError(Response.Status.INTERNAL_ERROR, "server_error", error.getMessage() == null ? "Tool adapter failed" : error.getMessage());
        } finally {
            chatSemaphore.release();
        }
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
