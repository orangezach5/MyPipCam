'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('promptApi', {
  onInit: (callback) => ipcRenderer.on('prompt:init', (_event, payload) => callback(payload)),
  reply: (channel, result) => ipcRenderer.send(channel, result)
});
