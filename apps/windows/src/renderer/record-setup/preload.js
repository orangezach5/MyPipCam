'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('recordApi', {
  getSources: () => ipcRenderer.invoke('recording:get-sources'),
  getDevices: () => ipcRenderer.invoke('recording:get-devices'),
  setHudMode: () => ipcRenderer.send('recording:set-hud-mode'),
  setSetupMode: () => ipcRenderer.send('recording:set-setup-mode'),
  reportElapsed: (seconds) => ipcRenderer.send('recording:elapsed', seconds),
  cancel: () => ipcRenderer.invoke('recording:cancel'),
  save: (payload) => ipcRenderer.invoke('recording:save', payload)
});
