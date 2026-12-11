"use strict";
const $ = (selector) => document.querySelector(selector);
const KEY_NAME = "api-hub-key";
const SERVER_NAME = "api-hub-server";
let runtimeKey = "";
let verified = false;
let models = [];
let qqConsoleOpened = false;
let personalQQConsoleOpened = false;
const isNative = () => !!window.Capacitor?.isNativePlatform?.();
const isDesktopRuntime = () => !isNative() && window.location.hostname === "127.0.0.1" && window.location.port === "3456";
const secureStore = () => window.Capacitor?.Plugins?.SecureStorage;
const apiKey = () => runtimeKey || sessionStorage.getItem(KEY_NAME) || "";
const serverBase = () => isDesktopRuntime() ? "http://127.0.0.1:3456" : (localStorage.getItem(SERVER_NAME) || "").trim().replace(/\/+$/, "");
const apiOrigin = () => serverBase() || (isNative() ? "http://127.0.0.1:3456" : window.location.origin);
const apiEndpoint = (path) => apiOrigin() + path;
const publicBase = () => {
  const configured = serverBase();
  if (!configured && isNative()) return "";
  try {
    const target = new URL(configured || window.location.origin);
    if (!isNative() && !isDesktopRuntime()) target.port = "4010";
    target.pathname = "/v1";
    target.search = "";
    target.hash = "";
    return target.origin + target.pathname;
  } catch { return ""; }
};
const authHeaders = () => ({ Authorization: "Bearer " + apiKey(), "Content-Type": "application/json" });
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function status(text, good = false) {
  $("#side-status").textContent = text;
  $("#side-dot").classList.toggle("good", good);
  $("#gateway-status").textContent = text;
  $("#gateway-status").classList.toggle("good", good);
}
async function refreshLanAccess() {
  const toggle = $("#lan-access-toggle");
  const info = $("#lan-access-info");
  if (!toggle || !info) return;
  try {
    let data;
    if (isDesktopRuntime()) {
      const response = await fetch("/api/runtime/network", { cache: "no-store" });
      if (!response.ok) throw new Error("无法读取局域网设置");
      data = await response.json();
    } else if (isNative()) {
      data = await window.Capacitor?.Plugins?.ProviderSession?.serverStatus?.() || { lan_access: false };
    } else return;
    toggle.checked = data.lan_access === true;
    info.textContent = data.lan_access
      ? "已开启：" + (data.lan_url || "请查看本机网络 IP") + " · 使用本机 API Key"
      : "默认关闭。开启后，其他设备需使用本机 IP、端口 3456 和 API Key。";
  } catch (error) { info.textContent = error.message || "读取局域网状态失败"; }
}
$("#lan-access-toggle")?.addEventListener("change", async (event) => {
  const enabled = event.currentTarget.checked;
  event.currentTarget.disabled = true;
  try {
    let data;
    if (isDesktopRuntime()) {
      const response = await fetch("/api/runtime/network", {
        method: "POST", headers: authHeaders(), body: JSON.stringify({ lan_access: enabled })
      });
      data = await response.json();
      if (!response.ok) throw new Error(data?.error?.message || "切换局域网访问失败");
    } else if (isNative()) {
      data = await window.Capacitor?.Plugins?.ProviderSession?.setLanAccess?.({ enabled });
      if (!data) throw new Error("Android 局域网设置插件不可用");
    } else throw new Error("当前环境不支持修改局域网监听");
    $("#lan-access-info").textContent = enabled
      ? "已开启：" + (data.lan_url || "请查看本机网络 IP") + " · 使用本机 API Key"
      : "已关闭。API 仅允许本机访问。";
    status(enabled ? "局域网 API 已开启" : "局域网 API 已关闭", true);
  } catch (error) {
    event.currentTarget.checked = !enabled;
    $("#lan-access-info").textContent = error.message || "切换失败";
  } finally { event.currentTarget.disabled = false; }
});

