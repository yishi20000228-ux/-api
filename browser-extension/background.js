const STORE_KEY = "apiHubAnswerGuard";
let captureQueue = Promise.resolve();
const MAX_BYTES = 8 * 1024 * 1024;

async function readStore() {
  const data = await chrome.storage.local.get([STORE_KEY, "paused"]);
  return { captures: data[STORE_KEY] || {}, paused: !!data.paused };
}
async function capture(payload) {
  const state = await readStore();
  if (state.paused || !payload || !Array.isArray(payload.messages)) return { saved: 0, paused: state.paused };
  const url = new URL(payload.url);
  const conversationId = [payload.platform, url.origin, url.pathname].join("|");
  const conversation = state.captures[conversationId] || {
    id: conversationId, platform: payload.platform, url: payload.url,
    title: payload.title, createdAt: payload.capturedAt, messages: {}
  };
  conversation.url = payload.url;
  conversation.title = payload.title;
  let saved = 0;
  for (const item of payload.messages) {
    if (!item || !["user", "assistant"].includes(item.role) || typeof item.content !== "string" || !item.content.trim()) continue;
    const id = String(item.id || item.role + "-" + saved).slice(0, 180);
    const previous = conversation.messages[id];
    if (!previous) {
      conversation.messages[id] = {
        id, role: item.role, content: item.content,
        firstSeenAt: payload.capturedAt, updatedAt: payload.capturedAt,
        revisions: [{ content: item.content, capturedAt: payload.capturedAt }]
      };
      saved++;
    } else if (previous.content !== item.content) {
      previous.content = item.content;
      previous.updatedAt = payload.capturedAt;
      previous.revisions.push({ content: item.content, capturedAt: payload.capturedAt });
      if (previous.revisions.length > 100) previous.revisions.shift();
      saved++;
    }
  }
  state.captures[conversationId] = conversation;
  try {
    const bytes = await chrome.storage.local.getBytesInUse(null);
    if (bytes > MAX_BYTES) {
      await chrome.storage.local.set({ paused: true });
      return { saved: 0, paused: true, reason: "本地空间保护已暂停捕获" };
    }
    await chrome.storage.local.set({ [STORE_KEY]: state.captures });
    return { saved, paused: false };
  } catch (error) {
    await chrome.storage.local.set({ paused: true });
    return { saved: 0, paused: true, reason: "本地存储写入失败，已暂停以保护旧记录" };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "CAPTURE") {
    captureQueue = captureQueue.then(() => capture(message.payload));
    captureQueue.then(sendResponse).catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "STATUS") {
    readStore().then(({ captures, paused }) => {
      const conversations = Object.values(captures);
      const count = conversations.reduce((sum, item) => sum + Object.keys(item.messages || {}).length, 0);
      sendResponse({ paused, conversations: conversations.length, messages: count });
    });
    return true;
  }
  if (message?.type === "PAUSE") {
    chrome.storage.local.set({ paused: !!message.value }).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (message?.type === "EXPORT") {
    readStore().then(({ captures }) => {
      const conversations = Object.values(captures).map((conversation) => ({
        platform: conversation.platform, title: conversation.title, url: conversation.url,
        createdAt: conversation.createdAt,
        messages: Object.values(conversation.messages || {}).sort((a, b) => a.firstSeenAt.localeCompare(b.firstSeenAt))
      }));
      sendResponse({ format: "api-hub-web-capture-v1", exportedAt: new Date().toISOString(), conversations });
    });
    return true;
  }
});
