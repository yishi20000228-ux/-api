"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("apiHubDesktop", Object.freeze({
  platform: "windows",
  status: () => ipcRenderer.invoke("api-hub:status"),
  show: () => ipcRenderer.invoke("api-hub:show"),
  openQQ: (bounds) => ipcRenderer.invoke("api-hub:open-qq", bounds),
  openPersonalQQ: (bounds) => ipcRenderer.invoke("api-hub:open-personal-qq", bounds),
  hidePersonalQQ: () => ipcRenderer.invoke("api-hub:hide-personal-qq"),
  resizePersonalQQ: (bounds) => ipcRenderer.invoke("api-hub:resize-personal-qq", bounds),
  personalQQStatus: () => ipcRenderer.invoke("api-hub:personal-qq-status"),
  hideQQ: () => ipcRenderer.invoke("api-hub:hide-qq"),
  resizeQQ: (bounds) => ipcRenderer.invoke("api-hub:resize-qq"),
  qqStatus: () => ipcRenderer.invoke("api-hub:qq-status")
}));
