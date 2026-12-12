"use strict";
const $ = (selector) => document.querySelector(selector);
const KEY_NAME = "api-hub-key";
const SERVER_NAME = "api-hub-server";
let runtimeKey = "";
let verified = false;
let models = [];
const isNative = () => !!window.Capacitor?.isNativePlatform?.();
const secureStore = () => window.Capacitor?.Plugins?.SecureStorage;
if (isNative()) {
  $("#server-url").closest("label").hidden = true;
  $("#api-key").closest("label").hidden = true;
  $("#save-settings").hidden = true;
  $("#forget-key").hidden = true;
  $("#key-storage-hint").textContent = "Android 本机服务自动生成 API Key，并通过系统 Keystore 保存。";
}
const apiKey = () => runtimeKey || sessionStorage.getItem(KEY_NAME) || "";
const serverBase = () => isNative() ? "http://127.0.0.1:3456" : (localStorage.getItem(SERVER_NAME) || "").trim().replace(/\/+$/, "");
const apiOrigin = () => serverBase() || (isNative() ? "http://127.0.0.1:3456" : window.location.origin);
const apiEndpoint = (path) => apiOrigin() + path;
const publicBase = () => {
  const configured = serverBase();
  if (!configured && isNative()) return "";
  try {
    const target = new URL(configured || (isNative() ? "http://127.0.0.1:3456" : window.location.origin));
    if (!isNative()) target.port = "4010";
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
    const data = await window.Capacitor?.Plugins?.ProviderSession?.serverStatus?.() || { lan_access: false };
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
    const data = await window.Capacitor?.Plugins?.ProviderSession?.setLanAccess?.({ enabled });
    if (!data) throw new Error("Android 局域网设置插件不可用");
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
    if (isNative()) {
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
  $("#page-title").textContent = name === "settings" ? "网关连接" : name === "qq" ? "QQ 酒馆" : "概览与接口";
  if (name === "console") refreshDashboard();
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
async function waitForLocalApi() {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      const response = await fetch(apiEndpoint("/health"), { cache: "no-store" });
      const health = await response.json();
      if (response.ok && health.runtime === "android-local") return health;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error("本机 API 服务启动超时，请重试启动。");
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
    const good = response.ok && health.status === "ok" && (health.litellm === "reachable" || health.runtime === "android-local");
    $("#health-value").textContent = good ? "运行正常" : "部分异常";
    $("#health-detail").textContent = health.runtime === "android-local"
      ? "Android 本机服务 · " + (health.provider_page_ready ? "网页会话已加载" : "等待网页登录")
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
    rows.push(["模型服务", data.runtime === "android-local" ? "Android 本机" : (data.litellm || "未知"), data.runtime === "android-local" || data.litellm === "reachable"]);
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
const providerPlugin = () => window.Capacitor?.Plugins?.ProviderSession;
$("#provider-login").addEventListener("click", async () => {
  const plugin = providerPlugin();
  if (!isNative() || !plugin) {
    $("#provider-status").textContent = "官方网页登录目前仅接入 Android 原生运行时。";
    return;
  }
  const provider = $("#provider-select").value;
  const button = $("#provider-login");
  button.disabled = true;
  $("#provider-status").textContent = "正在打开官方登录页面…";
  try {
    const result = await plugin.login({ provider });
    if (result?.api_key) {
      await saveKey(result.api_key);
      localStorage.setItem(SERVER_NAME, "http://127.0.0.1:3456");
      $("#server-url").value = "http://127.0.0.1:3456";
      $("#api-key").value = result.api_key;
      $("#provider-status").textContent = "网页登录完成，本机 API 正在启动…";
      await waitForLocalApi();
      $("#provider-status").textContent = "本机 API 已启动。Base URL：http://127.0.0.1:3456/v1";
      await refreshDashboard();
      await runDiagnostics();
    } else {
      $("#provider-status").textContent = result?.pageReady
        ? "网页会话已保留在本机；请启动本机 API。"
        : "登录窗口已关闭，网页仍在加载；稍后检查状态。";
    }
    $("#provider-status").className = "form-status";
  } catch (error) {
    $("#provider-status").textContent = "网页登录失败：" + (error.message || "未知错误");
    $("#provider-status").className = "form-status error-text";
  } finally {
    button.disabled = false;
  }
});
$("#start-local-api").addEventListener("click", async () => {
  const plugin = providerPlugin();
  if (!isNative() || !plugin) {
    $("#provider-status").textContent = "本机 API 服务仅由 Android 原生应用启动。";
    return;
  }
  const button = $("#start-local-api");
  button.disabled = true;
  $("#provider-status").textContent = "正在生成本机密钥并启动 API 服务…";
  try {
    const result = await plugin.startServer();
    await saveKey(result.api_key);
    localStorage.setItem(SERVER_NAME, "http://127.0.0.1:3456");
    $("#server-url").value = "http://127.0.0.1:3456";
    $("#api-key").value = result.api_key;
    $("#provider-status").textContent = "本机 API 正在启动。Base URL：http://127.0.0.1:3456/v1";
    $("#provider-status").className = "form-status good-text";
    await waitForLocalApi();
    await refreshDashboard();
    await runDiagnostics();
  } catch (error) {
    $("#provider-status").textContent = "启动失败：" + (error.message || "未知错误");
    $("#provider-status").className = "form-status error-text";
  } finally {
    button.disabled = false;
  }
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
  const plugin = providerPlugin();
  if (!isNative() || !plugin) return;
  try {
    await plugin.stopServer();
    $("#provider-status").textContent = "本机 API 服务已停止；密钥和网页登录会话仍保留在本机。";
    await refreshDashboard();
  } catch (error) {
    $("#provider-status").textContent = error.message || "停止服务失败";
  }
});
$("#provider-check").addEventListener("click", async () => {
  const plugin = providerPlugin();
  if (!isNative() || !plugin) {
    $("#provider-status").textContent = "当前设备没有 Android 原生网页登录组件。";
    return;
  }
  try {
    const result = await plugin.status();
    $("#provider-status").textContent = result.connected
      ? "网页已加载：" + result.provider + "。此状态只代表页面可用，尚未验证账号授权。"
      : "尚无可用的服务商网页会话。";
    $("#provider-status").className = "form-status" + (result.connected ? " good-text" : "");
  } catch (error) {
    $("#provider-status").textContent = error.message || "读取会话状态失败";
    $("#provider-status").className = "form-status error-text";
  }
});
$("#server-url").value = serverBase() || (isNative() ? "http://127.0.0.1:3456" : "");
loadSecureKey().then(async () => {
  $("#server-url").value = serverBase() || (isNative() ? "http://127.0.0.1:3456" : "");
  if (apiKey()) $("#api-key").value = apiKey();
  await refreshDashboard();
  await refreshLanAccess();
  await runDiagnostics();
}).catch((error) => { status(error.message || "初始化失败"); });

const androidAstrBotNote = $("#astrbot-android-runtime-note");
if (isNative() && androidAstrBotNote) androidAstrBotNote.hidden = false;
if (!isNative()) {
  ["#qq-snowluma-install", "#qq-snowluma-start", "#qq-snowluma-stop"].forEach((selector) => {
    const control = $(selector);
    if (control) control.hidden = true;
  });
}
$("#onebot-copy-url")?.addEventListener("click", async () => {
  const value = $("#onebot-ws-url")?.textContent?.trim() || "ws://127.0.0.1:6199/ws";
  try {
    await navigator.clipboard.writeText(value);
    $("#qq-message").textContent = "OneBot 反向 WebSocket 地址已复制。";
  } catch {
    $("#qq-message").textContent = "请手动复制地址：" + value;
  }
});
$("#qq-one-click-start")?.addEventListener("click", async () => {
  const button = $("#qq-one-click-start");
  const plugin = providerPlugin();
  const message = $("#qq-message");
  if (!isNative() || !plugin?.linuxQQDesktopStatus || !plugin?.openLinuxQQDesktop) {
    message.textContent = "Linux QQ 桌面需要在 API Hub Android App 中运行。";
    return;
  }
  button.disabled = true;
  button.textContent = "正在启动…";
  const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
  try {
    if (plugin.astrBotRuntimeStatus && plugin.startAstrBotRuntime && plugin.qqConsoleStatus) {
      let runtime = await plugin.astrBotRuntimeStatus();
      if (!runtime.ubuntuAvailable) {
        if (!plugin.installUbuntuRuntime) throw new Error("当前版本缺少 Ubuntu 自动安装能力，请更新 API Hub。");
        message.textContent = "首次使用：正在安装 Ubuntu ARM64 运行环境…";
        await plugin.installUbuntuRuntime();
        let ubuntuReady = false;
        for (let n = 0; n < 900; n++) {
          await wait(1000);
          runtime = await plugin.astrBotRuntimeStatus();
          if (runtime.ubuntuAvailable) { ubuntuReady = true; break; }
          if (n % 8 === 0) message.textContent = "Ubuntu ARM64 正在下载、校验并解压…";
        }
        if (!ubuntuReady) {
          const log = await plugin.readAstrBotRuntimeLog?.().catch(() => null);
          throw new Error(log?.text?.split("\n").slice(-12).join("\n") || "Ubuntu 安装超时或 rootfs 未就绪。");
        }
      }
      if (!runtime.astrbotAvailable) {
        if (!plugin.installAstrBotRuntime) throw new Error("当前版本缺少 AstrBot 自动安装能力，请更新 API Hub。");
        message.textContent = "正在自动安装 AstrBot 及其运行依赖…";
        await plugin.installAstrBotRuntime();
        let installed = false;
        for (let n = 0; n < 1800; n++) {
          await wait(1000);
          runtime = await plugin.astrBotRuntimeStatus();
          if (!runtime.installing && runtime.astrbotAvailable) { installed = true; break; }
          if (!runtime.installing && !runtime.astrbotAvailable) {
            const log = await plugin.readAstrBotRuntimeLog?.().catch(() => null);
            throw new Error(log?.text?.split("\n").slice(-12).join("\n") || "AstrBot 自动安装失败。");
          }
        }
        if (!installed) throw new Error("AstrBot 安装超时，请查看本机日志。");
      }
      message.textContent = "正在启动 QQ 酒馆服务并准备扫码窗口…";
      await plugin.startAstrBotRuntime();
      let ready = false;
      for (let i = 0; i < 90; i++) {
        await wait(1000);
        const status = await plugin.qqConsoleStatus();
        if (status.available && status.onebotListener) { ready = true; break; }
      }
      if (!ready) throw new Error("AstrBot 未能在 90 秒内启动 OneBot 6199 服务。请查看 AstrBot 日志。");
    }
    let state = await plugin.linuxQQDesktopStatus();
    if (!state.ubuntuAvailable) throw new Error("请先完成 Ubuntu 与 PRoot 初始化。");
    if (!state.qqInstalled || !state.desktopReady) {
      message.textContent = "首次准备：正在从腾讯官方源下载 Linux QQ，并安装桌面依赖。安装包约 208 MB，请保持网络连接。";
      await plugin.installLinuxQQDesktop();
      let done = false;
      for (let i = 0; i < 360; i++) {
        await wait(2000);
        state = await plugin.linuxQQDesktopStatus();
        if (!state.installing && state.qqInstalled && state.desktopReady) { done = true; break; }
        if (!state.installing && (!state.qqInstalled || !state.desktopReady)) {
          const log = await plugin.readLinuxQQDesktopLog().catch(() => null);
          throw new Error(log?.log?.split("\n").slice(-8).join("\n") || "桌面与 QQ 安装失败。");
        }
      }
      if (!done) throw new Error("安装超过 12 分钟仍未完成。可查看本机安装日志后重试。");
    }
    let protocolState = await plugin.snowLumaRuntimeStatus();
    if (protocolState.installing) {
      message.textContent = "检测到 SnowLuma 正在安装，等待当前安装完成…";
      for (let i = 0; i < 600; i++) {
        await wait(1000);
        protocolState = await plugin.snowLumaRuntimeStatus();
        if (!protocolState.installing) break;
      }
      if (protocolState.installing || !protocolState.installed) throw new Error("SnowLuma 当前安装未能完成，请查看本机日志。");
    }
    if (!protocolState.installed || !state.compatProfileAvailable) {
      if (protocolState.running) {
        await plugin.stopSnowLumaRuntime();
        for (let i = 0; i < 10; i++) {
          await wait(500);
          protocolState = await plugin.snowLumaRuntimeStatus();
          if (!protocolState.running) break;
        }
      }
      message.textContent = "正在准备 SnowLuma ARM64 协议端、Node.js，并配置 QQ 原生兼容启动文件…";
      await plugin.installSnowLumaRuntime();
      let installed = false;
      for (let i = 0; i < 600; i++) {
        await wait(1000);
        protocolState = await plugin.snowLumaRuntimeStatus();
        if (!protocolState.installing && protocolState.installed) { installed = true; break; }
        if (!protocolState.installing && !protocolState.installed) {
          const log = await plugin.readSnowLumaRuntimeLog().catch(() => null);
          throw new Error(log?.text?.split("\n").slice(-10).join("\n") || "SnowLuma 安装或原生兼容配置失败。");
        }
      }
      if (!installed) throw new Error("SnowLuma 安装超过 10 分钟仍未完成。");
    }
    state = await plugin.linuxQQDesktopStatus();
    if (!state.compatProfileAvailable) throw new Error("SnowLuma 已安装，但未生成 QQ 兼容启动配置。请查看 SnowLuma 日志。");
    if (!state.desktopRunning) await plugin.startLinuxDesktop();
    let desktopReady = false;
    for (let i = 0; i < 30; i++) {
      await wait(700);
      try { await plugin.openLinuxQQDesktop(); desktopReady = true; break; }
      catch (_) {}
    }
    if (!desktopReady) throw new Error("noVNC 桌面未能在 21 秒内就绪。");
    if (state.compatProfileAvailable && plugin.snowLumaRuntimeStatus && plugin.startSnowLumaRuntime) {
      let protocol = await plugin.snowLumaRuntimeStatus();
      if (!protocol.installed) throw new Error("SnowLuma 尚未安装，无法启动个人 QQ 协议桥。");
      if (!protocol.running) {
        message.textContent = "正在启动 SnowLuma 个人 QQ 协议端…";
        await plugin.startSnowLumaRuntime();
      }
      let protocolReady = false;
      for (let i = 0; i < 45; i++) {
        await wait(1000);
        protocol = await plugin.snowLumaRuntimeStatus();
        if (protocol.running) {
          try {
            const webui = await plugin.personalQQStatus({ port: protocol.webUiPort || 5099 });
            if (webui.available) { protocolReady = true; break; }
          } catch {}
        }
      }
      if (!protocolReady) throw new Error("SnowLuma 未能在 45 秒内启动。请查看协议端日志。");
      await plugin.startLinuxQQ();
      $("#qq-status").textContent = "等待 QQ 扫码";
      message.textContent = "QQ 酒馆扫码窗口已打开。请用手机 QQ 扫码；账号发现与 OneBot 配置会在登录后自动进行。";
      if (plugin.syncSnowLumaOneBot) {
        let linked = false;
        let consentPending = false;
        for (let attempt = 0; attempt < 180; attempt++) {
          await wait(2000);
          let sync;
          try {
            sync = await plugin.syncSnowLumaOneBot({
              port: protocol.webUiPort || 5099,
              wsUrl: "ws://127.0.0.1:6199/ws"
            });
          } catch (error) {
            const detail = error?.message || "";
            if (detail.includes("初始 WebUI 密码") || detail.includes("启动日志发现")) {
              if (attempt % 5 === 0) message.textContent = "SnowLuma WebUI 已启动，正在等待初始凭据写入本机日志…";
              continue;
            }
            throw error;
          }
          if (sync.consentRequired) {
            consentPending = true;
            $("#qq-runtime-log").textContent = JSON.stringify(sync.agreements || {}, null, 2);
            $("#qq-snowluma-consent").textContent = "查看并确认 SnowLuma 协议";\n            $("#qq-snowluma-consent").hidden = false;
            message.textContent = sync.message + " 请阅读协议后在下方确认；未确认前不会启用协议端。";
            break;
          }
          if (sync.waitingForQrLogin) {
            if (attempt % 5 === 0) message.textContent = "正在等待 QQ 扫码登录…检测到登录后会自动配置 OneBot。";
            continue;
          }
          if (sync.ok) {
            message.textContent = sync.message + " 正在等待 AstrBot 确认真实适配器连接…";
            let connected = false;
            for (let check = 0; check < 30; check++) {
              await wait(2000);
              const live = await plugin.qqConsoleStatus();
              if (live.onebotConnected) { connected = true; break; }
            }
            linked = connected;
            message.textContent = connected
              ? "QQ 账号已发现，OneBot 配置已热重载，AstrBot 已确认适配器连接。最后请实际发送一条私聊，确认消息往返。"
              : "QQ 账号已发现，OneBot 配置已保存，但 AstrBot 尚未确认适配器连接。请查看 AstrBot 与 SnowLuma 日志。";
            break;
          }
          if (sync.message) message.textContent = sync.message;
          break;
        }
        if (!linked && !consentPending) {
          message.textContent += " 若扫码已完成但尚未自动接入，请点击“检查连接”。";
        }
      }
    } else {
      message.textContent = "QQ 扫码桌面已打开，但没有检测到 SnowLuma 兼容启动配置；OneBot 桥接尚未启动。";
      throw new Error("SnowLuma 兼容启动配置缺失，已停止后续 QQ 启动，避免只登录原版 QQ。");
    }
    await refreshAstrBotRuntimeStatus();
    await refreshSnowLumaRuntimeStatus();
  } catch (error) {
    message.textContent = error.message || "启动 QQ 扫码桌面失败";
  } finally { button.disabled = false; button.textContent = "启动 QQ 酒馆 · 扫码登录"; }
});
$("#qq-linux-desktop-install")?.addEventListener("click", async () => {
  const plugin = providerPlugin();
  const message = $("#qq-message");
  if (!isNative() || !plugin?.installLinuxQQDesktop) { message.textContent = "请在 Android App 中安装桌面。"; return; }
  try {
    const state = await plugin.linuxQQDesktopStatus();
    if (!state.ubuntuAvailable) throw new Error("请先安装 Ubuntu。");
    if (state.qqInstalled && state.desktopReady) { message.textContent = "Linux QQ 与桌面依赖已安装。"; return; }
    await plugin.installLinuxQQDesktop();
    message.textContent = "已开始安装桌面依赖与腾讯官方 Linux QQ。请稍后查看状态或日志。";
  } catch (error) { message.textContent = error.message || "安装失败"; }
});
$("#qq-linux-desktop-log")?.addEventListener("click", async () => {
  const plugin = providerPlugin();
  try {
    const result = await plugin.readLinuxQQDesktopLog();
    $("#qq-runtime-log").textContent = result.log || "暂无 Linux QQ 桌面日志。";
    $("#qq-message").textContent = "已读取本机 Linux QQ 桌面日志。";
  } catch (error) { $("#qq-message").textContent = error.message || "读取日志失败"; }
});
$("#qq-linux-desktop-stop")?.addEventListener("click", async () => {
  const plugin = providerPlugin();
  try {
    await plugin.stopLinuxQQDesktop();
    $("#qq-status").textContent = "桌面已停止";
    $("#qq-message").textContent = "已请求停止 Linux QQ 与桌面。";
  } catch (error) { $("#qq-message").textContent = error.message || "停止失败"; }
});
$("#qq-open-personal")?.addEventListener("click", async () => {
  const button = $("#qq-open-personal");
  const message = $("#qq-message");
  const plugin = providerPlugin();
  if (!isNative() || !plugin?.openPersonalQQConsole) {
    message.textContent = "个人 QQ 协议端内嵌窗口需要在 API Hub Android App 中运行。";
    return;
  }
  button.disabled = true;
  message.textContent = "正在检查本机个人 QQ 协议端（127.0.0.1:5099）…";
  try {
    const port = Number($("#qq-protocol-port")?.value || 5099);
    await plugin.openPersonalQQConsole({ port });
    $("#qq-protocol-area")?.classList.add("active");
    $("#qq-status").textContent = "个人 QQ 协议端已打开";
    message.textContent = "协议端 WebUI 已打开。只有完成 QQ 原生客户端接入后，才会出现实际扫码登录流程。登录态由协议端本机保存。";
  } catch (error) {
    message.textContent = error.message || "无法打开个人 QQ 协议端";
    $("#qq-status").textContent = "未连接";
  } finally { button.disabled = false; }
});
$("#qq-open-console")?.addEventListener("click", async () => {
  const button = $("#qq-open-console");
  const message = $("#qq-message");
  const plugin = providerPlugin();
  if (!isNative() || !plugin?.openQQConsole) {
    message.textContent = "AstrBot 内嵌控制台需要在 API Hub Android App 中运行。";
    return;
  }
  button.disabled = true;
  message.textContent = "正在检查并打开本机 AstrBot 控制台…";
  try {
    await plugin.openQQConsole();
    $("#qq-status").textContent = "控制台已打开";
    message.textContent = "已在 API Hub 内打开本机 AstrBot 控制台。请创建 OneBot v11 平台，再让个人 QQ 协议端连接 ws://127.0.0.1:6199/ws。";
  } catch (error) {
    $("#qq-status").textContent = "未连接";
    message.textContent = error.message || "无法打开 AstrBot 控制台";
  } finally { button.disabled = false; }
});
$("#qq-check-status")?.addEventListener("click", async () => {
  const message = $("#qq-message");
  const plugin = providerPlugin();
  if (!isNative() || !plugin?.qqConsoleStatus || !plugin?.personalQQStatus) {
    message.textContent = "当前运行环境不支持完整的个人 QQ 状态检测。";
    return;
  }
  try {
    const port = Number($("#qq-protocol-port")?.value || 5099);
    const [astrbot, protocol, snowLuma] = await Promise.all([
      plugin.qqConsoleStatus(),
      plugin.personalQQStatus({ port }),
      plugin.snowLumaRuntimeStatus ? plugin.snowLumaRuntimeStatus() : Promise.resolve({ running: false })
    ]);
    let sync = null;
    if (snowLuma.running && protocol.available && plugin.syncSnowLumaOneBot) {
      sync = await plugin.syncSnowLumaOneBot({ port, wsUrl: "ws://127.0.0.1:6199/ws" });
    }
    $("#qq-protocol-port").value = String(protocol.port || port);
    $("#qq-status").textContent = astrbot.onebotConnected ? "OneBot 已连接" : (astrbot.available && protocol.available ? "控制台可访问" : "部分服务未启动");
    const bridgeState = astrbot.onebotConnected ? "AstrBot 日志已确认 OneBot v11 适配器连接" : (astrbot.onebotListener ? "6199 端口正在监听，但尚未发现协议端连接日志" : "6199 端口未监听");
    if (sync?.consentRequired) {
      $("#qq-runtime-log").textContent = JSON.stringify(sync.agreements || {}, null, 2);
      $("#qq-snowluma-consent").hidden = false;
    } else if (sync?.ok) {
      $("#qq-snowluma-consent").hidden = true;
    }
    const syncState = sync?.consentRequired ? sync.message
      : sync?.waitingForQrLogin ? sync.message
      : sync?.ok ? sync.message
      : sync?.message ? sync.message : "";
    message.textContent = "AstrBot：" + (astrbot.available ? "运行中" : "未启动") + "；" + bridgeState + "；SnowLuma：" + (snowLuma.running ? "进程运行中" : "未运行") + "；协议端 WebUI：" + (protocol.available ? "可访问" : "不可访问") + "。" + (syncState ? "账号同步：" + syncState + "。" : "") + "连接日志不等于消息已送达，仍需实际私聊验证消息往返。" + (astrbot.connectionLog ? " 最近连接日志：" + astrbot.connectionLog : "");
  } catch (error) {
    $("#qq-status").textContent = "未检测";
    message.textContent = error.message || "检查个人 QQ 连接状态失败";
  }
});


async function refreshAstrBotRuntimeStatus() {
  const plugin = providerPlugin();
  const output = $("#qq-astrbot-runtime-status");
  if (!output) return;
  if (!isNative() || !plugin?.astrBotRuntimeStatus) {
    output.textContent = "仅 Android 原生 App 支持本机 PRoot 运行环境。";
    return;
  }
  try {
    const state = await plugin.astrBotRuntimeStatus();
    output.textContent = "PRoot：" + (state.prootAvailable ? "已就绪" : "缺少 Android ARM64 可执行文件")
      + "；Ubuntu：" + (state.ubuntuAvailable ? "已就绪" : "未安装")
      + "；AstrBot：" + (state.astrbotAvailable ? "已安装" : "未安装")
      + "；安装：" + (state.installing ? "进行中" : "空闲")
      + "；进程：" + (state.running ? "运行中" : "已停止")
      + "；日志：" + (state.logPath || "不可用");
  } catch (error) { output.textContent = error.message || "读取运行环境失败"; }
}
$("#qq-astrbot-start")?.addEventListener("click", async () => {
  const plugin = providerPlugin();
  const button = $("#qq-astrbot-start");
  button.disabled = true;
  try {
    const result = await plugin.startAstrBotRuntime();
    $("#qq-message").textContent = result.message || "已请求启动 AstrBot。";
    await new Promise(resolve => setTimeout(resolve, 900));
    await refreshAstrBotRuntimeStatus();
  } catch (error) { $("#qq-message").textContent = error.message || "启动 AstrBot 失败"; }
  finally { button.disabled = false; }
});
$("#qq-astrbot-stop")?.addEventListener("click", async () => {
  const plugin = providerPlugin();
  const button = $("#qq-astrbot-stop");
  button.disabled = true;
  try {
    await plugin.stopAstrBotRuntime();
    $("#qq-message").textContent = "已请求停止 API Hub 管理的 AstrBot 进程。";
    await refreshAstrBotRuntimeStatus();
  } catch (error) { $("#qq-message").textContent = error.message || "停止 AstrBot 失败"; }
  finally { button.disabled = false; }
});
$("#qq-astrbot-runtime-check")?.addEventListener("click", refreshAstrBotRuntimeStatus);
if (isNative()) { refreshAstrBotRuntimeStatus(); refreshSnowLumaRuntimeStatus(); }


$("#qq-ubuntu-install")?.addEventListener("click", async () => {
  const plugin = providerPlugin();
  const button = $("#qq-ubuntu-install");
  const output = $("#qq-astrbot-runtime-status");
  button.disabled = true;
  button.textContent = "正在下载并校验 Ubuntu…";
  if (output) output.textContent = "正在下载约 64 MB 的 Ubuntu ARM64 rootfs，随后进行 SHA-256 校验和安全解压。请保持 API Hub 在前台。";
  try {
    const result = await plugin.installUbuntuRuntime();
    $("#qq-message").textContent = result.message || "Ubuntu 环境安装完成。";
    await refreshAstrBotRuntimeStatus();
  } catch (error) {
    $("#qq-message").textContent = error.message || "Ubuntu 安装失败";
    if (output) output.textContent = error.message || "Ubuntu 安装失败";
  } finally {
    button.disabled = false;
    button.textContent = "安装 Ubuntu 运行环境";
  }
});

$("#qq-astrbot-install")?.addEventListener("click", async () => {
  const plugin = providerPlugin();
  const button = $("#qq-astrbot-install");
  const output = $("#qq-astrbot-runtime-status");
  button.disabled = true;
  button.textContent = "正在安装 AstrBot…";
  if (output) output.textContent = "正在 Ubuntu 中安装 curl、证书、uv、Python 3.12 和 AstrBot。请保持 API Hub 在前台，过程可能需要较长时间。";
  try {
    const result = await plugin.installAstrBotRuntime();
    $("#qq-message").textContent = result.message || "AstrBot 安装已启动。";
    await new Promise(resolve => setTimeout(resolve, 900));
    for (let attempt = 0; attempt < 1800; attempt++) {
      const state = await plugin.astrBotRuntimeStatus();
      if (!state.installing) break;
      if (output && attempt % 5 === 0) output.textContent = "AstrBot 正在安装中…日志：" + (state.logPath || "本机日志");
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  } catch (error) {
    $("#qq-message").textContent = error.message || "AstrBot 安装启动失败";
  } finally {
    button.disabled = false;
    button.textContent = "安装 AstrBot";
    await refreshAstrBotRuntimeStatus();
  }
});

async function refreshSnowLumaRuntimeStatus() {
  const plugin = providerPlugin();
  if (!isNative() || !plugin?.snowLumaRuntimeStatus) return;
  try {
    const state = await plugin.snowLumaRuntimeStatus();
    const output = $("#qq-snowluma-runtime-status");
    const portInput = $("#qq-protocol-port");
    if (portInput && state.webUiPort) portInput.value = String(state.webUiPort);
    if (output) output.textContent = "SnowLuma：" + (state.installing ? "安装中" : state.running ? "运行中" : state.installed ? "已安装" : "未安装") + "（WebUI 端口 " + (state.webUiPort || 5099) + "）";
  } catch {}
}
$("#qq-snowluma-install")?.addEventListener("click", async () => {
  const button = $("#qq-snowluma-install");
  button.disabled = true;
  button.textContent = "正在下载 SnowLuma…";
  $("#qq-message").textContent = "正在下载并校验 SnowLuma v2.2.1 ARM64 版本与 Node.js 24.24.0 ARM64 运行时，然后在 Ubuntu 中解压。";
  try {
    const plugin = providerPlugin();
    const result = await plugin.installSnowLumaRuntime();
    $("#qq-message").textContent = result.message || "SnowLuma 安装已启动。";
    await new Promise(resolve => setTimeout(resolve, 900));
    for (let attempt = 0; attempt < 600; attempt++) {
      const state = await plugin.snowLumaRuntimeStatus();
      if (!state.installing) break;
      if (attempt % 5 === 0) $("#qq-message").textContent = "SnowLuma 正在安装，已完成下载校验并解压…";
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    const desktop = await plugin.linuxQQDesktopStatus();
    if (!desktop.compatProfileAvailable) {
      const log = await plugin.readSnowLumaRuntimeLog().catch(() => null);
      throw new Error(log?.text?.split("\n").slice(-10).join("\n") || "SnowLuma 已解压，但 QQ 原生兼容配置未生成。请先安装 Linux 桌面依赖后重试。");
    }
  } catch (error) { $("#qq-message").textContent = error.message || "SnowLuma 安装失败"; }
  finally { button.disabled = false; button.textContent = "安装个人 QQ 协议端"; await refreshAstrBotRuntimeStatus(); await refreshSnowLumaRuntimeStatus(); }
});
$("#qq-snowluma-start")?.addEventListener("click", async () => {
  const button = $("#qq-snowluma-start");
  button.disabled = true;
  try {
    await providerPlugin().startSnowLumaRuntime();
    $("#qq-message").textContent = "已请求启动 SnowLuma，正在等待 5099 WebUI。";
    await new Promise(resolve => setTimeout(resolve, 1000));
    await refreshSnowLumaRuntimeStatus();
    let opened = false;
    let lastError = null;
    for (let attempt = 0; attempt < 12 && !opened; attempt++) {
      try {
        await providerPlugin().openPersonalQQConsole({ port: Number($("#qq-protocol-port")?.value || 5099) });
        opened = true;
      } catch (error) {
        lastError = error;
        await new Promise(resolve => setTimeout(resolve, 700));
      }
    }
    if (!opened) throw lastError || new Error("SnowLuma WebUI 尚未就绪");
    $("#qq-protocol-area")?.classList.add("active");
  } catch (error) { $("#qq-message").textContent = error.message || "SnowLuma 启动失败"; }
  finally { button.disabled = false; }
});
$("#qq-snowluma-consent")?.addEventListener("click", async () => {
  const button = $("#qq-snowluma-consent");
  const plugin = providerPlugin();
  button.disabled = true;
  try {
    const port = Number($("#qq-protocol-port")?.value || 5099);
    const accepted = await plugin.acceptSnowLumaAgreements({ port });
    button.hidden = true;
    $("#qq-message").textContent = accepted.message || "协议确认已记录，正在等待 QQ 扫码登录。";
    let completed = false;
    for (let attempt = 0; attempt < 180; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 2000));
      const sync = await plugin.syncSnowLumaOneBot({ port, wsUrl: "ws://127.0.0.1:6199/ws" });
      if (sync.waitingForQrLogin) {
        if (attempt % 5 === 0) $("#qq-message").textContent = "协议已确认，正在等待 QQ 扫码登录…";
        continue;
      }
      if (sync.consentRequired) {
        $("#qq-runtime-log").textContent = JSON.stringify(sync.agreements || {}, null, 2);
        $("#qq-message").textContent = sync.message || "SnowLuma 协议已更新，请重新阅读。";
        break;
      }
      if (sync.ok) {
        $("#qq-message").textContent = "账号已发现，正在等待 AstrBot 确认 OneBot 连接…";
        let connected = false;
        for (let check = 0; check < 30; check++) {
          await new Promise(resolve => setTimeout(resolve, 2000));
          const live = await plugin.qqConsoleStatus();
          if (live.onebotConnected) { connected = true; break; }
        }
        completed = connected;
        $("#qq-message").textContent = connected
          ? "QQ 账号已接入，AstrBot 已确认 OneBot 连接。请再进行一次真实私聊往返验证。"
          : "账号配置已保存，但 AstrBot 尚未确认适配器连接，请检查日志。";
        break;
      }
      $("#qq-message").textContent = sync.message || "QQ 自动接入失败。";
      break;
    }
    if (completed) button.hidden = true;
  } catch (error) {
    $("#qq-message").textContent = error.message || "SnowLuma 协议确认失败";
  } finally { button.disabled = false; }
});
$("#qq-snowluma-stop")?.addEventListener("click", async () => {
  try {
    await providerPlugin().stopSnowLumaRuntime();
    $("#qq-message").textContent = "已请求停止 API Hub 管理的 SnowLuma 进程。";
    await refreshSnowLumaRuntimeStatus();
  } catch (error) { $("#qq-message").textContent = error.message || "停止 SnowLuma 失败"; }
});

$("#qq-read-astrbot-log")?.addEventListener("click", async () => {
  try {
    const result = await providerPlugin().readAstrBotRuntimeLog();
    $("#qq-runtime-log").textContent = result.text || "暂无 AstrBot 日志";
  } catch (error) { $("#qq-runtime-log").textContent = error.message || "读取 AstrBot 日志失败"; }
});
$("#qq-read-snowluma-log")?.addEventListener("click", async () => {
  try {
    const result = await providerPlugin().readSnowLumaRuntimeLog();
    $("#qq-runtime-log").textContent = result.text || "暂无 SnowLuma 日志";
  } catch (error) { $("#qq-runtime-log").textContent = error.message || "读取 SnowLuma 日志失败"; }
});
