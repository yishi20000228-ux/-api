import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";

const ROOT = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "APIHub", "AstrBot");
const BIN = path.join(ROOT, "bin");
const TOOLS = path.join(ROOT, "tools");
const PYTHON = path.join(ROOT, "python");
const CACHE = path.join(ROOT, "cache");
const DATA = path.join(ROOT, "data");
const LOG = path.join(ROOT, "astrbot.log");
const INSTALL_LOG = path.join(ROOT, "install.log");
const PID = path.join(ROOT, "astrbot.pid");
const UV = path.join(BIN, "uv.exe");
const ASTRBOT = path.join(BIN, "astrbot.exe");
let installJob = null;
let child = null;

function ensureDirs() {
  for (const dir of [ROOT, BIN, TOOLS, PYTHON, CACHE, DATA]) fs.mkdirSync(dir, { recursive: true });
}
function append(file, line) {
  ensureDirs();
  fs.appendFileSync(file, `[${new Date().toISOString()}] ${line}\n`, { encoding: "utf8" });
}
function run(command, args, options = {}) {
  const { onOutput, ...spawnOptions } = options;
  return new Promise((resolve, reject) => {
    const proc = spawn(command, args, { windowsHide: true, ...spawnOptions });
    let output = "";
    const capture = data => {
      const chunk = data.toString();
      output = (output + chunk).slice(-12000);
      if (typeof onOutput === "function") onOutput(chunk);
    };
    proc.stdout?.on("data", capture);
    proc.stderr?.on("data", capture);
    proc.once("error", reject);
    proc.once("close", code => code === 0 ? resolve(output) : reject(new Error(output.slice(-6000) || `命令退出，代码 ${code}`)));
  });
}
function probe() {
  return new Promise(resolve => {
    const req = http.get("http://127.0.0.1:6185/", { timeout: 900 }, res => {
      res.resume();
      resolve({ available: res.statusCode >= 200 && res.statusCode < 500, status: res.statusCode });
    });
    req.on("error", () => resolve({ available: false, status: 0 }));
    req.on("timeout", () => { req.destroy(); resolve({ available: false, status: 0 }); });
  });
}
function probeOneBotListener() {
  return new Promise(resolve => {
    const socket = net.createConnection({ host: "127.0.0.1", port: 6199 });
    let settled = false;
    const finish = value => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(800);
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
    socket.once("timeout", () => finish(false));
  });
}
function readPid() {
  try {
    const value = Number(fs.readFileSync(PID, "utf8").trim());
    return Number.isInteger(value) && value > 0 ? value : null;
  } catch { return null; }
}
function tail(file, maxBytes = 18000) {
  try {
    const fd = fs.openSync(file, "r");
    const size = fs.fstatSync(fd).size;
    const length = Math.min(size, maxBytes);
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, size - length);
    fs.closeSync(fd);
    return buffer.toString("utf8");
  } catch { return ""; }
}

export async function astrbotStatus() {
  ensureDirs();
  const [web, onebotListener] = await Promise.all([probe(), probeOneBotListener()]);
  const installed = fs.existsSync(UV) && fs.existsSync(ASTRBOT);
  const pid = readPid();
  let processRunning = false;
  if (pid) {
    try {
      const out = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
        `$p=Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction SilentlyContinue; if($p -and $p.CommandLine -match 'astrbot' -and $p.CommandLine -match 'run'){ 'yes' }`]);
      processRunning = out.trim() === "yes";
    } catch {}
    if (!processRunning) { try { fs.unlinkSync(PID); } catch {} }
  }
  return {
    installed,
    running: web.available || processRunning,
    webui: web.available,
    statusCode: web.status,
    onebotListener,
    onebotPort: 6199,
    pid: processRunning ? pid : null,
    installBusy: !!installJob,
    dataDirectory: DATA,
    logAvailable: fs.existsSync(LOG),
    installLogAvailable: fs.existsSync(INSTALL_LOG)
  };
}

