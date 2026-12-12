package com.apihub.client;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;
import android.os.StatFs;
import android.content.res.AssetManager;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/** User-started ARM64 Ubuntu desktop and original Linux QQ supervisor. */
public final class LinuxDesktopRuntimeService extends Service {
    public static final String ACTION_INSTALL = "com.apihub.client.action.INSTALL_LINUX_DESKTOP";
    public static final String ACTION_START_DESKTOP = "com.apihub.client.action.START_LINUX_DESKTOP";
    public static final String ACTION_START_QQ = "com.apihub.client.action.START_LINUX_QQ";
    public static final String ACTION_STOP = "com.apihub.client.action.STOP_LINUX_DESKTOP";
    private static final String CHANNEL = "api_hub_linux_desktop";
    private static final int NOTIFICATION_ID = 6081;
    private static final String QQ_URL = "https://qqdl.gtimg.cn/qqfile/QQNT/9.9.36/beta/9ee04bef/linuxqq_3.2.34-53644_arm64.deb";
    private static final String QQ_SHA256 = "181b895cb573548e396e54bb0548cca92ffdc1b1a4b018fa4551bb062385fdca";
    private static final long QQ_BYTES = 207538924L;
    private static volatile boolean installing;
    private static volatile boolean desktopRunning;
    private static volatile boolean qqRunning;
    private Process desktopProcess;
    private Process qqProcess;

    public static boolean isInstalling() { return installing; }
    public static boolean isDesktopRunning() { return desktopRunning; }
    public static boolean isQQRunning() { return qqRunning; }

