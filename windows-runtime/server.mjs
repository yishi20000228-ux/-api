function buildPrompt(messages, tools = []) {
  if (!Array.isArray(messages) || messages.length === 0) throw new Error("messages must be a non-empty array");
  const systems = [];
  let latestUser = "";
  const toolResults = [];
  for (const message of messages) {
    if (!message || !["system", "user", "assistant", "tool"].includes(message.role)) throw new Error("Unsupported message role");
    if (message.role === "system" && typeof message.content === "string" && message.content.trim()) systems.push(message.content);
    if (message.role === "user") {
      if (typeof message.content !== "string") throw new Error("Image input requires the image-upload adapter; this request is not yet supported");
      latestUser = message.content;
    }
    if (message.role === "tool") toolResults.push("Tool result (" + String(message.name || message.tool_call_id || "tool") + "):\n" + (typeof message.content === "string" ? message.content : JSON.stringify(message.content)));
  }
  if (!latestUser.trim() && !toolResults.length) throw new Error("messages must contain a non-empty user message or tool result");
  const parts = systems.map(value => "System instructions: " + value);
  if (toolResults.length) parts.push("Results returned by tools executed by the API client:\n" + toolResults.join("\n\n"));
  if (tools.length) {
    const definitions = tools.filter(t => t && t.type === "function" && t.function && typeof t.function.name === "string");
    if (definitions.length !== tools.length) throw new Error("Only valid function tools are supported");
    parts.push("The API client has these tools available. If a tool is needed, do NOT claim to execute it. Return ONLY one JSON object with this exact shape: {\\"tool_calls\\":[{\\"id\\":\\"call_unique_id\\",\\"type\\":\\"function\\",\\"function\\":{\\"name\\":\\"tool_name\\",\\"arguments\\":\\"JSON string\\"}}]}. Arguments must match the supplied JSON schema. You may return multiple calls. If no tool is needed, answer normally. Tool definitions: " + JSON.stringify(definitions));
  }
  if (latestUser.trim()) parts.push("User: " + latestUser);
  // The provider page itself stores the pinned conversation history. Re-sending prior turns would duplicate it.
  return parts.join("\n\n");
}

function collectImageInputs(messages) {
  const images = [];
  let totalBytes = 0;
  for (const message of messages || []) {
    if (message?.role !== "user" || !Array.isArray(message.content)) continue;
    for (const part of message.content) {
      if (part?.type !== "image_url") continue;
      const url = typeof part.image_url === "string" ? part.image_url : part.image_url?.url;
      if (typeof url !== "string" || !url.startsWith("data:image/")) {
        throw new Error("DeepSeek Vision currently accepts base64 data:image URLs only; remote image URLs are not fetched");
      }
      const match = url.match(/^data:(image\\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i);
      if (!match) throw new Error("Unsupported image data URL. Use PNG, JPEG, WEBP or GIF base64.");
      const bytes = Buffer.from(match[2], "base64");
      if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw new Error("Each image must be between 1 byte and 10 MiB");
      totalBytes += bytes.length;
      if (totalBytes > 20 * 1024 * 1024) throw new Error("Combined image payload must not exceed 20 MiB");
      images.push({ mime: match[1].toLowerCase(), bytes });
      if (images.length > 4) throw new Error("At most 4 images can be sent in one request");
    }
  }
  return images;
}

async function attachDeepSeekImages(current, images) {
  if (!images?.length) return;
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "api-hub-images-"));
  try {
    const extensions = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif" };
    const files = [];
    for (let i = 0; i < images.length; i++) {
      const file = path.join(tempDir, "image-" + i + (extensions[images[i].mime] || ".img"));
      await fs.promises.writeFile(file, images[i].bytes, { mode: 0o600 });
      files.push(file);
    }
    let input = current.locator('input[type="file"]').first();
    if (!(await input.count().catch(() => 0))) {
      const attach = current.locator('button[aria-label*="Attach" i]:visible,button[aria-label*="Upload" i]:visible,button[title*="Upload" i]:visible,[role="button"][aria-label*="Attach" i]:visible').first();
      if (await attach.count().catch(() => 0)) await attach.click();
      await current.waitForTimeout(500);
      input = current.locator('input[type="file"]').first();
    }
    await input.waitFor({ state: "attached", timeout: 5000 });
    await input.setInputFiles(files);
    await current.waitForTimeout(800);
  } finally {
    await fs.promises.rm(tempDir, { recursive: true, force: true });
  }
}

function extractToolCalls(answer, tools) {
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
        const raw = call?.function?.arguments ?? call?.arguments ?? "{}";
        const args = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Tool arguments must be a JSON object");
        return { id: String(call.id || ("call_" + crypto.randomBytes(8).toString("hex") + "_" + index)), type: "function", function: { name, arguments: JSON.stringify(args) } };
      });
    } catch (error) {
      if (/undeclared tool|Tool arguments/.test(error.message)) throw error;
    }
  }
  return null;
}