async function loadSecureKey() {
  const legacy = localStorage.getItem(KEY_NAME) || "";
  let migrated = !legacy;
  try {
    if (isDesktopRuntime()) {
      const response = await fetch("/api/runtime/config", { cache: "no-store" });
      if (!response.ok) throw new Error("无法读取本机运行时配置。");
      const config = await response.json();
      runtimeKey = config.api_key || "";
      localStorage.setItem(SERVER_NAME, "http://127.0.0.1:3456");
      if (runtimeKey) sessionStorage.setItem(KEY_NAME, runtimeKey);
      migrated = true;
      $("#key-storage-hint").textContent = "Windows 本机 API Key 自动生成并保存在当前 Windows 用户目录。";
    } else if (isNative()) {
      if (!secureStore()) throw new Error("Android 安全存储插件未加载，密钥未迁移。");
      const saved = await secureStore().get({ key: KEY_NAME });
      runtimeKey = saved?.value || "";
      if (!runtimeKey && legacy) {
        await secureStore().set({ key: KEY_NAME, value: legacy });
        runtimeKey = legacy;
      }
      migrated = true;
    } else {
      runtimeKey = sessionStorage.getItem(KEY_NAME) || legacy;
      if (runtimeKey) sessionStorage.setItem(KEY_NAME, runtimeKey);
      migrated = true;
    }
  } catch (error) {
    runtimeKey = "";
    $("#key-storage-hint").textContent = error.message || "无法读取安全存储";
  } finally {
    if (migrated) localStorage.removeItem(KEY_NAME);
  }
  if (runtimeKey) $("#api-key").value = runtimeKey;
}
async function saveKey(value) {
  if (isNative()) {
    if (!secureStore()) throw new Error("Android 安全存储插件未加载，不能保存密钥。");
    if (value) await secureStore().set({ key: KEY_NAME, value });
    else { try { await secureStore().remove({ key: KEY_NAME }); } catch { /* no saved key */ } }
  } else if (value) sessionStorage.setItem(KEY_NAME, value);
  else sessionStorage.removeItem(KEY_NAME);
  runtimeKey = value;
}
async function copyText(value, button) {
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
    else throw new Error("Clipboard API unavailable");
  } catch {
    const field = document.createElement("textarea");
    field.value = value; field.setAttribute("readonly", "");
    field.style.position = "fixed"; field.style.opacity = "0";
    document.body.appendChild(field); field.select();
    let copied = false;
    try { copied = typeof document.execCommand === "function" && document.execCommand("copy"); } catch {}
    field.remove();
    if (!copied) { window.prompt("自动复制失败，请手动复制：", value); return; }
  }
  if (button) {
    const old = button.textContent; button.textContent = "已复制";
    setTimeout(() => { button.textContent = old; }, 1200);
  }
}
function setPage(name) {
  document.querySelectorAll(".page").forEach((page) => page.classList.toggle("active", page.id === "page-" + name));
  document.querySelectorAll(".nav").forEach((button) => button.classList.toggle("active", button.dataset.page === name));
  $("#page-title").textContent = name === "settings" ? "网关连接" : name === "qq" ? "QQ" : "概览与接口";
  if (name === "console") refreshDashboard();
  if (name !== "qq") {
    window.apiHubDesktop?.hideQQ?.();
    window.apiHubDesktop?.hidePersonalQQ?.();
  } else {
    if (qqConsoleOpened) positionQQConsole();
    if (personalQQConsoleOpened) positionPersonalQQConsole();
    if (isDesktopRuntime()) refreshPersonalQQStatus().catch(() => {});
  }
}
document.querySelectorAll(".nav").forEach((button) => button.addEventListener("click", () => setPage(button.dataset.page)));
$("#open-settings").addEventListener("click", () => setPage("settings"));
$("#refresh-all").addEventListener("click", refreshDashboard);
$("#reload-models").addEventListener("click", loadModels);
$("#run-diagnostics").addEventListener("click", runDiagnostics);
$("#copy-base").addEventListener("click", (event) => {
  if (!publicBase()) { alert("请先在“网关连接”中填写服务器地址。"); return; }
  copyText(publicBase(), event.currentTarget);
});
$("#copy-key").addEventListener("click", (event) => {
  if (!verified || !apiKey()) return alert("请先验证网关连接，再复制 API Key。");
  copyText(apiKey(), event.currentTarget);
});
function requestExample(model = "") {
  return JSON.stringify({
    model: model || "替换为 /v1/models 返回的模型 ID",
    messages: [{ role: "user", content: "Reply with: API connection successful." }],
    stream: $("#test-stream").checked
  }, null, 2);
}
function setRequestModel(model) {
  const select = $("#test-model");
  select.innerHTML = "";
  if (!models.length) {
    const option = document.createElement("option"); option.value = ""; option.textContent = "没有可用模型"; select.append(option);
    return;
  }
  models.forEach((item) => {
    const option = document.createElement("option");
    option.value = item.id; option.textContent = item.id; select.append(option);
  });
  if (model && models.some((item) => item.id === model)) select.value = model;
  else select.value = models[0].id;
  $("#request-json").value = requestExample(select.value);
}
async function getJson(path) {
  const response = await fetch(apiEndpoint(path), { headers: authHeaders() });
  const raw = await response.text();
  let data;
  try { data = JSON.parse(raw); } catch { data = raw; }
  if (!response.ok) throw new Error(data?.detail || data?.error?.message || data?.message || ("HTTP " + response.status));
  return data;
}
async function loadModels() {
  $("#model-list").innerHTML = '<div class="empty">正在读取模型…</div>';
  if (!apiKey()) {
    verified = false; $("#copy-key").disabled = true;
    $("#model-list").innerHTML = '<div class="empty">请先打开“网关连接”，填写 API Hub client key。</div>';
    throw new Error("尚未配置 API Hub client key");
  }
  try {
    const data = await getJson("/api/v1/models");
    models = Array.isArray(data.data) ? data.data : (Array.isArray(data.models) ? data.models : []);
    verified = true; $("#copy-key").disabled = false;
    $("#key-preview").textContent = "已验证 · " + apiKey().slice(0, 4) + "••••••";
    $("#model-count").textContent = String(models.length);
    $("#models-updated").textContent = "刚刚更新";
    $("#model-list").innerHTML = models.length ? models.map((item) =>
      '<div class="model-row"><div><b>' + escapeHtml(item.id) + '</b><small>' + escapeHtml(item.owned_by || "API Hub") + '</small></div><button class="button secondary" data-copy-model="' + escapeHtml(item.id) + '">复制 ID</button></div>'
    ).join("") : '<div class="empty">鉴权成功，但当前没有已发布模型。检查上游配置。</div>';
    $("#model-list").querySelectorAll("[data-copy-model]").forEach((button) => button.addEventListener("click", () => copyText(button.dataset.copyModel, button)));
    const previous = $("#test-model").value;
    setRequestModel(previous);
    status(models.length ? "已连接 · " + models.length + " 个模型" : "已连接 · 暂无模型", true);
    return models;
  } catch (error) {
    verified = false; $("#copy-key").disabled = true; $("#key-preview").textContent = "验证失败";
    $("#model-count").textContent = "—"; $("#model-list").innerHTML = '<div class="empty error-text">' + escapeHtml(error.message) + '</div>';
    status("连接失败");
    throw error;
  }
}
async function refreshDashboard() {
  $("#base-url").textContent = publicBase() || "请先配置网关地址";
  $("#key-preview").textContent = apiKey() ? "待验证" : "尚未配置";
  try {
    const response = await fetch(apiEndpoint("/health"));
    const health = await response.json();
    const good = response.ok && health.status === "ok" && (health.litellm === "reachable" || health.runtime === "windows-local");
    $("#health-value").textContent = good ? "运行正常" : "部分异常";
    $("#health-detail").textContent = health.runtime === "windows-local"
      ? "Windows 本机服务 · " + (health.provider_page_ready ? "网页登录页已加载" : "等待浏览器登录")
      : "API 服务：" + (health.litellm || "未知") + " · 记忆：" + (health.memory || "未知");
    if (!apiKey()) status("等待 API Key");
    else if (!good) status("服务异常");
  } catch (error) {
    $("#health-value").textContent = "未连接";
    $("#health-detail").textContent = error.message || "无法连接网关";
    status("未连接");
  }
  if (apiKey()) {
    try { await loadModels(); }
    catch (error) { $("#model-count").textContent = "—"; }
  } else {
    verified = false; $("#copy-key").disabled = true;
    $("#model-count").textContent = "—";
    $("#model-list").innerHTML = '<div class="empty">填写 API Hub client key 后即可读取模型和调试接口。</div>';
  }
}
async function runDiagnostics() {
  const rows = [];
  let reachable = false;
  try {
    const response = await fetch(apiEndpoint("/health"));
    const data = await response.json();
    reachable = response.ok;
    rows.push(["网关地址", reachable ? "可访问" : "HTTP " + response.status, reachable]);
    rows.push(["模型服务", data.runtime === "windows-local" ? "Windows 本机" : (data.litellm || "未知"), data.runtime === "windows-local" || data.litellm === "reachable"]);
  } catch (error) { rows.push(["网关地址", error.message || "不可访问", false]); }
  if (apiKey()) {
    try { const data = await getJson("/api/v1/models"); rows.push(["API 鉴权", "通过", true]); rows.push(["模型列表", String((data.data || []).length) + " 个模型", true]); }
    catch (error) { rows.push(["API 鉴权", error.message, false]); rows.push(["模型列表", "未读取", false]); }
  } else {
    rows.push(["API 鉴权", "尚未配置密钥", false]); rows.push(["模型列表", "等待鉴权", false]);
  }
  $("#diagnostics").innerHTML = rows.map(([name, value, good]) =>
    '<div class="diag-row"><span>' + escapeHtml(name) + '</span><b class="' + (good ? "good-text" : "error-text") + '">' + escapeHtml(value) + '</b></div>'
  ).join("");
}
$("#save-settings").addEventListener("click", async () => {
  const server = $("#server-url").value.trim().replace(/\/+$/, "");
  const secret = $("#api-key").value.trim();
  if (server && !/^https?:\/\//i.test(server)) {
    $("#settings-status").textContent = "网关地址必须以 http:// 或 https:// 开头。"; return;
  }
  if (!secret) { $("#settings-status").textContent = "请填写 API Hub client key。"; return; }
  try {
    localStorage.setItem(SERVER_NAME, server);
    await saveKey(secret);
    $("#settings-status").textContent = "正在验证网关和 API Key…";
    await loadModels();
    $("#settings-status").textContent = "连接成功，已读取 " + models.length + " 个模型。";
    $("#settings-status").className = "form-status good-text";
    await refreshDashboard();
  } catch (error) {
    $("#settings-status").textContent = "验证失败：" + (error.message || "未知错误");
    $("#settings-status").className = "form-status error-text";
  }
});
$("#forget-key").addEventListener("click", async () => {
  await saveKey("");
  $("#api-key").value = ""; verified = false; models = [];
  $("#copy-key").disabled = true; $("#key-preview").textContent = "尚未配置";
  $("#model-count").textContent = "—"; $("#model-list").innerHTML = '<div class="empty">密钥已清除。</div>';
  $("#settings-status").textContent = "已清除本机密钥。";
  status("等待 API Key");
});
$("#test-model").addEventListener("change", () => {
  try {
    const payload = JSON.parse($("#request-json").value);
    payload.model = $("#test-model").value;
    $("#request-json").value = JSON.stringify(payload, null, 2);
  } catch { $("#request-json").value = requestExample($("#test-model").value); }
});
$("#test-stream").addEventListener("change", () => {
  try { const payload = JSON.parse($("#request-json").value); payload.stream = $("#test-stream").checked; $("#request-json").value = JSON.stringify(payload, null, 2); }
  catch { $("#request-json").value = requestExample($("#test-model").value); }
});
$("#reset-request").addEventListener("click", () => { $("#request-json").value = requestExample($("#test-model").value); $("#response-output").textContent = "请求模板已恢复。"; $("#response-meta").textContent = "未发送"; });
$("#copy-request").addEventListener("click", (event) => copyText($("#request-json").value, event.currentTarget));
$("#copy-curl").addEventListener("click", (event) => {
  if (!publicBase()) { alert("请先填写网关地址。"); return; }
  if (!verified || !apiKey()) { alert("请先验证网关连接，再复制包含密钥的 cURL 示例。"); return; }
  const model = models[0]?.id || "替换为实际模型 ID";
  const body = JSON.stringify({ model, messages: [{ role: "user", content: "Hello" }] });
  const command = 'curl ' + publicBase() + '/chat/completions \\\n  -H "Authorization: Bearer ' + apiKey() + '" \\\n  -H "Content-Type: application/json" \\\n  -d ' + "'" + body.replace(/'/g, "'\\''") + "'";
  copyText(command, event.currentTarget);
});
$("#send-test").addEventListener("click", async () => {
  if (!verified || !apiKey()) { $("#response-output").textContent = "请先验证网关连接。"; return; }
  let payload;
  try { payload = JSON.parse($("#request-json").value); }
  catch (error) { $("#response-output").textContent = "JSON 格式错误：" + error.message; return; }
  if (!payload.model) { $("#response-output").textContent = "请求缺少 model。"; return; }
  $("#send-test").disabled = true; $("#response-meta").textContent = "请求中…"; $("#response-output").textContent = "";
  const started = performance.now();
  try {
    const response = await fetch(apiEndpoint("/api/v1/chat/completions"), { method: "POST", headers: authHeaders(), body: JSON.stringify(payload) });
    const reader = response.body?.getReader();
    if (reader) {
      const decoder = new TextDecoder();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        $("#response-output").textContent += decoder.decode(value, { stream: true });
      }
      $("#response-output").textContent += decoder.decode();
    } else $("#response-output").textContent = await response.text();
    $("#response-meta").textContent = "HTTP " + response.status + " · " + Math.round(performance.now() - started) + " ms";
    if (!response.ok) $("#response-output").classList.add("error-text");
    else $("#response-output").classList.remove("error-text");
  } catch (error) {
    $("#response-output").textContent = error.message || "请求失败";
    $("#response-meta").textContent = "网络错误";
    $("#response-output").classList.add("error-text");
  } finally { $("#send-test").disabled = false; }
});
$("#provider-login").addEventListener("click", async () => {
  if (isDesktopRuntime()) {
    $("#provider-status").textContent = "正在打开独立浏览器登录页…";
    try {
      const provider = $("#provider-select").value;
      const response = await fetch("/api/session/open?provider=" + encodeURIComponent(provider));
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "无法打开浏览器");
      $("#provider-status").textContent = "已打开 " + provider + " 官方页面。请在 Chrome 或 Edge 中完成登录。";
      await updateResetAvailability();
      return;
    } catch (error) {
      $("#provider-status").textContent = error.message || "打开登录页失败";
      $("#provider-status").className = "form-status error-text";
      return;
    }
  }
  $("#provider-status").textContent = "当前运行环境未提供桌面浏览器登录组件。";
});
$("#provider-check").addEventListener("click", async () => {
  if (isDesktopRuntime()) {
    try {
      const response = await fetch("/api/session/status");
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "无法检查浏览器状态");
      $("#provider-status").textContent = data.page_ready
        ? data.provider + " 页面已加载。账号授权将在首次模型请求时验证。"
        : data.provider + " 页面尚未准备好，请在浏览器中完成官方登录。";
      $("#provider-status").className = "form-status" + (data.page_ready ? " good-text" : "");
      await updateResetAvailability();
      if (data.page_ready) {
        await refreshDashboard();
        await runDiagnostics();
      }
    } catch (error) {
      $("#provider-status").textContent = error.message || "检查登录状态失败";
      $("#provider-status").className = "form-status error-text";
    }
    return;
  }
  $("#provider-status").textContent = "当前运行环境未提供桌面浏览器登录组件。";
});
let resetAvailabilityRequest = 0;
async function updateResetAvailability() {
  const request = ++resetAvailabilityRequest;
  const button = $("#reset-conversation");
  let activeProvider = null;
  if (isDesktopRuntime()) {
    try {
      const response = await fetch("/api/session/status");
      const data = await response.json();
      if (response.ok) activeProvider = data.provider || null;
    } catch {}
  }
  if (request !== resetAvailabilityRequest) return;
  const selectedProvider = $("#provider-select").value;
  const supported = isDesktopRuntime()
    ? activeProvider === selectedProvider && ["chatgpt", "deepseek", "claude", "doubao", "gemini", "kimi", "qwen"].includes(activeProvider)
    : isNative();
  button.disabled = !supported;
  button.title = supported ? "" : (isDesktopRuntime()
    ? "请先打开并确认当前服务商；若网页无法识别会话 ID 或验证删除，重置会安全失败"
    : "请在 API Hub Android App 中执行会话重置");
  button.textContent = supported ? "清理上下文并删除旧会话" : "当前服务商暂不支持清理";
}
$("#provider-select").addEventListener("change", updateResetAvailability);
updateResetAvailability();

