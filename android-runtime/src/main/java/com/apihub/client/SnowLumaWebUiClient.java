package com.apihub.client;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Local-only SnowLuma WebUI client. Uses SnowLuma's documented REST API;
 * never writes OneBot JSON files directly and never accepts EULA/privacy
 * agreements on the user's behalf.
 */
public final class SnowLumaWebUiClient {
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String KEY_ALIAS = "api-hub-snowluma-webui-password-v1";
    private static volatile String cachedSessionToken = "";
    private static volatile int cachedSessionPort = -1;
    private static final Pattern INITIAL_PASSWORD = Pattern.compile(
        "initial credentials:\\s*user=\\S+\\s+password=(\\S+)", Pattern.CASE_INSENSITIVE
    );

    private SnowLumaWebUiClient() {}

    public static synchronized JSONObject syncAccounts(Context context, int port, String wsUrl) throws Exception {
        if (port < 1024 || port > 65535) throw new IllegalArgumentException("SnowLuma WebUI 端口无效");
        if (!"ws://127.0.0.1:6199/ws".equals(wsUrl)) {
            throw new IllegalArgumentException("OneBot 地址必须是 API Hub 管理的本机端点 ws://127.0.0.1:6199/ws");
        }

        String freshPassword = findFreshBootstrapPassword(context);
        String storedPassword = loadPassword(context);
        String pendingPassword = loadPendingPassword(context);
        String password = !pendingPassword.isEmpty() ? pendingPassword
            : (!freshPassword.isEmpty() ? freshPassword : storedPassword);
        if (password.isEmpty()) {
            throw new IllegalStateException("尚未从 SnowLuma 本次启动日志发现初始 WebUI 密码。请确认 SnowLuma 已启动并查看本机日志。");
        }

        String base = "http://127.0.0.1:" + port;
        String token = cachedSessionPort == port ? cachedSessionToken : "";
        if (!token.isEmpty()) {
            try {
                request(base, "/api/status", "GET", token, null);
            } catch (Exception expired) {
                token = "";
                cachedSessionToken = "";
                cachedSessionPort = -1;
            }
        }
        JSONObject login = null;
        if (token.isEmpty()) {
            try {
                login = login(base, password);
            } catch (Exception pendingFailure) {
                // A staged password is written before the server-side rotation.
                // If the server rejected the change, discard only that candidate
                // and retry the last committed credential. Never guess or bypass
                // SnowLuma's authentication/TOTP/rate-limit checks.
                String fallbackPassword = !storedPassword.isEmpty() ? storedPassword : freshPassword;
                if (pendingPassword.isEmpty() || !isUnauthorized(pendingFailure) || fallbackPassword.isEmpty()) {
                    throw pendingFailure;
                }
                clearPendingPassword(context);
                password = fallbackPassword;
                login = login(base, password);
            }
            if (!login.optBoolean("success")) {
                if (login.optBoolean("needsTotp")) {
                    throw new IllegalStateException("SnowLuma 已启用二次验证，请先在 WebUI 中完成验证。");
                }
                throw new IllegalStateException(login.optString("message", "SnowLuma WebUI 登录失败"));
            }
            if (!pendingPassword.isEmpty() && password.equals(pendingPassword)) {
                promotePendingPassword(context);
            }
            token = login.optString("token", "");
            if (token.isEmpty()) throw new IllegalStateException("SnowLuma 登录响应缺少 session token");
            cachedSessionToken = token;
            cachedSessionPort = port;
        }

        JSONObject agreements = request(base, "/api/agreements", "GET", token, null);
        if (agreements.optBoolean("consentRequired")) {
            JSONObject pending = new JSONObject();
            pending.put("ok", false);
            pending.put("consentRequired", true);
            pending.put("agreements", agreements);
            pending.put("message", "请先阅读下方 SnowLuma 当前用户协议与隐私政策；确认接受后点击“我已阅读并同意”。");
            return pending;
        }

        JSONObject authState = request(base, "/api/auth/state", "GET", token, null);
        boolean mustChange = authState.optBoolean("mustChangePassword");
        if (mustChange) {
            String nextPassword = randomPassword();
            // Keep the last known-good credential, then stage the next one
            // before changing SnowLuma. A restart before the server commit can
            // fall back to the old password; a restart after commit can log in
            // with the staged password and promote it.
            savePassword(context, password);
            savePendingPassword(context, nextPassword);
            JSONObject changed = request(base, "/api/auth/change-password", "POST", token,
                new JSONObject().put("oldPassword", password).put("newPassword", nextPassword));
            if (!changed.optBoolean("success")) {
                clearPendingPassword(context);
                throw new IllegalStateException(changed.optString("message", "SnowLuma 初始密码轮换失败"));
            }
            promotePendingPassword(context);
            password = nextPassword;
            JSONObject relogin = request(base, "/api/login", "POST", null,
                new JSONObject().put("password", password));
            if (!relogin.optBoolean("success")) {
                cachedSessionToken = "";
                cachedSessionPort = -1;
                throw new IllegalStateException("SnowLuma 密码已轮换，但重新登录失败；请重新检查本机 WebUI 登录状态");
            }
            token = relogin.optString("token", "");
            if (token.isEmpty()) {
                cachedSessionToken = "";
                cachedSessionPort = -1;
                throw new IllegalStateException("SnowLuma 密码已轮换，但重新登录响应缺少 session token");
            }
            cachedSessionToken = token;
            cachedSessionPort = port;
        } else {
            savePassword(context, password);
        }

        JSONObject accountsPayload = request(base, "/api/qq-list", "GET", token, null);
        JSONArray accounts = accountsPayload.optJSONArray("list");
        if (accounts == null || accounts.length() == 0) {
            JSONObject pending = new JSONObject();
            pending.put("ok", false);
            pending.put("waitingForQrLogin", true);
            pending.put("message", "SnowLuma 已登录，但尚未发现 QQ 在线账号。请在内嵌桌面完成扫码登录。");
            return pending;
        }

        JSONArray synced = new JSONArray();
        JSONArray failures = new JSONArray();
        for (int i = 0; i < accounts.length(); i++) {
            JSONObject account = accounts.optJSONObject(i);
            if (account == null) continue;
            String uin = account.optString("uin", "");
            if (!uin.matches("[0-9]{5,10}")) {
                failures.put(new JSONObject().put("uin", uin).put("message", "SnowLuma 返回了无效账号标识"));
                continue;
            }
            try {
                JSONObject currentPayload = request(base, "/api/config/" + uin, "GET", token, null);
                JSONObject config = currentPayload.optJSONObject("config");
                if (config == null) throw new IllegalStateException("SnowLuma 未返回该账号的规范化 OneBot 配置");
                if (config.optJSONObject("statusCommand") == null) {
                    config.put("statusCommand", new JSONObject()
                        .put("enabled", true).put("swallow", false)
                        .put("cooldownSeconds", 5).put("trigger", "#sl"));
                }
                if (config.optJSONObject("historySync") == null) {
                    config.put("historySync", new JSONObject().put("enabled", false));
                }
                if (config.optJSONObject("notifications") == null) {
                    config.put("notifications", new JSONObject().put("channelIds", new JSONArray()));
                }
                JSONObject networks = config.optJSONObject("networks");
                if (networks == null) {
                    networks = new JSONObject();
                    config.put("networks", networks);
                }
                for (String key : new String[] {"httpServers", "httpClients", "wsServers", "wsClients"}) {
                    if (networks.optJSONArray(key) == null) networks.put(key, new JSONArray());
                }
                JSONArray clients = networks.optJSONArray("wsClients");
                JSONObject entry = new JSONObject();
                entry.put("name", "api-hub-astrbot");
                entry.put("url", wsUrl);
                entry.put("enabled", true);
                entry.put("messageFormat", "array");
                entry.put("reportSelfMessage", false);
                entry.put("role", "Universal");
                entry.put("reconnectIntervalMs", 5000);

                JSONArray merged = new JSONArray();
                for (int j = 0; j < clients.length(); j++) {
                    JSONObject existing = clients.optJSONObject(j);
                    if (existing == null ||
                        (!"api-hub-astrbot".equals(existing.optString("name")) &&
                         !wsUrl.equals(existing.optString("url")))) {
                        merged.put(clients.get(j));
                    }
                }
                merged.put(entry);
                networks.put("wsClients", merged);

                JSONObject saved = request(base, "/api/config/" + uin, "POST", token, config);
                boolean success = saved.optBoolean("success", false) && saved.optBoolean("saved", true);
                if (!success) throw new IllegalStateException(saved.optString("message", "SnowLuma 未保存配置"));
                synced.put(new JSONObject()
                    .put("uin", uin)
                    .put("nickname", account.optString("nickname", ""))
                    .put("applied", saved.optBoolean("applied"))
                    .put("online", saved.optBoolean("online"))
                    .put("message", saved.optString("message", "配置已保存")));
            } catch (Exception error) {
                failures.put(new JSONObject().put("uin", uin).put("message", safeMessage(error)));
            }
        }

        JSONObject connections = request(base, "/api/connections", "GET", token, null);
        JSONObject result = new JSONObject();
        result.put("ok", failures.length() == 0 && synced.length() > 0);
        result.put("syncedAccounts", synced);
        result.put("failures", failures);
        result.put("connections", connections.optJSONArray("list") == null ? new JSONArray() : connections.optJSONArray("list"));
        result.put("message", failures.length() == 0
            ? "已通过 SnowLuma 官方 API 保存并热重载 OneBot 配置；请确认 AstrBot 连接状态并完成一次真实私聊往返。"
            : "部分账号配置失败，详见 failures。");
        return result;
    }

