package com.apihub.client;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;

import java.util.concurrent.atomic.AtomicBoolean;

/** Owns the phone-local OpenAI-compatible API server while it is enabled. */
public final class ApiGatewayService extends Service {
    public static final String ACTION_START = "com.apihub.client.action.START_API";
    public static final String ACTION_STOP = "com.apihub.client.action.STOP_API";
    public static final String EXTRA_API_KEY = "api_key";
    public static final int PORT = 3456;

    private static final String CHANNEL_ID = "api_hub_local_gateway";
    private static final int NOTIFICATION_ID = 3456;
    private static final AtomicBoolean RUNNING = new AtomicBoolean(false);

    private ApiGatewayServer server;

    public static boolean isRunning() { return RUNNING.get(); }

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopGateway();
            stopSelf();
            return START_NOT_STICKY;
        }

        String key = intent == null ? null : intent.getStringExtra(EXTRA_API_KEY);
        if (key == null || key.isEmpty()) {
            try { key = ApiKeyStore.getOrCreate(this); }
            catch (Exception error) {
                stopSelf();
                return START_NOT_STICKY;
            }
        }

        startForeground(NOTIFICATION_ID, buildNotification("正在启动本机 API 服务…"));
        ProviderSessionWebView session = ProviderSessionPlugin.getActiveSession();
        if (session == null || !session.isProviderPageReady()) {
            stopGateway();
            stopSelf();
            return START_NOT_STICKY;
        }

        try {
            stopServerOnly();
            boolean lanAccess = getSharedPreferences("api_hub", MODE_PRIVATE).getBoolean("lan_access", false);
            String bindHost = lanAccess ? "0.0.0.0" : "127.0.0.1";
            server = new ApiGatewayServer(bindHost, PORT, key, session);
            server.start(5000, false);
            RUNNING.set(true);
            NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            manager.notify(NOTIFICATION_ID, buildNotification(lanAccess
                ? "API 已运行 · 局域网访问已开启 · 端口 " + PORT
                : "本机 API 已运行 · 127.0.0.1:" + PORT));
        } catch (Exception error) {
            stopGateway();
            stopSelf();
            return START_NOT_STICKY;
        }
        return START_STICKY;
    }

    private void stopServerOnly() {
        if (server != null) {
            try { server.stop(); } catch (Exception ignored) {}
            server = null;
        }
        RUNNING.set(false);
    }

    private void stopGateway() {
        stopServerOnly();
        stopForeground(true);
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "API Hub 本机服务", NotificationManager.IMPORTANCE_LOW);
            channel.setShowBadge(false);
            channel.setDescription("API Hub 本机 OpenAI 兼容接口运行状态");
            NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            manager.createNotificationChannel(channel);
        }
    }

    private Notification buildNotification(String message) {
        Intent open = new Intent(this, MainActivity.class);
        PendingIntent pending = PendingIntent.getActivity(this, 0, open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, CHANNEL_ID)
            : new Notification.Builder(this);
        return builder
            .setContentTitle("API Hub")
            .setContentText(message)
            .setSmallIcon(android.R.drawable.stat_sys_upload_done)
            .setContentIntent(pending)
            .setOngoing(true)
            .build();
    }

    @Override
    public void onDestroy() {
        stopGateway();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
