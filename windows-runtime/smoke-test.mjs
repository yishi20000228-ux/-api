import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Dpapi, isPlatformSupported } from "@primno/dpapi";

const root = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.join(root, "server.mjs");
const serverSource = await fs.readFile(serverPath, "utf8");
if (serverSource.includes("create-new-chat-button") || serverSource.includes("aria-label*=\\\"New chat")) {
  throw new Error("Windows adapter must reuse the pinned provider conversation");
}
if (!serverSource.includes("resetProviderConversation") || !serverSource.includes("/api/session/reset") || !serverSource.includes("conversationResetBlocked")) {
  throw new Error("Windows adapter must expose the verified conversation reset flow");
}
if (!serverSource.includes("pinned conversation history")) {
  throw new Error("Windows adapter must avoid replaying the full API transcript into the pinned chat");
}
if (!serverSource.includes("extractToolCalls") || !serverSource.includes("tool_calls")) {
  throw new Error("Windows adapter must expose the OpenAI-compatible function tool bridge");
}
if (!serverSource.includes("collectImageInputs") || !serverSource.includes("attachDeepSeekImages") || !serverSource.includes("attachChatGPTImages") || !serverSource.includes("attachGeminiFiles") || !serverSource.includes("attachDoubaoImages") || !serverSource.includes("setInputFiles") ||
    !serverSource.includes("attachDeepSeekImages(current, images, signal)") ||
    !serverSource.includes("DeepSeek accepted the file input but no new attachment preview appeared")) {
  throw new Error("Windows adapter must implement evidence-checked, cancellation-aware image upload adapters");
}
if (!serverSource.includes("handleAudioTranscription") || !serverSource.includes("readMultipartForm")) {
  throw new Error("Windows adapter must expose experimental Gemini and Doubao multipart audio transcription");
}
if (!serverSource.includes('selectedProvider === "deepseek" ? "implemented" : "unsupported"')) {
  throw new Error("Windows capability discovery must not label unsupported providers as implemented");
}
if (!serverSource.includes('!["deepseek", "chatgpt", "claude", "gemini", "doubao", "kimi", "qwen"].includes(selectedProvider)')) {
  throw new Error("Windows chat API must route all implemented and experimental image adapters");
}
if (!serverSource.includes("if (body.stream === true && tools.length === 0) {") ||
    !serverSource.includes("controller.signal, images);")) {
  throw new Error("Windows chat API must stream image-only completions through the selected provider adapter");
}
if (!serverSource.includes("if (!stillListed) return { ok: true };") ||
    serverSource.includes("if (!stillListed || location.href !== oldUrl)")) {
  throw new Error("Windows conversation reset must verify old sidebar entry removal, not just navigation");
}
if (!serverSource.includes("async function attachClaudeImages") ||
    !serverSource.includes("Claude accepted the file input but no new attachment preview appeared; refusing to send text-only") ||
    !serverSource.includes("async function sendClaudePrompt(prompt, onChunk, signal, images = [])")) {
  throw new Error("Windows Claude image adapter must be experimental and evidence-checked");
}
if (!serverSource.includes("async function attachKimiImages") ||
    !serverSource.includes("Kimi accepted the file chooser but no new successful image thumbnail appeared") ||
    !serverSource.includes('else if (provider === "kimi") await attachKimiImages(current, attachments, signal)') ||
    !serverSource.includes('"deepseek", "chatgpt", "claude", "gemini", "doubao", "kimi"')) {
  throw new Error("Windows Kimi image adapter must be explicit, experimental and evidence-checked");
}
if (!serverSource.includes("async function waitWithCancellation") ||
    !serverSource.includes("await waitWithCancellation(current, settle, signal)") ||
    !serverSource.includes("await waitWithCancellation(current, 500, signal)")) {
  throw new Error("Windows attachment wait loops must stop promptly when a request is cancelled");
}
if (!serverSource.includes("attachChatGPTImages(current, images, signal)") ||
    !serverSource.includes("attachGeminiFiles(current, attachments, signal)") ||
    !serverSource.includes("attachDoubaoImages(current, attachments, signal)") ||
    !serverSource.includes("waitForAttachmentGrowth(current, evidence, baseline, 12000, signal)")) {
  throw new Error("Image attachment adapters must observe request cancellation while waiting for upload evidence");
}
for (const invariant of [
  "Invalid multipart boundary",
  "Malformed multipart opening boundary",
  "Multipart closing boundary is missing",
  "Exactly one multipart 'file' field is supported",
  "Duplicate multipart field:",
  "exceeds 8 KiB",
  "too many fields",
  "error.statusCode = 413"
]) {
  if (!serverSource.includes(invariant)) throw new Error("Multipart parser is missing safety invariant: " + invariant);
}
const transcriptionRoute = serverSource.indexOf('route === "/v1/audio/transcriptions"');
const audioFallbackRoute = serverSource.indexOf('route.startsWith("/v1/audio/")', transcriptionRoute);
const prematureAudioFallback = serverSource.indexOf('route.startsWith("/v1/audio/")');
if (transcriptionRoute < 0 || audioFallbackRoute < 0 || prematureAudioFallback !== audioFallbackRoute) {
  throw new Error("Gemini transcription route must be checked before the generic unsupported-audio fallback");
}
for (const provider of ["chatgpt", "deepseek", "claude", "doubao", "gemini", "kimi", "qwen"]) {
  if (!serverSource.includes(provider + ": { url:")) throw new Error("Missing Windows web provider adapter: " + provider);
}
const dashboardSource = await fs.readFile(path.join(root, "..", "ui", "index.html"), "utf8");
for (const provider of ["chatgpt", "deepseek", "claude", "doubao", "gemini", "kimi", "qwen"]) {
  if (!dashboardSource.includes('value="' + provider + '"')) throw new Error("Missing provider login option in dashboard: " + provider);
}
const tempLocalAppData = await fs.mkdtemp(path.join(os.tmpdir(), "api-hub-smoke-"));
const origin = "http://127.0.0.1:3456";
const legacyKey = "sk-local-" + "L".repeat(43);
await fs.mkdir(path.join(tempLocalAppData, "APIHub"), { recursive: true });
await fs.writeFile(path.join(tempLocalAppData, "APIHub", "config.json"), JSON.stringify({ apiKey: legacyKey }), "utf8");
const child = spawn(process.execPath, [serverPath], {
  cwd: root,
  env: { ...process.env, LOCALAPPDATA: tempLocalAppData, API_HUB_SKIP_BROWSER: "1" },
  stdio: ["ignore", "pipe", "pipe"],
  windowsHide: true
});

