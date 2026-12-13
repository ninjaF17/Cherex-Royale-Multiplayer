'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('cherexHost', {
  startHost: () => ipcRenderer.invoke('cherex:start-host')
});
