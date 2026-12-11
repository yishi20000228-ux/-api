import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.resolve(ROOT, "..", "ui");
const DATA_DIR = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "APIHub");
const PROFILE_DIR = path.join(DATA_DIR, "ChromeProfile");
const CONFIG_FILE = path.join(DATA_DIR, "config.json");
const HOST = "127.0.0.1";
const PORT = 3456;
let selectedProvider = "chatgpt";

function providerUrl(provider) {
  if (provider === "deepseek") return "https://chat.deepseek.com/";
  if (provider === "claude") return "https://claude.ai/new";
  return "https://chatgpt.com/";
}

function modelId() { return selectedProvider + "-web"; }
const MAX_BODY = 1024 * 1024;
const MAX_OUTPUT = 16 * 1024 * 1024;

fs.mkdirSync(DATA_DIR, { recursive: true });

const DPAPI_PROTECT_SCRIPT = "$secret = [Console]::In.ReadToEnd(); $secure = ConvertTo-SecureString -String $secret -AsPlainText -Force; [Console]::Out.Write((ConvertFrom-SecureString -SecureString $secure))";
const DPAPI_UNPROTECT_SCRIPT = "$encrypted = [Console]::In.ReadToEnd(); $secure = ConvertTo-SecureString -String $encrypted; $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure); try { [Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }";

function protectApiKey(apiKey) {
  return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", DPAPI_PROTECT_SCRIPT], {
    input: apiKey, encoding: "utf8", windowsHide: true, timeout: 10000
  }).trim();
}

function unprotectApiKey(protectedKey) {
  return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", DPAPI_UNPROTECT_SCRIPT], {
    input: protectedKey, encoding: "utf8", windowsHide: true, timeout: 10000
  }).trim();
}

function saveConfig(apiKey) {
  const value = { apiKeyProtected: protectApiKey(apiKey) };
  const temporary = CONFIG_FILE + ".tmp";
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temporary, CONFIG_FILE);
}

function loadConfig() {
  try {
    const value = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
    if (typeof value.apiKeyProtected === "string" && value.apiKeyProtected.length >= 32) {
      const apiKey = unprotectApiKey(value.apiKeyProtected);
      if (apiKey.length >= 32) return { apiKey };
    }
    // Migrate older plaintext local keys into Windows DPAPI protection.
    if (typeof value.apiKey === "string" && value.apiKey.length >= 32) {
      saveConfig(value.apiKey);
      return { apiKey: value.apiKey };
    }
  } catch {}
  const config = { apiKey: "sk-local-" + crypto.randomBytes(32).toString("base64url") };
  saveConfig(config.apiKey);
  return config;
}
const config = loadConfig();