    public static synchronized JSONObject acceptAgreements(Context context, int port) throws Exception {
        if (cachedSessionPort != port || cachedSessionToken.isEmpty()) {
            throw new IllegalStateException("SnowLuma 登录会话已失效，请重新点击检查连接。");
        }
        String base = "http://127.0.0.1:" + port;
        JSONObject current = request(base, "/api/agreements", "GET", cachedSessionToken, null);
        String version = current.optString("version", "");
        if (version.isEmpty()) throw new IllegalStateException("未能读取 SnowLuma 当前协议版本");
        JSONObject recorded = request(base, "/api/agreements/record-consent", "POST",
            cachedSessionToken, new JSONObject().put("version", version));
        if (!recorded.optBoolean("success")) {
            throw new IllegalStateException(recorded.optString("message", "SnowLuma 协议确认失败"));
        }
        return new JSONObject().put("ok", true).put("message", "已按你的明确操作记录当前协议版本。再次检查连接即可继续自动配置。");
    }

    private static JSONObject login(String base, String password) throws Exception {
        return request(base, "/api/login", "POST", null, new JSONObject().put("password", password));
    }

    private static boolean isUnauthorized(Exception error) {
        String message = error.getMessage();
        return message != null && message.contains("SnowLuma API HTTP 401");
    }

