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
import android.content.res.AssetManager;

import org.json.JSONObject;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.IOException;
import java.security.MessageDigest;
import java.util.concurrent.TimeUnit;

/**
 * Owns the AstrBot process inside an app-private ARM64 Ubuntu PRoot guest.
 * PRoot and the guest rootfs are provisioned separately; this service never
 * downloads or executes unverified binaries.
 */
public final class AstrBotRuntimeService extends Service {
    public static final String ACTION_START = "com.apihub.client.action.START_ASTRBOT";
    public static final String ACTION_STOP = "com.apihub.client.action.STOP_ASTRBOT";
    public static final String ACTION_INSTALL = "com.apihub.client.action.INSTALL_ASTRBOT";
    private static final String CHANNEL = "api_hub_astrbot_runtime";
    private static final int NOTIFICATION_ID = 6199;
    private static volatile boolean running;
    private static volatile boolean installing;
    private volatile boolean cancelRequested;
    private Process process;

    public static boolean isRunning() { return running; }
    public static boolean isInstalling() { return installing; }

    @Override public void onCreate() {
        super.onCreate();
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "AstrBot 本机运行环境", NotificationManager.IMPORTANCE_LOW);
            channel.setShowBadge(false);
            ((NotificationManager)getSystemService(NOTIFICATION_SERVICE)).createNotificationChannel(channel);
        }
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopRuntime();
            stopSelf();
            return START_NOT_STICKY;
        }
        startForeground(NOTIFICATION_ID, notification("正在检查 PRoot 运行环境…"));
        if (intent != null && ACTION_INSTALL.equals(intent.getAction())) {
            installAstrBot();
            return START_NOT_STICKY;
        }
        try {
            if (installing) throw new IOException("AstrBot 正在安装，请等待安装结束");
            stopProcess();
            cancelRequested = false;
            File files = getFilesDir();
            File rootfs = new File(files, "usr/var/lib/proot-distro/installed-rootfs/ubuntu");
            File nativeDir = ensureProotRuntimeAssets();
            File proot = new File(nativeDir, "libapi_hub_proot.so");
            File loader = new File(nativeDir, "libapi_hub_proot_loader.so");
            File bash = new File(rootfs, "bin/bash");
            File astrbot = new File(rootfs, "root/.local/bin/astrbot");
            File project = new File(rootfs, "root/AstrBot/.astrbot");
            if (!proot.isFile() || !proot.canExecute()) throw new IOException("缺少 Android ARM64 PRoot 可执行文件：proot");
            if (!loader.isFile() || !loader.canExecute()) throw new IOException("缺少 PRoot loader：loader");
            if (!bash.isFile() || !astrbot.isFile() || !project.isFile()) throw new IOException("Ubuntu/AstrBot 环境未安装完整；请先安装 AstrBot。");
            File temp = new File(files, "usr/tmp");
            if (!temp.exists() && !temp.mkdirs()) throw new IOException("无法创建 PRoot 临时目录");
            File log = new File(files, "astrbot-runtime.log");
            ProcessBuilder builder = new ProcessBuilder(
                proot.getAbsolutePath(), "--link2symlink", "-0", "-r", rootfs.getAbsolutePath(),
                "-b", "/dev", "-b", "/proc", "-b", "/sys",
                "-b", temp.getAbsolutePath() + ":/tmp", "-w", "/root",
                "/usr/bin/env", "-i", "HOME=/root", "TERM=xterm-256color", "ASTRBOT_ROOT=/root/AstrBot",
                "PATH=/root/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
                "PROOT_NO_SECCOMP=1", "PROOT_TMP_DIR=/tmp",
                "/bin/bash", "-lc", "set -e; cd /root/AstrBot; test -f data/cmd_config.json || { echo \"AstrBot config missing; initialize AstrBot first\"; exit 21; }; python3 -c 'import json,os; p=\"data/cmd_config.json\"; c=json.load(open(p,encoding=\"utf-8\")); c.setdefault(\"dashboard\",{})[\"host\"]=\"127.0.0.1\"; c[\"dashboard\"][\"port\"]=6185; a=c.setdefault(\"platform\",[]); a[:]=[x for x in a if not (isinstance(x,dict) and x.get(\"id\")==\"api-hub-personal-qq\")]; a.append({\"id\":\"api-hub-personal-qq\",\"type\":\"aiocqhttp\",\"enable\":True,\"ws_reverse_host\":\"127.0.0.1\",\"ws_reverse_port\":6199,\"ws_reverse_token\":\"\"}); tmp=p+\".api-hub.tmp\"; f=open(tmp,\"w\",encoding=\"utf-8\"); json.dump(c,f,ensure_ascii=False,indent=2); f.flush(); os.fsync(f.fileno()); f.close(); os.replace(tmp,p); print(\"API Hub OneBot v11 config: 127.0.0.1:6199\")'; exec /root/.local/bin/astrbot run --port 6185"
            );
            builder.environment().put("LD_LIBRARY_PATH", nativeDir.getAbsolutePath());
            builder.environment().put("PROOT_LOADER", loader.getAbsolutePath());
            builder.environment().put("PROOT_NO_SECCOMP", "1");
            builder.environment().put("PROOT_TMP_DIR", temp.getAbsolutePath());
            builder.redirectErrorStream(true);
            rotateLog(log);
            builder.redirectOutput(ProcessBuilder.Redirect.appendTo(log));
            if (cancelRequested) throw new IOException("AstrBot 安装已取消");
            appendLog("API_HUB_ASTRBOT_STARTING");
            Process child = builder.start();
            process = child;
            running = true;
            ((NotificationManager)getSystemService(NOTIFICATION_SERVICE)).notify(NOTIFICATION_ID, notification("AstrBot 正在运行 · 127.0.0.1:6185"));
            Thread watcher = new Thread(() -> {
                int exit = -1;
                try { exit = child.waitFor(); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
                boolean wasCurrentProcess = process == child;
                if (wasCurrentProcess) {
                    process = null;
                    running = false;
                    appendLog("API_HUB_ASTRBOT_EXIT exit=" + exit);
                    stopForeground(true);
                    stopSelf();
                } else {
                    appendLog("AstrBot 旧进程 watcher 已退出，不影响当前服务状态，exit=" + exit);
                }
            }, "api-hub-astrbot-watch");
            watcher.setDaemon(true);
            watcher.start();
            return START_NOT_STICKY;
        } catch (Exception error) {
            running = false;
            appendLog("启动失败：" + error.getMessage());
            stopForeground(true);
            stopSelf();
            return START_NOT_STICKY;
        }
    }


    private void installAstrBot() {
        if (running || installing) {
            appendLog("拒绝重复安装：AstrBot 已运行或正在安装");
            stopForeground(true);
            stopSelf();
            return;
        }
        installing = true;
        cancelRequested = false;
        try {
            File files = getFilesDir();
            StatFs storage = new StatFs(files.getAbsolutePath());
            if (storage.getAvailableBytes() < 1536L * 1024L * 1024L) throw new IOException("可用空间不足，安装 AstrBot 建议至少预留 1.5 GB");
            File rootfs = new File(files, "usr/var/lib/proot-distro/installed-rootfs/ubuntu");
            File nativeDir = ensureProotRuntimeAssets();
            File proot = new File(nativeDir, "libapi_hub_proot.so");
            File loader = new File(nativeDir, "libapi_hub_proot_loader.so");
            if (!new File(rootfs, "bin/bash").isFile()) throw new IOException("请先安装 Ubuntu 运行环境");
            File temp = new File(files, "usr/tmp");
            if (!temp.exists() && !temp.mkdirs()) throw new IOException("无法创建 PRoot 临时目录");
            File log = new File(files, "astrbot-runtime.log");
            String command = "set -e; export PATH=/root/.local/bin:$PATH; "
                + "apt-get update; apt-get install -y ca-certificates curl git python3; "
                + "if [ ! -x /root/.local/bin/uv ]; then curl -LsSf https://astral.sh/uv/install.sh | sh; fi; "
                + "if [ ! -x /root/.local/bin/astrbot ]; then /root/.local/bin/uv tool install astrbot --python 3.12; fi; "
                + "mkdir -p /root/AstrBot; cd /root/AstrBot; "
                + "/root/.local/bin/astrbot init --yes";
            ProcessBuilder builder = new ProcessBuilder(
                proot.getAbsolutePath(), "--link2symlink", "-0", "-r", rootfs.getAbsolutePath(),
                "-b", "/dev", "-b", "/proc", "-b", "/sys",
                "-b", temp.getAbsolutePath() + ":/tmp", "-w", "/root",
                "/usr/bin/env", "-i", "HOME=/root", "TERM=xterm-256color",
                "PATH=/root/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
                "PROOT_NO_SECCOMP=1", "PROOT_TMP_DIR=/tmp", "/bin/bash", "-lc", command
            );
            builder.environment().put("LD_LIBRARY_PATH", nativeDir.getAbsolutePath());
            builder.environment().put("PROOT_LOADER", loader.getAbsolutePath());
            builder.environment().put("PROOT_NO_SECCOMP", "1");
            builder.environment().put("PROOT_TMP_DIR", temp.getAbsolutePath());
            builder.redirectErrorStream(true);
            builder.redirectOutput(ProcessBuilder.Redirect.appendTo(log));
            Process child = builder.start();
            process = child;
            Thread watcher = new Thread(() -> {
                int exit = -1;
                try { exit = child.waitFor(); } catch (InterruptedException error) { Thread.currentThread().interrupt(); }
                if (process == child) process = null;
                installing = false;
                appendLog("AstrBot 安装进程退出，exit=" + exit);
                stopForeground(true);
                stopSelf();
            }, "api-hub-astrbot-installer");
            watcher.setDaemon(true);
            watcher.start();
        } catch (Exception error) {
            installing = false;
            appendLog("AstrBot 安装失败：" + error.getMessage());
            stopForeground(true);
            stopSelf();
        }
    }

    private File ensureProotRuntimeAssets() throws Exception {
        File root = new File(getFilesDir(), "proot-runtime");
        File manifestFile = new File(root, "manifest.json");
        if (!root.exists() && !root.mkdirs()) throw new IOException("无法创建 PRoot 运行目录");
        File stagedManifest = new File(root, "manifest.json.part");
        AssetManager assets = getAssets();
        try (InputStream input = assets.open("proot-arm64/manifest.json");
             FileOutputStream output = new FileOutputStream(stagedManifest)) {
            byte[] buffer = new byte[32768];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            output.getFD().sync();
        }
        if (!manifestFile.isFile() || !sha256(manifestFile).equals(sha256(stagedManifest))) {
            if (manifestFile.exists() && !manifestFile.delete()) throw new IOException("无法更新 PRoot 运行包清单");
            if (!stagedManifest.renameTo(manifestFile)) throw new IOException("无法提交 PRoot 运行包清单");
        } else stagedManifest.delete();
        String manifestText;
        try (InputStream input = new java.io.FileInputStream(manifestFile)) {
            java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream();
            byte[] buffer = new byte[32768];
            int count;
            while ((count = input.read(buffer)) != -1) bytes.write(buffer, 0, count);
            manifestText = bytes.toString("UTF-8");
        }
        JSONObject manifest = new JSONObject(manifestText);
        if (!"api-hub-proot-runtime-v1".equals(manifest.optString("format"))
                || !"aarch64".equals(manifest.optString("architecture"))) {
            throw new IOException("PRoot 运行包清单格式或架构不匹配");
        }
        JSONObject files = manifest.getJSONObject("files");
        File nativeRoot = new File(getApplicationInfo().nativeLibraryDir);
        if (!nativeRoot.isDirectory()) throw new IOException("Android 原生库目录不可用");
        java.util.Iterator<String> names = files.keys();
        while (names.hasNext()) {
            String relative = names.next();
            if (relative.startsWith("/") || relative.contains("..") || relative.contains("\\")) {
                throw new IOException("PRoot 运行包包含非法路径");
            }
            String nativeName;
            if ("proot".equals(relative)) nativeName = "libapi_hub_proot.so";
            else if ("loader".equals(relative)) nativeName = "libapi_hub_proot_loader.so";
            else if (relative.startsWith("lib/")) nativeName = relative.substring(4);
            else throw new IOException("PRoot 运行包包含未知文件：" + relative);
            File installed = new File(nativeRoot, nativeName);
            String expected = files.getString(relative);
            if (!installed.isFile() || !expected.equals(sha256(installed))) {
                throw new IOException("APK 原生 PRoot 文件缺失或校验失败：" + nativeName);
            }
            if (!installed.canExecute()) throw new IOException("Android 原生 PRoot 文件不可执行：" + nativeName);
        }
        File proot = new File(nativeRoot, "libapi_hub_proot.so");
        File loader = new File(nativeRoot, "libapi_hub_proot_loader.so");
        if (!proot.isFile() || !loader.isFile()) throw new IOException("APK 未打包 PRoot 原生执行文件");
        return nativeRoot;
    }

    private String sha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream input = new java.io.FileInputStream(file)) {
            byte[] buffer = new byte[65536];
            int count;
            while ((count = input.read(buffer)) != -1) digest.update(buffer, 0, count);
        }
        StringBuilder value = new StringBuilder();
        for (byte item : digest.digest()) value.append(String.format(java.util.Locale.ROOT, "%02x", item & 0xff));
        return value.toString();
    }

    private Notification notification(String message) {
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent pending = PendingIntent.getActivity(this, 0, open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        return builder.setContentTitle("API Hub · AstrBot").setContentText(message)
            .setSmallIcon(android.R.drawable.stat_notify_sync).setContentIntent(pending)
            .setOngoing(true).build();
    }

    private void rotateLog(File log) {
        if (log.isFile() && log.length() > 8L * 1024L * 1024L) {
            File previous = new File(log.getAbsolutePath() + ".1");
            previous.delete();
            log.renameTo(previous);
        }
    }

    private void appendLog(String line) {
        try (FileOutputStream out = new FileOutputStream(new File(getFilesDir(), "astrbot-runtime.log"), true)) {
            out.write((System.currentTimeMillis() + " " + line + "\n").getBytes(java.nio.charset.StandardCharsets.UTF_8));
        } catch (IOException ignored) {}
    }

    private Integer processId(Process child) {
        try {
            Object value = Process.class.getMethod("pid").invoke(child);
            return value instanceof Long ? ((Long)value).intValue()
                : value instanceof Integer ? (Integer)value : null;
        } catch (Exception ignored) {
            return null;
        }
    }

    private void stopOwnedProcess(Process child) {
        if (child == null) return;
        try {
            Integer pid = processId(child);
            if (pid != null && pid > 0 && child.isAlive()) {
                // PRoot may ignore TERM; SIGQUIT asks its event loop to kill
                // traced guest processes before the supervisor exits.
                try {
                    android.os.Process.sendSignal(pid, 3); // SIGQUIT
                    if (child.waitFor(3, TimeUnit.SECONDS)) return;
                    appendLog("PRoot 未在 SIGQUIT 后退出，继续执行兜底停止");
                } catch (Exception signalError) {
                    appendLog("PRoot SIGQUIT 失败，使用兜底停止：" + signalError.getMessage());
                }
            }
            child.destroy();
            if (!child.waitFor(3, TimeUnit.SECONDS)) {
                child.destroyForcibly();
                if (!child.waitFor(2, TimeUnit.SECONDS)) {
                    appendLog("PRoot 主进程仍未退出；系统回收将继续处理");
                }
            }
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            child.destroyForcibly();
        } catch (Exception error) {
            appendLog("停止 PRoot 异常：" + error.getMessage());
            try { child.destroyForcibly(); } catch (Exception ignored) {}
        }
    }

    private void stopProcess() {
        cancelRequested = true;
        Process old = process;
        process = null;
        running = false;
        boolean wasInstalling = installing;
        stopOwnedProcess(old);
        if (!wasInstalling) installing = false;
    }

    private void stopRuntime() { stopProcess(); stopForeground(true); }
    @Override public void onDestroy() { stopRuntime(); super.onDestroy(); }
    @Override public IBinder onBind(Intent intent) { return null; }
}
