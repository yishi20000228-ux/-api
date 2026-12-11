import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { Dpapi, isPlatformSupported } from "@primno/dpapi";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { astrbotStatus, installAstrBot, startAstrBot, stopAstrBot, astrbotLogs } from "./astrbot-manager.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.resolve(ROOT, "..", "ui");
const DATA_DIR = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "APIHub");
const PROFILE_DIR = path.join(DATA_DIR, "ChromeProfile");
const CONFIG_FILE = path.join(DATA_DIR, "config.json");
let HOST = "127.0.0.1";
const PORT = 3456;
let selectedProvider = "chatgpt";

const PROVIDERS = Object.freeze({
  chatgpt: { url: "https://chatgpt.com/", input: "#prompt-textarea:visible,[contenteditable=true][data-placeholder]:visible,textarea[placeholder]:visible", messages: '[data-message-author-role="assistant"]', send: 'button[data-testid="send-button"]:visible,button[aria-label*="Send"]:visible,form button[type="submit"]:visible', stop: 'button[data-testid="stop-button"]:visible,button[aria-label*="Stop"]:visible' },
  deepseek: { url: "https://chat.deepseek.com/", input: "#chat-input:visible,textarea:visible,[contenteditable=true]:visible", messages: ".ds-markdown", send: 'button[aria-label*="Send" i]:visible,[role="button"][aria-label*="Send" i]:visible,button[title*="Send" i]:visible,div.ds-button.ds-button--primary[role="button"]:visible', stop: 'button[aria-label*="Stop" i]:visible,[role="button"][aria-label*="Stop" i]:visible,button[title*="Stop" i]:visible,[data-testid*="stop" i]:visible' },
  claude: { url: "https://claude.ai/new", input: 'div[data-testid="chat-input"] [contenteditable="true"]:visible,[contenteditable="true"]:visible,textarea:visible', messages: "div.font-claude-response,[data-is-streaming]", send: 'button[aria-label*="Send" i]:visible,button[data-testid="send-button"]:visible', stop: 'button[data-testid="stop-button"]:visible,button[aria-label*="Stop"]:visible' },
  doubao: { url: "https://www.doubao.com/chat/", input: "textarea:visible,[role=textbox]:visible,[contenteditable=true]:visible", messages: '[data-message-author-role="assistant"],[data-testid*=assistant],[class*=assistant][class*=message],[class*=message][class*=assistant],[class*=markdown]', send: 'button[data-testid="chat_input_send_button"]:visible,button[data-testid*=send]:visible,button[aria-label*=发送]:visible,button[title*=发送]:visible', stop: 'button[aria-label*=停止]:visible,button[title*=停止]:visible,button[data-testid*=stop i]:visible,[role=button][aria-label*=停止]:visible,[role=button][aria-label*=Stop i]:visible,button[aria-label*=Stop i]:visible' },
  gemini: { url: "https://gemini.google.com/app", input: 'rich-textarea [contenteditable="true"]:visible,[contenteditable="true"][role="textbox"]:visible,textarea:visible', messages: "model-response .markdown, .model-response-text, message-content", send: 'button[aria-label*="Send" i]:visible,button[aria-label*="发送"]:visible', stop: 'button[aria-label*="Stop" i]:visible,button[aria-label*="停止"]:visible' },
  kimi: { url: "https://www.kimi.com/", input: '[data-testid=msh-chatinput-editor]:visible,[role=textbox][contenteditable=true]:visible,[data-testid=chat-input][contenteditable=true]:visible,div[contenteditable=true]:visible,textarea[name=message]:visible,textarea:visible', messages: ".chat-content-item-assistant,.segment-assistant", send: 'button[aria-label=Submit]:visible,button[aria-label*=发送]:visible,button[type=submit]:visible,button[data-testid*=send]:visible', stop: 'button[aria-label*=Stop i]:visible,button[aria-label*=停止]:visible,button[title*=停止]:visible' },
  qwen: { url: "https://chat.qwen.ai/", input: '[role=textbox][contenteditable=true]:visible,#chat-input:visible,textarea.text-area-box-web:visible,textarea.message-input-textarea:visible,[contenteditable=true]:visible,textarea:visible', messages: ".chat-answers-card-wrap,.answer-common-card,.qk-markdown-react,.markdown-pc-special-class,[class*=message-select-wrapper-answer]", send: 'button[aria-label=发送消息]:visible,button[aria-label*=发送]:visible,button[type=submit]:visible,[data-testid*=send]:visible', stop: 'button[aria-label*=停止]:visible,button[title*=停止]:visible' }
});
function providerUrl(provider) { return PROVIDERS[provider]?.url || PROVIDERS.chatgpt.url; }

function modelId() { return selectedProvider + "-web"; }
const MAX_BODY = 28 * 1024 * 1024;
const MAX_OUTPUT = 16 * 1024 * 1024;

fs.mkdirSync(DATA_DIR, { recursive: true });

function protectApiKey(apiKey) {
  if (!isPlatformSupported) throw new Error("Windows DPAPI is unavailable on this platform");
  return Buffer.from(Dpapi.protectData(Buffer.from(apiKey, "utf8"), null, "CurrentUser")).toString("base64");
}

function unprotectApiKey(protectedKey) {
  if (!isPlatformSupported) throw new Error("Windows DPAPI is unavailable on this platform");
  return Buffer.from(Dpapi.unprotectData(Buffer.from(protectedKey, "base64"), null, "CurrentUser")).toString("utf8");
}

function saveConfig(apiKey, lanAccess = false) {
  const value = { apiKeyProtected: protectApiKey(apiKey), lanAccess: lanAccess === true };
  const temporary = CONFIG_FILE + ".tmp";
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temporary, CONFIG_FILE);
}

function loadConfig() {
  try {
    const value = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
    if (typeof value.apiKeyProtected === "string" && value.apiKeyProtected.length >= 32) {
      const apiKey = unprotectApiKey(value.apiKeyProtected);
      if (apiKey.length >= 32) return { apiKey, lanAccess: value.lanAccess === true };
    }
    // Migrate older plaintext local keys into Windows DPAPI protection.
    if (typeof value.apiKey === "string" && value.apiKey.length >= 32) {
      saveConfig(value.apiKey, value.lanAccess === true);
      return { apiKey: value.apiKey, lanAccess: value.lanAccess === true };
    }
  } catch {}
  const config = { apiKey: "sk-local-" + crypto.randomBytes(32).toString("base64url"), lanAccess: false };
  saveConfig(config.apiKey, config.lanAccess);
  return config;
}
const config = loadConfig();
HOST = config.lanAccess ? "0.0.0.0" : "127.0.0.1";

function firstLanIPv4() {
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry && entry.family === "IPv4" && !entry.internal) return entry.address;
    }
  }
  return "";
}
function isLoopbackRequest(req) {
  const address = String(req.socket.remoteAddress || "");
  return address === "127.0.0.1" || address === "::1" || address.endsWith("::ffff:127.0.0.1");
}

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
let conversationResetBlocked = false;
let activeAbort = null;
let requestQueue = Promise.resolve();
async function acquireRequestSlot() {
  let release;
  const previous = requestQueue;
  requestQueue = new Promise(resolve => { release = resolve; });
  await previous;
  return release;
}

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
  const expectedOrigin = new URL(providerUrl(provider)).origin;
  if (openLoginPage || !page.url().startsWith(expectedOrigin + "/")) {
    await page.goto(providerUrl(provider), { waitUntil: "domcontentloaded" });
  }
  return page;
}

async function sessionStatus() {
  const current = await ensureBrowser(false);
  const selector = PROVIDERS[selectedProvider]?.input || PROVIDERS.chatgpt.input;
  const input = current.locator(selector).first();
  const ready = await input.count().catch(() => 0) > 0;
  return { provider: selectedProvider, page_ready: ready, url: current.url(), title: await current.title().catch(() => "") };
}

async function openLogin(provider = "chatgpt") {
  if (!PROVIDERS[provider]) throw new Error("Unsupported provider");
  selectedProvider = provider;
  const current = await ensureBrowser(true, provider);
  await current.bringToFront().catch(() => {});
  return { opened: true, provider, url: current.url() };
}