function completionPayload(id, answer, tools) {
  const calls = extractToolCalls(answer, tools);
  return { id, object: "chat.completion", created: Math.floor(Date.now() / 1000), model: modelId(),
    choices: [{ index: 0, message: calls ? { role: "assistant", content: null, tool_calls: calls } : { role: "assistant", content: answer }, finish_reason: calls ? "tool_calls" : "stop" }] };
}

async function sendChatGPTPrompt(prompt, onChunk, signal) {
  const current = await ensureBrowser(false);
  if (signal?.aborted) throw new Error("Request cancelled");

  // Reuse the provider's pinned conversation; do not create a new chat per API request.
  await current.waitForTimeout(300);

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
  const stop = current.locator('button[data-testid="stop-button"],button[aria-function buildPrompt(messages, tools = []) {
  if (!Array.isArray(messages) || messages.length === 0) throw new Error("messages must be a non-empty array");
  const systems = [];
  let latestUser = "";
  const toolResults = [];
  for (const message of messages) {
    if (!message || !["system", "user", "assistant", "tool"].includes(message.role)) throw new Error("Unsupported message role");
    if (message.role === "system" && typeof message.content === "string" && message.content.trim()) systems.push(message.content);
    if (message.role === "user") {
      if (typeof message.content === "string") latestUser = message.content;
      else if (Array.isArray(message.content)) {
        latestUser = message.content.filter(part => part?.type === "text" && typeof part.text === "string").map(part => part.text).join("\\n");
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
    parts.push("The API client has these tools available. If a tool is needed, do NOT claim to execute it. Return ONLY one JSON object with this exact shape: {\\"tool_calls\\":[{\\"id\\":\\"call_unique_id\\",\\"type\\":\\"function\\",\\"function\\":{\\"name\\":\\"tool_name\\",\\"arguments\\":\\"JSON string\\"}}]}. Arguments must match the supplied JSON schema. You may return multiple calls. If no tool is needed, answer normally. Tool definitions: " + JSON.stringify(definitions));
  }
  if (latestUser.trim()) parts.push("User: " + latestUser);
  // The provider page itself stores the pinned conversation history. Re-sending prior turns would duplicate it.
  return parts.join("\n\n");
}
e,[data-testid*="stop" i]:visible').first();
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

  // Reuse the provider's pinned conversation; do not create a new chat per API request.
  await current.waitForTimeout(300);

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

async function sendPrompt(prompt, onChunk, signal, images = []) {
  if (images.length && selectedProvider !== "deepseek") throw new Error("Image upload is currently implemented for the DeepSeek web adapter only");
  if (selectedProvider === "deepseek") return sendDeepSeekPrompt(prompt, onChunk, signal, images);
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
  let prompt, images;
  try { prompt = buildPrompt(body.messages, tools); images = collectImageInputs(body.messages); }
  catch (error) { return apiError(res, 400, "invalid_request_error", error.message); }

  const releaseSlot = await acquireRequestSlot();
  busy = true;
  const id = "chatcmpl-" + crypto.randomBytes(12).toString("hex");
  const controller = new AbortController();
  activeAbort = controller;
  res.on("close", () => { if (!res.writableEnded) controller.abort(); });

  if (body.stream === true && tools.length === 0 && images.length === 0) {
    res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "Connection": "keep-alive", "X-Accel-Buffering": "no" });
    sse(res, chunk(id, { role: "assistant" }));
    try {
      await sendPrompt(prompt, text => sse(res, chunk(id, { content: text })), controller.signal);
      sse(res, chunk(id, {}, "stop")); res.write("data: [DONE]\\n\\n"); res.end();
    } catch (error) {
      sse(res, { error: { message: error.message || "Provider request failed", type: "server_error" } });
      res.write("data: [DONE]\\n\\n"); res.end();
    } finally { busy = false; activeAbort = null; releaseSlot(); }
    return;
  }
  const chunks = [];
  try {
    await sendPrompt(prompt, text => chunks.push(text), controller.signal, images);
    const payload = completionPayload(id, chunks.join(""), tools);
    if (body.stream === true) {
      res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "Connection": "keep-alive" });
      const message = payload.choices[0].message;
      sse(res, chunk(id, { role: "assistant" }));
      if (message.tool_calls) {
        sse(res, chunk(id, { tool_calls: message.tool_calls.map((call, index) => ({ index, id: call.id, type: call.type, function: { name: call.function.name, arguments: "" } })) }));
        message.tool_calls.forEach((call, index) => sse(res, chunk(id, { tool_calls: [{ index, function: { arguments: call.function.arguments } }] })));
      } else if (message.content) sse(res, chunk(id, { content: message.content }));
      sse(res, chunk(id, {}, payload.choices[0].finish_reason));
      res.write("data: [DONE]\\n\\n"); res.end();
    } else sendJson(res, 200, payload);
  } catch (error) {
    if (!res.headersSent) apiError(res, 500, "server_error", error.message || "Provider request failed");
    else { sse(res, { error: { message: error.message || "Provider request failed", type: "server_error" } }); res.write("data: [DONE]\\n\\n"); res.end(); }
  } finally { busy = false; activeAbort = null; releaseSlot(); }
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
  if (req.method === "GET" && url.pathname === "/api/session/status") {
    if (!isLoopbackRequest(req)) return apiError(res, 403, "permission_error", "Browser session status is available only on this device");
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

function extractToolCalls(answer, tools) {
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
        const raw = call?.function?.arguments ?? call?.arguments ?? "{}";
        const args = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Tool arguments must be a JSON object");
        return { id: String(call.id || ("call_" + crypto.randomBytes(8).toString("hex") + "_" + index)), type: "function", function: { name, arguments: JSON.stringify(args) } };
      });
    } catch (error) {
      if (/undeclared tool|Tool arguments/.test(error.message)) throw error;
    }
  }
  return null;
}