$("#reset-conversation").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  if (!confirm("将删除当前服务商网页中的旧会话，并创建一个全新会话。旧会话删除后无法通过 API Hub 恢复。确定继续吗？")) return;
  button.disabled = true;
  const previous = button.textContent;
  button.textContent = "正在删除并重建会话…";
  try {
    let result;
    if (isDesktopRuntime()) {
      const response = await fetch("/api/session/reset", { method: "POST", headers: authHeaders() });
      result = await response.json();
      if (!response.ok || result.reset === false || result.ok === false) throw new Error(result.error || "会话重置失败");
    } else if (isNative()) {
      result = await window.Capacitor?.Plugins?.ProviderSession?.resetConversation?.();
      if (!result || result.reset !== true) throw new Error(result?.error || "Android 会话重置失败");
    } else {
      throw new Error("请在 Windows 本机运行时或 Android App 中执行会话重置");
    }
    $("#provider-status").textContent = "已删除旧会话并创建新会话。后续 API 请求将从空白上下文开始。";
    $("#provider-status").className = "form-status good-text";
    await refreshDashboard();
  } catch (error) {
    $("#provider-status").textContent = "重置失败：" + (error.message || "无法确认删除和新建结果") + "。请检查服务商网页，暂勿继续发送请求。";
    $("#provider-status").className = "form-status error-text";
  } finally {
    button.disabled = false;
    button.textContent = previous;
  }
});
$("#stop-local-api").addEventListener("click", async () => {
  if (!isDesktopRuntime()) return;
  if (!confirm("确定停止这台电脑上的 API Hub 服务？")) return;
  try {
    const response = await fetch("/api/runtime/shutdown", { method: "POST", headers: authHeaders() });
    if (!response.ok) throw new Error("停止服务失败：" + response.status);
    $("#provider-status").textContent = "服务已停止。再次运行 start.cmd 即可启动。";
  } catch (error) {
    $("#provider-status").textContent = error.message || "停止服务失败";
  }
});
if (isDesktopRuntime()) {
  $("#start-local-api")?.addEventListener("click", () => { $("#provider-status").textContent = "服务由桌面客户端托盘管理；请使用托盘菜单重新启动。"; });
  $("#start-local-api").disabled = true;
  $("#server-url").closest("label").hidden = true;
  $("#server-url").closest("label").nextElementSibling.hidden = true;
  $("#api-key").closest("label").hidden = true;

  $(".settings-intro p").textContent = "官方网页登录在本机浏览器完成；API 服务由这台 Windows 电脑独立提供。";
  $("#save-settings").hidden = true;
  $("#forget-key").hidden = true;
  $("#key-storage-hint").textContent = "Windows 本机 API Key 自动生成并保存在当前 Windows 用户目录。";
}
$("#server-url").value = serverBase() || (isDesktopRuntime() ? "http://127.0.0.1:3456" : "");
loadSecureKey().then(async () => {
  $("#server-url").value = serverBase() || (isDesktopRuntime() ? "http://127.0.0.1:3456" : "");
  if (apiKey()) $("#api-key").value = apiKey();
  await refreshDashboard();
  await refreshLanAccess();
  await refreshAstrBotRuntime();
  await runDiagnostics();
}).catch((error) => { status(error.message || "初始化失败"); });

