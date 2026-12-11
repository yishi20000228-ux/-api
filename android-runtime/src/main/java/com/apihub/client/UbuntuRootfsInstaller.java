package com.apihub.client;

import android.content.Context;
import android.os.StatFs;
import android.system.Os;

import org.apache.commons.compress.archivers.tar.TarArchiveEntry;
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream;
import org.tukaani.xz.XZInputStream;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;

/** Downloads and atomically installs the official ARM64 Ubuntu Noble PRoot-Distro rootfs. */
public final class UbuntuRootfsInstaller {
    private static final String URL_VALUE = "https://github.com/termux/proot-distro/releases/download/v4.18.0/ubuntu-noble-aarch64-pd-v4.18.0.tar.xz";
    private static final String SHA256 = "91acaa786b8e2fbba56a9fd0f8a1188cee482b5c7baeed707b29ddaa9a294daa";
    private static final long ARCHIVE_BYTES = 64133552L;

    private UbuntuRootfsInstaller() {}

    public static synchronized File install(Context context) throws Exception {
        File base = new File(context.getFilesDir(), "usr/var/lib/proot-distro/installed-rootfs");
        File target = new File(base, "ubuntu");
        if (new File(target, "bin/bash").isFile() && new File(target, "usr/bin/env").isFile()) return target;
        if (!base.exists() && !base.mkdirs()) throw new IOException("无法创建 Ubuntu 安装目录");
        StatFs storage = new StatFs(context.getFilesDir().getAbsolutePath());
        if (storage.getAvailableBytes() < 700L * 1024L * 1024L) throw new IOException("可用空间不足，Ubuntu 安装至少需要约 700 MB 空间");
        File downloadDir = new File(context.getFilesDir(), "downloads");
        if (!downloadDir.exists() && !downloadDir.mkdirs()) throw new IOException("无法创建下载目录");
        File archive = new File(downloadDir, "ubuntu-noble-aarch64-pd-v4.18.0.tar.xz");
        download(archive);
        if (!SHA256.equals(sha256(archive))) {
            archive.delete();
            throw new IOException("Ubuntu rootfs SHA-256 校验失败，已拒绝安装");
        }

        File stage = new File(base, ".ubuntu-stage");
        deleteTree(stage);
        if (!stage.mkdirs()) throw new IOException("无法创建 Ubuntu 临时安装目录");
        try {
            extract(archive, stage);
            if (!new File(stage, "bin/bash").isFile() || !new File(stage, "usr/bin/env").isFile()) {
                throw new IOException("Ubuntu rootfs 解压后缺少必要系统文件");
            }
            File backup = new File(base, ".ubuntu-previous");
            deleteTree(backup);
            if (target.exists() && !target.renameTo(backup)) throw new IOException("无法安全备份旧 Ubuntu 环境");
            if (!stage.renameTo(target)) {
                if (backup.exists()) backup.renameTo(target);
                throw new IOException("无法提交 Ubuntu 环境");
            }
            deleteTree(backup);
            archive.delete();
            return target;
        } catch (Exception error) {
            deleteTree(stage);
            throw error;
        }
    }