    private static JSONObject request(String base, String path, String method, String token, JSONObject body) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(base + path).openConnection();
        connection.setRequestMethod(method);
        connection.setConnectTimeout(5000);
        connection.setReadTimeout(10000);
        connection.setInstanceFollowRedirects(false);
        connection.setRequestProperty("Accept", "application/json");
        connection.setRequestProperty("User-Agent", "API-Hub-Android/1.0");
        if (token != null && !token.isEmpty()) connection.setRequestProperty("X-SnowLuma-Token", token);
        if (body != null) {
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            try (OutputStream output = connection.getOutputStream()) {
                output.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
        }
        try {
            int status = connection.getResponseCode();
            InputStream stream = status >= 200 && status < 400 ? connection.getInputStream() : connection.getErrorStream();
            String response = readAll(stream);
            JSONObject json = response.trim().isEmpty() ? new JSONObject() : new JSONObject(response);
            if (status < 200 || status >= 300) {
                String message = json.optString("message", "HTTP " + status);
                if (status == 403 && json.optBoolean("consentRequired")) {
                    throw new IllegalStateException("CONSENT_REQUIRED: " + message);
                }
                if (status == 429) throw new IllegalStateException("SnowLuma 登录限流，请等待后再试。");
                throw new IllegalStateException("SnowLuma API HTTP " + status + ": " + message);
            }
            return json;
        } finally {
            connection.disconnect();
        }
    }

