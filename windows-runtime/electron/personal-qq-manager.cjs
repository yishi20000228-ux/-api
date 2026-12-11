"use strict";

const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const https = require("node:https");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");

function createPersonalQQManager(userDataDir) {
  const root = path.join(userDataDir, "personal-qq");
  const configFile = path.join(root, "config.json");
  const logFile = path.join(root, "runtime.log");
  const pidFile = path.join(root, "runtime.pid");
  let child = null;
  let startJob = null;

  function ensureRoot() { fs.mkdirSync(root, { recursive: true }); }
  function log(message) {
    ensureRoot();
    try {
      if (fs.existsSync(logFile) && fs.statSync(logFile).size > 2 * 1024 * 1024) {
        fs.renameSync(logFile, logFile + ".1");
      }
      fs.appendFileSync(logFile, "[" + new Date().toISOString() + "] " + String(message) + "\n", "utf8");
    } catch {}
  }
  function readConfig() {
    ensureRoot();
    try {
      const value = JSON.parse(fs.readFileSync(configFile, "utf8"));
      const port = Number(value.port);
      return {
        directory: typeof value.directory === "string" ? path.resolve(value.directory) : "",
        port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : 5099
      };
    } catch { return { directory: "", port: 5099 }; }
  }
  function writeConfig(value) {
    ensureRoot();
    const temporary = configFile + ".tmp";
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(temporary, configFile);
  }
  function launcherFor(directory) {
    const candidates = ["launcher.bat", "launcher.cmd"];
    for (const name of candidates) {
      const candidate = path.join(directory, name);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    }
    throw new Error("所选目录中没有 launcher.bat 或 launcher.cmd。请先准备兼容 OneBot v11 的个人 QQ 协议端完整 Windows 发行目录。");
  }
  function configure(directory, port = null) {
    if (typeof directory !== "string" || !directory.trim()) throw new Error("请选择协议端所在目录。");
    const resolved = path.resolve(directory);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) throw new Error("协议端目录不存在。");
    launcherFor(resolved);
    const previous = readConfig();
    const nextPort = port == null ? previous.port : Number(port);
    if (!Number.isInteger(nextPort) || nextPort < 1024 || nextPort > 65535) throw new Error("端口必须是 1024–65535 之间的整数。");
    writeConfig({ directory: resolved, port: nextPort, updatedAt: new Date().toISOString() });
    log("已设置个人 QQ 协议端目录：" + resolved + "，WebUI 端口：" + nextPort);
    return status();
  }
  function setPort(port) {
    const config = readConfig();
    if (!config.directory) throw new Error("请先选择协议端目录。");
    return configure(config.directory, port);
  }
  function probe(port) {
    return new Promise(resolve => {
      const req = http.get({ hostname: "127.0.0.1", port, path: "/", timeout: 1000 }, res => {
        res.resume();
        resolve({ available: res.statusCode >= 200 && res.statusCode < 500, status: res.statusCode });
      });
      req.on("error", () => resolve({ available: false, status: 0 }));
      req.on("timeout", () => { req.destroy(); resolve({ available: false, status: 0 }); });
    });
  }
  function processCommandLine(pid) {
    try {
      const { execFileSync } = require("node:child_process");
      return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
        "$p=Get-CimInstance Win32_Process -Filter 'ProcessId=" + Number(pid) + "' -ErrorAction SilentlyContinue; if($p){$p.CommandLine}"],
        { windowsHide: true, timeout: 2500, encoding: "utf8" }).trim();
    } catch { return ""; }
  }
  function isOwnedCommand(pid, directory) {
    const command = processCommandLine(pid).toLowerCase();
    if (!command || !directory) return false;
    const root = path.resolve(directory).toLowerCase();
    return command.includes(root) && (command.includes("launcher.bat") || command.includes("launcher.cmd"));
  }
  function ownedPid() {
    try {
      const pid = Number(fs.readFileSync(pidFile, "utf8").trim());
      return Number.isInteger(pid) && pid > 0 ? pid : null;
    } catch { return null; }
  }
  async function status() {
    const config = readConfig();
    const web = await probe(config.port);
    const pid = ownedPid();
    let processRunning = !!(child && child.exitCode === null);
    if (!processRunning && pid) {
      processRunning = isOwnedCommand(pid, config.directory);
      if (!processRunning) { try { fs.unlinkSync(pidFile); } catch {} }
    }
    return {
      configured: !!config.directory,
      directory: config.directory,
      port: config.port,
      endpoint: "http://127.0.0.1:" + config.port + "/",
      available: web.available,
      statusCode: web.status,
      processRunning,
      startedByApiHub: processRunning,
      logAvailable: fs.existsSync(logFile)
    };
  }
  async function start() {
    if (startJob) return startJob;
    startJob = (async () => {
      const config = readConfig();
      if (!config.directory) throw new Error("请先选择个人 QQ 协议端目录。");
      const existing = await probe(config.port);
      if (existing.available) return status();
      const launcher = launcherFor(config.directory);
      log("正在启动个人 QQ 协议端：" + launcher);
      const proc = spawn("cmd.exe", ["/d", "/s", "/c", '"' + launcher + '"'], {
        cwd: config.directory,
        windowsHide: true,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env }
      });
      child = proc;
      fs.writeFileSync(pidFile, String(proc.pid), "utf8");
      proc.stdout.on("data", data => log(data.toString().trimEnd()));
      proc.stderr.on("data", data => log(data.toString().trimEnd()));
      proc.once("error", error => log("启动失败：" + error.message));
      proc.once("exit", code => {
        log("协议端启动进程退出，代码：" + code);
        if (ownedPid() === proc.pid) { try { fs.unlinkSync(pidFile); } catch {} }
        if (child === proc) child = null;
      });
      proc.unref();
      for (let i = 0; i < 60; i++) {
        await new Promise(resolve => setTimeout(resolve, 500));
        const health = await probe(config.port);
        if (health.available) {
          log("个人 QQ 协议端 WebUI 已就绪。");
          return status();
        }
      }
      throw new Error("个人 QQ 协议端未在 30 秒内启动。请查看协议端日志，并确认 WebUI 监听端口为 " + config.port + "。");
    })().finally(() => { startJob = null; });
    return startJob;
  }
  async function stop() {
    const pid = ownedPid();
    const config = readConfig();
    if (pid && isOwnedCommand(pid, config.directory)) {
      try {
        const { execFileSync } = require("node:child_process");
        execFileSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: 8000, stdio: "ignore" });
      } catch (error) { log("停止进程提示：" + error.message); }
    } else if (pid) {
      log("PID 文件不再指向 API Hub 启动的协议端，已跳过强制结束。");
    }
    try { fs.unlinkSync(pidFile); } catch {}
    if (child && child.exitCode === null) {
      try { child.kill(); } catch {}
      child = null;
    }
    for (let i = 0; i < 20; i++) {
      const config = readConfig();
      if (!(await probe(config.port)).available) break;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    log("已请求停止由 API Hub 启动的个人 QQ 协议端。");
    return status();
  }

  async function installSnowLuma() {
    ensureRoot();
    const version = "2.4.2";
    let url = "https://github.com/XingYunStar/snowluma/releases/download/v2.4.2/SnowLuma-v2.4.2-win-x64.zip";
    const expectedSha256 = "0912926c5e73260f35b000278a8658493fc9452f36782c32fa86f0e825bad81a";
    const archive = path.join(root, "SnowLuma-v" + version + "-win-x64.zip");
    const installRoot = path.join(root, "runtime", "snowluma-v" + version);
    const download = (target, redirects = 0) => new Promise((resolve, reject) => {
      const request = https.get(url, { headers: { "User-Agent": "API-Hub-Personal-Installer" } }, response => {
        if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
          response.resume();
          if (redirects >= 5) return reject(new Error("下载重定向次数过多。"));
          const nextUrl = new URL(response.headers.location, url);
          if (nextUrl.protocol !== "https:") return reject(new Error("下载地址不是 HTTPS。"));
          url = nextUrl.href;
          return resolve(download(target, redirects + 1));
        }
        if (response.statusCode !== 200) { response.resume(); return reject(new Error("下载失败，HTTP " + response.statusCode)); }
        const hash = crypto.createHash("sha256");
        const output = fs.createWriteStream(target);
        let bytes = 0;
        response.on("data", chunk => { bytes += chunk.length; if (bytes > 100 * 1024 * 1024) request.destroy(new Error("安装包超过 100 MB 限制。")); else hash.update(chunk); });
        response.pipe(output);
        output.on("finish", () => { output.close(() => {
          const actual = hash.digest("hex");
          if (actual !== expectedSha256) return reject(new Error("SnowLuma 安装包 SHA-256 校验失败，已拒绝安装。"));
          resolve({ bytes, sha256: actual });
        }); });
        output.on("error", reject);
      });
      request.setTimeout(120000, () => request.destroy(new Error("下载超时。")));
      request.on("error", reject);
    });
    try {
      log("开始下载 SnowLuma v" + version + " Windows x64 官方归档副本。");
      const result = await download(archive);
      log("下载完成，SHA-256 校验通过：" + result.sha256);
      fs.rmSync(installRoot, { recursive: true, force: true });
      fs.mkdirSync(installRoot, { recursive: true });
      const { execFileSync } = require("node:child_process");
      execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command",
        "Expand-Archive -LiteralPath '" + archive.replace(/'/g, "''") + "' -DestinationPath '" + installRoot.replace(/'/g, "''") + "' -Force"],
        { windowsHide: true, timeout: 120000, stdio: "ignore" });
      const findLauncher = (dir, depth = 0) => {
        if (depth > 5) return null;
        for (const name of ["launcher.bat", "launcher.cmd"]) {
          const candidate = path.join(dir, name);
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return dir;
        }
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (entry.isDirectory()) { const found = findLauncher(path.join(dir, entry.name), depth + 1); if (found) return found; }
        }
        return null;
      };
      const directory = findLauncher(installRoot);
      if (!directory) throw new Error("安装包已解压，但没有找到 launcher.bat / launcher.cmd；为避免启动错误，未自动配置。");
      const configured = await configure(directory, 5099);
      log("SnowLuma v" + version + " 已安装并配置。首次启动后请在 WebUI 中按其引导登录 QQ。");
      return { installed: true, version, directory, ...configured };
    } catch (error) {
      log("SnowLuma 安装失败：" + error.message);
      throw error;
    } finally {
      try { fs.rmSync(archive, { force: true }); } catch {}
    }
  }

  function logs() {
    ensureRoot();
    try {
      const value = fs.readFileSync(logFile, "utf8");
      return value.slice(-24000);
    } catch { return ""; }
  }
  return { configure, setPort, start, stop, status, logs, installSnowLuma };
}

module.exports = { createPersonalQQManager };