let childOutput = "";
child.stdout.on("data", chunk => { childOutput += chunk.toString("utf8"); });
child.stderr.on("data", chunk => { childOutput += chunk.toString("utf8"); });

async function waitForHealth() {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(origin + "/health");
      if (response.ok) return await response.json();
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error("Windows local runtime did not start within 20 seconds. Child output: " + childOutput);
}

try {
  const health = await waitForHealth();
  if (health.runtime !== "windows-local" || health.status !== "ok") throw new Error("Unexpected health response");

  const configResponse = await fetch(origin + "/api/runtime/config");
  if (!configResponse.ok) throw new Error("Runtime config endpoint failed");
  const config = await configResponse.json();
  if (config.api_key !== legacyKey) {
    throw new Error("Existing local API key was not preserved during DPAPI migration");
  }
  const storedConfig = JSON.parse(await fs.readFile(path.join(tempLocalAppData, "APIHub", "config.json"), "utf8"));
  if (storedConfig.apiKey || typeof storedConfig.apiKeyProtected !== "string") {
    throw new Error("Windows API key was not stored as a DPAPI-protected value");
  }
  if (!isPlatformSupported) throw new Error("Prebuilt Windows DPAPI binding is unavailable");
  const recoveredKey = Buffer.from(Dpapi.unprotectData(Buffer.from(storedConfig.apiKeyProtected, "base64"), null, "CurrentUser")).toString("utf8");
  if (recoveredKey !== config.api_key) throw new Error("DPAPI could not recover the local API key for the current Windows user");

  const unauthorized = await fetch(origin + "/v1/models");
  if (unauthorized.status !== 401) throw new Error("Unauthenticated model request was not rejected");

  const unauthenticatedReset = await fetch(origin + "/api/session/reset", { method: "POST" });
  if (unauthenticatedReset.status !== 401) throw new Error("Unauthenticated conversation reset was not rejected");

  const capabilitiesResponse = await fetch(origin + "/v1/capabilities", {
    headers: { Authorization: "Bearer " + config.api_key }
  });
  const capabilities = await capabilitiesResponse.json();
  if (!capabilitiesResponse.ok || capabilities.tools?.mode !== "prompt_emulated" || capabilities.tools?.native !== false ||
      capabilities.image_input?.supported !== true || capabilities.image_input?.status !== "experimental" ||
      capabilities.audio_input?.supported !== false || capabilities.audio_input?.mode !== "none" ||
      capabilities.audio_input?.native !== false || capabilities.audio_input?.max_bytes !== 0 ||
      capabilities.audio_output?.supported !== false) {
    throw new Error("Capability discovery does not accurately report tool, image and audio support");
  }

  const audioResponse = await fetch(origin + "/v1/audio/speech", {
    method: "POST",
    headers: { Authorization: "Bearer " + config.api_key, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "chatgpt-web", input: "test" })
  });
  if (audioResponse.status !== 501) throw new Error("Unsupported audio endpoint did not return HTTP 501");

  const transcriptionResponse = await fetch(origin + "/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: "Bearer " + config.api_key },
    body: (() => { const form = new FormData(); form.append("model", "chatgpt-web"); form.append("file", new Blob(["mock audio"], { type: "audio/wav" }), "mock.wav"); return form; })()
  });
  if (transcriptionResponse.status !== 501) throw new Error("Gemini/Doubao transcription route must explicitly reject other providers with HTTP 501");

  const unsupported = await fetch(origin + "/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: "Bearer " + config.api_key, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "chatgpt-web",
      messages: [{ role: "user", content: "smoke test" }],
      temperature: 0.2
    })
  });
  const unsupportedBody = await unsupported.json();
  if (unsupported.status !== 400 || !String(unsupportedBody.error?.message || "").includes("temperature")) {
    throw new Error("Unsupported chat parameters were not rejected explicitly");
  }

  const invalidToolSchema = await fetch(origin + "/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: "Bearer " + config.api_key, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "chatgpt-web",
      messages: [{ role: "user", content: "call the tool" }],
      tools: [{ type: "function", function: { name: "lookup", parameters: { type: "string" } } }]
    })
  });
  const invalidToolBody = await invalidToolSchema.json();
  if (invalidToolSchema.status !== 400 || !String(invalidToolBody.error?.message || "").includes("object JSON schema")) {
    throw new Error("Invalid function JSON schema was not rejected before provider execution");
  }

  const requiredWithoutTools = await fetch(origin + "/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: "Bearer " + config.api_key, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "chatgpt-web", messages: [{ role: "user", content: "test" }], tool_choice: "required" })
  });
  const requiredBody = await requiredWithoutTools.json();
  if (requiredWithoutTools.status !== 400 || !String(requiredBody.error?.message || "").includes("at least one function tool")) {
    throw new Error("tool_choice required without tools was not rejected");
  }

  const enableLan = await fetch(origin + "/api/runtime/network", {
    method: "POST",
    headers: { Authorization: "Bearer " + config.api_key, "Content-Type": "application/json" },
    body: JSON.stringify({ lan_access: true })
  });
  if (!enableLan.ok || !(await enableLan.json()).lan_access) throw new Error("LAN access could not be enabled");
  await new Promise(resolve => setTimeout(resolve, 600));
  const lanStateResponse = await fetch(origin + "/api/runtime/network");
  const lanState = await lanStateResponse.json();
  if (!lanStateResponse.ok || lanState.lan_access !== true) throw new Error("LAN access state was not persisted");

  const disableLan = await fetch(origin + "/api/runtime/network", {
    method: "POST",
    headers: { Authorization: "Bearer " + config.api_key, "Content-Type": "application/json" },
    body: JSON.stringify({ lan_access: false })
  });
  if (!disableLan.ok || (await disableLan.json()).lan_access !== false) throw new Error("LAN access could not be disabled");
  await new Promise(resolve => setTimeout(resolve, 600));
  const localConfigResponse = await fetch(origin + "/api/runtime/config");
  if (!localConfigResponse.ok) throw new Error("Loopback runtime configuration was unavailable after LAN disable");

  const exited = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Runtime process did not stop")), 10000);
    child.once("exit", () => { clearTimeout(timer); resolve(); });
    child.once("error", error => { clearTimeout(timer); reject(error); });
  });
  const stopResponse = await fetch(origin + "/api/runtime/shutdown", {
    method: "POST",
    headers: { Authorization: "Bearer " + config.api_key }
  });
  if (!stopResponse.ok) throw new Error("Authenticated shutdown endpoint failed");
  await exited;
  process.stdout.write("Windows runtime smoke test passed: health, DPAPI-protected local key, auth rejection, unsupported-parameter rejection and shutdown.\\n");
} finally {
  if (child.exitCode === null) child.kill();
  await fs.rm(tempLocalAppData, { recursive: true, force: true });
}
