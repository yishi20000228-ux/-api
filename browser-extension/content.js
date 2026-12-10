(() => {
  "use strict";
  const host = location.hostname;
  const platform = host.includes("chatgpt") || host.includes("openai.com") ? "ChatGPT"
    : host.includes("claude.ai") ? "Claude"
    : host.includes("gemini.google.com") ? "Gemini"
    : host.includes("deepseek.com") ? "DeepSeek"
    : host.includes("grok.com") ? "Grok" : null;
  if (!platform) return;

  const FLUSH_INTERVAL_MS = 500;
  const selectors = {
    ChatGPT: '[data-message-author-role]',
    Claude: '[data-testid="user-message"], .font-claude-message, [data-testid="assistant-message"]',
    Gemini: 'user-query, model-response',
    DeepSeek: '.ds-message',
    Grok: '.message-bubble, [data-testid*="message"]'
  };
  const clean = (node) => (node.innerText || node.textContent || "").replace(/\u00a0/g, " ").trim();
  const nodeIds = new WeakMap();
  let nextNodeId = 0;
  function stableId(node, role) {
    // data-testid describes a component type on several sites, not a message ID.
    const explicit = node.getAttribute("data-message-id")
      || node.getAttribute("data-message-uuid")
      || node.getAttribute("data-turn-id")
      || node.id;
    if (explicit) return role + ":" + String(explicit).slice(0, 160);
    if (!nodeIds.has(node)) nodeIds.set(node, role + ":node-" + (++nextNodeId));
    return nodeIds.get(node);
  }
  const roleOf = (node) => {
    if (platform === "ChatGPT") return node.getAttribute("data-message-author-role");
    if (platform === "Claude") return node.matches('[data-testid="user-message"]') ? "user" : "assistant";
    if (platform === "Gemini") return node.tagName.toLowerCase() === "user-query" ? "user" : "assistant";
    if (platform === "DeepSeek") return node.querySelector(".ds-assistant-message-main-content, .ds-markdown") ? "assistant" : "user";
    const hint = ((node.className || "").toString() + " " + (node.getAttribute("data-testid") || "")).toLowerCase();
    return /user|human/.test(hint) ? "user" : "assistant";
  };
  const collect = (root) => {
    const found = [];
    const selector = selectors[platform];
    if (root?.matches?.(selector)) found.push(root);
    root?.querySelectorAll?.(selector).forEach((node) => found.push(node));
    const seen = new Set();
    return found.map((node) => {
      const role = roleOf(node);
      const content = clean(node);
      if (!["user", "assistant"].includes(role) || !content || seen.has(node)) return null;
      seen.add(node);
      return { id: stableId(node, role), role, content };
    }).filter(Boolean);
  };

  let flushTimer = 0;
  let lastFlushAt = 0;
  let lastUrl = location.href;
  const sendCapture = (url, messages) => {
    if (!messages.length) return;
    chrome.runtime.sendMessage({
      type: "CAPTURE",
      payload: {
        platform, url, title: document.title || platform,
        capturedAt: new Date().toISOString(), messages
      }
    }).catch(() => {});
  };
  const sendNow = () => {
    clearTimeout(flushTimer);
    flushTimer = 0;
    const currentUrl = location.href;
    sendCapture(currentUrl, collect(document));
    lastUrl = currentUrl;
    lastFlushAt = Date.now();
  };
  // Throttle instead of debounce so continuous token updates are persisted
  // periodically while generation is still in progress.
  const scheduleFlush = () => {
    if (flushTimer) return;
    const wait = Math.max(0, FLUSH_INTERVAL_MS - (Date.now() - lastFlushAt));
    flushTimer = setTimeout(sendNow, wait);
  };

  const start = () => {
    if (!document.body) return;
    const observer = new MutationObserver((records) => {
      // Persist detached message nodes immediately before a rerender discards them.
      const removedNodes = records.flatMap((record) => Array.from(record.removedNodes || []));
      if (removedNodes.length) {
        clearTimeout(flushTimer);
        flushTimer = 0;
        const removedMessages = removedNodes.flatMap((node) => collect(node));
        sendCapture(lastUrl, removedMessages);
        sendNow();
      } else {
        scheduleFlush();
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    sendNow();
    // SPA navigation can change the conversation without a full page load.
    setInterval(() => { if (location.href !== lastUrl) sendNow(); }, 1000);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