    private static String findFreshBootstrapPassword(Context context) throws Exception {
        File log = new File(context.getNoBackupFilesDir(), "snowluma-runtime.log");
        if (!log.isFile()) return "";
        long offset = readOffset(context);
        long length = log.length();
        if (length < offset) offset = 0L;
        if (length <= offset) return "";
        try (FileInputStream input = new FileInputStream(log)) {
            long skipped = 0;
            while (skipped < offset) {
                long count = input.skip(offset - skipped);
                if (count <= 0) break;
                skipped += count;
            }
            String tail = readAll(input);
            Matcher matcher = INITIAL_PASSWORD.matcher(tail);
            String password = "";
            while (matcher.find()) password = matcher.group(1);
            if (!password.isEmpty()) {
                // A complete credential line was found; consume the observed
                // log range. Bytes appended concurrently remain beyond length.
                writeOffset(context, length);
                return password;
            }
            // Do not consume a trailing partial line. The logger may have
            // written "initial credentials" in multiple writes; retaining
            // that fragment lets the next poll match the completed line.
            int completeLength = tail.lastIndexOf('\n') + 1;
            if (completeLength > 0) writeOffset(context, offset + completeLength);
            return "";
        }
    }

    private static String randomPassword() {
        final String upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
        final String lower = "abcdefghijkmnopqrstuvwxyz";
        final String digits = "23456789";
        final String symbols = "!@#$%_-";
        final String alphabet = upper + lower + digits + symbols;
        SecureRandom random = new SecureRandom();
        char[] value = new char[28];
        value[0] = upper.charAt(random.nextInt(upper.length()));
        value[1] = lower.charAt(random.nextInt(lower.length()));
        value[2] = digits.charAt(random.nextInt(digits.length()));
        value[3] = symbols.charAt(random.nextInt(symbols.length()));
        for (int i = 4; i < value.length; i++) {
            value[i] = alphabet.charAt(random.nextInt(alphabet.length()));
        }
        for (int i = value.length - 1; i > 0; i--) {
            int j = random.nextInt(i + 1);
            char swap = value[i]; value[i] = value[j]; value[j] = swap;
        }
        return new String(value);
    }

    private static File credentialFile(Context context) {
        return new File(context.getNoBackupFilesDir(), "snowluma-webui-password.enc");
    }

    private static File pendingCredentialFile(Context context) {
        return new File(context.getNoBackupFilesDir(), "snowluma-webui-password.pending");
    }

    private static File offsetFile(Context context) {
        return new File(context.getNoBackupFilesDir(), "snowluma-webui-password.offset");
    }

    private static long readOffset(Context context) {
        File file = offsetFile(context);
        if (!file.isFile()) return 0L;
        try (FileInputStream input = new FileInputStream(file)) {
            return Long.parseLong(readAll(input).trim());
        } catch (Exception ignored) {
            return 0L;
        }
    }

