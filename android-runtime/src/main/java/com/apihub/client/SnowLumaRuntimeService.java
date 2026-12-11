package com.apihub.client;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.os.Build;
import android.os.StatFs;
import android.os.IBinder;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

/** Installs and supervises the user-selected SnowLuma ARM64 Linux runtime inside Ubuntu PRoot. */
public final class SnowLumaRuntimeService extends Service {
    public static final String ACTION_INSTALL = "com.apihub.client.action.INSTALL_SNOWLUMA";
    public static final String ACTION_START = "com.apihub.client.action.START_SNOWLUMA";
    public static final String ACTION_STOP = "com.apihub.client.action.STOP_SNOWLUMA";
    private static final String CHANNEL = "api_hub_snowluma_runtime";
    private static final int NOTIFICATION_ID = 5100;
    private static final String ARCHIVE_URL = "https://github.com/SnowLuma/SnowLuma/releases/download/v2.2.1/SnowLuma-v2.2.1-linux-arm64.tar.gz";
    private static final String ARCHIVE_SHA256 = "26727d30109a5a7cc19e95f7c7a7ca9cbf9eb17adce7c122129e96bda88a2945";
    private static final long ARCHIVE_SIZE = 52107302L;
    private static final String NODE_URL = "https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-arm64.tar.xz";
    private static final String NODE_SHA256 = "1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31";
    private static final long NODE_SIZE = 31173808L;
    private static volatile boolean running;
    private static volatile boolean installing;
    private volatile boolean cancelRequested;
    private Process process;

    public static boolean isRunning() { return running; }
    public static boolean isInstalling() { return installing; }