    private static void download(File target) throws Exception {
        if (target.isFile() && target.length() == ARCHIVE_BYTES && SHA256.equals(sha256(target))) return;
        target.delete();
        HttpURLConnection connection = (HttpURLConnection) new URL(URL_VALUE).openConnection();
        connection.setConnectTimeout(20000);
        connection.setReadTimeout(60000);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("User-Agent", "API-Hub-Android/1.0");
        try {
            int status = connection.getResponseCode();
            if (status != 200) throw new IOException("Ubuntu 下载失败，HTTP " + status);
            try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(target)) {
                byte[] buffer = new byte[65536];
                int count;
                long total = 0;
                while ((count = input.read(buffer)) != -1) {
                    total += count;
                    if (total > ARCHIVE_BYTES) throw new IOException("Ubuntu 下载文件大小超过预期");
                    output.write(buffer, 0, count);
                }
                output.getFD().sync();
                if (total != ARCHIVE_BYTES) throw new IOException("Ubuntu 下载不完整：" + total + "/" + ARCHIVE_BYTES);
            }
        } catch (Exception error) {
            target.delete();
            throw error;
        } finally { connection.disconnect(); }
    }

    private static void extract(File archive, File root) throws Exception {
        symlinkOriginalTargets.clear();
        java.util.Map<String, String> symlinks = new java.util.LinkedHashMap<>();
        java.util.Map<String, String> hardlinks = new java.util.LinkedHashMap<>();
        try (InputStream file = new FileInputStream(archive);
             XZInputStream xz = new XZInputStream(file);
             TarArchiveInputStream tar = new TarArchiveInputStream(xz)) {
            TarArchiveEntry entry;
            byte[] buffer = new byte[65536];
            while ((entry = tar.getNextTarEntry()) != null) {
                String name = normalizeArchiveName(entry.getName());
                if (name.isEmpty()) continue;
                if (entry.isSymbolicLink()) {
                    String link = entry.getLinkName();
                    if (link == null || link.isEmpty()) throw new IOException("Ubuntu 压缩包包含空符号链接");
                    symlinks.put(name, normalizeLinkTarget(name, link));
                    continue;
                }
                if (entry.isLink()) {
                    String link = entry.getLinkName();
                    if (link == null || link.isEmpty()) throw new IOException("Ubuntu 压缩包包含空硬链接");
                    hardlinks.put(name, normalizeArchiveName(link));
                    continue;
                }
                String actualName = remapThroughSymlinks(name, symlinks);
                File output = new File(root, actualName);
                File parent = output.getParentFile();
                if (parent != null && !parent.exists() && !parent.mkdirs()) throw new IOException("无法创建 Ubuntu 目录");
                if (entry.isDirectory()) {
                    if (!output.exists() && !output.mkdirs()) throw new IOException("无法创建 Ubuntu 目录：" + actualName);
                } else if (entry.isFile()) {
                    try (FileOutputStream stream = new FileOutputStream(output)) {
                        int count;
                        while ((count = tar.read(buffer)) != -1) stream.write(buffer, 0, count);
                    }
                    try { Os.chmod(output.getAbsolutePath(), entry.getMode() & 0777); } catch (Exception ignored) {}
                }
            }
        }
        // Create links only after regular files have been extracted. This prevents
        // archive symlinks such as /lib -> /usr/lib from redirecting host writes.
        for (java.util.Map.Entry<String, String> item : symlinks.entrySet()) {
            String name = item.getKey();
            String parent = parentOf(name);
            String actualParent = parent.isEmpty() ? "" : remapThroughSymlinks(parent, symlinks);
            String actualName = actualParent.isEmpty() ? leafOf(name) : actualParent + "/" + leafOf(name);
            File link = new File(root, actualName);
            File directory = link.getParentFile();
            if (directory != null && !directory.exists() && !directory.mkdirs()) throw new IOException("无法创建 Ubuntu 符号链接目录");
            boolean pathExists = false;
            try { Os.lstat(link.getAbsolutePath()); pathExists = true; } catch (Exception ignored) {}
            if (pathExists) throw new IOException("Ubuntu 符号链接路径已存在：" + name);
            String originalTarget = symlinkOriginalTargets.get(name);
            Os.symlink(originalTarget, link.getAbsolutePath());
        }
        for (java.util.Map.Entry<String, String> item : hardlinks.entrySet()) {
            String name = item.getKey();
            String actualName = remapThroughSymlinks(name, symlinks);
            String actualTarget = remapThroughSymlinks(item.getValue(), symlinks);
            File link = new File(root, actualName);
            File target = new File(root, actualTarget);
            File parent = link.getParentFile();
            if (parent != null && !parent.exists() && !parent.mkdirs()) throw new IOException("无法创建 Ubuntu 硬链接目录");
            if (!target.isFile()) throw new IOException("Ubuntu 硬链接目标不存在：" + item.getValue());
            Os.link(target.getAbsolutePath(), link.getAbsolutePath());
        }
    }

    private static final java.util.Map<String, String> symlinkOriginalTargets = new java.util.LinkedHashMap<>();

    private static String normalizeArchiveName(String raw) throws IOException {
        String name = raw.replace('\\', '/');
        while (name.startsWith("./")) name = name.substring(2);
        if (name.equals("ubuntu-noble-aarch64")) return "";
        if (name.startsWith("ubuntu-noble-aarch64/")) name = name.substring("ubuntu-noble-aarch64/".length());
        if (name.startsWith("/") || name.matches("^[A-Za-z]:.*")) throw new IOException("Ubuntu 压缩包包含绝对路径");
        java.util.ArrayDeque<String> parts = new java.util.ArrayDeque<>();
        for (String part : name.split("/")) {
            if (part.isEmpty() || part.equals(".")) continue;
            if (part.equals("..")) throw new IOException("Ubuntu 压缩包包含路径穿越");
            parts.addLast(part);
        }
        return joinParts(parts);
    }

    private static String normalizeLinkTarget(String name, String target) throws IOException {
        String combined = target.startsWith("/") ? target.substring(1) : parentOf(name) + "/" + target;
        java.util.ArrayDeque<String> parts = new java.util.ArrayDeque<>();
        for (String part : combined.split("/")) {
            if (part.isEmpty() || part.equals(".")) continue;
            if (part.equals("..")) {
                if (parts.isEmpty()) throw new IOException("Ubuntu 符号链接越过 rootfs");
                parts.removeLast();
            } else parts.addLast(part);
        }
        symlinkOriginalTargets.put(name, target);
        return joinParts(parts);
    }

    private static String remapThroughSymlinks(String name, java.util.Map<String, String> links) throws IOException {
        String value = name;
        for (int pass = 0; pass < 16; pass++) {
            boolean changed = false;
            for (java.util.Map.Entry<String, String> link : links.entrySet()) {
                String prefix = link.getKey();
                if (value.startsWith(prefix + "/")) {
                    value = link.getValue() + value.substring(prefix.length());
                    changed = true;
                    break;
                }
            }
            if (!changed) return value;
        }
        throw new IOException("Ubuntu rootfs 符号链接循环");
    }

    private static String joinParts(java.util.ArrayDeque<String> parts) {
        StringBuilder value = new StringBuilder();
        for (String part : parts) {
            if (value.length() > 0) value.append('/');
            value.append(part);
        }
        return value.toString();
    }

    private static String parentOf(String path) {
        int slash = path.lastIndexOf('/');
        return slash < 0 ? "" : path.substring(0, slash);
    }

    private static String leafOf(String path) {
        int slash = path.lastIndexOf('/');
        return slash < 0 ? path : path.substring(slash + 1);
    }

    private static String sha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream input = new FileInputStream(file)) {
            byte[] buffer = new byte[65536];
            int count;
            while ((count = input.read(buffer)) != -1) digest.update(buffer, 0, count);
        }
        StringBuilder value = new StringBuilder();
        for (byte item : digest.digest()) value.append(String.format(Locale.ROOT, "%02x", item & 0xff));
        return value.toString();
    }

    private static void deleteTree(File file) {
        if (!file.exists()) return;
        boolean directory = false;
        try {
            android.system.StructStat stat = Os.lstat(file.getAbsolutePath());
            directory = android.system.OsConstants.S_ISDIR(stat.st_mode);
        } catch (Exception ignored) {}
        if (directory) {
            File[] children = file.listFiles();
            if (children != null) for (File child : children) deleteTree(child);
        }
        file.delete();
    }
}