async function resetProviderConversation() {
  const current = await ensureBrowser(false);
  const provider = selectedProvider;
  const oldUrl = current.url();
  const idPatterns = {
    chatgpt: /\/c\/([^/?#]+)/,
    deepseek: /\/(?:a\/)?chat\/s\/([^/?#]+)/,
    claude: /\/chat\/([^/?#]+)/,
    doubao: /\/chat\/([^/?#]+)/,
    gemini: /\/app\/([^/?#]+)/,
    kimi: /\/(?:chat|c)\/([^/?#]+)/,
    qwen: /\/(?:chat|conversation)\/([^/?#]+)/
  };
  if (!idPatterns[provider]) throw new Error("当前服务商暂不支持安全删除会话");
  const match = oldUrl.match(idPatterns[provider]);
  const oldId = match?.[1] || "";
  const existingMessages = ({
    deepseek: ".ds-markdown",
    claude: "div.font-claude-response,[data-is-streaming]",
    doubao: '[data-message-author-role="assistant"],[data-testid*=assistant],[class*=assistant][class*=message],[class*=message][class*=assistant],[class*=markdown]',
    gemini: "model-response .markdown,.model-response-text,message-content",
    kimi: ".chat-content-item-assistant,.segment-assistant",
    qwen: ".chat-answers-card-wrap,.answer-common-card,.qk-markdown-react,.markdown-pc-special-class,[class*=message-select-wrapper-answer]"
  })[provider] || "[data-message-author-role=user],[data-message-author-role=assistant]";
  if (!oldId && await current.locator(existingMessages).count().catch(() => 0)) {
    throw new Error("无法识别当前网页会话 ID，但页面已有聊天内容；为避免留下旧上下文，已停止重置");
  }
  if (oldId) {
    const deleted = await current.evaluate(async ({ oldId, oldUrl }) => {
      const visible = el => !!el && el.getClientRects().length > 0;
      const anchors = [...document.querySelectorAll("a[href]")].filter(a => {
        try { return new URL(a.href, location.href).pathname.includes(oldId); } catch { return false; }
      });
      const link = anchors.find(a => visible(a));
      if (!link) return { ok: false, error: "找不到当前会话在侧边栏中的记录，已停止操作以避免误删其他会话" };
      let row = link;
      for (let depth = 0; depth < 6 && row.parentElement; depth++) {
        if (row.querySelectorAll("button,[role=button]").length) break;
        row = row.parentElement;
      }
      const label = el => [el.getAttribute("aria-label"), el.getAttribute("title"), el.innerText].filter(Boolean).join(" ");
      let menu = [...row.querySelectorAll("button,[role=button]")].find(el => visible(el) && /more|option|menu|更多|选项|菜单/i.test(label(el)));
      if (!menu) {
        row.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 350));
        menu = [...row.querySelectorAll("button,[role=button]")].find(el => visible(el) && /more|option|menu|更多|选项|菜单/i.test(label(el)));
      }
      if (!menu) return { ok: false, error: "找不到当前会话的菜单按钮，未执行删除" };
      menu.click();
      await new Promise(resolve => setTimeout(resolve, 300));
      const deleteItem = [...document.querySelectorAll('[role=menuitem],button,[role=button]')]
        .find(el => visible(el) && /^(delete|删除|移除|remove)(\s|$)/i.test((el.innerText || el.getAttribute("aria-label") || "").trim()));
      if (!deleteItem) return { ok: false, error: "会话菜单中没有识别到删除操作，未执行删除" };
      deleteItem.click();
      await new Promise(resolve => setTimeout(resolve, 250));
      const dialogs = [...document.querySelectorAll('[role=dialog],dialog,[aria-modal=true]')].filter(visible);
      const scope = dialogs[dialogs.length - 1] || document;
      const confirm = [...scope.querySelectorAll("button,[role=button]")].find(el =>
        visible(el) && /^(delete|删除|confirm|确认|移除)$/i.test((el.innerText || el.getAttribute("aria-label") || "").trim()));
      if (!confirm) return { ok: false, error: "未出现可确认的删除对话框，未确认删除" };
      confirm.click();
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        const stillListed = [...document.querySelectorAll("a[href]")].some(a => {
          try { return new URL(a.href, location.href).pathname.includes(oldId); } catch { return false; }
        });
        if (!stillListed) return { ok: true };
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      return { ok: false, error: "服务商未确认旧会话已删除；为避免污染新上下文，已停止重置" };
    }, { oldId, oldUrl });
    if (!deleted?.ok) throw new Error(deleted?.error || "旧会话删除状态无法确认");
  }
  await current.goto(providerUrl(provider), { waitUntil: "domcontentloaded" });
  const composer = ({
    deepseek: "#chat-input:visible,textarea:visible,[contenteditable=true]:visible",
    claude: 'div[data-testid=chat-input] [contenteditable=true]:visible,[contenteditable=true]:visible,textarea:visible',
    doubao: "textarea:visible,[role=textbox]:visible,[contenteditable=true]:visible",
    gemini: 'rich-textarea [contenteditable=true]:visible,[contenteditable=true][role=textbox]:visible,textarea:visible',
    kimi: '[data-testid=msh-chatinput-editor]:visible,[role=textbox][contenteditable=true]:visible,[data-testid=chat-input][contenteditable=true]:visible,div[contenteditable=true]:visible,textarea[name=message]:visible,textarea:visible',
    qwen: '[role=textbox][contenteditable=true]:visible,#chat-input:visible,textarea.text-area-box-web:visible,textarea.message-input-textarea:visible,[contenteditable=true]:visible,textarea:visible'
  })[provider] || "#prompt-textarea:visible,[contenteditable=true][data-placeholder]:visible,textarea[placeholder]:visible";
  await current.locator(composer).first().waitFor({ state: "visible", timeout: 30000 });
  const remainingMessages = await current.locator(existingMessages).count().catch(() => 0);
  if (remainingMessages > 0) throw new Error("新会话校验失败：新页面仍包含聊天消息，拒绝复用以避免旧上下文污染");
  if (oldId && current.url().includes(oldId)) throw new Error("新会话校验失败：页面仍指向旧会话");
  return { reset: true, ok: true, provider, deleted: !!oldId, url: current.url() };
}

function buildPrompt(messages, tools = [], toolChoice = "auto") {
  if (!Array.isArray(messages) || messages.length === 0) throw new Error("messages must be a non-empty array");
  const systems = [];
  let latestUser = "";
  const toolResults = [];
  for (const message of messages) {
    if (!message || !["system", "user", "assistant", "tool"].includes(message.role)) throw new Error("Unsupported message role");
    if (message.role === "system" && typeof message.content === "string" && message.content.trim()) systems.push(message.content);
    if (message.role === "user") {
      toolResults.length = 0;
      if (typeof message.content === "string") latestUser = message.content;
      else if (Array.isArray(message.content)) {
        latestUser = message.content.filter(part => part?.type === "text" && typeof part.text === "string").map(part => part.text).join("\n");
        if (!latestUser.trim() && message.content.some(part => part?.type === "image_url")) latestUser = "Please inspect the attached image(s) and answer the user's question.";
        if (message.content.some(part => !["text", "image_url"].includes(part?.type))) throw new Error("Unsupported multimodal message part");
      } else throw new Error("Message content must be text or an array of text/image_url parts");
    }
    if (message.role === "tool") toolResults.push("Tool result (" + String(message.name || message.tool_call_id || "tool") + "):\n" + (typeof message.content === "string" ? message.content : JSON.stringify(message.content)));
  }
  if (!latestUser.trim() && !toolResults.length) throw new Error("messages must contain a non-empty user message or tool result");
  const parts = systems.map(value => "System instructions: " + value);
  if (toolResults.length) parts.push("Results returned by tools executed by the API client:\n" + toolResults.join("\n\n"));
  if (tools.length) {
    const definitions = tools.filter(t => t && t.type === "function" && t.function && typeof t.function.name === "string");
    if (definitions.length !== tools.length) throw new Error("Only valid function tools are supported");
    const requirement = toolChoice === "required" || (typeof toolChoice === "object" && toolChoice.type === "function")
      ? " You MUST call the required tool and must not answer with ordinary prose."
      : " If no tool is needed, answer normally.";
    parts.push("The API client has these tools available. If a tool is needed, do NOT claim to execute it. Return ONLY one JSON object with this exact shape: {\"tool_calls\":[{\"id\":\"call_unique_id\",\"type\":\"function\",\"function\":{\"name\":\"tool_name\",\"arguments\":\"JSON string\"}}]}. Arguments must match the supplied JSON schema. You may return multiple calls." + requirement + " Tool definitions: " + JSON.stringify(definitions));
  }
  if (latestUser.trim() && toolResults.length === 0) parts.push("User: " + latestUser);
  // The provider page itself stores the pinned conversation history. Re-sending prior turns would duplicate it.
  return parts.join("\n\n");
}

function collectImageInputs(messages) {
  const images = [];
  let totalBytes = 0;
  const last = Array.isArray(messages) ? messages[messages.length - 1] : null;
  if (last?.role !== "user" || !Array.isArray(last.content)) return images;
  for (const part of last.content) {
    if (part?.type !== "image_url") continue;
    const url = typeof part.image_url === "string" ? part.image_url : part.image_url?.url;
    if (typeof url !== "string" || !url.startsWith("data:image/")) throw new Error("Website image adapters accept base64 data:image URLs only; remote image URLs are not fetched");
    const match = url.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i);
    if (!match) throw new Error("Unsupported image data URL. Use PNG, JPEG, WEBP or GIF base64.");
    const bytes = Buffer.from(match[2], "base64");
    if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw new Error("Each image must be between 1 byte and 10 MiB");
    totalBytes += bytes.length;
    if (totalBytes > 20 * 1024 * 1024) throw new Error("Combined image payload must not exceed 20 MiB");
    images.push({ mime: match[1].toLowerCase(), bytes });
    if (images.length > 4) throw new Error("At most 4 images can be sent in one request");
  }
  return images;
}

async function attachDeepSeekImages(current, images, signal) {
  if (!images?.length) return;
  const ensureActive = () => { if (signal?.aborted) throw new Error("Request cancelled"); };
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "api-hub-images-"));
  try {
    const extensions = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif" };
    const files = [];
    for (let i = 0; i < images.length; i++) {
      ensureActive();
      const file = path.join(tempDir, "image-" + i + (extensions[images[i].mime] || ".img"));
      await fs.promises.writeFile(file, images[i].bytes, { mode: 0o600 });
      files.push(file);
    }
    const evidence = 'img[src^="blob:" i],[class*="file-preview" i],[class*="uploaded-file" i],[class*="attachment" i],[data-testid*="file" i]';
    const baseline = await current.locator(evidence).count().catch(() => 0);
    let input = current.locator('input[type="file"]').first();
    if (!(await input.count().catch(() => 0))) {
      const attach = current.locator('button[aria-label*="Attach" i]:visible,button[aria-label*="Upload" i]:visible,button[title*="Upload" i]:visible,[role="button"][aria-label*="Attach" i]:visible').first();
      if (await attach.count().catch(() => 0)) await attach.click();
      await current.waitForTimeout(500);
      ensureActive();
      input = current.locator('input[type="file"]').first();
    }
    await input.waitFor({ state: "attached", timeout: 5000 });
    ensureActive();
    await input.setInputFiles(files);
    if (!await waitForAttachmentGrowth(current, evidence, baseline, 12000, signal)) {
      throw new Error("DeepSeek accepted the file input but no new attachment preview appeared; refusing to send text-only");
    }
  } finally { await fs.promises.rm(tempDir, { recursive: true, force: true }); }
}

function validateToolSchema(value, schema, path = "arguments") {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) throw new Error("Invalid JSON schema for " + path);
  const type = schema.type;
  const valid = type === "object" ? value !== null && typeof value === "object" && !Array.isArray(value)
    : type === "array" ? Array.isArray(value)
    : type === "string" ? typeof value === "string"
    : type === "integer" ? Number.isInteger(value)
    : type === "number" ? typeof value === "number" && Number.isFinite(value)
    : type === "boolean" ? typeof value === "boolean"
    : type === "null" ? value === null : true;
  if (!valid) throw new Error("Tool argument " + path + " must be " + String(type || "valid"));
  if (schema.enum && !schema.enum.some(item => JSON.stringify(item) === JSON.stringify(value))) throw new Error("Tool argument " + path + " is not an allowed enum value");
  if (type === "object") {
    const properties = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
    for (const key of schema.required || []) if (!Object.prototype.hasOwnProperty.call(value, key)) throw new Error("Missing required tool argument: " + path + "." + key);
    for (const [key, item] of Object.entries(value)) {
      if (properties[key]) validateToolSchema(item, properties[key], path + "." + key);
      else if (schema.additionalProperties === false) throw new Error("Unknown tool argument: " + path + "." + key);
      else if (schema.additionalProperties && typeof schema.additionalProperties === "object") validateToolSchema(item, schema.additionalProperties, path + "." + key);
    }
  }
  if (type === "array") {
    if (schema.minItems !== undefined && value.length < schema.minItems) throw new Error("Too few items in " + path);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) throw new Error("Too many items in " + path);
    if (schema.items) value.forEach((item, index) => validateToolSchema(item, schema.items, path + "[" + index + "]"));
  }
  if (type === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) throw new Error("Tool argument " + path + " is too short");
    if (schema.maxLength !== undefined && value.length > schema.maxLength) throw new Error("Tool argument " + path + " is too long");
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) throw new Error("Tool argument " + path + " has an invalid format");
  }
  if ((type === "number" || type === "integer") && schema.minimum !== undefined && value < schema.minimum) throw new Error("Tool argument " + path + " is below minimum");
  if ((type === "number" || type === "integer") && schema.maximum !== undefined && value > schema.maximum) throw new Error("Tool argument " + path + " exceeds maximum");
}

function validateToolDefinitions(tools) {
  for (const tool of tools) {
    if (!tool || tool.type !== "function" || !tool.function || typeof tool.function.name !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(tool.function.name)) throw new Error("Only named function tools with valid names are supported");
    if (!tool.function.parameters || tool.function.parameters.type !== "object") throw new Error("Each function tool must declare an object JSON schema in function.parameters");
  }
  if (new Set(tools.map(tool => tool.function.name)).size !== tools.length) throw new Error("Function tool names must be unique");
}

function extractToolCalls(answer, tools, toolChoice = "auto") {
  if (!tools?.length) return null;
  const allowed = new Set(tools.filter(t => t?.type === "function" && t.function?.name).map(t => t.function.name));
  const candidates = [answer, answer.match(/```(?:json)?\s*([\s\S]*?)\s*```/i)?.[1]].filter(Boolean);
  for (const candidate of candidates) {
    const start = candidate.indexOf("{"), end = candidate.lastIndexOf("}");
    if (start < 0 || end <= start) continue;
    try {
      const parsed = JSON.parse(candidate.slice(start, end + 1));
      if (!Array.isArray(parsed.tool_calls) || !parsed.tool_calls.length) continue;
      return parsed.tool_calls.map((call, index) => {
        const name = call?.function?.name || call?.name;
        if (!allowed.has(name)) throw new Error("Model returned an undeclared tool: " + String(name));
        if (typeof toolChoice === "object" && toolChoice.type === "function" && name !== toolChoice.function.name) throw new Error("Model did not honor the required tool_choice function");
        const raw = call?.function?.arguments ?? call?.arguments ?? "{}";
        const args = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Tool arguments must be a JSON object");
        const definition = tools.find(tool => tool.function.name === name);
        validateToolSchema(args, definition.function.parameters);
        return { id: String(call.id || ("call_" + crypto.randomBytes(8).toString("hex") + "_" + index)), type: "function", function: { name, arguments: JSON.stringify(args) } };
      });
    } catch (error) {
      if (error instanceof SyntaxError) continue;
      throw error;
    }
  }
  if (toolChoice === "required" || (typeof toolChoice === "object" && toolChoice.type === "function")) throw new Error("The model did not return the required tool call");
  return null;
}

function completionPayload(id, answer, tools, toolChoice = "auto") {
  const calls = extractToolCalls(answer, tools, toolChoice);
  return { id, object: "chat.completion", created: Math.floor(Date.now() / 1000), model: modelId(),
    choices: [{ index: 0, message: calls ? { role: "assistant", content: null, tool_calls: calls } : { role: "assistant", content: answer }, finish_reason: calls ? "tool_calls" : "stop" }] };
}

async function sendChatGPTPrompt(prompt, onChunk, signal, images = []) {
  const current = await ensureBrowser(false);
  if (signal?.aborted) throw new Error("Request cancelled");

  // Reuse the provider's pinned conversation; do not create a new chat per API request.
  await current.waitForTimeout(300);
  if (images.length) await attachChatGPTImages(current, images, signal);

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

async function sendDeepSeekPrompt(prompt, onChunk, signal, images = []) {
  const current = await ensureBrowser(false, "deepseek");
  if (signal?.aborted) throw new Error("Request cancelled");

  // Reuse the provider's pinned conversation; do not create a new chat per API request.
  await current.waitForTimeout(300);
  if (images.length) await attachDeepSeekImages(current, images, signal);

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

async function sendClaudePrompt(prompt, onChunk, signal, images = []) {
  const current = await ensureBrowser(false, "claude");
  if (signal?.aborted) throw new Error("Request cancelled");

  // Reuse the provider's pinned conversation; do not create a new chat per API request.
  await current.waitForTimeout(300);
  if (images.length) await withTempImageFiles(images, files => attachClaudeImages(current, files, signal));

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

async function withTempImageFiles(images, callback) {
  if (!images?.length) return callback([]);
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "api-hub-images-"));
  try {
    const extensions = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif" };
    const files = [];
    for (let i = 0; i < images.length; i++) {
      const file = path.join(tempDir, "image-" + i + (extensions[images[i].mime] || ".img"));
      await fs.promises.writeFile(file, images[i].bytes, { mode: 0o600 });
      files.push(file);
    }
    return await callback(files);
  } finally { await fs.promises.rm(tempDir, { recursive: true, force: true }); }
}

async function waitWithCancellation(current, milliseconds, signal) {
  const deadline = Date.now() + milliseconds;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error("Request cancelled");
    await current.waitForTimeout(Math.min(100, deadline - Date.now()));
  }
  if (signal?.aborted) throw new Error("Request cancelled");
}

async function waitForAttachmentGrowth(current, selector, baseline, timeoutMs = 10000, signal) {
  const locator = current.locator(selector);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error("Request cancelled");
    const count = await locator.count().catch(() => 0);
    if (count > baseline) return true;
    await current.waitForTimeout(250);
  }
  if (signal?.aborted) throw new Error("Request cancelled");
  return false;
}

async function attachChatGPTImages(current, images, signal) {
  await withTempImageFiles(images, async files => {
    const evidence = 'button[aria-label*="uploaded image" i],img[src^="blob:" i],img[src*="backend-api/estuary" i],img[src*="backend-api/files" i]';
    const baseline = await current.locator(evidence).count().catch(() => 0);
    const input = current.locator('input[type="file"][accept*="image" i],input[type="file"]').first();
    if (signal?.aborted) throw new Error("Request cancelled");
    await input.waitFor({ state: "attached", timeout: 8000 });
    if (signal?.aborted) throw new Error("Request cancelled");
    await input.setInputFiles(files);
    if (signal?.aborted) throw new Error("Request cancelled");
    if (!await waitForAttachmentGrowth(current, evidence, baseline, 12000, signal)) {
      throw new Error("ChatGPT accepted the file input but no new image attachment evidence appeared; refusing to send text-only");
    }
  });
}

async function attachDoubaoImages(current, files, signal) {
  const evidence = 'img[src^="blob:" i],[class*="image-preview" i],[class*="file-preview" i],[class*="uploaded-file" i],[class*="attachment" i],[data-testid*="file" i],[data-testid*="image" i]';
  const ensureActive = () => { if (signal?.aborted) throw new Error("Request cancelled"); };
  const baseline = await current.locator(evidence).count().catch(() => 0);
  const selectors = [
    'button:has(svg path[d*="M17.3977"]):visible',
    'button[data-testid*="upload" i]:visible',
    'button[data-testid*="attach" i]:visible',
    'button[aria-label*="上传" i]:visible',
    'button[aria-label*="图片" i]:visible',
    'button[aria-label*="附件" i]:visible',
    'button[aria-label*="upload" i]:visible',
    'button[aria-label*="attach" i]:visible',
    '[role="button"][aria-label*="上传" i]:visible',
    '[role="button"][aria-label*="附件" i]:visible'
  ];
  let trigger = null;
  for (let attempt = 0; attempt < 12 && !trigger; attempt++) {
    ensureActive();
    for (const selector of selectors) {
      const candidate = current.locator(selector).first();
      if (await candidate.isVisible().catch(() => false)) { trigger = candidate; break; }
    }
    if (!trigger) await waitWithCancellation(current, 250, signal);
  }
  if (!trigger) throw new Error("Doubao attachment control is unavailable; no upload was attempted");
  ensureActive();
  let chooser = null;
  try {
    [chooser] = await Promise.all([
      current.waitForEvent("filechooser", { timeout: 8000 }),
      trigger.click()
    ]);
  } catch (error) {
    ensureActive();
    const input = current.locator('input[type="file"]').first();
    if (!await input.count().catch(() => 0)) throw new Error("Doubao upload control did not open a file chooser or expose a file input");
    await input.setInputFiles(files);
  }
  if (chooser) {
    ensureActive();
    await chooser.setFiles(files);
  }
  ensureActive();
  if (!await waitForAttachmentGrowth(current, evidence, baseline, 18000, signal)) {
    throw new Error("Doubao accepted the file input but no new image attachment preview appeared; refusing to send text-only");
  }
  await waitWithCancellation(current, 500, signal);
}

async function attachGeminiFiles(current, files, signal) {
  const evidence = 'img[src^="blob:" i],[data-test-id*="file-preview" i],[class*="file-preview" i],[class*="uploaded-file" i],[class*="attachment-chip" i]';
  const baseline = await current.locator(evidence).count().catch(() => 0);
  const menuSelectors = [
    'gem-icon-button[aria-label="Upload & tools"]',
    'button[aria-label="Upload & tools"]',
    '[aria-label="Open upload file menu"]',
    'button[aria-label*="upload file menu" i]'
  ];
  let menu = null;
  for (let attempt = 0; attempt < 8 && !menu; attempt++) {
    for (const selector of menuSelectors) {
      const candidate = current.locator(selector).first();
      if (await candidate.isVisible().catch(() => false)) { menu = candidate; break; }
    }
    if (!menu) await waitWithCancellation(current, 500, signal);
  }
  if (signal?.aborted) throw new Error("Request cancelled");
  if (!menu) throw new Error("Gemini upload menu is unavailable");
  await menu.click({ force: true });
  const items = current.locator('[role="menuitem"]:has-text("Upload files"),button:has-text("Upload from computer"),[role="menuitem"]:has-text("Upload from computer"),button:text-is("Files"),[role="menuitem"]:text-is("Files"),button:has-text("Files")');
  let item = null;
  for (let waited = 0; waited < 6000 && !item; waited += 250) {
    for (const candidate of await items.all()) {
      if (await candidate.isVisible().catch(() => false)) { item = candidate; break; }
    }
    if (!item) await waitWithCancellation(current, 250, signal);
  }
  if (!item) throw new Error("Gemini upload menu opened but no visible file item was found");
  if (signal?.aborted) throw new Error("Request cancelled");
  const [chooser] = await Promise.all([
    current.waitForEvent("filechooser", { timeout: 10000 }),
    item.click({ force: true })
  ]);
  if (signal?.aborted) throw new Error("Request cancelled");
  await chooser.setFiles(files);
  const size = await Promise.all(files.map(file => fs.promises.stat(file).then(stat => stat.size)));
  const settle = Math.min(30000, 1500 + Math.round(size.reduce((a,b)=>a+b,0) / 1024 / 1024) * 1000);
  await waitWithCancellation(current, settle, signal);
  if (!await waitForAttachmentGrowth(current, evidence, baseline, 8000, signal)) {
    throw new Error("Gemini accepted the file chooser but no new attachment preview appeared; refusing to send text-only");
  }
}

async function attachClaudeImages(current, files, signal) {
  const evidence = 'img[src^="blob:" i],[class*="file-preview" i],[class*="attachment" i],[data-testid*="attachment" i],[aria-label*="attachment" i]';
  const baseline = await current.locator(evidence).count().catch(() => 0);
  if (signal?.aborted) throw new Error("Request cancelled");
  let input = current.locator('input[type="file"]').first();
  if (await input.count().catch(() => 0)) {
    await input.setInputFiles(files);
  } else {
    const trigger = current.locator('button[aria-label*="Attach" i],button[aria-label*="Add" i],button[title*="Attach" i],button[aria-label*="附件"],button[aria-label*="添加"],[data-testid*="attach" i]').first();
    if (!await trigger.isVisible().catch(() => false)) throw new Error("Claude attachment menu button is unavailable");
    await trigger.click({ force: true });
    const candidates = current.locator('[role="menuitem"],button,[role="button"]');
    let item = null;
    for (let waited = 0; waited < 8000 && !item; waited += 250) {
      if (signal?.aborted) throw new Error("Request cancelled");
      for (const candidate of await candidates.all()) {
        const label = await candidate.innerText().catch(() => "");
        if (await candidate.isVisible().catch(() => false) && /upload or add files|upload files|上传文件|添加文件/i.test(label.trim())) {
          item = candidate;
          break;
        }
      }
      if (!item) await waitWithCancellation(current, 250, signal);
    }
    if (!item) throw new Error("Claude attachment menu has no supported upload item");
    if (signal?.aborted) throw new Error("Request cancelled");
    const [chooser] = await Promise.all([
      current.waitForEvent("filechooser", { timeout: 10000 }),
      item.click({ force: true })
    ]);
    if (signal?.aborted) throw new Error("Request cancelled");
    await chooser.setFiles(files);
  }
  if (!await waitForAttachmentGrowth(current, evidence, baseline, 15000, signal)) {
    throw new Error("Claude accepted the file input but no new attachment preview appeared; refusing to send text-only");
  }
}

async function attachKimiImages(current, files, signal) {
  const evidence = '.image-thumbnail.success';
  const baseline = await current.locator(evidence).count().catch(() => 0);
  if (signal?.aborted) throw new Error("Request cancelled");
  const trigger = current.locator('.icon-button.toolkit-trigger-btn,button[aria-label*="Attach" i],button[aria-label*="Upload" i],[data-testid*="attach" i]').first();
  if (!await trigger.isVisible().catch(() => false)) throw new Error("Kimi file upload menu button is unavailable");
  await trigger.click({ force: true });
  const candidates = current.locator('label.toolkit-item,[role="menuitem"],button');
  let item = null;
  for (let waited = 0; waited < 8000 && !item; waited += 250) {
    if (signal?.aborted) throw new Error("Request cancelled");
    for (const candidate of await candidates.all()) {
      const label = await candidate.innerText().catch(() => "");
      if (await candidate.isVisible().catch(() => false) && /add files\s*&\s*photos|upload or add files|upload files/i.test(label.trim())) {
        item = candidate;
        break;
      }
    }
    if (!item) await waitWithCancellation(current, 250, signal);
  }
  if (!item) throw new Error("Kimi upload menu opened but no supported file item was found");
  if (signal?.aborted) throw new Error("Request cancelled");
  const [chooser] = await Promise.all([
    current.waitForEvent("filechooser", { timeout: 10000 }),
    item.click({ force: true })
  ]);
  if (signal?.aborted) throw new Error("Request cancelled");
  await chooser.setFiles(files);
  if (!await waitForAttachmentGrowth(current, evidence, baseline, 20000, signal)) {
    throw new Error("Kimi accepted the file chooser but no new successful image thumbnail appeared; refusing to send text-only");
  }
}

async function attachQwenImages(current, files, signal) {
  const evidence = 'img[src^="blob:" i],[class*="file-preview" i],[class*="uploaded-file" i],[class*="attachment" i],[data-testid*="file" i],[data-testid*="upload" i]';
  const baseline = await current.locator(evidence).count().catch(() => 0);
  if (signal?.aborted) throw new Error("Request cancelled");
  const input = current.locator('input[type="file"][accept*="image" i],input[type="file"]').first();
  if (await input.count().catch(() => 0)) {
    await input.setInputFiles(files);
  } else {
    const trigger = current.locator('button[aria-label*="Attach" i],button[aria-label*="Upload" i],button[aria-label*="Image" i],button[aria-label*="图片"],button[aria-label*="上传"],button[title*="Upload" i],button[title*="上传"],[data-testid*="upload" i],[data-testid*="attach" i]').first();
    if (!await trigger.isVisible().catch(() => false)) throw new Error("Qwen attachment control is unavailable");
    await trigger.click({ force: true });
    const candidates = current.locator('[role="menuitem"],button,[role="button"],label');
    let item = null;
    for (let waited = 0; waited < 8000 && !item; waited += 250) {
      if (signal?.aborted) throw new Error("Request cancelled");
      for (const candidate of await candidates.all()) {
        const label = ((await candidate.innerText().catch(() => "")) + " " + (await candidate.getAttribute("aria-label").catch(() => ""))).trim();
        if (await candidate.isVisible().catch(() => false) && /upload.*(image|file)|add.*(image|file)|上传.*(图片|文件)|添加.*(图片|文件)|图片/i.test(label)) { item = candidate; break; }
      }
      if (!item) await waitWithCancellation(current, 250, signal);
    }
    if (!item) throw new Error("Qwen upload menu opened but no image/file item was found");
    const [chooser] = await Promise.all([current.waitForEvent("filechooser", { timeout: 10000 }), item.click({ force: true })]);
    if (signal?.aborted) throw new Error("Request cancelled");
    await chooser.setFiles(files);
  }
  if (!await waitForAttachmentGrowth(current, evidence, baseline, 15000, signal)) {
    throw new Error("Qwen accepted the file input but no new attachment preview appeared; refusing to send text-only");
  }
}

async function sendConfiguredWebPrompt(provider, prompt, onChunk, signal, attachments = []) {
  const cfg = PROVIDERS[provider];
  if (!cfg) throw new Error("Unsupported provider adapter: " + provider);
  const current = await ensureBrowser(false, provider);
  if (signal?.aborted) throw new Error("Request cancelled");
  await current.waitForTimeout(300);
  if (attachments.length) {
    if (provider === "gemini") await attachGeminiFiles(current, attachments, signal);
    else if (provider === "doubao") await attachDoubaoImages(current, attachments, signal);
    else if (provider === "kimi") await attachKimiImages(current, attachments, signal);
    else if (provider === "qwen") await attachQwenImages(current, attachments, signal);
    else throw new Error("This provider has no verified file upload adapter");
  }
  const messages = () => current.locator(cfg.messages);
  const before = await messages().count().catch(() => 0);
  const input = current.locator(cfg.input).first();
  await input.waitFor({ state: "visible", timeout: 30000 });
  await input.fill(prompt);
  const send = current.locator(cfg.send).first();
  if (await send.count().catch(() => 0)) await send.click();
  else await input.press("Enter");
  let lastText = "", stableSince = 0;
  const started = Date.now();
  while (Date.now() - started < 180000) {
    if (signal?.aborted) { await current.locator(cfg.stop).first().click().catch(() => {}); throw new Error("Request cancelled"); }
    if (provider === "doubao") {
      const notices = await current.locator('[role="alert"],[data-testid*="toast" i],[class*="toast" i]').allInnerTexts().catch(() => []);
      const notice = notices.join(" ");
      if (/请求频繁|操作频繁|稍后再试|服务繁忙|请完成验证|安全验证|验证码|rate limit|too many requests/i.test(notice)) {
        throw new Error("Doubao reported a rate limit or verification notice; complete any required check in the visible browser and retry later");
      }
    }
    const count = await messages().count().catch(() => 0);
    if (count > before) {
      const text = await messages().last().innerText({ timeout: 1000 }).catch(() => "");
      if (text && text.length >= lastText.length) {
        if (!text.startsWith(lastText)) throw new Error(provider + " revised already streamed text; refusing to emit corrupted deltas");
        const delta = text.slice(lastText.length);
        if (delta) {
          lastText = text;
          if (Buffer.byteLength(lastText, "utf8") > MAX_OUTPUT) { await current.locator(cfg.stop).first().click().catch(() => {}); throw new Error("Provider response exceeds 16 MiB"); }
          onChunk(delta);
        }
        const stopCount = await current.locator(cfg.stop).count().catch(() => 0);
        if (lastText && stopCount === 0) { if (!stableSince) stableSince = Date.now(); if (Date.now() - stableSince >= 1800) return lastText; }
        else stableSince = 0;
      }
    }
    await current.waitForTimeout(150);
  }
  await current.locator(cfg.stop).first().click().catch(() => {});
  throw new Error(provider + " response timed out after 180 seconds");
}

async function sendPrompt(prompt, onChunk, signal, images = []) {
  if (images.length && !["deepseek", "chatgpt", "claude", "gemini", "doubao", "kimi", "qwen"].includes(selectedProvider)) {
    throw new Error("Image input is currently available for DeepSeek and experimental ChatGPT, Claude, Gemini, Doubao, Kimi and Qwen web adapters");
  }
  if (selectedProvider === "deepseek") return sendDeepSeekPrompt(prompt, onChunk, signal, images);
  if (selectedProvider === "claude") return sendClaudePrompt(prompt, onChunk, signal, images);
  if (selectedProvider === "chatgpt") return sendChatGPTPrompt(prompt, onChunk, signal, images);
  if (["gemini", "doubao", "kimi", "qwen"].includes(selectedProvider) && images.length) {
    return withTempImageFiles(images, files => sendConfiguredWebPrompt(selectedProvider, prompt, onChunk, signal, files));
  }
  return sendConfiguredWebPrompt(selectedProvider, prompt, onChunk, signal);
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
    if (size > MAX_BODY) throw new Error("Request body exceeds 28 MiB");
    raw += chunk.toString("utf8");
  }
  return JSON.parse(raw || "{}");
}

async function readMultipartForm(req) {
  const contentType = req.headers["content-type"] || "";
  const boundaryMatch = contentType.match(/^multipart\/form-data\s*;\s*boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!boundaryMatch) throw new Error("Expected multipart/form-data with a valid boundary");
  const boundaryText = (boundaryMatch[1] || boundaryMatch[2] || "").trim();
  if (!boundaryText || boundaryText.length > 70 || !/^[0-9A-Za-z'()+_,.\/:=?-]+$/.test(boundaryText)) {
    throw new Error("Invalid multipart boundary");
  }
  const boundary = Buffer.from("--" + boundaryText, "ascii");
  const delimiter = Buffer.from("\r\n--" + boundaryText, "ascii");
  const findDelimiter = (buffer, from) => {
    let at = buffer.indexOf(delimiter, from);
    while (at >= 0) {
      const suffix = buffer.subarray(at + delimiter.length, at + delimiter.length + 2).toString("ascii");
      if (suffix === "--" || suffix === "\r\n") return at;
      at = buffer.indexOf(delimiter, at + 1);
    }
    return -1;
  };
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) {
      const error = new Error("Audio multipart request exceeds 28 MiB");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks);
  const fields = Object.create(null);
  let file = null;
  let cursor = 0;
  if (body.subarray(0, boundary.length).compare(boundary) !== 0 ||
      body.subarray(boundary.length, boundary.length + 2).toString("ascii") !== "\r\n") {
    throw new Error("Malformed multipart opening boundary");
  }
  cursor = boundary.length + 2;
  let closed = false;
  let partCount = 0;
  while (cursor < body.length) {
    if (++partCount > 16) throw new Error("Multipart request contains too many fields");
    const headerEnd = body.indexOf(Buffer.from("\r\n\r\n"), cursor);
    if (headerEnd < 0 || headerEnd - cursor > 16384) throw new Error("Malformed or oversized multipart headers");
    const headers = body.subarray(cursor, headerEnd).toString("latin1");
    const nextDelimiter = findDelimiter(body, headerEnd + 4);
    if (nextDelimiter < 0) throw new Error("Multipart closing boundary is missing");
    const data = body.subarray(headerEnd + 4, nextDelimiter);
    const disposition = headers.match(/^content-disposition:\s*form-data\s*;([^\r\n]+)$/im)?.[1] || "";
    if (!disposition) throw new Error("Multipart part is missing Content-Disposition");
    const name = disposition.match(/(?:^|;)\s*name="([^"]+)"/i)?.[1] || "";
    const filenameMatch = disposition.match(/(?:^|;)\s*filename="([^"]*)"/i);
    if (!name) throw new Error("Multipart part is missing its field name");
    if (filenameMatch || name === "file") {
      if (name !== "file" || file) throw new Error("Exactly one multipart 'file' field is supported");
      const filename = path.basename((filenameMatch?.[1] || "audio-upload").replace(/\\/g, "/"));
      const mime = (headers.match(/^content-type:\s*([^\r\n]+)/im)?.[1] || "application/octet-stream").split(";")[0].trim().toLowerCase();
      file = { filename, mime, bytes: Buffer.from(data) };
    } else {
      if (Object.prototype.hasOwnProperty.call(fields, name)) throw new Error("Duplicate multipart field: " + name);
      if (data.length > 8192) throw new Error("Multipart field '" + name + "' exceeds 8 KiB");
      fields[name] = data.toString("utf8");
    }
    cursor = nextDelimiter + delimiter.length;
    if (body.subarray(cursor, cursor + 2).toString("ascii") === "--") {
      cursor += 2;
      if (body.subarray(cursor, cursor + 2).toString("ascii") === "\r\n") cursor += 2;
      closed = cursor === body.length;
      break;
    }
    if (body.subarray(cursor, cursor + 2).toString("ascii") !== "\r\n") {
      throw new Error("Malformed multipart boundary separator");
    }
    cursor += 2;
  }
  if (!closed) throw new Error("Multipart closing boundary is missing or malformed");
  if (!file || !file.bytes.length) throw new Error("Multipart request must include a non-empty 'file' field");
  return { fields, file };
}

async function generateWebsiteSpeech(provider, input, signal) {
  if (!["doubao", "gemini"].includes(provider) || selectedProvider !== provider) throw new Error("Speech output is available only for the selected Gemini or Doubao adapter");
  const prompt = "请将下面文本逐字原样复述，不要增删、解释、翻译、总结或添加引号。只输出原文：\n\n" + input;
  const chunks = [];
  await sendConfiguredWebPrompt(provider, prompt, chunk => chunks.push(chunk), signal);
  const answer = chunks.join("").trim();
  if (answer !== input.trim()) throw new Error("The selected provider did not reproduce the requested text exactly; refusing to synthesize altered content");
  const current = await ensureBrowser(false, provider);
  const abortCapture = () => current.evaluate(() => window.__apiHubSpeechCancel && window.__apiHubSpeechCancel()).catch(() => {});
  signal?.addEventListener("abort", abortCapture, { once: true });
  try {
  const base64 = await current.evaluate(async () => {
    const visible = el => !!el && el.getClientRects().length > 0 && !el.disabled;
    const messages = [...document.querySelectorAll('[data-message-author-role="assistant"],[data-testid*=assistant],[class*=assistant][class*=message],[class*=message][class*=assistant]')].filter(visible).reverse();
    let speak = null;
    for (const message of messages) {
      speak = [...message.querySelectorAll('button,[role="button"]')].filter(visible).find(el => /朗读|播放语音|语音播放|read aloud|listen|speak/i.test([
        el.getAttribute("aria-label"), el.getAttribute("title"), el.innerText
      ].filter(Boolean).join(" ")));
      if (speak) break;
    }
    if (!speak) throw new Error("Visible read-aloud control was not found");
    if (window.__apiHubSpeechCaptureActive) throw new Error("Speech capture is already active");
    window.__apiHubSpeechCaptureActive = true;
    return await new Promise((resolve, reject) => {
      const originalConnect = AudioNode.prototype.connect;
      const originalStart = window.AudioBufferSourceNode?.prototype.start;
      const originalPlay = window.HTMLMediaElement?.prototype.play;
      let recorder = null, timer = null, endTimer = null, context = null, ownedContext = null, chunks = [], settled = false, activeSources = 0;
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        if (endTimer) clearTimeout(endTimer);
        try { if (recorder && recorder.state !== "inactive") recorder.stop(); } catch {}
        try { AudioNode.prototype.connect = originalConnect; } catch {}
        try { if (originalStart) AudioBufferSourceNode.prototype.start = originalStart; } catch {}
        try { if (originalPlay) HTMLMediaElement.prototype.play = originalPlay; } catch {}
        try { if (ownedContext && ownedContext.state !== "closed") ownedContext.close(); } catch {}
        window.__apiHubSpeechCaptureActive = false;
        delete window.__apiHubSpeechCancel;
      };
      const fail = message => { if (settled) return; settled = true; cleanup(); reject(new Error(message)); };
      const finish = async () => {
        if (settled || !recorder || recorder.state === "inactive") return;
        try { recorder.stop(); } catch { fail("Could not stop Doubao audio capture"); }
      };
      window.__apiHubSpeechCancel = () => fail("Request cancelled");
      const scheduleFinish = () => {
        if (activeSources > 0 || !recorder || recorder.state === "inactive") return;
        if (endTimer) clearTimeout(endTimer);
        endTimer = setTimeout(finish, 1400);
      };
      if (originalStart) AudioBufferSourceNode.prototype.start = function(...args) {
        activeSources++;
        this.addEventListener("ended", () => { activeSources = Math.max(0, activeSources - 1); scheduleFinish(); }, { once: true });
        return originalStart.apply(this, args);
      };
      // Doubao may render read-aloud through an HTML audio element rather than a new AudioBufferSourceNode.
      if (originalPlay) HTMLMediaElement.prototype.play = function(...args) {
        const result = originalPlay.apply(this, args);
        try {
          this.addEventListener("ended", scheduleFinish, { once: true });
          if (!recorder && !ownedContext) {
            const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
            if (AudioContextCtor) {
              ownedContext = new AudioContextCtor();
              const source = ownedContext.createMediaElementSource(this);
              source.connect(ownedContext.destination);
              ownedContext.resume().catch(() => {});
            }
          }
        } catch {}
        return result;
      };
      const toBase64 = bytes => {
        let binary = "";
        for (let offset = 0; offset < bytes.length; offset += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
        }
        return btoa(binary);
      };
      AudioNode.prototype.connect = function(destination, ...args) {
        const result = originalConnect.call(this, destination, ...args);
        try {
          if (!recorder && destination instanceof AudioDestinationNode) {
            context = destination.context;
            const tap = context.createMediaStreamDestination();
            originalConnect.call(this, tap);
            const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "";
            recorder = mime ? new MediaRecorder(tap.stream, { mimeType: mime }) : new MediaRecorder(tap.stream);
            recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
            recorder.onerror = () => fail("Browser audio recorder failed");
            recorder.onstop = async () => {
              if (settled) return;
              try {
                const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
                if (!blob.size || blob.size > 30 * 1024 * 1024) throw new Error("Captured audio is empty or exceeds 30 MiB");
                const encoded = await blob.arrayBuffer();
                const decoder = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(2, 1, 44100);
                const audio = await decoder.decodeAudioData(encoded);
                const channels = Math.min(2, audio.numberOfChannels), frames = audio.length;
                const wav = new ArrayBuffer(44 + frames * channels * 2), view = new DataView(wav);
                const write = (offset, value) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)); };
                write(0, "RIFF"); view.setUint32(4, 36 + frames * channels * 2, true); write(8, "WAVE");
                write(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
                view.setUint16(22, channels, true); view.setUint32(24, audio.sampleRate, true);
                view.setUint32(28, audio.sampleRate * channels * 2, true); view.setUint16(32, channels * 2, true);
                view.setUint16(34, 16, true); write(36, "data"); view.setUint32(40, frames * channels * 2, true);
                const source = Array.from({length: channels}, (_, c) => audio.getChannelData(c));
                let at = 44;
                for (let i = 0; i < frames; i++) for (let c = 0; c < channels; c++) {
                  const sample = Math.max(-1, Math.min(1, source[c][i]));
                  view.setInt16(at, sample < 0 ? sample * 32768 : sample * 32767, true); at += 2;
                }
                const bytes = new Uint8Array(wav);
                if (settled) return; settled = true; cleanup(); resolve(toBase64(bytes));
              } catch (error) { fail(error.message || "Could not convert captured Doubao audio to WAV"); }
            };
            recorder.start(250);
            context.addEventListener("statechange", () => { if (context.state === "closed") finish(); });
          }
        } catch (error) { fail(error.message || "Could not tap Doubao audio output"); }
        return result;
      };
      timer = setTimeout(() => {
        if (recorder && recorder.state !== "inactive") fail("Read-aloud did not signal playback completion within 120 seconds");
        else fail("Read-aloud produced no capturable audio");
      }, 120000);
      try { speak.click(); } catch (error) { fail(error.message || "Could not activate provider read-aloud"); }
    });
  });
  return Buffer.from(base64, "base64");
  } finally {
    signal?.removeEventListener("abort", abortCapture);
  }
}

