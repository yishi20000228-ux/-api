package com.apihub.client;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.concurrent.TimeUnit;

/**
 * Owns the AstrBot process inside an app-private ARM64 Ubuntu PRoot guest.
 * PRoot and the guest rootfs are provisioned separately; this service never
 * downloads or executes unverified binaries.
 */
public final class AstrBotRuntimeService extends Service {
    public static final String ACTION_START = "com.apihub.client.action.START_ASTRBOT";
    public static final String ACTION_STOP = "com.apihub.client.action.STOP_ASTRBOT";
    private static final String CHANNEL = "api_hub_astrbot_runtime";
    private static final int NOTIFICATION_ID = 6199;
    private static volatile boolean running;
    private Process process;

    public static boolean isRunning() { return running; }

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
        try {
            stopProcess();
            File files = getFilesDir();
            File rootfs = new File(files, "usr/var/lib/proot-distro/installed-rootfs/ubuntu");
            File nativeDir = new File(getApplicationInfo().nativeLibraryDir);
            File proot = new File(nativeDir, "libproot.so");
            File loader = new File(nativeDir, "libproot-loader.so");
            File bash = new File(rootfs, "bin/bash");
            File uv = new File(rootfs, "root/.local/bin/uv");
            File project = new File(rootfs, "root/AstrBot/main.py");
            if (!proot.isFile() || !proot.canExecute()) throw new IOException("缺少 Android ARM64 PRoot 可执行文件：libproot.so");
            if (!loader.isFile() || !loader.canRead()) throw new IOException("缺少 PRoot loader：libproot-loader.so");
            if (!bash.isFile() || !uv.isFile() || !project.isFile()) throw new IOException("Ubuntu/AstrBot 环境未安装完整；请先完成运行环境部署。");
            File temp = new File(files, "usr/tmp");
            if (!temp.exists() && !temp.mkdirs()) throw new IOException("无法创建 PRoot 临时目录");
            File log = new File(files, "astrbot-runtime.log");
            ProcessBuilder builder = new ProcessBuilder(
                proot.getAbsolutePath(), "--link2symlink", "-0", "-r", rootfs.getAbsolutePath(),
                "-b", "/dev", "-b", "/proc", "-b", "/sys",
                "-b", temp.getAbsolutePath() + ":/tmp", "-w", "/root",
                "/usr/bin/env", "-i", "HOME=/root", "TERM=xterm-256color",
                "PATH=/root/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
                "PROOT_NO_SECCOMP=1", "PROOT_TMP_DIR=/tmp",
                "/bin/bash", "-lc", "cd /root/AstrBot && exec /root/.local/bin/uv run --no-sync main.py"
            );
            builder.environment().put("LD_LIBRARY_PATH", nativeDir.getAbsolutePath());
            builder.environment().put("PROOT_LOADER", loader.getAbsolutePath());
            builder.environment().put("PROOT_TMP_DIR", temp.getAbsolutePath());
            builder.redirectErrorStream(true);
            builder.redirectOutput(ProcessBuilder.Redirect.appendTo(log));
            Process child = builder.start();
            process = child;
            running = true;
            ((NotificationManager)getSystemService(NOTIFICATION_SERVICE)).notify(NOTIFICATION_ID, notification("AstrBot 正在运行 · 127.0.0.1:6185"));
            Thread watcher = new Thread(() -> {
                try { child.waitFor(); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
                running = false;
                stopSelf();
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

    private void appendLog(String line) {
        try (FileOutputStream out = new FileOutputStream(new File(getFilesDir(), "astrbot-runtime.log"), true)) {
            out.write((System.currentTimeMillis() + " " + line + "\n").getBytes(java.nio.charset.StandardCharsets.UTF_8));
        } catch (IOException ignored) {}
    }

    private void stopProcess() {
        Process old = process;
        process = null;
        running = false;
        if (old != null) {
            old.destroy();
            try { if (!old.waitFor(3, TimeUnit.SECONDS)) old.destroyForcibly(); }
            catch (InterruptedException error) { Thread.currentThread().interrupt(); old.destroyForcibly(); }
        }
    }

    private void stopRuntime() { stopProcess(); stopForeground(true); }
    @Override public void onDestroy() { stopRuntime(); super.onDestroy(); }
    @Override public IBinder onBind(Intent intent) { return null; }
}
