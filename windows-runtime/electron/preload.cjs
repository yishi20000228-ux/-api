"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("apiHubDesktop", Object.freeze({
  platform: "windows",
  status: () => ipcRenderer.invoke("api-hub:status"),
  show: () => ipcRenderer.invoke("api-hub:show"),
  openQQ: () => ipcRenderer.invoke("api-hub:open-qq"),
  qqStatus: () => ipcRenderer.invoke("api-hub:qq-status")
}));