    @Override public void onCreate() {
        super.onCreate();
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "个人 QQ 协议端", NotificationManager.IMPORTANCE_LOW);
            channel.setShowBadge(false);
            ((NotificationManager)getSystemService(NOTIFICATION_SERVICE)).createNotificationChannel(channel);
        }
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? ACTION_START : intent.getAction();
        if (ACTION_STOP.equals(action)) {
            stopChild();
            stopForeground(true);
            stopSelf();
            return START_NOT_STICKY;
        }
        cancelRequested = false;
        startForeground(NOTIFICATION_ID, notification(ACTION_INSTALL.equals(action) ? "正在安装 SnowLuma…" : "正在启动个人 QQ 协议端…"));
        new Thread(() -> {
            try {
                if (ACTION_INSTALL.equals(action)) install();
                else startSnowLuma();
            } catch (Exception error) {
                appendLog("操作失败：" + error.getMessage());
                installing = false;
                running = false;
                stopForeground(true);
                stopSelf();
            }
        }, "api-hub-snowluma-task").start();
        return START_NOT_STICKY;
    }

    private void install() throws Exception {
        if (running || installing) throw new IOException("SnowLuma 已运行或正在安装");
        installing = true;
        cancelRequested = false;
        File rootfs = rootfs();
        StatFs storage = new StatFs(getFilesDir().getAbsolutePath());
        if (storage.getAvailableBytes() < 450L * 1024L * 1024L) throw new IOException("可用空间不足，安装 SnowLuma 至少需要约 450 MB 空间");
        File proot = proot();
        File loader = loader();
        if (!new File(rootfs, "bin/bash").isFile()) throw new IOException("请先安装 Ubuntu 运行环境");
        if (!proot.isFile() || !proot.canExecute() || !loader.isFile() || !loader.canExecute()) throw new IOException("PRoot 尚未初始化，请先安装 AstrBot 或启动一次运行环境");
        File downloads = new File(getFilesDir(), "downloads");
        if (!downloads.exists() && !downloads.mkdirs()) throw new IOException("无法创建下载目录");
        File archive = new File(downloads, "SnowLuma-v2.2.1-linux-arm64.tar.gz");
        File nodeArchive = new File(downloads, "node-v24.24.0-linux-arm64.tar.xz");
        if (!new File(rootfs, "root/SnowLuma/launcher.sh").isFile()) {
            download(archive, ARCHIVE_URL, ARCHIVE_SHA256, ARCHIVE_SIZE, "SnowLuma");
        }
        if (!new File(rootfs, "opt/node-v24.24.0/bin/node").isFile()) {
            download(nodeArchive, NODE_URL, NODE_SHA256, NODE_SIZE, "Node.js 24.24.0");
        }
        File log = new File(getFilesDir(), "snowluma-runtime.log");
        String command = "set -e; fresh=0; if [ ! -f /root/SnowLuma/launcher.sh ]; then fresh=1; mkdir -p /root/SnowLuma; "
            + "first=$(tar -tzf /downloads/SnowLuma-v2.2.1-linux-arm64.tar.gz | head -n 1); "
            + "case \"$first\" in */*) tar -xzf /downloads/SnowLuma-v2.2.1-linux-arm64.tar.gz -C /root/SnowLuma --strip-components=1 ;; "
            + "*) tar -xzf /downloads/SnowLuma-v2.2.1-linux-arm64.tar.gz -C /root/SnowLuma ;; esac; fi; "
            + "test -f /root/SnowLuma/launcher.sh; test -f /root/SnowLuma/index.mjs; chmod 700 /root/SnowLuma/launcher.sh; "
            + "apt-get update; apt-get install -y ca-certificates libstdc++6 libatomic1 xz-utils; "
            + "mkdir -p /opt/node-v24.24.0; if [ ! -x /opt/node-v24.24.0/bin/node ]; then tar -xJf /downloads/node-v24.24.0-linux-arm64.tar.xz -C /opt/node-v24.24.0 --strip-components=1; fi; "
            + "ln -sf /opt/node-v24.24.0/bin/node /usr/local/bin/node; "
            + "ln -sf /opt/node-v24.24.0/bin/npm /usr/local/bin/npm; "
            + "ln -sf /opt/node-v24.24.0/bin/npx /usr/local/bin/npx; "
            + "node --version; "
            + "mkdir -p /root/SnowLuma/config; "
            + "if [ \"$fresh\" -eq 1 ]; then "
            + "if [ ! -f /root/SnowLuma/config/runtime.json ]; then printf '%s' 'eyJ3ZWJ1aVBvcnQiOjUwOTl9' | base64 -d > /root/SnowLuma/config/runtime.json; fi; "
            + "cd /root/SnowLuma; node -e \"const fs=require('fs');const p='config/runtime.json';let c={};try{c=JSON.parse(fs.readFileSync(p,'utf8'))}catch(e){};c.webuiPort=5099;fs.writeFileSync(p,JSON.stringify(c,null,2)+'\\n')\"; fi; "
            + "if [ ! -f /root/SnowLuma/config/onebot.json ]; then "
            + "printf '%s' 'eyJuZXR3b3JrcyI6eyJ3c0NsaWVudHMiOlt7Im5hbWUiOiJhcGktaHViLWFzdHJib3QiLCJ1cmwiOiJ3czovLzEyNy4wLjAuMTo2MTk5L3dzIiwicm9sZSI6IlVuaXZlcnNhbCIsInJlY29ubmVjdEludGVydmFsTXMiOjUwMDAsIm1lc3NhZ2VGb3JtYXQiOiJhcnJheSIsInJlcG9ydFNlbGZNZXNzYWdlIjpmYWxzZX1dfX0=' | base64 -d > /root/SnowLuma/config/onebot.json; fi";
        if (cancelRequested) throw new IOException("SnowLuma 安装已取消");
        Process child = buildProotCommand(rootfs, proot, loader, downloads, command, log).start();
        process = child;
        int exit = child.waitFor();
        if (process == child) process = null;
        installing = false;
        appendLog("SnowLuma 安装完成，exit=" + exit);
        if (exit != 0) throw new IOException("SnowLuma 解压失败，exit=" + exit + "，请查看本机日志");
        configureAstrBotReverseClient(rootfs);
        archive.delete();
        nodeArchive.delete();
        ((NotificationManager)getSystemService(NOTIFICATION_SERVICE)).notify(NOTIFICATION_ID, notification("SnowLuma 已安装 · WebUI 已配置"));
        stopForeground(true);
        stopSelf();
    }

    private void startSnowLuma() throws Exception {
        if (running || installing) throw new IOException("SnowLuma 已运行或正在安装");
        File rootfs = rootfs();
        File launcher = new File(rootfs, "root/SnowLuma/launcher.sh");
        if (!launcher.isFile()) throw new IOException("尚未安装 SnowLuma，请先点击安装个人 QQ 协议端");
        configureAstrBotReverseClient(rootfs);
        File log = new File(getFilesDir(), "snowluma-runtime.log");
        Process child = buildProotCommand(rootfs, proot(), loader(), new File(getFilesDir(), "downloads"),
            "cd /root/SnowLuma && exec ./launcher.sh", log).start();
        process = child;
        running = true;
        ((NotificationManager)getSystemService(NOTIFICATION_SERVICE)).notify(NOTIFICATION_ID, notification("个人 QQ 协议端运行中 · WebUI 已启动"));
        Thread watcher = new Thread(() -> {
            int exit = -1;
            try { exit = child.waitFor(); } catch (InterruptedException error) { Thread.currentThread().interrupt(); }
            boolean wasCurrentProcess = process == child;
            if (wasCurrentProcess) {
                process = null;
                running = false;
                appendLog("SnowLuma 进程退出，exit=" + exit);
                stopForeground(true);
                stopSelf();
            } else {
                appendLog("SnowLuma 旧进程 watcher 已退出，不影响当前服务状态，exit=" + exit);
            }
        }, "api-hub-snowluma-watch");
        watcher.setDaemon(true);
        watcher.start();
    }

    /**
     * Merge the API Hub-managed reverse WebSocket client into SnowLuma's
     * documented OneBot JSON configuration. Existing user adapters/settings
     * are preserved; the account-specific files are updated as well because
     * SnowLuma treats per-UIN snapshots as authoritative over global defaults.
     */
    private void configureAstrBotReverseClient(File rootfs) throws Exception {
        File configDir = new File(rootfs, "root/SnowLuma/config");
        if (!configDir.isDirectory() && !configDir.mkdirs()) {
            throw new IOException("无法创建 SnowLuma 配置目录");
        }
        JSONObject client = new JSONObject();
        client.put("name", "api-hub-astrbot");
        client.put("enabled", true);
        client.put("url", "ws://127.0.0.1:6199/ws");
        client.put("role", "Universal");
        client.put("reconnectIntervalMs", 5000);
        client.put("messageFormat", "array");
        client.put("reportSelfMessage", false);

        File global = new File(configDir, "onebot.json");
        mergeOneBotClient(global, client);
        File[] accountConfigs = configDir.listFiles((dir, name) ->
            name.matches("onebot_[0-9]+\\.json"));
        if (accountConfigs != null) {
            for (File accountConfig : accountConfigs) mergeOneBotClient(accountConfig, client);
        }
        appendLog("SnowLuma OneBot 反向客户端已配置：ws://127.0.0.1:6199/ws");
    }

    private void mergeOneBotClient(File file, JSONObject client) throws Exception {
        JSONObject root = new JSONObject();
        if (file.isFile()) {
            byte[] bytes;
            try (InputStream input = new java.io.FileInputStream(file)) {
                java.io.ByteArrayOutputStream output = new java.io.ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                int count;
                while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
                bytes = output.toByteArray();
            }
            String raw = new String(bytes, java.nio.charset.StandardCharsets.UTF_8);
            if (!raw.trim().isEmpty()) root = new JSONObject(raw);
        }
        JSONObject networks = root.optJSONObject("networks");
        if (networks == null) {
            networks = new JSONObject();
            root.put("networks", networks);
        }
        JSONArray clients = networks.optJSONArray("wsClients");
        if (clients == null) {
            clients = new JSONArray();
            networks.put("wsClients", clients);
        }
        JSONArray merged = new JSONArray();
        for (int i = 0; i < clients.length(); i++) {
            JSONObject existing = clients.optJSONObject(i);
            if (existing == null || !"api-hub-astrbot".equals(existing.optString("name"))) {
                merged.put(clients.get(i));
            }
        }
        merged.put(new JSONObject(client.toString()));
        networks.put("wsClients", merged);

        File temporary = new File(file.getParentFile(), file.getName() + ".api-hub.tmp");
        try (FileOutputStream output = new FileOutputStream(temporary, false)) {
            output.write((root.toString(2) + "\n").getBytes(java.nio.charset.StandardCharsets.UTF_8));
            output.getFD().sync();
        }
        try {
            java.nio.file.Files.move(temporary.toPath(), file.toPath(),
                java.nio.file.StandardCopyOption.REPLACE_EXISTING,
                java.nio.file.StandardCopyOption.ATOMIC_MOVE);
        } catch (java.nio.file.AtomicMoveNotSupportedException unsupported) {
            java.nio.file.Files.move(temporary.toPath(), file.toPath(),
                java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private ProcessBuilder buildProotCommand(File rootfs, File proot, File loader, File downloads, String command, File log) throws Exception {
        File temp = new File(getFilesDir(), "usr/tmp");
        if (!temp.exists() && !temp.mkdirs()) throw new IOException("无法创建 PRoot 临时目录");
        ProcessBuilder builder = new ProcessBuilder(
            proot.getAbsolutePath(), "--link2symlink", "-0", "-r", rootfs.getAbsolutePath(),
            "-b", "/dev", "-b", "/proc", "-b", "/sys",
            "-b", temp.getAbsolutePath() + ":/tmp",
            "-b", downloads.getAbsolutePath() + ":/downloads",
            "-w", "/root", "/usr/bin/env", "-i", "HOME=/root", "TERM=xterm-256color",
            "PATH=/root/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
            "PROOT_NO_SECCOMP=1", "PROOT_TMP_DIR=/tmp", "/bin/bash", "-lc", command
        );
        builder.environment().put("LD_LIBRARY_PATH", new File(getFilesDir(), "proot-runtime/lib").getAbsolutePath());
        builder.environment().put("PROOT_LOADER", loader.getAbsolutePath());
        builder.environment().put("PROOT_NO_SECCOMP", "1");
        builder.environment().put("PROOT_TMP_DIR", temp.getAbsolutePath());
        builder.redirectErrorStream(true);
        rotateLog(log);
        builder.redirectOutput(ProcessBuilder.Redirect.appendTo(log));
        return builder;
    }

    private void download(File target, String url, String expectedSha, long expectedSize, String label) throws Exception {
        if (target.isFile() && target.length() == expectedSize && expectedSha.equals(sha256(target))) return;
        target.delete();
        HttpURLConnection connection = (HttpURLConnection)new URL(url).openConnection();
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(60000);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("User-Agent", "API-Hub-Android/1.0");
        try {
            int status = connection.getResponseCode();
            if (status != 200) throw new IOException(label + " 下载失败，HTTP " + status);
            try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(target)) {
                byte[] buffer = new byte[65536];
                int count;
                long total = 0;
                while ((count = input.read(buffer)) != -1) {
                    if (cancelRequested) throw new IOException(label + " 下载已取消");
                    total += count;
                    if (total > expectedSize) throw new IOException(label + " 下载大小超过预期");
                    output.write(buffer, 0, count);
                }
                output.getFD().sync();
                if (total != expectedSize) throw new IOException(label + " 下载不完整：" + total + "/" + expectedSize);
            }
            if (!expectedSha.equals(sha256(target))) throw new IOException(label + " SHA-256 校验失败，已拒绝安装");
        } catch (Exception error) {
            target.delete();
            throw error;
        } finally { connection.disconnect(); }
    }

    private String sha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream input = new java.io.FileInputStream(file)) {
            byte[] buffer = new byte[65536];
            int count;
            while ((count = input.read(buffer)) != -1) digest.update(buffer, 0, count);
        }
        StringBuilder value = new StringBuilder();
        for (byte item : digest.digest()) value.append(String.format(Locale.ROOT, "%02x", item & 0xff));
        return value.toString();
    }

    private File rootfs() { return new File(getFilesDir(), "usr/var/lib/proot-distro/installed-rootfs/ubuntu"); }
    private File proot() { return new File(getFilesDir(), "proot-runtime/proot"); }
    private File loader() { return new File(getFilesDir(), "proot-runtime/loader"); }

    private Notification notification(String message) {
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent pending = PendingIntent.getActivity(this, 1, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        return builder.setContentTitle("API Hub · 个人 QQ").setContentText(message)
            .setSmallIcon(android.R.drawable.stat_notify_sync).setContentIntent(pending).setOngoing(true).build();
    }

    private void rotateLog(File log) {
        if (log.isFile() && log.length() > 8L * 1024L * 1024L) {
            File previous = new File(log.getAbsolutePath() + ".1");
            previous.delete();
            log.renameTo(previous);
        }
    }

    private void appendLog(String line) {
        try (FileOutputStream output = new FileOutputStream(new File(getFilesDir(), "snowluma-runtime.log"), true)) {
            output.write((System.currentTimeMillis() + " " + line + "\n").getBytes(java.nio.charset.StandardCharsets.UTF_8));
        } catch (IOException ignored) {}
    }

    private void stopChild() {
        cancelRequested = true;
        Process old = process;
        process = null;
        running = false;
        if (old != null) {
            old.destroy();
            try { if (!old.waitFor(3, TimeUnit.SECONDS)) { old.destroyForcibly(); old.waitFor(1, TimeUnit.SECONDS); } }
            catch (InterruptedException error) { Thread.currentThread().interrupt(); old.destroyForcibly(); }
        }
    }

    @Override public void onDestroy() { stopChild(); super.onDestroy(); }
    @Override public IBinder onBind(Intent intent) { return null; }
}
