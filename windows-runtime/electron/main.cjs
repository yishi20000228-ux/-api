"use strict";
const { app, BrowserWindow, WebContentsView, Tray, Menu, nativeImage, ipcMain, shell, dialog } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const http = require("node:http");
const { spawn } = require("node:child_process");
const { createPersonalQQManager } = require("./personal-qq-manager.cjs");

const PORT = 3456;
const BASE = `http://127.0.0.1:${PORT}`;
let mainWindow = null;
let tray = null;
let serverProcess = null;
let quitting = false;
let starting = null;
let qqView = null;
let personalQQView = null;
let personalQQViewPort = null;
const personalQQManager = createPersonalQQManager(app.getPath("userData"));

const resource = (...parts) => path.join(process.resourcesPath, ...parts);
const logFile = path.join(app.getPath("userData"), "desktop.log");
function log(message) {
  try { fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${message}\n`); } catch {}
}
function health() {
  return new Promise((resolve) => {
    const req = http.get(BASE + "/health", { timeout: 1200 }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => body += chunk);
      res.on("end", () => { try { resolve(res.statusCode === 200 ? JSON.parse(body) : null); } catch { resolve(null); } });
    });
    req.on("error", () => resolve(null));
    req.on("timeout", () => { req.destroy(); resolve(null); });
  });
}
async function waitReady() {
  for (let i = 0; i < 40; i++) {
    const data = await health();
    if (data?.runtime === "windows-local") return data;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("本机 API 服务启动超时。请查看 %LOCALAPPDATA%\\APIHub 日志。");
}
async function startServer() {
  if (starting) return starting;
  starting = (async () => {
    const current = await health();
    if (current?.runtime === "windows-local") return current;
    if (current) throw new Error("端口 3456 已被其他程序占用，API Hub 不会接管该端口。");
    const node = resource("runtime", "node.exe");
    const server = resource("api-hub", "windows-runtime", "server.mjs");
    if (!fs.existsSync(node) || !fs.existsSync(server)) throw new Error("桌面运行时文件不完整。");
    const dataDir = path.join(process.env.LOCALAPPDATA || app.getPath("userData"), "APIHub");
    fs.mkdirSync(dataDir, { recursive: true });
    const out = fs.openSync(path.join(dataDir, "server.out.log"), "a");
    const err = fs.openSync(path.join(dataDir, "server.err.log"), "a");
    serverProcess = spawn(node, [server], {
      cwd: path.dirname(server),
      windowsHide: true,
      stdio: ["ignore", out, err],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }
    });
    serverProcess.on("error", (e) => log("server spawn error: " + e.message));
    serverProcess.on("exit", (code) => { log("server exited: " + code); serverProcess = null; });
    return await waitReady();
  })().finally(() => { starting = null; });
  return starting;
}
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1240, height: 860, minWidth: 900, minHeight: 640,
    show: false, backgroundColor: "#f7f6f3",
    title: "API Hub",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.on("close", (event) => {
    if (!quitting) { event.preventDefault(); mainWindow.hide(); }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.loadURL(BASE);
}
function qqConsoleHealth() {
  return new Promise((resolve) => {
    const req = http.get("http://127.0.0.1:6185/", { timeout: 1000 }, (res) => {
      res.resume();
      resolve({ available: res.statusCode >= 200 && res.statusCode < 500, status: res.statusCode });
    });
    req.on("error", () => resolve({ available: false, status: 0 }));
    req.on("timeout", () => { req.destroy(); resolve({ available: false, status: 0 }); });
  });
}
async function personalQQHealth() { return personalQQManager.status(); }
async function openPersonalQQView(bounds) {
  const health = await personalQQHealth();
  if (!health.available) return { opened: false, error: "个人 QQ 协议端尚未运行。请先选择协议端目录并点击启动。" };
  if (!mainWindow || mainWindow.isDestroyed()) return { opened: false, error: "API Hub 主窗口尚未就绪。" };
  const safeBounds = {
    x: Math.max(0, Math.round(bounds?.x || 0)),
    y: Math.max(0, Math.round(bounds?.y || 0)),
    width: Math.max(320, Math.round(bounds?.width || 640)),
    height: Math.max(240, Math.round(bounds?.height || 480))
  };
  if (personalQQView && personalQQViewPort !== health.port) {
    try { mainWindow.contentView.removeChildView(personalQQView); } catch {}
    try { personalQQView.webContents.close(); } catch {}
    personalQQView = null;
    personalQQViewPort = null;
  }
  if (!personalQQView) {
    personalQQView = new WebContentsView({ webPreferences: { partition: "persist:apihub-personal-qq", contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true } });
    mainWindow.contentView.addChildView(personalQQView);
    personalQQViewPort = health.port;
    const isProtocolConsoleUrl = (value) => {
      try {
        const parsed = new URL(value);
        return parsed.protocol === "http:" && parsed.hostname === "127.0.0.1" && parsed.port === String(health.port);
      } catch { return false; }
    };
    personalQQView.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith("https://")) shell.openExternal(url);
      return { action: "deny" };
    });
    personalQQView.webContents.on("will-navigate", (event, url) => {
      if (isProtocolConsoleUrl(url)) return;
      event.preventDefault();
      if (url.startsWith("https://")) shell.openExternal(url);
    });
    personalQQView.webContents.on("render-process-gone", () => { log("Personal QQ protocol console renderer exited"); });
  }
  await personalQQView.webContents.loadURL(health.endpoint);
  if (qqView) qqView.setVisible(false);
  personalQQView.setBounds(safeBounds);
  personalQQView.setVisible(true);
  return { opened: true };
}
function hidePersonalQQView() {
  if (personalQQView) personalQQView.setVisible(false);
  return true;
}
function resizePersonalQQView(bounds) {
  if (!personalQQView || !bounds) return false;
  personalQQView.setBounds({
    x: Math.max(0, Math.round(bounds.x || 0)),
    y: Math.max(0, Math.round(bounds.y || 0)),
    width: Math.max(320, Math.round(bounds.width || 320)),
    height: Math.max(240, Math.round(bounds.height || 240))
  });
  personalQQView.setVisible(true);
  return true;
}
async function openQQView(bounds) {
  const health = await qqConsoleHealth();
  if (!health.available) return { opened: false, error: "未检测到本机 AstrBot 控制台（127.0.0.1:6185）。请先在机器人中心点击“一键部署并启动”。" };
  if (!mainWindow || mainWindow.isDestroyed()) return { opened: false, error: "API Hub 主窗口尚未就绪。" };
  const safeBounds = {
    x: Math.max(0, Math.round(bounds?.x || 0)),
    y: Math.max(0, Math.round(bounds?.y || 0)),
    width: Math.max(320, Math.round(bounds?.width || 640)),
    height: Math.max(240, Math.round(bounds?.height || 480))
  };
  if (!qqView) {
    qqView = new WebContentsView({ webPreferences: { partition: "persist:apihub-qq", contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true } });
    mainWindow.contentView.addChildView(qqView);
    const isQQConsoleUrl = (value) => {
      try {
        const parsed = new URL(value);
        return parsed.protocol === "http:" && parsed.hostname === "127.0.0.1" && parsed.port === "6185";
      } catch { return false; }
    };
    qqView.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith("https://")) shell.openExternal(url);
      return { action: "deny" };
    });
    qqView.webContents.on("will-navigate", (event, url) => {
      if (isQQConsoleUrl(url)) return;
      event.preventDefault();
      if (url.startsWith("https://")) shell.openExternal(url);
    });
    qqView.webContents.on("render-process-gone", () => { log("AstrBot console renderer exited"); });
    await qqView.webContents.loadURL("http://127.0.0.1:6185/");
  }
  if (personalQQView) personalQQView.setVisible(false);
  qqView.setBounds(safeBounds);
  qqView.setVisible(true);
  return { opened: true };
}
function hideQQView() {
  if (qqView) qqView.setVisible(false);
  return true;
}
function resizeQQView(bounds) {
  if (!qqView || !bounds) return false;
  qqView.setBounds({
    x: Math.max(0, Math.round(bounds.x || 0)),
    y: Math.max(0, Math.round(bounds.y || 0)),
    width: Math.max(320, Math.round(bounds.width || 320)),
    height: Math.max(240, Math.round(bounds.height || 240))
  });
  qqView.setVisible(true);
  return true;
}

function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) createWindow();
  else { mainWindow.show(); mainWindow.focus(); }
}
async function stopServer() {
  const child = serverProcess;
  if (!child) return;
  await new Promise((resolve) => {
    const timeout = setTimeout(() => { try { child.kill(); } catch {} resolve(); }, 5000);
    child.once("exit", () => { clearTimeout(timeout); resolve(); });
    try { child.kill(); } catch { clearTimeout(timeout); resolve(); }
  });
  if (serverProcess === child) serverProcess = null;
  for (let i = 0; i < 10; i++) {
    if (!(await health())) break;
    await new Promise((r) => setTimeout(r, 200));
  }
}
function createTray() {
  const iconPath = path.join(process.resourcesPath, "api-hub", "ui", "icon.svg");
  let icon = nativeImage.createEmpty();
  try { icon = nativeImage.createFromPath(process.execPath); if (icon.isEmpty()) icon = nativeImage.createFromPath(iconPath); } catch {}
  tray = new Tray(icon);
  tray.setToolTip("API Hub");
  const appMenu = Menu.buildFromTemplate([
    { label: "API Hub", submenu: [
      { label: "打开控制台", click: showWindow },
      { type: "separator" },
      { role: "quit", label: "退出 API Hub" }
    ]},
    { label: "窗口", submenu: [
      { role: "minimize" },
      { role: "close" }
    ]}
  ]);
  Menu.setApplicationMenu(appMenu);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "打开 API Hub", click: showWindow },
    { label: "重启本机 API 服务", click: async () => {
      try { await stopServer(); await startServer(); showWindow(); }
      catch (e) { log(e.message); app.showErrorBox("重启失败", e.message); }
    }},
    { type: "separator" },
    { label: "退出 API Hub", click: () => { quitting = true; app.quit(); } }
  ]));
  tray.on("double-click", showWindow);
}
app.setAppUserModelId("com.apihub.desktop");
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on("second-instance", showWindow);
  app.whenReady().then(async () => {
    try { await startServer(); createWindow(); createTray(); }
    catch (e) { log(e.stack || e.message); app.showErrorBox("API Hub 启动失败", e.message); app.quit(); }
  });
}
ipcMain.handle("api-hub:status", async () => ({ running: !!(await health()) }));
ipcMain.handle("api-hub:show", () => { showWindow(); return true; });
ipcMain.handle("api-hub:open-qq", (_event, bounds) => openQQView(bounds));
ipcMain.handle("api-hub:open-personal-qq", (_event, bounds) => openPersonalQQView(bounds));
ipcMain.handle("api-hub:hide-personal-qq", () => hidePersonalQQView());
ipcMain.handle("api-hub:resize-personal-qq", (_event, bounds) => resizePersonalQQView(bounds));
ipcMain.handle("api-hub:personal-qq-status", () => personalQQHealth());
ipcMain.handle("api-hub:personal-qq-install", () => personalQQManager.installSnowLuma());
ipcMain.handle("api-hub:personal-qq-configure", async (_event, port) => {
  const result = await dialog.showOpenDialog(mainWindow, { title: "选择个人 QQ 协议端目录", properties: ["openDirectory"] });
  if (result.canceled || !result.filePaths[0]) return { canceled: true };
  return personalQQManager.configure(result.filePaths[0], port);
});
ipcMain.handle("api-hub:personal-qq-start", () => personalQQManager.start());
ipcMain.handle("api-hub:personal-qq-stop", () => personalQQManager.stop());
ipcMain.handle("api-hub:personal-qq-logs", () => personalQQManager.logs());
ipcMain.handle("api-hub:hide-qq", () => hideQQView());
ipcMain.handle("api-hub:resize-qq", (_event, bounds) => resizeQQView(bounds));
ipcMain.handle("api-hub:qq-status", () => qqConsoleHealth());
app.on("before-quit", () => {
  quitting = true;
  personalQQManager.stop().catch(() => {});
  if (serverProcess && !serverProcess.killed) {
    try { serverProcess.kill(); } catch {}
  }
});
app.on("activate", showWindow);
app.on("window-all-closed", () => { /* Keep tray resident until explicit quit. */ });