    @Override public void onCreate() {
        super.onCreate();
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "Linux QQ 桌面", NotificationManager.IMPORTANCE_LOW);
            channel.setShowBadge(false);
            ((NotificationManager)getSystemService(NOTIFICATION_SERVICE)).createNotificationChannel(channel);
        }
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? ACTION_START_DESKTOP : intent.getAction();
        if (ACTION_STOP.equals(action)) {
            stopChildren();
            stopForeground(true);
            stopSelf();
            return START_NOT_STICKY;
        }
        startForeground(NOTIFICATION_ID, notification("正在准备 Linux QQ 桌面…"));
        if (ACTION_INSTALL.equals(action)) install();
        else if (ACTION_START_QQ.equals(action)) startQQ();
        else if (ACTION_START_DESKTOP.equals(action)) startDesktop();
        else { stopForeground(true); stopSelf(); }
        return START_NOT_STICKY;
    }

    private Notification notification(String text) {
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent pending = launch == null ? null : PendingIntent.getActivity(this, 6081, launch,
            Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        builder.setSmallIcon(getApplicationInfo().icon).setContentTitle("API Hub · Linux QQ").setContentText(text).setOngoing(true);
        if (pending != null) builder.setContentIntent(pending);
        return builder.build();
    }

    private File rootfs() { return new File(getFilesDir(), "usr/var/lib/proot-distro/installed-rootfs/ubuntu"); }
    private File nativeDir() { return new File(getApplicationInfo().nativeLibraryDir); }
    private File tempDir() throws IOException {
        File f = new File(getFilesDir(), "usr/tmp");
        if (!f.exists() && !f.mkdirs()) throw new IOException("无法创建 PRoot 临时目录");
        return f;
    }
    private ProcessBuilder guest(String command) throws Exception {
        File root = rootfs(), nativeRoot = nativeDir();
        File proot = new File(nativeRoot, "libapi_hub_proot.so"), loader = new File(nativeRoot, "libapi_hub_proot_loader.so");
        if (!new File(root, "bin/bash").isFile() || !proot.canExecute() || !loader.canExecute())
            throw new IOException("请先完成 Ubuntu 与 PRoot 初始化");
        File downloads = new File(getFilesDir(), "downloads");
        if (!downloads.exists() && !downloads.mkdirs()) throw new IOException("无法创建下载目录");
        ProcessBuilder b = new ProcessBuilder(proot.getAbsolutePath(), "--link2symlink", "-0", "-r", root.getAbsolutePath(),
            "-b", "/dev", "-b", "/proc", "-b", "/sys", "-b", tempDir().getAbsolutePath() + ":/tmp",
            "-b", downloads.getAbsolutePath() + ":/downloads", "-w", "/root",
            "/usr/bin/env", "-i", "HOME=/root", "TERM=xterm-256color",
            "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
            "PROOT_NO_SECCOMP=1", "PROOT_TMP_DIR=/tmp", "/bin/bash", "-lc", command);
        b.environment().put("LD_LIBRARY_PATH", nativeRoot.getAbsolutePath());
        b.environment().put("PROOT_LOADER", loader.getAbsolutePath());
        b.environment().put("PROOT_NO_SECCOMP", "1");
        b.environment().put("PROOT_TMP_DIR", tempDir().getAbsolutePath());
        b.redirectErrorStream(true);
        return b;
    }

    private void install() {
        if (installing) { append("安装任务已经在运行，忽略重复请求"); return; }
        installing = true;
        new Thread(() -> {
            try {
                File root = rootfs();
                if (!new File(root, "bin/bash").isFile()) throw new IOException("Ubuntu 尚未安装");
                StatFs storage = new StatFs(getFilesDir().getAbsolutePath());
                if (storage.getAvailableBytes() < 1200L * 1024L * 1024L)
                    throw new IOException("可用空间不足；安装 Linux QQ 与桌面依赖前至少预留约 1.2 GB。");
                File downloads = new File(getFilesDir(), "downloads");
                if (!downloads.exists() && !downloads.mkdirs()) throw new IOException("无法创建下载目录");
                File deb = new File(downloads, "linuxqq_3.2.34-53644_arm64.deb");
                if (!deb.isFile() || deb.length() != QQ_BYTES || !QQ_SHA256.equals(sha256(deb))) {
                    if (deb.exists() && !deb.delete()) throw new IOException("无法清理不完整的 QQ 安装包");
                    download(deb);
                }
                if (!QQ_SHA256.equals(sha256(deb))) throw new IOException("Linux QQ SHA-256 校验失败");
                File log = new File(getFilesDir(), "linux-desktop.log");
                installCompatAssets();
                ProcessBuilder b = guest("set -e; export DEBIAN_FRONTEND=noninteractive; "
                    + "apt-get -o Acquire::ForceIPv4=true -o Acquire::Retries=2 update; "
                    + "apt-get -o Acquire::ForceIPv4=true install -y --no-install-recommends "
                    + "xvfb xauth fluxbox x11vnc novnc websockify dbus-x11 x11-utils build-essential python3; "
                    + "dpkg -i /downloads/linuxqq_3.2.34-53644_arm64.deb || "
                    + "apt-get -o Acquire::ForceIPv4=true install -f -y; "
                    + "gcc -shared -fPIC -O2 -o /manager/extensions/desktop/libguest-compat.so /manager/extensions/desktop/guest_compat.c -ldl; "
                    + "chmod 755 /manager/extensions/desktop/guest-compat; test -x /opt/QQ/qq");
                b.redirectOutput(ProcessBuilder.Redirect.appendTo(log));
                Process p = b.start();
                int code = p.waitFor();
                if (code != 0) throw new IOException("桌面与 QQ 安装失败，退出码 " + code + "；查看本机日志");
                ((NotificationManager)getSystemService(NOTIFICATION_SERVICE)).notify(NOTIFICATION_ID, notification("Linux 桌面与 QQ 已安装"));
            } catch (Exception e) { append("安装失败：" + e.getMessage()); }
            finally { installing = false; stopForeground(true); stopSelf(); }
        }, "api-hub-linux-desktop-install").start();
    }

    private void installCompatAssets() throws Exception {
        File base = new File(rootfs(), "manager/extensions/desktop");
        if (!base.exists() && !base.mkdirs()) throw new IOException("无法创建 Linux 桌面兼容目录");
        AssetManager assets = getAssets();
        String[] names = {"guest_compat.c", "guest-compat", "proc_locks.py"};
        for (String name : names) {
            File target = new File(base, name);
            File staged = new File(base, name + ".part");
            try (InputStream in = assets.open("desktop/" + name); FileOutputStream out = new FileOutputStream(staged)) {
                byte[] buffer = new byte[32768]; int count;
                while ((count = in.read(buffer)) != -1) out.write(buffer, 0, count);
                out.getFD().sync();
            }
            if (target.exists() && !target.delete()) throw new IOException("无法更新桌面兼容文件：" + name);
            if (!staged.renameTo(target)) throw new IOException("无法安装桌面兼容文件：" + name);
        }
    }

    private void download(File target) throws Exception {
        HttpURLConnection c = (HttpURLConnection)new URL(QQ_URL).openConnection();
        c.setConnectTimeout(20000); c.setReadTimeout(30000); c.setInstanceFollowRedirects(true);
        c.setRequestProperty("User-Agent", "API-Hub-Android");
        try {
            int status = c.getResponseCode();
            if (status < 200 || status >= 300) throw new IOException("腾讯 Linux QQ 下载返回 HTTP " + status);
            try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(target)) {
                byte[] buf = new byte[65536]; long count = 0; int n;
                while ((n = in.read(buf)) != -1) { out.write(buf, 0, n); count += n; }
                out.getFD().sync();
                if (count != QQ_BYTES) throw new IOException("Linux QQ 下载大小不匹配：" + count);
            }
        } finally { c.disconnect(); }
    }

    private void startDesktop() {
        if (desktopRunning && desktopProcess != null && desktopProcess.isAlive()) { append("Linux 桌面已经运行"); return; }
        try {
            String cmd = "set -e; export DISPLAY=:20; mkdir -p /root/.fluxbox; "
                + "Xvfb :20 -screen 0 720x900x24 -nolisten tcp -extension MIT-SHM >/root/xvfb.log 2>&1 & xv=$!; "
                + "trap 'kill $xv $fb $vnc $web 2>/dev/null || true' EXIT INT TERM; "
                + "for i in $(seq 1 60); do xdpyinfo -display :20 >/dev/null 2>&1 && break; sleep .25; done; "
                + "xdpyinfo -display :20 >/dev/null; fluxbox >/root/fluxbox.log 2>&1 & fb=$!; "
                + "x11vnc -display :20 -listen 127.0.0.1 -localhost -noipv6 -noshm -nopw -rfbport 5920 -forever -shared >/root/x11vnc.log 2>&1 & vnc=$!; "
                + "websockify --web=/usr/share/novnc 127.0.0.1:6081 127.0.0.1:5920 >/root/novnc.log 2>&1 & web=$!; "
                + "echo DESKTOP_READY; wait -n $fb $vnc $web";
            desktopProcess = guest(cmd).start();
            desktopRunning = true;
            watch(desktopProcess, true);
            append("Linux 桌面启动中，noVNC 端口 6081");
        } catch (Exception e) { desktopRunning = false; append("桌面启动失败：" + e.getMessage()); if (!qqRunning) { stopForeground(true); stopSelf(); } }
    }

    private void startQQ() {
        if (qqRunning && qqProcess != null && qqProcess.isAlive()) { append("Linux QQ 已经运行"); return; }
        try {
            String cmd = "set -e; test -x /opt/QQ/qq; mkdir -p /root/qq-home/.config /root/qq-home/.local/share /root/qq-home/.cache /root/qq-runtime; chmod 700 /root/qq-runtime; "
                + "export DISPLAY=:20 HOME=/root/qq-home XDG_CONFIG_HOME=/root/qq-home/.config XDG_DATA_HOME=/root/qq-home/.local/share XDG_CACHE_HOME=/root/qq-home/.cache XDG_RUNTIME_DIR=/root/qq-runtime; "
                + "xdpyinfo -display :20 >/dev/null; cd /opt/QQ; "
                + "if [ -f /manager/extensions/desktop/compat-profile.json ]; then "
                + "echo '检测到用户已配置的兼容启动授权文件，将按该配置启动 QQ'; "
                + "exec dbus-run-session -- /usr/bin/python3 /manager/extensions/desktop/guest-compat --profile ./qq --no-sandbox --disable-gpu --disable-dev-shm-usage --in-process-gpu --disable-gpu-compositing --disable-features=Vulkan; "
                + "else echo '未检测到用户配置的协议兼容启动文件；仅启动原版 QQ，不会加载第三方协议组件'; "
                + "exec dbus-run-session -- /usr/bin/python3 /manager/extensions/desktop/guest-compat ./qq --no-sandbox --disable-gpu --disable-dev-shm-usage --in-process-gpu --disable-gpu-compositing --disable-features=Vulkan; fi";
            qqProcess = guest(cmd).start();
            qqRunning = true;
            watch(qqProcess, false);
            append("原版 Linux QQ 已启动，等待扫码登录");
        } catch (Exception e) { qqRunning = false; append("QQ 启动失败：" + e.getMessage()); if (!desktopRunning) { stopForeground(true); stopSelf(); } }
    }

    private void watch(Process child, boolean desktop) {
        Thread t = new Thread(() -> {
            int code = -1;
            try { code = child.waitFor(); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            if (desktop && desktopProcess == child) { desktopProcess = null; desktopRunning = false; }
            if (!desktop && qqProcess == child) { qqProcess = null; qqRunning = false; }
            append((desktop ? "桌面" : "QQ") + "进程退出，exit=" + code);
            if (!desktopRunning && !qqRunning && !installing) { stopForeground(true); stopSelf(); }
        }, desktop ? "api-hub-desktop-watch" : "api-hub-qq-watch");
        t.setDaemon(true); t.start();
    }

    private Integer processId(Process child) {
        // Process.pid() is not available on every Android API level supported by
        // this runtime. Resolve it reflectively and fall back safely when absent.
        try {
            Object value = Process.class.getMethod("pid").invoke(child);
            return value instanceof Long ? ((Long)value).intValue()
                : value instanceof Integer ? (Integer)value : null;
        } catch (Exception ignored) {
            return null;
        }
    }

    private void stopOwnedProcess(Process child, String label) {
        if (child == null) return;
        try {
            Integer pid = processId(child);
            if (pid != null && pid > 0 && child.isAlive()) {
                // PRoot's event loop may ignore SIGTERM. SIGQUIT is its
                // documented teardown signal: it kills traced guest processes
                // before PRoot exits, avoiding orphaned QQ/X11 descendants.
                try {
                    android.os.Process.sendSignal(pid, 3); // SIGQUIT
                    if (child.waitFor(3, java.util.concurrent.TimeUnit.SECONDS)) return;
                    append(label + "收到 SIGQUIT 后仍未退出，继续执行兜底停止");
                } catch (Exception signalError) {
                    append(label + "发送 PRoot SIGQUIT 失败，使用普通停止流程：" + signalError.getMessage());
                }
            }
            child.destroy();
            if (!child.waitFor(3, java.util.concurrent.TimeUnit.SECONDS)) {
                append(label + "主进程未响应 TERM，升级为强制终止");
                child.destroyForcibly();
                if (!child.waitFor(2, java.util.concurrent.TimeUnit.SECONDS)) {
                    append(label + "主进程仍未退出；系统回收将继续处理");
                }
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            child.destroyForcibly();
        } catch (Exception error) {
            append(label + "停止异常：" + error.getMessage());
            try { child.destroyForcibly(); } catch (Exception ignored) {}
        }
    }

    private synchronized void stopChildren() {
        Process q = qqProcess, d = desktopProcess;
        qqProcess = null; desktopProcess = null; qqRunning = false; desktopRunning = false;
        // Stop the QQ client first so it can release its X11/DBus resources
        // before the desktop server is torn down.
        stopOwnedProcess(q, "Linux QQ");
        stopOwnedProcess(d, "Linux 桌面");
        append("Linux QQ 与桌面停止流程已执行");
    }

    private String sha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new java.io.FileInputStream(file)) {
            byte[] buf = new byte[65536]; int n;
            while ((n = in.read(buf)) != -1) digest.update(buf, 0, n);
        }
        StringBuilder out = new StringBuilder();
        for (byte b : digest.digest()) out.append(String.format(java.util.Locale.ROOT, "%02x", b & 255));
        return out.toString();
    }
    private void append(String line) {
        try (FileOutputStream out = new FileOutputStream(new File(getFilesDir(), "linux-desktop.log"), true)) {
            out.write((line + "\n").getBytes("UTF-8"));
        } catch (Exception ignored) {}
    }
    @Override public void onDestroy() { stopChildren(); super.onDestroy(); }
    @Override public IBinder onBind(Intent intent) { return null; }
}