async function handleWebsiteSpeech(req, res) {
  if (!authorized(req)) return apiError(res, 401, "authentication_error", "Invalid API key");
  if (!["doubao", "gemini"].includes(selectedProvider)) return apiError(res, 501, "unsupported_parameter", "Speech generation is currently implemented only for the experimental Gemini and Doubao website adapters");
  let body;
  try { body = await readJson(req); } catch (error) { return apiError(res, 400, "invalid_request_error", error.message || "Invalid JSON"); }
  if (body.model !== modelId()) return apiError(res, 400, "invalid_request_error", "Required model: " + modelId());
  if (typeof body.input !== "string" || !body.input.trim() || body.input.length > 12000) return apiError(res, 400, "invalid_request_error", "input must be a non-empty string of at most 12000 characters");
  if (body.voice !== undefined && body.voice !== "default") return apiError(res, 400, "unsupported_parameter", "Only the provider's default voice is available through the visible UI");
  if (body.response_format !== undefined && body.response_format !== "wav") return apiError(res, 400, "unsupported_parameter", "Only response_format=wav is supported");
  const unsupported = Object.keys(body).find(key => !["model", "input", "voice", "response_format"].includes(key));
  if (unsupported) return apiError(res, 400, "unsupported_parameter", "Parameter '" + unsupported + "' is not supported");
  const releaseSlot = await acquireRequestSlot();
  busy = true;
  const controller = new AbortController();
  activeAbort = controller;
  res.on("close", () => { if (!res.writableEnded) controller.abort(); });
  try {
    const audio = await generateWebsiteSpeech(selectedProvider, body.input, controller.signal);
    res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": audio.length, "Cache-Control": "no-store" });
    res.end(audio);
  } catch (error) {
    if (!res.writableEnded) apiError(res, 500, "server_error", error.message || "Provider speech generation failed");
  } finally {
    busy = false; activeAbort = null; releaseSlot();
  }
}