async function astrbotRequest(action, method = "GET", body) {
  const response = await fetch("/api/runtime/astrbot/" + action, {
    method,
    headers: authHeaders(),
    body: body ? JSON.stringify(body) : undefined
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error?.message || result.message || "AstrBot 操作失败");
  return result;
}
async function refreshAstrBotRuntime() {
  const statusNode = $("#astrbot-runtime-status");
  if (!statusNode) return;
  try {
    const state = await astrbotRequest("status");
    statusNode.textContent = state.webui ? "运行中" : state.running ? "启动中" : state.installed ? "已部署" : "尚未部署";
    $("#astrbot-runtime-message").textContent = state.webui
      ? "AstrBot WebUI 已就绪（127.0.0.1:6185）。可以在 AstrBot 中配置个人 QQ 的 OneBot v11 反向 WebSocket。"
      : state.installed ? "运行环境已部署。点击“启动”开启 AstrBot 服务。"
      : state.installBusy ? "正在部署 AstrBot，请稍候。"
      : "尚未部署。点击“一键部署并启动”开始准备运行环境。";
    if (state.webui) $("#qq-status").textContent = "服务可访问";
    return state;
  } catch (error) {
    statusNode.textContent = "状态未知";
    $("#astrbot-runtime-message").textContent = error.message || "无法读取 AstrBot 状态";
  }
}
async function refreshAstrBotLogs() {
  const log = $("#astrbot-runtime-log");
  if (!log) return;
  try {
    const result = await astrbotRequest("logs");
    const text = [result.install ? "===== 部署日志 =====\n" + result.install : "", result.runtime ? "===== 运行日志 =====\n" + result.runtime : ""].filter(Boolean).join("\n\n");
    log.textContent = text || "暂无日志";
    log.scrollTop = log.scrollHeight;
  } catch (error) { log.textContent = error.message || "日志读取失败"; }
}
$("#astrbot-install")?.addEventListener("click", async () => {
  const button = $("#astrbot-install");
  const message = $("#astrbot-runtime-message");
  button.disabled = true;
  message.textContent = "正在下载并安装 AstrBot 官方运行环境，首次部署可能需要较长时间…";
  try {
    await astrbotRequest("install", "POST", { source: $("#astrbot-source")?.value || "china" });
    message.textContent = "部署完成，正在启动 AstrBot…";
    await astrbotRequest("start", "POST", {});
    await refreshAstrBotRuntime();
    await refreshAstrBotLogs();
  } catch (error) { message.textContent = error.message || "部署或启动失败"; await refreshAstrBotLogs(); }
  finally { button.disabled = false; }
});
$("#astrbot-start")?.addEventListener("click", async () => {
  $("#astrbot-runtime-message").textContent = "正在启动 AstrBot…";
  try { await astrbotRequest("start", "POST", {}); await refreshAstrBotRuntime(); }
  catch (error) { $("#astrbot-runtime-message").textContent = error.message || "启动失败"; }
  await refreshAstrBotLogs();
});
$("#astrbot-stop")?.addEventListener("click", async () => {
  $("#astrbot-runtime-message").textContent = "正在停止 AstrBot…";
  try { await astrbotRequest("stop", "POST", {}); await refreshAstrBotRuntime(); }
  catch (error) { $("#astrbot-runtime-message").textContent = error.message || "停止失败"; }
  await refreshAstrBotLogs();
});
$("#astrbot-logs")?.addEventListener("click", refreshAstrBotLogs);

function qqConsoleBounds() {
  const rect = $("#qq-console-area")?.getBoundingClientRect();
  if (!rect) return null;
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
}
function positionQQConsole() {
  if (!qqConsoleOpened || !isDesktopRuntime() || !$("#page-qq").classList.contains("active")) return;
  const bounds = qqConsoleBounds();
  if (bounds) window.apiHubDesktop?.resizeQQ?.(bounds);
}
window.addEventListener("resize", positionQQConsole);
window.addEventListener("scroll", positionQQConsole, true);
$("#onebot-copy-url")?.addEventListener("click", async () => {
  const value = $("#onebot-ws-url")?.textContent?.trim() || "ws://127.0.0.1:6199/ws";
  try {
    await navigator.clipboard.writeText(value);
    $("#qq-message").textContent = "OneBot 反向 WebSocket 地址已复制。";
  } catch {
    $("#qq-message").textContent = "请手动复制地址：" + value;
  }
});
function personalQQConsoleBounds() {
  const rect = $("#qq-protocol-area")?.getBoundingClientRect();
  if (!rect) return null;
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
}
function positionPersonalQQConsole() {
  if (!personalQQConsoleOpened || !isDesktopRuntime() || !$("#page-qq").classList.contains("active")) return;
  const bounds = personalQQConsoleBounds();
  if (bounds) window.apiHubDesktop?.resizePersonalQQ?.(bounds);
}
window.addEventListener("resize", positionPersonalQQConsole);
window.addEventListener("scroll", positionPersonalQQConsole, true);
async function refreshPersonalQQStatus() {
  const result = await window.apiHubDesktop?.personalQQStatus?.();
  if (!result) throw new Error("个人 QQ 运行时管理仅在 Windows 桌面版可用。");
  if ($("#qq-protocol-port")) $("#qq-protocol-port").value = String(result.port || 5099);
  $("#qq-status").textContent = result.available ? "协议端运行中" : result.configured ? "已配置，未启动" : "未配置";
  $("#qq-account-name").textContent = result.available ? "个人 QQ 协议端可访问" : "等待协议端启动";
  $("#qq-account-detail").textContent = result.configured
    ? result.endpoint
    : "先选择已解压的协议端目录";
  return result;
}
$("#qq-configure-protocol")?.addEventListener("click", async () => {
  const button = $("#qq-configure-protocol");
  const message = $("#qq-message");
  if (!isDesktopRuntime() || !window.apiHubDesktop?.configurePersonalQQ) {
    message.textContent = "协议端目录管理目前先在 Windows 桌面版提供。";
    return;
  }
  button.disabled = true;
  try {
    const port = Number($("#qq-protocol-port")?.value || 5099);
    const result = await window.apiHubDesktop.configurePersonalQQ(port);
    if (result?.canceled) return;
    $("#qq-protocol-port").value = String(result.port || port);
    message.textContent = "协议端目录已保存。点击“启动个人 QQ 协议端”即可启动本机服务。";
    await refreshPersonalQQStatus();
  } catch (error) {
    message.textContent = error.message || "保存协议端目录失败";
  } finally { button.disabled = false; }
});
const snowLumaInstallButton = $("#qq-install-snowluma");
if (snowLumaInstallButton && !isDesktopRuntime()) snowLumaInstallButton.hidden = true;
$("#qq-install-snowluma")?.addEventListener("click", async () => {
  const button = $("#qq-install-snowluma");
  const message = $("#qq-message");
  if (!isDesktopRuntime() || !window.apiHubDesktop?.installPersonalQQ) {
    message.textContent = "SnowLuma 一键安装目前仅在 Windows 桌面版提供。";
    return;
  }
  if (!window.confirm("将从第三方 GitHub 归档下载 SnowLuma v2.4.2（Windows x64），校验 SHA-256 后安装到本机 API Hub 数据目录。该软件仅供个人非商业使用，且与腾讯/QQ 无隶属关系。继续吗？")) return;
  button.disabled = true;
  message.textContent = "正在下载 SnowLuma 并校验 SHA-256，请稍候…";
  try {
    const result = await window.apiHubDesktop.installPersonalQQ();
    $("#qq-protocol-port").value = String(result.port || 5099);
    message.textContent = "SnowLuma 已安装并完成校验。点击“启动个人 QQ 协议端”，再打开登录窗口扫码。";
    await refreshPersonalQQStatus();
  } catch (error) {
    message.textContent = error.message || "SnowLuma 安装失败，请查看协议端日志。";
  } finally { button.disabled = false; }
});
$("#qq-start-protocol")?.addEventListener("click", async () => {
  const button = $("#qq-start-protocol");
  const message = $("#qq-message");
  if (!isDesktopRuntime() || !window.apiHubDesktop?.startPersonalQQ) {
    message.textContent = "协议端一键启停目前先在 Windows 桌面版提供。";
    return;
  }
  button.disabled = true;
  message.textContent = "正在启动个人 QQ 协议端，请稍候…";
  try {
    const result = await window.apiHubDesktop.startPersonalQQ();
    $("#qq-protocol-port").value = String(result.port || 5099);
    message.textContent = result.available
      ? "个人 QQ 协议端已启动。现在可以打开登录窗口完成扫码。"
      : "启动命令已执行，但 WebUI 尚未就绪。请查看日志。";
    await refreshPersonalQQStatus();
  } catch (error) {
    message.textContent = error.message || "启动个人 QQ 协议端失败";
  } finally { button.disabled = false; }
});
$("#qq-stop-protocol")?.addEventListener("click", async () => {
  const button = $("#qq-stop-protocol");
  const message = $("#qq-message");
  if (!isDesktopRuntime() || !window.apiHubDesktop?.stopPersonalQQ) {
    message.textContent = "协议端启停目前先在 Windows 桌面版提供。";
    return;
  }
  button.disabled = true;
  try {
    const result = await window.apiHubDesktop.stopPersonalQQ();
    await window.apiHubDesktop.hidePersonalQQ?.();
    personalQQConsoleOpened = false;
    message.textContent = result?.available
      ? "协议端仍可访问；它可能由其他程序启动，API Hub 不会强制结束外部进程。"
      : "个人 QQ 协议端已停止。";
    await refreshPersonalQQStatus();
  } catch (error) {
    message.textContent = error.message || "停止个人 QQ 协议端失败";
  } finally { button.disabled = false; }
});
$("#qq-protocol-logs")?.addEventListener("click", async () => {
  try {
    const value = await window.apiHubDesktop?.personalQQLogs?.();
    $("#qq-protocol-log").textContent = value || "暂无协议端日志。";
  } catch (error) {
    $("#qq-protocol-log").textContent = error.message || "读取协议端日志失败";
  }
});
$("#qq-open-personal")?.addEventListener("click", async () => {
  const button = $("#qq-open-personal");
  const message = $("#qq-message");
  if (!isDesktopRuntime() || !window.apiHubDesktop?.openPersonalQQ) {
    message.textContent = isNative()
      ? "Android 个人 QQ 协议端内嵌窗口尚未接入。"
      : "个人 QQ 协议端窗口仅在 API Hub Windows 桌面版中可用。";
    return;
  }
  button.disabled = true;
  message.textContent = "正在打开本机个人 QQ 协议端控制台（127.0.0.1:5099）…";
  try {
    const result = await window.apiHubDesktop.openPersonalQQ(personalQQConsoleBounds());
    if (!result?.opened) throw new Error(result?.error || "个人 QQ 协议端尚未启动");
    personalQQConsoleOpened = true;
    $("#qq-protocol-area").classList.add("active");
    $("#qq-status").textContent = "个人 QQ 登录窗口已打开";
    message.textContent = "请在个人 QQ 协议端窗口完成扫码登录。登录态由协议端本机保存。";
  } catch (error) {
    message.textContent = error.message || "无法打开个人 QQ 协议端";
  } finally { button.disabled = false; }
});
$("#qq-open-console")?.addEventListener("click", async () => {
  const message = $("#qq-message");
  message.textContent = "正在连接本机 AstrBot 控制台…";
  try {
    if (!isDesktopRuntime() || !window.apiHubDesktop?.openQQ) {
      throw new Error(isNative()
        ? "Android 版的内嵌 QQ WebView 尚未接入；当前版本不会伪装成已登录。"
        : "请在 API Hub Windows 桌面版中使用内嵌 AstrBot 控制台。");
    }
    const bounds = qqConsoleBounds();
    const result = await window.apiHubDesktop.openQQ(bounds);
    if (!result?.opened) throw new Error(result?.error || "AstrBot 控制台尚未启动");
    qqConsoleOpened = true;
    $("#qq-console-area").classList.add("active");
    $("#qq-status").textContent = "控制台已打开";
    message.textContent = "控制台已嵌入当前页面。请创建 OneBot v11 平台，再让个人 QQ 协议端连接 ws://127.0.0.1:6199/ws。";
  } catch (error) {
    message.textContent = error.message || "无法打开 AstrBot 控制台";
    $("#qq-status").textContent = "未连接";
  }
});
$("#qq-check-status")?.addEventListener("click", async () => {
  const message = $("#qq-message");
  try {
    const [astrbot, protocol] = await Promise.all([
      window.apiHubDesktop?.qqStatus?.(),
      window.apiHubDesktop?.personalQQStatus?.()
    ]);
    if (!astrbot || !protocol) throw new Error("当前桌面运行时未提供完整状态检测");
    $("#qq-status").textContent = astrbot.available && protocol.available ? "两个本机控制台可访问" : "部分服务未启动";
    if (astrbot.available && protocol.available) {
      message.textContent = "个人 QQ 协议端与 AstrBot 控制台均可访问；OneBot 6199 监听：" + (astrbot.onebotListener ? "已开启" : "未开启") + "。端口监听不代表协议端已连接，仍需在 AstrBot 日志确认适配器连接。";
    } else {
      message.textContent = "AstrBot：" + (astrbot.available ? "运行中" : "未启动") + "；OneBot 6199：" + (astrbot.onebotListener ? "监听中" : "未监听") + "；个人 QQ 协议端：" + (protocol.available ? "运行中" : "未启动") + "。";
    }
  } catch (error) {
    message.textContent = error.message || "检查个人 QQ 连接状态失败";
    $("#qq-status").textContent = "未检测";
  }
});
