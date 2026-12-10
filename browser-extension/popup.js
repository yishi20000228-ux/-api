const status = document.querySelector("#status");
const toggle = document.querySelector("#toggle");
const notice = document.querySelector("#notice");
let paused = false;
function send(message) {
  return new Promise((resolve) => chrome.runtime.sendMessage(message, resolve));
}
async function refresh() {
  const data = await send({ type: "STATUS" });
  paused = data.paused;
  status.textContent = `${paused ? "已暂停" : "正在本地保护"} · ${data.conversations} 个会话 · ${data.messages} 条消息`;
  toggle.textContent = paused ? "继续捕获" : "暂停捕获";
}
toggle.addEventListener("click", async () => {
  await send({ type: "PAUSE", value: !paused });
  await refresh();
});
document.querySelector("#export").addEventListener("click", async () => {
  const data = await send({ type: "EXPORT" });
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = "api-hub-web-capture.json"; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
  notice.textContent = "已生成本地文件；可在 API Hub 中导入。";
});
refresh().catch((error) => { status.textContent = error.message; });