function chromeCandidates() {
  const local = process.env.LOCALAPPDATA || "";
  const pf = process.env.PROGRAMFILES || "";
  const pfx86 = process.env["PROGRAMFILES(X86)"] || "";
  return [
    path.join(local, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(pfx86, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(pfx86, "Microsoft", "Edge", "Application", "msedge.exe")
  ];
}

function findChrome() {
  return chromeCandidates().find(candidate => fs.existsSync(candidate)) || null;
}

let context = null;
let page = null;
let browserInitPromise = null;
let busy = false;
let activeAbort = null;

async function ensureBrowser(openLoginPage = false, provider = selectedProvider) {
  if (openLoginPage) selectedProvider = provider;

  if (!context) {
    if (!browserInitPromise) {
      browserInitPromise = (async () => {
        const chromePath = findChrome();
        if (!chromePath) throw new Error("未找到 Chrome 或 Edge。请安装 Chrome/Edge 后重试。");
        fs.mkdirSync(PROFILE_DIR, { recursive: true });
        context = await chromium.launchPersistentContext(PROFILE_DIR, {
          executablePath: chromePath,
          headless: false,
          args: ["--no-first-run", "--no-default-browser-check"]
        });
        context.on("close", () => { context = null; page = null; });
        page = context.pages()[0] || await context.newPage();
        return page;
      })().finally(() => { browserInitPromise = null; });
    }
    await browserInitPromise;
  }

  const pages = context.pages();
  if (!page || page.isClosed()) page = pages[0] || await context.newPage();
  if (openLoginPage || !page.url().startsWith(providerUrl(provider))) {
    await page.goto(providerUrl(provider), { waitUntil: "domcontentloaded" });
  }
  return page;
}

async function sessionStatus() {
  const current = await ensureBrowser(false);
  const selector = selectedProvider === "deepseek"
    ? "#chat-input:visible,textarea:visible,[contenteditable=true]:visible"
    : selectedProvider === "claude"
      ? "div[data-testid=chat-input] [contenteditable=true]:visible,[contenteditable=true]:visible,textarea:visible"
      : "#prompt-textarea:visible,[contenteditable=true][data-placeholder]:visible,textarea[placeholder]:visible";
  const input = current.locator(selector).first();
  const ready = await input.count().catch(() => 0) > 0;
  return { provider: selectedProvider, page_ready: ready, url: current.url(), title: await current.title().catch(() => "") };
}

async function openLogin(provider = "chatgpt") {
  if (!["chatgpt", "deepseek", "claude"].includes(provider)) throw new Error("Unsupported provider");
  selectedProvider = provider;
  const current = await ensureBrowser(true, provider);
  await current.bringToFront().catch(() => {});
  return { opened: true, provider, url: current.url() };
}

function buildPrompt(messages) {
  if (!Array.isArray(messages) || messages.length === 0) throw new Error("messages must be a non-empty array");
  const parts = [];
  for (const message of messages) {
    if (!message || !["system", "user", "assistant"].includes(message.role) || typeof message.content !== "string") {
      throw new Error("仅支持纯文本 system、user、assistant 消息");
    }
    const prefix = message.role === "system" ? "System instructions: "
      : message.role === "assistant" ? "Previous assistant response: " : "User: ";
    parts.push(prefix + message.content);
  }
  return parts.join("\n\n");
}

async function sendChatGPTPrompt(prompt, onChunk, signal) {
  const current = await ensureBrowser(false);
  if (signal?.aborted) throw new Error("Request cancelled");

  const newChat = current.locator('button[data-testid="create-new-chat-button"]:visible,a[data-testid="create-new-chat-button"]:visible,button[aria-label*="New chat"]:visible,a[aria-label*="New chat"]:visible').first();
  if (await newChat.count().catch(() => 0)) await newChat.click().catch(() => {});
  await current.waitForTimeout(600);

  const input = current.locator("#prompt-textarea:visible,[contenteditable=true][data-placeholder]:visible,textarea[placeholder]:visible").first();
  await input.waitFor({ state: "visible", timeout: 30000 });
  await input.fill(prompt);
  const send = current.locator('button[data-testid="send-button"]:visible,button[aria-label*="Send"]:visible,form button[type="submit"]:visible').first();
  await send.waitFor({ state: "visible", timeout: 10000 });
  await send.click();

  let lastText = "";
  let stableSince = 0;
  const started = Date.now();
  const assistant = current.locator('[data-message-author-role="assistant"]').last();

  while (Date.now() - started < 180000) {
    if (signal?.aborted) {
      const stop = current.locator('button[data-testid="stop-button"]:visible,button[aria-label*="Stop"]:visible').first();
      await stop.click().catch(() => {});
      throw new Error("Request cancelled");
    }

    const text = await assistant.innerText({ timeout: 1000 }).catch(() => "");
    if (text && text.length >= lastText.length) {
      if (!text.startsWith(lastText)) throw new Error("Provider revised already streamed text; refusing to emit corrupted deltas");
      const delta = text.slice(lastText.length);
      if (delta) {
        lastText = text;
        if (Buffer.byteLength(lastText, "utf8") > MAX_OUTPUT) {
          const stop = current.locator('button[data-testid="stop-button"],button[aria-label*="Stop"]').first();
          await stop.click().catch(() => {});
          throw new Error("Provider response exceeds 16 MiB");
        }
        onChunk(delta);
      }
      const stopCount = await current.locator('button[data-testid="stop-button"],button[aria-label*="Stop"]').count().catch(() => 0);
      if (lastText && stopCount === 0) {
        if (!stableSince) stableSince = Date.now();
        if (Date.now() - stableSince >= 1800) return lastText;
      } else {
        stableSince = 0;
      }
    }
    await current.waitForTimeout(120);
  }
  const stop = current.locator('button[data-testid="stop-button"],button[aria-label*="Stop"]').first();
  await stop.click().catch(() => {});
  throw new Error("Provider response timed out after 180 seconds");
}

async function sendDeepSeekPrompt(prompt, onChunk, signal) {
  const current = await ensureBrowser(false, "deepseek");
  if (signal?.aborted) throw new Error("Request cancelled");

  const fresh = current.locator('[aria-label*="New chat" i]:visible,[title*="New chat" i]:visible,div._5a8ac7a:visible').first();
  if (await fresh.count().catch(() => 0)) await fresh.click().catch(() => {});
  await current.waitForTimeout(600);

  const messages = () => current.locator(".ds-markdown");
  const before = await messages().count().catch(() => 0);
  const input = current.locator("#chat-input:visible,textarea:visible,[contenteditable=true]:visible").first();
  await input.waitFor({ state: "visible", timeout: 30000 });
  await input.fill(prompt);

  const send = current.locator('button[aria-label*="Send" i]:visible,[role="button"][aria-label*="Send" i]:visible,[role="button"][data-state="enabled"][aria-label*="send" i]:visible,button[title*="Send" i]:visible,div.ds-button.ds-button--primary[role="button"]:visible').first();
  if (await send.count().catch(() => 0)) await send.click();
  else await input.press("Enter");

  let lastText = "";
  let stableSince = 0;
  const started = Date.now();
  while (Date.now() - started < 180000) {
    if (signal?.aborted) {
      const stop = current.locator('button[aria-label*="Stop" i]:visible,[role="button"][aria-label*="Stop" i]:visible,button[title*="Stop" i]:visible,[data-testid*="stop" i]:visible').first();
      await stop.click().catch(() => {});
      throw new Error("Request cancelled");
    }

    const count = await messages().count().catch(() => 0);
    if (count > before) {
      const text = await messages().last().innerText({ timeout: 1000 }).catch(() => "");
      if (text && text.length >= lastText.length) {
        if (!text.startsWith(lastText)) throw new Error("DeepSeek revised already streamed text; refusing to emit corrupted deltas");
        const delta = text.slice(lastText.length);
        if (delta) {
          lastText = text;
          if (Buffer.byteLength(lastText, "utf8") > MAX_OUTPUT) {
            const stop = current.locator('button[aria-label*="Stop" i]:visible,[role="button"][aria-label*="Stop" i]:visible,button[title*="Stop" i]:visible,[data-testid*="stop" i]:visible').first();
            await stop.click().catch(() => {});
            throw new Error("Provider response exceeds 16 MiB");
          }
          onChunk(delta);
        }
        const stopCount = await current.locator('button[aria-label*="Stop" i]:visible,[role="button"][aria-label*="Stop" i]:visible,button[title*="Stop" i]:visible,[data-testid*="stop" i]:visible').count().catch(() => 0);
        if (lastText && stopCount === 0) {
          if (!stableSince) stableSince = Date.now();
          if (Date.now() - stableSince >= 1800) return lastText;
        } else stableSince = 0;
      }
    }
    const alerts = await current.locator('[role="alert"],[class*="toast"]').allInnerTexts().catch(() => []);
    if (alerts.some(text => /too frequent|rate limit|slow down|try again later|请求频繁/i.test(text))) {
      throw new Error("DeepSeek rate limit or cooldown message detected");
    }
    await current.waitForTimeout(120);
  }
  const stop = current.locator('button[aria-label*="Stop" i]:visible,[role="button"][aria-label*="Stop" i]:visible,button[title*="Stop" i]:visible,[data-testid*="stop" i]:visible').first();
  await stop.click().catch(() => {});
  throw new Error("DeepSeek response timed out after 180 seconds");
}

async function sendClaudePrompt(prompt, onChunk, signal) {
  const current = await ensureBrowser(false, "claude");
  if (signal?.aborted) throw new Error("Request cancelled");

  const fresh = current.locator('a[href="/new"]:visible,button[aria-label*="New chat" i]:visible').first();
  if (await fresh.count().catch(() => 0)) await fresh.click().catch(() => {});
  await current.waitForTimeout(500);

  const messages = () => current.locator("div.font-claude-response,[data-is-streaming]");
  const before = await messages().count().catch(() => 0);
  const input = current.locator('div[data-testid="chat-input"] [contenteditable="true"]:visible,[contenteditable="true"]:visible,textarea:visible').first();
  await input.waitFor({ state: "visible", timeout: 30000 });
  await input.fill(prompt);

  const send = current.locator('button[aria-label*="Send" i]:visible,button[data-testid="send-button"]:visible').first();
  if (await send.count().catch(() => 0)) await send.click();
  else await input.press("Enter");

  let lastText = "";
  let stableSince = 0;
  const started = Date.now();
  while (Date.now() - started < 180000) {
    if (signal?.aborted) {
      const stop = current.locator('button[data-testid="stop-button"]:visible,button[aria-label*="Stop" i]:visible').first();
      await stop.click().catch(() => {});
      throw new Error("Request cancelled");
    }

    const count = await messages().count().catch(() => 0);
    if (count > before) {
      const text = await messages().last().innerText({ timeout: 1000 }).catch(() => "");
      if (text && text.length >= lastText.length) {
        if (!text.startsWith(lastText)) throw new Error("Claude revised already streamed text; refusing to emit corrupted deltas");
        const delta = text.slice(lastText.length);
        if (delta) {
          lastText = text;
          if (Buffer.byteLength(lastText, "utf8") > MAX_OUTPUT) {
            const stop = current.locator('button[data-testid="stop-button"]:visible,button[aria-label*="Stop" i]:visible').first();
            await stop.click().catch(() => {});
            throw new Error("Provider response exceeds 16 MiB");
          }
          onChunk(delta);
        }
        const stopCount = await current.locator('button[data-testid="stop-button"]:visible,button[aria-label*="Stop" i]:visible').count().catch(() => 0);
        if (lastText && stopCount === 0) {
          if (!stableSince) stableSince = Date.now();
          if (Date.now() - stableSince >= 1800) return lastText;
        } else stableSince = 0;
      }
    }
    await current.waitForTimeout(120);
  }
  const stop = current.locator('button[data-testid="stop-button"]:visible,button[aria-label*="Stop" i]:visible').first();
  await stop.click().catch(() => {});
  throw new Error("Claude response timed out after 180 seconds");
}

async function sendPrompt(prompt, onChunk, signal) {
  if (selectedProvider === "deepseek") return sendDeepSeekPrompt(prompt, onChunk, signal);
  if (selectedProvider === "claude") return sendClaudePrompt(prompt, onChunk, signal);
  return sendChatGPTPrompt(prompt, onChunk, signal);
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function apiError(res, status, type, message) {
  sendJson(res, status, { error: { message, type, param: null, code: status } });
}

async function readJson(req) {
  let raw = "";
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error("Request body exceeds 1 MiB");
    raw += chunk.toString("utf8");
  }
  return JSON.parse(raw || "{}");
}

function authorized(req) {
  const header = req.headers.authorization || "";
  if (!header.toLowerCase().startsWith("bearer ")) return false;
  const supplied = Buffer.from(header.slice(7).trim());
  const expected = Buffer.from(config.apiKey);
  return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
}

function sse(res, value) {
  res.write("data: " + JSON.stringify(value) + "\n\n");
}

function chunk(id, delta, finishReason = null) {
  return {
    id, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: modelId(),
    choices: [{ index: 0, delta, finish_reason: finishReason }]
  };
}

async function handleChat(req, res) {
  if (!authorized(req)) return apiError(res, 401, "authentication_error", "Invalid API key");
  if (busy) return apiError(res, 429, "rate_limit_error", "The local browser session is busy. Retry shortly.");

  let body;
  try { body = await readJson(req); }
  catch (error) { return apiError(res, 400, "invalid_request_error", error.message || "Invalid JSON"); }

  if (body.model !== modelId()) return apiError(res, 400, "invalid_request_error", "Available model: " + modelId());
  const allowedFields = new Set(["model", "messages", "stream"]);
  const unsupported = Object.keys(body).find(key => !allowedFields.has(key));
  if (unsupported) return apiError(res, 400, "unsupported_parameter", "Parameter '" + unsupported + "' is not supported by the website UI adapter");
  if (body.stream !== undefined && typeof body.stream !== "boolean") {
    return apiError(res, 400, "invalid_request_error", "'stream' must be a boolean");
  }

  let prompt;
  try { prompt = buildPrompt(body.messages); }
  catch (error) { return apiError(res, 400, "invalid_request_error", error.message); }

  busy = true;
  const id = "chatcmpl-" + crypto.randomBytes(12).toString("hex");
  const controller = new AbortController();
  activeAbort = controller;
  res.on("close", () => { if (!res.writableEnded) controller.abort(); });

  if (body.stream === true) {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no"
    });
    sse(res, chunk(id, { role: "assistant" }));
    try {
      await sendPrompt(prompt, text => sse(res, chunk(id, { content: text })), controller.signal);
      sse(res, chunk(id, {}, "stop"));
      res.write("data: [DONE]\n\n");
      res.end();
    } catch (error) {
      sse(res, { error: { message: error.message || "Provider request failed", type: "server_error" } });
      res.write("data: [DONE]\n\n");
      res.end();
    } finally {
      busy = false;
      activeAbort = null;
    }
    return;
  }

  const chunks = [];
  try {
    await sendPrompt(prompt, text => chunks.push(text), controller.signal);
    const answer = chunks.join("");
    sendJson(res, 200, {
      id, object: "chat.completion", created: Math.floor(Date.now() / 1000), model: modelId(),
      choices: [{ index: 0, message: { role: "assistant", content: answer }, finish_reason: "stop" }]
    });
  } catch (error) {
    apiError(res, 500, "server_error", error.message || "Provider request failed");
  } finally {
    busy = false;
    activeAbort = null;
  }
}

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".png": "image/png", ".ico": "image/x-icon"
};