export async function installAstrBot(source = "china") {
  if (installJob) return installJob;
  if (!["china", "official"].includes(source)) throw new Error("不支持的下载源");
  ensureDirs();
  if (fs.existsSync(UV) && fs.existsSync(ASTRBOT)) return astrbotStatus();
  installJob = (async () => {
    append(INSTALL_LOG, "开始通过 AstrBot 官方安装脚本准备本机运行环境。");
    const env = {
      ...process.env,
      UV_INSTALL_DIR: BIN,
      UV_TOOL_DIR: TOOLS,
      UV_TOOL_BIN_DIR: BIN,
      UV_PYTHON_INSTALL_DIR: PYTHON,
      UV_CACHE_DIR: CACHE,
      UV_NO_MODIFY_PATH: "1"
    };
    const ps = [
      "$ErrorActionPreference = 'Stop'",
      "$ProgressPreference = 'SilentlyContinue'",
      "$installer = Join-Path $env:LOCALAPPDATA 'APIHub\\AstrBot\\install.ps1'",
      "Invoke-WebRequest -Uri 'https://docs.astrbot.app/install.ps1' -OutFile $installer -UseBasicParsing",
      `& $installer -Language zh-CN -DownloadSource ${source} -NonInteractive`,
      "if (-not $?) { throw 'AstrBot 官方安装脚本执行失败' }",
      `$uv = Join-Path $env:LOCALAPPDATA 'APIHub\\AstrBot\\bin\\uv.exe'`,
      `if (-not (Test-Path $uv)) { $candidates = @((Join-Path $env:USERPROFILE '.local\\bin\\uv.exe'), (Join-Path $env:USERPROFILE '.cargo\\bin\\uv.exe'), (Join-Path $env:APPDATA 'uv\\bin\\uv.exe')); $uv = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1 }`,
      "if (-not $uv -or -not (Test-Path $uv)) { throw '未找到 uv.exe；请查看安装日志' }",
      `if ($uv -ne (Join-Path $env:LOCALAPPDATA 'APIHub\\AstrBot\\bin\\uv.exe')) { Copy-Item $uv (Join-Path $env:LOCALAPPDATA 'APIHub\\AstrBot\\bin\\uv.exe') -Force; $uv = Join-Path $env:LOCALAPPDATA 'APIHub\\AstrBot\\bin\\uv.exe' }`,
      `& $uv tool install astrbot --python 3.12 --force`,
      "if ($LASTEXITCODE -ne 0) { throw 'AstrBot 安装失败' }",
      `$astrbot = Join-Path $env:LOCALAPPDATA 'APIHub\\AstrBot\\bin\\astrbot.exe'`,
      "if (-not (Test-Path $astrbot)) { throw '未找到 AstrBot 启动程序' }",
      `Set-Location ${JSON.stringify(DATA)}`,
      "& $astrbot init",
      "if ($LASTEXITCODE -ne 0) { throw 'AstrBot 初始化失败' }",
      "Write-Output 'API_HUB_ASTRBOT_INSTALL_OK'"
    ].join("; ");
    try {
      await run("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-NonInteractive", "-Command", ps], { env, cwd: ROOT, onOutput: chunk => append(INSTALL_LOG, chunk.trimEnd()) });
      append(INSTALL_LOG, "官方安装与初始化命令已完成。");
      return await astrbotStatus();
    } catch (error) {
      append(INSTALL_LOG, "安装失败：" + (error.message || error));
      throw new Error("AstrBot 安装失败，查看安装日志。 " + (error.message || error).slice(-1800));
    }
  })().finally(() => { installJob = null; });
  return installJob;
}

export async function startAstrBot() {
  ensureDirs();
  if (installJob) throw new Error("安装正在进行，请稍后再启动。");
  const web = await probe();
  if (web.available) return astrbotStatus();
  if (!fs.existsSync(ASTRBOT)) throw new Error("尚未安装 AstrBot，请先点击“一键部署”。");
  if (child && child.exitCode === null) return astrbotStatus();
  const out = fs.openSync(LOG, "a");
  const launched = spawn(ASTRBOT, ["run"], {
    cwd: DATA,
    detached: true,
    windowsHide: true,
    stdio: ["ignore", out, out],
    env: { ...process.env, UV_TOOL_DIR: TOOLS, UV_TOOL_BIN_DIR: BIN, UV_PYTHON_INSTALL_DIR: PYTHON, UV_CACHE_DIR: CACHE, PATH: BIN + path.delimiter + process.env.PATH }
  });
  fs.closeSync(out);
  child = launched;
  fs.writeFileSync(PID, String(launched.pid), "utf8");
  launched.once("error", error => append(LOG, "启动失败：" + error.message));
  launched.once("exit", code => {
    append(LOG, "AstrBot 进程退出，代码：" + code);
    if (readPid() === launched.pid) { try { fs.unlinkSync(PID); } catch {} }
  });
  launched.unref();
  for (let i = 0; i < 50; i++) {
    await new Promise(resolve => setTimeout(resolve, 600));
    const status = await probe();
    if (status.available) return astrbotStatus();
    if (child.exitCode !== null) break;
  }
  throw new Error("AstrBot 尚未就绪。请查看运行日志；首次启动可能需要更长时间。");
}

export async function stopAstrBot() {
  const pid = readPid();
  if (pid) {
    const check = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      `$p=Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction SilentlyContinue; if($p -and $p.CommandLine -match 'astrbot' -and $p.CommandLine -match 'run'){ 'yes' }`]).catch(() => "");
    if (check.trim() === "yes") {
      await run("taskkill.exe", ["/PID", String(pid), "/T", "/F"]).catch(error => append(LOG, "停止进程提示：" + error.message));
    }
    try { fs.unlinkSync(PID); } catch {}
  }
  if (child && child.exitCode === null) {
    try { child.kill(); } catch {}
    child = null;
  }
  for (let i = 0; i < 20; i++) {
    const status = await probe();
    if (!status.available) break;
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  return astrbotStatus();
}

export function astrbotLogs() {
  ensureDirs();
  return { runtime: tail(LOG), install: tail(INSTALL_LOG) };
}
