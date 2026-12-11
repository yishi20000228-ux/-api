"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("apiHubDesktop", Object.freeze({
  platform: "windows",
  status: () => ipcRenderer.invoke("api-hub:status"),
  show: () => ipcRenderer.invoke("api-hub:show"),\n  openQQ: () => ipcRenderer.invoke("api-hub:open-qq"),\n  qqStatus: () => ipcRenderer.invoke("api-hub:qq-status")
}));