async function handle(req, res) {
  const url = new URL(req.url, "http://" + HOST + ":" + PORT);
  let route = url.pathname;
  if (route.startsWith("/api/v1/")) route = route.substring(4);

  const trustedOrigin = "http://" + HOST + ":" + PORT;
  if (req.headers.origin && req.headers.origin !== trustedOrigin) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Cross-origin requests are not allowed");
  }
  if (req.method === "OPTIONS") {
    res.writeHead(204, { "Access-Control-Allow-Origin": trustedOrigin,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Vary": "Origin" });
    return res.end();
  }
  if (req.method === "GET" && route === "/health") {
    let ready = false;
    if (process.env.API_HUB_SKIP_BROWSER !== "1") {
      try { ready = (await sessionStatus()).page_ready; } catch {}
    }
    return sendJson(res, 200, { status: "ok", runtime: "windows-local", provider: selectedProvider, provider_page_ready: ready });
  }
  if (req.method === "GET" && url.pathname === "/api/runtime/config") {
    return sendJson(res, 200, { api_key: config.apiKey, base_url: "http://" + HOST + ":" + PORT + "/v1" });
  }
  if (req.method === "POST" && url.pathname === "/api/runtime/shutdown") {
    if (!authorized(req)) return apiError(res, 401, "authentication_error", "Invalid API key");
    sendJson(res, 200, { stopping: true });
    setTimeout(async () => {
      try { await context?.close(); } catch {}
      server.close(() => process.exit(0));
    }, 100);
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/session/open") {
    try { return sendJson(res, 200, await openLogin(url.searchParams.get("provider") || "chatgpt")); }
    catch (error) { return sendJson(res, 503, { error: error.message || "Browser could not open" }); }
  }
  if (req.method === "GET" && url.pathname === "/api/session/status") {
    try { return sendJson(res, 200, await sessionStatus()); }
    catch (error) { return sendJson(res, 503, { error: error.message || "Browser session unavailable" }); }
  }
  if (req.method === "GET" && route === "/v1/models") {
    if (!authorized(req)) return apiError(res, 401, "authentication_error", "Invalid API key");
    let ready = false;
    if (process.env.API_HUB_SKIP_BROWSER !== "1") {
      try { ready = (await sessionStatus()).page_ready; } catch {}
    }
    if (!ready) return apiError(res, 503, "server_error", "Open the selected provider and complete official login first");
    return sendJson(res, 200, { object: "list", data: [{ id: modelId(), object: "model", created: Math.floor(Date.now() / 1000), owned_by: selectedProvider + "-web" }] });
  }
  if (req.method === "POST" && route === "/v1/chat/completions") return handleChat(req, res);

  if (req.method === "GET") {
    const relative = route === "/" ? "index.html" : route.replace(/^\//, "");
    const file = path.resolve(UI_DIR, relative);
    if (!file.startsWith(UI_DIR + path.sep) && file !== path.join(UI_DIR, "index.html")) {
      res.writeHead(403); return res.end("Forbidden");
    }
    try {
      const data = await fs.promises.readFile(file);
      res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
      return res.end(data);
    } catch {
      res.writeHead(404); return res.end("Not found");
    }
  }

  return apiError(res, 404, "not_found", "Route not found");
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(error => {
    if (!res.headersSent) apiError(res, 500, "server_error", error.message || "Internal error");
    else res.end();
  });
});

server.listen(PORT, HOST, async () => {
  console.log("API Hub Windows local runtime: http://" + HOST + ":" + PORT);
  console.log("OpenAI-compatible Base URL: http://" + HOST + ":" + PORT + "/v1");
  if (process.env.API_HUB_SKIP_BROWSER === "1") {
    console.log("Browser launch skipped for the local runtime smoke test.");
  } else {
    try { await ensureBrowser(true); console.log("Provider browser opened. Sign in, then use the API dashboard."); }
    catch (error) { console.log("Browser setup: " + (error.message || error)); }
  }
});

process.on("SIGINT", () => { activeAbort?.abort(); server.close(); process.exit(0); });
process.on("SIGTERM", () => { activeAbort?.abort(); server.close(); process.exit(0); });
