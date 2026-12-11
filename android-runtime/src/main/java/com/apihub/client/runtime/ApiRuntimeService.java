package com.apihub.client.runtime;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;

public final class ApiRuntimeService extends Service {
    private static final String CHANNEL = "api_hub_local_api";
    private LocalApiServer server;
    private static volatile boolean running;

    public static boolean isRunning() { return running; }

    @Override public void onCreate() {
        super.onCreate();
        server = new LocalApiServer(this);
        createChannel();
        Notification.Builder notificationBuilder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, CHANNEL)
            : new Notification.Builder(this);
        Notification notification = notificationBuilder
            .setContentTitle("API Hub 本机服务")
            .setContentText("本机 API 运行时正在运行（127.0.0.1:4010）")
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setOngoing(true)
            .build();
        startForeground(4010, notification);
        try { server.start(); running = true; }
        catch (Exception error) {
            android.util.Log.e("ApiHubRuntime", "Could not start local API server", error);
            running = false;
            stopSelf();
        }
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        return START_STICKY;
    }

    @Override public void onDestroy() {
        running = false;
        if (server != null) server.stop();
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, "API Hub 本机 API", NotificationManager.IMPORTANCE_LOW);
            channel.setDescription("保持手机本机 API 网关运行");
            getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }
    }
}
