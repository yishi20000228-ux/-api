(() => {
  "use strict";
  const host = location.hostname;
  const platform = host.includes("chatgpt") || host.includes("openai.com") ? "ChatGPT"
    : host.includes("claude.ai") ? "Claude"
    : host.includes("gemini.google.com") ? "Gemini"
    : host.includes("deepseek.com") ? "DeepSeek"
    : host.includes("grok.com") ? "Grok" : null;
  if (!platform) return;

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
    // data-testid describes a component type on several sites (for example,
    // every Claude assistant turn may share "assistant-message"). It is NOT
    // a message identifier and using it would overwrite unrelated turns.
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

  let timer = 0;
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
    const currentUrl = location.href;
    sendCapture(currentUrl, collect(document));
    lastUrl = currentUrl;
  };
  const send = () => {
    clearTimeout(timer);
    timer = setTimeout(sendNow, 250);
  };

  const start = () => {
    if (!document.body) return;
    const observer = new MutationObserver((records) => {
      // MutationRecord keeps detached nodes readable. Persist them immediately
      // before a SPA route change or a page rerender can discard the final text.
      const removedNodes = records.flatMap((record) => Array.from(record.removedNodes || []));
      if (removedNodes.length) {
        clearTimeout(timer);
        const removedMessages = removedNodes.flatMap((node) => collect(node));
        sendCapture(lastUrl, removedMessages);
        sendNow();
      } else send();
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    sendNow();
    // SPA navigation can change the conversation without a full page load.
    setInterval(() => { if (location.href !== lastUrl) sendNow(); }, 1000);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
