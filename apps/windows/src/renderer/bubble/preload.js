'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bubbleApi', {
  onState: (callback) => ipcRenderer.on('bubble:state', (_event, state) => callback(state)),
  getState: () => ipcRenderer.invoke('bubble:get-state'),
  reportDevices: (devices) => ipcRenderer.send('bubble:devices', devices),
  showContextMenu: () => ipcRenderer.send('bubble:context-menu'),
  resize: (deltaSteps) => ipcRenderer.send('bubble:resize', deltaSteps),
  hide: () => ipcRenderer.send('bubble:hide'),
  openLibrary: () => ipcRenderer.send('bubble:open-library'),
  toggleRecord: () => ipcRenderer.send('bubble:toggle-record'),
  openAppearanceMenu: () => ipcRenderer.send('bubble:context-menu')
});