function completionPayload(id, answer, tools) {
  const calls = extractToolCalls(answer, tools);
  return { id, object: "chat.completion", created: Math.floor(Date.now() / 1000), model: modelId(),
    choices: [{ index: 0, message: calls ? { role: "assistant", content: null, tool_calls: calls } : { role: "assistant", content: answer }, finish_reason: calls ? "tool_calls" : "stop" }] };
}

async function sendChatGPTPrompt(prompt, onChunk, signal) {
  const current = await ensureBrowser(false);
  if (signal?.aborted) throw new Error("Request cancelled");

  // Reuse the provider's pinned conversation; do not create a new chat per API request.
  await current.waitForTimeout(300);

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
  if (images.length) await attachDeepSeekImages(current, images);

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

  // Reuse the provider's pinned conversation; do not create a new chat per API request.
  await current.waitForTimeout(300);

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
  let prompt;
  try { prompt = buildPrompt(body.messages, tools); }
  catch (error) { return apiError(res, 400, "invalid_request_error", error.message); }

  const releaseSlot = await acquireRequestSlot();
  busy = true;
  const id = "chatcmpl-" + crypto.randomBytes(12).toString("hex");
  const controller = new AbortController();
  activeAbort = controller;
  res.on("close", () => { if (!res.writableEnded) controller.abort(); });

  if (body.stream === true && tools.length === 0) {
    res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "Connection": "keep-alive", "X-Accel-Buffering": "no" });
    sse(res, chunk(id, { role: "assistant" }));
    try {
      await sendPrompt(prompt, text => sse(res, chunk(id, { content: text })), controller.signal);
      sse(res, chunk(id, {}, "stop")); res.write("data: [DONE]\\n\\n"); res.end();
    } catch (error) {
      sse(res, { error: { message: error.message || "Provider request failed", type: "server_error" } });
      res.write("data: [DONE]\\n\\n"); res.end();
    } finally { busy = false; activeAbort = null; releaseSlot(); }
    return;
  }
  const chunks = [];
  try {
    await sendPrompt(prompt, text => chunks.push(text), controller.signal);
    const payload = completionPayload(id, chunks.join(""), tools);
    if (body.stream === true) {
      res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "Connection": "keep-alive" });
      const message = payload.choices[0].message;
      sse(res, chunk(id, { role: "assistant" }));
      if (message.tool_calls) {
        sse(res, chunk(id, { tool_calls: message.tool_calls.map((call, index) => ({ index, id: call.id, type: call.type, function: { name: call.function.name, arguments: "" } })) }));
        message.tool_calls.forEach((call, index) => sse(res, chunk(id, { tool_calls: [{ index, function: { arguments: call.function.arguments } }] })));
      } else if (message.content) sse(res, chunk(id, { content: message.content }));
      sse(res, chunk(id, {}, payload.choices[0].finish_reason));
      res.write("data: [DONE]\\n\\n"); res.end();
    } else sendJson(res, 200, payload);
  } catch (error) {
    if (!res.headersSent) apiError(res, 500, "server_error", error.message || "Provider request failed");
    else { sse(res, { error: { message: error.message || "Provider request failed", type: "server_error" } }); res.write("data: [DONE]\\n\\n"); res.end(); }
  } finally { busy = false; activeAbort = null; releaseSlot(); }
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
  if (req.method === "GET" && url.pathname === "/api/session/status") {
    if (!isLoopbackRequest(req)) return apiError(res, 403, "permission_error", "Browser session status is available only on this device");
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
