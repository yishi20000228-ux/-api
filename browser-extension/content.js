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
    return found.map((node, index) => {
      const role = roleOf(node);
      const content = clean(node);
      if (!["user", "assistant"].includes(role) || !content || seen.has(node)) return null;
      seen.add(node);
      const stable = node.getAttribute("data-message-id") || node.getAttribute("data-testid") || node.id;
      return { id: String(stable || role + "-" + index), role, content };
    }).filter(Boolean);
  };

  let timer = 0;
  let lastUrl = location.href;
  const send = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      lastUrl = location.href;
      chrome.runtime.sendMessage({
        type: "CAPTURE",
        payload: {
          platform,
          url: location.href,
          title: document.title || platform,
          capturedAt: new Date().toISOString(),
          messages: collect(document)
        }
      }).catch(() => {});
    }, 250);
  };

  const start = () => {
    if (!document.body) return;
    const observer = new MutationObserver((records) => {
      // Flush before large DOM removals/navigation can discard a completed answer.
      const removed = records.some((record) => record.removedNodes?.length);
      if (removed) {
        clearTimeout(timer);
        timer = setTimeout(sendNow, 0);
      } else send();
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    function sendNow() {
      lastUrl = location.href;
      chrome.runtime.sendMessage({
        type: "CAPTURE",
        payload: {
          platform, url: location.href, title: document.title || platform,
          capturedAt: new Date().toISOString(), messages: collect(document)
        }
      }).catch(() => {});
    }
    sendNow();
    // SPA navigation can change the conversation without a full page load.
    setInterval(() => { if (location.href !== lastUrl) sendNow(); }, 1000);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