    private static void writeOffset(Context context, long offset) throws Exception {
        File file = offsetFile(context);
        File parent = file.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) {
            throw new IllegalStateException("无法创建 SnowLuma 凭据目录");
        }
        File staged = new File(file.getAbsolutePath() + ".part");
        try (FileOutputStream output = new FileOutputStream(staged, false)) {
            output.write(Long.toString(Math.max(0L, offset)).getBytes(StandardCharsets.UTF_8));
            output.getFD().sync();
        }
        if (file.exists() && !file.delete()) throw new IllegalStateException("无法更新 SnowLuma 日志游标");
        if (!staged.renameTo(file)) throw new IllegalStateException("无法提交 SnowLuma 日志游标");
    }

    private static void savePassword(Context context, String password) throws Exception {
        writeEncryptedCredential(credentialFile(context), password);
        File log = new File(context.getNoBackupFilesDir(), "snowluma-runtime.log");
        writeOffset(context, log.isFile() ? log.length() : 0L);
    }

    private static void savePendingPassword(Context context, String password) throws Exception {
        writeEncryptedCredential(pendingCredentialFile(context), password);
    }

    private static void writeEncryptedCredential(File target, String password) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, secretKey());
        byte[] iv = cipher.getIV();
        byte[] encrypted = cipher.doFinal(password.getBytes(StandardCharsets.UTF_8));
        String value = Base64.encodeToString(iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(encrypted, Base64.NO_WRAP);
        File parent = target.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) throw new IllegalStateException("无法创建本机凭据目录");
        File staged = new File(target.getAbsolutePath() + ".part");
        try (FileOutputStream output = new FileOutputStream(staged, false)) {
            output.write(value.getBytes(StandardCharsets.UTF_8));
            output.getFD().sync();
        }
        if (target.exists() && !target.delete()) throw new IllegalStateException("无法替换本机凭据文件");
        if (!staged.renameTo(target)) throw new IllegalStateException("无法提交本机凭据文件");
    }

    private static void promotePendingPassword(Context context) throws Exception {
        File pending = pendingCredentialFile(context);
        if (!pending.isFile()) throw new IllegalStateException("缺少待提交的 SnowLuma 新密码");
        String candidate = readEncryptedCredential(pending);
        writeEncryptedCredential(credentialFile(context), candidate);
        if (!pending.delete()) throw new IllegalStateException("新密码已保存，但无法清理待提交凭据");
        File log = new File(context.getNoBackupFilesDir(), "snowluma-runtime.log");
        writeOffset(context, log.isFile() ? log.length() : 0L);
    }

    private static void clearPendingPassword(Context context) {
        File pending = pendingCredentialFile(context);
        if (pending.exists()) pending.delete();
    }

    private static String loadPassword(Context context) throws Exception {
        return readEncryptedCredential(credentialFile(context));
    }

    private static String loadPendingPassword(Context context) throws Exception {
        return readEncryptedCredential(pendingCredentialFile(context));
    }

    private static String readEncryptedCredential(File file) throws Exception {
        if (!file.isFile()) return "";
        String value;
        try (FileInputStream input = new FileInputStream(file)) {
            value = readAll(input).trim();
        }
        if (value.isEmpty()) return "";
        String[] parts = value.split(":", 2);
        if (parts.length != 2) return "";
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, secretKey(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
        return new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
    }
    private static SecretKey secretKey() throws Exception {
        KeyStore store = KeyStore.getInstance(KEYSTORE);
        store.load(null);
        if (store.containsAlias(KEY_ALIAS)) return (SecretKey) store.getKey(KEY_ALIAS, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .build());
        return generator.generateKey();
    }

    private static String readAll(InputStream input) throws Exception {
        if (input == null) return "";
        try (InputStream stream = input; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = stream.read(buffer)) != -1) output.write(buffer, 0, count);
            return new String(output.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static String safeMessage(Exception error) {
        String message = error.getMessage();
        if (message == null) return error.getClass().getSimpleName();
        return message.length() > 240 ? message.substring(0, 240) : message;
    }
}