async function handleAudioTranscription(req, res) {
  if (!authorized(req)) return apiError(res, 401, "authentication_error", "Invalid API key");
  if (!["gemini", "doubao"].includes(selectedProvider)) return apiError(res, 501, "unsupported_parameter", "Audio transcription is currently available only for the experimental Gemini and Doubao visible web adapters");
  let upload;
  try { upload = await readMultipartForm(req); }
  catch (error) { return apiError(res, error.statusCode || 400, "invalid_request_error", error.message || "Invalid audio upload"); }
  const fields = upload.fields;
  const unsupportedField = Object.keys(fields).find(key => !["model", "prompt", "language", "response_format"].includes(key));
  if (unsupportedField) return apiError(res, 400, "unsupported_parameter", "Multipart field '" + unsupportedField + "' is not supported");
  if (!fields.model || fields.model !== modelId()) return apiError(res, 400, "invalid_request_error", "Required model: " + modelId());
  const responseFormat = fields.response_format || "json";
  if (!["json", "text"].includes(responseFormat)) return apiError(res, 400, "unsupported_parameter", "Only response_format=json and response_format=text are supported");
  const extensions = {
    "audio/wav": ".wav", "audio/x-wav": ".wav", "audio/wave": ".wav",
    "audio/mpeg": ".mp3", "audio/mp3": ".mp3", "audio/ogg": ".ogg", "application/ogg": ".ogg",
    "audio/flac": ".flac", "audio/mp4": ".m4a", "audio/aac": ".aac",
    "audio/webm": ".webm"
  };
  const extension = extensions[upload.file.mime];
  if (!extension) return apiError(res, 400, "invalid_request_error", "Unsupported audio MIME type: " + upload.file.mime);
  if (upload.file.bytes.length > 20 * 1024 * 1024) return apiError(res, 413, "invalid_request_error", "Audio file must not exceed 20 MiB");
  const releaseSlot = await acquireRequestSlot();
  busy = true;
  const controller = new AbortController();
  activeAbort = controller;
  res.on("close", () => { if (!res.writableEnded) controller.abort(); });
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "api-hub-audio-"));
  const filePath = path.join(tempDir, "input" + extension);
  try {
    await fs.promises.writeFile(filePath, upload.file.bytes, { mode: 0o600 });
    const instructions = [
      "Transcribe the attached audio accurately.",
      "Return only the spoken words as plain text. Do not summarize, translate, add commentary or use markdown.",
      fields.language ? "The spoken language is: " + fields.language + "." : "",
      fields.prompt ? "Additional transcription guidance: " + fields.prompt : ""
    ].filter(Boolean).join("\n");
    const chunks = [];
    await sendConfiguredWebPrompt(selectedProvider, instructions, text => chunks.push(text), controller.signal, [filePath]);
    const transcript = chunks.join("").trim();
    if (responseFormat === "text") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Content-Length": Buffer.byteLength(transcript) });
      res.end(transcript);
    } else sendJson(res, 200, { text: transcript });
  } catch (error) {
    if (!res.writableEnded) apiError(res, 500, "server_error", error.message || (selectedProvider + " audio transcription failed"));
  } finally {
    await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    busy = false;
    activeAbort = null;
    releaseSlot();
  }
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
  if (conversationResetBlocked) return apiError(res, 503, "server_error", "Conversation reset is incomplete. Reset the provider conversation before sending more requests.");
  let body;
  try { body = await readJson(req); }
  catch (error) { return apiError(res, 400, "invalid_request_error", error.message || "Invalid JSON"); }

  if (body.model !== modelId()) return apiError(res, 400, "invalid_request_error", "Available model: " + modelId());
  const allowedFields = new Set(["model", "messages", "stream", "tools", "tool_choice"]);
  const unsupported = Object.keys(body).find(key => !allowedFields.has(key));
  if (unsupported) return apiError(res, 400, "unsupported_parameter", "Parameter '" + unsupported + "' is not supported by the website UI adapter");
  if (body.stream !== undefined && typeof body.stream !== "boolean") return apiError(res, 400, "invalid_request_error", "'stream' must be a boolean");
  const tools = body.tools === undefined ? [] : body.tools;
  if (!Array.isArray(tools) || tools.length > 32) return apiError(res, 400, "invalid_request_error", "'tools' must be an array of at most 32 function tools");
  if (body.tool_choice !== undefined && !["auto", "none", "required"].includes(body.tool_choice) &&
      !(typeof body.tool_choice === "object" && body.tool_choice.type === "function" && typeof body.tool_choice.function?.name === "string")) {
    return apiError(res, 400, "invalid_request_error", "Unsupported tool_choice format");
  }
  if (body.tool_choice === "none") tools.splice(0, tools.length);
  const toolChoice = body.tool_choice ?? "auto";
  if (toolChoice === "required" && tools.length === 0) return apiError(res, 400, "invalid_request_error", "tool_choice required needs at least one function tool");
  if (typeof toolChoice === "object" && !tools.some(tool => tool?.function?.name === toolChoice.function.name)) return apiError(res, 400, "invalid_request_error", "tool_choice references an undeclared function");
  try { validateToolDefinitions(tools); }
  catch (error) { return apiError(res, 400, "invalid_request_error", error.message); }
  let prompt, images;
  try {
    prompt = buildPrompt(body.messages, tools, toolChoice);
    images = collectImageInputs(body.messages);
    if (images.length && !["deepseek", "chatgpt", "claude", "gemini", "doubao", "kimi", "qwen"].includes(selectedProvider)) throw new Error("Image input is currently supported by DeepSeek and experimental ChatGPT, Claude, Gemini, Doubao, Kimi and Qwen web adapters");
  } catch (error) { return apiError(res, 400, "invalid_request_error", error.message); }

  const releaseSlot = await acquireRequestSlot();
  busy = true;
  const id = "chatcmpl-" + crypto.randomBytes(12).toString("hex");
  const controller = new AbortController();
  activeAbort = controller;
  res.on("close", () => { if (!res.writableEnded) controller.abort(); });

  if (body.stream === true && tools.length === 0) {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no"
    });
    sse(res, chunk(id, { role: "assistant" }));
    try {
      await sendPrompt(prompt, text => sse(res, chunk(id, { content: text })), controller.signal, images);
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
      releaseSlot();
    }
    return;
  }

  const chunks = [];
  try {
    await sendPrompt(prompt, text => chunks.push(text), controller.signal, images);
    const answer = chunks.join("");
    const payload = completionPayload(id, answer, tools, toolChoice);
    if (body.stream === true) {
      res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "Connection": "keep-alive" });
      const message = payload.choices[0].message;
      sse(res, chunk(id, { role: "assistant" }));
      if (message.tool_calls) {
        sse(res, chunk(id, { tool_calls: message.tool_calls.map((call, index) => ({ index, id: call.id, type: call.type, function: { name: call.function.name, arguments: "" } })) }));
        message.tool_calls.forEach((call, index) => sse(res, chunk(id, { tool_calls: [{ index, function: { arguments: call.function.arguments } }] })));
      } else if (message.content) sse(res, chunk(id, { content: message.content }));
      sse(res, chunk(id, {}, payload.choices[0].finish_reason));
      res.write("data: [DONE]\n\n"); res.end();
    } else sendJson(res, 200, payload);
  } catch (error) {
    apiError(res, 500, "server_error", error.message || "Provider request failed");
  } finally {
    busy = false;
    activeAbort = null;
    releaseSlot();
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

  const requestOrigin = req.headers.origin || "";
  if (requestOrigin) {
    let originHost = "";
    try { originHost = new URL(requestOrigin).host; } catch {}
    if (!req.headers.host || originHost !== req.headers.host) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Cross-origin requests are not allowed");
    }
  }
  if (req.method === "OPTIONS") {
    res.writeHead(204, { "Access-Control-Allow-Origin": requestOrigin || ("http://127.0.0.1:" + PORT),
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
    if (!isLoopbackRequest(req)) return apiError(res, 403, "permission_error", "Runtime configuration is available only on this device");
    return sendJson(res, 200, { api_key: config.apiKey, base_url: "http://127.0.0.1:" + PORT + "/v1" });
  }
  if (req.method === "GET" && url.pathname === "/api/runtime/network") {
    if (!isLoopbackRequest(req)) return apiError(res, 403, "permission_error", "Network settings are available only on this device");
    const ip = firstLanIPv4();
    return sendJson(res, 200, { lan_access: config.lanAccess === true, lan_url: ip ? "http://" + ip + ":" + PORT + "/v1" : "" });
  }
  if (req.method === "POST" && url.pathname === "/api/runtime/network") {
    if (!isLoopbackRequest(req) || !authorized(req)) return apiError(res, 401, "authentication_error", "Local API key required");
    let body;
    try { body = await readJson(req); } catch { return apiError(res, 400, "invalid_request_error", "Invalid JSON"); }
    if (typeof body.lan_access !== "boolean") return apiError(res, 400, "invalid_request_error", "lan_access must be a boolean");
    config.lanAccess = body.lan_access;
    saveConfig(config.apiKey, config.lanAccess);
    const ip = firstLanIPv4();
    sendJson(res, 200, { lan_access: config.lanAccess, lan_url: config.lanAccess && ip ? "http://" + ip + ":" + PORT + "/v1" : "", restarting: true });
    const nextHost = config.lanAccess ? "0.0.0.0" : "127.0.0.1";
    setTimeout(() => server.close(() => { HOST = nextHost; server.listen(PORT, HOST); }), 250);
    return;
  }
  if (url.pathname.startsWith("/api/runtime/astrbot")) {
    if (!isLoopbackRequest(req)) return apiError(res, 403, "permission_error", "AstrBot management is available only on this device");\n    if (!authorized(req)) return apiError(res, 401, "authentication_error", "Local API key required for AstrBot management");
    if (req.method === "GET" && url.pathname === "/api/runtime/astrbot/status") {
      return sendJson(res, 200, await astrbotStatus());
    }
    if (req.method === "GET" && url.pathname === "/api/runtime/astrbot/logs") {
      return sendJson(res, 200, astrbotLogs());
    }
    if (req.method === "POST" && url.pathname === "/api/runtime/astrbot/install") {
      let body = {};
      try { body = await readJson(req); } catch { return apiError(res, 400, "invalid_request_error", "Invalid JSON"); }
      try { return sendJson(res, 200, await installAstrBot(body.source || "china")); }
      catch (error) { return apiError(res, 500, "server_error", error.message || "AstrBot installation failed"); }
    }
    if (req.method === "POST" && url.pathname === "/api/runtime/astrbot/start") {
      try { return sendJson(res, 200, await startAstrBot()); }
      catch (error) { return apiError(res, 500, "server_error", error.message || "AstrBot start failed"); }
    }
    if (req.method === "POST" && url.pathname === "/api/runtime/astrbot/stop") {
      try { return sendJson(res, 200, await stopAstrBot()); }
      catch (error) { return apiError(res, 500, "server_error", error.message || "AstrBot stop failed"); }
    }
    return apiError(res, 404, "not_found", "AstrBot route not found");
  }
  if (req.method === "POST" && url.pathname === "/api/runtime/shutdown") {
    if (!isLoopbackRequest(req)) return apiError(res, 403, "permission_error", "Shutdown is available only on this device");
    if (!authorized(req)) return apiError(res, 401, "authentication_error", "Invalid API key");
    sendJson(res, 200, { stopping: true });
    setTimeout(async () => {
      try { await context?.close(); } catch {}
      server.close(() => process.exit(0));
    }, 100);
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/session/open") {
    if (!isLoopbackRequest(req)) return apiError(res, 403, "permission_error", "Browser login control is available only on this device");
    try { return sendJson(res, 200, await openLogin(url.searchParams.get("provider") || "chatgpt")); }
    catch (error) { return sendJson(res, 503, { error: error.message || "Browser could not open" }); }
  }
  if (req.method === "POST" && url.pathname === "/api/session/reset") {
    if (!isLoopbackRequest(req)) return apiError(res, 403, "permission_error", "Conversation reset is available only on this device");
    if (!authorized(req)) return apiError(res, 401, "authentication_error", "Invalid API key");
    conversationResetBlocked = true;
    const releaseSlot = await acquireRequestSlot();
    busy = true;
    try {
      const result = await resetProviderConversation();
      conversationResetBlocked = false;
      return sendJson(res, 200, result);
    } catch (error) {
      return sendJson(res, 409, { error: error.message || "Conversation reset failed", reset: false });
    } finally {
      busy = false;
      releaseSlot();
    }
  }
  if (req.method === "GET" && url.pathname === "/api/session/status") {
    if (!isLoopbackRequest(req)) return apiError(res, 403, "permission_error", "Browser session status is available only on this device");
    try { return sendJson(res, 200, await sessionStatus()); }
    catch (error) { return sendJson(res, 503, { error: error.message || "Browser session unavailable" }); }
  }
  if (req.method === "GET" && route === "/v1/capabilities") {
    if (!authorized(req)) return apiError(res, 401, "authentication_error", "Invalid API key");
    return sendJson(res, 200, {
      object: "api_capabilities",
      provider: selectedProvider,
      text: { supported: true, transport: "visible_web_ui" },
      tools: { supported: true, mode: "prompt_emulated", native: false, execution: "api_client" },
      conversation_context: { owner: "provider_website", isolation: "one_active_conversation_per_runtime", reused_between_requests: true, reset: { available: true, mode: "visible_ui_delete_and_verify", endpoint: "/api/session/reset", fail_closed: true } },
      image_input: { supported: ["deepseek", "chatgpt", "claude", "gemini", "doubao", "kimi", "qwen"].includes(selectedProvider), status: ["chatgpt", "claude", "gemini", "doubao", "kimi", "qwen"].includes(selectedProvider) ? "experimental" : selectedProvider === "deepseek" ? "implemented" : "unsupported", formats: ["deepseek", "chatgpt", "claude", "gemini", "doubao", "kimi", "qwen"].includes(selectedProvider) ? ["png", "jpeg", "webp", "gif"] : [], max_images: ["deepseek", "chatgpt", "claude", "gemini", "doubao", "kimi", "qwen"].includes(selectedProvider) ? 4 : 0, live_e2e_verified: false },
      audio_input: { supported: ["gemini", "doubao"].includes(selectedProvider), status: ["gemini", "doubao"].includes(selectedProvider) ? "experimental" : "unsupported", mode: ["gemini", "doubao"].includes(selectedProvider) ? "prompt_mediated_transcription" : "none", native: false, operations: ["gemini", "doubao"].includes(selectedProvider) ? ["transcriptions"] : [], formats: ["gemini", "doubao"].includes(selectedProvider) ? ["wav", "mp3", "ogg", "flac", "m4a", "aac", "webm"] : [], max_bytes: ["gemini", "doubao"].includes(selectedProvider) ? 20971520 : 0, live_e2e_verified: false },
      audio_output: { supported: ["doubao", "gemini"].includes(selectedProvider), status: ["doubao", "gemini"].includes(selectedProvider) ? "experimental" : "unsupported", mode: ["doubao", "gemini"].includes(selectedProvider) ? "visible_ui_read_aloud_capture" : "none", formats: ["doubao", "gemini"].includes(selectedProvider) ? ["wav"] : [], live_e2e_verified: false },
      streaming: { supported: true, transport: "server_sent_events" }
    });
  }
  if (req.method === "GET" && route === "/v1/models") {
    if (!authorized(req)) return apiError(res, 401, "authentication_error", "Invalid API key");
    if (conversationResetBlocked) return apiError(res, 503, "server_error", "Conversation reset is incomplete. Reset the provider conversation before using this session.");
    let ready = false;
    if (process.env.API_HUB_SKIP_BROWSER !== "1") {
      try { ready = (await sessionStatus()).page_ready; } catch {}
    }
    if (!ready) return apiError(res, 503, "server_error", "Open the selected provider and complete official login first");
    return sendJson(res, 200, { object: "list", data: [{ id: modelId(), object: "model", created: Math.floor(Date.now() / 1000), owned_by: selectedProvider + "-web" }] });
  }
  if (req.method === "POST" && route === "/v1/audio/transcriptions") return handleAudioTranscription(req, res);
  if (req.method === "POST" && route === "/v1/audio/speech") return handleWebsiteSpeech(req, res);
  if (req.method === "POST" && route.startsWith("/v1/audio/")) {
    if (!authorized(req)) return apiError(res, 401, "authentication_error", "Invalid API key");
    return apiError(res, 501, "unsupported_parameter", "This audio endpoint is not implemented for the selected website adapter");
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