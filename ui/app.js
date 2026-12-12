"use strict";
const $ = (s) => document.querySelector(s);
let csrfToken = "";
let apiKey = sessionStorage.getItem("api-hub-client-key") || "";
const api = (path) => "/api" + path;
const cookie = (name) => document.cookie.split("; ").find(x => x.startsWith(name + "="))?.slice(name.length + 1) || "";
const adminFetch = (path, options = {}) => fetch(api(path), {
  credentials: "same-origin",
  ...options,
  headers: { "Content-Type": "application/json", ...(options.headers || {}) }
});
function showLogin(message = "") {
  $("#login-panel").hidden = false; $("#app-panel").hidden = true;
  $("#session-state").textContent = "未登录"; $("#login-message").textContent = message;
}
function showApp() {
  $("#login-panel").hidden = true; $("#app-panel").hidden = false;
  $("#session-state").textContent = "管理会话有效";
}
async function checkSession() {
  try {
    const r = await adminFetch("/admin/auth/status");
    const s = await r.json();
    if (s.authenticated) {
      csrfToken = decodeURIComponent(cookie("api_hub_csrf"));
      showApp(); await loadHealth(); await loadRotationStatus();
    } else showLogin();
  } catch (e) { showLogin("无法连接 API 服务：" + e.message); }
}
$("#login-button").addEventListener("click", async () => {
  const button = $("#login-button"); button.disabled = true;
  try {
    const r = await adminFetch("/admin/auth/login", { method: "POST", body: JSON.stringify({ password: $("#login-password").value }) });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error?.message || data.detail || "登录失败");
    csrfToken = data.csrf_token || decodeURIComponent(cookie("api_hub_csrf"));
    if (data.password_rotated && data.new_password) {
      alert("管理密码已按 90 天策略自动轮换。新密码仅显示这一次，请立即保存：\n\n" + data.new_password);
    }
    $("#login-password").value = ""; showApp(); await loadHealth(); await loadRotationStatus();
  } catch (e) { $("#login-message").textContent = e.message; }
  finally { button.disabled = false; }
});
$("#login-password").addEventListener("keydown", e => { if (e.key === "Enter") $("#login-button").click(); });
$("#logout-button").addEventListener("click", async () => {
  try { await adminFetch("/admin/auth/logout", { method: "POST", headers: { "X-CSRF-Token": csrfToken } }); } finally { csrfToken = ""; showLogin(); }
});
async function loadHealth() {
  try {
    const r = await fetch("/health"); const d = await r.json();
    $("#health-value").textContent = d.status === "ok" ? "在线" : "异常";
    $("#health-detail").textContent = "LiteLLM：" + (d.litellm || "未知") + " · Memory：" + (d.memory || "未知");
  } catch (e) { $("#health-value").textContent = "不可用"; $("#health-detail").textContent = e.message; }
}
async function loadRotationStatus() {
  try {
    const r = await adminFetch("/admin/auth/me"); const d = await r.json();
    $("#rotation-status").textContent = "管理密码已使用 " + d.password_age_days + " 天；" + (d.password_rotation_due ? "需要轮换。" : "尚未到期。");
  } catch (e) { $("#rotation-status").textContent = e.message; }
}
async function authorizedFetch(path, options = {}) {
  if (!apiKey) throw new Error("请先输入 API Hub Client Key。");
  return fetch(api(path), { ...options, headers: { Authorization: "Bearer " + apiKey, ...(options.headers || {}) } });
}
$("#client-key").value = apiKey;
$("#client-key").addEventListener("change", e => { apiKey = e.target.value.trim(); sessionStorage.setItem("api-hub-client-key", apiKey); });
$("#load-models").addEventListener("click", async () => {
  try {
    const r = await authorizedFetch("/v1/models"); const d = await r.json();
    if (!r.ok) throw new Error(d.error?.message || "读取模型失败");
    const list = Array.isArray(d.data) ? d.data : [];
    $("#model-count").textContent = String(list.length);
    $("#model-list").innerHTML = list.length ? list.map(m => '<button class="model-item" data-model="' + String(m.id).replace(/[&<>"]/g, "") + '">' + String(m.id).replace(/[&<>"]/g, "") + '</button>').join("") : '<div class="empty">上游未返回可用模型。</div>';
    $("#model-list").querySelectorAll("[data-model]").forEach(b => b.addEventListener("click", () => $("#model-id").value = b.dataset.model));
  } catch (e) { $("#model-list").textContent = e.message; }
});
$("#send-request").addEventListener("click", async () => {
  const out = $("#response-output"); out.textContent = "请求中…";
  try {
    const body = { model: $("#model-id").value.trim(), messages: [{ role: "user", content: $("#prompt").value }], stream: $("#stream").checked };
    if (!body.model) throw new Error("请先填写模型 ID。");
    const r = await authorizedFetch("/v1/chat/completions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) { out.textContent = await r.text(); return; }
    if (!body.stream) { out.textContent = JSON.stringify(await r.json(), null, 2); return; }
    const reader = r.body.getReader(), decoder = new TextDecoder(); let text = "";
    while (true) { const { value, done } = await reader.read(); if (done) break; text += decoder.decode(value, { stream: true }); out.textContent = text; }
  } catch (e) { out.textContent = e.message; }
});
$("#copy-base").addEventListener("click", () => navigator.clipboard.writeText(location.origin + "/api/v1"));
$("#copy-curl").addEventListener("click", () => navigator.clipboard.writeText('curl ' + location.origin + '/api/v1/models -H "Authorization: Bearer YOUR_API_HUB_KEY"'));
$("#rotate-password").addEventListener("click", async () => {
  const message = $("#security-message");
  try {
    const r = await adminFetch("/admin/auth/rotate", { method: "POST", headers: { "X-CSRF-Token": csrfToken }, body: JSON.stringify({ current_password: $("#current-password").value, new_password: $("#new-password").value }) });
    const d = await r.json(); if (!r.ok) throw new Error(d.error?.message || d.detail || "轮换失败");
    csrfToken = d.csrf_token || decodeURIComponent(cookie("api_hub_csrf"));
    $("#current-password").value = ""; $("#new-password").value = "";
    message.textContent = "管理密码已轮换，其他管理会话已注销。";
    await loadRotationStatus();
  } catch (e) { message.textContent = e.message; }
});
checkSession();
