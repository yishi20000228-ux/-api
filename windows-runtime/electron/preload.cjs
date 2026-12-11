"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("apiHubDesktop", Object.freeze({
  platform: "windows",
  status: () => ipcRenderer.invoke("api-hub:status"),
  show: () => ipcRenderer.invoke("api-hub:show"),
  openQQ: (bounds) => ipcRenderer.invoke("api-hub:open-qq", bounds),
  hideQQ: () => ipcRenderer.invoke("api-hub:hide-qq"),
  resizeQQ: (bounds) => ipcRenderer.invoke("api-hub:resize-qq"),
  qqStatus: () => ipcRenderer.invoke("api-hub:qq-status")
}));
